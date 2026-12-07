import type { LevelCapOverride, LiveLevelCapView } from "@lockin/domain";
import { SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Input, Select } from "../../components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { formatLevelCapDisplay } from "../../lib/linked-party.ts";
import { findNextSkippableMilestone } from "../../lib/live-state-view.ts";

export function LevelCapPopover({
  levelCap,
  busy,
  onSetLevelCapOverride,
}: {
  readonly levelCap: LiveLevelCapView;
  readonly busy: boolean;
  readonly onSetLevelCapOverride?:
    | ((override: LevelCapOverride | null) => Promise<void>)
    | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [customCapDraft, setCustomCapDraft] = useState("");

  if (levelCap.rule.kind === "none") return null;

  const formattedCap = formatLevelCapDisplay(levelCap);
  const nextSkippableMilestone = findNextSkippableMilestone(levelCap);
  const hasCapViolation = levelCap.violations.length > 0;

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (nextOpen && levelCap.capLevel !== null) {
          setCustomCapDraft(String(levelCap.capLevel));
        }
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={!onSetLevelCapOverride}
          title={
            formattedCap?.hasSplit
              ? `Ace <= Lv.${formattedCap.aceCap}, Rest <= Lv.${formattedCap.restCap}${levelCap.milestoneLabel ? ` (${levelCap.milestoneLabel})` : ""}`
              : levelCap.milestoneLabel
                ? `Level Cap: ${levelCap.milestoneLabel}`
                : "Level Cap"
          }
          className={cn(
            "flex shrink-0 cursor-pointer items-center gap-2 rounded-md border px-2.5 py-1 text-[13px] whitespace-nowrap transition-colors",
            hasCapViolation
              ? "border-warn-border bg-warn-surface text-warn-fg"
              : "border-border bg-surface text-fg hover:border-border-strong",
          )}
        >
          {levelCap.milestoneLabel && (
            <span className="max-w-36 truncate text-xs font-medium text-fg-muted">
              {levelCap.milestoneLabel}
            </span>
          )}
          <span className="font-mono font-semibold tabular-nums">
            {formattedCap
              ? formattedCap.hasSplit
                ? `Ace ${formattedCap.aceCap} · Rest ${formattedCap.restCap}`
                : `Lv.${formattedCap.primaryText}`
              : levelCap.allMilestonesCleared
                ? "Cleared"
                : "Cap -"}
          </span>
          {levelCap.source === "override" && (
            <SlidersHorizontal className="h-3.5 w-3.5 text-info" />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[13px] font-semibold text-fg">
              Level Cap{levelCap.milestoneLabel ? ` · ${levelCap.milestoneLabel}` : ""}
            </div>
            <div className="text-xs text-fg-muted">
              {levelCap.ruleSummary}
              {levelCap.inBattleGraceActive ? " · Mid-battle grace" : ""}
            </div>
          </div>
          {levelCap.source === "override" && onSetLevelCapOverride && (
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => void onSetLevelCapOverride(null)}
            >
              Reset Auto
            </Button>
          )}
        </div>

        {levelCap.violations.length > 0 && (
          <div className="space-y-1 rounded border border-warn-border bg-warn-surface/60 px-2.5 py-1.5 text-xs text-warn-fg">
            {levelCap.violations.map((v) => (
              <div key={v.instanceKey}>{v.reason}</div>
            ))}
          </div>
        )}

        {onSetLevelCapOverride && (
          <div className="space-y-2.5 border-t border-border pt-2.5">
            <Select
              aria-label="Level cap boss milestone"
              disabled={busy}
              className="w-full"
              value={
                levelCap.override?.kind === "milestone"
                  ? levelCap.override.milestoneId
                  : levelCap.override?.kind === "custom"
                    ? "__custom__"
                    : "__auto__"
              }
              onChange={(e) => {
                const val = e.target.value;
                if (val === "__auto__") {
                  void onSetLevelCapOverride(null);
                } else if (val !== "__custom__") {
                  void onSetLevelCapOverride({ kind: "milestone", milestoneId: val });
                }
              }}
            >
              <option value="__auto__">Auto (next undefeated boss)</option>
              {levelCap.override?.kind === "custom" && (
                <option value="__custom__">Custom (Lv.{levelCap.override.capLevel})</option>
              )}
              {levelCap.milestones.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.defeated ? "✓ " : ""}
                  {m.label} (Lv.{m.aceLevel}){m.optional ? " · Optional" : ""}
                </option>
              ))}
            </Select>

            <div className="flex items-center gap-2">
              <Input
                type="number"
                aria-label="Custom level cap"
                min={1}
                max={100}
                disabled={busy}
                value={customCapDraft}
                onChange={(e) => setCustomCapDraft(e.target.value)}
                placeholder="Custom Lv"
                className="w-24 font-mono tabular-nums"
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  const trimmed = customCapDraft.trim();
                  if (!/^\d{1,3}$/.test(trimmed)) return;
                  const parsed = Number(trimmed);
                  if (parsed >= 1 && parsed <= 100) {
                    void onSetLevelCapOverride({ kind: "custom", capLevel: parsed });
                  }
                }}
              >
                Set Cap
              </Button>
            </div>

            {nextSkippableMilestone && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                className="w-full justify-between"
                onClick={() =>
                  void onSetLevelCapOverride({
                    kind: "milestone",
                    milestoneId: nextSkippableMilestone.id,
                  })
                }
              >
                <span className="truncate">Skip to {nextSkippableMilestone.label}</span>
                <span className="shrink-0 font-mono text-[11px] text-fg-subtle">
                  Lv.{nextSkippableMilestone.aceLevel}
                </span>
              </Button>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
