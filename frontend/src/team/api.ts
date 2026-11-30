import { useMemo } from "react";
import { type PrivateRequest, usePrivateRequest } from "../api/private";
import type { Action, Kind, PageData, Team, TeamData, TeamSummary, Workspace } from "./model";

const base = "/api/v1/me/teams";
export function teamUrl(id: string, published = false) {
  return (published ? "/api/v1/teams" : base) + "/" + encodeURIComponent(id);
}
function api(request: PrivateRequest) {
  const json = (method: string, body: unknown) => ({
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return {
    list: (signal?: AbortSignal): Promise<Workspace> => request(base, { signal }),
    select: (id: string): Promise<Workspace> => request(teamUrl(id) + "/active", { method: "PUT" }),
    create: (kind: Kind): Promise<Team> => request(base, json("POST", { kind })),
    read: (id: string, signal: AbortSignal): Promise<Team> => request(teamUrl(id), { signal }),
    page: (id: string, signal: AbortSignal): Promise<PageData> =>
      request(teamUrl(id, true), { signal }),
    save: (t: Team, data: TeamData): Promise<Team> =>
      request(teamUrl(t.id) + "?version=" + t.revision, json("PUT", data)),
    action: (t: TeamSummary, action: Action): Promise<Team> =>
      request(teamUrl(t.id) + "/actions/" + action + "?version=" + t.revision, { method: "POST" }),
    remove: (t: TeamSummary): Promise<Workspace> =>
      request(teamUrl(t.id) + "?version=" + t.revision + "&confirm=true", { method: "DELETE" }),
    logo: (t: Team, file: File | null): Promise<Team> =>
      request(
        teamUrl(t.id) + "/logo?version=" + t.revision,
        file
          ? { method: "PUT", body: file, headers: { "Content-Type": file.type } }
          : { method: "DELETE" },
      ),
  };
}
export function useTeams() {
  const request = usePrivateRequest();
  return useMemo(() => (request ? api(request) : null), [request]);
}
