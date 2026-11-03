#!/usr/bin/env node
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDirectory, "..");
const exportScript = path.join(scriptDirectory, "export-sqlite-app-data.py");
const args = process.argv.slice(2);
const apply = args.includes("--apply");
const sourceArgIndex = args.indexOf("--source");
if (args.some((arg) => !["--apply", "--source"].includes(arg)) ||
    (sourceArgIndex >= 0 && !args[sourceArgIndex + 1]) ||
    (sourceArgIndex >= 0 && args[sourceArgIndex + 1].startsWith("--"))) {
  console.error("Usage: node scripts/migrate-sqlite-to-postgres.mjs [--source <file>] [--apply]");
  process.exit(2);
}

const sourcePath = path.resolve(
  projectRoot,
  sourceArgIndex >= 0 ? args[sourceArgIndex + 1] : "prisma/dev.sqlite",
);
const directUrl = process.env.DATABASE_URL_UNPOOLED;
if (!directUrl) {
  console.error("DATABASE_URL_UNPOOLED must be set for the migration target.");
  process.exit(2);
}

// Session rows include access and refresh tokens. Export data into process memory
// only; do not log or write the exporter stdout to a file.
const serialized = execFileSync("python3", [exportScript, sourcePath], {
  cwd: projectRoot,
  encoding: "utf8",
  maxBuffer: 256 * 1024 * 1024,
});
const source = JSON.parse(serialized);

const models = [
  { table: "Session", delegate: "session", dates: ["expires", "refreshTokenExpires"] },
  { table: "Review", delegate: "review", dates: ["createdAt", "updatedAt"] },
  { table: "ReviewRequest", delegate: "reviewRequest", dates: ["scheduledAt", "sentAt", "createdAt", "updatedAt"] },
  { table: "ReviewRequestSettings", delegate: "reviewRequestSettings", dates: ["createdAt", "updatedAt"] },
  { table: "ReviewWidgetSettings", delegate: "reviewWidgetSettings", dates: ["updatedAt"] },
  { table: "WidgetCustomization", delegate: "widgetCustomization", dates: ["updatedAt"] },
];

const uniqueFields = {
  ReviewRequest: ["shop", "orderId", "productId"],
  ReviewRequestSettings: ["shop"],
  ReviewWidgetSettings: ["shop"],
  WidgetCustomization: ["shop", "widgetType"],
};

function uniqueWhere(table, row) {
  const fields = uniqueFields[table];
  return fields ? Object.fromEntries(fields.map((field) => [field, row[field]])) : undefined;
}

function uniqueFingerprint(table, row) {
  const fields = uniqueFields[table];
  return fields ? JSON.stringify(fields.map((field) => canonical(row[field]))) : undefined;
}

function toPrismaRow(model, row) {
  const result = { ...row };
  if (model.table === "Session" && result.userId !== null) result.userId = BigInt(result.userId);
  for (const field of model.dates) {
    if (result[field] !== null && result[field] !== undefined) {
      // Prisma's SQLite DateTime encoding is epoch milliseconds; accepting ISO
      // strings as well keeps the utility usable with equivalent legacy exports.
      const value = typeof result[field] === "number" ? result[field] : Date.parse(result[field]);
      if (!Number.isFinite(value)) throw new Error(`Invalid timestamp in ${model.table}.${field}`);
      result[field] = new Date(value);
    }
  }
  return result;
}

function canonical(value) {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "bigint") return value.toString();
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function sameRecord(left, right) {
  return JSON.stringify(canonical(left)) === JSON.stringify(canonical(right));
}

async function rowsByKeys(delegate, rows, table) {
  const matches = new Map();
  const keys = rows.flatMap((row) => [{ id: row.id }, ...(uniqueFields[table] ? [uniqueWhere(table, row)] : [])]);
  for (let offset = 0; offset < keys.length; offset += 200) {
    const chunk = keys.slice(offset, offset + 200);
    if (!chunk.length) continue;
    const found = await delegate.findMany({ where: { OR: chunk } });
    for (const row of found) matches.set(row.id, row);
  }
  return matches;
}

function findUniqueCollision(table, sourceRow, destinationRows) {
  const sourceKey = uniqueFingerprint(table, sourceRow);
  if (!sourceKey) return undefined;
  return [...destinationRows.values()].find((row) => uniqueFingerprint(table, row) === sourceKey);
}

const prisma = new PrismaClient({ datasources: { db: { url: directUrl } } });
const report = {
  mode: apply ? "apply" : "dry-run",
  source: path.relative(projectRoot, sourcePath),
  tables: {},
  errors: [],
};

try {
  const plans = [];
  for (const model of models) {
    const sourceRows = (source[model.table] ?? []).map((row) => toPrismaRow(model, row));
    const delegate = prisma[model.delegate];
    const destinationRows = await rowsByKeys(delegate, sourceRows, model.table);
    const missing = [];
    let identical = 0;
    let conflicts = 0;

    for (const sourceRow of sourceRows) {
      const idMatch = destinationRows.get(sourceRow.id);
      if (idMatch) {
        if (sameRecord(sourceRow, idMatch)) identical += 1;
        else conflicts += 1;
        continue;
      }
      const uniqueMatch = findUniqueCollision(model.table, sourceRow, destinationRows);
      if (uniqueMatch) conflicts += 1;
      else missing.push(sourceRow);
    }

    const destinationCountBefore = await delegate.count();
    report.tables[model.table] = {
      source: sourceRows.length,
      destinationBefore: destinationCountBefore,
      toInsert: missing.length,
      skippedIdentical: identical,
      conflicts,
      migrated: 0,
      destinationAfter: destinationCountBefore,
    };
    plans.push({ ...model, sourceRows, missing, destinationRows });
  }

  const conflictCount = Object.values(report.tables).reduce((sum, table) => sum + table.conflicts, 0);
  if (conflictCount > 0) {
    report.errors.push(`${conflictCount} destination key conflict(s); no rows were written.`);
  } else if (apply) {
    await prisma.$transaction(async (tx) => {
      for (const plan of plans) {
        for (let offset = 0; offset < plan.missing.length; offset += 200) {
          const batch = plan.missing.slice(offset, offset + 200);
          if (batch.length) {
            await tx[plan.delegate].createMany({ data: batch, skipDuplicates: true });
          }
        }
      }

      // Verify every source row before commit. Any collision or value mismatch
      // throws here and rolls back all inserts; existing production rows never update.
      for (const plan of plans) {
        const destinationRows = await rowsByKeys(tx[plan.delegate], plan.sourceRows, plan.table);
        for (const sourceRow of plan.sourceRows) {
          const destinationRow = destinationRows.get(sourceRow.id);
          if (!destinationRow || !sameRecord(sourceRow, destinationRow)) {
            throw new Error(`Post-insert verification failed for ${plan.table}`);
          }
        }
      }
    }, { maxWait: 10000, timeout: 120000 });

    for (const plan of plans) {
      const currentCount = await prisma[plan.delegate].count();
      report.tables[plan.table].destinationAfter = currentCount;
      report.tables[plan.table].migrated = plan.missing.length;
    }
  }

  console.log(JSON.stringify(report, null, 2));
  if (report.errors.length) process.exitCode = 1;
} catch (error) {
  report.errors.push(error instanceof Error ? error.message : "Unknown migration failure");
  console.error(JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
