import { useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAccount } from "../api/session";
import { OfferPage } from "../offer/OfferPage";
import type { Resume, Status } from "../resume/model";
import { statuses } from "../resume/model";
import { Preview } from "../resume/Preview";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { Button, Select, Textarea } from "../ui/FormControls";
import { endpoint, expected, json, type Snapshot, useRead, useSubmit } from "./model";

interface Choice {
  id: string;
  revision: number;
  position: string;
  status: Status;
  salary: number | null;
  tax: string;
  currency: string;
  salary_period: string | null;
}
type Options = {
  own: boolean;
  offer?: Snapshot;
  resumes?: Choice[];
  offers?: Snapshot[];
  teams?: { id: string; name: string | null }[];
  active_team?: string | null;
  resume_revision?: number;
};
const optionsUrl = (id: string, apply: boolean) =>
  `${endpoint}/options?${apply ? "offer_id" : "resume_id"}=${id}`;
export function StartLink({ id, apply }: { id: string; apply: boolean }) {
  const { data, error, refresh } = useRead<{ own: boolean }>(
    optionsUrl(id, apply) + "&availability_only=true",
  );
  if (error)
    return (
      <Button className="button quiet" type="button" onClick={refresh}>
        Проверить доступные действия
      </Button>
    );
  return data && !data.own ? (
    <Link className="button primary" to={apply ? `/offers/${id}/apply` : `/resumes/${id}/invite`}>
      {apply ? "Откликнуться" : "Пригласить"}
    </Link>
  ) : null;
}
function returnKey(owner: string) {
  return "vnyatno:apply-return:" + owner;
}
export function ResumeReturn() {
  const owner = useAccount()?.session.account_id;
  let id = "";
  try {
    id = owner ? sessionStorage.getItem(returnKey(owner)) || "" : "";
  } catch {}
  if (!/^[a-f0-9-]{36}$/.test(id)) return null;
  return (
    <Link
      className="button outline"
      to={`/offers/${id}/apply`}
      onClick={() => {
        if (owner) sessionStorage.removeItem(returnKey(owner));
      }}
    >
      Вернуться к отклику
    </Link>
  );
}
export function Composer({ apply }: { apply: boolean }) {
  const { oid, rid } = useParams(),
    target = (apply ? oid : rid) ?? "";
  const { data, error, refresh, request } = useRead<Options>(optionsUrl(target, apply));
  const navigate = useNavigate(),
    owner = useAccount()?.session.account_id;
  const [team, setTeam] = useState(""),
    [offer, setOffer] = useState(""),
    [resume, setResume] = useState("");
  const [message, setMessage] = useState(""),
    [showPreview, preview] = useState(false);
  const send = useSubmit(),
    key = useRef({ payload: "", id: "" });
  const teams = new Map((data?.teams ?? []).map((t) => [t.id, t.name || "Команда без названия"]));
  const tid = teams.has(team)
    ? team
    : teams.has(data?.active_team ?? "")
      ? data?.active_team
      : (data?.offers?.[0]?.team_id ?? [...teams.keys()][0]);
  const options = (data?.offers ?? []).filter((o) => o.team_id === tid);
  const chosen = apply ? data?.offer : (options.find((o) => o.id === offer) ?? options[0]);
  const cv = data?.resumes?.find((r) => r.id === resume) ?? data?.resumes?.[0];
  const own = useRead<Resume>(showPreview && cv ? `/api/v1/me/resumes/${cv.id}` : null);
  const back = () =>
    navigate(apply ? `/offers/${target}` : `/resumes/${target}`, { replace: true });
  useTelegramBack(back, 3, true);
  async function submit() {
    if (!request || !chosen || (apply && !cv)) return;
    const payload = {
      direction: apply ? "application" : "invitation",
      offer_id: chosen.id,
      offer_revision: chosen.revision,
      resume_id: apply ? cv?.id : target,
      resume_revision: apply ? cv?.revision : data?.resume_revision,
      team_id: chosen.team_id,
      confirmed: true,
      message,
    };
    const fingerprint = JSON.stringify(payload);
    if (key.current.payload !== fingerprint)
      key.current = { payload: fingerprint, id: crypto.randomUUID() };
    const reply = await request(endpoint, json("POST", { ...payload, request_id: key.current.id }));
    navigate(`/interactions/${reply.id}`, { replace: true, state: { existing: reply.existing } });
  }
  return (
    <div className="scroll-area">
      <main className="team-public record-workspace">
        <Button className="button quiet" type="button" onClick={back}>
          ← Назад
        </Button>
        <h1>{apply ? "Отклик на предложение" : "Приглашение специалиста"}</h1>
        {!request ? (
          <p>Откройте приложение через Telegram.</p>
        ) : error ? (
          <p role="alert">
            {error}{" "}
            <Button type="button" onClick={refresh}>
              Обновить
            </Button>
          </p>
        ) : !data ? (
          <p role="status">Загрузка…</p>
        ) : data.own ? (
          <p>Это ваша публикация.</p>
        ) : (
          <>
            {!apply && teams.size > 0 && (
              <label className="record-field">
                Команда
                <Select
                  aria-label="Команда"
                  value={tid ?? ""}
                  onChange={(e) => {
                    setTeam(e.target.value);
                    setOffer("");
                  }}
                >
                  {[...teams].map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {apply && !cv ? (
              <>
                <p>Для отклика заполните хотя бы одно резюме.</p>
                <Link
                  className="button outline"
                  to="/work/profile"
                  onClick={() => {
                    try {
                      if (owner) sessionStorage.setItem(returnKey(owner), target);
                    } catch {}
                  }}
                >
                  Создать или дополнить резюме
                </Link>
              </>
            ) : !chosen ? (
              <>
                <p>
                  Для приглашения выберите команду с действующим предложением или опубликуйте
                  предложение в «Найме».
                </p>
                <Link to="/hire/hiring">Открыть найм</Link>
              </>
            ) : (
              <form
                className="record-editor"
                onSubmit={(e) => {
                  e.preventDefault();
                  void send.run(submit);
                }}
              >
                {apply && cv ? (
                  <>
                    <label className="record-field">
                      Резюме для отправки
                      <Select
                        aria-label="Резюме для отправки"
                        value={cv.id}
                        onChange={(e) => {
                          setResume(e.target.value);
                          preview(false);
                        }}
                      >
                        {data.resumes?.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.position} · {statuses[r.status]}
                          </option>
                        ))}
                      </Select>
                    </label>
                    <p>{expected(cv.salary, cv.currency, cv.tax, cv.salary_period)}</p>
                    <Button
                      className="button quiet"
                      type="button"
                      onClick={() => preview(!showPreview)}
                    >
                      {showPreview ? "Скрыть резюме" : "Предпросмотр резюме"}
                    </Button>
                    {showPreview &&
                      (own.data ? (
                        <Preview row={own.data} />
                      ) : (
                        <p>{own.error || "Загрузка резюме…"}</p>
                      ))}
                  </>
                ) : (
                  <>
                    <label className="record-field">
                      Предложение
                      <Select
                        aria-label="Предложение"
                        value={chosen.id}
                        onChange={(e) => setOffer(e.target.value)}
                      >
                        {options.map((o) => (
                          <option key={o.id} value={o.id}>
                            {o.data.title}
                          </option>
                        ))}
                      </Select>
                    </label>
                  </>
                )}
                <details open={!apply}>
                  <summary>Условия предложения · {chosen.data.title}</summary>
                  <OfferPage row={chosen} teamPublished={false} />
                </details>
                <label className="record-field">
                  Сообщение (по желанию)
                  <Textarea
                    maxLength={1000}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                  />
                </label>
                <p>
                  {apply
                    ? `Команда «${chosen.team_name}» получит эту версию резюме без фотографии. Она доступна команде до завершения взаимодействия, в том числе после снятия резюме с публикации. В истории останется краткая карточка.`
                    : "Специалист получит приглашение с этими условиями и сможет принять его или отказаться."}
                </p>
                <Button className="button primary" disabled={send.busy} type="submit">
                  {apply ? "Подтвердить отправку отклика" : "Отправить приглашение"}
                </Button>
              </form>
            )}
          </>
        )}
        {send.error && (
          <p role="alert">
            {send.error}{" "}
            <Button type="button" onClick={refresh}>
              Обновить данные
            </Button>
          </p>
        )}
      </main>
    </div>
  );
}
