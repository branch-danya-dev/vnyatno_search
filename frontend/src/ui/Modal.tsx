import { type ReactNode, useEffect, useId, useRef } from "react";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { IconButton } from "./FormControls";
import { Icon } from "./Icon";
export function Modal({
  title,
  close,
  children,
  sheet = false,
  className = "",
  trigger: opener,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  sheet?: boolean;
  className?: string;
  trigger?: HTMLElement | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const closing = useRef(false);
  function dismiss() {
    const node = ref.current;
    if (!node || closing.current) return;
    closing.current = true;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !node.animate) {
      close();
      return;
    }
    node
      .animate(
        [
          { opacity: 1, transform: "translateY(0)" },
          { opacity: 0, transform: "translateY(12px)" },
        ],
        { duration: 160, fill: "forwards" },
      )
      .finished.then(close, close);
  }
  useEffect(() => {
    const d = ref.current;
    const trigger = opener ?? document.activeElement;
    if (!sheet) d?.setAttribute("closedby", "any");
    d?.showModal();
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches)
      d?.animate?.(
        [
          { opacity: 0, transform: "translateY(12px)" },
          { opacity: 1, transform: "none" },
        ],
        { duration: 220, easing: "ease-out" },
      );
    return () => {
      d?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, [opener, sheet]);
  useTelegramBack(dismiss, 5, true);
  return (
    <dialog
      ref={ref}
      className={[sheet ? "discovery-sheet" : "dialog", className].filter(Boolean).join(" ")}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <div className={sheet ? "sheet-heading" : "dialog-heading"}>
        <h2 id={id}>{title}</h2>
        <IconButton label="Закрыть" onClick={dismiss}>
          <Icon name="close" />
        </IconButton>
      </div>
      <div className={sheet ? "ui-sheet-body" : "dialog-body"}>{children}</div>
    </dialog>
  );
}
