import type { Profile } from "./model";

export function ProfileCard({ profile, edit }: { profile: Profile; edit: () => void }) {
  return (
    <article className="profile-card" aria-label="Моя карточка">
      <div className="profile-intro">
        <h1>{profile.name}</h1>
        <div className="identity">
          <span className="initials" aria-hidden="true">
            {profile.name
              .trim()
              .split(/\s+/u)
              .slice(0, 2)
              .map((part) => [...part][0])
              .join("")
              .toUpperCase()}
          </span>
          <div>
            <p className="profile-headline">{profile.headline}</p>
            <p className="profile-privacy">Личный черновик · Видно только вам</p>
          </div>
        </div>
        {profile.city && <p className="profile-city">{profile.city}</p>}
      </div>
      {profile.about && (
        <section>
          <h3>О себе</h3>
          <p className="profile-about">{profile.about}</p>
        </section>
      )}
      {profile.skills.length > 0 && (
        <section>
          <h3>Навыки</h3>
          <ul className="skill-list">
            {profile.skills.map((skill) => (
              <li key={skill}>{skill}</li>
            ))}
          </ul>
        </section>
      )}
      <button type="button" className="profile-action secondary" onClick={edit}>
        Редактировать
      </button>
    </article>
  );
}
