import { type ReactNode, useEffect, useId, useRef } from "react";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { Icon } from "./Icon";
export function BottomSheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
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
    const trigger = document.activeElement;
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
  }, []);
  useTelegramBack(dismiss, 5, true);
  return (
    <dialog
      ref={ref}
      className="discovery-sheet"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <div className="sheet-heading">
        <h2 id={id}>{title}</h2>
        <button className="header-icon" type="button" aria-label="Закрыть" onClick={dismiss}>
          <Icon name="close" />
        </button>
      </div>
      <div className="ui-sheet-body">{children}</div>
    </dialog>
  );
}
