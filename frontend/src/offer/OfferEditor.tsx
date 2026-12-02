import { type ReactNode, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { fieldErrors, problem } from "../api/private";
import { useAccount } from "../api/session";
import { useRememberDraft } from "../ui/drafts";
import { Button } from "../ui/FormControls";
import { FieldErrors, type FieldIssue } from "../ui/fieldErrors";
import { useDraftGuard } from "../ui/useDraftGuard";
import { useOffers } from "./api";
import { Check, Choice, Input } from "./Fields";
import { Finance } from "./Finance";
import {
  type Data,
  employment,
  formats,
  kinds,
  type Offer,
  recordPath,
  type Step,
  tests,
} from "./model";

function Section({
  name,
  first = false,
  children,
}: {
  name: string;
  first?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="record-section" open={first || undefined}>
      <summary>{name}</summary>
      <div className="record-fields">{children}</div>
    </details>
  );
}
export function OfferEditor({ initial }: { initial: Offer }) {
  const api = useOffers(),
    navigate = useNavigate(),
    key = `offer:${initial.id}`;
  const store = useAccount()?.drafts;
  const [recovered] = useState(() => store?.restore(key, initial));
  const [row, setRow] = useState(recovered?.row ?? initial),
    [d, set] = useState<Data>(recovered?.form ?? initial.data);
  const [stepKeys, setStepKeys] = useState(() => d.steps.map(() => crypto.randomUUID()));
  const [busy, working] = useState(false),
    [error, fail] = useState(""),
    [msg, notify] = useState(recovered?.restored ? "Несохранённые изменения восстановлены." : "");
  const pending = useRef(false),
    dirty = JSON.stringify(d) !== JSON.stringify(row.data);
  const [validation, setValidation] = useState<FieldIssue[]>([]);
  useRememberDraft(key, row, d, dirty);
  const allow = useDraftGuard(dirty, pending);
  async function save(preview: boolean) {
    if (!api || pending.current) return;
    pending.current = true;
    working(true);
    fail("");
    setValidation([]);
    notify("");
    try {
      if (dirty) {
        const saved = await api.save(row, d);
        setRow(saved);
        set(saved.data);
        notify("Изменения сохранены.");
      }
      if (preview) {
        allow.current = true;
        navigate(recordPath(row, "preview"));
      }
    } catch (e) {
      fail(problem(e));
      setValidation(fieldErrors(e));
    } finally {
      pending.current = false;
      working(false);
    }
  }
  function update(data: Data) {
    set(data);
    notify("");
    fail("");
    setValidation([]);
  }
  type TextKey =
    | "title"
    | "direction"
    | "brief"
    | "description"
    | "tasks"
    | "duties"
    | "required_skills"
    | "preferred_skills"
    | "experience"
    | "level"
    | "location"
    | "schedule"
    | "workload"
    | "duration"
    | "conditions"
    | "reply_time";
  const field = (k: TextKey, label: string, long = false) => (
    <Input
      path={[k]}
      label={label}
      long={long}
      value={d[k]}
      set={(v) => update({ ...d, [k]: v })}
    />
  );
  const a = d.assignment;
  return (
    <section className="record-workspace">
      <Link className="button quiet" to={`/hire/hiring?status=${row.status}`}>
        ← Найм
      </Link>
      <h1>Редактор предложения</h1>
      <p>
        {kinds[d.kind]} · {row.team_name || "Команда без названия"}
      </p>
      <div className="record-actions">
        <Button
          className="button primary"
          type="button"
          disabled={!dirty || busy}
          onClick={() => save(false)}
        >
          Сохранить
        </Button>
        <Button className="button outline" type="button" disabled={busy} onClick={() => save(true)}>
          {dirty ? "Сохранить и посмотреть" : "Предпросмотр"}
        </Button>
      </div>
      {msg && <p role="status">{msg}</p>}
      {error && <p role="alert">{error}</p>}
      <FieldErrors.Provider value={validation}>
        <fieldset className="record-editor" disabled={busy}>
          <Section first name="Основная информация">
            {field("title", "Должность или роль")}
            {field("direction", "Профессиональное направление")}
            {field("brief", "Краткое описание", true)}
            {field("description", "Подробное описание", true)}
            <Input
              numeric
              label="Открытых позиций"
              path={["openings"]}
              hint="Целое число от 1."
              value={d.openings?.toString() ?? ""}
              set={(v) => {
                if (/^\d*$/.test(v)) update({ ...d, openings: v ? Number(v) : null });
              }}
            />
            {d.kind === "project" && (
              <Input
                long
                label="Ожидаемый результат проекта"
                path={["deliverable"]}
                value={d.deliverable}
                set={(deliverable) => update({ ...d, deliverable })}
              />
            )}
          </Section>
          <Section name="Задачи и требования">
            {field("tasks", "Задачи", true)}
            {field("duties", "Обязанности", true)}
            {field("required_skills", "Необходимые компетенции", true)}
            {field("preferred_skills", "Желательные компетенции", true)}
            {field("experience", "Требуемый опыт", true)}
            {field("level", "Уровень квалификации")}
            <Check
              label="Рассматриваем кандидатов без опыта"
              value={d.no_experience}
              set={(no_experience) => update({ ...d, no_experience })}
            />
          </Section>
          <Section name="Условия сотрудничества">
            <Choice
              label="Занятость"
              options={employment}
              value={d.employment}
              set={(employment) => update({ ...d, employment })}
            />
            <Choice
              label="Формат работы"
              options={formats}
              value={d.work_format}
              set={(work_format) => update({ ...d, work_format })}
            />
            {field("location", "Местоположение")}
            {field("schedule", "График")}
            {field("workload", "Нагрузка")}
            {field("duration", "Продолжительность сотрудничества")}
            <Choice
              label="Переезд"
              options={{ yes: "Возможен", no: "Не предусмотрен" }}
              value={d.relocation === null ? null : d.relocation ? "yes" : "no"}
              set={(v) => update({ ...d, relocation: v === null ? null : v === "yes" })}
            />
            {field("conditions", "Дополнительные условия", true)}
          </Section>
          <Section name="Вознаграждение">
            <Finance data={d} set={update} />
          </Section>
          <Section name="Этапы отбора">
            {field("reply_time", "Срок первого ответа")}
            {d.steps.map((s, i) => (
              <fieldset key={stepKeys[i]}>
                <legend>Этап {i + 1}</legend>
                {(
                  Object.entries({
                    name: "Название этапа",
                    purpose: "Цель этапа",
                    duration: "Длительность этапа",
                    format: "Формат взаимодействия",
                  }) as [keyof Step, string][]
                ).map(([k, label]) => (
                  <Input
                    key={k}
                    path={["steps", i, k]}
                    label={label}
                    long={k === "purpose"}
                    value={s[k]}
                    set={(v) =>
                      update({
                        ...d,
                        steps: d.steps.map((old, j) => (j === i ? { ...old, [k]: v } : old)),
                      })
                    }
                  />
                ))}
                <Button
                  type="button"
                  className="button quiet"
                  onClick={() => {
                    setStepKeys((keys) => keys.filter((_, j) => i !== j));
                    update({ ...d, steps: d.steps.filter((_, j) => i !== j) });
                  }}
                >
                  Удалить этап
                </Button>
              </fieldset>
            ))}
            <Button
              className="button outline"
              type="button"
              onClick={() => {
                setStepKeys((keys) => [...keys, crypto.randomUUID()]);
                update({
                  ...d,
                  steps: [...d.steps, { name: "", purpose: "", duration: "", format: "" }],
                });
              }}
            >
              Добавить этап
            </Button>
          </Section>
          <Section name="Тестовое задание">
            <Choice
              label="Вид тестового задания"
              options={tests}
              value={a.kind}
              set={(kind) =>
                update({
                  ...d,
                  assignment: {
                    ...(kind === "none" || kind === null
                      ? { purpose: "", duration: "", description: "", terms: "" }
                      : a),
                    kind,
                    amount: null,
                    currency: null,
                  },
                })
              }
            />
            {a.kind && a.kind !== "none" && (
              <>
                {(["purpose", "duration", "description", "terms"] as const).map((k, i) => (
                  <Input
                    key={k}
                    path={["assignment", k]}
                    label={
                      [
                        "Назначение задания",
                        "Длительность задания",
                        "Описание задания",
                        "Условия оплаты задания",
                      ][i]
                    }
                    long={k !== "duration"}
                    value={a[k]}
                    set={(v) => update({ ...d, assignment: { ...a, [k]: v } })}
                  />
                ))}
                {a.kind === "paid" && (
                  <>
                    <Input
                      numeric
                      label="Сумма за задание"
                      path={["assignment", "amount"]}
                      hint="Положительная сумма, до двух знаков после точки."
                      value={a.amount}
                      set={(v) =>
                        update({ ...d, assignment: { ...a, amount: v.replace(",", ".") || null } })
                      }
                    />
                    <Input
                      label="Валюта задания"
                      path={["assignment", "currency"]}
                      limit={3}
                      hint="Три латинские буквы, например RUB."
                      value={a.currency}
                      set={(v) =>
                        update({ ...d, assignment: { ...a, currency: v.toUpperCase() || null } })
                      }
                    />
                  </>
                )}
              </>
            )}
          </Section>
        </fieldset>
      </FieldErrors.Provider>
    </section>
  );
}
