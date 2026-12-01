import { useMemo } from "react";
import { type PrivateRequest, usePrivateRequest } from "../api/private";
import type { Action, Data, Kind, Offer, Page } from "./model";

function offers(request: PrivateRequest) {
  const base = (tid: string) => `/api/v1/me/teams/${encodeURIComponent(tid)}/offers`;
  const item = (t: Offer) => `${base(t.team_id)}/${t.id}`;
  const version = (t: Offer) => `?version=${t.revision}`;
  const json = (method: string, body: unknown) => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    list: (tid: string, signal: AbortSignal): Promise<Offer[]> => request(base(tid), { signal }),
    create: (tid: string, kind: Kind): Promise<Offer> => request(base(tid), json("POST", { kind })),
    read: (tid: string, id: string, signal: AbortSignal): Promise<Offer> =>
      request(`${base(tid)}/${encodeURIComponent(id)}`, { signal }),
    save: (t: Offer, d: Data): Promise<Offer> => request(item(t) + version(t), json("PUT", d)),
    act: (t: Offer, a: Action): Promise<Offer> =>
      request(`${item(t)}/actions/${a}${version(t)}`, { method: "POST" }),
    remove: (t: Offer): Promise<void> =>
      request(item(t) + version(t) + "&confirm=true", { method: "DELETE" }),
    page: (id: string, signal: AbortSignal): Promise<Page> =>
      request(`/api/v1/offers/${encodeURIComponent(id)}`, { signal }),
  };
}
export function useOffers() {
  const request = usePrivateRequest();
  return useMemo(() => (request ? offers(request) : null), [request]);
}
