import { useState, useRef, useEffect, useId, useCallback } from "react";
import type { KeyboardEvent, RefObject } from "react";

export interface SearchSelectOption {
  value: string;
  label: string;
  detail?: string;
}

export interface SearchSelectProps {
  options: SearchSelectOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  onCreateNew?: (query: string) => void;
  autoFocus?: boolean;
  id?: string;
  // Enter picks the highlighted first match while the query is non-empty.
  selectFirstOnEnter?: boolean;
  // Called after a selection, so the caller can move the focus on.
  onCommit?: (value: string) => void;
  inputRef?: RefObject<HTMLInputElement>;
  searchDetails?: boolean;
}

const ROW = "mx-1 flex h-7 items-center justify-between gap-2 rounded px-2 text-left text-sm hover:bg-hover touch:h-11 touch:text-base";

// Prefer label matches, with prefixes first, then shorter labels and alphabetical order.
export function sortMatches(options: SearchSelectOption[], query: string, searchDetails = false): SearchSelectOption[] {
  const normalize = (value: string) => {
    const lower = value.toLowerCase();
    return searchDetails ? lower.normalize("NFD").replace(/\p{M}/gu, "").trim() : lower;
  };
  const q = normalize(query);
  if (!q) return options;
  const terms = q.split(/\s+/);
  return options
    .map((option) => {
      const label = normalize(option.label);
      if (label.startsWith(q)) return { option, rank: 0 };
      if (label.includes(q)) return { option, rank: 1 };
      const searchable = `${label} ${normalize(option.detail ?? "")}`;
      return { option, rank: searchDetails && terms.every((term) => searchable.includes(term)) ? 2 : -1 };
    })
    .filter(({ rank }) => rank >= 0)
    .sort((a, b) => {
      return a.rank - b.rank ||
        a.option.label.length - b.option.label.length ||
        a.option.label.localeCompare(b.option.label, "fr");
    })
    .map(({ option }) => option);
}

export default function SearchSelect({
  options,
  value,
  onChange,
  placeholder = "Rechercher…",
  className = "",
  onCreateNew,
  autoFocus,
  id,
  selectFirstOnEnter = true,
  onCommit,
  inputRef: externalInputRef,
  searchDetails = false,
}: SearchSelectProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(-1);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const baseId = useId();
  const listId = `${baseId}-list`;

  const setInputRef = useCallback((el: HTMLInputElement | null) => {
    inputRef.current = el;
    if (externalInputRef) (externalInputRef as { current: HTMLInputElement | null }).current = el;
  }, [externalInputRef]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>('[data-active="true"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const selected = options.find((o) => o.value === value);
  const trimmed = query.trim();
  const filtered = sortMatches(options, query, searchDetails);
  const canCreate = Boolean(onCreateNew && trimmed);
  const rowCount = filtered.length + (canCreate ? 1 : 0);
  const firstIndex = selectFirstOnEnter ? 0 : -1;
  const rowId = (i: number) => (i < filtered.length ? `${baseId}-opt-${i}` : `${baseId}-new`);
  const listOpen = open && rowCount > 0;
  const activeId = listOpen && active >= 0 && active < rowCount ? rowId(active) : undefined;

  const close = () => { setOpen(false); setQuery(""); setActive(-1); };
  const select = (v: string) => {
    onChange(v);
    close();
    if (onCommit) onCommit(v);
    else inputRef.current?.blur();
  };
  const create = () => { onCreateNew?.(trimmed); close(); inputRef.current?.blur(); };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { close(); inputRef.current?.blur(); return; }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      setActive((a) => Math.min(a + 1, rowCount - 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
      return;
    }
    if (e.key === "Enter") {
      if (active >= 0 && active < filtered.length) { e.preventDefault(); select(filtered[active].value); return; }
      if (active === filtered.length && canCreate) { e.preventDefault(); create(); }
    }
  };

  return (
    <div ref={ref} className={`relative ${className}`}>
      <input
        ref={setInputRef}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        aria-controls={listOpen ? listId : undefined}
        aria-activedescendant={activeId}
        className="input-field"
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={open ? query : selected?.label || ""}
        onFocus={() => { setOpen(true); setQuery(""); setActive(-1); }}
        onChange={(e) => { setQuery(e.target.value); setActive(e.target.value ? firstIndex : -1); }}
        onKeyDown={onKeyDown}
      />
      {listOpen && (
        <div ref={listRef} id={listId} role="listbox" className="absolute z-50 mt-1 max-h-64 w-full min-w-[16rem] max-w-[calc(100vw-2rem)] overflow-auto rounded-lg bg-background py-1 shadow-menu">
          {filtered.map((opt, i) => (
            <button
              key={opt.value}
              id={rowId(i)}
              type="button"
              role="option"
              aria-selected={opt.value === value}
              data-active={i === active}
              onMouseEnter={() => setActive(i)}
              onClick={() => select(opt.value)}
              className={`${ROW} ${i === active ? "bg-hover" : ""} ${opt.value === value ? "font-medium" : ""}`}
            >
              <span className="truncate">{opt.label}</span>
              {opt.detail && <span className="max-w-[50%] shrink-0 truncate text-caption text-muted-foreground" title={opt.detail}>{opt.detail}</span>}
            </button>
          ))}
          {canCreate && (
            <button
              type="button"
              id={rowId(filtered.length)}
              role="option"
              aria-selected={false}
              data-active={active === filtered.length}
              onMouseEnter={() => setActive(filtered.length)}
              onClick={create}
              className={`${ROW} mt-1 rounded-none border-t border-border pt-1 text-primary ${active === filtered.length ? "bg-hover" : ""}`}
            >
              + Créer « {trimmed} »
            </button>
          )}
        </div>
      )}
    </div>
  );
}
