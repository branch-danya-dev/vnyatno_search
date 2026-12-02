import { type Mode, modes } from "../navigation/sections";
import { Button } from "./FormControls";
import { Modal } from "./Modal";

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
  return (
    <Modal title={title} close={close} trigger={trigger}>
      <p>
        В режиме соискателя доступны вакансии и проекты. В режиме работодателя можно найти
        специалиста и управлять предложениями команды.
      </p>
      {(["work", "hire"] as const).map((m) => (
        <Button
          key={m}
          type="button"
          className={m === "work" ? "button primary" : "button outline"}
          onClick={() => choose(m)}
        >
          {modes[m]}
        </Button>
      ))}
    </Modal>
  );
}
