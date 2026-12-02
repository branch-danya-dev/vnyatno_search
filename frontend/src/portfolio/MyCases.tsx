import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useRead, useSubmit } from "../interaction/model";
import { Button } from "../ui/FormControls";
import { ownPath, type Page } from "./model";
import { Card, Pages } from "./Views";
export function MyCases() {
  const [params, setParams] = useSearchParams(),
    open = params.get("cases") === "1";
  const [page, setPage] = useState(1),
    r = useRead<Page>(open ? ownPath + "?page=" + page : null),
    op = useSubmit(),
    nav = useNavigate();
  return (
    <section className="resume-list" aria-label="Мои кейсы">
      <h2>Мои кейсы</h2>
      <div className="record-actions">
        <Button
          type="button"
          className="button outline"
          disabled={!r.request || op.busy}
          onClick={() =>
            void op.run(async () => {
              if (!r.request) return;
              const row = await r.request(ownPath, { method: "POST" });
              nav("/portfolio/" + row.id + "/edit");
            })
          }
        >
          Добавить кейс
        </Button>
        <Button
          type="button"
          className="button quiet"
          aria-expanded={open}
          onClick={() => {
            const next = new URLSearchParams(params);
            if (open) next.delete("cases");
            else next.set("cases", "1");
            setParams(next, { replace: true });
          }}
        >
          Управление кейсами
        </Button>
      </div>
      {op.error && <p role="alert">{op.error}</p>}
      {open &&
        (r.error ? (
          <p role="alert">
            {r.error}{" "}
            <Button type="button" onClick={r.refresh}>
              Повторить
            </Button>
          </p>
        ) : r.data ? (
          <>
            {!r.data.total && <p>Кейсов пока нет.</p>}
            {r.data.items.map((row) => (
              <Card key={row.id} row={row} mine />
            ))}
            <Pages {...r.data} change={setPage} />
          </>
        ) : (
          <p role="status">Загрузка кейсов…</p>
        ))}
    </section>
  );
}
