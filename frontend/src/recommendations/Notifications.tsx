import { Bell } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAccount } from "../api/session";
import { TransitionNotice } from "../billing/Links";
import { date, json, useRead, useSubmit } from "../interaction/model";
import { Feedback, Frame } from "../trust/Common";
import { Pages } from "./Searches";

const base = "/api/v1/me/notifications";
interface Notice {
  id: string;
  title: string;
  created_at: string;
  read_at: string | null;
}
export function NoticeBell() {
  const r = useRead<{ unread: number }>(base + "/count");
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden) r.refresh();
    }, 45000);
    return () => clearInterval(timer);
  }, [r.refresh]);
  return (
    <Link
      className="header-icon"
      aria-label={r.data?.unread ? `Уведомления, непрочитанных: ${r.data.unread}` : "Уведомления"}
      to="/notifications"
    >
      <Bell size={20} strokeWidth={1.5} aria-hidden="true" />
      {!!r.data?.unread && <span className="unread-dot" />}
    </Link>
  );
}
export function Notices() {
  const [page, set] = useState(1),
    [state, filter] = useState("all");
  const r = useRead<Notice[]>(base + "?state=" + state + "&page=" + page),
    op = useSubmit();
  return (
    <Frame heading="Уведомления">
      <TransitionNotice />
      <Link to="/notification-settings">Настройки доставки</Link>
      <div className="record-actions">
        <select
          aria-label="Состояние прочтения"
          value={state}
          onChange={(e) => {
            filter(e.target.value);
            set(1);
          }}
        >
          <option value="all">Все события</option>
          <option value="unread">Непрочитанные</option>
          <option value="read">Прочитанные</option>
        </select>
        <button
          type="button"
          className="button quiet"
          onClick={() =>
            void op.run(async () => {
              await r.request?.(base + "/read", { method: "POST" });
              r.refresh();
            })
          }
        >
          Прочитать все
        </button>
      </div>
      <Feedback error={r.error || op.error} />
      {r.data?.length === 0 && <p>Здесь пока нет событий.</p>}
      {r.data?.map((n) => (
        <article className="record-card" key={n.id}>
          <Link to={"/notifications/" + n.id}>{n.title}</Link>
          <p>
            {date(n.created_at)} · {n.read_at ? "Прочитано" : "Новое"}
          </p>
        </article>
      ))}
      <Pages page={page} next={r.data?.length === 30} set={set} />
    </Frame>
  );
}
export function NoticeDetail() {
  const { nid } = useParams(),
    nav = useNavigate();
  const r = useRead<{
    title: string;
    kind: string;
    items: { title: string; path: string; searches?: string[] }[];
  }>(base + "/" + nid);
  const { data, request } = r;
  useEffect(() => {
    if (!data || !request) return;
    let live = true;
    void request(base + "/" + nid + "/read", { method: "POST" })
      .then(() => {
        if (live && data.kind !== "digest" && data.items[0])
          nav(data.items[0].path, { replace: true });
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [nid, data, request, nav]);
  return (
    <Frame heading={data?.title || "Уведомление"}>
      <Feedback error={r.error} retry={r.refresh} />
      {data?.items.length === 0 && <p>Материал больше недоступен.</p>}
      {data?.items.map((i) => (
        <article className="record-card" key={i.path}>
          <Link to={i.path}>{i.title}</Link>
          {i.searches && <p>{i.searches.join(" · ")}</p>}
        </article>
      ))}
    </Frame>
  );
}
interface Pref {
  work: string;
  hire: string;
  incoming: boolean;
  changes: boolean;
  moderation: boolean;
  telegram: boolean;
  timezone: string;
  quiet_from: number | null;
  quiet_to: number | null;
}
const setting = "/api/v1/me/notification-preferences";
export function NotificationSettings() {
  const r = useRead<Pref & { reachable: boolean }>(setting);
  const account = useAccount()?.session.account_id;
  return (
    <Frame heading="Настройки уведомлений">
      <Feedback error={r.error} retry={r.refresh} />
      <SettingsForm key={account} initial={r.data} refresh={r.refresh} />
    </Frame>
  );
}
function SettingsForm({
  initial,
  refresh,
}: {
  initial?: Pref & { reachable: boolean };
  refresh: () => void;
}) {
  const [{ draft, saved }, set] = useState<{ draft: Partial<Pref>; saved: boolean }>({
    draft: {},
    saved: false,
  });
  const { request } = useRead(null),
    op = useSubmit();
  if (!initial) return null;
  const {
    reachable,
    work,
    hire,
    incoming,
    changes,
    moderation,
    telegram,
    timezone,
    quiet_from,
    quiet_to,
  } = initial;
  const p: Pref = {
    work,
    hire,
    incoming,
    changes,
    moderation,
    telegram,
    timezone,
    quiet_from,
    quiet_to,
    ...draft,
  };
  function change(x: Partial<Pref>) {
    set((previous) => ({ draft: { ...previous.draft, ...x }, saved: false }));
  }
  return (
    <form
      className="record-fields"
      onSubmit={(e) => {
        e.preventDefault();
        void op.run(async () => {
          await request?.(setting, json("PUT", p));
          set((previous) => (previous.draft === draft ? { draft: {}, saved: true } : previous));
          refresh();
        });
      }}
    >
      {(["work", "hire"] as const).map((k) => (
        <label key={k}>
          {k === "work" ? "Подборки работы" : "Подборки специалистов"}
          <select value={p[k]} onChange={(e) => change({ [k]: e.target.value })}>
            <option value="off">Отключено</option>
            <option value="immediate">Сразу</option>
            <option value="daily">Раз в день</option>
            <option value="weekly">Раз в неделю</option>
          </select>
        </label>
      ))}
      {(
        [
          ["incoming", "Отклики и приглашения"],
          ["changes", "Изменения взаимодействий"],
          ["moderation", "Модерация"],
          ["telegram", "Доставка через Telegram"],
        ] as const
      ).map(([k, label]) => (
        <label key={k}>
          <input
            type="checkbox"
            checked={p[k]}
            onChange={(e) => change({ [k]: e.target.checked })}
          />{" "}
          {label}
        </label>
      ))}
      {!reachable && <p>Для доставки в Telegram откройте бота и нажмите /start.</p>}
      <label>
        Часовой пояс
        <input
          required
          value={p.timezone}
          onChange={(e) => change({ timezone: e.target.value })}
          list="timezones"
        />
      </label>
      <datalist id="timezones">
        {[
          "Europe/Moscow",
          "Europe/Kaliningrad",
          "Asia/Yekaterinburg",
          "Asia/Novosibirsk",
          "Asia/Vladivostok",
          "UTC",
        ].map((z) => (
          <option key={z}>{z}</option>
        ))}
      </datalist>
      {(["quiet_from", "quiet_to"] as const).map((k) => (
        <label key={k}>
          {k === "quiet_from" ? "Тихие часы с" : "Тихие часы до"}
          <select
            value={p[k] ?? ""}
            onChange={(e) => change({ [k]: e.target.value === "" ? null : Number(e.target.value) })}
          >
            <option value="">Не заданы</option>
            {Array.from({ length: 24 }, (_, hour) => String(hour).padStart(2, "0")).map((h) => (
              <option value={Number(h)} key={h}>
                {String(h).padStart(2, "0")}:00
              </option>
            ))}
          </select>
        </label>
      ))}
      <button className="button" type="submit" disabled={op.busy}>
        Сохранить настройки
      </button>
      <Feedback error={op.error} />
      {saved && <p role="status">Настройки сохранены.</p>}
    </form>
  );
}
export function NotificationMonitor() {
  const path = "/api/v1/trust/staff/notifications";
  const r = useRead<{
      role: string;
      paused: boolean;
      active: number;
      processed: number;
      matches: number;
      queued: number;
      sent: number;
      errors: number;
      last_run: string | null;
      failures: { id: number; state: string; error: string; attempts: number }[];
    }>(path),
    op = useSubmit();
  const cmd = (action: string, delivery?: number) =>
    op.run(async () => {
      await r.request?.(path, json("POST", { action, delivery }));
      r.refresh();
    });
  const d = r.data;
  return (
    <Frame heading="Мониторинг уведомлений">
      <Feedback error={op.error || r.error} />
      {d && (
        <>
          <dl>
            {(
              [
                ["Активных поисков", d.active],
                ["Проверено поисков", d.processed],
                ["Новых совпадений", d.matches],
                ["В очереди", d.queued],
                ["Доставлено", d.sent],
                ["Ошибок", d.errors],
                ["Последняя обработка", d.last_run ? date(d.last_run) : "Ещё не запускалась"],
              ] as const
            ).map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          {d.role === "admin" && (
            <button type="button" onClick={() => void cmd(d.paused ? "resume" : "pause")}>
              {d.paused ? "Возобновить обработку" : "Приостановить обработку"}
            </button>
          )}
          {d.failures.map((f) => (
            <p key={f.id}>
              {f.error} · Попыток {f.attempts}{" "}
              {d.role === "admin" &&
                f.state === "failed" &&
                ["rate_limit", "connection", "upstream", "configuration"].includes(f.error) && (
                  <button type="button" onClick={() => void cmd("retry", f.id)}>
                    Повторить задание
                  </button>
                )}
            </p>
          ))}
        </>
      )}
    </Frame>
  );
}
