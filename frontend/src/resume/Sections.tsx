import { createContext, type ReactNode, useContext } from "react";
import { Button, Checkbox, Select } from "../ui/FormControls";
import { TextField as Field } from "../ui/TextField";
import { employment, formats, newJob, newStudy, periods, type ResumeData } from "./model";

type Props = { data: ResumeData; change: (patch: Partial<ResumeData>) => void };
function Check({
  label,
  checked,
  set,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  set: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="resume-check">
      <Checkbox checked={checked} disabled={disabled} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );
}
function Choices<K extends string>({
  title,
  options,
  values,
  set,
}: {
  title: string;
  options: Record<K, string>;
  values: K[];
  set: (v: K[]) => void;
}) {
  return (
    <fieldset>
      <legend>{title}</legend>
      {(Object.keys(options) as K[]).map((k) => (
        <Check
          key={k}
          label={options[k]}
          checked={values.includes(k)}
          set={(on) => set(on ? [...values, k] : values.filter((i) => i !== k))}
        />
      ))}
    </fieldset>
  );
}
function Items<T>({
  items,
  newItem,
  set,
  title,
  add,
  children,
}: {
  items: T[];
  newItem: () => T;
  set: (v: T[]) => void;
  title: string;
  add: string;
  children: (row: T, patch: (v: Partial<T>) => void, index: number) => ReactNode;
}) {
  return (
    <>
      {items.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: These ordered, fully controlled fields have no local record state.
        <fieldset key={index}>
          <legend>
            {title} {index + 1}
          </legend>
          {children(
            row,
            (p) => set(items.map((r, i) => (i === index ? { ...r, ...p } : r))),
            index,
          )}
          <Button
            className="button quiet"
            type="button"
            onClick={() => set(items.filter((_, i) => i !== index))}
          >
            Убрать запись
          </Button>
        </fieldset>
      ))}
      <Button className="button outline" type="button" onClick={() => set([...items, newItem()])}>
        {add}
      </Button>
    </>
  );
}
const VisibleSections = createContext<readonly string[]>([]);
const groups = [
  ["Основная информация", "Специализация"],
  ["Опыт", "Компетенции"],
  ["Условия работы"],
  ["Образование", "Языки", "Дополнительная информация"],
];
function Section({ title, children }: { title: string; children: ReactNode }) {
  if (!useContext(VisibleSections).includes(title)) return null;
  return (
    <section className="resume-section">
      <h3>{title}</h3>
      <div className="resume-fields">{children}</div>
    </section>
  );
}
export function Sections({
  data: d,
  change,
  photo,
  step,
  creating,
}: { photo: ReactNode; step: number; creating: boolean } & Props) {
  const text = (
    key:
      | "first_name"
      | "last_name"
      | "city"
      | "about"
      | "position"
      | "specialization"
      | "level"
      | "extra",
    label: string,
    long = false,
  ) => (
    <Field
      label={label}
      path={[key]}
      value={d[key]}
      set={(v) => change({ [key]: v })}
      long={long}
    />
  );
  const lines = (key: "skills" | "certificates" | "links", label: string) => (
    <Field
      label={label}
      path={[key]}
      limit={null}
      hint={
        key === "links"
          ? "До 20 ссылок, до 2000 символов в каждой."
          : "До 50 записей, до 200 символов в каждой."
      }
      value={d[key].join("\n")}
      set={(v) => change({ [key]: v.split("\n") })}
      long
    />
  );
  return (
    <VisibleSections.Provider
      value={
        creating
          ? (groups[step - 1] ?? [])
          : ([
              groups[0],
              ["Опыт"],
              groups[2],
              ["Образование", "Языки"],
              [],
              ["Компетенции"],
              [],
              ["Дополнительная информация"],
            ][step - 1] ?? [])
      }
    >
      <Section title="Основная информация">
        {text("first_name", "Имя")}
        {text("last_name", "Фамилия")}
        {photo}
      </Section>
      <Section title="Специализация">
        {text("position", "Желаемая должность")}
        {text("specialization", "Профессиональная специализация")}
        {text("level", "Уровень квалификации")}
      </Section>
      <Section title="Условия работы">
        {text("city", "Город")}
        <Field
          label="Ожидаемый доход"
          path={["salary"]}
          hint="Целое число от 0 до 1 000 000 000 000."
          type="number"
          value={d.salary?.toString() ?? ""}
          set={(v) => change({ salary: v === "" ? null : Number(v) })}
        />
        <Field
          label="Валюта (код, например RUB)"
          path={["currency"]}
          limit={3}
          value={d.currency}
          set={(v) => change({ currency: v.toUpperCase() })}
        />
        <label className="resume-field">
          <span id="salary-tax-label">Налоги</span>
          <Select
            aria-labelledby="salary-tax-label"
            value={d.tax}
            onChange={(e) => change({ tax: e.target.value as "gross" | "net" })}
          >
            <option value="net">После вычета налогов</option>
            <option value="gross">До вычета налогов</option>
          </Select>
        </label>
        <label className="resume-field">
          <span id="salary-period">Период оплаты</span>
          <Select
            aria-labelledby="salary-period"
            value={d.salary_period ?? ""}
            onChange={(e) =>
              change({ salary_period: (e.target.value as ResumeData["salary_period"]) || null })
            }
          >
            <option value="">Не указан</option>
            {periods.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </Select>
        </label>
        <Choices
          title="Тип занятости"
          options={employment}
          values={d.employment}
          set={(v) => change({ employment: v })}
        />
        <Choices
          title="Формат работы"
          options={formats}
          values={d.formats}
          set={(v) => change({ formats: v })}
        />
        <label className="resume-field">
          <span id="relocation-label">Готовность к переезду</span>
          <Select
            aria-labelledby="relocation-label"
            value={d.relocation === null ? "" : String(d.relocation)}
            onChange={(e) =>
              change({ relocation: e.target.value === "" ? null : e.target.value === "true" })
            }
          >
            <option value="">Не указана</option>
            <option value="true">Готов(а)</option>
            <option value="false">Не готов(а)</option>
          </Select>
        </label>
      </Section>
      <Section title="Опыт">
        <Check
          label="Без опыта работы"
          checked={d.no_experience}
          disabled={d.experience.length > 0}
          set={(v) => change({ no_experience: v })}
        />
        {!d.no_experience && (
          <Items
            items={d.experience}
            newItem={newJob}
            set={(v) => change({ experience: v })}
            title="Место работы"
            add="Добавить место работы"
          >
            {(r, p, i) => (
              <>
                <Field
                  label="Организация"
                  path={["experience", i, "company"]}
                  value={r.company}
                  set={(v) => p({ company: v })}
                />
                <Field
                  label="Должность"
                  path={["experience", i, "role"]}
                  value={r.role}
                  set={(v) => p({ role: v })}
                />
                <Field
                  label="Начало работы"
                  path={["experience", i, "start"]}
                  type="month"
                  value={r.start ?? ""}
                  set={(v) => p({ start: v || null })}
                />
                <Check
                  label="Работаю здесь сейчас"
                  checked={r.current}
                  set={(v) => p({ current: v, end: v ? null : r.end })}
                />
                {!r.current && (
                  <Field
                    label="Окончание работы"
                    path={["experience", i, "end"]}
                    type="month"
                    value={r.end ?? ""}
                    set={(v) => p({ end: v || null })}
                  />
                )}
                <Field
                  label="Обязанности"
                  path={["experience", i, "duties"]}
                  value={r.duties}
                  set={(v) => p({ duties: v })}
                  long
                />
                <Field
                  label="Достижения и результаты"
                  path={["experience", i, "results"]}
                  value={r.results}
                  set={(v) => p({ results: v })}
                  long
                />
              </>
            )}
          </Items>
        )}
      </Section>
      <Section title="Компетенции">
        {text("about", "О себе", true)}
        {lines("skills", "Навыки, по одному на строке")}
      </Section>
      <Section title="Образование">
        <Items
          items={d.education}
          newItem={newStudy}
          set={(v) => change({ education: v })}
          title="Образование"
          add="Добавить образование"
        >
          {(r, p, i) => (
            <>
              <Field
                label="Учебное заведение"
                path={["education", i, "school"]}
                value={r.school}
                set={(v) => p({ school: v })}
              />
              <Field
                label="Специальность"
                path={["education", i, "subject"]}
                value={r.subject}
                set={(v) => p({ subject: v })}
              />
              <Field
                label="Уровень образования"
                path={["education", i, "level"]}
                value={r.level}
                set={(v) => p({ level: v })}
              />
              <Field
                label="Год окончания"
                path={["education", i, "year"]}
                hint="Целое число от 1900 до 2100."
                type="number"
                value={r.year?.toString() ?? ""}
                set={(v) => p({ year: v ? Number(v) : null })}
              />
              <Check
                label="Обучение не завершено"
                checked={r.unfinished}
                set={(v) => p({ unfinished: v })}
              />
            </>
          )}
        </Items>
      </Section>
      <Section title="Языки">
        <Items
          items={d.languages}
          newItem={() => ({ name: "", level: "" })}
          set={(v) => change({ languages: v })}
          title="Язык"
          add="Добавить язык"
        >
          {(r, p, i) => (
            <>
              <Field
                label="Язык"
                path={["languages", i, "name"]}
                value={r.name}
                set={(v) => p({ name: v })}
              />
              <Field
                label="Уровень владения"
                path={["languages", i, "level"]}
                value={r.level}
                set={(v) => p({ level: v })}
              />
            </>
          )}
        </Items>
      </Section>
      <Section title="Дополнительная информация">
        {lines("certificates", "Сертификаты, по одному на строке")}
        {lines("links", "Ссылки HTTP или HTTPS, по одной на строке")}
        {text("extra", "Дополнительные сведения", true)}
      </Section>
    </VisibleSections.Provider>
  );
}
