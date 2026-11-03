# SQLite to Neon migration report

## Result

Migration completed from `prisma/dev.sqlite` to the Neon `production` branch. The source database was opened read-only and was not modified. The report contains counts only; Shopify session credentials and customer/review content were not printed.

| Table | Source rows | Inserted | Skipped identical | Conflicts/errors | Neon rows after migration |
| --- | ---: | ---: | ---: | ---: | ---: |
| `Session` | 1 | 1 | 0 | 0 | 1 |
| `Review` | 10 | 10 | 0 | 0 | 10 |
| `ReviewRequest` | 0 | 0 | 0 | 0 | 0 |
| `ReviewRequestSettings` | 0 | 0 | 0 | 0 | 0 |
| `ReviewWidgetSettings` | 1 | 1 | 0 | 0 | 1 |
| `WidgetCustomization` | 6 | 6 | 0 | 0 | 6 |
| **Total** | **18** | **18** | **0** | **0** | **18** |

The source was then checked again in dry-run mode: 18 rows were recognized as identical existing rows, zero rows were queued for insertion, and there were no conflicts. This confirms reruns are idempotent.

## Schema and data validation

- SQLite `integrity_check` returned `ok`; `foreign_key_check` returned no violations.
- The six application tables above are the complete persisted application schema. `_prisma_migrations` is local Prisma bookkeeping and was not copied.
- The Prisma schema declares no foreign-key relations. Records are tenant-scoped by their `shop` field; each populated source table had one tenant. Unique keys were preserved: session/review/request IDs, `(shop, orderId, productId)` for review requests, unique `shop` for settings, and `(shop, widgetType)` for widget customizations.
- Review tags, widget settings JSON text, and media JSON text were copied without re-encoding. All JSON values parsed successfully. The four media entries, including base64 data, were compared exactly after insertion.
- Boolean fields, SQLite epoch-millisecond timestamps, nullable values, IDs, and the session `userId` BigInt were converted to their Prisma/PostgreSQL types and compared after insertion.
- All source records were read back and compared inside the same transaction before commit. No existing Neon records were updated or deleted. A future run skips exact rows and aborts transactionally on a differing primary-key or unique-key collision.
- The `Session` row includes Shopify access/refresh credentials. The migration process held them in memory only and never wrote them to a staging file or the report.

## Repeat the migration

The exporter requires Python 3 and reads the source database in SQLite read-only mode. Neon variables must be available in `.env`, including `DATABASE_URL_UNPOOLED`.

Preview the work without writing:

```bash
npm run db:migrate:sqlite-to-postgres
```

Apply missing rows:

```bash
npm run db:migrate:sqlite-to-postgres -- --apply
```

An alternate SQLite file can be selected with `--source <path>`. The script never updates or deletes PostgreSQL rows. If the same primary or unique key exists with different values, it reports a conflict and does not commit any inserts.
