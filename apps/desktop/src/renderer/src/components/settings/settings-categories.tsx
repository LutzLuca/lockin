import { Search, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../ui/button.tsx";
import { cn } from "../ui/cn.ts";
import { Input } from "../ui/input.tsx";

export interface SettingsCategory<Id extends string> {
  readonly id: Id;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly searchKeywords: readonly string[];
}

function normalize(text: string) {
  return text.toLowerCase().replaceAll("é", "e");
}

export function SettingsCategories<Id extends string>({
  categories,
  modified,
  children,
}: {
  readonly categories: readonly SettingsCategory<Id>[];
  readonly modified: Record<Id, boolean>;
  readonly children: (category: Id) => ReactNode;
}) {
  const [activeCategory, setActiveCategory] = useState(categories[0]?.id);
  const [search, setSearch] = useState("");
  const query = normalize(search.trim());
  const filtered = categories.filter((category) =>
    [category.label, ...category.searchKeywords].some((word) => normalize(word).includes(query)),
  );
  const current = filtered.find((category) => category.id === activeCategory) ?? filtered[0];
  return (
    <div className="flex min-h-0 flex-1">
      <aside className="flex w-52 shrink-0 flex-col gap-3 border-r border-border bg-bg/50 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-subtle" />
          <Input
            type="search"
            aria-label="Filter categories"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter categories…"
            className="pl-8"
          />
        </div>
        <nav aria-label="Settings categories" className="space-y-1 overflow-y-auto">
          {filtered.map((category) => {
            const Icon = category.icon;
            const selected = current?.id === category.id;
            return (
              <button
                type="button"
                key={category.id}
                aria-current={selected ? "page" : undefined}
                onClick={() => setActiveCategory(category.id)}
                className={cn(
                  "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2.5 text-left text-xs",
                  selected
                    ? "bg-surface-3 font-medium text-fg"
                    : "text-fg-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                <Icon className={cn("size-4 shrink-0", selected && "text-ok")} />
                <span className="flex-1">{category.label}</span>
                {modified[category.id] && (
                  <span
                    className="size-1.5 rounded-full bg-ok"
                    title="Modified"
                    aria-label="Modified"
                  />
                )}
              </button>
            );
          })}
        </nav>
      </aside>

      <div key={current?.id} className="min-w-0 flex-1 overflow-y-auto px-6 py-5">
        {current ? (
          children(current.id)
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-xs text-fg-muted">
            No matching categories
            <Button size="sm" onClick={() => setSearch("")}>
              Clear filter
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
