import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from "react";
import { useLocation } from "react-router-dom";
import { type PrivateRequest, problem, usePrivateRequest } from "../api/private";
import { useAccount } from "../api/session";
import { json } from "../interaction/model";
import { lastPath } from "../navigation/history";
import type { Mode } from "../navigation/sections";
import { Button } from "../ui/FormControls";
import { Icon } from "../ui/Icon";

export type Kind = "external" | "offer" | "resume" | "portfolio_case";
type Target = { kind: Kind; id: string };
type Mark = { saved: boolean | null; busy: boolean; error: string };
type Slot = {
  mode: Mode;
  target: Target;
  version: number;
  mark: Mark;
  pendingRefresh: boolean;
  listeners: Set<() => void>;
};
const empty: Mark = { saved: null, busy: false, error: "" };
export const root = "/api/v1/me/favorites/";
const key = (mode: Mode, t: Target) => [mode, t.kind, t.id].join("/");
export function useFavoriteMode(): Mode {
  const loc = useLocation();
  const mode = loc.state?.favoriteMode ?? new URLSearchParams(loc.search).get("mode");
  return mode === "hire" || mode === "work"
    ? mode
    : lastPath().startsWith("/hire/")
      ? "hire"
      : "work";
}

// One instance per authenticated session. Only mounted cards subscribe, and their reads are batched.
class Marks {
  private slots = new Map<string, Slot>();
  private queue = new Set<Slot>();
  private scheduled = false;
  private changes = new Set<(mode: Mode) => void>();
  channel: BroadcastChannel | null = null;
  private request: PrivateRequest;
  constructor(request: PrivateRequest) {
    this.request = request;
  }
  listen(fn: (mode: Mode) => void) {
    this.changes.add(fn);
    return () => {
      this.changes.delete(fn);
    };
  }
  private changed(mode: Mode) {
    for (const fn of this.changes) fn(mode);
  }
  invalidate(mode?: Mode) {
    for (const slot of this.slots.values()) if (!mode || slot.mode === mode) this.enqueue(slot);
    if (mode) this.changed(mode);
  }
  private notify(slot: Slot, mark: Mark) {
    slot.mark = mark;
    for (const fn of slot.listeners) fn();
  }
  private enqueue(slot: Slot) {
    slot.pendingRefresh = true;
    this.queue.add(slot);
    if (this.scheduled) return;
    this.scheduled = true;
    queueMicrotask(() => this.flush());
  }
  private flush() {
    this.scheduled = false;
    const pending = [...this.queue].filter((s) => s.listeners.size && !s.mark.busy);
    this.queue.clear();
    for (const mode of ["work", "hire"] as const) {
      const batch = pending.filter((s) => s.mode === mode);
      for (let i = 0; i < batch.length; i += 100) void this.load(mode, batch.slice(i, i + 100));
    }
  }
  private async load(mode: Mode, slots: Slot[]) {
    const marks = slots.map((s) => {
      s.pendingRefresh = false;
      return { mark: s.mark, version: ++s.version };
    });
    try {
      const answer: { items: (Target & { saved: boolean })[] } = await this.request(
        root + mode + "/states",
        json("POST", { targets: slots.map((s) => s.target) }),
      );
      const set = new Map(answer.items.map((item) => [key(mode, item), item.saved]));
      slots.forEach((s, i) => {
        if (s.mark === marks[i].mark && s.version === marks[i].version)
          this.notify(s, { saved: set.get(key(mode, s.target)) ?? false, busy: false, error: "" });
      });
    } catch (e) {
      slots.forEach((s, i) => {
        if (s.mark === marks[i].mark && s.version === marks[i].version)
          this.notify(s, { ...s.mark, error: problem(e) });
      });
    }
  }
  read(mode: Mode, t: Target) {
    return this.slots.get(key(mode, t))?.mark ?? empty;
  }
  watch(mode: Mode, t: Target, fn: () => void) {
    const k = key(mode, t);
    let slot = this.slots.get(k);
    if (!slot) {
      slot = {
        mode,
        target: t,
        version: 0,
        mark: empty,
        pendingRefresh: false,
        listeners: new Set(),
      };
      this.slots.set(k, slot);
      this.enqueue(slot);
    }
    slot.listeners.add(fn);
    const s = slot;
    return () => {
      s.listeners.delete(fn);
      if (!s.listeners.size && !s.mark.busy) this.slots.delete(k);
    };
  }
  retry(mode: Mode, t: Target) {
    const s = this.slots.get(key(mode, t));
    if (s) this.enqueue(s);
  }
  async toggle(mode: Mode, t: Target) {
    const k = key(mode, t),
      s = this.slots.get(k);
    if (!s || s.mark.saved === null || s.mark.busy) return;
    const previous = s.mark.saved;
    this.notify(s, { saved: !previous, busy: true, error: "" });
    try {
      await this.request(root + k, { method: previous ? "DELETE" : "PUT" });
      this.notify(s, { saved: !previous, busy: false, error: "" });
      this.changed(mode);
      this.channel?.postMessage(mode);
    } catch (e) {
      this.notify(s, { saved: previous, busy: false, error: problem(e) });
    } finally {
      if (!s.listeners.size) this.slots.delete(k);
      // Another tab or a focus refresh may have changed server state during this write.
      else if (s.pendingRefresh) this.enqueue(s);
    }
  }
  async undo(mode: Mode, id: string) {
    await this.request(root + mode + "/entries/" + id + "/undo", { method: "POST" });
    this.invalidate(mode);
    this.channel?.postMessage(mode);
  }
  async remove(mode: Mode, id: string) {
    await this.request(root + mode + "/entries/" + id, { method: "DELETE" });
    this.invalidate(mode);
    this.channel?.postMessage(mode);
  }
}
const Context = createContext<Marks | null>(null);
export const useFavorites = () => useContext(Context);
export function FavoriteProvider({ children }: { children: ReactNode }) {
  const request = usePrivateRequest(),
    account = useAccount()?.session.account_id;
  const store = useMemo(() => (request ? new Marks(request) : null), [request]);
  useEffect(() => {
    if (!store) return;
    const sync = () => {
      if (!document.hidden) store.invalidate();
    };
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    if (typeof BroadcastChannel !== "undefined") {
      try {
        store.channel = new BroadcastChannel("vnyatno:favorites:" + account);
        store.channel.onmessage = (e) => {
          if (e.data === "work" || e.data === "hire") store.invalidate(e.data);
        };
      } catch {}
    }
    return () => {
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
      store.channel?.close();
      store.channel = null;
    };
  }, [store, account]);
  return <Context.Provider value={store}>{children}</Context.Provider>;
}
export function Bookmark({ mode, kind, id }: { mode: Mode; kind: Kind; id: string }) {
  const store = useFavorites(),
    target = useMemo(() => ({ kind, id }), [kind, id]);
  const subscribe = useCallback(
    (fn: () => void) => store?.watch(mode, target, fn) ?? (() => {}),
    [mode, target, store],
  );
  const read = useCallback(() => store?.read(mode, target) ?? empty, [store, mode, target]);
  const mark = useSyncExternalStore(subscribe, read, read);
  if (!store) return null;
  const label = mark.saved ? "Убрать из избранного" : "Сохранить в избранное";
  return (
    <div className="favorite-action">
      <Button
        type="button"
        className="button outline favorite-mark"
        title={label}
        aria-label={label}
        aria-pressed={mark.saved ?? false}
        disabled={mark.saved === null || mark.busy}
        onClick={() => void store.toggle(mode, target)}
      >
        <Icon name="bookmark" />
      </Button>
      {mark.error && (
        <span role="alert">
          {mark.error}{" "}
          <Button type="button" onClick={() => store.retry(mode, target)}>
            Проверить состояние
          </Button>
        </span>
      )}
    </div>
  );
}
