import { useId } from "react";
import { Button, Checkbox, Input } from "./FormControls";

export function Switch({
  label,
  checked,
  change,
}: {
  label: string;
  checked: boolean;
  change: (v: boolean) => void;
}) {
  return (
    <label className="ui-switch">
      <span>{label}</span>
      <Checkbox
        role="switch"
        aria-checked={checked}
        checked={checked}
        onChange={(e) => change(e.target.checked)}
      />
    </label>
  );
}
export function SegmentedControl({
  label,
  options,
  value,
  change,
  secondary = false,
}: {
  label: string;
  options: Record<string, string>;
  value: string;
  change: (key: string) => void;
  secondary?: boolean;
}) {
  return (
    <fieldset aria-label={label} className="ui-segments" data-secondary={secondary}>
      {Object.entries(options).map(([key, title]) => (
        <Button type="button" key={key} aria-pressed={key === value} onClick={() => change(key)}>
          {title}
        </Button>
      ))}
    </fieldset>
  );
}
export function Stepper({
  label,
  value,
  min,
  max,
  change,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  change: (s: string) => void;
}) {
  const id = useId();
  const number = Number(value);
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <div className="ui-stepper">
        <Button
          type="button"
          aria-label="Уменьшить"
          disabled={value !== "" && number <= min}
          onClick={() => change(String(Math.min(max, Math.max(min, (number || min) - 1))))}
        >
          −
        </Button>
        <Input
          id={id}
          type="number"
          step={1}
          min={min}
          max={max}
          value={value}
          inputMode="numeric"
          aria-invalid={!value || !Number.isInteger(number) || number < min || number > max}
          onChange={(e) => change(e.target.value)}
        />
        <Button
          type="button"
          aria-label="Увеличить"
          disabled={value !== "" && number >= max}
          onClick={() => change(String(Math.max(min, Math.min(max, (number || min - 1) + 1))))}
        >
          +
        </Button>
      </div>
    </div>
  );
}
