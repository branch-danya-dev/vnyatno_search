import { useMemo } from "react";
import { type PrivateRequest, usePrivateRequest } from "../api/private";

export { problem } from "../api/private";

import type { Action, Resume, ResumeData, Summary } from "./model";

function client(send: PrivateRequest) {
  const request = (path: string, init: RequestInit = {}, photo = false) =>
    send("/api/v1/me/resumes" + path, init, photo);
  const url = (id: string) => `/${encodeURIComponent(id)}`;
  const version = (v: number) => `?version=${v}`;
  return {
    list: (signal: AbortSignal): Promise<Summary[]> => request("", { signal }),
    create: (): Promise<Resume> => request("", { method: "POST" }),
    get: (id: string, signal: AbortSignal): Promise<Resume> => request(url(id), { signal }),
    save: (row: Summary, data: ResumeData, step?: number): Promise<Resume> =>
      request(url(row.id) + version(row.revision) + (step === undefined ? "" : "&step=" + step), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(data),
      }),
    action: (r: Summary, a: Action): Promise<Resume> =>
      request(`${url(r.id)}/actions/${a}${version(r.revision)}`, { method: "POST" }),
    remove: (r: Summary) =>
      request(url(r.id) + version(r.revision) + "&confirm=true", { method: "DELETE" }),
    setPhoto: (r: Summary, file: File | null): Promise<Resume> =>
      request(
        url(r.id) + "/photo" + version(r.revision),
        file
          ? { method: "PUT", body: file, headers: { "Content-Type": file.type } }
          : { method: "DELETE" },
      ),
  };
}
export type ResumeClient = ReturnType<typeof client>;
export function useResumeClient() {
  const send = usePrivateRequest();
  return useMemo(() => (send ? client(send) : null), [send]);
}
