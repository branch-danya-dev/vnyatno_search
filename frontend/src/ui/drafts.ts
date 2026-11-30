import { useEffect, useLayoutEffect } from "react";
import { useAccount } from "../api/session";

type RecordData = { revision: number; data: object };

// Lives only in this WebView. It never writes personal text or credentials to browser storage.
export class DraftStore {
  private owner = "";
  private entries = new Map<string, { revision: number; form: object }>();
  suspended = false;

  get pending() {
    return this.entries.size > 0;
  }

  authenticate(owner: string) {
    if (owner !== this.owner) this.entries.clear();
    this.owner = owner;
    this.suspended = false;
  }

  remember(key: string, row: RecordData, form: object) {
    this.entries.set(key, { revision: row.revision, form });
  }

  forget(key: string) {
    this.entries.delete(key);
  }

  restore<T extends RecordData>(key: string, fresh: T) {
    const draft = this.entries.get(key);
    return {
      // Keep the original version: a concurrent server edit must still produce a conflict.
      row: draft ? { ...fresh, revision: draft.revision } : fresh,
      form: (draft?.form ?? fresh.data) as T["data"],
      restored: !!draft,
    };
  }
}

export function useRememberDraft(
  key: string,
  row: RecordData | null,
  form: object | null,
  dirty: boolean,
) {
  const drafts = useAccount()?.drafts;
  useLayoutEffect(() => {
    if (!drafts || !row || !form) return;
    if (dirty) drafts.remember(key, row, form);
    else drafts.forget(key);
  }, [drafts, key, row, form, dirty]);
  useEffect(
    () => () => {
      // Normal confirmed navigation discards edits; an authentication interruption preserves them.
      if (drafts && !drafts.suspended) drafts.forget(key);
    },
    [drafts, key],
  );
  return drafts;
}
