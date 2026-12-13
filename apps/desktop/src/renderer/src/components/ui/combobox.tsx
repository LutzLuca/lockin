import { Check, ChevronDown, Search } from "lucide-react";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { fuzzyFilter } from "../../lib/fuzzy.ts";
import { cn } from "./cn.ts";
import { Popover, PopoverContent, PopoverTrigger } from "./popover.tsx";

export interface ComboboxOption {
  readonly value: string;
  readonly label: string;
  readonly searchText?: string | undefined;
  readonly secondary?: string | undefined;
  readonly icon?: ReactNode | undefined;
}

export function Combobox({
  options,
  value,
  onValueChange,
  placeholder = "Select…",
  searchPlaceholder = "Type to search…",
  emptyText = "No matches",
  disabled = false,
  maxVisible = 60,
  ariaLabel,
  className,
}: {
  readonly options: readonly ComboboxOption[];
  readonly value: string;
  readonly onValueChange: (value: string) => void;
  readonly placeholder?: string;
  readonly searchPlaceholder?: string;
  readonly emptyText?: string;
  readonly disabled?: boolean;
  readonly maxVisible?: number;
  readonly ariaLabel?: string;
  readonly className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightIdx, setHighlightIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) ?? null,
    [options, value],
  );

  const filtered = useMemo(
    () =>
      fuzzyFilter(
        options,
        query,
        (opt) => (opt.searchText ? `${opt.label} ${opt.searchText}` : opt.label),
        maxVisible,
      ),
    [options, query, maxVisible],
  );

  const safeHighlight =
    filtered.length === 0 ? -1 : Math.max(0, Math.min(highlightIdx, filtered.length - 1));

  const commitSelection = (nextValue: string) => {
    onValueChange(nextValue);
    setOpen(false);
    setQuery("");
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setQuery("");
          setHighlightIdx(0);
          requestAnimationFrame(() => inputRef.current?.focus());
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-label={ariaLabel}
          disabled={disabled}
          className={cn(
            "flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-md border border-border bg-bg px-2.5 text-left text-[13px] font-normal text-fg transition-colors hover:border-border-strong focus-visible:border-border-strong focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40",
            className,
          )}
        >
          <span className="flex min-w-0 flex-1 items-center gap-2">
            {selected?.icon !== undefined && selected.icon !== null && (
              <span className="shrink-0">{selected.icon}</span>
            )}
            <span className={cn("truncate", !selected && "text-fg-subtle")}>
              {selected ? selected.label : placeholder}
            </span>
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
        </button>
      </PopoverTrigger>

      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-56 p-0">
        <div className="flex items-center gap-2 border-b border-border px-2.5 py-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setHighlightIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault();
                setHighlightIdx((i) => Math.min(filtered.length - 1, i + 1));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setHighlightIdx((i) => Math.max(0, i - 1));
              } else if (e.key === "Enter" && safeHighlight >= 0) {
                e.preventDefault();
                const picked = filtered[safeHighlight];
                if (picked) commitSelection(picked.value);
              }
            }}
            placeholder={searchPlaceholder}
            className="w-full bg-transparent text-[13px] text-fg placeholder:text-fg-subtle focus:outline-none"
          />
        </div>

        <div className="max-h-60 overflow-y-auto p-1">
          {filtered.length === 0 ? (
            <div className="px-2.5 py-4 text-center text-xs text-fg-subtle">{emptyText}</div>
          ) : (
            filtered.map((opt, idx) => {
              const isSelected = opt.value === value;
              const isHighlighted = idx === safeHighlight;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onMouseEnter={() => setHighlightIdx(idx)}
                  onClick={() => commitSelection(opt.value)}
                  className={cn(
                    "flex w-full cursor-pointer items-center justify-between gap-2 rounded px-2 py-1.5 text-left text-[13px] font-normal text-fg",
                    isHighlighted && "bg-surface-3",
                  )}
                >
                  <span className="flex min-w-0 flex-1 items-center gap-2">
                    {opt.icon !== undefined && opt.icon !== null && (
                      <span className="shrink-0">{opt.icon}</span>
                    )}
                    <span className="truncate">{opt.label}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1.5">
                    {opt.secondary && (
                      <span className="font-mono text-[11px] text-fg-subtle">{opt.secondary}</span>
                    )}
                    {isSelected && <Check className="h-3.5 w-3.5 text-ok" />}
                  </span>
                </button>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
