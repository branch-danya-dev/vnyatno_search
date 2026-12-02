import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { fieldErrors, problem } from "../api/private";
import { useAccount } from "../api/session";
import { useRememberDraft } from "../ui/drafts";
import { Button, Input, Select } from "../ui/FormControls";
import { FieldErrors, type FieldIssue } from "../ui/fieldErrors";
import { PrivateImage } from "../ui/PrivateImage";
import { TextField } from "../ui/TextField";
import { useDraftGuard } from "../ui/useDraftGuard";
import { teamUrl, useTeams } from "./api";
import { kinds, stages, statuses, type Team, type TeamData } from "./model";

export function TeamEditor({ initial }: { initial: Team }) {
  const api = useTeams(),
    navigate = useNavigate();
  const draftKey = `team:${initial.id}`;
  const drafts = useAccount()?.drafts;
  const [recovered] = useState(() => drafts?.restore(draftKey, initial));
  const [team, setTeam] = useState(recovered?.row ?? initial),
    [form, setForm] = useState(recovered?.form ?? initial.data);
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(
      recovered?.restored
        ? "Несохранённые правки восстановлены. Сохраните их, когда будете готовы."
        : "",
    ),
    [error, setError] = useState("");
  const pending = useRef(false);
  const [validation, setValidation] = useState<FieldIssue[]>([]);
  const dirty = JSON.stringify(form) !== JSON.stringify(team.data);
  useRememberDraft(draftKey, team, form, dirty);
  const allow = useDraftGuard(dirty, pending);
  const preview = `/hire/team/${team.id}/preview`;
  function update(next: TeamData) {
    setForm(next);
    setMessage("");
    setValidation([]);
  }
  async function save(show = false) {
    if (!api || pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage("");
    setError("");
    setValidation([]);
    try {
      if (dirty) {
        const links = [...new Set(form.links.map((s) => s.trim()).filter(Boolean))];
        const saved = await api.save(team, { ...form, links });
        setTeam(saved);
        setForm(saved.data);
        setMessage("Изменения сохранены.");
      }
      if (show) {
        allow.current = true;
        navigate(preview);
      }
    } catch (e) {
      setError(problem(e));
      setValidation(fieldErrors(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  async function logo(file: File | null) {
    if (!api || pending.current) return;
    if (file && file.size > 5 * 1024 * 1024) {
      setError("Максимальный размер логотипа — 5 МБ.");
      return;
    }
    pending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      setTeam(await api.logo(team, file));
      setMessage(file ? "Логотип сохранён." : "Логотип удалён.");
    } catch (e) {
      setError(problem(e));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  const field = (
    key: "name" | "activity" | "brief" | "description" | "location" | "size" | "website",
    label: string,
    long = false,
  ) => (
    <TextField
      label={label}
      path={[key]}
      limit={key === "brief" ? 500 : key === "website" ? 2000 : long ? 4000 : 200}
      value={form[key]}
      long={long}
      set={(v) => update({ ...form, [key]: v })}
    />
  );
  return (
    <FieldErrors.Provider value={validation}>
      <section className="record-workspace">
        <Link className="button quiet" to="/hire/team">
          ← Команды
        </Link>
        <h1>Редактор команды</h1>
        <p>
          {kinds[form.kind]} · {statuses[team.status]}
        </p>
        <div className="record-actions">
          <Button
            className="button primary"
            type="button"
            onClick={() => save()}
            disabled={!dirty || busy}
          >
            Сохранить
          </Button>
          <Button
            className="button outline"
            type="button"
            onClick={() => save(true)}
            disabled={busy}
          >
            {dirty ? "Сохранить и посмотреть" : "Предпросмотр"}
          </Button>
        </div>
        {message && <p role="status">{message}</p>}
        {error && (
          <p role="alert">
            {error}{" "}
            <Link className="button quiet" to="/hire/team">
              К командам
            </Link>
          </p>
        )}
        <fieldset className="record-editor" disabled={busy} aria-label="Поля команды">
          <div className="record-fields">
            <h2>Основная информация</h2>
            {field("name", "Название")}
            {field("activity", "Направление деятельности")}
            {field("brief", "Краткое описание", true)}
            {field("description", "Подробное описание", true)}
            <h2>{kinds[form.kind]}</h2>
            {form.kind === "organization" ? (
              <>
                <TextField
                  label="Юридическое наименование"
                  path={["legal_name"]}
                  value={form.legal_name}
                  set={(v) => update({ ...form, legal_name: v })}
                />
                <TextField
                  label="Год основания"
                  path={["founded_year"]}
                  hint="Целое число от 1000 до 9999."
                  type="number"
                  value={form.founded_year?.toString() ?? ""}
                  set={(v) => update({ ...form, founded_year: v ? Number(v) : null })}
                />
                <TextField
                  label="Отрасль"
                  path={["industry"]}
                  value={form.industry}
                  set={(v) => update({ ...form, industry: v })}
                />
              </>
            ) : (
              <>
                <TextField
                  label="Цель"
                  path={["goal"]}
                  long
                  value={form.goal}
                  set={(v) => update({ ...form, goal: v })}
                />
                <label className="record-field">
                  <span id="team-stage-label">Стадия</span>
                  <Select
                    aria-labelledby="team-stage-label"
                    value={form.stage ?? ""}
                    onChange={(e) => {
                      const v = e.target.value || null;
                      if (form.kind === "startup")
                        update({ ...form, stage: v as keyof typeof stages.startup | null });
                      else update({ ...form, stage: v as keyof typeof stages.project | null });
                    }}
                  >
                    <option value="">Не выбрана</option>
                    {Object.entries(stages[form.kind]).map(([v, label]) => (
                      <option value={v} key={v}>
                        {label}
                      </option>
                    ))}
                  </Select>
                </label>
                {form.kind === "startup" ? (
                  <TextField
                    label="Продукт или идея"
                    path={["product"]}
                    long
                    value={form.product}
                    set={(v) => update({ ...form, product: v })}
                  />
                ) : (
                  <TextField
                    label="Описание проекта"
                    path={["project_description"]}
                    long
                    value={form.project_description}
                    set={(v) => update({ ...form, project_description: v })}
                  />
                )}
              </>
            )}
            <h2>Дополнительная информация</h2>
            {field("location", "Местоположение")}
            {field("size", "Размер команды")}
            {field("website", "Сайт")}
            <TextField
              label="Внешние ссылки, по одной на строке"
              path={["links"]}
              limit={null}
              hint="До 20 ссылок HTTP или HTTPS, до 2000 символов в каждой."
              long
              value={form.links.join("\n")}
              set={(v) => update({ ...form, links: v.split("\n") })}
            />
            <h2>Логотип</h2>
            <PrivateImage
              url={team.has_logo ? teamUrl(team.id) + "/logo" : null}
              revision={team.revision}
              alt="Логотип команды"
            />
            <label className="record-field">
              {team.has_logo ? "Заменить логотип" : "Загрузить логотип"}
              <Input
                type="file"
                accept="image/jpeg,image/png"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f) void logo(f);
                }}
              />
            </label>
            <small>JPEG или PNG, до 5 МБ и 16 Мп.</small>
            {team.has_logo && (
              <Button className="button quiet" type="button" onClick={() => logo(null)}>
                Удалить логотип
              </Button>
            )}
          </div>
        </fieldset>
      </section>
    </FieldErrors.Provider>
  );
}
