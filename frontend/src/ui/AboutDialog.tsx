import { useEffect, useRef } from "react";
import { useTelegramBack } from "../telegram/useTelegramBack";
import { modes, type Mode } from "../navigation/sections";
import { Fluid } from "./Fluid";
import { Icon } from "./Icon";

export function AboutDialog({ close, choose, title }: { close: () => void; choose: (mode: Mode) => void; title: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  useTelegramBack(close, 3, true);
  return <dialog ref={ref} aria-labelledby="about-title" className="dialog" onCancel={(e) => { e.preventDefault(); close(); }}
    onClick={(e) => { if (e.target === ref.current) {
      const bounds = ref.current.getBoundingClientRect();
      if (e.clientX < bounds.left || e.clientX > bounds.right || e.clientY < bounds.top || e.clientY > bounds.bottom) close();
    } }}>
    <div className="dialog-heading"><h2 id="about-title">{title}</h2><button className="button icon-button" type="button" onClick={close} aria-label="Закрыть"><Icon name="close" /></button></div>
    <div className="dialog-body"><Fluid /><h3>Работа на понятных условиях.</h3><p>Люди, проекты и возможности — на равных.</p>
    {(["work","hire"] as const).map((m) => <button key={m} type="button" className={m === "work" ? "button primary" : "button outline"} onClick={() => choose(m)}>{modes[m]}</button>)}</div>
  </dialog>;
}
