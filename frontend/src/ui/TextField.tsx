import { useId } from "react";
export function TextField({
  label,
  value,
  set,
  type = "text",
  long = false,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  type?: string;
  long?: boolean;
}) {
  const id = useId();
  return (
    <label htmlFor={id} className="record-field">
      {label}
      {long ? (
        <textarea id={id} value={value} rows={3} onChange={(e) => set(e.target.value)} />
      ) : (
        <input id={id} type={type} value={value} onChange={(e) => set(e.target.value)} />
      )}
    </label>
  );
}
