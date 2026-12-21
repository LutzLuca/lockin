import type { BagItemEdit, BagPocketId, LiveBagState } from "@lockin/domain";
import { useCallback, useMemo, useState } from "react";
import { useLiveRamResource } from "./use-live-ram-resource.ts";

function parseStrictNonNegInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export interface UseBagEditorParams {
  readonly scene: string | null;
  readonly disabled: boolean;
  readonly onLoadBag: () => Promise<LiveBagState>;
  readonly onApplyEdits: (edits: readonly BagItemEdit[]) => Promise<LiveBagState>;
}

export function useBagEditor({ scene, disabled, onLoadBag, onApplyEdits }: UseBagEditorParams) {
  const [activePocket, setActivePocket] = useState<BagPocketId>("medicine");
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [addQty, setAddQty] = useState<string>("99");
  const [qtyDrafts, setQtyDrafts] = useState<Readonly<Record<number, string>>>({});

  const syncDraftsFromBag = useCallback((nextBag: LiveBagState) => {
    const drafts: Record<number, string> = {};
    for (const pocket of nextBag.pockets) {
      for (const item of pocket.items) {
        drafts[item.itemId] = String(item.quantity);
      }
    }
    setQtyDrafts(drafts);
  }, []);

  const {
    data: bag,
    loading,
    saving,
    statusMessage,
    setStatusMessage,
    effectiveCanEdit,
    effectiveDisabledReason,
    canWrite,
    refresh: refreshBag,
    runMutation,
  } = useLiveRamResource({
    scene,
    disabled,
    battleReason: "Finish the current battle before editing the Bag.",
    onLoad: onLoadBag,
    onLoaded: syncDraftsFromBag,
  });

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

  const pocketCatalog = useMemo(
    () => (bag ? bag.catalog.filter((entry) => entry.pocket === effectiveActivePocket) : []),
    [bag, effectiveActivePocket],
  );

  const effectiveSelectedId = useMemo(() => {
    if (selectedItemId && pocketCatalog.some((e) => String(e.itemId) === selectedItemId)) {
      return selectedItemId;
    }
    return pocketCatalog[0] ? String(pocketCatalog[0].itemId) : "";
  }, [pocketCatalog, selectedItemId]);

  const selectedCatalogEntry = useMemo(
    () => pocketCatalog.find((e) => String(e.itemId) === effectiveSelectedId) ?? null,
    [pocketCatalog, effectiveSelectedId],
  );

  const submitEdits = useCallback(
    (edits: readonly BagItemEdit[], summary: string) =>
      runMutation(
        () => onApplyEdits(edits),
        (next) => ({ next, message: summary }),
      ),
    [onApplyEdits, runMutation],
  );

  const handleAddSelected = useCallback(() => {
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
  }, [addQty, currentPocketState?.label, selectedCatalogEntry, setStatusMessage, submitEdits]);

  const handleUpdateSlot = useCallback(
    (itemId: number, name: string, maxQuantity: number) => {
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
    },
    [qtyDrafts, setStatusMessage, submitEdits],
  );

  return {
    bag,
    loading,
    saving,
    activePocket,
    setActivePocket,
    selectedItemId,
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
  };
}
