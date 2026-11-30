import { createContext, useContext } from "react";
import type { DraftStore } from "../ui/drafts";

export interface Participant {
  display_name: string;
}

export interface Session {
  account_id: string;
  access_token: string;
  expires_in: number;
  participant: Participant;
}

export const SessionContext = createContext<{
  session: Session;
  drafts: DraftStore;
  expire: () => void;
  rename: (name: string) => void;
} | null>(null);
export const useAccount = () => useContext(SessionContext);
