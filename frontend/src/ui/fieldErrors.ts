import { createContext, useContext } from "react";

export type FieldPath = (string | number)[];
export type FieldIssue = { path: FieldPath; message: string; label: string };
export const FieldErrors = createContext<FieldIssue[]>([]);
export function useFieldError(path?: FieldPath) {
  return useContext(FieldErrors)
    .filter((issue) => path && path.every((part, i) => part === issue.path[i]))
    .map((issue) => `${issue.label}: ${issue.message}`)
    .join(" ");
}
