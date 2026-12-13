import {
  formatMemoryProfileList,
  type AttemptTrackerView,
  type GameId,
  type LiveEncounterHint,
  type LiveGameState,
  type LiveLevelCapView,
  type LiveSessionStatus,
  type RunRules,
  type SoulLinkRoomSnapshot,
  type SpriteStyle,
} from "@lockin/domain";
import { AlertTriangle, Award, Box, Play, RotateCw, Skull, Swords, WifiOff } from "lucide-react";
import { memo, useMemo, useState } from "react";
import { PokeBallGlyph } from "../../components/pokeball-glyph.tsx";
import { PokemonSprite } from "../../components/pokemon-sprite.tsx";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { normalizeLocalActiveSlots } from "../../lib/battle-slots.ts";
import { projectLinkedParty } from "../../lib/linked-party.ts";
import { resolveLiveGameId } from "../../lib/live-state-view.ts";
import { getRegionMapSpec } from "../../lib/maps/registry.ts";
import { projectSoulLinkRunWipe, type SoulLinkRunMismatchView } from "../../lib/soul-link-wipe.ts";
import { BattleStrip } from "./battle-strip.tsx";
import { LinkedPartyGrid } from "./linked-party-grid.tsx";
import { RegionMapCard } from "./region-map-card.tsx";

export const LiveStatePanel = memo(function LiveStatePanel({
  sessionState,
  hasMemoryProfile,
  liveState,
  tracker,
  room,
  sessionRoom,
  roomRunMismatch,
  activeRules,
  encounterHint,
  levelCap,
  deadInstanceKeys,
  linkedDeadLabelsByInstance,
  partyMismatchesByInstance,
  hideUnseenTrainerPokemon = true,
  spriteStyle = "gen5-animated",
  gameId = null,
  busy = false,
  canSwitchRun = true,
  onVoteNextRun,
  onRetryProvisioning,
  onSwitchToActiveRoomRun,
}: {
  readonly sessionState: LiveSessionStatus["state"];
  readonly hasMemoryProfile: boolean;
  readonly liveState: LiveGameState | null;
  readonly tracker?: AttemptTrackerView | null | undefined;
  readonly room?: SoulLinkRoomSnapshot | null | undefined;
  readonly sessionRoom?: SoulLinkRoomSnapshot | null | undefined;
  readonly roomRunMismatch?: SoulLinkRunMismatchView | null | undefined;
  readonly activeRules?: RunRules | null | undefined;
  readonly encounterHint?: LiveEncounterHint | null | undefined;
  readonly levelCap?: LiveLevelCapView | null | undefined;
  readonly deadInstanceKeys?: ReadonlySet<string> | undefined;
  readonly linkedDeadLabelsByInstance?:
    | ReadonlyMap<string, "LINKED DEAD" | "RETIRE AFTER BATTLE" | "LINK BROKEN">
    | undefined;
  readonly partyMismatchesByInstance?: ReadonlyMap<string, string> | undefined;
  readonly hideUnseenTrainerPokemon?: boolean | undefined;
  readonly spriteStyle?: SpriteStyle | undefined;
  readonly gameId?: GameId | null | undefined;
  readonly busy?: boolean | undefined;
  readonly canSwitchRun?: boolean | undefined;
  readonly onVoteNextRun?:
    | ((expectedActiveRunNumber: number, ready: boolean) => Promise<boolean>)
    | undefined;
  readonly onRetryProvisioning?: (() => Promise<boolean>) | undefined;
  readonly onSwitchToActiveRoomRun?: (() => Promise<boolean>) | undefined;
}) {
  const resolvedGameId = resolveLiveGameId(gameId, liveState?.profile ?? null);
  const [showMapContext, setShowMapContext] = useState(false);

  const activePartySlots = useMemo(
    () =>
      new Set(normalizeLocalActiveSlots(liveState?.battle ?? null, liveState?.party.length ?? 0)),
    [liveState?.battle, liveState?.party.length],
  );

  const linkedSlots = useMemo(
    () =>
      projectLinkedParty({
        party: liveState?.party ?? [],
        tracker,
        room,
        activePartySlots,
        levelCap,
        deadInstanceKeys,
        linkedDeadLabelsByInstance,
        partyMismatchesByInstance,
      }),
    [
      liveState?.party,
      tracker,
      room,
      activePartySlots,
      levelCap,
      deadInstanceKeys,
      linkedDeadLabelsByInstance,
      partyMismatchesByInstance,
    ],
  );

  const wipeBanner = useMemo(() => projectSoulLinkRunWipe(room, tracker), [room, tracker]);
  const statusRoom = sessionRoom ?? room;
  const isDisconnected = sessionState === "disconnected";

  const roomBanners = (
    <>
      {statusRoom?.phase === "active" && statusRoom.localProvisioning && (
        <div
          role="status"
          className="rounded-lg border border-info-border bg-info-surface px-3.5 py-2 text-xs text-info-fg"
        >
          Provisioning Run #{statusRoom.activeRunNumber}
          {statusRoom.setup.preset ? " (generating fresh randomized seed)" : ""}. Switching emulator
          once ready…
        </div>
      )}

      {statusRoom?.phase === "active" && statusRoom.localProvisioningError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-border bg-danger-surface py-1.5 pr-1.5 pl-3.5 text-xs text-danger-fg">
          <span className="min-w-0 break-words">
            Provisioning Run #{statusRoom.activeRunNumber} failed:{" "}
            {statusRoom.localProvisioningError}
          </span>
          {onRetryProvisioning && (
            <Button
              size="sm"
              variant="destructive"
              className="ml-auto"
              disabled={busy}
              onClick={() => void onRetryProvisioning()}
            >
              Retry
            </Button>
          )}
        </div>
      )}

      {roomRunMismatch && !roomRunMismatch.isProvisioning && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warn-border bg-warn-surface py-1.5 pr-1.5 pl-3.5 text-[13px]"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <AlertTriangle className="h-4 w-4 shrink-0 text-warn" />
            <span className="font-semibold text-warn-fg">Not synced with Soul Link</span>
            <span className="inline-flex min-w-0 items-center gap-2 text-xs text-fg-muted">
              <span className="text-warn-fg/40" aria-hidden="true">
                ·
              </span>
              <span className="break-words">
                {roomRunMismatch.playingRunNumber !== null
                  ? `Playing Run #${roomRunMismatch.playingRunNumber}. Live sync is only active on Run #${roomRunMismatch.roomRunNumber}.`
                  : `This attempt is not bound to the room's active Run #${roomRunMismatch.roomRunNumber}.`}
              </span>
            </span>
          </div>

          {roomRunMismatch.targetAttemptId && onSwitchToActiveRoomRun && (
            <Button
              size="sm"
              variant="warn"
              className="ml-auto"
              disabled={busy || !canSwitchRun}
              title={
                canSwitchRun
                  ? `Save this run and launch Run #${roomRunMismatch.roomRunNumber}`
                  : "Reconnect BizHawk or resolve checkpoint restore before saving and switching."
              }
              onClick={() => void onSwitchToActiveRoomRun()}
            >
              <Play className="h-3.5 w-3.5" />
              <span>Switch to Run #{roomRunMismatch.roomRunNumber}</span>
            </Button>
          )}
        </div>
      )}

      {wipeBanner && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-danger-border bg-danger-surface py-1.5 pr-1.5 pl-3.5 text-[13px]"
        >
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <Skull className="h-4 w-4 shrink-0 text-danger" />
            <span className="min-w-0 break-words font-semibold text-danger-fg">
              {wipeBanner.headline}
            </span>
            {wipeBanner.detail && (
              <span className="inline-flex min-w-0 items-center gap-2 text-xs text-fg-muted">
                <span className="text-danger-fg/40" aria-hidden="true">
                  ·
                </span>
                <span className="break-words">{wipeBanner.detail}</span>
              </span>
            )}
          </div>

          {onVoteNextRun && (
            <div className="ml-auto flex shrink-0 items-center gap-2">
              {wipeBanner.vote.isOffline && (
                <span className="inline-flex items-center gap-1 text-xs text-warn-fg">
                  <WifiOff className="h-3.5 w-3.5" />
                  Offline
                </span>
              )}
              <Button
                size="sm"
                variant={wipeBanner.vote.localVoted ? "warn" : "default"}
                aria-pressed={wipeBanner.vote.localVoted}
                disabled={busy || wipeBanner.vote.isOffline || wipeBanner.vote.localProvisioning}
                title={
                  wipeBanner.vote.localVoted
                    ? "Click to cancel your Next Run vote"
                    : `Vote to advance to Run #${wipeBanner.vote.runNumber + 1}`
                }
                onClick={() =>
                  void onVoteNextRun(wipeBanner.vote.runNumber, !wipeBanner.vote.localVoted)
                }
              >
                <RotateCw className="h-3.5 w-3.5" />
                <span>
                  Next Run ({wipeBanner.vote.votedCount}/{wipeBanner.vote.activeMemberCount})
                </span>
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );

  if (!hasMemoryProfile) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-3.5">
        {roomBanners}
        <div className="px-1.5 py-2 text-[13px] text-fg-muted">
          Live RAM decoding supports {formatMemoryProfileList()}. Session heartbeat and checkpoints
          remain active for this ROM.
        </div>
      </div>
    );
  }

  if (!liveState) {
    return (
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-3.5">
        {roomBanners}
        <div className="px-1.5 py-2 text-[13px] text-fg-muted">
          {sessionState === "connected"
            ? "Waiting for live game telemetry from BizHawk…"
            : "Connecting to BizHawk memory bridge…"}
        </div>
      </div>
    );
  }

  const hasRegionMap = getRegionMapSpec(resolvedGameId) !== null;
  const partnerMembers =
    room?.projected.members.filter((m) => !m.isLocal && m.leftAtMs === null) ?? [];
  const partnerSlotsCount = Math.min(2, partnerMembers.length);

  const currentAreaSlot =
    tracker && tracker.currentAreaKey
      ? (tracker.areaSlots.find(
          (s) => s.areaKey === tracker.currentAreaKey && s.encounterKind === "wild",
        ) ?? null)
      : null;

  return (
    <div
      className={cn(
        "mx-auto flex w-full max-w-6xl flex-col gap-3 p-3.5",
        isDisconnected && "opacity-75",
      )}
    >
      {roomBanners}

      {liveState.battle ? (
        <BattleStrip
          battle={liveState.battle}
          encounterHint={encounterHint}
          activeRules={activeRules}
          tracker={tracker}
          room={room}
          hideUnseenTrainerPokemon={hideUnseenTrainerPokemon}
          spriteStyle={spriteStyle}
          gameId={resolvedGameId}
        />
      ) : (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface/70 px-3.5 py-2 text-[13px]">
          <div className="flex min-w-0 items-center gap-2.5">
            {currentAreaSlot && (
              <PokeBallGlyph
                variant={
                  currentAreaSlot.status === "open"
                    ? "open"
                    : currentAreaSlot.status === "caught"
                      ? "caught"
                      : "blocked"
                }
                size={16}
                title={`Route encounter: ${currentAreaSlot.status}`}
              />
            )}
            <span className="truncate font-medium text-fg">
              {liveState.location?.name ??
                (liveState.scene === "title"
                  ? "Title Screen"
                  : liveState.scene === "booting"
                    ? "Booting…"
                    : "Overworld")}
            </span>
            {currentAreaSlot && (
              <span
                className={cn(
                  "text-xs",
                  currentAreaSlot.status === "failed"
                    ? "text-danger-fg"
                    : currentAreaSlot.status === "open"
                      ? "text-ok-fg"
                      : "text-fg-subtle",
                )}
              >
                {currentAreaSlot.status === "open"
                  ? "Area open"
                  : currentAreaSlot.status === "caught"
                    ? "Caught"
                    : currentAreaSlot.status === "failed"
                      ? "Area failed"
                      : "Ignored"}
              </span>
            )}
          </div>

          {liveState.warning && (
            <span className="max-w-64 truncate text-xs text-warn-fg" title={liveState.warning}>
              {liveState.warning}
            </span>
          )}
        </div>
      )}

      <section aria-label="Party" className="space-y-2">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <div className="flex items-baseline gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">Party</h2>
            <span className="font-mono text-xs text-fg-muted tabular-nums">
              {liveState.party.length}/6
            </span>
          </div>

          {liveState.boxedPokemon.length > 0 && (
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded px-2 py-0.5 text-xs text-fg-muted hover:bg-surface-2 hover:text-fg"
                >
                  <Box className="h-3.5 w-3.5" />
                  <span>Box</span>
                  <span className="font-mono tabular-nums">{liveState.boxedCount}</span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="max-h-72 w-80 overflow-y-auto p-3">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-fg">
                    PC Box ({liveState.boxedPokemon.length})
                  </span>
                  {liveState.currentBox !== null && (
                    <span className="text-fg-subtle">Box #{liveState.currentBox + 1}</span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  {liveState.boxedPokemon.map((mon) => {
                    const isDead = deadInstanceKeys?.has(mon.instanceKey) ?? false;
                    const linkedLabel = linkedDeadLabelsByInstance?.get(mon.instanceKey) ?? null;
                    const retired =
                      isDead || linkedLabel === "LINKED DEAD" || linkedLabel === "LINK BROKEN";
                    return (
                      <div
                        key={`${mon.instanceKey}-${mon.box}-${mon.slot}`}
                        className={cn(
                          "flex items-center gap-1.5 rounded bg-surface-2 px-2 py-1 text-xs",
                          retired && "opacity-55",
                        )}
                      >
                        <PokemonSprite
                          speciesId={mon.speciesId}
                          speciesName={mon.speciesName}
                          isShiny={mon.isShiny}
                          isEgg={mon.isEgg}
                          mode="icon"
                          size={26}
                          className={retired ? "grayscale" : ""}
                        />
                        <div className="min-w-0">
                          <div
                            className={cn(
                              "truncate font-medium",
                              retired ? "text-danger-fg line-through" : "text-fg",
                            )}
                          >
                            {mon.displayName}
                          </div>
                          <div className="truncate text-[11px] text-fg-subtle">{mon.boxName}</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </PopoverContent>
            </Popover>
          )}
        </div>

        <LinkedPartyGrid
          slots={linkedSlots}
          partnerSlotsCount={partnerSlotsCount}
          spriteStyle={spriteStyle}
          gameId={resolvedGameId}
          emptyMessage={
            liveState.scene === "title" || liveState.scene === "booting"
              ? "Load your save in BizHawk to display live team data."
              : "No Pokémon in party yet."
          }
        />
      </section>

      {(!hasRegionMap || !showMapContext) && partnerMembers.length > 0 && (
        <section aria-label="Partner progress" className="space-y-1.5">
          <div className="px-0.5 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
            {partnerMembers.length === 1 ? "Partner" : `Partners (${partnerMembers.length})`}
          </div>
          <div className="overflow-hidden rounded-lg border border-border bg-surface/75">
            <div className="flex flex-col divide-y divide-border/70 sm:flex-row sm:flex-wrap sm:divide-x sm:divide-y-0">
              {partnerMembers.map((member) => {
                const rawTel = member.telemetry;
                const telMatchesRun =
                  rawTel !== null &&
                  (room?.projected.runNumber === undefined ||
                    rawTel.runNumber === room.projected.runNumber) &&
                  (member.boundAttemptId === null || rawTel.attemptId === member.boundAttemptId);
                const tel = telMatchesRun ? rawTel : null;
                const enemySummary =
                  tel?.battle && tel.battle.enemies.length > 0
                    ? tel.battle.enemies.map((e) => `${e.speciesName} Lv.${e.level}`).join(", ")
                    : null;
                return (
                  <div
                    key={member.memberId}
                    className="flex min-w-[220px] flex-1 items-center justify-between gap-3 px-3.5 py-2 text-[13px]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {!member.connected && (
                        <WifiOff className="h-3.5 w-3.5 shrink-0 text-fg-subtle" />
                      )}
                      <span
                        className={cn(
                          "shrink-0 font-semibold",
                          member.connected ? "text-fg" : "text-fg-subtle",
                        )}
                      >
                        {member.displayName}
                      </span>
                      <span className="truncate text-xs text-fg-muted">
                        {tel?.areaName ?? (member.connected ? "Idle" : "Offline")}
                      </span>
                      {enemySummary && (
                        <span className="inline-flex min-w-0 items-center gap-1 text-xs text-info-fg">
                          <Swords className="h-3 w-3 shrink-0" />
                          <span className="truncate">{enemySummary}</span>
                        </span>
                      )}
                    </div>

                    {tel?.badgeCount !== null && tel?.badgeCount !== undefined && (
                      <span
                        title={`${tel.badgeCount} of 8 gym badges`}
                        className="inline-flex shrink-0 items-center gap-1 font-mono text-xs text-fg-muted tabular-nums"
                      >
                        <Award className="h-3.5 w-3.5 text-fg-subtle" />
                        {tel.badgeCount}/8
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      )}

      <RegionMapCard
        gameId={resolvedGameId}
        liveState={liveState}
        tracker={tracker}
        room={room}
        levelCap={levelCap}
        showContext={showMapContext}
        onToggleContext={() => setShowMapContext((prev) => !prev)}
      />
    </div>
  );
});
