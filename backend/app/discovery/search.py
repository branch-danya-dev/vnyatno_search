from app.discovery.models import OfferQuery, ResumeQuery

OFFER_FIELDS = """
    id, team_id, team_name, kind, published_at, fields->>'title' AS title,
    CASE WHEN kind='job' THEN (fields->'salary')
        - ARRAY['trial','trial_min','trial_max','bonus'] END AS salary,
    coalesce(fields->'payments','[]') AS payments,
    fields->>'work_format' AS work_format, fields->>'employment' AS employment,
    coalesce(fields->>'brief','') AS brief,
    coalesce(jsonb_array_length(fields->'steps'),0) AS step_count,
    jsonb_build_object('kind',fields#>>'{assignment,kind}','amount',fields#>>'{assignment,amount}',
                       'currency',fields#>>'{assignment,currency}') AS assignment
"""
MONTHS = "discovery_experience(data, current_date)"
RESUME_FIELDS = f"""
    id, published_at, has_photo, data->>'first_name' AS first_name, data->>'last_name' AS last_name,
    data->>'position' AS position, (data->>'salary')::numeric AS salary,
    coalesce(data->>'currency','RUB') AS currency, coalesce(data->>'tax','net') AS tax,
    data->>'salary_period' AS salary_period, {MONTHS} AS experience_months,
    coalesce((data->>'no_experience')::boolean,false) AS no_experience,
    coalesce(data->'skills','[]') AS skills, coalesce(data->'formats','[]') AS formats,
    coalesce(data->'employment','[]') AS employment
"""


def offer_conditions(q: OfferQuery):
    clauses = []
    if q.skills:
        clauses.append(
            "discovery_vector(fields->>'required_skills') @@ discovery_query(%(skills)s)"
        )
    if q.origin == "internal":
        clauses.append("external_source IS NULL")
    elif q.origin == "external":
        clauses.append("external_source IS NOT NULL")
    elif q.origin:
        clauses.append(
            "(external_source=%(origin)s OR (group_key IS NOT NULL AND EXISTS("
            "SELECT 1 FROM available_external alt WHERE alt.group_key=catalog_offers.group_key "
            "AND alt.source=%(origin)s)))"
        )
    for key in ("employment", "work_format"):
        if getattr(q, key):
            clauses.append(f"fields->>'{key}' = %({key})s")
    if q.kind:
        clauses.append("kind=%(kind)s")
    for key in ("direction", "location", "experience", "reply_time"):
        if getattr(q, key):
            clauses.append(f"discovery_vector(fields->>'{key}') @@ discovery_query(%({key})s)")
    if q.no_experience is not None:
        clauses.append(
            "CASE WHEN external_source IS NULL THEN "
            "coalesce((fields->>'no_experience')::boolean,false) ELSE "
            "(fields->>'no_experience')::boolean END=%(no_experience)s"
        )
    for key, op in (("min_steps", ">="), ("max_steps", "<=")):
        if getattr(q, key) is not None:
            clauses.append(f"jsonb_array_length(fields->'steps') {op} %({key})s")
    if q.assignment:
        clauses.append(
            "fields#>>'{assignment,kind}' IN ('paid','unpaid')"
            if q.assignment == "present"
            else "fields#>>'{assignment,kind}'=%(assignment)s"
        )
    if q.salary is not None or q.tax or q.period or q.sort == "pay":
        clauses.append("kind='job'")
    pay_start = len(clauses)
    if q.tax:
        clauses.append("fields#>>'{salary,tax}'=%(tax)s")
    if q.period:
        clauses.append("fields#>>'{salary,unit}'=%(period)s")
    if q.salary is not None:
        bound = "maximum" if q.salary_mode == "possible" else "minimum"
        value = f"(fields#>>'{{salary,{bound}}}')::numeric"
        if bound == "maximum":
            value = f"coalesce({value},(fields#>>'{{salary,minimum}}')::numeric)"
        clauses.append(value + " >= %(salary)s")
    project = []
    if q.project_model:
        clauses.append("kind='project'")
        if q.project_model == "combined":
            clauses.append("jsonb_array_length(fields->'payments')>1")
        else:
            project.append("pay->>'kind'=%(project_model)s")
    if q.currency:
        project.append("pay#>>'{cash,currency}'=%(currency)s")
    if project:
        payment = "EXISTS (SELECT 1 FROM jsonb_array_elements(fields->'payments') pay WHERE "
        payment += " AND ".join(project) + ")"
        if q.currency and not q.project_model:
            clauses.append("(fields#>>'{salary,currency}'=%(currency)s OR " + payment + ")")
        else:
            clauses.append(payment)
    if q.salary is not None and q.include_unknown_pay:
        filters = " AND ".join(clauses[pay_start:])
        clauses[pay_start:] = [
            "((" + filters + ") OR (external_source IS NOT NULL AND NOT fields ? 'salary'))"
        ]
    return clauses


def resume_conditions(q: ResumeQuery):
    clauses = []
    if q.case_terms:
        clauses.append(
            "EXISTS(SELECT 1 FROM resume_cases rc JOIN trust_public_cases pc ON "
            "pc.id=rc.case_id WHERE rc.resume_id=published_resumes.id AND "
            "discovery_vector(pc.search_text) @@ discovery_query(%(case_terms)s))"
        )
    if q.q:
        clauses.append("search_doc @@ discovery_query(%(q)s)")
    for key, col in (
        ("direction", "specialization"),
        ("skills", "skills"),
        ("location", "city"),
        ("level", "level"),
    ):
        if getattr(q, key):
            clauses.append(f"discovery_vector(data->>'{col}') @@ discovery_query(%({key})s)")
    if q.language:
        clauses.append("""EXISTS (SELECT 1 FROM jsonb_array_elements(data->'languages') lang
                       WHERE discovery_vector(lang->>'name') @@ discovery_query(%(language)s))""")
    for key, col in (("employment", "employment"), ("work_format", "formats")):
        if getattr(q, key):
            clauses.append(f"(data->'{col}') ? %({key})s")
    for key in ("no_experience", "relocation"):
        if getattr(q, key) is not None:
            clauses.append(f"(data->>'{key}')::boolean=%({key})s")
    for key, op in (("min_months", ">="), ("max_months", "<=")):
        if getattr(q, key) is not None:
            clauses.append(f"{MONTHS} {op} %({key})s")
    if q.salary_state or q.salary is not None or q.sort == "pay" or q.currency or q.tax or q.period:
        clauses.append(
            "data->>'salary' IS NULL" if q.salary_state == "none" else "data->>'salary' IS NOT NULL"
        )
    for key, col in (("currency", "currency"), ("tax", "tax"), ("period", "salary_period")):
        if getattr(q, key):
            clauses.append(f"data->>'{col}'=%({key})s")
    if q.salary is not None:
        clauses.append("(data->>'salary')::numeric <= %(salary)s")
    return clauses


def preferences(offers, source, args):
    # Independent, visible attributes break ties without excluding any publication.
    if not source:
        return []
    if offers:
        args.update(
            role=source.get("position", ""),
            rank_skills=" ".join(source.get("skills", [])),
            formats=source.get("formats", []),
            employment_types=source.get("employment", []),
            city=source.get("city", ""),
            budget=source.get("salary"),
            cur=source.get("currency"),
            tax_basis=source.get("tax"),
            pay_period=source.get("salary_period"),
        )
        return [
            "discovery_vector(fields->>'title') @@ discovery_query(%(role)s, ' | ')",
            "search_doc @@ discovery_query(%(rank_skills)s, ' | ')",
            "fields->>'work_format'=ANY(%(formats)s::text[])",
            "fields->>'employment'=ANY(%(employment_types)s::text[])",
            "discovery_vector(fields->>'location') @@ discovery_query(%(city)s)",
            """kind='job' AND fields#>>'{salary,currency}'=%(cur)s
              AND fields#>>'{salary,tax}'=%(tax_basis)s
              AND fields#>>'{salary,unit}'=%(pay_period)s
              AND (fields#>>'{salary,maximum}')::numeric >= %(budget)s::numeric""",
        ]
    salary = source.get("salary") or {}
    args.update(
        role=" ".join([source.get("title", ""), source.get("direction", "")]),
        rank_skills=source.get("required_skills", ""),
        experience_text=source.get("experience", ""),
        entry=bool(source.get("no_experience")),
        fmt=source.get("work_format"),
        emp=source.get("employment"),
        budget=salary.get("maximum"),
        cur=salary.get("currency"),
        tax_basis=salary.get("tax"),
        pay_period=salary.get("unit"),
    )
    return [
        """discovery_vector(concat_ws(' ',data->>'position',data->>'specialization'))
             @@ discovery_query(%(role)s,' | ')""",
        "discovery_vector(data->>'skills') @@ discovery_query(%(rank_skills)s,' | ')",
        """(discovery_vector(data->>'experience') @@ discovery_query(%(experience_text)s,' | ')
            OR (%(entry)s AND (data->>'no_experience')::boolean))""",
        "(data->'formats') ? %(fmt)s",
        "(data->'employment') ? %(emp)s",
        """data->>'currency'=%(cur)s AND data->>'tax'=%(tax_basis)s
           AND data->>'salary_period'=%(pay_period)s
           AND (data->>'salary')::numeric <= %(budget)s::numeric""",
    ]


def catalog_scope(q, extra=()):
    offers = isinstance(q, OfferQuery)
    clauses = offer_conditions(q) if offers else resume_conditions(q)
    if q.since:
        clauses.append("published_at >= (%(since)s::date::timestamp AT TIME ZONE 'UTC')")
    if q.until:
        clauses.append("published_at < ((%(until)s::date+1)::timestamp AT TIME ZONE 'UTC')")
    table = "catalog_offers" if offers else "published_resumes"
    if offers and q.q:
        table = """(SELECT * FROM catalog_internal WHERE id IN (
            SELECT id FROM offers WHERE status='published' AND offer_document(data) @@
discovery_query(%(q)s)
            UNION ALL SELECT o.id FROM offers o JOIN teams t ON o.team_id=t.id
            WHERE o.status='published' AND t.status='published' AND
                 discovery_vector(t.data->>'name') @@ discovery_query(%(q)s, ' | ')
              AND (discovery_vector(t.data->>'name') || offer_document(o.data))
                  @@ discovery_query(%(q)s))
            UNION ALL SELECT * FROM catalog_external WHERE search_doc @@ discovery_query(%(q)s)
        ) AS catalog_offers"""
    if offers:
        clauses.append(
            "(team_id IS NULL OR 't:'||team_id NOT IN (SELECT scope FROM "
            "communication_unavailable))"
        )
    else:
        clauses.append(
            "id NOT IN (SELECT r.id FROM communication_unavailable u JOIN resumes r ON "
            "u.scope='p:'||r.telegram_id)"
        )
    clauses.extend(extra)
    scope = " FROM " + table + (" WHERE " + " AND ".join(clauses) if clauses else "")
    return scope


def queries(q, source=None):
    offers = isinstance(q, OfferQuery)
    scope = catalog_scope(q)
    args = q.model_dump() | {"offset": (q.page - 1) * q.size}
    factors = preferences(offers, source, args)
    labels = (
        [
            "Совпадает должность",
            "Найдены компетенции",
            "Совпадает формат работы",
            "Совпадает занятость",
            "Совпадает город",
            "Подходит оплата",
        ]
        if offers
        else [
            "Совпадает направление",
            "Найдены компетенции",
            "Подходит опыт",
            "Совпадает формат работы",
            "Совпадает занятость",
            "Подходит оплата",
        ]
    )
    reasons = [
        f"CASE WHEN ({condition}) THEN '{label}' END"
        for condition, label in zip(factors, labels, strict=False)
    ]
    for attribute, label in [
        ("direction", "Выбранное направление"),
        ("work_format", "Выбранный формат работы"),
        ("skills", "Указанные компетенции"),
        ("case_terms", "Найден опубликованный кейс"),
    ]:
        if getattr(q, attribute, None):
            reasons.append(f"'{label}'")
    if q.salary is not None:
        reasons.append(
            "CASE WHEN fields ? 'salary' THEN 'Подходит оплата' END"
            if offers
            else "'Подходит оплата'"
        )
    order = []
    if q.sort == "pay":
        order.append(
            "(fields#>>'{salary,minimum}')::numeric DESC NULLS LAST"
            if offers
            else "(data->>'salary')::numeric ASC"
        )
    if q.sort == "relevance":
        if q.q:
            title = "fields->>'title'" if offers else "data->>'position'"
            order += [
                f"(discovery_words({title})=discovery_words(%(q)s)) DESC",
                f"(discovery_vector({title}) @@ discovery_query(%(q)s)) DESC",
            ]
        order.extend(f"coalesce(({p}),false) DESC" for p in factors)
    order.extend(["sort_date DESC" if offers else "published_at DESC", "id DESC"])
    fields = (
        (OFFER_FIELDS + ",external_source,source_name,fields->>'location' AS location")
        if offers
        else RESUME_FIELDS
    )
    sql = (
        "SELECT "
        + fields
        + (
            ",array_remove(ARRAY[" + ",".join(reasons) + "]::text[],NULL) AS reasons"
            if reasons
            else ""
        )
        + scope
        + " ORDER BY "
        + ", ".join(order)
        + " LIMIT %(size)s OFFSET %(offset)s"
    )
    return "SELECT count(*) AS total" + scope, sql, args
