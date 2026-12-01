"""Public validation guidance without echoing input, credentials or exception details."""

LABELS = {
    "first_name": "Имя",
    "last_name": "Фамилия",
    "city": "Город",
    "about": "О себе",
    "position": "Желаемая должность",
    "specialization": "Специализация",
    "level": "Уровень",
    "skills": "Навыки",
    "salary": "Ожидаемый доход",
    "currency": "Валюта",
    "tax": "Налоги",
    "employment": "Тип занятости",
    "formats": "Формат работы",
    "relocation": "Готовность к переезду",
    "no_experience": "Без опыта работы",
    "experience": "Опыт работы",
    "company": "Организация",
    "role": "Должность",
    "start": "Начало работы",
    "end": "Окончание работы",
    "current": "Работаю здесь сейчас",
    "duties": "Обязанности",
    "results": "Достижения и результаты",
    "education": "Образование",
    "school": "Учебное заведение",
    "subject": "Специальность",
    "year": "Год окончания",
    "unfinished": "Обучение не завершено",
    "languages": "Языки",
    "name": "Название",
    "certificates": "Сертификаты",
    "links": "Ссылки",
    "extra": "Дополнительные сведения",
    "kind": "Тип команды",
    "activity": "Направление деятельности",
    "brief": "Краткое описание",
    "description": "Подробное описание",
    "location": "Местоположение",
    "size": "Размер команды",
    "website": "Сайт",
    "legal_name": "Юридическое наименование",
    "founded_year": "Год основания",
    "industry": "Отрасль",
    "goal": "Цель",
    "stage": "Стадия",
    "product": "Продукт или идея",
    "title": "Должность или роль",
    "direction": "Направление",
    "minimum": "Минимум",
    "maximum": "Максимум",
    "trial_min": "Минимум на испытательном сроке",
    "trial_max": "Максимум на испытательном сроке",
    "payments": "Вознаграждение проекта",
    "amount": "Сумма",
    "assignment": "Тестовое задание",
    "cash": "Гарантированная оплата",
    "unit": "Единица расчёта",
    "openings": "Открытых позиций",
    "tasks": "Задачи",
    "required_skills": "Необходимые компетенции",
    "preferred_skills": "Желательные компетенции",
    "work_format": "Формат работы",
    "schedule": "График",
    "workload": "Нагрузка",
    "duration": "Продолжительность",
    "conditions": "Дополнительные условия",
    "reply_time": "Срок первого ответа",
    "steps": "Этапы отбора",
    "purpose": "Назначение",
    "format": "Формат взаимодействия",
    "trial": "Испытательный срок",
    "bonus": "Премии и переменные выплаты",
    "terms": "Условия",
    "no_guarantee": "Отсутствие гарантированной оплаты",
    "deliverable": "Ожидаемый результат проекта",
    "project_description": "Описание проекта",
}


def public_fields(errors):
    fields = []
    for error in errors:
        location = error["loc"]
        if not location or location[0] != "body":
            continue
        path = list(location[1:])
        if path and path[0] in ("organization", "startup", "project", "job"):
            path.pop(0)
        # Unknown property names can themselves contain sensitive input.
        if any(not isinstance(p, int) and p not in LABELS for p in path):
            continue
        kind = error["type"]
        ctx = error.get("ctx", {})
        message = "Проверьте значение поля."
        if kind == "string_too_long":
            message = f"Не более {ctx['max_length']} символов."
        elif kind == "too_long":
            message = f"Не более {ctx['max_length']} записей."
        elif kind in ("int_parsing", "int_type", "int_from_float"):
            message = "Введите целое число."
        elif kind == "greater_than_equal":
            message = f"Значение должно быть не меньше {ctx['ge']}."
        elif kind == "less_than_equal":
            message = f"Значение должно быть не больше {ctx['le']}."
        elif kind == "literal_error":
            message = "Выберите допустимое значение."
        elif kind == "string_pattern_mismatch" and path[-1:] in (
            ["amount"],
            ["minimum"],
            ["maximum"],
            ["trial_min"],
            ["trial_max"],
        ):
            message = "Укажите сумму цифрами: до 14 цифр до точки и до двух знаков после неё."
        elif kind == "string_pattern_mismatch":
            message = (
                "Укажите три латинские буквы, например RUB."
                if path and path[-1] == "currency"
                else "Укажите год и месяц в формате ГГГГ-ММ."
            )
        elif kind == "invalid_work_period":
            message = (
                "Начало работы не может быть позже окончания. "
                "Для текущей работы уберите дату окончания."
            )
        elif kind == "conflicting_experience":
            path = ["no_experience"]
            message = "Уберите места работы или снимите отметку «Без опыта работы»."
        elif kind == "value_error":
            message = (
                "Укажите ссылку HTTP или HTTPS без логина, пароля и пробелов."
                if any(p in ("links", "website") for p in path)
                else "Удалите недопустимые символы."
            )
        elif kind in ("union_tag_invalid", "union_tag_not_found"):
            path = ["kind"]
            message = "Выберите тип команды."
        if not path:
            continue
        labels = [str(p + 1) if isinstance(p, int) else LABELS[p] for p in path]
        fields.append({"path": path, "message": message, "label": " → ".join(labels)})
    return fields[:20]
