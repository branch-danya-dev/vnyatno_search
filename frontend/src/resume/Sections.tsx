import { type ReactNode, useId } from "react";
import { employment, formats, newJob, newStudy, type ResumeData } from "./model";

type Props = { data: ResumeData; change: (patch: Partial<ResumeData>) => void };
function Field({
  label,
  value,
  set,
  type = "text",
  long = false,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  type?: string;
  long?: boolean;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="resume-field">
      {label}
      {long ? (
        <textarea id={id} value={value} rows={3} onChange={(e) => set(e.target.value)} />
      ) : (
        <input id={id} type={type} value={value} onChange={(e) => set(e.target.value)} />
      )}
    </label>
  );
}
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
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => set(e.target.checked)}
      />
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
  children: (row: T, patch: (v: Partial<T>) => void) => ReactNode;
}) {
  return (
    <>
      {items.map((row, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: These ordered, fully controlled fields have no local record state.
        <fieldset key={index}>
          <legend>
            {title} {index + 1}
          </legend>
          {children(row, (p) => set(items.map((r, i) => (i === index ? { ...r, ...p } : r))))}
          <button
            className="button quiet"
            type="button"
            onClick={() => set(items.filter((_, i) => i !== index))}
          >
            Убрать запись
          </button>
        </fieldset>
      ))}
      <button className="button outline" type="button" onClick={() => set([...items, newItem()])}>
        {add}
      </button>
    </>
  );
}
function Section({
  title,
  children,
  first = false,
}: {
  title: string;
  children: ReactNode;
  first?: boolean;
}) {
  return (
    <details className="resume-section" open={first}>
      <summary>{title}</summary>
      <div className="resume-fields">{children}</div>
    </details>
  );
}
export function Sections({ data: d, change, photo }: { photo: ReactNode } & Props) {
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
  ) => <Field label={label} value={d[key]} set={(v) => change({ [key]: v })} long={long} />;
  const lines = (key: "skills" | "certificates" | "links", label: string) => (
    <Field
      label={label}
      value={d[key].join("\n")}
      set={(v) => change({ [key]: v.split("\n") })}
      long
    />
  );
  return (
    <>
      <Section title="Основная информация" first>
        {text("first_name", "Имя")}
        {text("last_name", "Фамилия")}
        {text("city", "Город")}
        {text("about", "О себе", true)}
        {photo}
      </Section>
      <Section title="Специализация">
        {text("position", "Желаемая должность")}
        {text("specialization", "Профессиональная специализация")}
        {text("level", "Уровень квалификации")}
      </Section>
      <Section title="Условия работы">
        <Field
          label="Ожидаемый доход"
          type="number"
          value={d.salary?.toString() ?? ""}
          set={(v) => change({ salary: v === "" ? null : Number(v) })}
        />
        <Field
          label="Валюта (код, например RUB)"
          value={d.currency}
          set={(v) => change({ currency: v.toUpperCase() })}
        />
        <label className="resume-field">
          <span id="salary-tax-label">Налоги</span>
          <select
            aria-labelledby="salary-tax-label"
            value={d.tax}
            onChange={(e) => change({ tax: e.target.value as "gross" | "net" })}
          >
            <option value="net">После вычета налогов</option>
            <option value="gross">До вычета налогов</option>
          </select>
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
          <select
            aria-labelledby="relocation-label"
            value={d.relocation === null ? "" : String(d.relocation)}
            onChange={(e) =>
              change({ relocation: e.target.value === "" ? null : e.target.value === "true" })
            }
          >
            <option value="">Не указана</option>
            <option value="true">Готов(а)</option>
            <option value="false">Не готов(а)</option>
          </select>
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
            {(r, p) => (
              <>
                <Field label="Организация" value={r.company} set={(v) => p({ company: v })} />
                <Field label="Должность" value={r.role} set={(v) => p({ role: v })} />
                <Field
                  label="Начало работы"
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
                    type="month"
                    value={r.end ?? ""}
                    set={(v) => p({ end: v || null })}
                  />
                )}
                <Field label="Обязанности" value={r.duties} set={(v) => p({ duties: v })} long />
                <Field
                  label="Достижения и результаты"
                  value={r.results}
                  set={(v) => p({ results: v })}
                  long
                />
              </>
            )}
          </Items>
        )}
      </Section>
      <Section title="Компетенции">{lines("skills", "Навыки, по одному на строке")}</Section>
      <Section title="Образование">
        <Items
          items={d.education}
          newItem={newStudy}
          set={(v) => change({ education: v })}
          title="Образование"
          add="Добавить образование"
        >
          {(r, p) => (
            <>
              <Field label="Учебное заведение" value={r.school} set={(v) => p({ school: v })} />
              <Field label="Специальность" value={r.subject} set={(v) => p({ subject: v })} />
              <Field label="Уровень образования" value={r.level} set={(v) => p({ level: v })} />
              <Field
                label="Год окончания"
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
          {(r, p) => (
            <>
              <Field label="Язык" value={r.name} set={(v) => p({ name: v })} />
              <Field label="Уровень владения" value={r.level} set={(v) => p({ level: v })} />
            </>
          )}
        </Items>
      </Section>
      <Section title="Дополнительная информация">
        {lines("certificates", "Сертификаты, по одному на строке")}
        {lines("links", "Ссылки HTTP или HTTPS, по одной на строке")}
        {text("extra", "Дополнительные сведения", true)}
      </Section>
    </>
  );
}
