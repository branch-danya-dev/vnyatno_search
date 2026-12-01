import { Check, Choice, Input } from "./Fields";
import {
  type Cash,
  type Data,
  emptyCash,
  monetary,
  type PayKind,
  type Payment,
  payKinds,
} from "./model";

const amount = (v: string) => v.trim().replace(",", ".") || null;
const currency = (v: string) => v.toUpperCase().trim() || null;

function CashFields({
  value: c,
  set,
  salary = false,
}: {
  value: Cash;
  set: (value: Cash) => void;
  salary?: boolean;
}) {
  return (
    <>
      <Input
        numeric
        label="Гарантированная сумма от"
        value={c.minimum}
        set={(v) => set({ ...c, minimum: amount(v) })}
      />
      <Input
        numeric
        label={salary ? "Гарантированная сумма до" : "Верхняя граница, если указан диапазон"}
        value={c.maximum}
        set={(v) => set({ ...c, maximum: amount(v) })}
      />
      <Input
        label="Валюта (RUB, USD…)"
        value={c.currency}
        set={(v) => set({ ...c, currency: currency(v) })}
      />
      {salary ? (
        <Choice
          label="Период оплаты"
          value={c.unit || null}
          options={{
            час: "Час",
            смена: "Смена",
            день: "День",
            неделя: "Неделя",
            месяц: "Месяц",
            год: "Год",
          }}
          set={(v) => set({ ...c, unit: v ?? "" })}
        />
      ) : (
        <Input
          label="Единица расчёта или период"
          value={c.unit}
          set={(v) => set({ ...c, unit: v })}
        />
      )}
    </>
  );
}
export function Finance({ data: d, set }: { data: Data; set: (data: Data) => void }) {
  if (d.kind === "job") {
    const s = d.salary;
    const patch = (p: Partial<typeof s>) => set({ ...d, salary: { ...s, ...p } });
    return (
      <>
        <CashFields salary value={s} set={patch} />
        <Choice
          label="Налоги"
          value={s.tax}
          options={{ gross: "До вычета налогов", net: "После вычета налогов" }}
          set={(tax) => patch({ tax })}
        />
        <Choice
          label="Испытательный срок"
          value={s.trial}
          options={{
            none: "Без испытательного срока",
            same: "Та же гарантированная оплата",
            other: "Другая гарантированная оплата",
          }}
          set={(trial) => patch({ trial, trial_min: null, trial_max: null })}
        />
        {s.trial === "other" && (
          <>
            <Input
              numeric
              label="На испытательном сроке от"
              value={s.trial_min}
              set={(v) => patch({ trial_min: amount(v) })}
            />
            <Input
              numeric
              label="На испытательном сроке до"
              value={s.trial_max}
              set={(v) => patch({ trial_max: amount(v) })}
            />
          </>
        )}
        <Input
          long
          label="Премии и переменные выплаты"
          value={s.bonus}
          set={(bonus) => patch({ bonus })}
        />
      </>
    );
  }
  const update = (k: PayKind, change: Partial<Payment>) =>
    set({ ...d, payments: d.payments.map((p) => (p.kind === k ? { ...p, ...change } : p)) });
  return (
    <>
      <p>Выберите один или несколько компонентов вознаграждения.</p>
      {(Object.keys(payKinds) as PayKind[]).map((k) => {
        const p = d.payments.find((x) => x.kind === k);
        return (
          <div key={k} className="record-fields">
            <Check
              value={!!p}
              label={payKinds[k]}
              set={(on) =>
                set({
                  ...d,
                  payments: on
                    ? [
                        ...d.payments.filter((x) => x.kind !== "unpaid" && k !== "unpaid"),
                        {
                          kind: k,
                          cash: monetary(k) ? emptyCash() : null,
                          terms: "",
                          no_guarantee: false,
                        },
                      ]
                    : d.payments.filter((x) => x.kind !== k),
                })
              }
            />
            {p &&
              (p.cash ? (
                <CashFields value={p.cash} set={(cash) => update(k, { cash })} />
              ) : k === "unpaid" ? (
                <Check
                  label="Гарантированного вознаграждения нет"
                  value={p.no_guarantee}
                  set={(no_guarantee) => update(k, { no_guarantee })}
                />
              ) : (
                <Input
                  long
                  label="Размер доли или механизм определения"
                  value={p.terms}
                  set={(terms) => update(k, { terms })}
                />
              ))}
          </div>
        );
      })}
    </>
  );
}
