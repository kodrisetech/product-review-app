#!/usr/bin/env python3
"""Read the legacy application tables from SQLite and emit JSON on stdout.

The database is opened read-only. The JSON is consumed directly by the Node
migration runner and must never be redirected to a file because Session rows
contain Shopify credentials.
"""

import json
import sqlite3
import sys
from pathlib import Path


TABLES = {
    "Session": [
        "id", "shop", "state", "isOnline", "scope", "expires", "accessToken",
        "userId", "firstName", "lastName", "email", "accountOwner", "locale",
        "collaborator", "emailVerified", "refreshToken", "refreshTokenExpires",
    ],
    "Review": [
        "id", "shop", "productId", "productTitle", "reviewerName", "reviewerEmail",
        "rating", "title", "body", "status", "reviewType", "source", "topic",
        "tags", "mediaUrls", "reply", "verifiedPurchase", "createdAt", "updatedAt",
    ],
    "ReviewRequest": [
        "id", "shop", "orderId", "customerId", "customerEmail", "customerName",
        "productId", "productTitle", "productHandle", "status", "lastError",
        "scheduledAt", "sentAt", "createdAt", "updatedAt",
    ],
    "ReviewRequestSettings": [
        "id", "shop", "enabled", "delayDays", "createdAt", "updatedAt",
    ],
    "ReviewWidgetSettings": [
        "id", "shop", "layout", "accentColor", "starColor", "textColor", "cardColor",
        "heading", "intro", "formHeading", "submitLabel", "updatedAt",
    ],
    "WidgetCustomization": ["id", "shop", "widgetType", "settings", "updatedAt"],
}

BOOLEAN_COLUMNS = {
    "Session": {"isOnline", "accountOwner", "collaborator", "emailVerified"},
    "Review": {"verifiedPurchase"},
    "ReviewRequestSettings": {"enabled"},
}


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("Usage: export-sqlite-app-data.py <sqlite-file>")

    path = Path(sys.argv[1]).expanduser().resolve()
    if not path.is_file():
        raise RuntimeError(f"SQLite source file not found: {path}")

    uri = path.as_uri() + "?mode=ro"
    connection = sqlite3.connect(uri, uri=True)
    connection.row_factory = sqlite3.Row
    try:
        integrity = connection.execute("PRAGMA integrity_check").fetchone()[0]
        if integrity != "ok":
            raise RuntimeError("SQLite integrity check failed")
        fk_errors = connection.execute("PRAGMA foreign_key_check").fetchall()
        if fk_errors:
            raise RuntimeError("SQLite source contains foreign-key violations")

        user_tables = {
            row[0]
            for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
            )
        }
        allowed_tables = set(TABLES) | {"_prisma_migrations"}
        unexpected = user_tables - allowed_tables
        missing = set(TABLES) - user_tables
        if unexpected or missing:
            raise RuntimeError(
                "SQLite table set differs from the reviewed schema "
                f"(unexpected={sorted(unexpected)}, missing={sorted(missing)})"
            )

        exported = {}
        for table, expected_columns in TABLES.items():
            actual_columns = [
                row[1] for row in connection.execute(f'PRAGMA table_info("{table}")')
            ]
            if set(actual_columns) != set(expected_columns):
                raise RuntimeError(f"SQLite columns for {table} differ from the reviewed schema")

            records = []
            for sqlite_row in connection.execute(f'SELECT * FROM "{table}"'):
                record = dict(sqlite_row)
                json_columns = {
                    "Review": {"tags", "mediaUrls"},
                    "WidgetCustomization": {"settings"},
                }.get(table, set())
                for column in json_columns:
                    try:
                        json.loads(record[column])
                    except (TypeError, json.JSONDecodeError) as error:
                        raise RuntimeError(f"Invalid JSON in {table}.{column}") from error
                for column in BOOLEAN_COLUMNS.get(table, set()):
                    if record[column] is not None:
                        if record[column] not in (0, 1):
                            raise RuntimeError(f"Invalid Boolean value in {table}.{column}")
                        record[column] = bool(record[column])
                if table == "Session" and record["userId"] is not None:
                    record["userId"] = str(record["userId"])
                records.append(record)
            exported[table] = records

        print(json.dumps(exported, separators=(",", ":"), ensure_ascii=False))
    finally:
        connection.close()


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"SQLite export failed: {error}", file=sys.stderr)
        raise SystemExit(1)
