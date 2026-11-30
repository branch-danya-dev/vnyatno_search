import { useEffect, useState } from "react";
import { type Session, useAccount } from "../api/session";
import { EmptyState } from "../ui/EmptyState";
import { requestProfile } from "./api";
import type { Profile, ProfileResult } from "./model";
import { ProfileCard } from "./ProfileCard";
import { ProfileForm } from "./ProfileForm";
import { TelegramIdentity } from "./TelegramIdentity";
import "./profile.css";

function PrivateProfile({
  session,
  expire,
  reload,
  title,
}: {
  session: Session;
  expire: () => void;
  reload: () => void;
  title: string;
}) {
  const [data, setData] = useState<ProfileResult | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    requestProfile(session.access_token, expire, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : "Не удалось загрузить профиль.");
      });
    return () => controller.abort();
  }, [session, expire]);
  if (error)
    return (
      <div className="profile-card">
        <h1>{title}</h1>
        <p role="alert">{error}</p>
        <button type="button" className="profile-action secondary" onClick={reload}>
          Повторить загрузку
        </button>
      </div>
    );
  if (!data)
    return (
      <>
        <h1>{title}</h1>
        <p className="feedback" role="status">
          Загружаем профиль…
        </p>
      </>
    );
  const populated = Boolean(data.profile?.headline);
  if (editing)
    return (
      <>
        <h1>{populated ? "Редактирование профиля" : "Заполнить профиль"}</h1>
        <ProfileForm
          initial={
            data.profile ?? {
              name: data.suggested_name,
              headline: "",
              about: "",
              skills: [],
              city: "",
            }
          }
          limits={data.limits}
          cancel={() => setEditing(false)}
          save={async (value: Profile) => {
            const result = await requestProfile(session.access_token, expire, { value });
            setData(result);
            setEditing(false);
          }}
        />
      </>
    );
  const identity = <TelegramIdentity participant={session.participant} />;
  if (data.profile && populated)
    return <ProfileCard profile={data.profile} identity={identity} edit={() => setEditing(true)} />;
  return (
    <>
      <h1>{title}</h1>
      <section className="profile-card">
        {identity}
        <p>Укажите имя и чем вы занимаетесь. Черновик виден только вам.</p>
        <button type="button" className="profile-action" onClick={() => setEditing(true)}>
          Заполнить профиль
        </button>
      </section>
    </>
  );
}

export function ProfilePage({ title }: { title: string }) {
  const account = useAccount();
  const [attempt, setAttempt] = useState(0);
  if (!account)
    return (
      <>
        <h1>{title}</h1>
        <EmptyState title="Откройте профиль в Telegram">
          Отправьте боту /start в личном чате и нажмите «Открыть внятно».
        </EmptyState>
      </>
    );
  return (
    <PrivateProfile
      key={attempt}
      title={title}
      session={account.session}
      expire={account.expire}
      reload={() => setAttempt(attempt + 1)}
    />
  );
}
