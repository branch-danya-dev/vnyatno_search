import { type Mode, modes } from "../navigation/sections";
import { Button } from "./FormControls";
export function ModeSwitch({ mode, choose }: { mode: Mode; choose: (mode: Mode) => void }) {
  return (
    <fieldset className="modes" data-mode={mode} aria-label="Режим использования">
      {(["work", "hire"] as const).map((option) => (
        <Button
          type="button"
          key={option}
          aria-pressed={mode === option}
          onClick={() => choose(option)}
        >
          {modes[option]}
        </Button>
      ))}
    </fieldset>
  );
}
