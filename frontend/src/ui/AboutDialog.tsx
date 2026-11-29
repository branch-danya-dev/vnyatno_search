import { useEffect, useRef } from "react";
import { type Mode, modes } from "../navigation/sections";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { Fluid } from "./Fluid";
import { Icon } from "./Icon";

export function AboutDialog({
  close,
  choose,
  title,
  trigger,
}: {
  close: () => void;
  choose: (mode: Mode) => void;
  title: string;
  trigger: HTMLButtonElement | null;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.setAttribute("closedby", "any");
    dialog?.showModal();
    return () => {
      dialog?.close();
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    };
  }, [trigger]);
  useTelegramBack(close, 3, true);
  return (
    <dialog
      ref={ref}
      aria-labelledby="about-title"
      className="dialog"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="dialog-heading">
        <h2 id="about-title">{title}</h2>
        <button className="button icon-button" type="button" onClick={close} aria-label="Закрыть">
          <Icon name="close" />
        </button>
      </div>
      <div className="dialog-body">
        <Fluid />
        <h3>Работа на понятных условиях.</h3>
        <p>Люди, проекты и возможности — на равных.</p>
        {(["work", "hire"] as const).map((m) => (
          <button
            key={m}
            type="button"
            className={m === "work" ? "button primary" : "button outline"}
            onClick={() => choose(m)}
          >
            {modes[m]}
          </button>
        ))}
      </div>
    </dialog>
  );
}
