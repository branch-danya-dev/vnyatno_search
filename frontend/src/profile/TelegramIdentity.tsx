import { useState } from "react";
import type { Participant } from "../api/session";
import { Icon } from "../ui/Icon";

export function TelegramIdentity({ participant }: { participant: Participant }) {
  const [failedUrl, setFailedUrl] = useState("");
  return (
    <div className="identity telegram-identity">
      {participant.photo_url && participant.photo_url !== failedUrl ? (
        <img
          className="initials"
          alt=""
          referrerPolicy="no-referrer"
          src={participant.photo_url}
          onError={() => setFailedUrl(participant.photo_url ?? "")}
        />
      ) : (
        <span className="initials" aria-hidden="true">
          <Icon name="user" />
        </span>
      )}
      <div>
        <p className="profile-headline">
          {[participant.first_name, participant.last_name].filter(Boolean).join(" ")}
        </p>
        {participant.username && <p className="profile-privacy">@{participant.username}</p>}
      </div>
    </div>
  );
}
