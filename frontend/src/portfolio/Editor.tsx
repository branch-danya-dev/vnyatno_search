import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { problem, usePrivateRequest } from "../api/private";
import { useFavoriteMode } from "../favorites/store";
import { json } from "../interaction/model";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { useRememberDraft } from "../ui/drafts";
import { EditorFlow, useEditorSection } from "../ui/EditorFlow";
import { Button, Input, Select } from "../ui/FormControls";
import { TextField } from "../ui/TextField";
import { useDraftAutosave } from "../ui/useDraftAutosave";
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
  return <TextField label={label} value={value} set={onChange} long={long} limit={max} />;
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
      <Select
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
      </Select>
    </label>
  );
}
function Blocks({
  items,
  change,
  assets,
  nested = false,
  allowed,
}: {
  items: Block[];
  change: (b: Block[]) => void;
  assets: Asset[];
  nested?: boolean;
  allowed?: Kind[];
}) {
  const [kind, pick] = useState<Kind>(allowed?.[0] ?? "text");
  const images = assets.filter((a) => a.mime === "image/jpeg");
  return (
    <div className="case-block-editor">
      {items.map((b, i) => {
        if (allowed && (!allowed.includes(b.kind) || b.purpose === "result")) return null;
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
                      <Button
                        type="button"
                        disabled={j === 0}
                        onClick={() => patch({ assets: move(b.assets || [], j, -1) })}
                      >
                        Выше
                      </Button>
                      <Button
                        type="button"
                        onClick={() => patch({ assets: b.assets?.filter((a) => a !== id) })}
                      >
                        Убрать
                      </Button>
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
              <Button
                type="button"
                className="button quiet"
                disabled={!i}
                onClick={() => change(move(items, i, -1))}
              >
                Выше
              </Button>
              <Button
                type="button"
                className="button quiet"
                disabled={i === items.length - 1}
                onClick={() => change(move(items, i, 1))}
              >
                Ниже
              </Button>
              <Button
                type="button"
                className="button quiet"
                onClick={() => change(items.filter((v) => v.id !== b.id))}
              >
                Удалить блок
              </Button>
            </div>
          </section>
        );
      })}
      <div className="record-actions">
        <label className="record-field">
          {nested ? "Материал этапа" : "Тип блока"}
          <Select
            aria-label={nested ? "Материал этапа" : "Тип блока"}
            value={kind}
            onChange={(e) => pick(e.target.value as Kind)}
          >
            {(Object.keys(kinds) as Kind[])
              .filter((k) => (!nested || k !== "stage") && (!allowed || allowed.includes(k)))
              .map((k) => (
                <option key={k} value={k}>
                  {kinds[k]}
                </option>
              ))}
          </Select>
        </label>
        <Button
          type="button"
          className="button outline"
          disabled={items.length >= (nested ? 40 : 100)}
          onClick={() => change([...items, fresh(kind)])}
        >
          {nested ? "Добавить материал этапа" : "Добавить блок"}
        </Button>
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
  const draftKey = "case:" + cid;
  const drafts = useRememberDraft(draftKey, row, form, dirty);
  const [section, select] = useEditorSection(7);
  const creating = !!row?.creation_step && row.status !== "archived";
  const step = row?.creation_step && creating ? row.creation_step : section;
  const back = () => {
    if (preview && !initialPreview) {
      show(false);
      return;
    }

    if (fromLibrary && (window.history.state?.idx ?? 0) > 0) navigate(-1);
    else navigate(casesPath, { replace: true });
  };
  useTelegramBack(
    () => {
      if (!preview && row?.status !== "archived" && step > 0 && (!creating || step > 1))
        choose(creating ? step - 1 : 0);
      else back();
    },
    3,
    true,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: The user explicitly requests a fresh copy.
  useEffect(() => {
    if (!request) return;
    const c = new AbortController();
    request(url, { signal: c.signal })
      .then((r: Case) => {
        if (!c.signal.aborted) {
          const recovered = drafts?.restore(draftKey, r);
          setRow(recovered?.row ?? r);
          set(recovered?.form ?? r.data);
          fail("");
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) fail(problem(e));
      });
    return () => c.abort();
  }, [request, url, reload, drafts, draftKey]);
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
  async function save(next = step) {
    if (!request || !row || !form) return;
    if (creating && next > step) {
      if (
        step === 1 &&
        [form.title, form.author, form.direction, form.summary].some((v) => !v.trim())
      ) {
        fail("Укажите название, автора, направление и краткое описание.");
        return;
      }
      if (step === 2 && !form.role.trim()) {
        fail("Укажите вашу роль или вклад.");
        return;
      }
    }
    await run(async () => {
      if (dirty || (creating && next !== step)) {
        setSaved(
          await request(
            url + "?version=" + row.revision + (creating ? "&step=" + next : ""),
            json("PUT", form),
          ),
        );
      }
      select(creating ? 0 : next);
      tell("Кейс сохранён.");
    });
  }
  const [autoBusy, setAutoBusy] = useState(false);
  useDraftAutosave(form, creating && dirty && !busy && !autoBusy && !error, () => {
    if (!row || !request || !form || lock.current) return;
    lock.current = true;
    setAutoBusy(true);
    request(url + "?version=" + row.revision + "&step=" + step, json("PUT", form))
      .then((result: Case) => {
        setRow(result);
        set((current) => (current === form ? result.data : current));
        tell("Черновик сохранён.");
      })
      .catch((e) => fail(problem(e)))
      .finally(() => {
        lock.current = false;
        setAutoBusy(false);
      });
  });
  function choose(next: number) {
    if (creating) void save(next);
    else {
      select(next);
      fail("");
    }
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
  const outcome = form?.blocks.find((b) => b.kind === "text" && b.purpose === "result");
  function setOutcome(text: string) {
    if (!form) return;
    const blocks = outcome
      ? form.blocks.flatMap((b) => (b.id !== outcome.id ? [b] : text ? [{ ...b, text }] : []))
      : [...form.blocks, { ...fresh("text"), purpose: "result" as const, text }];
    patch({ blocks });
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
        <Button type="button" className="button quiet" onClick={back}>
          {preview && !initialPreview ? "← К редактору" : "← Мои кейсы"}
        </Button>
        {error && (
          <p role="alert">
            {error}{" "}
            <Button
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
            </Button>
          </p>
        )}
        {row && form ? (
          <>
            <p>
              {statuses[row.status]} · {date(row.updated_at)}
            </p>
            {preview || row.status === "archived" ? (
              <Body id={cid} d={form} />
            ) : (
              <EditorFlow
                title={creating ? "Создание кейса" : "Редактор кейса"}
                summaries={[
                  form.title,
                  form.role,
                  form.cover ? "Есть обложка" : "Файлы и ссылки",
                  form.period,
                  statuses[row.status],
                  form.blocks
                    .filter((b) => b.kind === "stage")
                    .map((b) => b.title)
                    .join(" · "),
                ]}
                labels={[
                  "Основное",
                  "Задача и вклад",
                  "Материалы",
                  creating ? "Результаты и этапы" : "Результаты",
                  "Предпросмотр",
                  ...(creating ? [] : ["Этапы работы", "Настройки публикации"]),
                ]}
                step={step}
                dirty={dirty}
                busy={busy || autoBusy}
                creating={creating}
                choose={choose}
                save={() => void save()}
              >
                {step === 7 ? (
                  <p>{statuses[row.status]}</p>
                ) : step === 5 ? (
                  <Body id={cid} d={form} />
                ) : (
                  <>
                    {row.status === "published" && (
                      <p>Сохранённые изменения сразу появятся в опубликованном кейсе.</p>
                    )}
                    <fieldset disabled={busy} className="record-editor">
                      {step === 1 && (
                        <>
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
                        </>
                      )}
                      {step === 2 && (
                        <>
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
                        </>
                      )}
                      {step === 4 && (
                        <>
                          <Field
                            label="Полученный результат"
                            long
                            max={6000}
                            value={outcome?.text ?? ""}
                            onChange={setOutcome}
                          />
                          <Field
                            label="Период работы"
                            value={form.period}
                            onChange={(period) => patch({ period })}
                          />
                          <label className="record-field">
                            Состояние работы
                            <Select
                              aria-label="Состояние работы"
                              value={form.work_state}
                              onChange={(e) =>
                                patch({ work_state: e.target.value as Data["work_state"] })
                              }
                            >
                              {Object.entries(states).map(([v, n]) => (
                                <option key={v} value={v}>
                                  {n}
                                </option>
                              ))}
                            </Select>
                          </label>
                        </>
                      )}
                      {step === 3 && (
                        <section className="record-block">
                          <h2>Материалы</h2>
                          <label className="record-field">
                            Загрузить материал
                            <Input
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
                                {a.mime === "image/jpeg" ? "Изображение" : "Видео"} ·{" "}
                                {a.id.slice(0, 8)} · {Math.ceil(a.size / 1024)} КБ
                              </span>
                              {!a.in_use && (
                                <Button
                                  type="button"
                                  disabled={selectedAssets.has(a.id)}
                                  onClick={() =>
                                    void run(async () => {
                                      await request?.(
                                        url + "/media/" + a.id + "?version=" + row.revision,
                                        { method: "DELETE" },
                                      );
                                      setRow({
                                        ...row,
                                        assets: row.assets.filter((x) => x.id !== a.id),
                                      });
                                    })
                                  }
                                >
                                  Удалить файл
                                </Button>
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
                      )}
                      {((step >= 2 && step <= 4) || step === 6) && (
                        <Blocks
                          key={step}
                          allowed={
                            step === 2
                              ? ["text"]
                              : step === 3
                                ? ["image", "gallery", "video", "link"]
                                : step === 6
                                  ? ["stage"]
                                  : creating
                                    ? ["metric", "stage"]
                                    : ["metric"]
                          }
                          items={form.blocks}
                          assets={row.assets}
                          change={(blocks) => patch({ blocks })}
                        />
                      )}
                    </fieldset>
                  </>
                )}
              </EditorFlow>
            )}
            {initialPreview && preview && row.status !== "archived" && (
              <Button type="button" className="button outline" onClick={() => show(false)}>
                Редактировать
              </Button>
            )}
            {!preview && (
              <div className="record-actions">
                {actions[row.status]
                  .filter((a) => a !== "publish" || !creating || step === 5)
                  .map((a) => (
                    <Button
                      type="button"
                      className="button outline"
                      key={a}
                      disabled={busy || dirty}
                      onClick={() => void action(a)}
                    >
                      {labels[a]}
                    </Button>
                  ))}
                <Button
                  type="button"
                  className="button quiet"
                  disabled={busy}
                  onClick={() => void action("delete")}
                >
                  Удалить кейс
                </Button>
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
