ROOM_BATCH = 25


def purge_rooms(conn, rooms):
    if rooms:
        conn.execute("DELETE FROM communication_messages WHERE room=ANY(%s)", (rooms,))
        conn.execute("DELETE FROM communication_agreements WHERE room=ANY(%s)", (rooms,))


def purge_expired(conn):
    # Caller holds the transaction. Marking rooms and removing their history commit together.
    rooms = conn.execute(
        """UPDATE conversations SET history_purged=true WHERE id IN (
            SELECT id FROM conversations WHERE ended IS NOT NULL AND NOT history_purged
              AND ended < (SELECT communication_history_cutoff())
            ORDER BY ended,id LIMIT %s FOR UPDATE SKIP LOCKED
        ) RETURNING id""",
        (ROOM_BATCH,),
    ).fetchall()
    purge_rooms(conn, [room["id"] for room in rooms])
