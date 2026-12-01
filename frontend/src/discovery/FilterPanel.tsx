import { useEffect, useRef, useState } from "react";
import { useRead } from "../interaction/model";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { type Catalog, type Filters, fields, invalid, normalize } from "./filters";
export function FilterPanel({
  catalog,
  tab,
  initial,
  apply,
  close,
}: {
  catalog: Catalog;
  tab: string;
  initial: Filters;
  apply: (f: Filters) => void;
  close: () => void;
}) {
  const [values, set] = useState(initial),
    [error, fail] = useState("");
  const sources = useRead<{ code: string; name: string }[]>(
    catalog === "offers" ? "/api/v1/vacancy-sources" : null,
  );
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  useTelegramBack(close, 5, true);
  return (
    <dialog ref={ref} className="discovery-sheet" aria-labelledby="filter-heading" onCancel={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = normalize(catalog, tab, values),
            message = invalid(f);
          if (message) fail(message);
          else apply(f);
        }}
      >
        <div className="sheet-heading">
          <h2 id="filter-heading">Фильтры</h2>
          <button className="button quiet" type="button" onClick={close}>
            Закрыть
          </button>
        </div>
        <div className="discovery-filter-grid">
          {fields(catalog, tab, values).map(({ key, label, options, type }) => {
            if (key === "origin")
              options = {
                internal: "Только во внятно",
                external: "Внешние вакансии",
                ...Object.fromEntries(
                  (Array.isArray(sources.data) ? sources.data : []).map((x) => [x.code, x.name]),
                ),
              };
            const update = (v: string) => {
              set((prev) => ({ ...prev, [key]: key === "currency" ? v.toUpperCase() : v }));
              fail("");
            };
            return (
              <label className="record-field" htmlFor={`input-${key}`} key={key}>
                <span id={`filter-${key}`}>{label}</span>
                {options ? (
                  <select
                    id={`input-${key}`}
                    aria-labelledby={`filter-${key}`}
                    value={values[key] || (key === "sort" ? "relevance" : "")}
                    onChange={(e) => update(e.target.value)}
                  >
                    {key !== "sort" && (
                      <option value="">
                        {key === "origin" ? "Все предложения" : "Любой вариант"}
                      </option>
                    )}
                    {Object.entries(options).map(([v, name]) => (
                      <option key={v} value={v}>
                        {name}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    id={`input-${key}`}
                    type={type || "text"}
                    value={values[key] || ""}
                    maxLength={key === "currency" ? 3 : 100}
                    min={type === "number" ? 0 : undefined}
                    step={key === "salary" ? "0.01" : undefined}
                    onChange={(e) => update(e.target.value)}
                  />
                )}
              </label>
            );
          })}
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="record-actions">
          <button
            className="button outline"
            type="button"
            onClick={() => {
              set({});
              fail("");
            }}
          >
            Сбросить фильтры
          </button>
          <button type="submit" className="button primary">
            Применить
          </button>
        </div>
      </form>
    </dialog>
  );
}
