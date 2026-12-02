from psycopg import sql


def advance(conn, table: str, record_id, step: int | None):
    """Call after locking the owner record and verifying its revision."""
    if step is None:
        return
    if step == 0:
        conn.execute(
            sql.SQL("DELETE FROM {} WHERE record_id=%s").format(sql.Identifier(table)),
            (record_id,),
        )
        return
    conn.execute(
        sql.SQL("UPDATE {} SET step=%s WHERE record_id=%s").format(sql.Identifier(table)),
        (step, record_id),
    )
