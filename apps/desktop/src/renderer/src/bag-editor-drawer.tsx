import type { BagItemEdit, BagPocketId, LiveBagState } from "@lockin/domain";
import { memo, useCallback, useEffect, useMemo, useState } from "react";

function parseStrictNonNegInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export const BagEditorDrawer = memo(function BagEditorDrawer({
  scene,
  challengeStarted,
  disabled,
  onLoadBag,
  onApplyEdits,
}: {
  readonly scene: string | null;
  readonly challengeStarted: boolean;
  readonly disabled: boolean;
  readonly onLoadBag: () => Promise<LiveBagState>;
  readonly onApplyEdits: (edits: readonly BagItemEdit[]) => Promise<LiveBagState>;
}) {
  const [bag, setBag] = useState<LiveBagState | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activePocket, setActivePocket] = useState<BagPocketId>("medicine");
  const [search, setSearch] = useState("");
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [addQty, setAddQty] = useState<string>("99");
  const [qtyDrafts, setQtyDrafts] = useState<Readonly<Record<number, string>>>({});
  const [statusMessage, setStatusMessage] = useState<{
    readonly tone: "ok" | "err";
    readonly text: string;
  } | null>(null);

  const syncDraftsFromBag = useCallback((nextBag: LiveBagState) => {
    const drafts: Record<number, string> = {};
    for (const pocket of nextBag.pockets) {
      for (const item of pocket.items) {
        drafts[item.itemId] = String(item.quantity);
      }
    }
    setQtyDrafts(drafts);
  }, []);

  const refreshBag = useCallback(async () => {
    setLoading(true);
    try {
      const next = await onLoadBag();
      setBag(next);
      syncDraftsFromBag(next);
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setLoading(false);
    }
  }, [onLoadBag, syncDraftsFromBag]);

  useEffect(() => {
    if (scene === "battle") return undefined;
    let cancelled = false;
    void onLoadBag()
      .then((next) => {
        if (cancelled) return;
        setBag(next);
        syncDraftsFromBag(next);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setStatusMessage({
          tone: "err",
          text: err instanceof Error ? err.message : String(err),
        });
      });
    return () => {
      cancelled = true;
    };
  }, [onLoadBag, scene, syncDraftsFromBag]);

  const inBattle = scene === "battle";
  const waitingForMenuClose = Boolean(bag?.supported && !bag.canEdit && scene === "overworld");

  useEffect(() => {
    if (!waitingForMenuClose || disabled || saving) return undefined;
    let cancelled = false;
    const timer = setInterval(() => {
      void onLoadBag()
        .then((next) => {
          if (cancelled) return;
          setBag(next);
          syncDraftsFromBag(next);
        })
        .catch(() => undefined);
    }, 1500);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [disabled, onLoadBag, saving, syncDraftsFromBag, waitingForMenuClose]);

  const currentPocketState = useMemo(
    () => bag?.pockets.find((p) => p.id === activePocket) ?? bag?.pockets[0] ?? null,
    [bag, activePocket],
  );
  const effectiveActivePocket = currentPocketState?.id ?? activePocket;

  const currentQtyByItemId = useMemo(() => {
    const map = new Map<number, number>();
    if (!bag) return map;
    for (const pocket of bag.pockets) {
      for (const item of pocket.items) {
        map.set(item.itemId, item.quantity);
      }
    }
    return map;
  }, [bag]);

  const filteredCatalog = useMemo(() => {
    if (!bag) return [];
    const trimmed = search.trim().toLowerCase();
    const inPocket = bag.catalog.filter((entry) => entry.pocket === effectiveActivePocket);
    if (!trimmed) return inPocket;
    return inPocket.filter(
      (entry) =>
        entry.name.toLowerCase().includes(trimmed) || String(entry.itemId).includes(trimmed),
    );
  }, [bag, effectiveActivePocket, search]);

  const effectiveSelectedId = useMemo(() => {
    if (selectedItemId && filteredCatalog.some((e) => String(e.itemId) === selectedItemId)) {
      return selectedItemId;
    }
    return filteredCatalog[0] ? String(filteredCatalog[0].itemId) : "";
  }, [filteredCatalog, selectedItemId]);

  const selectedCatalogEntry = useMemo(
    () => filteredCatalog.find((e) => String(e.itemId) === effectiveSelectedId) ?? null,
    [filteredCatalog, effectiveSelectedId],
  );

  const effectiveCanEdit = Boolean(bag?.supported && bag.canEdit && !inBattle);
  const effectiveDisabledReason = inBattle
    ? "Finish the current battle before editing the Bag."
    : (bag?.disabledReason ?? null);
  const canWrite = effectiveCanEdit && !disabled && !saving && !loading;

  const submitEdits = async (edits: readonly BagItemEdit[], summary: string) => {
    setSaving(true);
    setStatusMessage(null);
    try {
      const updated = await onApplyEdits(edits);
      setBag(updated);
      syncDraftsFromBag(updated);
      setStatusMessage({ tone: "ok", text: summary });
    } catch (err) {
      setStatusMessage({
        tone: "err",
        text: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAddSelected = () => {
    if (!selectedCatalogEntry) return;
    const parsed = parseStrictNonNegInt(addQty);
    if (parsed === null || parsed < 1 || parsed > selectedCatalogEntry.maxQuantity) {
      setStatusMessage({
        tone: "err",
        text: `Quantity must be a whole number between 1 and ${selectedCatalogEntry.maxQuantity}.`,
      });
      return;
    }
    void submitEdits(
      [{ itemId: selectedCatalogEntry.itemId, quantity: parsed }],
      `Set ${selectedCatalogEntry.name} ×${parsed} in ${currentPocketState?.label ?? "Bag"}.`,
    );
  };

  const handleUpdateSlot = (itemId: number, name: string, maxQuantity: number) => {
    const raw = qtyDrafts[itemId] ?? "";
    const parsed = parseStrictNonNegInt(raw);
    if (parsed === null || parsed < 0 || parsed > maxQuantity) {
      setStatusMessage({
        tone: "err",
        text: `Quantity for ${name} must be a whole number between 0 and ${maxQuantity}.`,
      });
      return;
    }
    const label = parsed === 0 ? `Removed ${name} from Bag.` : `Updated ${name} → ×${parsed}.`;
    void submitEdits([{ itemId, quantity: parsed }], label);
  };

  return (
    <div className="mt-2 rounded-lg border border-indigo-500/35 bg-slate-950/80 p-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold uppercase tracking-wider text-indigo-300">
            Bag &amp; QoL Cheats
          </span>
          <span className="text-[11px] text-slate-400">
            Overworld-only live RAM edits (persists in checkpoints &amp; saves)
          </span>
        </div>
        <button
          type="button"
          disabled={loading || saving}
          onClick={() => void refreshBag()}
          className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          {loading ? "Reading…" : "Refresh Bag"}
        </button>
      </div>

      {bag && !effectiveCanEdit && effectiveDisabledReason && (
        <div className="mt-2 rounded-md border border-amber-500/35 bg-amber-950/30 px-2.5 py-1.5 text-[11px] text-amber-200">
          {effectiveDisabledReason}
        </div>
      )}

      {statusMessage && (
        <div
          className={`mt-2 rounded-md border px-2.5 py-1.5 text-[11px] ${
            statusMessage.tone === "ok"
              ? "border-emerald-500/35 bg-emerald-950/30 text-emerald-200"
              : "border-rose-500/40 bg-rose-950/35 text-rose-200"
          }`}
        >
          {statusMessage.text}
        </div>
      )}

      {bag && bag.supported && (
        <>
          <div className="mt-2">
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Quick Top-Ups
            </div>
            <div className="flex flex-wrap gap-1.5">
              {bag.quickPresets.map((preset) => {
                const currentQty = currentQtyByItemId.get(preset.itemId) ?? 0;
                const isRareCandy = preset.id === "rare_candy";
                const isPreChallengeBall = !challengeStarted && preset.pocket === "pokeballs";
                return (
                  <button
                    key={preset.id}
                    type="button"
                    disabled={!canWrite}
                    title={
                      isPreChallengeBall
                        ? "Note: adding Poké Balls before receiving them in-game will activate Nuzlocke rules."
                        : `Set ${preset.label} to ×${preset.quantity}`
                    }
                    onClick={() =>
                      void submitEdits(
                        [{ itemId: preset.itemId, quantity: preset.quantity }],
                        `Set ${preset.label} → ×${preset.quantity}.`,
                      )
                    }
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-medium disabled:opacity-40 ${
                      isRareCandy
                        ? "border-indigo-500/50 bg-indigo-600/30 text-indigo-100 hover:bg-indigo-600/45"
                        : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
                    }`}
                  >
                    {preset.label}{" "}
                    <span className="font-mono text-[10px] text-slate-300">
                      {currentQty > 0
                        ? `(${currentQty}→${preset.quantity})`
                        : `×${preset.quantity}`}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="mt-2.5 border-t border-slate-800 pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div role="group" aria-label="Bag pockets" className="flex flex-wrap gap-1">
                {bag.pockets.map((pocket) => (
                  <button
                    key={pocket.id}
                    type="button"
                    aria-pressed={effectiveActivePocket === pocket.id}
                    onClick={() => {
                      setActivePocket(pocket.id);
                      setSearch("");
                      setSelectedItemId("");
                      setAddQty(pocket.id === "tms" ? "10" : "99");
                    }}
                    className={`rounded px-2 py-1 text-[11px] font-medium ${
                      effectiveActivePocket === pocket.id
                        ? "bg-slate-800 text-white"
                        : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"
                    }`}
                  >
                    {pocket.label}{" "}
                    <span className="font-mono text-[10px] text-slate-400">
                      ({pocket.items.length}/{pocket.capacity})
                    </span>
                  </button>
                ))}
              </div>
              {!challengeStarted && effectiveActivePocket === "pokeballs" && (
                <span className="text-[11px] text-amber-300">
                  Adding Poké Balls activates Nuzlocke rules
                </span>
              )}
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {currentPocketState?.lockedReason ? (
                <p className="w-full rounded border border-amber-500/35 bg-amber-950/20 px-2.5 py-1.5 text-[11px] text-amber-200">
                  {currentPocketState.lockedReason}
                </p>
              ) : (
                <>
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={`Filter ${currentPocketState?.label ?? "items"}…`}
                    className="w-40 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white placeholder:text-slate-500"
                  />
                  <select
                    aria-label="Choose item to add"
                    value={effectiveSelectedId}
                    disabled={filteredCatalog.length === 0}
                    onChange={(e) => setSelectedItemId(e.target.value)}
                    className="min-w-48 flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-white"
                  >
                    {filteredCatalog.length === 0 ? (
                      <option value="">No matching items</option>
                    ) : (
                      filteredCatalog.map((entry) => {
                        const owned = currentQtyByItemId.get(entry.itemId);
                        return (
                          <option key={entry.itemId} value={String(entry.itemId)}>
                            {entry.name}
                            {owned ? ` (in bag: ${owned})` : ""}
                          </option>
                        );
                      })
                    )}
                  </select>
                  <input
                    type="number"
                    aria-label="Item quantity"
                    min={1}
                    max={selectedCatalogEntry?.maxQuantity ?? 999}
                    value={addQty}
                    onChange={(e) => setAddQty(e.target.value)}
                    className="w-20 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-white"
                  />
                  <button
                    type="button"
                    disabled={!canWrite || !selectedCatalogEntry}
                    onClick={handleAddSelected}
                    className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
                  >
                    Set in Bag
                  </button>
                </>
              )}
            </div>

            {currentPocketState && (
              <div className="mt-2 max-h-48 overflow-y-auto rounded border border-slate-800/90 bg-slate-900/50">
                {currentPocketState.items.length === 0 ? (
                  <p className="px-2.5 py-2 text-[11px] text-slate-500">
                    No items in {currentPocketState.label} yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-800/70">
                    {currentPocketState.items.map((item) => {
                      const draft = qtyDrafts[item.itemId] ?? String(item.quantity);
                      const changed = draft !== String(item.quantity);
                      return (
                        <div
                          key={`${item.itemId}-${item.slotIndex}`}
                          className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate font-medium text-slate-100">{item.name}</span>
                            {!item.editable && (
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                                Read-only
                              </span>
                            )}
                          </div>
                          {item.editable ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="number"
                                aria-label={`Quantity for ${item.name}`}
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
                                    handleUpdateSlot(item.itemId, item.name, item.maxQuantity);
                                  }
                                }}
                                className="w-16 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-white disabled:opacity-40"
                              />
                              <button
                                type="button"
                                disabled={!canWrite || !changed}
                                onClick={() =>
                                  handleUpdateSlot(item.itemId, item.name, item.maxQuantity)
                                }
                                className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-35"
                              >
                                Apply
                              </button>
                              <button
                                type="button"
                                disabled={!canWrite}
                                title={`Remove ${item.name}`}
                                onClick={() =>
                                  void submitEdits(
                                    [{ itemId: item.itemId, quantity: 0 }],
                                    `Removed ${item.name} from Bag.`,
                                  )
                                }
                                className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-rose-300 disabled:opacity-35"
                              >
                                ×
                              </button>
                            </div>
                          ) : (
                            <span className="font-mono text-[11px] text-slate-400">
                              ×{item.quantity}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
});
