import type { ComponentProps } from "react";

type ButtonProps = ComponentProps<"button"> & { variant?: "primary" | "outline" | "quiet" };
export function Button({ type = "button", variant, className, ...props }: ButtonProps) {
  return (
    <button
      type={type}
      className={variant ? ["button", variant, className].filter(Boolean).join(" ") : className}
      data-ui-button={variant ?? (className ? "custom" : "default")}
      {...props}
    />
  );
}
export function IconButton({ label, ...props }: ButtonProps & { label: string }) {
  return <Button className="header-icon" aria-label={label} {...props} />;
}
export function Input({ type = "text", ...props }: ComponentProps<"input">) {
  return <input type={type} data-ui-field={type} {...props} />;
}
export function Textarea(props: ComponentProps<"textarea">) {
  return <textarea data-ui-field="textarea" {...props} />;
}
export function Select(props: ComponentProps<"select">) {
  return <select data-ui-field="select" {...props} />;
}
export function Checkbox(props: Omit<ComponentProps<"input">, "type">) {
  return <Input type="checkbox" {...props} />;
}
export function RadioGroup({ label, ...props }: ComponentProps<"fieldset"> & { label: string }) {
  return (
    <fieldset className="ui-radio-group" {...props}>
      <legend>{label}</legend>
      {props.children}
    </fieldset>
  );
}
