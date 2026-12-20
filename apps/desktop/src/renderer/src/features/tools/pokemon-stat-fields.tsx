import type { PokemonEvSpread, PokemonIvSpread } from "@lockin/domain";
import { RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Combobox, type ComboboxOption } from "../../components/ui/combobox.tsx";
import { Input } from "../../components/ui/input.tsx";
import type { RamEditorStatusMessage } from "../../hooks/use-live-ram-resource.ts";
import {
  clampInt,
  GOD_PHYSICAL_EVS,
  GOD_SPECIAL_EVS,
  MAX_IVS,
  STAT_KEYS,
  STAT_SHORT,
  ZERO_EVS,
} from "../../hooks/use-pokemon-editor.ts";

export function RamEditorChrome({
  subtitle,
  extraActions,
  loading,
  saving,
  hasData,
  loadingLabel,
  effectiveCanEdit,
  effectiveDisabledReason,
  statusMessage,
  onRefresh,
}: {
  readonly subtitle: string;
  readonly extraActions?: ReactNode;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly hasData: boolean;
  readonly loadingLabel: string;
  readonly effectiveCanEdit: boolean;
  readonly effectiveDisabledReason: string | null;
  readonly statusMessage: RamEditorStatusMessage | null;
  readonly onRefresh: () => void;
}) {
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-fg-muted">{subtitle}</span>
        <div className="flex items-center gap-1.5">
          {extraActions}
          <Button size="sm" variant="secondary" disabled={loading || saving} onClick={onRefresh}>
            <RefreshCw className="h-3.5 w-3.5" />
            {loading ? "Reading…" : "Refresh"}
          </Button>
        </div>
      </div>

      {!effectiveCanEdit && effectiveDisabledReason && (
        <div className="rounded-md border border-warn-border bg-warn-surface px-3 py-2 text-xs text-warn-fg">
          {effectiveDisabledReason}
        </div>
      )}

      {!hasData && !effectiveDisabledReason && !statusMessage && (
        <p className="text-xs text-fg-subtle">{loadingLabel}</p>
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
    </>
  );
}

export function MoveSlotsGrid({
  ariaPrefix,
  moves,
  options,
  onChangeMove,
}: {
  readonly ariaPrefix: string;
  readonly moves: readonly [number, number, number, number];
  readonly options: readonly ComboboxOption[];
  readonly onChangeMove: (idx: 0 | 1 | 2 | 3, moveId: number) => void;
}) {
  return (
    <div className="grid grid-cols-1 gap-2 @sm:grid-cols-2">
      {([0, 1, 2, 3] as const).map((idx) => (
        <Combobox
          key={idx}
          ariaLabel={`${ariaPrefix} Move ${idx + 1}`}
          options={options}
          value={String(moves[idx])}
          onValueChange={(val) => onChangeMove(idx, Number(val))}
          placeholder={`Move ${idx + 1}`}
          searchPlaceholder="Fuzzy search move…"
        />
      ))}
    </div>
  );
}

export function IvEvGrid({
  ariaPrefix,
  headerLabel,
  ivs,
  evs,
  showEvPresets = false,
  surfaceClass = "bg-bg p-3",
  onChangeIvs,
  onChangeEvs,
}: {
  readonly ariaPrefix?: string;
  readonly headerLabel: string;
  readonly ivs: PokemonIvSpread;
  readonly evs: PokemonEvSpread;
  readonly showEvPresets?: boolean;
  readonly surfaceClass?: string;
  readonly onChangeIvs: (next: PokemonIvSpread) => void;
  readonly onChangeEvs: (next: PokemonEvSpread) => void;
}) {
  return (
    <div className={cn("space-y-2 rounded-md border border-border", surfaceClass)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-fg-muted">{headerLabel}</span>
        <div className="flex flex-wrap gap-1">
          <Button size="xs" variant="outline" onClick={() => onChangeIvs(MAX_IVS)}>
            31 IVs
          </Button>
          {showEvPresets && (
            <>
              <Button size="xs" variant="outline" onClick={() => onChangeEvs(GOD_PHYSICAL_EVS)}>
                252 Atk/Spe
              </Button>
              <Button size="xs" variant="outline" onClick={() => onChangeEvs(GOD_SPECIAL_EVS)}>
                252 SpA/Spe
              </Button>
            </>
          )}
          <Button size="xs" variant="ghost" onClick={() => onChangeEvs(ZERO_EVS)}>
            0 EVs
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-6 gap-1.5">
        {STAT_KEYS.map((key) => (
          <div key={key} className="flex flex-col gap-1">
            <span className="text-center text-[11px] font-medium text-fg-subtle">
              {STAT_SHORT[key]}
            </span>
            <Input
              type="number"
              aria-label={ariaPrefix ? `${ariaPrefix} ${STAT_SHORT[key]} IV` : undefined}
              min={0}
              max={31}
              value={ivs[key]}
              onChange={(e) => onChangeIvs({ ...ivs, [key]: clampInt(e.target.value, 0, 31, 0) })}
              className="h-7 px-1 text-center font-mono text-xs tabular-nums"
            />
            <Input
              type="number"
              aria-label={ariaPrefix ? `${ariaPrefix} ${STAT_SHORT[key]} EV` : undefined}
              min={0}
              max={255}
              value={evs[key]}
              onChange={(e) => onChangeEvs({ ...evs, [key]: clampInt(e.target.value, 0, 255, 0) })}
              className="h-7 px-1 text-center font-mono text-xs text-ok-fg tabular-nums"
            />
          </div>
        ))}
      </div>
    </div>
  );
}
