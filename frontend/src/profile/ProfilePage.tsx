import { useEffect, useState } from "react";
import { telegramApp } from "../telegram/webapp";
import { EmptyState } from "../ui/EmptyState";
import { requestProfile } from "./api";
import type { Profile, ProfileResult } from "./model";
import { ProfileCard } from "./ProfileCard";
import { ProfileForm } from "./ProfileForm";
import "./profile.css";

function PrivateProfile({
  initData,
  reload,
  title,
}: {
  initData: string;
  reload: () => void;
  title: string;
}) {
  const [data, setData] = useState<ProfileResult | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    requestProfile(initData, { signal: controller.signal })
      .then((result) => {
        if (!controller.signal.aborted) setData(result);
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted)
          setError(reason instanceof Error ? reason.message : "Не удалось загрузить профиль.");
      });
    return () => controller.abort();
  }, [initData]);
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
  if (editing)
    return (
      <>
        <h1>{data.profile ? "Редактирование профиля" : "Создать профиль"}</h1>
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
            const result = await requestProfile(initData, { value });
            setData(result);
            setEditing(false);
          }}
        />
      </>
    );
  if (data.profile) return <ProfileCard profile={data.profile} edit={() => setEditing(true)} />;
  return (
    <>
      <h1>{title}</h1>
      <section className="profile-card">
        <h2>Ваш личный профиль</h2>
        <p>Укажите имя и чем вы занимаетесь. Черновик виден только вам.</p>
        <button type="button" className="profile-action" onClick={() => setEditing(true)}>
          Создать профиль
        </button>
      </section>
    </>
  );
}

export function ProfilePage({ title }: { title: string }) {
  const initData = telegramApp()?.initData;
  const [attempt, setAttempt] = useState(0);
  if (!initData)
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
      key={`${attempt}-${initData}`}
      title={title}
      initData={initData}
      reload={() => setAttempt(attempt + 1)}
    />
  );
}
