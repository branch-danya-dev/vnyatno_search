from pathlib import Path

import psycopg

from app.billing.policy import bind

MIGRATIONS = tuple(sorted(Path(__file__).with_name("migrations").glob("*.sql")))


def migrate() -> None:
    with psycopg.connect(connect_timeout=5) as connection:
        # Serialize startup migrations across API instances in this database.
        connection.execute("SELECT pg_advisory_xact_lock(142107711)")
        connection.execute(
            "CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY)"
        )
        applied = {row[0] for row in connection.execute("SELECT version FROM schema_migrations")}
        for script in MIGRATIONS:
            if script.stem not in applied:
                connection.execute(script.read_text(encoding="utf-8"))
                connection.execute("INSERT INTO schema_migrations VALUES (%s)", (script.stem,))
        bind(connection)


if __name__ == "__main__":
    migrate()
