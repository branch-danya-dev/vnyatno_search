import { type ReactNode, useEffect, useRef } from "react";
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
  useEffect(() => {
    const d = ref.current;
    const trigger = document.activeElement;
    d?.showModal();
    return () => {
      d?.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus({ preventScroll: true });
    };
  }, []);
  useTelegramBack(close, 5, true);
  return (
    <dialog
      ref={ref}
      className="discovery-sheet"
      aria-labelledby="filter-heading"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
    >
      <div className="sheet-heading">
        <h2 id="filter-heading">{title}</h2>
        <button className="header-icon" type="button" aria-label="Закрыть" onClick={close}>
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
