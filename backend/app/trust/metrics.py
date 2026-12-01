"""Employer activity for one page of teams, using only historical M7 decisions."""

EMPTY = dict(
    received=0,
    finished=0,
    cooperations=0,
    sufficient=False,
    response_pct=None,
    timely_pct=None,
    median_hours=None,
)


def for_teams(conn, ids):
    if not ids:
        return {}
    rows = conn.execute(
        """
        WITH cohort AS (
            SELECT i.team_id,i.direction,i.status,i.due_at,i.created_at,i.candidate_confirmed,
                i.employer_confirmed,reply.at FROM interactions i LEFT JOIN LATERAL (
                    SELECT min(e.created_at) AS at FROM interaction_events e
                    WHERE e.interaction_id=i.id AND e.actor='employer'
                    AND e.kind IN ('accept','decline','close')
                ) reply ON true WHERE i.team_id=ANY(%s::uuid[])
                AND i.created_at>=now()-interval '90 days'
        ), observed AS (
            SELECT *,direction='application' AND (status<>'withdrawn' OR at IS NOT NULL)
                AS relevant FROM cohort
        )
        SELECT team_id,count(*) FILTER(WHERE relevant) AS received,
            count(at) FILTER(WHERE relevant) AS answered,
            count(*) FILTER(WHERE relevant AND due_at IS NOT NULL
                AND (at IS NOT NULL OR due_at<=now())) AS due,
            count(*) FILTER(WHERE relevant AND at<=due_at) AS timely,
            percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM (at-created_at)))
                FILTER(WHERE relevant AND at IS NOT NULL) AS median,
            count(*) FILTER(WHERE status IN ('declined','closed','completed')) AS finished,
            count(*) FILTER(WHERE status='completed' AND candidate_confirmed
                AND employer_confirmed) AS cooperations FROM observed GROUP BY team_id
        """,
        (list(set(ids)),),
    ).fetchall()
    result = {}
    for s in rows:
        n = s["received"]
        result[s["team_id"]] = dict(
            received=n,
            finished=s["finished"],
            cooperations=s["cooperations"],
            sufficient=n >= 10,
            response_pct=round(100 * s["answered"] / n) if n >= 10 else None,
            timely_pct=round(100 * s["timely"] / s["due"]) if s["due"] >= 10 else None,
            median_hours=round(float(s["median"]) / 3600, 1)
            if n >= 10 and s["median"] is not None
            else None,
        )
    return result


def offer_cards(conn, rows):
    stats = for_teams(conn, [r["team_id"] for r in rows if r["team_id"] is not None])
    for row in rows:
        row["response_pct"] = stats.get(row.pop("team_id"), EMPTY)["response_pct"]
    return rows
