import time

import psycopg
from psycopg.rows import dict_row

from app.billing.operations import reconcile
from app.db.migrate import migrate


def main():
    migrate()
    with psycopg.connect(autocommit=True, row_factory=dict_row) as conn:
        while True:
            reconcile(conn)
            time.sleep(60)


if __name__ == "__main__":
    main()
