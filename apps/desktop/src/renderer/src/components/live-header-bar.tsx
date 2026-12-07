import type {
  GameId,
  LevelCapOverride,
  LiveGameState,
  LiveLevelCapView,
  LiveSessionStatus,
  SoulLinkRoomSnapshot,
} from "@lockin/domain";
import {
  AlertTriangle,
  Archive,
  Backpack,
  Check,
  Download,
  Loader2,
  Minus,
  Plus,
  Power,
  RotateCcw,
  Save,
  ScrollText,
  Settings,
  Shield,
  SlidersHorizontal,
  Sparkles,
  WifiOff,
  Wrench,
  X,
} from "lucide-react";
import { useState } from "react";
import type { Workspace } from "../hooks/use-lockin-app.ts";
import { projectBadgeProgress } from "../lib/badges.ts";
import { formatLevelCapDisplay } from "../lib/linked-party.ts";
import { findNextSkippableMilestone, resolveLiveGameId } from "../lib/live-state-view.ts";
import { BadgeSprite } from "./badge-sprite.tsx";
import { GameCover, getGameAccentColor } from "./game-cover.tsx";
import { Button } from "./ui/button.tsx";
import { cn } from "./ui/cn.ts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.tsx";
import { Input, Select } from "./ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip.tsx";

export interface AttentionItem {
  readonly id: string;
  readonly severity: "warn" | "danger";
  readonly title: string;
  readonly detail: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}

export type LiveSubTab = "live" | "links" | "tracker" | "graveyard";

export function LiveHeaderBar({
  workspaces,
  currentWorkspace,
  onSelectWorkspace,
  activeRunning,
  session,
  liveState,
  gameId,
  attemptNumber,
  levelCap,
  onSetLevelCapOverride,
  activeSessionRoom,
  attentionItems,
  hasTrace,
  steadyRepelBusy,
  canSaveCheckpoint,
  busyLabel,
  liveTab,
  onSelectLiveTab,
  hasActiveTracker,
  unresolvedCount,
  deadCount,
  e4ItemsUsed,
  e4ItemCap,
  showE4Counter,
  onSetE4ItemsUsed,
  onOpenRules,
  onToggleSteadyRepel,
  onOpenBag,
  onOpenSpawner,
  onSaveCheckpoint,
  onOpenBackups,
  onExportTrace,
  onCloseSession,
}: {
  readonly workspaces: readonly {
    readonly id: Workspace;
    readonly label: string;
    readonly available: boolean;
  }[];
  readonly currentWorkspace: Workspace;
  readonly onSelectWorkspace: (ws: Workspace) => void;
  readonly activeRunning: boolean;
  readonly session: LiveSessionStatus | null;
  readonly liveState: LiveGameState | null;
  readonly gameId: GameId | null;
  readonly attemptNumber: number | null;
  readonly levelCap: LiveLevelCapView | null | undefined;
  readonly onSetLevelCapOverride?:
    | ((override: LevelCapOverride | null) => Promise<void>)
    | undefined;
  readonly activeSessionRoom: SoulLinkRoomSnapshot | null;
  readonly attentionItems: readonly AttentionItem[];
  readonly hasTrace: boolean;
  readonly steadyRepelBusy: boolean;
  readonly canSaveCheckpoint: boolean;
  readonly busyLabel: string | null;
  readonly liveTab: LiveSubTab;
  readonly onSelectLiveTab: (tab: LiveSubTab) => void;
  readonly hasActiveTracker: boolean;
  readonly unresolvedCount: number;
  readonly deadCount: number;
  readonly e4ItemsUsed: number;
  readonly e4ItemCap: number | null;
  readonly showE4Counter: boolean;
  readonly onSetE4ItemsUsed?: ((count: number) => Promise<void>) | undefined;
  readonly onOpenRules: (() => void) | null;
  readonly onToggleSteadyRepel: () => void;
  readonly onOpenBag: () => void;
  readonly onOpenSpawner: () => void;
  readonly onSaveCheckpoint: () => void;
  readonly onOpenBackups: () => void;
  readonly onExportTrace: () => void;
  readonly onCloseSession: (saveBeforeClose: boolean) => void;
}) {
  const [customCapDraft, setCustomCapDraft] = useState("");
  const [capOpen, setCapOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const busy = Boolean(busyLabel);
  const resolvedGameId = activeRunning
    ? resolveLiveGameId(gameId, liveState?.profile ?? null)
    : null;
  const badgeProgress = activeRunning
    ? projectBadgeProgress({
        gameId: resolvedGameId,
        badgeMask: liveState?.trainer?.badges ?? null,
        levelCap: levelCap ?? null,
      })
    : null;
  const formattedCap = formatLevelCapDisplay(levelCap);
  const nextSkippableMilestone = findNextSkippableMilestone(levelCap);
  const hasCapViolation = (levelCap?.violations.length ?? 0) > 0;
  const hasDangerAttention = attentionItems.some((a) => a.severity === "danger");
  const isLiveMode = activeRunning && currentWorkspace === "live";

  const repel = session?.steadyRepel;
  const manualRepelActive = Boolean(repel && !repel.enabled && (liveState?.repelSteps ?? 0) > 0);
  const accentColor = resolvedGameId ? getGameAccentColor(resolvedGameId) : null;

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border bg-surface">
        {accentColor && (
          <div
            aria-hidden="true"
            style={{ backgroundColor: accentColor }}
            className="h-[2px] w-full opacity-80"
          />
        )}

        <div className="mx-auto flex h-11 w-full max-w-6xl items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="text-[14px] font-semibold tracking-tight text-fg">Lockin</span>
            <nav
              aria-label="Workspace"
              className="flex items-center gap-0.5 border-l border-border pl-2.5"
            >
              {workspaces
                .filter((w) => w.available)
                .map((w) => {
                  const selected = currentWorkspace === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => onSelectWorkspace(w.id)}
                      className={cn(
                        "cursor-pointer rounded-md px-2.5 py-1 text-[13px] font-medium whitespace-nowrap transition-colors",
                        selected
                          ? "bg-surface-3 text-fg"
                          : "text-fg-muted hover:bg-surface-2 hover:text-fg",
                      )}
                    >
                      {w.label}
                    </button>
                  );
                })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {busyLabel && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    aria-label={busyLabel}
                    className="inline-flex h-7 w-7 items-center justify-center text-fg-muted"
                  >
                    <Loader2 className="h-4 w-4" />
                  </span>
                </TooltipTrigger>
                <TooltipContent>{busyLabel}</TooltipContent>
              </Tooltip>
            )}

            {attentionItems.length > 0 && (
              <Popover>
                <PopoverTrigger asChild>
                  <Button
                    size="icon"
                    variant={hasDangerAttention ? "destructive" : "warn"}
                    aria-label={`${attentionItems.length} item${attentionItems.length === 1 ? "" : "s"} need attention`}
                    title="Needs attention"
                    className="relative"
                  >
                    {hasDangerAttention ? (
                      <WifiOff className="h-4 w-4" />
                    ) : (
                      <AlertTriangle className="h-4 w-4" />
                    )}
                    <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded bg-bg px-0.5 font-mono text-[10px] font-bold text-fg ring-1 ring-border-strong">
                      {attentionItems.length}
                    </span>
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80 space-y-2 p-3">
                  <div className="text-[13px] font-semibold text-fg">Needs Attention</div>
                  <div className="space-y-2.5">
                    {attentionItems.map((item) => (
                      <div key={item.id} className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div
                            className={cn(
                              "text-xs font-medium",
                              item.severity === "danger" ? "text-danger-fg" : "text-warn-fg",
                            )}
                          >
                            {item.title}
                          </div>
                          <div className="mt-0.5 text-xs text-fg-muted">{item.detail}</div>
                        </div>
                        {item.actionLabel && item.onAction && (
                          <Button size="xs" variant="secondary" onClick={item.onAction}>
                            {item.actionLabel}
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            )}

            {onOpenRules && (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="View or edit rules"
                    onClick={onOpenRules}
                  >
                    <ScrollText className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{activeSessionRoom ? "Room Rules" : "Run Rules"}</TooltipContent>
              </Tooltip>
            )}

            {activeRunning && session ? (
              <>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label="Tools menu"
                      title="Tools & Utilities"
                    >
                      <Wrench className="h-4 w-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-56">
                    {session.memoryProfile && (
                      <DropdownMenuGroup>
                        <DropdownMenuLabel>Utilities</DropdownMenuLabel>
                        <DropdownMenuItem
                          disabled={session.state !== "connected" || steadyRepelBusy}
                          onSelect={() => onToggleSteadyRepel()}
                        >
                          <Shield className="h-3.5 w-3.5 text-fg-muted" />
                          <span className="flex-1">
                            Steady Repel
                            {repel?.pending ? " (pending)" : manualRepelActive ? " (in-game)" : ""}
                          </span>
                          {repel?.enabled && <Check className="h-3.5 w-3.5 text-ok" />}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={session.state !== "connected"}
                          onSelect={() => onOpenBag()}
                        >
                          <Backpack className="h-3.5 w-3.5 text-fg-muted" />
                          <span>Bag &amp; Items</span>
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          disabled={session.state !== "connected"}
                          onSelect={() => onOpenSpawner()}
                        >
                          <Sparkles className="h-3.5 w-3.5 text-fg-muted" />
                          <span>Pokémon Spawner</span>
                        </DropdownMenuItem>
                      </DropdownMenuGroup>
                    )}

                    <DropdownMenuSeparator />
                    <DropdownMenuGroup>
                      <DropdownMenuLabel>Checkpoints &amp; Debug</DropdownMenuLabel>
                      <DropdownMenuItem
                        disabled={!canSaveCheckpoint}
                        onSelect={() => onSaveCheckpoint()}
                      >
                        <Save className="h-3.5 w-3.5 text-fg-muted" />
                        <span>Save Checkpoint</span>
                      </DropdownMenuItem>
                      {session.attemptId && (
                        <DropdownMenuItem
                          disabled={session.state !== "connected"}
                          onSelect={() => onOpenBackups()}
                        >
                          <Archive className="h-3.5 w-3.5 text-fg-muted" />
                          <span>Checkpoint Backups</span>
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem disabled={!hasTrace} onSelect={() => onExportTrace()}>
                        <Download className="h-3.5 w-3.5 text-fg-muted" />
                        <span>Export Debug Trace</span>
                      </DropdownMenuItem>
                    </DropdownMenuGroup>
                  </DropdownMenuContent>
                </DropdownMenu>

                <div className="ml-0.5 flex items-center gap-1 border-l border-border pl-2">
                  <Button
                    size="sm"
                    variant="ok"
                    disabled={!canSaveCheckpoint}
                    onClick={() => onCloseSession(true)}
                    title="Save checkpoint and close BizHawk"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Save &amp; Close</span>
                  </Button>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={busy}
                        aria-label="Close emulator without saving"
                        onClick={() => setConfirmDiscardOpen(true)}
                      >
                        <X className="h-4 w-4 text-fg-muted hover:text-danger" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Close without saving</TooltipContent>
                  </Tooltip>
                </div>
              </>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label="Settings and library"
                    onClick={() => onSelectWorkspace("setup")}
                  >
                    <Settings className="h-4 w-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Setup &amp; Library</TooltipContent>
              </Tooltip>
            )}
          </div>
        </div>

        {isLiveMode && (
          <div className="border-t border-border/80 bg-bg/65">
            <div className="mx-auto flex min-h-12 w-full max-w-6xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-1.5">
              <div className="flex min-w-0 items-center gap-3">
                {resolvedGameId && (
                  <div className="flex shrink-0 items-center gap-2.5">
                    <GameCover gameId={resolvedGameId} size="sm" />
                    <div className="flex flex-col leading-tight">
                      <span className="font-mono text-[13px] font-semibold text-fg tabular-nums">
                        {activeSessionRoom
                          ? `Run #${activeSessionRoom.activeRunNumber}`
                          : attemptNumber !== null
                            ? `Run #${attemptNumber}`
                            : "Live"}
                      </span>
                      {activeSessionRoom && (
                        <span className="text-[11px] text-fg-subtle">
                          {
                            activeSessionRoom.projected.members.filter((m) => m.leftAtMs === null)
                              .length
                          }
                          P Soul Link
                        </span>
                      )}
                    </div>
                  </div>
                )}

                <nav
                  aria-label="Live run sections"
                  className="flex items-center gap-0.5 border-l border-border pl-2.5"
                >
                  <button
                    type="button"
                    aria-pressed={liveTab === "live"}
                    onClick={() => onSelectLiveTab("live")}
                    className={cn(
                      "cursor-pointer rounded-md px-2.5 py-1 text-[13px] font-medium whitespace-nowrap transition-colors",
                      liveTab === "live"
                        ? "bg-surface-2 text-fg"
                        : "text-fg-muted hover:bg-surface-2/60 hover:text-fg",
                    )}
                  >
                    Live
                  </button>
                  {activeSessionRoom && (
                    <button
                      type="button"
                      aria-pressed={liveTab === "links"}
                      onClick={() => onSelectLiveTab("links")}
                      className={cn(
                        "cursor-pointer rounded-md px-2.5 py-1 text-[13px] font-medium whitespace-nowrap transition-colors",
                        liveTab === "links"
                          ? "bg-surface-2 text-fg"
                          : "text-fg-muted hover:bg-surface-2/60 hover:text-fg",
                      )}
                    >
                      Links{" "}
                      <span className="font-mono text-xs text-fg-subtle">
                        {activeSessionRoom.projected.groups.length}
                      </span>
                    </button>
                  )}
                  {hasActiveTracker && (
                    <button
                      type="button"
                      aria-pressed={liveTab === "tracker"}
                      onClick={() => onSelectLiveTab("tracker")}
                      className={cn(
                        "cursor-pointer rounded-md px-2.5 py-1 text-[13px] font-medium whitespace-nowrap transition-colors",
                        liveTab === "tracker"
                          ? "bg-surface-2 text-fg"
                          : "text-fg-muted hover:bg-surface-2/60 hover:text-fg",
                      )}
                    >
                      {activeSessionRoom ? "My Log" : "Routes & Roster"}
                      {unresolvedCount > 0 && (
                        <span className="ml-1 font-mono text-xs text-warn">
                          · {unresolvedCount}
                        </span>
                      )}
                    </button>
                  )}
                  {hasActiveTracker && (
                    <button
                      type="button"
                      aria-pressed={liveTab === "graveyard"}
                      onClick={() => onSelectLiveTab("graveyard")}
                      className={cn(
                        "cursor-pointer rounded-md px-2.5 py-1 text-[13px] font-medium whitespace-nowrap transition-colors",
                        liveTab === "graveyard"
                          ? "bg-surface-2 text-fg"
                          : "text-fg-muted hover:bg-surface-2/60 hover:text-fg",
                      )}
                    >
                      Graveyard{deadCount > 0 ? ` (${deadCount})` : ""}
                    </button>
                  )}
                </nav>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {showE4Counter && e4ItemCap !== null && (
                  <div
                    className={cn(
                      "flex items-center gap-1 rounded-md border border-border bg-surface px-2 py-0.5 font-mono text-xs tabular-nums",
                      e4ItemsUsed > e4ItemCap
                        ? "border-danger-border text-danger-fg"
                        : "text-fg-muted",
                    )}
                    title="Elite Four between-battle healing items used"
                  >
                    <span>
                      E4 {e4ItemsUsed}/{e4ItemCap}
                    </span>
                    {onSetE4ItemsUsed && (
                      <>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={busy || e4ItemsUsed <= 0}
                          onClick={() => void onSetE4ItemsUsed(Math.max(0, e4ItemsUsed - 1))}
                        >
                          <Minus className="h-3 w-3" />
                        </Button>
                        <Button
                          size="icon-xs"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void onSetE4ItemsUsed(e4ItemsUsed + 1)}
                        >
                          <Plus className="h-3 w-3" />
                        </Button>
                        {e4ItemsUsed > 0 && (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => void onSetE4ItemsUsed(0)}
                          >
                            <RotateCcw className="h-3 w-3" />
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                )}

                {liveState && badgeProgress && badgeProgress.badges.length > 0 && (
                  <div
                    aria-label={`Badges ${liveState.trainer?.badgeCount ?? 0} of ${badgeProgress.badges.length}`}
                    className="flex items-center gap-0.5"
                  >
                    {badgeProgress.badges.map((badge) => (
                      <Tooltip key={badge.badgeId}>
                        <TooltipTrigger asChild>
                          <span
                            className={cn(
                              "inline-flex h-7 w-7 items-center justify-center rounded-md",
                              badge.status === "next" && "next-badge-highlight",
                            )}
                          >
                            <BadgeSprite
                              badgeId={badge.badgeId}
                              badgeName={badge.badgeName}
                              size={20}
                              className={badge.status === "locked" ? "opacity-25 grayscale" : ""}
                            />
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>
                          <div className="font-medium text-fg">{badge.badgeName} Badge</div>
                          <div className="text-fg-muted">
                            {badge.leaderName} · Lv.{badge.aceLevel}
                            {badge.status === "earned"
                              ? " · Earned"
                              : badge.status === "next"
                                ? " · Next"
                                : ""}
                          </div>
                        </TooltipContent>
                      </Tooltip>
                    ))}
                  </div>
                )}

                {liveState && levelCap && levelCap.rule.kind !== "none" && (
                  <Popover
                    open={capOpen}
                    onOpenChange={(open) => {
                      setCapOpen(open);
                      if (open && levelCap.capLevel !== null) {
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
                            Level Cap
                            {levelCap.milestoneLabel ? ` · ${levelCap.milestoneLabel}` : ""}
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
                              <option value="__custom__">
                                Custom (Lv.{levelCap.override.capLevel})
                              </option>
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
                              <span className="truncate">
                                Skip to {nextSkippableMilestone.label}
                              </span>
                              <span className="shrink-0 font-mono text-[11px] text-fg-subtle">
                                Lv.{nextSkippableMilestone.aceLevel}
                              </span>
                            </Button>
                          )}
                        </div>
                      )}
                    </PopoverContent>
                  </Popover>
                )}
              </div>
            </div>
          </div>
        )}
      </header>

      <Dialog open={confirmDiscardOpen} onOpenChange={setConfirmDiscardOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[15px]">
              <Power className="h-4 w-4 text-danger" />
              Close BizHawk Without Saving?
            </DialogTitle>
            <DialogDescription className="text-[13px]">
              Any progress since your last in-game save or checkpoint will be lost. Use Save &amp;
              Close to keep your current state.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-end gap-2 p-4">
            <Button variant="ghost" onClick={() => setConfirmDiscardOpen(false)}>
              Cancel
            </Button>
            {canSaveCheckpoint && (
              <Button
                variant="ok"
                onClick={() => {
                  setConfirmDiscardOpen(false);
                  onCloseSession(true);
                }}
              >
                Save &amp; Close Instead
              </Button>
            )}
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                setConfirmDiscardOpen(false);
                onCloseSession(false);
              }}
            >
              Close Without Saving
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
