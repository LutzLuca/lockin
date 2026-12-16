import type { BagItemEdit, LiveBagState } from "@lockin/domain";
import { Check, Plus, RefreshCw, Trash2 } from "lucide-react";
import { memo, useMemo } from "react";
import { ItemGlyph } from "../../components/item-glyph.tsx";
import { formatGameName } from "../../lib/pokemon-display.ts";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Combobox, type ComboboxOption } from "../../components/ui/combobox.tsx";
import { Input } from "../../components/ui/input.tsx";
import { useBagEditor } from "../../hooks/use-bag-editor.ts";

export interface BagEditorDrawerProps {
  readonly scene: string | null;
  readonly challengeStarted: boolean;
  readonly disabled: boolean;
  readonly onLoadBag: () => Promise<LiveBagState>;
  readonly onApplyEdits: (edits: readonly BagItemEdit[]) => Promise<LiveBagState>;
}

export const BagEditorDrawer = memo(function BagEditorDrawer({
  scene,
  challengeStarted,
  disabled,
  onLoadBag,
  onApplyEdits,
}: BagEditorDrawerProps) {
  const {
    bag,
    loading,
    saving,
    setActivePocket,
    setSelectedItemId,
    addQty,
    setAddQty,
    qtyDrafts,
    setQtyDrafts,
    statusMessage,
    currentPocketState,
    effectiveActivePocket,
    pocketCatalog,
    currentQtyByItemId,
    effectiveSelectedId,
    selectedCatalogEntry,
    effectiveCanEdit,
    effectiveDisabledReason,
    canWrite,
    refreshBag,
    submitEdits,
    handleAddSelected,
    handleUpdateSlot,
  } = useBagEditor({ scene, disabled, onLoadBag, onApplyEdits });

  const pocketCatalogOptions = useMemo((): readonly ComboboxOption[] => {
    if (!bag) return [];
    return bag.catalog
      .filter((entry) => entry.pocket === effectiveActivePocket)
      .map((entry) => {
        const owned = currentQtyByItemId.get(entry.itemId);
        const label = formatGameName(entry.name);
        return {
          value: String(entry.itemId),
          label,
          searchText: `${entry.name} ${entry.itemId}`,
          secondary: owned !== undefined && owned > 0 ? `x${owned}` : undefined,
          icon: (
            <ItemGlyph
              spriteSlug={entry.spriteSlug}
              pocket={entry.pocket}
              name={entry.name}
              size={24}
            />
          ),
        };
      });
  }, [bag, currentQtyByItemId, effectiveActivePocket]);

  return (
    <div className="space-y-4 text-[13px]">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-fg-muted">
          Overworld RAM edits persist in checkpoints &amp; saves.
        </span>
        <Button
          size="sm"
          variant="secondary"
          disabled={loading || saving}
          onClick={() => void refreshBag()}
        >
          <RefreshCw className="h-3.5 w-3.5" />
          {loading ? "Reading…" : "Refresh"}
        </Button>
      </div>

      {!effectiveCanEdit && effectiveDisabledReason && (
        <div className="rounded-md border border-warn-border bg-warn-surface px-3 py-2 text-xs text-warn-fg">
          {effectiveDisabledReason}
        </div>
      )}

      {!bag && !effectiveDisabledReason && !statusMessage && (
        <p className="text-xs text-fg-subtle">Reading Bag from RAM…</p>
      )}

      {statusMessage && (
        <div
          className={cn(
            "rounded-md border px-3 py-2 text-xs",
            statusMessage.tone === "ok"
              ? "border-ok-border bg-ok-surface text-ok-fg"
              : "border-danger-border bg-danger-surface text-danger-fg",
          )}
        >
          {statusMessage.text}
        </div>
      )}

      {bag && bag.supported && (
        <>
          <section className="space-y-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">
              Quick Top-Ups
            </div>
            <div className="flex flex-wrap gap-1.5">
              {bag.quickPresets.map((preset) => {
                const currentQty = currentQtyByItemId.get(preset.itemId) ?? 0;
                const isPreChallengeBall = !challengeStarted && preset.pocket === "pokeballs";
                const label = formatGameName(preset.label);
                return (
                  <Button
                    key={preset.id}
                    size="sm"
                    variant="secondary"
                    disabled={!canWrite}
                    title={
                      isPreChallengeBall
                        ? "Adding Poké Balls before receiving them in-game activates Nuzlocke rules."
                        : `Set ${label} to x${preset.quantity}`
                    }
                    onClick={() =>
                      void submitEdits(
                        [{ itemId: preset.itemId, quantity: preset.quantity }],
                        `Set ${label} to x${preset.quantity}.`,
                      )
                    }
                    className="font-normal"
                  >
                    <ItemGlyph
                      spriteSlug={preset.spriteSlug}
                      pocket={preset.pocket}
                      name={preset.label}
                      size={24}
                    />
                    <span>{label}</span>
                    <span className="font-mono text-[11px] text-fg-subtle tabular-nums">
                      {currentQty > 0 ? `${currentQty}->${preset.quantity}` : `x${preset.quantity}`}
                    </span>
                  </Button>
                );
              })}
            </div>
          </section>

          <section className="space-y-3 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="group" aria-label="Bag pockets" className="flex flex-wrap gap-1">
                {bag.pockets.map((pocket) => (
                  <button
                    key={pocket.id}
                    type="button"
                    aria-pressed={effectiveActivePocket === pocket.id}
                    onClick={() => {
                      setActivePocket(pocket.id);
                      setSelectedItemId("");
                      const max =
                        bag.catalog.find((entry) => entry.pocket === pocket.id)?.maxQuantity ?? 99;
                      setAddQty(String(Math.min(max, pocket.id === "tms" ? 10 : 99)));
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                      effectiveActivePocket === pocket.id
                        ? "bg-surface-3 text-fg"
                        : "text-fg-muted hover:bg-surface-2 hover:text-fg",
                    )}
                  >
                    <ItemGlyph pocket={pocket.id} size={20} />
                    <span>{pocket.label}</span>
                    <span className="font-mono text-[11px] text-fg-subtle tabular-nums">
                      {pocket.items.length}/{pocket.capacity}
                    </span>
                  </button>
                ))}
              </div>
              {!challengeStarted && effectiveActivePocket === "pokeballs" && (
                <span className="text-xs text-warn-fg">
                  Adding Poké Balls activates Nuzlocke rules
                </span>
              )}
            </div>

            {currentPocketState?.lockedReason ? (
              <p className="rounded-md border border-warn-border bg-warn-surface/60 px-3 py-2 text-xs text-warn-fg">
                {currentPocketState.lockedReason}
              </p>
            ) : effectiveActivePocket === "hms" ? (
              <div className="space-y-2">
                <p className="text-xs text-fg-muted">HMs are reusable. You can own one of each.</p>
                <div className="max-h-72 overflow-y-auto rounded-md border border-border bg-bg">
                  {pocketCatalog.length === 0 ? (
                    <p className="px-3 py-5 text-center text-xs text-fg-subtle">
                      No HMs available for this ROM.
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {pocketCatalog.map((entry) => {
                        const owned = (currentQtyByItemId.get(entry.itemId) ?? 0) > 0;
                        const label = formatGameName(entry.name);
                        return (
                          <div
                            key={entry.itemId}
                            className="flex items-center justify-between gap-2 px-3 py-1.5"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <ItemGlyph
                                spriteSlug={entry.spriteSlug}
                                pocket="hms"
                                name={entry.name}
                                size={24}
                              />
                              <span
                                className={cn(
                                  "truncate font-normal",
                                  owned ? "text-fg" : "text-fg-muted",
                                )}
                              >
                                {label}
                              </span>
                            </div>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {owned ? (
                                <>
                                  <span className="inline-flex items-center gap-1 rounded bg-ok-surface px-1.5 py-0.5 text-[11px] font-medium text-ok-fg">
                                    <Check className="h-3 w-3" />
                                    Owned
                                  </span>
                                  <Button
                                    size="icon-xs"
                                    variant="ghost"
                                    disabled={!canWrite}
                                    title={`Remove ${label}`}
                                    aria-label={`Remove ${label}`}
                                    onClick={() =>
                                      void submitEdits(
                                        [{ itemId: entry.itemId, quantity: 0 }],
                                        `Removed ${label} from Bag.`,
                                      )
                                    }
                                  >
                                    <Trash2 className="h-3.5 w-3.5 text-fg-subtle hover:text-danger" />
                                  </Button>
                                </>
                              ) : (
                                <Button
                                  size="xs"
                                  variant="secondary"
                                  disabled={!canWrite}
                                  onClick={() =>
                                    void submitEdits(
                                      [{ itemId: entry.itemId, quantity: 1 }],
                                      `Added ${label} to Bag.`,
                                    )
                                  }
                                >
                                  <Plus className="h-3 w-3" />
                                  Add
                                </Button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Combobox
                      ariaLabel={`Search ${currentPocketState?.label ?? "items"}`}
                      options={pocketCatalogOptions}
                      value={effectiveSelectedId}
                      onValueChange={setSelectedItemId}
                      placeholder={`Add ${currentPocketState?.label ?? "item"}…`}
                      searchPlaceholder={`Fuzzy search ${currentPocketState?.label ?? "items"}…`}
                      disabled={pocketCatalogOptions.length === 0}
                    />
                  </div>
                  <Input
                    type="number"
                    aria-label="Item quantity"
                    min={1}
                    max={selectedCatalogEntry?.maxQuantity ?? 999}
                    value={addQty}
                    onChange={(e) => setAddQty(e.target.value)}
                    className="w-20 text-right font-mono tabular-nums"
                  />
                  <Button
                    size="default"
                    variant="default"
                    disabled={!canWrite || !selectedCatalogEntry}
                    onClick={handleAddSelected}
                  >
                    Set
                  </Button>
                </div>

                {currentPocketState && (
                  <div className="max-h-72 overflow-y-auto rounded-md border border-border bg-bg">
                    {currentPocketState.items.length === 0 ? (
                      <p className="px-3 py-5 text-center text-xs text-fg-subtle">
                        No items in {currentPocketState.label}.
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {currentPocketState.items.map((item) => {
                          const draft = qtyDrafts[item.itemId] ?? String(item.quantity);
                          const changed = draft !== String(item.quantity);
                          const label = formatGameName(item.name);
                          return (
                            <div
                              key={`${item.itemId}-${item.slotIndex}`}
                              className="flex items-center justify-between gap-2 px-3 py-1.5"
                            >
                              <div className="flex min-w-0 items-center gap-2">
                                <ItemGlyph
                                  spriteSlug={item.spriteSlug}
                                  pocket={effectiveActivePocket}
                                  name={item.name}
                                  size={24}
                                />
                                <span className="truncate font-normal text-fg">{label}</span>
                                {!item.editable && (
                                  <span className="text-[11px] text-fg-subtle">Read-only</span>
                                )}
                              </div>
                              {item.editable ? (
                                <div className="flex shrink-0 items-center gap-1.5">
                                  <Input
                                    type="number"
                                    aria-label={`Quantity for ${label}`}
                                    min={0}
                                    max={item.maxQuantity}
                                    disabled={!canWrite}
                                    value={draft}
                                    onChange={(e) =>
                                      setQtyDrafts((prev) => ({
                                        ...prev,
                                        [item.itemId]: e.target.value,
                                      }))
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter" && canWrite) {
                                        handleUpdateSlot(item.itemId, label, item.maxQuantity);
                                      }
                                    }}
                                    className="h-7 w-16 text-right font-mono text-xs tabular-nums"
                                  />
                                  <Button
                                    size="xs"
                                    variant="secondary"
                                    disabled={!canWrite || !changed}
                                    onClick={() =>
                                      handleUpdateSlot(item.itemId, label, item.maxQuantity)
                                    }
                                  >
                                    Apply
                                  </Button>
                                  <Button
                                    size="icon-xs"
                                    variant="ghost"
                                    disabled={!canWrite}
                                    title={`Remove ${label}`}
                                    aria-label={`Remove ${label}`}
                                    onClick={() =>
                                      void submitEdits(
                                        [{ itemId: item.itemId, quantity: 0 }],
                                        `Removed ${label} from Bag.`,
                                      )
                                    }
                                  >
                                    <Trash2 className="h-3.5 w-3.5 text-fg-subtle hover:text-danger" />
                                  </Button>
                                </div>
                              ) : (
                                <span className="font-mono text-xs text-fg-muted tabular-nums">
                                  x{item.quantity}
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
});
