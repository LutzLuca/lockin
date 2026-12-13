import type {
  AreaChoice,
  PlayerCorrectionPayload,
  SlotKind,
  TrackedPokemonView,
} from "@lockin/domain";
import { SlidersHorizontal } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { Combobox, type ComboboxOption } from "../../components/ui/combobox.tsx";
import { Select } from "../../components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { formatGameName, formatPokemonDisplayName } from "../../lib/pokemon-display.ts";
import {
  CLASSIFY_KIND_OPTIONS,
  deriveDefaultAreaKey,
  deriveDefaultSlotKind,
  extractLocKeyPrefix,
  getMetAreaChoice,
} from "./tracker-helpers.ts";

export function ClassifyPokemonPopover({
  mon,
  availableAreas,
  disabled,
  onCorrect,
}: {
  readonly mon: TrackedPokemonView;
  readonly availableAreas: readonly AreaChoice[];
  readonly disabled: boolean;
  readonly onCorrect: (payload: PlayerCorrectionPayload) => Promise<void>;
}) {
  const locPrefix = extractLocKeyPrefix(mon, availableAreas);
  const [open, setOpen] = useState(false);
  const [selectedKind, setSelectedKind] = useState<SlotKind>(() => deriveDefaultSlotKind(mon));
  const [selectedAreaKey, setSelectedAreaKey] = useState<string>(() =>
    deriveDefaultAreaKey(mon, locPrefix),
  );

  const metArea = getMetAreaChoice(mon, locPrefix);
  const areaOptions = useMemo(() => {
    const byKey = new Map<string, AreaChoice>();
    if (selectedAreaKey) {
      byKey.set(selectedAreaKey, {
        areaKey: selectedAreaKey,
        areaName: mon.assignedSlot?.areaName ?? mon.areaName ?? selectedAreaKey,
      });
    }
    if (metArea && !byKey.has(metArea.areaKey)) {
      byKey.set(metArea.areaKey, metArea);
    }
    for (const area of availableAreas) {
      byKey.set(area.areaKey, area);
    }
    return [...byKey.values()];
  }, [availableAreas, metArea, mon.areaName, mon.assignedSlot?.areaName, selectedAreaKey]);

  const areaComboboxOptions = useMemo((): readonly ComboboxOption[] => {
    const nameCounts = new Map<string, number>();
    for (const area of areaOptions) {
      const key = area.areaName.trim().toLowerCase();
      nameCounts.set(key, (nameCounts.get(key) ?? 0) + 1);
    }
    return areaOptions.map((area) => {
      const normName = area.areaName.trim().toLowerCase();
      const isMet = metArea !== null && area.areaKey === metArea.areaKey;
      const isDupName = (nameCounts.get(normName) ?? 0) > 1;
      const suffixMatch = area.areaKey.match(/:(\d+)$/);
      const idLabel = suffixMatch?.[1] ? `#${suffixMatch[1]}` : area.areaKey;
      const secondary = isMet
        ? isDupName
          ? `Met · ${idLabel}`
          : "Met"
        : isDupName
          ? idLabel
          : undefined;
      return {
        value: area.areaKey,
        label: formatGameName(area.areaName),
        searchText: `${area.areaName} ${area.areaKey}`,
        secondary,
      };
    });
  }, [areaOptions, metArea]);

  const handleSave = async (ignore: boolean) => {
    const chosenArea = areaOptions.find((a) => a.areaKey === selectedAreaKey);
    const useArea = !ignore && selectedKind !== "starter";
    try {
      await onCorrect({
        type: "player_correction",
        action: "classify_pokemon",
        pokemonId: mon.pokemonId,
        slotKind: selectedKind,
        areaKey: useArea ? (chosenArea?.areaKey ?? (selectedAreaKey || null)) : null,
        areaName: useArea ? (chosenArea?.areaName ?? null) : null,
        ignore,
      });
      setOpen(false);
    } catch {
      // Keep popover open to retry.
    }
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setSelectedKind(deriveDefaultSlotKind(mon));
          setSelectedAreaKey(deriveDefaultAreaKey(mon, locPrefix));
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          size={mon.unresolved ? "sm" : "icon-xs"}
          variant={mon.unresolved ? "warn" : "ghost"}
          disabled={disabled}
          aria-label={`Edit ${formatPokemonDisplayName(mon.displayName, mon.currentSpeciesName)}`}
          title="Classify or edit"
        >
          {mon.unresolved ? "Classify" : <SlidersHorizontal className="h-3.5 w-3.5" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 space-y-2.5 text-xs">
        <div className="text-[13px] font-semibold text-fg">
          {formatPokemonDisplayName(mon.displayName, mon.currentSpeciesName)}
          {mon.displayName.toLowerCase() !== mon.currentSpeciesName.toLowerCase()
            ? ` (${formatGameName(mon.currentSpeciesName)})`
            : ""}
        </div>

        <div className="space-y-2">
          <Select
            value={selectedKind}
            disabled={disabled}
            className="w-full"
            onChange={(e) => {
              const matched = CLASSIFY_KIND_OPTIONS.find((opt) => opt.value === e.target.value);
              if (matched) setSelectedKind(matched.value);
            }}
          >
            {CLASSIFY_KIND_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>

          {selectedKind !== "starter" && (
            <div className="space-y-1.5">
              <Combobox
                ariaLabel={`Area for ${mon.displayName}`}
                options={areaComboboxOptions}
                value={selectedAreaKey}
                onValueChange={setSelectedAreaKey}
                placeholder="Unknown area"
                searchPlaceholder="Search route or city…"
                disabled={disabled}
              />
              {metArea && selectedAreaKey !== metArea.areaKey && (
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={disabled}
                  onClick={() => setSelectedAreaKey(metArea.areaKey)}
                >
                  Use met area ({formatGameName(metArea.areaName)})
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between gap-2 pt-2.5">
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled}
            onClick={() => void handleSave(true)}
          >
            Ignore
          </Button>
          <Button
            size="sm"
            variant="default"
            disabled={disabled}
            onClick={() => void handleSave(false)}
          >
            Save
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
