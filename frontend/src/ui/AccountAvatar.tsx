import { useState } from "react";
import { Icon } from "./Icon";

export function AccountAvatar({ url }: { url?: string | null }) {
  const [failed, setFailed] = useState("");
  if (!url || failed === url) return <Icon name="user" />;
  return (
    <img
      className="account-photo"
      alt=""
      referrerPolicy="no-referrer"
      src={url}
      onError={() => setFailed(url)}
    />
  );
}
