import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { Button } from "../ui/FormControls";

export function SwipeCard({
  index,
  ids,
  choose,
  render,
  label,
}: {
  index: number;
  ids: string[];
  choose: (index: number) => void;
  render: (index: number) => ReactNode;
  label: string;
}) {
  const pointer = useRef<{ id: number; x: number; y: number; axis?: "x" | "y" } | null>(null);
  const suppress = useRef(false);
  const [offset, setOffset] = useState(0);
  function finish() {
    pointer.current = null;
    setOffset(0);
  }
  return (
    <section
      className="pc-swipe"
      aria-roledescription="карусель"
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: Carousel supports arrow keys.
      tabIndex={0}
      data-dragging={offset !== 0}
      onKeyDown={(e) => {
        if (
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          e.shiftKey ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLTextAreaElement ||
          e.target instanceof HTMLSelectElement
        )
          return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          choose(Math.max(0, Math.min(ids.length - 1, index + (e.key === "ArrowRight" ? 1 : -1))));
        }
      }}
      onDragStart={(e) => e.preventDefault()}
      onPointerDownCapture={(e) => {
        if (!e.isPrimary || e.button !== 0) return;
        suppress.current = false;
        pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }}
      onPointerMoveCapture={(e) => {
        const p = pointer.current;
        if (!p || p.id !== e.pointerId) return;
        const dx = e.clientX - p.x,
          dy = e.clientY - p.y;
        if (!p.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= 7) {
          p.axis = Math.abs(dx) > Math.abs(dy) * 1.15 ? "x" : "y";
          if (p.axis === "x") {
            suppress.current = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }
        if (p.axis === "x") {
          const width = e.currentTarget.clientWidth;
          const atEdge = (dx > 0 && index === 0) || (dx < 0 && index === ids.length - 1);
          setOffset(atEdge ? dx * 0.18 : Math.max(-width, Math.min(width, dx)));
        }
      }}
      onPointerUpCapture={(e) => {
        const p = pointer.current;
        if (!p || p.id !== e.pointerId) return;
        const dx = e.clientX - p.x;
        if (p.axis === "x" && Math.abs(dx) >= Math.min(56, e.currentTarget.clientWidth * 0.15)) {
          const next = index + (dx < 0 ? 1 : -1);
          if (next >= 0 && next < ids.length) choose(next);
        }
        finish();
      }}
      onPointerCancelCapture={(e) => {
        if (pointer.current?.id === e.pointerId) finish();
      }}
      onLostPointerCapture={(e) => {
        // A touch starts with implicit capture on the child under the finger.
        // Its loss bubbles here when the carousel takes over the same pointer.
        if (e.target === e.currentTarget && pointer.current?.id === e.pointerId) finish();
      }}
      onClickCapture={(e) => {
        if (e.detail && suppress.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {ids.slice(Math.max(0, index - 1), index + 2).map((id, j) => {
        const n = Math.max(0, index - 1) + j;
        return (
          <div
            key={id}
            className="pc-slide"
            inert={n !== index}
            aria-hidden={n !== index}
            style={{ transform: `translate3d(calc(${(n - index) * 100}% + ${offset}px),0,0)` }}
          >
            {render(n)}
          </div>
        );
      })}
    </section>
  );
}

export function Pager({
  index,
  total,
  move,
  children,
}: {
  index: number;
  total: number;
  move: (step: number) => void;
  children?: ReactNode;
}) {
  if (total < 2 && !children) return null;
  const first = Math.max(0, Math.min(index - 2, total - 5));
  return (
    <div className="pc-pager">
      <Button
        type="button"
        className="pc-icon"
        aria-label="Предыдущая карточка"
        disabled={index <= 0}
        onClick={() => move(-1)}
      >
        <ChevronLeft />
      </Button>
      <span className="pc-dots" role="status" aria-label={`Карточка ${index + 1} из ${total}`}>
        {Array.from({ length: Math.min(5, total) }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: The dot represents an absolute position, without item state.
          <i key={first + i} data-active={first + i === index} />
        ))}
      </span>
      <Button
        type="button"
        className="pc-icon"
        aria-label="Следующая карточка"
        disabled={index >= total - 1}
        onClick={() => move(1)}
      >
        <ChevronRight />
      </Button>
      <span className="pc-pager-end">{children}</span>
    </div>
  );
}
