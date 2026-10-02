import { type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAnchoredLayer } from "./FloatingLayer";
import { ChevronDown } from "lucide-react";
import type { ActivityKindFilter } from "../shared/types";

export type FilterOption<T extends string> = {
  value: T;
  label: string;
  meta?: number | string;
  icon?: ReactNode;
  content?: ReactNode;
  searchText?: string;
  tone?: ActivityKindFilter;
};

export function FilterPopover<T extends string>({
  label,
  onChange,
  onOpenChange,
  onQueryChange,
  open,
  options,
  query,
  selectedContent,
  variant,
  value
}: {
  label: string;
  onChange: (value: T) => void;
  onOpenChange: (open: boolean) => void;
  onQueryChange: (query: string) => void;
  open: boolean;
  options: Array<FilterOption<T>>;
  query: string;
  selectedContent?: ReactNode;
  variant: "kind" | "user";
  value: T;
}) {
  const layer = useAnchoredLayer({ open, onOpenChange, placement: variant === "user" ? "bottom-end" : "bottom-start", minWidth: variant === "user" ? 220 : 200, maxWidth: 320, maxHeight: variant === "user" ? 460 : 320 });
  const normalizedQuery = query.trim().toLowerCase();
  const selected = options.find((option) => option.value === value) ?? options[0];
  const filtered = normalizedQuery ? options.filter((option) => optionSearchText(option).includes(normalizedQuery)) : options;


  return (
    <div className={`filter-popover filter-popover-${variant}`}>
      <span>{label}</span>
      <button className="filter-popover-trigger" ref={layer.refs.setReference} type="button" onClick={() => onOpenChange(!open)} aria-expanded={open} aria-controls={open ? layer.id : undefined} aria-haspopup="dialog">
        <span className="filter-popover-value">{selectedContent ?? optionContent(selected)}</span>
        <ChevronDown className="filter-popover-arrow" size={15} aria-hidden="true" />
      </button>
      {open && layer.portalTarget ? createPortal(
        <div className={`filter-popover-menu filter-popover-menu-${variant}`} role="dialog" aria-label={`选择${label}`} id={layer.id} ref={layer.refs.setFloating} style={layer.floatingStyles}>
          <input value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder={`搜索${label}`} />
          {filtered.map((option) => (
            <button
              className={value === option.value ? "active" : ""}
              key={option.value}
              onClick={() => {
                onChange(option.value);
                onOpenChange(false);
              }}
              type="button"
            >
              {optionContent(option)}
            </button>
          ))}
        </div>, layer.portalTarget
      ) : null}
    </div>
  );
}

function optionContent<T extends string>(option: FilterOption<T>) {
  return option.content ?? (
    <span className="filter-option-content">
      {option.tone ? <span className={`filter-option-icon kind-${option.tone}`}>{option.icon}</span> : option.icon}
      <span className="filter-option-label">{option.label}</span>
      {option.meta !== undefined ? <span className="filter-option-count">{option.meta}</span> : null}
    </span>
  );
}

function optionSearchText<T extends string>(option: FilterOption<T>) {
  return (option.searchText ?? `${option.label} ${option.value}`).toLowerCase();
}
