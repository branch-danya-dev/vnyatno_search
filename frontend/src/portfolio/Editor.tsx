import { useEffect, useId, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { problem, usePrivateRequest } from "../api/private";
import { useFavoriteMode } from "../favorites/store";
import { json } from "../interaction/model";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { useDraftGuard } from "../ui/useDraftGuard";
import {
  type Asset,
  actions,
  type Block,
  type Case,
  type Data,
  date,
  fresh,
  type Kind,
  kinds,
  labels,
  move,
  ownPath,
  states,
  statuses,
} from "./model";
import { Body } from "./Views";

function Field({
  label,
  value = "",
  onChange,
  long = false,
  max = 180,
}: {
  label: string;
  value?: string;
  onChange: (s: string) => void;
  long?: boolean;
  max?: number;
}) {
  const id = useId();
  return (
    <label className="record-field" htmlFor={id}>
      {label}
      {long ? (
        <textarea
          id={id}
          aria-label={label}
          value={value}
          maxLength={max}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          id={id}
          aria-label={label}
          value={value}
          maxLength={max}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  );
}
function FileChoice({
  assets,
  value,
  change,
  label,
}: {
  assets: Asset[];
  value?: string | null;
  change: (v: string | null) => void;
  label: string;
}) {
  return (
    <label className="record-field">
      {label}
      <select
        aria-label={label}
        value={value || ""}
        onChange={(e) => change(e.target.value || null)}
      >
        <option value="">Не выбрано</option>
        {assets.map((a) => (
          <option key={a.id} value={a.id}>
            {a.mime === "image/jpeg" ? "Изображение" : "Видео"} · {a.id.slice(0, 8)}
          </option>
        ))}
      </select>
    </label>
  );
}
function Blocks({
  items,
  change,
  assets,
  nested = false,
}: {
  items: Block[];
  change: (b: Block[]) => void;
  assets: Asset[];
  nested?: boolean;
}) {
  const [kind, pick] = useState<Kind>("text");
  const images = assets.filter((a) => a.mime === "image/jpeg");
  return (
    <div className="case-block-editor">
      {items.map((b, i) => {
        const patch = (p: Partial<Block>) =>
          change(items.map((v) => (v.id === b.id ? { ...v, ...p } : v)));
        return (
          <section
            className="record-block case-edit-block"
            key={b.id}
            aria-label={kinds[b.kind] + " " + (i + 1)}
          >
            <h3>
              {kinds[b.kind]} · {i + 1}
            </h3>
            {b.kind === "text" && (
              <Field
                long
                max={6000}
                label="Текст блока"
                value={b.text}
                onChange={(text) => patch({ text })}
              />
            )}
            {b.kind === "stage" && (
              <>
                <Field
                  label="Название этапа"
                  value={b.title}
                  onChange={(title) => patch({ title })}
                />
                <Field
                  label="Период этапа"
                  value={b.period}
                  onChange={(period) => patch({ period })}
                />
                <Field
                  long
                  max={6000}
                  label="Описание этапа"
                  value={b.text}
                  onChange={(text) => patch({ text })}
                />
                <Blocks
                  nested
                  items={b.blocks || []}
                  change={(blocks) => patch({ blocks })}
                  assets={assets}
                />
              </>
            )}
            {b.kind === "metric" && (
              <>
                <Field
                  label="Название показателя"
                  value={b.title}
                  onChange={(title) => patch({ title })}
                />
                <Field label="Значение" value={b.value} onChange={(value) => patch({ value })} />
                <Field
                  label="Единица измерения"
                  value={b.unit}
                  onChange={(unit) => patch({ unit })}
                />
                <Field
                  long
                  max={6000}
                  label="Пояснение"
                  value={b.note}
                  onChange={(note) => patch({ note })}
                />
              </>
            )}
            {(b.kind === "link" || b.kind === "video") && (
              <Field
                label="Внешняя ссылка"
                max={2048}
                value={b.url}
                onChange={(url) => patch(b.kind === "video" ? { url, asset: null } : { url })}
              />
            )}
            {(b.kind === "image" || b.kind === "video") && (
              <FileChoice
                label={b.kind === "video" ? "Загруженное видео" : "Файл изображения"}
                assets={b.kind === "video" ? assets.filter((a) => a.mime === "video/mp4") : images}
                value={b.asset}
                change={(asset) => patch(b.kind === "video" ? { asset, url: "" } : { asset })}
              />
            )}
            {b.kind === "gallery" && (
              <>
                <div>
                  {(b.assets || []).map((id, j) => (
                    <div key={id} className="record-actions">
                      <span>Изображение · {id.slice(0, 8)}</span>
                      <button
                        type="button"
                        disabled={j === 0}
                        onClick={() => patch({ assets: move(b.assets || [], j, -1) })}
                      >
                        Выше
                      </button>
                      <button
                        type="button"
                        onClick={() => patch({ assets: b.assets?.filter((a) => a !== id) })}
                      >
                        Убрать
                      </button>
                    </div>
                  ))}
                </div>
                <FileChoice
                  label="Добавить в галерею"
                  assets={images.filter((a) => !b.assets?.includes(a.id))}
                  change={(id) => {
                    if (id && !b.assets?.includes(id)) patch({ assets: [...(b.assets || []), id] });
                  }}
                />
              </>
            )}
            {["image", "gallery", "video", "link"].includes(b.kind) && (
              <Field label="Подпись" value={b.caption} onChange={(caption) => patch({ caption })} />
            )}
            <div className="record-actions">
              <button
                type="button"
                className="button quiet"
                disabled={!i}
                onClick={() => change(move(items, i, -1))}
              >
                Выше
              </button>
              <button
                type="button"
                className="button quiet"
                disabled={i === items.length - 1}
                onClick={() => change(move(items, i, 1))}
              >
                Ниже
              </button>
              <button
                type="button"
                className="button quiet"
                onClick={() => change(items.filter((v) => v.id !== b.id))}
              >
                Удалить блок
              </button>
            </div>
          </section>
        );
      })}
      <div className="record-actions">
        <label className="record-field">
          {nested ? "Материал этапа" : "Тип блока"}
          <select
            aria-label={nested ? "Материал этапа" : "Тип блока"}
            value={kind}
            onChange={(e) => pick(e.target.value as Kind)}
          >
            {(Object.keys(kinds) as Kind[])
              .filter((k) => !nested || k !== "stage")
              .map((k) => (
                <option key={k} value={k}>
                  {kinds[k]}
                </option>
              ))}
          </select>
        </label>
        <button
          type="button"
          className="button outline"
          disabled={items.length >= (nested ? 40 : 100)}
          onClick={() => change([...items, fresh(kind)])}
        >
          {nested ? "Добавить материал этапа" : "Добавить блок"}
        </button>
      </div>
    </div>
  );
}
export function Editor() {
  const { cid } = useParams();
  return <CaseEditor key={cid} cid={cid || ""} />;
}
function CaseEditor({ cid }: { cid: string }) {
  const location = useLocation();
  const origin = location.state?.profileLibrary;
  const mode = useFavoriteMode();
  const fromLibrary = origin === "/hire/my/profile?cases=1" || origin === "/work/profile?cases=1";
  const casesPath = fromLibrary
    ? origin
    : mode === "hire"
      ? "/hire/my/profile?cases=1"
      : "/work/profile?cases=1";
  const initialPreview = new URLSearchParams(location.search).get("preview") === "1";
  const request = usePrivateRequest(),
    navigate = useNavigate(),
    url = ownPath + "/" + cid;
  const [row, setRow] = useState<Case | null>(null),
    [form, set] = useState<Data | null>(null),
    [error, fail] = useState(""),
    [notice, tell] = useState("");
  const [preview, show] = useState(initialPreview),
    [busy, working] = useState(false),
    [reload, retry] = useState(0),
    lock = useRef(false);
  const dirty = !!row && JSON.stringify(row.data) !== JSON.stringify(form),
    allow = useDraftGuard(dirty, lock);
  const back = () => {
    if (preview && !initialPreview) {
      show(false);
      return;
    }
    if (fromLibrary && (window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate(casesPath, { replace: true });
  };
  useTelegramBack(back, 3, true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: The user explicitly requests a fresh copy.
  useEffect(() => {
    if (!request) return;
    const c = new AbortController();
    request(url, { signal: c.signal })
      .then((r: Case) => {
        if (!c.signal.aborted) {
          setRow(r);
          set(r.data);
          fail("");
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(problem(e));
      });
    return () => c.abort();
  }, [request, url, reload]);
  const run = async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    working(true);
    fail("");
    tell("");
    try {
      await fn();
    } catch (e) {
      fail(problem(e));
    } finally {
      lock.current = false;
      working(false);
    }
  };
  const setSaved = (r: Case) => {
    setRow(r);
    set(r.data);
  };
  async function save() {
    if (!request || !row || !form) return;
    await run(async () => {
      setSaved(await request(url + "?version=" + row.revision, json("PUT", form)));
      tell("Кейс сохранён.");
    });
  }
  async function action(a: string) {
    if (!row || !request || !form) return;
    if (
      a === "publish" &&
      !window.confirm(
        "Опубликовать кейс под именем «" +
          form.author +
          "»? Проверьте права на материалы, удалите конфиденциальную информацию и чужие персональные данные.",
      )
    )
      return;
    if (a === "delete" && !window.confirm("Удалить кейс, его материалы и связи с резюме?")) return;
    await run(async () => {
      if (a === "delete") {
        await request(url + "?confirm=true&version=" + row.revision, { method: "DELETE" });
        allow.current = true;
        navigate(casesPath, { replace: true });
        return;
      }
      const updated = await request(
        url +
          "/actions/" +
          a +
          "?version=" +
          row.revision +
          (a === "publish" ? "&confirm=true" : ""),
        { method: "POST" },
      );
      setSaved(updated);
      tell(statuses[updated.status as Case["status"]]);
    });
  }
  async function upload(f?: File) {
    if (!request || !row || !f) return;
    await run(async () => {
      const a: Asset = await request(url + "/media?version=" + row.revision, {
        method: "POST",
        headers: { "Content-Type": f.type },
        body: f,
      });
      setRow({ ...row, assets: [...row.assets, a] });
      tell("Материал загружен. Выберите его в блоке или обложке.");
    });
  }
  function patch(p: Partial<Data>) {
    if (form) set({ ...form, ...p });
    tell("");
  }
  const selectedAssets = new Set([
    form?.cover,
    ...(form?.blocks ?? []).flatMap((b) =>
      [b, ...(b.blocks ?? [])].flatMap((node) => [node.asset, ...(node.assets ?? [])]),
    ),
  ]);
  return (
    <div className="scroll-area">
      <main className="team-public record-workspace">
        <button type="button" className="button quiet" onClick={back}>
          {preview && !initialPreview ? "← К редактору" : "← Мои кейсы"}
        </button>
        {error && (
          <p role="alert">
            {error}{" "}
            <button
              type="button"
              onClick={() => {
                if (
                  !dirty ||
                  window.confirm("Загрузить сохранённую версию и отменить местные правки?")
                )
                  retry((i) => i + 1);
              }}
            >
              Обновить
            </button>
          </p>
        )}
        {row && form ? (
          <>
            <p>
              {statuses[row.status]} · {date(row.updated_at)}
            </p>
            {preview ? (
              <Body id={cid} d={form} />
            ) : (
              <>
                <h1>Редактор кейса</h1>
                {row.status === "published" && (
                  <p>Сохранённые изменения сразу появятся в опубликованном кейсе.</p>
                )}
                <fieldset disabled={busy || row.status === "archived"} className="record-editor">
                  <Field
                    label="Название кейса"
                    value={form.title}
                    onChange={(title) => patch({ title })}
                  />
                  <Field
                    label="Публичное имя автора"
                    value={form.author}
                    onChange={(author) => patch({ author })}
                  />
                  <Field
                    label="Направление"
                    value={form.direction}
                    onChange={(direction) => patch({ direction })}
                  />
                  <Field
                    label="Краткое описание"
                    long
                    max={1800}
                    value={form.summary}
                    onChange={(summary) => patch({ summary })}
                  />
                  <Field
                    label="Ваша роль или вклад"
                    value={form.role}
                    onChange={(role) => patch({ role })}
                  />
                  <Field
                    label="Компетенции через запятую"
                    max={1600}
                    value={form.skills.join(",")}
                    onChange={(s) => patch({ skills: s.split(",") })}
                  />
                  <Field
                    label="Период работы"
                    value={form.period}
                    onChange={(period) => patch({ period })}
                  />
                  <label className="record-field">
                    Состояние работы
                    <select
                      aria-label="Состояние работы"
                      value={form.work_state}
                      onChange={(e) => patch({ work_state: e.target.value as Data["work_state"] })}
                    >
                      {Object.entries(states).map(([v, n]) => (
                        <option key={v} value={v}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <section className="record-block">
                    <h2>Материалы</h2>
                    <label className="record-field">
                      Загрузить материал
                      <input
                        type="file"
                        accept="image/jpeg,image/png,video/mp4"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = "";
                          void upload(f);
                        }}
                      />
                    </label>
                    <small>JPEG и PNG до 5 МБ, MP4 с H.264 до 20 МБ. На кейс до 50 МБ.</small>
                    {row.assets.map((a) => (
                      <div key={a.id} className="record-actions">
                        <span>
                          {a.mime === "image/jpeg" ? "Изображение" : "Видео"} · {a.id.slice(0, 8)} ·{" "}
                          {Math.ceil(a.size / 1024)} КБ
                        </span>
                        {!a.in_use && (
                          <button
                            type="button"
                            disabled={selectedAssets.has(a.id)}
                            onClick={() =>
                              void run(async () => {
                                await request?.(
                                  url + "/media/" + a.id + "?version=" + row.revision,
                                  { method: "DELETE" },
                                );
                                setRow({ ...row, assets: row.assets.filter((x) => x.id !== a.id) });
                              })
                            }
                          >
                            Удалить файл
                          </button>
                        )}
                      </div>
                    ))}
                    <FileChoice
                      label="Обложка"
                      assets={row.assets.filter((a) => a.mime === "image/jpeg")}
                      value={form.cover}
                      change={(cover) => patch({ cover })}
                    />
                  </section>
                  <h2>Содержание и этапы</h2>
                  <p>Общий объём текста в полях, блоках и этапах — до 250 000 символов.</p>
                  <Blocks
                    items={form.blocks}
                    assets={row.assets}
                    change={(blocks) => patch({ blocks })}
                  />
                </fieldset>
              </>
            )}
            <div className="record-actions">
              {row.status !== "archived" && (
                <button
                  type="button"
                  className="button primary"
                  disabled={!dirty || busy}
                  onClick={save}
                >
                  Сохранить кейс
                </button>
              )}
              <button type="button" className="button outline" onClick={() => show(!preview)}>
                {preview ? "Редактировать" : "Предпросмотр"}
              </button>
            </div>
            {!preview && (
              <div className="record-actions">
                {actions[row.status].map((a) => (
                  <button
                    type="button"
                    className="button outline"
                    key={a}
                    disabled={busy || dirty}
                    onClick={() => void action(a)}
                  >
                    {labels[a]}
                  </button>
                ))}
                <button
                  type="button"
                  className="button quiet"
                  disabled={busy}
                  onClick={() => void action("delete")}
                >
                  Удалить кейс
                </button>
              </div>
            )}
            {dirty && <p>Есть несохранённые изменения.</p>}
            {notice && <p role="status">{notice}</p>}
          </>
        ) : (
          !error && <p>{request ? "Загрузка кейса…" : "Откройте приложение через Telegram."}</p>
        )}
      </main>
    </div>
  );
}
