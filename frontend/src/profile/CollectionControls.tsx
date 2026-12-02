import { ChevronLeft, ChevronRight } from "lucide-react";
import { type ReactNode, useRef } from "react";
import { Button } from "../ui/FormControls";

export function SwipeCard({
  children,
  move,
  label,
}: {
  children: ReactNode;
  move: (step: number) => void;
  label: string;
}) {
  const pointer = useRef<{ id: number; x: number; y: number; swiped: boolean } | null>(null);
  const suppress = useRef(false);
  return (
    <section
      className="pc-swipe"
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: This is the keyboard-operated carousel surface.
      tabIndex={0}
      onKeyDown={(e) => {
        if (
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          e.shiftKey ||
          e.target instanceof HTMLSelectElement
        )
          return;
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          e.preventDefault();
          move(e.key === "ArrowRight" ? 1 : -1);
        }
      }}
      onPointerDownCapture={(e) => {
        suppress.current = false;
        pointer.current =
          e.isPrimary && e.pointerType !== "mouse"
            ? { id: e.pointerId, x: e.clientX, y: e.clientY, swiped: false }
            : null;
      }}
      onPointerMoveCapture={(e) => {
        const p = pointer.current;
        if (!p || p.id !== e.pointerId) return;
        const dx = e.clientX - p.x,
          dy = e.clientY - p.y;
        if (!p.swiped && Math.abs(dx) > 12 && Math.abs(dx) > 1.4 * Math.abs(dy)) {
          p.swiped = true;
          suppress.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      }}
      onPointerUpCapture={(e) => {
        const p = pointer.current;
        pointer.current = null;
        if (!p || !p.swiped) return;
        const dx = e.clientX - p.x;
        if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(e.clientY - p.y) * 1.3)
          move(dx < 0 ? 1 : -1);
      }}
      onPointerCancelCapture={() => {
        pointer.current = null;
      }}
      onClickCapture={(e) => {
        if (e.detail && suppress.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      {children}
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
