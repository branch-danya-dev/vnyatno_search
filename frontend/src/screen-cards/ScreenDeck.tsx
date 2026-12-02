import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { telegramApp } from "../telegram/webapp";
import { Button } from "../ui/FormControls";
import { ScreenCard, type ScreenRecord } from "./ScreenCard";

export type Position = { index: number; id?: string };
export type Batch = {
  items: ScreenRecord[];
  start: number;
  index: number;
  total: number;
  size: number;
};
export interface Source {
  page(index: number, signal: AbortSignal, anchor?: string): Promise<Batch>;
  mark(row: ScreenRecord, save: boolean): Promise<void>;
}
export function ScreenDeck({
  source,
  initial,
  remember,
  href,
  open,
}: {
  source: Source;
  initial: Position;
  remember: (p: Position) => void;
  href: (r: ScreenRecord) => string;
  open: (r: ScreenRecord) => void;
}) {
  const view = useRef<HTMLElement>(null),
    initialPos = useRef(initial);
  const [index, setIndex] = useState(0),
    [total, setTotal] = useState<number | null>(null),
    [size, setSize] = useState(2);
  const [pages, setPages] = useState<Map<number, ScreenRecord[]>>(new Map()),
    pending = useRef(new Map<number, AbortController>());
  const [busy, setBusy] = useState<Set<string>>(new Set()),
    [error, setError] = useState(""),
    [retry, setRetry] = useState(0);
  const [height, setHeight] = useState(0),
    [flow, setFlow] = useState(false);
  const jump = useRef<number | null>(0),
    gesture = useRef({ x: 0, y: 0, top: 0, drag: false });
  const drag = useRef<{ id: number; index: number } | null>(null);
  const get = (i: number) => pages.get(Math.floor(i / size) * size)?.[i % size];
  const current = get(index);
  const reset = useCallback(() => {
    setError("");
    setRetry((n) => n + 1);
  }, []);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) reset();
    };
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [reset]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Retry and visibility refresh must revalidate the active database window.
  useLayoutEffect(() => {
    const c = new AbortController();
    const queue = pending.current;
    setPages(new Map());
    setTotal(null);
    setError("");
    jump.current = null;
    source
      .page(initialPos.current.index, c.signal, initialPos.current.id)
      .then((b) => {
        if (c.signal.aborted) return;
        setTotal(b.total);
        setSize(b.size);
        setPages(new Map([[b.start, b.items]]));
        setIndex(b.index);
        jump.current = b.index;
      })
      .catch(() => {
        if (!c.signal.aborted) setError("Не удалось загрузить каталог.");
      });
    return () => {
      c.abort();
      for (const ctl of queue.values()) ctl.abort();
      queue.clear();
    };
  }, [source, retry]);
  useEffect(() => {
    if (total === null || !total) return;
    const base = Math.floor(index / size) * size;
    const keep = new Set([base - size, base, base + size].filter((n) => n >= 0 && n < total));
    for (const [p, ctl] of pending.current)
      if (!keep.has(p)) {
        ctl.abort();
        pending.current.delete(p);
      }
    if ([...pages.keys()].some((n) => !keep.has(n)))
      setPages((old) => new Map([...old].filter(([p]) => keep.has(p))));
    for (const start of keep) {
      if (pages.has(start) || pending.current.has(start) || error) continue;
      const ctl = new AbortController();
      pending.current.set(start, ctl);
      source
        .page(start, ctl.signal)
        .then((b) => {
          if (ctl.signal.aborted) return;
          if (b.total !== total) {
            reset();
            return;
          }
          setPages((old) => new Map(old).set(b.start, b.items));
        })
        .catch(() => {
          if (!ctl.signal.aborted) setError("Не удалось загрузить страницу.");
        })
        .finally(() => {
          if (pending.current.get(start) === ctl) pending.current.delete(start);
        });
    }
  }, [index, total, size, source, pages, error, reset]);
  useEffect(() => {
    if (current) {
      const pos = { index, id: current.id };
      initialPos.current = pos;
      remember(pos);
    }
  }, [index, current, remember]);
  useLayoutEffect(() => {
    const el = view.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Newly mounted cards must be observed even if viewport height is unchanged.
  useLayoutEffect(() => {
    const el = view.current;
    if (!el || !height) return;
    const card = el.querySelector<HTMLElement>('[data-current="true"] .sc-link');
    const measure = () => {
      if (!card) {
        setFlow(height < 360);
        return;
      }
      const css = getComputedStyle(card);
      const children = [...card.children] as HTMLElement[];
      const needed =
        children.reduce((sum, c) => sum + c.getBoundingClientRect().height, 0) +
        parseFloat(css.paddingTop) +
        parseFloat(css.paddingBottom) +
        (children.length - 1) * parseFloat(css.rowGap) +
        3;
      setFlow(height < 360 || needed > height);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (card) for (const child of card.children) ro.observe(child);
    return () => ro.disconnect();
  }, [height, current, index]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Reposition on resize or restoration only, never interrupt a gesture on index change.
  useLayoutEffect(() => {
    const el = view.current;
    if (!el || !height || total === null) return;
    el.scrollTop = flow ? 0 : (jump.current ?? index) * height;
    jump.current = null;
  }, [height, flow, total]); // Index changes during a gesture must not interrupt native inertia.
  useEffect(() => {
    const app = telegramApp();
    if (
      flow ||
      total === null ||
      total < 2 ||
      !app?.isVersionAtLeast("7.7") ||
      !app.isVerticalSwipesEnabled ||
      !app.disableVerticalSwipes ||
      !app.enableVerticalSwipes
    )
      return;
    app.disableVerticalSwipes();
    return () => app.enableVerticalSwipes?.();
  }, [flow, total]);
  function go(next: number) {
    if (!view.current || !total) return;
    next = Math.max(0, Math.min(next, total - 1));
    if (flow) {
      setIndex(next);
      view.current.scrollTop = 0;
    } else
      view.current.scrollTo({
        top: next * height,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
  }
  async function mark(r: ScreenRecord) {
    if (busy.has(r.id)) return;
    setBusy((old) => new Set(old).add(r.id));
    try {
      await source.mark(r, !r.saved);
      setPages(
        (old) =>
          new Map(
            [...old].map(([p, rows]) => [
              p,
              rows.map((v) => (v.id === r.id ? { ...v, saved: !r.saved } : v)),
            ]),
          ),
      );
    } catch {
      reset();
    } finally {
      setBusy((old) => {
        const s = new Set(old);
        s.delete(r.id);
        return s;
      });
    }
  }
  const slots = total
    ? Array.from(
        { length: Math.min(total - 1, index + 2) - Math.max(0, index - 2) + 1 },
        (_, n) => Math.max(0, index - 2) + n,
      )
    : [];
  return (
    <section
      className="sc-deck"
      aria-label="Карточки каталога"
      onKeyDown={(e) => {
        if (e.altKey || e.ctrlKey || e.metaKey || !total) return;
        const delta = (
          { ArrowDown: 1, PageDown: 1, ArrowUp: -1, PageUp: -1 } as Record<string, number>
        )[e.key];
        if (delta) {
          const el = view.current;
          if (
            flow &&
            el &&
            el.contains(e.target as Node) &&
            ((delta > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) ||
              (delta < 0 && el.scrollTop > 1))
          )
            return;
          e.preventDefault();
          go(index + delta);
        }
      }}
    >
      <section
        ref={view}
        className="sc-viewport"
        data-flow={flow}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users can focus the scroll surface and page through it.
        tabIndex={0}
        aria-label="Вертикальное перелистывание"
        onScroll={() => {
          const el = view.current;
          if (!el || flow || !height || !total || jump.current !== null) return;
          setIndex(Math.max(0, Math.min(total - 1, Math.round(el.scrollTop / height))));
        }}
        onPointerDownCapture={(e) => {
          const el = e.currentTarget;
          if (!e.isPrimary) {
            drag.current = null;
            delete el.dataset.dragging;
            return;
          }
          gesture.current = { x: e.clientX, y: e.clientY, top: el.scrollTop, drag: false };
          drag.current =
            e.pointerType === "touch" && !flow && height && total
              ? { id: e.pointerId, index: Math.round(el.scrollTop / height) }
              : null;
        }}
        onPointerMoveCapture={(e) => {
          const start = gesture.current;
          const dx = e.clientX - start.x,
            dy = start.y - e.clientY;
          if (e.buttons && Math.hypot(dx, dy) > 9) start.drag = true;
          if (drag.current?.id !== e.pointerId || flow) return;
          const el = e.currentTarget;
          if (!el.dataset.dragging) {
            if (Math.abs(dy) < 9 || Math.abs(dy) < Math.abs(dx) * 1.3) return;
            // Capture only a vertical drag. A tap retains the card's original link or bookmark target.
            el.setPointerCapture(e.pointerId);
            el.dataset.dragging = "true";
          }
          el.scrollTop = start.top + dy;
        }}
        onPointerUpCapture={(e) => {
          const touch = drag.current;
          if (!touch || touch.id !== e.pointerId) return;
          drag.current = null;
          const el = e.currentTarget;
          if (!el.dataset.dragging) return;
          const dy = gesture.current.y - e.clientY;
          const threshold = Math.max(48, Math.min(96, height * 0.16));
          delete el.dataset.dragging;
          go(touch.index + (Math.abs(dy) >= threshold ? Math.sign(dy) : 0));
        }}
        onPointerCancelCapture={(e) => {
          gesture.current.drag = true;
          const el = e.currentTarget;
          if (drag.current?.id === e.pointerId && el.dataset.dragging) {
            delete el.dataset.dragging;
            go(drag.current.index);
          }
          drag.current = null;
        }}
      >
        {error ? (
          <div className="sc-state" role="alert">
            {error}
            <Button type="button" onClick={reset}>
              Повторить
            </Button>
          </div>
        ) : total === 0 ? (
          <p className="sc-state">По этим условиям ничего не найдено.</p>
        ) : total === null ? (
          <p className="sc-state" role="status">
            Загрузка…
          </p>
        ) : (
          <>
            {!flow && (
              <div aria-hidden="true" className="sc-track" style={{ height: total * height }} />
            )}
            {(flow ? [index] : slots).map((i) => {
              const r = get(i);
              return (
                <div
                  key={i}
                  data-current={i === index}
                  inert={i !== index}
                  className="sc-slide"
                  style={flow ? undefined : { top: i * height, height }}
                >
                  {r ? (
                    <ScreenCard
                      row={r}
                      href={href(r)}
                      active={i === index}
                      busy={busy.has(r.id)}
                      open={() => open(r)}
                      mark={() => void mark(r)}
                      enter={(e) => {
                        if (
                          e.detail !== 0 &&
                          (gesture.current.drag ||
                            Math.abs((view.current?.scrollTop || 0) - gesture.current.top) > 9)
                        )
                          e.preventDefault();
                      }}
                    />
                  ) : (
                    <p className="sc-state">Загрузка…</p>
                  )}
                </div>
              );
            })}
          </>
        )}
      </section>
      {total !== null && total > 0 && (
        <div className="sc-pager">
          <Button
            type="button"
            aria-label="Предыдущая карточка"
            disabled={!index}
            onClick={() => go(index - 1)}
          >
            ↑
          </Button>
          <span aria-live="polite">
            {index + 1} / {total}
          </span>
          <Button
            type="button"
            aria-label="Следующая карточка"
            disabled={index + 1 >= total}
            onClick={() => go(index + 1)}
          >
            ↓
          </Button>
        </div>
      )}
    </section>
  );
}
