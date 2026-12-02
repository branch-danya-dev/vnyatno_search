import { Check, LoaderCircle, Upload } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Button } from "./FormControls";

export function FileUpload({
  label,
  accept,
  upload,
  hasFile = true,
}: {
  label: string;
  accept: string;
  upload: (file: File) => Promise<boolean>;
  hasFile?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [attempt, setState] = useState<"idle" | "busy" | "done" | "error">("idle");
  const state = attempt === "done" && !hasFile ? "idle" : attempt;
  const hint = useId();
  const Icon = state === "busy" ? LoaderCircle : state === "done" ? Check : Upload;
  return (
    <div className="file-upload" data-state={state}>
      <input
        hidden
        ref={input}
        type="file"
        accept={accept}
        aria-label={label}
        onChange={async (event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          setState("busy");
          try {
            setState((await upload(file)) ? "done" : "error");
          } catch {
            setState("error");
          }
        }}
      />
      <Button
        className="file-upload-trigger"
        aria-describedby={hint}
        disabled={state === "busy"}
        onClick={() => input.current?.click()}
      >
        <Icon aria-hidden="true" size={17} />
        {label}
      </Button>
      <small id={hint} role="status">
        {state === "busy"
          ? "Загрузка…"
          : state === "done"
            ? "Файл загружен"
            : state === "error"
              ? "Загрузка не удалась. Выберите файл ещё раз."
              : ""}
      </small>
    </div>
  );
}
