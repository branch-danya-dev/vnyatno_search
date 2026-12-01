"""Operations available only on the database host. Identities must have signed in first."""

import argparse

from app.team.repository import transaction
from app.trust.service import event


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    bootstrap = commands.add_parser("bootstrap")
    bootstrap.add_argument("telegram_id", type=int)
    commands.add_parser("purge-private")
    args = parser.parse_args()
    with transaction() as conn:
        if args.command == "purge-private":
            count = conn.execute(
                "DELETE FROM trust_messages m USING trust_requests r WHERE r.id=m.request_id "
                "AND r.status IN "
                "('closed','rejected','revoked','upheld','overturned','confirmed') AND "
                "r.updated_at<now()-interval '180 days'"
            ).rowcount
            print(f"Removed {count} confidential messages")
            return
        conn.execute("SELECT pg_advisory_xact_lock(1010010)")
        if not conn.execute(
            "SELECT 1 FROM participant_accounts WHERE telegram_id=%s", (args.telegram_id,)
        ).fetchone():
            raise SystemExit("Account must sign in before assignment")
        if conn.execute("SELECT 1 FROM trust_roles WHERE role='admin'").fetchone():
            raise SystemExit("Administrator already configured")
        conn.execute(
            "INSERT INTO trust_roles VALUES(%s,'admin') ON CONFLICT(owner_id) "
            "DO UPDATE SET role='admin'",
            (args.telegram_id,),
        )
        event(conn, args.telegram_id, "role_admin", role_subject=args.telegram_id)


if __name__ == "__main__":
    main()
