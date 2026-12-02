import { ArrowLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";

export function EditorFlow({
  title,
  labels,
  summaries,
  step,
  creating,
  busy,
  dirty,
  choose,
  save,
  children,
}: {
  title: string;
  labels: readonly string[];
  summaries?: readonly string[];
  step: number;
  creating: boolean;
  busy: boolean;
  dirty: boolean;
  choose: (step: number) => void;
  save: () => void;
  children: ReactNode;
}) {
  const titleRef = useRef<HTMLHeadingElement>(null);
  const previous = useRef(step);
  const backwards = previous.current > step;
  useEffect(() => {
    if (previous.current !== step) {
      titleRef.current?.focus({ preventScroll: true });
      titleRef.current?.scrollIntoView({ block: "nearest" });
    }
    previous.current = step;
  }, [step]);
  return (
    <section className="ui-flow" aria-label={title}>
      <h1>{title}</h1>
      {step === 0 ? (
        <div className="ui-section-index">
          {labels.map((label, i) => (
            <button type="button" key={label} aria-label={label} onClick={() => choose(i + 1)}>
              <span>
                {label}
                {summaries?.[i] && <small>{summaries[i]}</small>}
              </span>
              <ChevronRight aria-hidden="true" size={16} />
            </button>
          ))}
        </div>
      ) : (
        <>
          {creating ? (
            <>
              <small>
                Шаг {step} из {labels.length}
              </small>
              <div className="ui-progress" aria-hidden="true">
                {labels.map((label, i) => (
                  <i key={label} data-done={i < step} />
                ))}
              </div>
            </>
          ) : (
            <button
              type="button"
              className="button quiet"
              disabled={busy}
              onClick={() => choose(0)}
            >
              <ArrowLeft size={16} />К разделам
            </button>
          )}
          <h2 tabIndex={-1} ref={titleRef}>
            {labels[step - 1]}
          </h2>
          <div key={step} data-back={backwards} className="ui-flow-page">
            {children}
          </div>
          <div className="record-actions">
            {creating && step > 1 && (
              <button
                className="button outline"
                type="button"
                disabled={busy}
                onClick={() => choose(step - 1)}
              >
                Назад
              </button>
            )}
            {creating && step < labels.length && (
              <button
                className="button primary"
                type="button"
                disabled={busy}
                onClick={() => choose(step + 1)}
              >
                Далее
              </button>
            )}
            {creating && step === labels.length && (
              <button
                className="button primary"
                type="button"
                disabled={busy}
                onClick={() => choose(0)}
              >
                Завершить создание
              </button>
            )}
            <button
              className="button outline"
              type="button"
              disabled={busy || !dirty}
              onClick={save}
            >
              {creating ? "Сохранить черновик" : "Сохранить изменения"}
            </button>
          </div>
        </>
      )}
    </section>
  );
}

export function useEditorSection() {
  const [params, setParams] = useSearchParams();
  const raw = Number(params.get("section"));
  const value = Number.isInteger(raw) && raw >= 1 && raw <= 9 ? raw : 0;
  function select(step: number) {
    const changed = new URLSearchParams(params);
    if (step) changed.set("section", String(step));
    else changed.delete("section");
    if (changed.toString() !== params.toString())
      setParams(changed, { replace: true, state: window.history.state?.usr });
  }
  return [value, select] as const;
}
