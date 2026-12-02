import { useId } from "react";
import { Checkbox, Select } from "../ui/FormControls";
import type { FieldPath } from "../ui/fieldErrors";
import { TextField } from "../ui/TextField";

export function Input({
  label,
  value,
  set,
  long = false,
  numeric = false,
  path,
  limit = numeric ? null : long ? 6000 : 250,
  hint,
}: {
  label: string;
  value: string | null;
  set: (v: string) => void;
  long?: boolean;
  numeric?: boolean;
  path?: FieldPath;
  limit?: number | null;
  hint?: string;
}) {
  return (
    <TextField
      label={label}
      value={value ?? ""}
      set={set}
      long={long}
      path={path}
      limit={limit}
      hint={hint}
    />
  );
}
export function Choice<K extends string>({
  label,
  value,
  options,
  set,
}: {
  label: string;
  value: K | null;
  options: Record<K, string>;
  set: (v: K | null) => void;
}) {
  const id = useId();
  return (
    <label className="record-field" htmlFor={id}>
      <span id={`${id}-label`}>{label}</span>
      <Select
        aria-labelledby={`${id}-label`}
        id={id}
        value={value ?? ""}
        onChange={(e) => set((e.target.value || null) as K | null)}
      >
        <option value="">Не выбрано</option>
        {Object.entries<string>(options).map(([v, name]) => (
          <option key={v} value={v}>
            {name}
          </option>
        ))}
      </Select>
    </label>
  );
}
export function Check({
  label,
  value,
  set,
}: {
  label: string;
  value: boolean;
  set: (v: boolean) => void;
}) {
  return (
    <label className="resume-check">
      <Checkbox checked={value} onChange={(e) => set(e.target.checked)} /> {label}
    </label>
  );
}
