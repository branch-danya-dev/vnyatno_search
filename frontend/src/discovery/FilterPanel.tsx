import { type ReactNode, useState } from "react";
import { useRead } from "../interaction/model";
import { BottomSheet } from "../ui/BottomSheet";
import { Button, Input, Select } from "../ui/FormControls";
import { type Catalog, type Filters, fields, invalid, normalize } from "./filters";

const filterGroups: [string, string[]][] = [
  [
    "Условия работы",
    ["direction", "work_format", "employment", "location", "no_experience", "origin", "sort"],
  ],
  [
    "Оплата",
    [
      "currency",
      "salary",
      "tax",
      "period",
      "salary_mode",
      "salary_state",
      "include_unknown_pay",
      "project_model",
    ],
  ],
  [
    "Опыт и навыки",
    [
      "skills",
      "experience",
      "case_terms",
      "level",
      "min_months",
      "max_months",
      "language",
      "relocation",
    ],
  ],
  ["Отбор и сроки", ["reply_time", "min_steps", "max_steps", "assignment", "since", "until"]],
];

export function FilterPanel({
  catalog,
  tab,
  initial,
  saved,
  apply,
  close,
}: {
  catalog: Catalog;
  tab: string;
  initial: Filters;
  saved?: (f: Filters, validate: () => boolean) => ReactNode;
  apply: (f: Filters) => void;
  close: () => void;
}) {
  const [values, set] = useState(initial),
    [error, fail] = useState("");
  const sources = useRead<{ code: string; name: string }[]>(
    catalog === "offers" ? "/api/v1/vacancy-sources" : null,
  );
  const normalized = normalize(catalog, tab, values);
  function validate() {
    const message = invalid(normalized);
    fail(message);
    return !message;
  }
  return (
    <BottomSheet title="Фильтры" close={close}>
      <form
        className="sheet-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (validate()) apply(normalized);
        }}
      >
        <div className="sheet-scroll">
          {saved?.(normalized, validate)}
          <div className="filter-groups">
            {filterGroups.map(([label, keys]) => {
              const group = fields(catalog, tab, values).filter((f) => keys.includes(f.key));
              return (
                !!group.length && (
                  <details
                    className="filter-group"
                    open={label === "Условия работы" || group.some((f) => initial[f.key])}
                    key={label}
                  >
                    <summary>{label}</summary>
                    <div className="discovery-filter-grid">
                      {group.map(({ key, label, options, type }) => {
                        if (key === "origin")
                          options = {
                            internal: "Только во внятно",
                            external: "Внешние вакансии",
                            ...Object.fromEntries(
                              (Array.isArray(sources.data) ? sources.data : []).map((x) => [
                                x.code,
                                x.name,
                              ]),
                            ),
                          };
                        const update = (v: string) => {
                          set((prev) => ({
                            ...prev,
                            [key]: key === "currency" ? v.toUpperCase() : v,
                          }));
                          fail("");
                        };
                        return (
                          <label className="record-field" htmlFor={`input-${key}`} key={key}>
                            <span id={`filter-${key}`}>{label}</span>
                            {options ? (
                              <Select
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
                              </Select>
                            ) : (
                              <Input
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
                  </details>
                )
              );
            })}
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        <div className="record-actions sheet-actions">
          <Button
            className="button outline"
            type="button"
            onClick={() => {
              set({});
              fail("");
            }}
          >
            Сбросить фильтры
          </Button>
          <Button type="submit" className="button primary">
            Применить
          </Button>
        </div>
      </form>
    </BottomSheet>
  );
}
