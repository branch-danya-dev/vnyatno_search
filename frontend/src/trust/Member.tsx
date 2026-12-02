import { useState } from "react";
import { Link } from "react-router-dom";
import { useAccount } from "../api/session";
import { json, useRead } from "../interaction/model";
import { Button, Textarea } from "../ui/FormControls";
import { Feedback, Frame, LimitCard, Paging, Summary, Write } from "./Common";
import { api, type Limit, type Page, type RequestRow } from "./model";
export function TrustHome() {
  const account = useAccount()?.session.account_id;
  return <TrustHomeView key={account} />;
}
function TrustHomeView() {
  const [page, set] = useState(1),
    [appeal, select] = useState(""),
    [text, write] = useState(""),
    [receipt, done] = useState("");
  const home = useRead<{ role: string; limits: Limit[] }>(api + "/me"),
    rules = useRead<{ version: number; body: string; acknowledged: boolean }>(api + "/rules"),
    list = useRead<Page<RequestRow>>(api + "/requests?page=" + page);
  return (
    <Frame heading="Правила и обращения">
      <Feedback
        error={home.error || rules.error || list.error}
        retry={() => {
          home.refresh();
          rules.refresh();
          list.refresh();
        }}
      />
      {home.data && home.data.role !== "member" && (
        <Link className="button outline" to="/trust/staff">
          Пространство модерации
        </Link>
      )}
      <details>
        <summary>Правила площадки{rules.data ? " · версия " + rules.data.version : ""}</summary>
        {rules.data ? (
          <>
            {rules.data.body.split("\n").map((line) => (
              <p key={line}>{line}</p>
            ))}
            {rules.data.acknowledged ? (
              <p>Ознакомление подтверждено</p>
            ) : (
              <Write
                label="Подтвердить ознакомление"
                run={async () => {
                  await rules.request?.(api + "/rules/" + rules.data?.version + "/ack", {
                    method: "PUT",
                  });
                  rules.refresh();
                }}
              />
            )}
          </>
        ) : (
          <p>Загрузка правил…</p>
        )}
      </details>
      <section>
        <h2>Действующие ограничения</h2>
        {home.data ? (
          home.data.limits.length === 0 ? (
            <p>Действующих ограничений нет.</p>
          ) : (
            home.data.limits.map((l) => (
              <LimitCard row={l} key={l.id}>
                <Button
                  className="button quiet"
                  type="button"
                  onClick={() => {
                    select(l.id);
                    write("");
                    done("");
                  }}
                >
                  Обжаловать
                </Button>
                {appeal === l.id && (
                  <Write
                    label="Отправить обжалование"
                    run={async () => {
                      const r = await home.request?.(
                        api + "/limits/" + l.id + "/appeal",
                        json("POST", { text }),
                      );
                      done(r.id);
                      select("");
                      list.refresh();
                    }}
                  >
                    <label>
                      Основание пересмотра
                      <Textarea
                        aria-label="Основание пересмотра"
                        required
                        minLength={3}
                        maxLength={2000}
                        value={text}
                        onChange={(e) => write(e.target.value)}
                      />
                    </label>
                  </Write>
                )}
              </LimitCard>
            ))
          )
        ) : (
          <p>Загрузка ограничений…</p>
        )}
        {receipt && <Link to={"/trust/requests/" + receipt}>Обжалование отправлено</Link>}
      </section>
      <section>
        <h2>Мои обращения</h2>
        {list.data ? (
          <>
            {!list.data.items.length && <p>Обращений пока нет.</p>}
            {list.data.items.map((r) => (
              <Summary key={r.id} row={r} />
            ))}
            <Paging page={page} more={list.data.more} set={set} />
          </>
        ) : (
          <p>Загрузка обращений…</p>
        )}
      </section>
    </Frame>
  );
}
