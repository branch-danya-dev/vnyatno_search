import type { ReactNode } from "react";
import { Icon } from "./Icon";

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
      <label className="search-field">
        <Icon name="search" />
        <input
          type="search"
          maxLength={160}
          aria-label={label}
          placeholder={placeholder}
          value={value}
          onChange={(event) => change(event.target.value)}
        />
      </label>
      <button
        className="filter"
        type="button"
        aria-label="Расширенные фильтры"
        aria-haspopup="dialog"
        aria-expanded={expanded}
        data-filtered={filtered}
        onClick={open}
      >
        <Icon name="filter" />
      </button>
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
    <button type="button" className="button filter-tab" aria-pressed={active} onClick={choose}>
      <span>{children}</span>
    </button>
  );
}
