import { createContext, useContext } from "react";

export interface Participant {
  display_name: string;
}

export interface Session {
  access_token: string;
  expires_in: number;
  participant: Participant;
}

export const SessionContext = createContext<{
  session: Session;
  expire: () => void;
  rename: (name: string) => void;
} | null>(null);
export const useAccount = () => useContext(SessionContext);
