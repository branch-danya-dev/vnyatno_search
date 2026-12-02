import type { ReactNode } from "react";
import { Button, Input } from "./FormControls";
import { Icon } from "./Icon";

export function SearchInput({
  label,
  placeholder = label,
  value,
  change,
  maxLength = 160,
}: {
  label: string;
  placeholder?: string;
  value: string;
  change: (s: string) => void;
  maxLength?: number;
}) {
  return (
    <label
      className="search-field"
      onPointerDown={(e) => {
        e.currentTarget.dataset.pointer = "true";
      }}
      onBlur={(e) => {
        delete e.currentTarget.dataset.pointer;
      }}
    >
      <Icon name="search" />
      <Input
        type="search"
        maxLength={maxLength}
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => change(event.target.value)}
      />
    </label>
  );
}
export function SearchBar({
  label,
  placeholder = label,
  value,
  change,
  open,
  expanded,
  filtered,
}: {
  label: string;
  placeholder?: string;
  value: string;
  change: (text: string) => void;
  open: () => void;
  expanded: boolean;
  filtered: boolean;
}) {
  return (
    <div className="search-row">
      <SearchInput {...{ label, placeholder, value, change }} />
      <Button
        className="filter"
        type="button"
        aria-label="Расширенные фильтры"
        aria-haspopup="dialog"
        aria-expanded={expanded}
        data-filtered={filtered}
        onClick={open}
      >
        <Icon name="filter" />
      </Button>
    </div>
  );
}
export function FilterChip({
  active,
  choose,
  children,
}: {
  active: boolean;
  choose: () => void;
  children: ReactNode;
}) {
  return (
    <Button type="button" className="button filter-tab" aria-pressed={active} onClick={choose}>
      <span>{children}</span>
    </Button>
  );
}
