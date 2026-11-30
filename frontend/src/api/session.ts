import { createContext, useContext } from "react";

export interface Participant {
  telegram_id: number;
  first_name: string;
  last_name: string | null;
  username: string | null;
  photo_url: string | null;
  language_code: string | null;
}

export interface Session {
  access_token: string;
  expires_in: number;
  participant: Participant;
}

export const SessionContext = createContext<{ session: Session; expire: () => void } | null>(null);
export const useAccount = () => useContext(SessionContext);
