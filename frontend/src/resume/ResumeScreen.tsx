import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { fieldErrors } from "../api/private";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { useRememberDraft } from "../ui/drafts";
import { FieldErrors, type FieldIssue } from "../ui/fieldErrors";
import { useDraftGuard } from "../ui/useDraftGuard";
import { problem, useResumeClient } from "./api";
import { prepare, type Resume, type ResumeData, statuses } from "./model";
import { Photo } from "./Photo";
import { Preview } from "./Preview";
import { Sections } from "./Sections";
import "../ui/records.css";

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
  const pending = useRef(false);
  const [validation, setValidation] = useState<FieldIssue[]>([]);
  const dirty = !!row && !!form && JSON.stringify(form) !== JSON.stringify(row.data);
  const draftKey = `resume:${rid}`;
  const drafts = useRememberDraft(draftKey, row, form, dirty);
  const allow = useDraftGuard(dirty, pending);
  useTelegramBack(() => navigate(profile), 3, true);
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
  async function save(openPreview: boolean) {
    if (!api || !row || !form || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    setValidation([]);
    try {
      if (dirty) {
        const result = await api.save(row, prepare(form));
        setRow(result);
        setForm(result.data);
        setMessage("Изменения сохранены.");
      }
      if (openPreview) {
        allow.current = true;
        navigate(address + "/preview");
      }
    } catch (e) {
      setError(problem(e));
      setValidation(fieldErrors(e));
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
            <button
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
            </button>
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
            <h1>Редактор резюме</h1>
            <Link className="button outline" to={`/profile/resumes/${rid}/portfolio`}>
              Работы в резюме
            </Link>
            <p>{statuses[row.status]}</p>
            <div className="resume-actions">
              <button
                className="button primary"
                type="button"
                disabled={!dirty || busy}
                onClick={() => save(false)}
              >
                Сохранить
              </button>
              <button
                className="button outline"
                type="button"
                disabled={busy}
                onClick={() => save(true)}
              >
                {dirty ? "Сохранить и посмотреть" : "Предпросмотр"}
              </button>
            </div>
            {message && <p role="status">{message}</p>}
            <fieldset className="resume-editor" disabled={busy} aria-label="Разделы резюме">
              <Sections
                data={form}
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
                      <input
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
                      <button className="button quiet" type="button" onClick={() => photo(null)}>
                        Удалить фотографию
                      </button>
                    )}
                  </>
                }
              />
            </fieldset>
          </>
        )}
      </div>
    </FieldErrors.Provider>
  );
}
