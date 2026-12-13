import { Search } from "lucide-react";
import { useId, useRef, useState } from "react";
import { Popover, PopoverAnchor, PopoverContent } from "../../components/ui/popover.tsx";
import { fuzzyFilter } from "../../lib/fuzzy.ts";
import type { ProjectedMapNode } from "../../lib/maps/types.ts";

function normalize(name: string) {
  return name.normalize("NFD").replace(/\p{M}/gu, "");
}

export function LocationSearch({
  nodes,
  onSelect,
}: {
  readonly nodes: readonly ProjectedMapNode[];
  readonly onSelect: (node: ProjectedMapNode) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const matches = open
    ? fuzzyFilter(nodes, normalize(query), (node) => [
        normalize(node.displayName),
        normalize(node.label),
      ])
    : [];
  const selected = matches[index];

  function close() {
    setOpen(false);
    setIndex(0);
    setQuery("");
  }

  function choose(node: ProjectedMapNode) {
    onSelect(node);
    close();
  }

  return (
    <Popover open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
      <PopoverAnchor asChild>
        <label className="flex h-9 cursor-text items-center gap-2 rounded-md bg-surface-2 px-3 text-fg-muted focus-within:inset-ring-1 focus-within:inset-ring-fg-subtle">
          <Search size={16} className="shrink-0" />
          <input
            ref={input}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={selected ? `${listId}-${selected.locationId}` : undefined}
            aria-label="Find a location"
            placeholder="Find a location…"
            className="min-w-0 flex-1 text-sm text-fg outline-none placeholder:text-fg-muted"
            value={query}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onChange={(event) => {
              setOpen(true);
              setQuery(event.target.value);
              setIndex(0);
              list.current?.scrollTo(0, 0);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" && selected) {
                event.preventDefault();
                choose(selected);
              } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setOpen(true);
                const next = Math.max(
                  0,
                  Math.min(matches.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)),
                );
                setIndex(next);
                list.current?.children[next]?.scrollIntoView({ block: "nearest" });
              }
            }}
          />
        </label>
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="w-[var(--radix-popover-trigger-width)] p-1"
        onOpenAutoFocus={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => event.preventDefault()}
        onInteractOutside={(event) => {
          if (event.target === input.current) event.preventDefault();
        }}
      >
        <div
          ref={list}
          id={listId}
          role="listbox"
          aria-label="Locations"
          className="max-h-[min(15rem,var(--radix-popover-content-available-height))] overflow-y-auto overscroll-contain"
        >
          {matches.map((node, i) => (
            <button
              key={node.locationId}
              id={`${listId}-${node.locationId}`}
              type="button"
              tabIndex={-1}
              role="option"
              aria-selected={i === index}
              onMouseDown={(event) => event.preventDefault()}
              onMouseMove={() => setIndex(i)}
              onClick={() => choose(node)}
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded px-2.5 py-2 text-left text-sm aria-selected:bg-surface-3"
            >
              {node.displayName}
              {node.label !== node.displayName && (
                <span className="text-xs text-fg-muted">{node.label}</span>
              )}
            </button>
          ))}
          {matches.length === 0 && (
            <div role="status" className="p-3 text-sm text-fg-muted">
              No matching locations
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
