import {
  formatFailedEncounterReason,
  type ImportedRnqsPreset,
  type RandomizerPresetRecord,
  type RomLibraryEntry,
  type RuleApplyMode,
  type RulePresetRecord,
  type RunRules,
  type SaveRandomizerPresetInput,
  type SaveRulePresetInput,
  type SoulLinkGroupView,
  type SoulLinkMemberProjection,
  type SoulLinkOverridePayload,
  type SoulLinkRoomSnapshot,
  type SoulLinkRoomStats,
  type UpdateRoomSetupInput,
} from "@lockin/domain";
import {
  AlertTriangle,
  BarChart3,
  Check,
  Copy,
  Link2Off,
  LogOut,
  ChevronDown,
  Play,
  Plus,
  RotateCw,
  ScrollText,
  Skull,
  SlidersHorizontal,
  Sparkles,
  UserX,
  WifiOff,
} from "lucide-react";
import { useState } from "react";
import { PokemonSprite } from "../../components/pokemon-sprite.tsx";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import { Input, Select } from "../../components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { formatGameName, formatPokemonDisplayName } from "../../lib/pokemon-display.ts";
import { projectSoulLinkNextRunVote } from "../../lib/soul-link-wipe.ts";
import { RulesModal } from "../challenges/rules-modal.tsx";
import { SoulLinkLobby } from "./soul-link-lobby.tsx";

type PairFilter = "linked" | "waiting" | "retired" | "all";

function createCustomGroupId(): string {
  return `custom:${crypto.randomUUID()}`;
}

function PairEditPopover({
  group,
  members,
  disabled,
  onOverride,
}: {
  readonly group: SoulLinkGroupView;
  readonly members: readonly SoulLinkMemberProjection[];
  readonly disabled: boolean;
  readonly onOverride: (override: SoulLinkOverridePayload) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [targetMemberId, setTargetMemberId] = useState<string>(() => members[0]?.memberId ?? "");
  const [selectedPokemonId, setSelectedPokemonId] = useState<string>("");

  const selectedMember = members.find((m) => m.memberId === targetMemberId) ?? members[0];
  const candidatePokemon =
    selectedMember?.tracker?.pokemon.filter((m) => m.status !== "ignored") ?? [];
  const effectivePokemonId = candidatePokemon.some((m) => m.pokemonId === selectedPokemonId)
    ? selectedPokemonId
    : "";

  const handleAssign = async () => {
    if (!selectedMember?.boundAttemptId || !effectivePokemonId) return;
    const ok = await onOverride({
      action: "assign_group_member",
      groupId: group.groupId,
      label: group.label,
      memberId: selectedMember.memberId,
      attemptId: selectedMember.boundAttemptId,
      pokemonId: effectivePokemonId,
    });
    if (ok) {
      setSelectedPokemonId("");
      setOpen(false);
    }
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          size="icon-xs"
          variant="ghost"
          disabled={disabled}
          aria-label={`Adjust ${group.label} link`}
          title="Adjust link"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[13px] font-semibold text-fg">{group.label}</span>
          {group.overridden && <span className="text-[11px] text-fg-subtle">Manually edited</span>}
        </div>

        <div className="space-y-1.5">
          <div className="text-xs text-fg-muted">Assign Pokémon to this link</div>
          <div className="flex items-center gap-1.5">
            <Select
              value={selectedMember?.memberId ?? ""}
              disabled={disabled}
              className="w-28"
              onChange={(e) => {
                setTargetMemberId(e.target.value);
                setSelectedPokemonId("");
              }}
            >
              {members.map((m) => (
                <option key={m.memberId} value={m.memberId}>
                  {m.displayName}
                </option>
              ))}
            </Select>
            <Select
              value={effectivePokemonId}
              disabled={disabled || candidatePokemon.length === 0}
              className="min-w-0 flex-1"
              onChange={(e) => setSelectedPokemonId(e.target.value)}
            >
              <option value="">Choose Pokémon…</option>
              {candidatePokemon.map((mon) => (
                <option key={mon.pokemonId} value={mon.pokemonId}>
                  {formatPokemonDisplayName(mon.displayName, mon.currentSpeciesName)}
                  {mon.isShiny ? " ★" : ""} ({formatGameName(mon.currentSpeciesName)})
                </option>
              ))}
            </Select>
          </div>
          <Button
            size="sm"
            variant="default"
            disabled={disabled || !effectivePokemonId}
            onClick={() => void handleAssign()}
            className="w-full"
          >
            Pair Here
          </Button>
        </div>

        {group.members.some((s) => s.pokemonId && s.attemptId) && (
          <div className="space-y-1.5 pt-2.5">
            <div className="text-xs text-fg-muted">Unlink member</div>
            <div className="flex flex-wrap gap-1.5">
              {group.members
                .filter((s) => s.pokemonId && s.attemptId)
                .map((slot) => (
                  <Button
                    key={slot.memberId}
                    size="xs"
                    variant="outline"
                    disabled={disabled}
                    onClick={() => {
                      void onOverride({
                        action: "unlink_pokemon",
                        memberId: slot.memberId,
                        attemptId: slot.attemptId ?? "",
                        pokemonId: slot.pokemonId ?? "",
                      });
                    }}
                  >
                    Unlink {slot.displayName}
                  </Button>
                ))}
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 pt-2.5">
          {group.statusOverride !== null && (
            <Button
              size="xs"
              variant="secondary"
              disabled={disabled}
              onClick={() => {
                void onOverride({
                  action: "override_group_status",
                  groupId: group.groupId,
                  status: null,
                  reason: null,
                });
                setOpen(false);
              }}
            >
              Reset Auto
            </Button>
          )}
          {group.status !== "linked" && (
            <Button
              size="xs"
              variant="ok"
              disabled={disabled}
              onClick={() => {
                void onOverride({
                  action: "override_group_status",
                  groupId: group.groupId,
                  status: "active",
                  reason: null,
                });
                setOpen(false);
              }}
            >
              Mark Active
            </Button>
          )}
          {group.status !== "ignored" && (
            <Button
              size="xs"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                void onOverride({
                  action: "override_group_status",
                  groupId: group.groupId,
                  status: "ignored",
                  reason: null,
                });
                setOpen(false);
              }}
            >
              Ignore Pair
            </Button>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function StatsPopover({ stats }: { readonly stats: SoulLinkRoomStats }) {
  const { currentRun, allRunsTotal, runs } = stats;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" title="Run stats & attribution">
          <BarChart3 className="h-3.5 w-3.5" />
          <span className="font-mono text-xs tabular-nums">{currentRun.totalKilledMons}</span>
          <span className="hidden text-fg-muted sm:inline">killed</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80 space-y-2.5 text-xs">
        <div className="flex items-center justify-between">
          <span className="font-semibold text-fg">Run #{currentRun.runNumber} Casualties</span>
          <span className="font-mono text-fg-muted tabular-nums">
            {currentRun.totalDirectDeaths} direct / {currentRun.totalLinkedLosses} linked
          </span>
        </div>

        <div className="space-y-1.5 py-2">
          {currentRun.memberAttribution.map((m) => (
            <div key={m.memberId} className="flex items-center justify-between">
              <span className="font-medium text-fg">{m.displayName}</span>
              <span className="font-mono text-xs text-fg-muted tabular-nums">
                {m.directDeaths} direct
                {m.partnerLossesCaused > 0 ? ` (+${m.partnerLossesCaused} partner)` : ""}
              </span>
            </div>
          ))}
        </div>

        {allRunsTotal.runCount > 1 && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-fg-muted">
              <span>All {allRunsTotal.runCount} runs</span>
              <span className="font-mono tabular-nums">
                {allRunsTotal.totalKilledMons} total
                {allRunsTotal.bestBadgesReached !== null
                  ? ` / Best ${allRunsTotal.bestBadgesReached}/8`
                  : ""}
              </span>
            </div>
            <div className="max-h-36 space-y-1 overflow-y-auto pt-0.5">
              {runs.map((r) => (
                <div
                  key={r.runNumber}
                  className="flex items-center justify-between rounded bg-surface-2 px-2.5 py-1 text-xs"
                >
                  <span className="font-mono text-fg">Run #{r.runNumber}</span>
                  <span className="text-fg-muted capitalize">{r.outcome}</span>
                  <span className="font-mono text-fg-muted tabular-nums">
                    {r.badgesReached !== null ? `${r.badgesReached}/8` : "-"} / {r.totalKilledMons}{" "}
                    dead
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function SoulLinkPanel({
  snapshot,
  romLibrary,
  rulePresets,
  randomizerPresets,
  busy,
  canLaunch,
  embeddedInLive = false,
  onSaveRulePreset,
  onDeleteRulePreset,
  onSaveRandomizerPreset,
  onDeleteRandomizerPreset,
  onImportRnqsPreset,
  onUpdateSetup,
  onAttachPreset,
  onPromoteRoom,
  onKickMember,
  onVoteNextRun,
  onRetryProvisioning,
  onLaunchAttempt,
  onUpdateRules,
  onApplyOverride,
  onLeaveRoom,
  onAddRomToLibrary,
  onOpenSetup,
  onClose,
}: {
  readonly snapshot: SoulLinkRoomSnapshot;
  readonly romLibrary: readonly RomLibraryEntry[];
  readonly rulePresets: readonly RulePresetRecord[];
  readonly randomizerPresets: readonly RandomizerPresetRecord[];
  readonly busy: boolean;
  readonly canLaunch: boolean;
  readonly embeddedInLive?: boolean;
  readonly onSaveRulePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord | null>;
  readonly onDeleteRulePreset: (id: string) => Promise<boolean>;
  readonly onSaveRandomizerPreset: (
    input: SaveRandomizerPresetInput,
  ) => Promise<RandomizerPresetRecord | null>;
  readonly onDeleteRandomizerPreset: (id: string) => Promise<boolean>;
  readonly onImportRnqsPreset: () => Promise<ImportedRnqsPreset | null>;
  readonly onUpdateSetup: (input: UpdateRoomSetupInput) => Promise<boolean>;
  readonly onAttachPreset: () => Promise<boolean>;
  readonly onPromoteRoom: (expectedSetupRevision: number) => Promise<boolean>;
  readonly onKickMember: (targetMemberId: string) => Promise<boolean>;
  readonly onVoteNextRun: (expectedActiveRunNumber: number, ready: boolean) => Promise<boolean>;
  readonly onRetryProvisioning: () => Promise<boolean>;
  readonly onLaunchAttempt: (attemptId: string) => Promise<boolean>;
  readonly onUpdateRules: (rules: RunRules, applyMode: RuleApplyMode) => Promise<boolean>;
  readonly onApplyOverride: (
    runNumber: number,
    override: SoulLinkOverridePayload,
  ) => Promise<boolean>;
  readonly onLeaveRoom: (forceLocal?: boolean) => Promise<boolean>;
  readonly onAddRomToLibrary: () => Promise<RomLibraryEntry | null>;
  readonly onOpenSetup: () => void;
  readonly onClose?: (() => void) | undefined;
}) {
  const [copied, setCopied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [pairFilter, setPairFilter] = useState<PairFilter | null>(null);
  const [customPopoverOpen, setCustomPopoverOpen] = useState(false);
  const [customLabel, setCustomLabel] = useState("");
  const [customMonId, setCustomMonId] = useState("");

  if (snapshot.phase !== "active") {
    return (
      <SoulLinkLobby
        snapshot={snapshot}
        romLibrary={romLibrary}
        rulePresets={rulePresets}
        randomizerPresets={randomizerPresets}
        busy={busy}
        onSaveRulePreset={onSaveRulePreset}
        onDeleteRulePreset={onDeleteRulePreset}
        onSaveRandomizerPreset={onSaveRandomizerPreset}
        onDeleteRandomizerPreset={onDeleteRandomizerPreset}
        onImportRnqsPreset={onImportRnqsPreset}
        onUpdateSetup={onUpdateSetup}
        onAttachPreset={onAttachPreset}
        onPromoteRoom={onPromoteRoom}
        onKickMember={onKickMember}
        onLeaveRoom={onLeaveRoom}
        onAddRomToLibrary={onAddRomToLibrary}
        onOpenSetup={onOpenSetup}
        onClose={onClose}
      />
    );
  }

  const isOffline = snapshot.connectionState !== "connected";
  const isHost = snapshot.localMemberId === snapshot.hostMemberId;
  const projected = snapshot.projected;
  const activeMembers = projected.members.filter((m) => m.leftAtMs === null);
  const localMember = projected.members.find((m) => m.isLocal);
  const localUnignoredMons =
    localMember?.tracker?.pokemon.filter((m) => m.status !== "ignored") ?? [];
  const nextRunVote = projectSoulLinkNextRunVote(snapshot);

  const linkedPairs = projected.groups.filter((g) => g.status === "linked");
  const waitingPairs = projected.groups.filter((g) => g.status === "waiting_partner");
  const retiredPairs = projected.groups.filter(
    (g) => g.status === "broken_failed" || g.status === "linked_dead",
  );
  const ignoredPairs = projected.groups.filter((g) => g.status === "ignored");
  const selectedFilter =
    pairFilter ?? (linkedPairs.length > 0 ? "linked" : waitingPairs.length > 0 ? "waiting" : "all");
  const visibleGroups =
    selectedFilter === "linked"
      ? linkedPairs
      : selectedFilter === "waiting"
        ? waitingPairs
        : selectedFilter === "retired"
          ? retiredPairs
          : [...linkedPairs, ...waitingPairs, ...retiredPairs, ...ignoredPairs];

  const canShowCustomLink = Boolean(localMember?.boundAttemptId && localUnignoredMons.length > 0);

  const handleCopyCode = () => {
    void navigator.clipboard.writeText(snapshot.roomCode).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const handleCreateCustomGroup = async () => {
    if (!localMember?.boundAttemptId || !customMonId) return;
    const label = customLabel.trim() || "Custom Link";
    const ok = await onApplyOverride(snapshot.activeRunNumber, {
      action: "assign_group_member",
      groupId: createCustomGroupId(),
      label,
      memberId: localMember.memberId,
      attemptId: localMember.boundAttemptId,
      pokemonId: customMonId,
    });
    if (ok) {
      setCustomLabel("");
      setCustomMonId("");
      setCustomPopoverOpen(false);
    }
  };

  return (
    <section className={cn("workspace-page flex flex-col gap-6", !embeddedInLive && "bg-bg")}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <h1 className="truncate text-2xl font-semibold tracking-tight text-fg">
            {snapshot.roomName}
          </h1>
          <button
            type="button"
            onClick={handleCopyCode}
            title="Copy room invite code"
            className="inline-flex cursor-pointer items-center gap-1 rounded bg-surface-2 px-2 py-0.5 font-mono text-xs text-fg-muted hover:bg-surface-3 hover:text-fg"
          >
            <span>{snapshot.roomCode}</span>
            {copied ? <Check className="h-3 w-3 text-ok" /> : <Copy className="h-3 w-3" />}
          </button>
          <span className="font-mono text-xs text-fg-subtle">Run #{snapshot.activeRunNumber}</span>
          {isOffline && (
            <span className="inline-flex items-center gap-1 text-xs text-warn-fg">
              <WifiOff className="h-3.5 w-3.5" />
              {snapshot.connectionState === "error" ? "Sync Error" : "Offline"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {canLaunch && localMember?.boundAttemptId && (
            <Button
              size="sm"
              variant="default"
              disabled={busy}
              onClick={() => {
                if (localMember.boundAttemptId) {
                  void onLaunchAttempt(localMember.boundAttemptId);
                }
              }}
            >
              <Play className="h-3.5 w-3.5" />
              Play Run #{snapshot.activeRunNumber}
            </Button>
          )}

          {snapshot.stats && <StatsPopover stats={snapshot.stats} />}

          <Button
            size="sm"
            variant={nextRunVote.localVoted ? "warn" : "ghost"}
            aria-pressed={nextRunVote.localVoted}
            disabled={busy || nextRunVote.isOffline || nextRunVote.localProvisioning}
            onClick={() => void onVoteNextRun(nextRunVote.runNumber, !nextRunVote.localVoted)}
          >
            <RotateCw className="h-3.5 w-3.5" />
            <span>
              Next Run ({nextRunVote.votedCount}/{nextRunVote.activeMemberCount})
            </span>
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost" aria-label="Room actions">
                Manage <ChevronDown className="size-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                disabled={busy || isOffline}
                onSelect={() => setRulesModalOpen(true)}
              >
                <ScrollText className="h-3.5 w-3.5 text-fg-muted" />
                <span>Room Rules</span>
              </DropdownMenuItem>
              {isHost &&
                activeMembers
                  .filter((m) => !m.isLocal)
                  .map((m) => (
                    <DropdownMenuItem
                      key={m.memberId}
                      disabled={busy || isOffline}
                      onSelect={() => void onKickMember(m.memberId)}
                    >
                      <UserX className="h-3.5 w-3.5 text-danger" />
                      <span>Remove {m.displayName}</span>
                    </DropdownMenuItem>
                  ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                disabled={busy}
                onSelect={() => setConfirmLeave(true)}
                className="text-danger-fg"
              >
                <LogOut className="h-3.5 w-3.5 text-danger" />
                <span>{isOffline ? "Remove Locally" : "Leave Room"}</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          {onClose && (
            <Button size="sm" variant="ghost" onClick={onClose}>
              Close
            </Button>
          )}
        </div>
      </div>

      {confirmLeave && (
        <div className="flex items-center justify-between gap-2 rounded-md border border-danger-border bg-danger-surface px-3.5 py-2 text-xs text-danger-fg">
          <span>
            {isOffline
              ? "Remove this Soul Link room locally?"
              : `Leave ${snapshot.roomName}? Local attempt files stay intact.`}
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                setConfirmLeave(false);
                void onLeaveRoom(isOffline);
              }}
            >
              Confirm
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setConfirmLeave(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {snapshot.localProvisioning && (
        <div className="rounded-md border border-info-border bg-info-surface px-3.5 py-2 text-xs text-info-fg">
          Provisioning Run #{snapshot.activeRunNumber} locally
          {snapshot.setup.preset ? " (generating fresh randomized seed)" : ""}…
        </div>
      )}

      {snapshot.localProvisioningError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-danger-border bg-danger-surface px-3.5 py-2 text-xs text-danger-fg">
          <span>Provisioning failed: {snapshot.localProvisioningError}</span>
          <div className="flex items-center gap-1.5">
            <Button
              size="xs"
              variant="secondary"
              disabled={busy}
              onClick={() => void onAddRomToLibrary()}
            >
              Add ROM
            </Button>
            <Button
              size="xs"
              variant="destructive"
              disabled={busy}
              onClick={() => void onRetryProvisioning()}
            >
              Retry
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Filter linked pairs"
          className="flex flex-wrap items-center gap-1"
        >
          {(
            [
              { id: "linked", label: "Linked", count: linkedPairs.length },
              { id: "waiting", label: "Waiting", count: waitingPairs.length },
              { id: "retired", label: "Dead & Broken", count: retiredPairs.length },
              { id: "all", label: "All", count: projected.groups.length },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              aria-pressed={selectedFilter === f.id}
              onClick={() => setPairFilter(f.id)}
              className={cn(
                "cursor-pointer rounded-md px-3 py-2 text-[13px] font-medium transition-colors",
                selectedFilter === f.id
                  ? "bg-primary/10 text-primary"
                  : "text-fg-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              {f.label} <span className="font-mono text-[11px] text-fg-subtle">{f.count}</span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2.5 text-xs text-fg-subtle">
          <span className="font-mono tabular-nums">
            {projected.sharedExcludedFamilyRootIds.length} dupes
          </span>
          {canShowCustomLink && (
            <Popover open={customPopoverOpen} onOpenChange={setCustomPopoverOpen}>
              <PopoverTrigger asChild>
                <Button size="sm" variant="outline" disabled={busy || isOffline}>
                  <Plus className="h-3.5 w-3.5" />
                  Custom Link
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 space-y-2.5">
                <div className="text-[13px] font-semibold text-fg">Create Custom Link</div>
                <Input
                  value={customLabel}
                  disabled={busy || isOffline}
                  onChange={(e) => setCustomLabel(e.target.value)}
                  placeholder="Label (e.g. Gift Egg)"
                />
                <Select
                  value={customMonId}
                  disabled={busy || isOffline}
                  className="w-full"
                  onChange={(e) => setCustomMonId(e.target.value)}
                >
                  <option value="">Choose your Pokémon…</option>
                  {localUnignoredMons.map((m) => (
                    <option key={m.pokemonId} value={m.pokemonId}>
                      {formatPokemonDisplayName(m.displayName, m.currentSpeciesName)} (
                      {formatGameName(m.currentSpeciesName)})
                    </option>
                  ))}
                </Select>
                <Button
                  size="sm"
                  variant="default"
                  disabled={busy || isOffline || !customMonId}
                  onClick={() => void handleCreateCustomGroup()}
                  className="w-full"
                >
                  Add Link Group
                </Button>
              </PopoverContent>
            </Popover>
          )}
        </div>
      </div>

      {visibleGroups.length === 0 ? (
        <div className="rounded-lg border border-border bg-surface/50 px-4 py-8 text-center text-[13px] text-fg-subtle">
          {projected.groups.length === 0
            ? `No linked encounters recorded in Run #${snapshot.activeRunNumber} yet.`
            : "No pairs match this filter."}
        </div>
      ) : (
        <div className="space-y-1.5">
          {visibleGroups.map((group) => {
            const isDead = group.status === "linked_dead" || group.status === "broken_failed";
            const isMismatch = group.partyStatus === "mismatch";
            const isInParty = group.partyStatus === "matched" || group.partyStatus === "in_party";

            return (
              <div
                key={group.groupId}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3.5 py-2",
                  isDead
                    ? "border-danger-border/70 bg-danger-surface/25"
                    : isMismatch
                      ? "border-warn-border/70 bg-warn-surface/25"
                      : isInParty
                        ? "border-ok-border/60 bg-surface"
                        : group.status === "ignored"
                          ? "border-border/60 bg-surface/40 opacity-55"
                          : "border-border bg-surface/80",
                )}
              >
                <div className="w-36 shrink-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-semibold text-fg">{group.label}</span>
                    {isDead && <Skull className="h-3.5 w-3.5 shrink-0 text-danger" />}
                    {!isDead && isMismatch && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Link2Off className="h-3.5 w-3.5 shrink-0 text-warn" />
                        </TooltipTrigger>
                        <TooltipContent>
                          Party mismatch: not all linked mons are in party
                        </TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                  {group.brokenReason ? (
                    <div className="truncate text-[11px] text-danger-fg/90">
                      {group.brokenReason}
                    </div>
                  ) : isInParty ? (
                    <div className="text-[11px] text-ok-fg/80">In party</div>
                  ) : group.status === "waiting_partner" ? (
                    <div className="text-[11px] text-fg-subtle">Waiting on partner</div>
                  ) : null}
                </div>

                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-5 gap-y-1.5">
                  {activeMembers.map((member) => {
                    const slot = group.members.find((s) => s.memberId === member.memberId);
                    if (!slot || (!slot.pokemonId && slot.status !== "failed")) {
                      return (
                        <div
                          key={member.memberId}
                          className="flex min-w-36 items-center gap-2 text-xs text-fg-subtle"
                        >
                          <span className="font-medium text-fg-muted">{member.displayName}</span>
                          <span>Open</span>
                        </div>
                      );
                    }

                    if (slot.status === "failed") {
                      return (
                        <div
                          key={member.memberId}
                          className="flex min-w-36 items-center gap-1.5 text-xs"
                          title={
                            slot.failedSpeciesName
                              ? formatFailedEncounterReason(
                                  slot.failedOutcome,
                                  formatGameName(slot.failedSpeciesName),
                                )
                              : "Failed encounter"
                          }
                        >
                          <span className="font-medium text-fg-muted">{member.displayName}:</span>
                          <span className="truncate text-danger-fg/90">
                            {slot.failedSpeciesName
                              ? formatFailedEncounterReason(
                                  slot.failedOutcome,
                                  formatGameName(slot.failedSpeciesName),
                                )
                              : "Failed"}
                          </span>
                        </div>
                      );
                    }

                    const slotDead =
                      slot.status === "dead" ||
                      slot.status === "linked_dead" ||
                      slot.status === "link_broken";
                    const slotGrace = slot.status === "linked_dead_grace";

                    return (
                      <div key={member.memberId} className="flex min-w-36 items-center gap-2">
                        {slot.speciesId !== null && (
                          <PokemonSprite
                            speciesId={slot.speciesId}
                            speciesName={slot.speciesName ?? undefined}
                            isShiny={slot.isShiny}
                            mode="icon"
                            size={30}
                            className={slotDead ? "opacity-45 grayscale" : ""}
                          />
                        )}
                        <div className="min-w-0 leading-tight">
                          <div className="flex items-center gap-1">
                            <span
                              className={cn(
                                "truncate font-medium",
                                slotDead
                                  ? "text-danger-fg line-through"
                                  : slotGrace
                                    ? "text-warn-fg"
                                    : "text-fg",
                              )}
                            >
                              {slot.displayNameMon
                                ? formatPokemonDisplayName(slot.displayNameMon, slot.speciesName)
                                : slot.speciesName
                                  ? formatGameName(slot.speciesName)
                                  : null}
                            </span>
                            {slot.isShiny && <Sparkles className="h-3 w-3 shrink-0 text-shiny" />}
                            {isMismatch && slot.inParty === false && (
                              <AlertTriangle className="h-3 w-3 shrink-0 text-warn" />
                            )}
                          </div>
                          <div className="truncate text-[11px] text-fg-subtle">
                            {member.displayName}
                            {slot.speciesName &&
                            slot.displayNameMon &&
                            slot.speciesName.toLowerCase() !== slot.displayNameMon.toLowerCase()
                              ? ` / ${formatGameName(slot.speciesName)}`
                              : ""}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="shrink-0">
                  <PairEditPopover
                    group={group}
                    members={activeMembers}
                    disabled={busy || isOffline}
                    onOverride={(ov) => onApplyOverride(snapshot.activeRunNumber, ov)}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {rulesModalOpen && (
        <RulesModal
          title={`Room Rules (${snapshot.roomName})`}
          mode="soul_link"
          initialRules={projected.rules}
          presets={rulePresets}
          showApplyMode={true}
          busy={busy || isOffline}
          onSavePreset={onSaveRulePreset}
          onDeletePreset={onDeleteRulePreset}
          onApply={async (nextRules, applyMode) => {
            const ok = await onUpdateRules(nextRules, applyMode);
            if (ok) {
              setRulesModalOpen(false);
            }
          }}
          onClose={() => setRulesModalOpen(false)}
        />
      )}
    </section>
  );
}
