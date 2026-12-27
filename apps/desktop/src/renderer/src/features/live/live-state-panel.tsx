import {
  formatMemoryProfileList,
  type AttemptTrackerView,
  type GameId,
  type LevelCapOverride,
  type LiveGameState,
  type LiveSessionStatus,
  type SoulLinkRoomSnapshot,
  type SpriteStyle,
} from "@lockin/domain";
import { AlertTriangle, Box, Play, RotateCw, Skull, WifiOff } from "lucide-react";
import { memo, useMemo } from "react";
import { Progression } from "./progression.tsx";
import {
  projectBattle,
  areaSummary,
  partyMessage,
  projectPartyRows,
  partyJournalTab,
} from "../../lib/run-display.ts";
import { projectRegionMap } from "../../lib/maps/projector.ts";
import { RouteSummary } from "./route-summary.tsx";
import { PokemonSprite } from "../../components/pokemon-sprite.tsx";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { normalizeLocalActiveSlots } from "../../lib/battle-slots.ts";
import { projectLinkedParty } from "../../lib/linked-party.ts";
import { resolveLiveGameId } from "../../lib/live-state-view.ts";
import { getRegionMapSpec } from "../../lib/maps/registry.ts";
import { formatGameName, formatPokemonDisplayName } from "../../lib/pokemon-display.ts";
import { projectSoulLinkRunWipe, type SoulLinkRunMismatchView } from "../../lib/soul-link-wipe.ts";
import { BattleStrip } from "./battle-strip.tsx";
import { LinkedPartyGrid } from "./linked-party-grid.tsx";
import { RegionMapCard } from "./region-map-card.tsx";

export const LiveStatePanel = memo(function LiveStatePanel({
  session,
  onSetE4ItemsUsed,
  onSetLevelCapOverride,
  onOpenJournal,
  liveState,
  tracker,
  room,
  sessionRoom,
  roomRunMismatch,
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
  readonly session: LiveSessionStatus;
  readonly onSetE4ItemsUsed: (count: number) => Promise<void>;
  readonly onSetLevelCapOverride: (override: LevelCapOverride | null) => Promise<void>;
  readonly onOpenJournal: (tab: "roster" | "graveyard" | "areas") => void;
  readonly liveState: LiveGameState | null;
  readonly tracker: AttemptTrackerView | null;
  readonly room: SoulLinkRoomSnapshot | null;
  readonly sessionRoom?: SoulLinkRoomSnapshot | null | undefined;
  readonly roomRunMismatch?: SoulLinkRunMismatchView | null | undefined;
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
  const levelCap = tracker?.levelCap;
  const spec = getRegionMapSpec(resolvedGameId, liveState?.profile);
  const map = useMemo(
    () =>
      spec && liveState ? projectRegionMap({ spec, liveState, tracker, room, levelCap }) : null,
    [spec, liveState, tracker, room, levelCap],
  );
  const battle = useMemo(
    () =>
      liveState?.battle
        ? projectBattle(liveState.battle, tracker, room, hideUnseenTrainerPokemon)
        : null,
    [liveState?.battle, tracker, room, hideUnseenTrainerPokemon],
  );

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
  const isDisconnected = session.state === "disconnected";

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

  const rows = projectPartyRows(room, linkedSlots);
  const node = map?.nodes.find((n) => n.isPlayerHere);
  const rawLocation =
    liveState?.battle?.locationName || liveState?.location?.name || node?.displayName;
  const location = rawLocation ? formatGameName(rawLocation) : undefined;
  const hasSave = liveState && liveState.scene !== "title" && liveState.scene !== "booting";
  return (
    <div className="shell run-view">
      {roomBanners}
      {session.restoreFailed && (
        <p role="alert" className="text-danger-fg">
          Checkpoint restore failed. {session.errorMessage}
        </p>
      )}
      {isDisconnected && (
        <p role="alert" className="text-warn-fg">
          Emulator disconnected. Showing the last known state.
        </p>
      )}
      {statusRoom && statusRoom.connectionState !== "connected" && (
        <p role="status" className="text-warn-fg">
          Soul Link {statusRoom.connectionState}. Partner updates paused.
        </p>
      )}
      {liveState?.warning && (
        <p role="status" className="text-warn-fg">
          {liveState.warning}
        </p>
      )}
      {!session.memoryProfile ? (
        <p>
          Live tracking supports {formatMemoryProfileList()}. Session and checkpoint controls remain
          available.
        </p>
      ) : !liveState ? (
        <p>{session.state === "connected" ? "Waiting for game data…" : "Connecting to BizHawk…"}</p>
      ) : !hasSave ? (
        <p className="pt-8 text-fg-muted">
          {liveState.scene === "title"
            ? "Load your save in BizHawk to see your party."
            : "Starting game…"}
        </p>
      ) : (
        <div className={cn(isDisconnected && "opacity-60")}>
          <Progression
            onSetLevelCapOverride={onSetLevelCapOverride}
            trainer={liveState.trainer}
            tracker={tracker}
            gameId={resolvedGameId}
            busy={busy}
            onSetE4ItemsUsed={onSetE4ItemsUsed}
          />
          <div className={cn("run-scene", map && "mapped")}>
            <div className="flex min-w-0 flex-col">
              <div className="flex items-center justify-between gap-2">
                <h1 className="text-[clamp(24px,3.8cqw,38px)] leading-tight font-medium tracking-[-0.055em]">
                  {location || battle?.title || session.emulatorGameName}
                </h1>
                {battle && (
                  <div className="flex shrink-0 flex-col items-end gap-0.5">
                    {battle.allowance && (
                      <span
                        title={battle.allowance.title}
                        className={cn(
                          "text-sm font-semibold tabular-nums",
                          battle.allowance.tone === "danger"
                            ? "text-danger-fg"
                            : battle.allowance.tone === "positive"
                              ? "text-ok-fg"
                              : "text-fg-muted",
                        )}
                      >
                        {battle.allowance.label}
                      </span>
                    )}
                    {location && (
                      <span
                        className={cn(
                          "text-fg-muted",
                          battle.allowance ? "text-xs" : "text-[clamp(13px,1.7cqw,17px)]",
                        )}
                      >
                        {battle.title}
                      </span>
                    )}
                  </div>
                )}
              </div>
              {battle ? (
                <BattleStrip
                  key={`${liveState.epoch}:${liveState.battle?.dtoAddr}`}
                  catchOdds={
                    session.capabilities.catchOdds && session.state === "connected"
                      ? liveState.battle?.catchOdds
                      : undefined
                  }
                  battle={battle}
                  spriteStyle={spriteStyle}
                  gameId={resolvedGameId}
                />
              ) : (
                <RouteSummary
                  summary={areaSummary(liveState, tracker, node)}
                  node={liveState.location?.settled && tracker?.challengeStarted ? node : undefined}
                  gameId={resolvedGameId}
                  spriteStyle={spriteStyle}
                />
              )}
            </div>
            {map && (
              <RegionMapCard
                gameId={resolvedGameId}
                liveState={liveState}
                tracker={tracker}
                room={room}
                levelCap={levelCap}
                map={map}
              />
            )}
          </div>
          <section aria-label="Party">
            <div className="flex min-h-11 items-center gap-3">
              <h2 className="text-[clamp(22px,2.85cqw,28px)] font-semibold tracking-[-0.05em]">
                Party
              </h2>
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
                        const linkedLabel =
                          linkedDeadLabelsByInstance?.get(mon.instanceKey) ?? null;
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
                                {formatPokemonDisplayName(mon.displayName, mon.speciesName)}
                              </div>
                              <div className="truncate text-[11px] text-fg-subtle">
                                {mon.boxName}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </PopoverContent>
                </Popover>
              )}
            </div>
            {linkedSlots.map((slot) => {
              const message = partyMessage(slot);
              return (
                message && (
                  <button
                    type="button"
                    className="block cursor-pointer text-left text-sm whitespace-pre-line text-warn-fg hover:underline"
                    key={slot.mon.instanceKey}
                    disabled={!tracker}
                    onClick={() => onOpenJournal(partyJournalTab(slot))}
                  >
                    {message}
                  </button>
                )
              );
            })}
            {tracker?.warnings
              .filter(
                (w) =>
                  w.code !== "unclassified_pokemon" &&
                  w.code !== "dead_in_party" &&
                  (!wipeBanner || w.code !== "party_wipe"),
              )
              .map((w) => (
                <button
                  type="button"
                  key={w.code + (w.pokemonId ?? w.slotKey ?? w.message)}
                  onClick={() => onOpenJournal(w.pokemonId ? "roster" : "areas")}
                  className="block cursor-pointer text-sm text-warn-fg"
                >
                  {w.message}
                </button>
              ))}
            <LinkedPartyGrid
              slots={linkedSlots}
              rows={rows}
              gameId={resolvedGameId}
              spriteStyle={spriteStyle}
              onOpenJournal={tracker ? onOpenJournal : null}
            />
          </section>
        </div>
      )}
    </div>
  );
});
