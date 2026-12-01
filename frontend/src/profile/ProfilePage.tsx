import { type FormEvent, useRef, useState } from "react";
import { Link as TrustLink } from "react-router-dom";
import { useAccount } from "../api/session";
import { ResumeReturn } from "../interaction/Composer";
import { ProfileInteractions } from "../interaction/Workspace";
import { MyCases } from "../portfolio/MyCases";
import { ResumeList } from "../resume/ResumeList";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { EmptyState } from "../ui/EmptyState";
import "./profile.css";

export function ProfilePage({ title }: { title: string }) {
  const account = useAccount();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const editButton = useRef<HTMLButtonElement>(null);
  function finish() {
    setEditing(false);
    requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }));
  }
  useTelegramBack(
    () => {
      if (!pending.current) finish();
    },
    2,
    editing,
  );
  if (!account)
    return (
      <>
        <h1>{title}</h1>
        <EmptyState title="Откройте профиль в Telegram">
          Отправьте боту /start и откройте приложение из личного чата.
        </EmptyState>
      </>
    );
  async function save(event: FormEvent) {
    event.preventDefault();
    if (!account || pending.current) return;
    const value = name.trim();
    if (!value || [...value].length > 80) {
      setError("Введите имя длиной от 1 до 80 символов.");
      return;
    }
    pending.current = true;
    setSaving(true);
    setError("");
    try {
      const response = await fetch("/api/v1/me", {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${account.session.access_token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ display_name: value }),
        cache: "no-store",
      });
      if (response.status === 401) {
        account.expire();
        return;
      }
      if (!response.ok) throw new Error();
      const result = await response.json();
      if (typeof result.display_name !== "string") throw new Error();
      account.rename(result.display_name);
      finish();
    } catch {
      setError("Не удалось сохранить имя. Попробуйте ещё раз.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  return (
    <>
      <h1>{title}</h1>
      <section className="account-settings" aria-label="Настройки аккаунта">
        {editing ? (
          <form onSubmit={save}>
            <label htmlFor="display-name">Отображаемое имя</label>
            <input
              id="display-name"
              autoComplete="off"
              value={name}
              disabled={saving}
              onChange={(e) => setName(e.target.value)}
              aria-describedby={error ? "name-error" : undefined}
            />
            {error && (
              <p id="name-error" role="alert">
                {error}
              </p>
            )}
            <div className="account-actions">
              <button className="button primary" type="submit" disabled={saving}>
                {saving ? "Сохранение…" : "Сохранить"}
              </button>
              <button className="button quiet" type="button" disabled={saving} onClick={finish}>
                Отмена
              </button>
            </div>
          </form>
        ) : (
          <>
            <div>
              <p className="account-label">Отображаемое имя</p>
              <p className="account-name">{account.session.participant.display_name}</p>
            </div>
            <button
              ref={editButton}
              className="button outline"
              type="button"
              onClick={() => {
                setName(account.session.participant.display_name);
                setError("");
                setEditing(true);
              }}
            >
              Изменить имя
            </button>
          </>
        )}
      </section>
      <TrustLink className="button outline" to="/billing">
        Подписка
      </TrustLink>
      <TrustLink className="button outline" to="/notification-settings">
        Настройки уведомлений
      </TrustLink>
      <TrustLink className="button outline" to="/trust">
        Правила и обращения
      </TrustLink>
      <ResumeReturn />
      <ProfileInteractions />
      <ResumeList />
      <MyCases />
    </>
  );
}
