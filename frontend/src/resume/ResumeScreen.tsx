import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { fieldErrors } from "../api/private";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { useRememberDraft } from "../ui/drafts";
import { EditorFlow, useEditorSection } from "../ui/EditorFlow";
import { Button, Input } from "../ui/FormControls";
import { FieldErrors, type FieldIssue } from "../ui/fieldErrors";
import { useDraftAutosave } from "../ui/useDraftAutosave";
import { useDraftGuard } from "../ui/useDraftGuard";
import { problem, useResumeClient } from "./api";
import {
  type Action,
  actionNames,
  prepare,
  type Resume,
  type ResumeData,
  statusActions,
  statuses,
} from "./model";
import { Photo } from "./Photo";
import { Preview } from "./Preview";
import { Sections } from "./Sections";
import "../ui/records.css";

const labels = [
  "Имя и специализация",
  "Опыт и навыки",
  "Условия работы",
  "Образование и кейсы",
  "Предпросмотр",
];
function nextError(step: number, d: ResumeData) {
  if (step === 1 && (!d.first_name.trim() || !d.last_name.trim() || !d.position.trim()))
    return "Укажите имя, фамилию и желаемую должность.";
  if (
    step === 2 &&
    !d.about.trim() &&
    !d.skills.some((s) => s.trim()) &&
    !d.experience.some(
      (j) => j.duties.trim() || j.results.trim() || (j.company.trim() && j.role.trim()),
    )
  )
    return "Заполните навыки, опыт или описание о себе.";
  if (step === 3 && (!d.employment.length || !d.formats.length))
    return "Выберите тип занятости и формат работы.";
  return "";
}

export function ResumeScreen({ profile, preview }: { profile: string; preview: boolean }) {
  const api = useResumeClient(),
    { rid } = useParams(),
    navigate = useNavigate();
  const [row, setRow] = useState<Resume | null>(null),
    [form, setForm] = useState<ResumeData | null>(null);
  const [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [reload, setReload] = useState(0),
    [busy, setBusy] = useState(false);
  const [section, select] = useEditorSection();
  const creating = !!row?.creation_step;
  const step = row?.creation_step || section;
  const pending = useRef(false);
  const [validation, setValidation] = useState<FieldIssue[]>([]);
  const dirty = !!row && !!form && JSON.stringify(form) !== JSON.stringify(row.data);
  const draftKey = `resume:${rid}`;
  const drafts = useRememberDraft(draftKey, row, form, dirty);
  useDraftGuard(dirty, pending);
  useTelegramBack(
    () => {
      if (!preview && step > 0 && (!creating || step > 1)) choose(creating ? step - 1 : 0);
      else navigate(profile);
    },
    3,
    true,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: The refresh button reloads the current server revision.
  useEffect(() => {
    if (!api || !rid) return;
    const c = new AbortController();
    setError("");
    api
      .get(rid, c.signal)
      .then((result) => {
        if (!c.signal.aborted) {
          const recovered = drafts?.restore(draftKey, result);
          setRow(recovered?.row ?? result);
          setForm(recovered?.form ?? result.data);
          setMessage(
            recovered?.restored
              ? "Несохранённые правки восстановлены. Сохраните их, когда будете готовы."
              : "",
          );
        }
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(problem(e));
      });
    return () => c.abort();
  }, [api, rid, reload, drafts, draftKey]);
  const address = `${profile}/resumes/${rid}`;
  async function save(next = step, publish = false) {
    if (!api || !row || !form || pending.current) return;
    if (creating && next > step) {
      const issue = nextError(step, form);
      if (issue) {
        setError(issue);
        return;
      }
    }
    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    setValidation([]);
    try {
      let result = row;
      if (dirty || (creating && next !== step)) {
        result = await api.save(row, prepare(form), creating ? next : undefined);
        setRow(result);
        setForm(result.data);
      }
      if (publish) {
        result = await api.action(result, "publish");
        setRow(result);
        setForm(result.data);
      }
      select(creating ? 0 : next);
      setMessage(publish ? "Резюме опубликовано." : "Изменения сохранены.");
    } catch (e) {
      setError(problem(e));
      setValidation(fieldErrors(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const [autoBusy, setAutoBusy] = useState(false);
  useDraftAutosave(form, creating && dirty && !busy && !autoBusy && !error, () => {
    if (!row || !api || !form || pending.current) return;
    pending.current = true;
    setAutoBusy(true);
    const copy = prepare(form);
    api
      .save(row, copy, step)
      .then((result) => {
        setRow(result);
        setForm((current) => (current === form ? result.data : current));
        setMessage("Черновик сохранён.");
      })
      .catch((e) => {
        setError(problem(e));
        setValidation(fieldErrors(e));
      })
      .finally(() => {
        pending.current = false;
        setAutoBusy(false);
      });
  });
  function choose(next: number) {
    if (creating) void save(next);
    else {
      select(next);
      setError("");
      setValidation([]);
    }
  }
  async function statusAction(action: Action) {
    if (!api || !row || dirty || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      const updated = await api.action(row, action);
      setRow(updated);
      setForm(updated.data);
      setMessage(statuses[updated.status]);
    } catch (e) {
      setError(problem(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function photo(file: File | null) {
    if (!api || !row || pending.current) return;
    if (file && file.size > 5 * 1024 * 1024) {
      setError("Максимальный размер фотографии — 5 МБ.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setRow(await api.setPhoto(row, file));
      setMessage(file ? "Фотография сохранена." : "Фотография удалена.");
    } catch (e) {
      setError(problem(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <FieldErrors.Provider value={validation}>
      <div className="resume-workspace">
        <Link className="button quiet" to={profile}>
          ← Мои резюме
        </Link>
        {error && (
          <p role="alert">
            {error}{" "}
            <Button
              type="button"
              className="button quiet"
              onClick={() => {
                if (!dirty || window.confirm("Загрузить сохранённую версию и отменить правки?")) {
                  drafts?.forget(draftKey);
                  setReload((x) => x + 1);
                }
              }}
            >
              Обновить
            </Button>
          </p>
        )}
        {!api ? (
          <p>Откройте резюме через Telegram.</p>
        ) : !row || !form ? (
          !error && <p role="status">Загрузка резюме…</p>
        ) : preview || row.status === "archived" ? (
          <>
            <Preview row={row} />
            {row.status !== "archived" && (
              <Link className="button outline" to={address + "/edit"}>
                Редактировать резюме
              </Link>
            )}
          </>
        ) : (
          <>
            <p>{statuses[row.status]}</p>
            <EditorFlow
              title={creating ? "Создание резюме" : "Редактор резюме"}
              labels={
                creating
                  ? labels
                  : [
                      "Имя и специализация",
                      "Опыт работы",
                      "Условия работы",
                      "Образование и языки",
                      "Предпросмотр",
                      "Компетенции",
                      "Прикреплённые кейсы",
                      "Дополнительные сведения",
                      "Настройки публикации",
                    ]
              }
              summaries={[
                form.position,
                form.no_experience ? "Без опыта" : form.experience.map((j) => j.role).join(" · "),
                form.city,
                form.education.map((e) => e.school).join(" · "),
                statuses[row.status],
                form.skills.join(" · "),
                "Портфолио в резюме",
                form.extra,
                statuses[row.status],
              ]}
              creating={creating}
              step={step}
              busy={busy || autoBusy}
              dirty={dirty}
              choose={choose}
              save={() => void save()}
            >
              {step === 9 ? (
                <section className="record-block">
                  <p>{statuses[row.status]}</p>
                  <div className="record-actions">
                    {statusActions[row.status].map((a) => (
                      <Button
                        type="button"
                        className="button outline"
                        key={a}
                        disabled={busy || dirty}
                        onClick={() => void statusAction(a)}
                      >
                        {actionNames[a]}
                      </Button>
                    ))}
                  </div>
                </section>
              ) : step === 5 ? (
                <>
                  <Preview row={{ ...row, data: form }} />
                  {row.status === "draft" && (
                    <Button
                      type="button"
                      className="button primary"
                      disabled={busy}
                      onClick={() => void save(step, true)}
                    >
                      Опубликовать резюме
                    </Button>
                  )}
                </>
              ) : (
                <>
                  {((creating && step === 4) || step === 7) && (
                    <Link className="button outline" to={`/profile/resumes/${rid}/portfolio`}>
                      Работы в резюме
                    </Link>
                  )}
                  <fieldset className="resume-editor" disabled={busy} aria-label="Разделы резюме">
                    <Sections
                      data={form}
                      step={step}
                      creating={creating}
                      change={(patch) => {
                        setForm({ ...form, ...patch });
                        setMessage("");
                        setValidation([]);
                      }}
                      photo={
                        <>
                          <Photo row={row} />
                          <label className="resume-field">
                            {row.has_photo ? "Заменить фотографию" : "Загрузить фотографию"}
                            <Input
                              type="file"
                              accept="image/jpeg,image/png"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (file) void photo(file);
                              }}
                            />
                          </label>
                          <small>JPEG или PNG, до 5 МБ и 16 Мп.</small>
                          {row.has_photo && (
                            <Button
                              className="button quiet"
                              type="button"
                              onClick={() => photo(null)}
                            >
                              Удалить фотографию
                            </Button>
                          )}
                        </>
                      }
                    />
                  </fieldset>
                </>
              )}
            </EditorFlow>
            {message && <p role="status">{message}</p>}
          </>
        )}
      </div>
    </FieldErrors.Provider>
  );
}
