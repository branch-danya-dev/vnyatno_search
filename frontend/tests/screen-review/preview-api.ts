import type { ScreenRecord } from "../../src/screen-cards/ScreenCard";

declare global {
  interface Window {
    screenReviewSnapshot?: ScreenRecord[];
  }
}
const marks = new Set<string>();
export async function reviewRequest(path: string, init?: RequestInit) {
  const snapshot = window.screenReviewSnapshot;
  if (!snapshot) {
    const r = await fetch(path, { cache: "no-store", ...init });
    if (!r.ok) throw Error(String(r.status));
    return r.json();
  }
  init?.signal?.throwIfAborted();
  const url = new URL(path, "http://review.invalid");
  const parts = url.pathname.split("/"),
    p = url.searchParams;
  if (parts[2] === "marks") {
    const key = parts.slice(3).join("/");
    if (init?.method === "PUT") marks.add(key);
    else if (init?.method === "DELETE") marks.delete(key);
    return { saved: marks.has(key) };
  }
  if (parts[2] === "item") {
    const r = snapshot.find((x) => x.id === parts[3]);
    if (!r) throw Error("404");
    return r;
  }
  const subset =
    p.get("catalog") === "feed"
      ? ["job", "project"]
      : p.get("catalog") === "specialists"
        ? ["resume"]
        : ["case"];
  const rows = snapshot.filter(
    (r) =>
      subset.includes(r.kind) &&
      (!p.get("kind") || r.kind === p.get("kind")) &&
      (!p.get("status") || r.status === p.get("status")) &&
      (!p.get("work") || r.tags?.includes(p.get("work") || "")) &&
      JSON.stringify({ ...r, media: r.media?.alt })
        .toLocaleLowerCase()
        .includes((p.get("q") || "").toLocaleLowerCase()),
  );
  const anchor = rows.findIndex((r) => r.id === p.get("anchor"));
  const index = Math.max(
    0,
    Math.min(rows.length - 1, anchor >= 0 ? anchor : Number(p.get("offset") || 0)),
  );
  const start = Math.floor(index / 2) * 2;
  return {
    start,
    index,
    total: rows.length,
    size: 2,
    items: rows
      .slice(start, start + 2)
      .map((r) => ({ ...r, saved: marks.has(p.get("mode") + "/" + r.id) })),
  };
}
