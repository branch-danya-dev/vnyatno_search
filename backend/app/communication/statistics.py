def employer(conn, team):
    row = conn.execute(
        """
    WITH settings AS (SELECT review_period_days AS days,report_threshold AS threshold FROM
    communication_policy),
    cohort AS (
      SELECT w.id,least(i.created_at,c.opened) AS started,w.m7_due AS due,
        w.m7_decision AS decision,
        least(w.m7_decision,c.first_answer,
          (SELECT min(m.created) FROM communication_messages m
          WHERE m.room=c.id AND m.author=i.employer_id AND m.kind='message')) AS reaction,
        i.ended_at AS processed,
        (w.m7_missed IS NOT NULL OR (w.m7_due<coalesce(w.m7_decision,now()))) AS missed
        FROM professional_work w JOIN interactions i ON i.id=w.m7_id LEFT JOIN conversations
        c ON c.id=w.id AND c.recipient_team=%(team)s
        WHERE i.team_id=%(team)s AND i.direction='application' AND (i.status<>'withdrawn' OR
        w.m7_decision IS NOT NULL)
      UNION ALL SELECT c.id,c.opened,c.due,c.first_answer,c.first_answer,c.ended,
        (c.missed IS NOT NULL OR c.due<coalesce(c.first_answer,now()))
        FROM conversations c JOIN professional_work w ON w.id=c.id
        WHERE c.recipient_team=%(team)s AND w.m7_id IS NULL AND (c.state<>'withdrawn' OR
        c.first_answer IS NOT NULL)
    ), sample AS (SELECT cohort.* FROM cohort,settings WHERE
    started>=now()-make_interval(days=>days)),
    steps AS (SELECT a.* FROM communication_agreements a JOIN conversations c ON c.id=a.room,
    settings
      WHERE (c.sender_team=%(team)s OR c.recipient_team=%(team)s) AND a.confirmed IS NOT NULL
      AND a.due BETWEEN now()-make_interval(days=>days) AND now() AND a.state<>'cancelled')
    SELECT (SELECT days FROM settings) AS days,count(*) AS total,
      round(100.0*count(processed)/nullif(count(*),0)) AS processed_pct,
      round(100.0*count(decision)/nullif(count(*),0)) AS decision_pct,
      round(100.0*count(*) FILTER(WHERE missed)/nullif(count(*),0)) AS missed_pct,
      percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM reaction-started)/3600)
      AS median_hours,
      (SELECT CASE WHEN count(*)>=(SELECT threshold FROM settings) THEN
          round(100.0*count(*) FILTER(WHERE completed<=due)/nullif(count(*),0)) END FROM
          steps) AS agreement_pct,
      (SELECT count(*) FROM steps) AS agreements FROM sample HAVING count(*)>=(SELECT
      threshold FROM settings)
    """,
        {"team": team},
    ).fetchone()
    return row
