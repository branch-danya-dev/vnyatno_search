import { useId } from "react";
import { Input, Textarea } from "./FormControls";
import { type FieldPath, useFieldError } from "./fieldErrors";
export function TextField({
  label,
  value,
  set,
  type = "text",
  long = false,
  path,
  limit = type === "text" ? (long ? 4000 : 200) : null,
  hint,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  type?: string;
  long?: boolean;
  path?: FieldPath;
  limit?: number | null;
  hint?: string;
}) {
  const id = useId();
  const serverError = useFieldError(path);
  const length = [...value.trim()].length;
  const error =
    limit && length > limit ? `Не более ${limit} символов. Сейчас: ${length}.` : serverError;
  const help = hint ?? (limit ? `До ${limit} символов.` : "");
  const props = {
    id,
    "aria-labelledby": `${id}-label`,
    "aria-invalid": !!error,
    "aria-describedby": error ? `${id}-error` : help ? `${id}-hint` : undefined,
    value,
  };
  return (
    <label htmlFor={id} className="record-field">
      <span id={`${id}-label`}>{label}</span>
      {long ? (
        <Textarea {...props} rows={3} onChange={(e) => set(e.target.value)} />
      ) : (
        <Input {...props} type={type} onChange={(e) => set(e.target.value)} />
      )}
      {error ? (
        <small id={`${id}-error`} className="field-error">
          {error}
        </small>
      ) : (
        help && <small id={`${id}-hint`}>{help}</small>
      )}
    </label>
  );
}
