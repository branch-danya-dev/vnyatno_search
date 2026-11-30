import type { Participant } from "../api/session";
import { AccountAvatar } from "../ui/AccountAvatar";

export function TelegramIdentity({ participant }: { participant: Participant }) {
  return (
    <div className="identity telegram-identity">
      <span className="initials">
        <AccountAvatar url={participant.photo_url} />
      </span>
      <div>
        <p className="profile-headline">
          {[participant.first_name, participant.last_name].filter(Boolean).join(" ")}
        </p>
        {participant.username && <p className="profile-privacy">@{participant.username}</p>}
      </div>
    </div>
  );
}
