import { type FormEvent, useRef, useState } from "react";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { type Profile, type ProfileLimits, validate, withSkill } from "./model";

interface Props {
  initial: Profile;
  limits: ProfileLimits;
  save: (value: Profile) => Promise<void>;
  cancel: () => void;
}

export function ProfileForm({ initial, limits, save, cancel }: Props) {
  const [draft, setDraft] = useState(initial);
  const [skill, setSkill] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  useTelegramBack(
    () => {
      if (!inFlight.current) cancel();
    },
    2,
    true,
  );

  function change<K extends keyof Profile>(key: K, value: Profile[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
    setError("");
  }

  function addSkill() {
    const next = withSkill(draft.skills, skill);
    if ([...skill.trim()].length > limits.skill || next.length > limits.skills) {
      setError(`До ${limits.skills} навыков, до ${limits.skill} символов в каждом.`);
      return;
    }
    change("skills", next);
    setSkill("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (inFlight.current) return;
    const value = {
      name: draft.name.trim(),
      headline: draft.headline.trim(),
      about: draft.about.trim(),
      city: draft.city.trim(),
      skills: withSkill(draft.skills, skill),
    };
    const problem = validate(value, limits);
    if (problem) {
      setError(problem);
      return;
    }
    inFlight.current = true;
    setSaving(true);
    setError("");
    try {
      await save(value);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить профиль.");
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <form className="profile-form" onSubmit={submit} noValidate>
      <p className="profile-privacy">Личный черновик · Видно только вам</p>
      <fieldset disabled={saving}>
        <label>
          Имя <span>(обязательно)</span>
          <input
            required
            autoComplete="name"
            value={draft.name}
            onChange={(e) => change("name", e.target.value)}
          />
        </label>
        <label>
          Профессиональный заголовок <span>(обязательно)</span>
          <input
            required
            value={draft.headline}
            onChange={(e) => change("headline", e.target.value)}
          />
        </label>
        <label>
          О себе
          <textarea
            rows={4}
            value={draft.about}
            onChange={(e) => change("about", e.target.value)}
          />
        </label>
        <div className="skills-input">
          <label htmlFor="new-skill">Навыки</label>
          <div className="skill-entry">
            <input
              id="new-skill"
              value={skill}
              onChange={(e) => {
                setSkill(e.target.value);
                setError("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  addSkill();
                }
              }}
            />
            <button type="button" onClick={addSkill} disabled={!skill.trim()}>
              Добавить
            </button>
          </div>
          {draft.skills.length > 0 && (
            <ul className="skill-list">
              {draft.skills.map((item) => (
                <li key={item}>
                  <button
                    type="button"
                    aria-label={`Удалить навык ${item}`}
                    onClick={() =>
                      change(
                        "skills",
                        draft.skills.filter((s) => s !== item),
                      )
                    }
                  >
                    {item} ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <label>
          Город
          <input
            autoComplete="address-level2"
            value={draft.city}
            onChange={(e) => change("city", e.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <div className="profile-actions">
          <button type="submit" className="profile-action">
            {saving ? "Сохранение…" : "Сохранить"}
          </button>
          <button type="button" className="profile-action secondary" onClick={cancel}>
            Отмена
          </button>
        </div>
      </fieldset>
    </form>
  );
}
