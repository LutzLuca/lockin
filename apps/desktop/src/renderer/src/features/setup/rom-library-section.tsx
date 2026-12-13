import type { RomLibraryEntry } from "@lockin/domain";
import { FolderSearch, Info, Plus, Search, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { GameCover } from "../../components/game-cover.tsx";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Input } from "../../components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  DialogClose,
} from "../../components/ui/dialog.tsx";
import {
  buildRomLibraryView,
  type RomLibraryItemView,
  type RomSystemFilter,
} from "./setup-view-model.ts";

function RomDetails({
  item,
  busy,
  onRemove,
}: {
  readonly item: RomLibraryItemView;
  readonly busy: boolean;
  readonly onRemove: (id: string) => void;
}) {
  const { technical, fileAvailability, trackingCompatibility } = item;
  const [confirming, setConfirming] = useState(false);
  return (
    <div className="space-y-5 overflow-y-auto p-6 text-sm">
      <div className="flex items-center gap-4 pr-6">
        <GameCover gameId={item.gameId} size="lg" />
        <div>
          <DialogTitle className="text-xl">{item.title}</DialogTitle>
          <DialogDescription className="mt-1 flex gap-3 text-sm">
            {item.languageLabel && <span>{item.languageLabel}</span>}
            <span>{item.systemFull}</span>
          </DialogDescription>
        </div>
      </div>
      <div className="space-y-2.5">
        <div>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-fg-subtle">File</span>
            <span
              className={cn(
                "font-medium",
                fileAvailability.status === "available" ? "text-ok-fg" : "text-danger-fg",
              )}
            >
              {fileAvailability.label}
            </span>
          </div>
          {fileAvailability.detail && (
            <p className="mt-1 text-xs leading-relaxed text-fg-muted">{fileAvailability.detail}</p>
          )}
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-fg-subtle">Tracking</span>
            <span
              className={cn(
                "font-medium",
                trackingCompatibility.status === "supported" ? "text-ok-fg" : "text-warn-fg",
              )}
            >
              {trackingCompatibility.label}
            </span>
          </div>
          {trackingCompatibility.profileName && (
            <p className="mt-0.5 text-xs text-fg-muted">{trackingCompatibility.profileName}</p>
          )}
          {trackingCompatibility.detail && (
            <p className="mt-1 text-xs leading-relaxed text-fg-muted">
              {trackingCompatibility.detail}
            </p>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-[90px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-xs">
        <dt className="text-fg-subtle">Game code</dt>
        <dd className="font-mono text-fg">{technical.gameCode}</dd>

        <dt className="text-fg-subtle">Revision</dt>
        <dd className="font-mono text-fg">{technical.revisionLabel}</dd>

        <dt className="text-fg-subtle">Header</dt>
        <dd className="truncate font-mono text-fg" title={technical.headerTitle}>
          {technical.headerTitle.length > 0 ? technical.headerTitle : "Unknown"}
        </dd>

        <dt className="text-fg-subtle">Maker</dt>
        <dd className="font-mono text-fg">
          {technical.makerCode.length > 0 ? technical.makerCode : "Unknown"}
        </dd>

        <dt className="text-fg-subtle">Size</dt>
        <dd className="font-mono text-fg tabular-nums">{technical.fileSizeLabel}</dd>

        <dt className="text-fg-subtle">SHA-256</dt>
        <dd className="font-mono text-fg-muted select-all" title={technical.sha256}>
          {technical.sha256Short}
        </dd>
      </dl>

      <div className="space-y-1">
        <div className="text-xs text-fg-subtle">Location</div>
        <div className="rounded-md bg-bg px-2.5 py-1.5 font-mono text-xs leading-relaxed break-all text-fg-muted select-all">
          {technical.filePath}
        </div>
      </div>

      <div
        className={cn("flex items-center justify-between gap-4", !confirming && "flex-row-reverse")}
      >
        {confirming ? (
          <>
            <span className="text-[13px] text-fg-muted">
              Remove this entry? The ROM file stays on disk.
            </span>
            <div className="flex shrink-0 gap-2">
              <Button variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>
                Cancel
              </Button>
              <Button variant="destructive" disabled={busy} onClick={() => onRemove(item.id)}>
                Remove
              </Button>
            </div>
          </>
        ) : (
          <>
            <DialogClose asChild>
              <Button>Done</Button>
            </DialogClose>
            <Button
              variant="ghost"
              className="text-danger-fg"
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              <Trash2 className="size-4" />
              Remove from library
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function RomGameRow({
  item,
  busy,
  onRemove,
}: {
  readonly item: RomLibraryItemView;
  readonly busy: boolean;
  readonly onRemove: (id: string) => void;
}) {
  const { technical } = item;
  const isMissing = item.fileAvailability.status === "missing";
  const isUntracked = item.trackingCompatibility.status === "unsupported";

  return (
    <Dialog>
      <DialogTrigger asChild>
        <button
          type="button"
          aria-label={`Details for ${item.title} (${technical.gameCode})`}
          className="group flex w-full min-w-0 cursor-pointer items-center gap-4 rounded-lg px-3 py-4 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
        >
          <GameCover
            gameId={item.gameId}
            size="lg"
            {...(isMissing ? { className: "opacity-55" } : {})}
          />

          <div className="min-w-0 flex-1">
            <div
              className={cn(
                "truncate text-base leading-snug font-semibold",
                isMissing ? "text-fg-muted" : "text-fg",
              )}
            >
              {item.title}
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[13px]">
              {item.languageLabel && <span className="text-fg-muted">{item.languageLabel}</span>}
              <span className="text-info-fg">{item.systemShort}</span>
            </div>

            {item.showFileNameHint && (
              <div className="mt-0.5 truncate text-[11px] text-fg-subtle" title={item.fileName}>
                {item.fileName}
              </div>
            )}

            {(isMissing || isUntracked) && (
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-medium">
                {isMissing && <span className="text-danger-fg">{item.fileAvailability.label}</span>}
                {isUntracked && (
                  <span className="text-warn-fg">{item.trackingCompatibility.label}</span>
                )}
              </div>
            )}
          </div>

          <Info className="size-4 shrink-0 text-fg-subtle group-hover:text-primary" />
        </button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <RomDetails item={item} busy={busy} onRemove={onRemove} />
      </DialogContent>
    </Dialog>
  );
}

export function RomLibrarySection({
  romLibrary,
  busy,
  onAddRomToLibrary,
  onScanRomFolder,
  onRemoveRomFromLibrary,
}: {
  readonly romLibrary: readonly RomLibraryEntry[];
  readonly busy: boolean;
  readonly onAddRomToLibrary: () => Promise<RomLibraryEntry | null>;
  readonly onScanRomFolder: () => Promise<void>;
  readonly onRemoveRomFromLibrary: (id: string) => Promise<boolean>;
}) {
  const [query, setQuery] = useState("");
  const [systemFilter, setSystemFilter] = useState<RomSystemFilter>("all");

  const effectiveSystemFilter: RomSystemFilter =
    systemFilter !== "all" && romLibrary.some((entry) => entry.system === systemFilter)
      ? systemFilter
      : "all";

  const library = useMemo(
    () =>
      buildRomLibraryView(romLibrary, {
        query,
        systemFilter: effectiveSystemFilter,
      }),
    [effectiveSystemFilter, query, romLibrary],
  );

  const visibleCount = library.presentItems.length + library.missingItems.length;

  return (
    <section aria-labelledby="rom-library-heading" className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-2.5">
          <h2 id="rom-library-heading" className="text-2xl font-semibold tracking-tight text-fg">
            ROM Library
          </h2>
          {library.totalCount > 0 && (
            <span className="font-mono text-xs text-fg-subtle tabular-nums">
              {library.totalCount}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="default"
            variant="ghost"
            disabled={busy}
            onClick={() => void onScanRomFolder()}
          >
            <FolderSearch className="h-3.5 w-3.5" />
            Scan Folder
          </Button>
          <Button
            size="default"
            variant="default"
            disabled={busy}
            onClick={() => void onAddRomToLibrary()}
          >
            <Plus className="h-3.5 w-3.5" />
            Add ROM
          </Button>
        </div>
      </div>

      {library.showBrowseControls && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative min-w-48 flex-1 sm:max-w-xs">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-fg-subtle" />
            <Input
              aria-label="Filter ROM library"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter games..."
              className="border-transparent bg-surface pl-8 pr-7 focus:border-border-strong"
            />
            {query.length > 0 && (
              <button
                type="button"
                aria-label="Clear filter"
                onClick={() => setQuery("")}
                className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-fg-subtle hover:text-fg"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {library.availableSystems.length > 1 && (
            <div role="group" aria-label="Filter by system" className="flex items-center gap-1">
              {(["all", ...library.availableSystems] satisfies readonly RomSystemFilter[]).map(
                (option) => {
                  const selected = effectiveSystemFilter === option;
                  const label = option === "all" ? "All" : option === "nds" ? "DS" : "GBA";
                  return (
                    <button
                      key={option}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setSystemFilter(option)}
                      className={cn(
                        "cursor-pointer rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                        selected
                          ? "bg-surface-2 text-fg"
                          : "text-fg-muted hover:bg-surface hover:text-fg",
                      )}
                    >
                      {label}
                    </button>
                  );
                },
              )}
            </div>
          )}
        </div>
      )}

      {library.totalCount === 0 ? (
        <div className="rounded-xl bg-surface/65 px-6 py-10 text-center">
          <p className="text-[14px] font-medium text-fg">No games added yet</p>
          <p className="mt-1 text-xs text-fg-muted">
            Add a Pokémon GBA or Nintendo DS ROM, or scan a folder to populate your library.
          </p>
        </div>
      ) : visibleCount === 0 ? (
        <div className="rounded-xl bg-surface/65 px-6 py-8 text-center">
          <p className="text-xs text-fg-muted">No games match your current filter.</p>
          <Button
            size="default"
            variant="ghost"
            className="mt-2"
            onClick={() => {
              setQuery("");
              setSystemFilter("all");
            }}
          >
            Clear filter
          </Button>
        </div>
      ) : (
        <div className="space-y-6">
          {library.presentItems.length > 0 && (
            <div className="-mx-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
              {library.presentItems.map((item) => (
                <RomGameRow
                  key={item.id}
                  item={item}
                  busy={busy}
                  onRemove={(id) => void onRemoveRomFromLibrary(id)}
                />
              ))}
            </div>
          )}

          {library.missingItems.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-medium text-fg-subtle">Missing files</h3>
              <div className="-mx-3 grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
                {library.missingItems.map((item) => (
                  <RomGameRow
                    key={item.id}
                    item={item}
                    busy={busy}
                    onRemove={(id) => void onRemoveRomFromLibrary(id)}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
