import type { BagItemEdit, BagPocketId, LiveBagState } from "@lockin/domain";
import { useCallback, useEffect, useMemo, useState } from "react";

function parseStrictNonNegInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export interface BagStatusMessage {
  readonly tone: "ok" | "err";
  readonly text: string;
}

export interface UseBagEditorParams {
  readonly scene: string | null;
  readonly disabled: boolean;
  readonly onLoadBag: () => Promise<LiveBagState>;
  readonly onApplyEdits: (edits: readonly BagItemEdit[]) => Promise<LiveBagState>;
}

export function useBagEditor({ scene, disabled, onLoadBag, onApplyEdits }: UseBagEditorParams) {
  const [bag, setBag] = useState<LiveBagState | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [activePocket, setActivePocket] = useState<BagPocketId>("medicine");
  const [search, setSearch] = useState("");
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [addQty, setAddQty] = useState<string>("99");
  const [qtyDrafts, setQtyDrafts] = useState<Readonly<Record<number, string>>>({});
  const [statusMessage, setStatusMessage] = useState<BagStatusMessage | null>(null);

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

  const submitEdits = useCallback(
    async (edits: readonly BagItemEdit[], summary: string) => {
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
    },
    [onApplyEdits, syncDraftsFromBag],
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
  }, [addQty, currentPocketState?.label, selectedCatalogEntry, submitEdits]);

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
    [qtyDrafts, submitEdits],
  );

  return {
    bag,
    loading,
    saving,
    activePocket,
    setActivePocket,
    search,
    setSearch,
    selectedItemId,
    setSelectedItemId,
    addQty,
    setAddQty,
    qtyDrafts,
    setQtyDrafts,
    statusMessage,
    currentPocketState,
    effectiveActivePocket,
    currentQtyByItemId,
    filteredCatalog,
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
