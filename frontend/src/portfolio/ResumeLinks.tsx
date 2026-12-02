import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { json, useRead, useSubmit } from "../interaction/model";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { Button } from "../ui/FormControls";
import { move, ownPath, type Page, statuses } from "./model";
import { Pages } from "./Views";

type Item = { id: string; title: string; status: keyof typeof statuses };
type Links = { items: Item[]; version: number };
export function ResumeLinks() {
  const { rid } = useParams(),
    navigate = useNavigate(),
    url = "/api/v1/me/resumes/" + rid + "/portfolio";
  const { data, error, request, refresh } = useRead<Links>(url),
    [page, setPage] = useState(1),
    choices = useRead<Page>(ownPath + "?page=" + page);
  const [edit, set] = useState<Links | null>(null),
    [notice, tell] = useState("");
  const current = edit || data,
    send = useSubmit();
  const back = () => {
    if (edit && !window.confirm("Выйти без сохранения связей?")) return;
    if ((window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate("/work/profile");
  };
  useTelegramBack(back, 3, true);
  function update(items: Item[]) {
    if (current) {
      set({ ...current, items });
      tell("");
    }
  }
  return (
    <div className="scroll-area">
      <main className="team-public record-workspace">
        <Button type="button" className="button quiet" onClick={back}>
          ← Назад
        </Button>
        <h1>Портфолио в резюме</h1>
        <p>Выбранные работы отображаются первыми. Другим участникам видны опубликованные кейсы.</p>
        {current && (
          <>
            <h2>Прикреплённые работы</h2>
            {!current.items.length && <p>Пока нет прикреплённых работ.</p>}
            <ol>
              {current.items.map((r, i) => (
                <li key={r.id}>
                  {r.title || "Без названия"} · {statuses[r.status]}
                  <div className="record-actions">
                    <Button
                      type="button"
                      disabled={i === 0}
                      onClick={() => update(move(current.items, i, -1))}
                    >
                      Выше
                    </Button>
                    <Button
                      type="button"
                      disabled={i === current.items.length - 1}
                      onClick={() => update(move(current.items, i, 1))}
                    >
                      Ниже
                    </Button>
                    <Button
                      type="button"
                      onClick={() => update(current.items.filter((v) => v.id !== r.id))}
                    >
                      Открепить
                    </Button>
                  </div>
                </li>
              ))}
            </ol>
            <h2>Мои кейсы</h2>
            {choices.data?.items
              .filter((r) => !current.items.some((v) => v.id === r.id))
              .map((r) => (
                <div key={r.id}>
                  <Button
                    className="button outline"
                    type="button"
                    onClick={() =>
                      update([
                        ...current.items,
                        { id: r.id, title: r.card.title, status: r.status },
                      ])
                    }
                  >
                    Прикрепить · {r.card.title || "Без названия"}
                  </Button>
                </div>
              ))}
            {choices.data && <Pages {...choices.data} change={setPage} />}
            <Button
              type="button"
              disabled={!edit || send.busy}
              className="button primary"
              onClick={() =>
                void send.run(async () => {
                  if (!request || !edit) return;
                  await request(
                    url,
                    json("PUT", { version: edit.version, ids: edit.items.map((i) => i.id) }),
                  );
                  set(null);
                  refresh();
                  tell("Связи сохранены.");
                })
              }
            >
              Сохранить подборку
            </Button>
          </>
        )}
        {!request && <p>Откройте приложение через Telegram.</p>}
        {(error || send.error || choices.error) && (
          <p role="alert">
            {error || send.error || choices.error}{" "}
            <Button
              type="button"
              onClick={() => {
                if (!edit || window.confirm("Загрузить сохранённую подборку?")) {
                  set(null);
                  refresh();
                  choices.refresh();
                }
              }}
            >
              Обновить
            </Button>
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
      </main>
    </div>
  );
}
