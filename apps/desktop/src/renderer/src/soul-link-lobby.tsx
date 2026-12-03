import type {
  RomLibraryEntry,
  RulePresetRecord,
  SaveRulePresetInput,
  SoulLinkMemberProjection,
  SoulLinkRoomSnapshot,
  SoulLinkRules,
  SyncConnectionState,
  UpdateRoomSetupInput,
} from "@lockin/domain";
import { useMemo, useState } from "react";
import { RulesModal, RulesSummaryBar } from "./rules-modal.tsx";

const CONNECTION_STYLES: Readonly<Record<SyncConnectionState, { label: string; dot: string }>> = {
  connected: { label: "Connected", dot: "bg-emerald-400" },
  connecting: { label: "Connecting…", dot: "bg-sky-400" },
  authenticating: { label: "Authenticating…", dot: "bg-sky-400" },
  disconnected: { label: "Offline", dot: "bg-amber-400" },
  error: { label: "Disconnected", dot: "bg-rose-400" },
};

interface LobbyGameOption {
  readonly gameId: string;
  readonly gameLabel: string;
  readonly preferredRomSha256: string;
  readonly ownerNames: readonly string[];
  readonly missingNames: readonly string[];
  readonly sharedByAll: boolean;
}

function buildLobbyGameOptions(
  activeMembers: readonly SoulLinkMemberProjection[],
): readonly LobbyGameOption[] {
  const byGameId = new Map<
    string,
    {
      gameLabel: string;
      preferredRomSha256: string;
      ownerIds: Set<string>;
    }
  >();

  for (const member of activeMembers) {
    const games = member.lobbyState?.availableGames ?? [];
    for (const game of games) {
      const existing = byGameId.get(game.gameId);
      if (existing) {
        existing.ownerIds.add(member.memberId);
      } else {
        byGameId.set(game.gameId, {
          gameLabel: game.gameLabel,
          preferredRomSha256: game.sha256,
          ownerIds: new Set([member.memberId]),
        });
      }
    }
  }

  const options: LobbyGameOption[] = [];
  for (const [gameId, info] of byGameId.entries()) {
    const ownerNames: string[] = [];
    const missingNames: string[] = [];
    for (const member of activeMembers) {
      if (info.ownerIds.has(member.memberId)) {
        ownerNames.push(member.displayName);
      } else {
        missingNames.push(member.displayName);
      }
    }
    options.push({
      gameId,
      gameLabel: info.gameLabel,
      preferredRomSha256: info.preferredRomSha256,
      ownerNames,
      missingNames,
      sharedByAll: activeMembers.length > 0 && missingNames.length === 0,
    });
  }

  return options.toSorted((a, b) => {
    if (a.sharedByAll !== b.sharedByAll) return a.sharedByAll ? -1 : 1;
    if (a.ownerNames.length !== b.ownerNames.length) {
      return b.ownerNames.length - a.ownerNames.length;
    }
    return a.gameLabel.localeCompare(b.gameLabel);
  });
}

function getMemberReadinessBadge(
  member: SoulLinkMemberProjection,
  setupRevision: number,
  hasGameSelected: boolean,
): { readonly label: string; readonly className: string; readonly detail: string | null } {
  if (!member.connected) {
    return {
      label: "Offline",
      className: "border-slate-700 bg-slate-900 text-slate-400",
      detail: null,
    };
  }
  const lobby = member.lobbyState;
  if (!lobby) {
    return {
      label: "Syncing…",
      className: "border-sky-500/35 bg-sky-950/40 text-sky-300",
      detail: null,
    };
  }
  if (!hasGameSelected || lobby.readiness === "no_game_selected") {
    const count = lobby.availableGames.length;
    return {
      label: count > 0 ? `${count} ROM${count === 1 ? "" : "s"}` : "No ROMs",
      className: "border-slate-700 bg-slate-900 text-slate-300",
      detail: null,
    };
  }
  if (lobby.readySetupRevision !== setupRevision) {
    return {
      label: "Checking…",
      className: "border-sky-500/35 bg-sky-950/40 text-sky-300",
      detail: null,
    };
  }
  if (lobby.readiness === "ready") {
    return {
      label: "Ready ✓",
      className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
      detail: lobby.matchedRomLabel,
    };
  }
  if (lobby.readiness === "missing_rom") {
    return {
      label: "Missing ROM",
      className: "border-amber-500/40 bg-amber-500/15 text-amber-200",
      detail: "Add matching ROM to library",
    };
  }
  return {
    label: "Missing Tools",
    className: "border-amber-500/40 bg-amber-500/15 text-amber-200",
    detail: lobby.missingToolsReason,
  };
}

export function SoulLinkLobby({
  snapshot,
  romLibrary,
  rulePresets,
  busy,
  onSaveRulePreset,
  onDeleteRulePreset,
  onUpdateSetup,
  onAttachPreset,
  onPromoteRoom,
  onKickMember,
  onLeaveRoom,
  onAddRomToLibrary,
  onOpenSetup,
  onClose,
}: {
  readonly snapshot: SoulLinkRoomSnapshot;
  readonly romLibrary: readonly RomLibraryEntry[];
  readonly rulePresets: readonly RulePresetRecord[];
  readonly busy: boolean;
  readonly onSaveRulePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord | null>;
  readonly onDeleteRulePreset: (id: string) => Promise<boolean>;
  readonly onUpdateSetup: (input: UpdateRoomSetupInput) => Promise<boolean>;
  readonly onAttachPreset: () => Promise<boolean>;
  readonly onPromoteRoom: (expectedSetupRevision: number) => Promise<boolean>;
  readonly onKickMember: (targetMemberId: string) => Promise<boolean>;
  readonly onLeaveRoom: (forceLocal?: boolean) => Promise<boolean>;
  readonly onAddRomToLibrary: () => Promise<RomLibraryEntry | null>;
  readonly onOpenSetup: () => void;
  readonly onClose?: (() => void) | undefined;
}) {
  const [copied, setCopied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);

  const isHost = snapshot.localMemberId === snapshot.hostMemberId;
  const isClosed = snapshot.phase === "closed";
  const isOffline = snapshot.connectionState !== "connected";
  const connStyle = CONNECTION_STYLES[snapshot.connectionState];
  const activeMembers = snapshot.projected.members.filter((m) => m.leftAtMs === null);
  const hostMember = activeMembers.find((m) => m.memberId === snapshot.hostMemberId);
  const gameOptions = useMemo(() => buildLobbyGameOptions(activeMembers), [activeMembers]);
  const sharedGames = gameOptions.filter((g) => g.sharedByAll);
  const partialGames = gameOptions.filter((g) => !g.sharedByAll);
  const hasGameSelected = snapshot.setup.gameId !== null;
  const localAvailableRomCount = romLibrary.filter(
    (r) => r.available && r.memoryProfile !== null,
  ).length;

  const startGate = useMemo(() => {
    if (isClosed) return { canStart: false, reason: "Lobby is closed." };
    if (isOffline) return { canStart: false, reason: "Connect to sync server to start." };
    if (!hasGameSelected) return { canStart: false, reason: "Select a game to play." };
    if (activeMembers.length < 2) {
      return { canStart: false, reason: "Waiting for at least 1 more player to join." };
    }
    const unreadyNames: string[] = [];
    for (const member of activeMembers) {
      const lobby = member.lobbyState;
      const ready =
        member.connected &&
        lobby?.readiness === "ready" &&
        lobby.readySetupRevision === snapshot.setup.setupRevision;
      if (!ready) {
        unreadyNames.push(member.displayName);
      }
    }
    if (unreadyNames.length > 0) {
      return {
        canStart: false,
        reason: `Waiting for ${unreadyNames.join(", ")} to be ready.`,
      };
    }
    return { canStart: true, reason: null };
  }, [activeMembers, hasGameSelected, isClosed, isOffline, snapshot.setup.setupRevision]);

  const handleCopyCode = () => {
    void navigator.clipboard.writeText(snapshot.roomCode).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const handleSelectGame = (option: LobbyGameOption) => {
    void onUpdateSetup({
      roomId: snapshot.roomId,
      expectedSetupRevision: snapshot.setup.setupRevision,
      gameId: option.gameId,
      gameLabel: option.gameLabel,
      preferredRomSha256: option.preferredRomSha256,
    });
  };

  const handleClearGame = () => {
    void onUpdateSetup({
      roomId: snapshot.roomId,
      expectedSetupRevision: snapshot.setup.setupRevision,
      gameId: null,
      gameLabel: null,
      preferredRomSha256: null,
    });
  };

  const handleRemovePreset = () => {
    void onUpdateSetup({
      roomId: snapshot.roomId,
      expectedSetupRevision: snapshot.setup.setupRevision,
      presetPath: null,
    });
  };

  const handleApplyRules = async (nextRules: SoulLinkRules) => {
    const ok = await onUpdateSetup({
      roomId: snapshot.roomId,
      expectedSetupRevision: snapshot.setup.setupRevision,
      rules: nextRules,
    });
    if (ok) {
      setRulesModalOpen(false);
    }
  };

  return (
    <section className="rounded-xl border border-indigo-500/35 bg-slate-900/75 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-indigo-300">
              Soul Link Lobby — {snapshot.roomName}
            </h2>
            <button
              type="button"
              onClick={handleCopyCode}
              title="Copy room invite code"
              className="rounded border border-indigo-500/40 bg-indigo-950/50 px-2 py-0.5 font-mono text-xs font-semibold text-indigo-200 hover:bg-indigo-900/50"
            >
              {snapshot.roomCode} {copied ? "✓" : "Copy"}
            </button>
            <span className="flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950/70 px-2 py-0.5 text-[11px] text-slate-300">
              <span className={`inline-block h-2 w-2 rounded-full ${connStyle.dot}`} />
              {isClosed ? "Closed" : connStyle.label}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Share the invite code above so your partner can join. Runs provision automatically once
            the host starts.
          </p>
          {snapshot.lastError && (
            <p className="mt-1 text-xs text-amber-300">{snapshot.lastError}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isClosed ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void onLeaveRoom(true)}
              className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-40"
            >
              Remove Closed Lobby
            </button>
          ) : confirmLeave ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmLeave(false);
                  void onLeaveRoom(isOffline);
                }}
                className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500"
              >
                {isOffline ? "Remove Locally" : isHost ? "Confirm Close Lobby" : "Confirm Leave"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmLeave(false)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmLeave(true)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-400 hover:text-rose-300"
            >
              {isHost ? "Close Lobby" : "Leave Lobby"}
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      {isClosed ? (
        <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
          This lobby was closed by the host. You can remove it and create or join another lobby.
        </div>
      ) : (
        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <div className="flex flex-col gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                1. Shared Game &amp; Setup
              </h3>
              {!isHost && (
                <span className="text-[11px] text-slate-500">
                  Controlled by {hostMember?.displayName ?? "Host"}
                </span>
              )}
            </div>

            <div className="rounded-md border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-slate-400">Selected Game: </span>
                  <span className="font-semibold text-white">
                    {snapshot.setup.gameLabel ?? "None selected yet"}
                  </span>
                </div>
                {isHost && hasGameSelected && (
                  <button
                    type="button"
                    disabled={busy || isOffline}
                    onClick={handleClearGame}
                    className="rounded border border-slate-700 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {sharedGames.length > 0 && (
              <div>
                <div className="text-[11px] font-medium text-emerald-300">
                  Shared Games (everyone owns)
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {sharedGames.map((opt) => {
                    const selected = snapshot.setup.gameId === opt.gameId;
                    return (
                      <button
                        key={opt.gameId}
                        type="button"
                        disabled={!isHost || busy || isOffline}
                        onClick={() => handleSelectGame(opt)}
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium disabled:cursor-default ${
                          selected
                            ? "border-emerald-400/70 bg-emerald-500/20 text-emerald-200"
                            : "border-slate-700 bg-slate-900 text-slate-200 hover:border-emerald-500/50 hover:bg-slate-800 disabled:opacity-70"
                        }`}
                      >
                        {opt.gameLabel}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {partialGames.length > 0 && (
              <div>
                <div className="text-[11px] font-medium text-slate-400">
                  Available on some players
                </div>
                <div className="mt-1.5 flex flex-col gap-1">
                  {partialGames.map((opt) => {
                    const selected = snapshot.setup.gameId === opt.gameId;
                    return (
                      <div
                        key={opt.gameId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900/50 px-2.5 py-1.5 text-xs"
                      >
                        <div>
                          <span className="font-medium text-slate-200">{opt.gameLabel}</span>
                          <span className="ml-2 text-[11px] text-amber-300/90">
                            Missing: {opt.missingNames.join(", ")}
                          </span>
                        </div>
                        {isHost && (
                          <button
                            type="button"
                            disabled={busy || isOffline || selected}
                            onClick={() => handleSelectGame(opt)}
                            className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                          >
                            {selected ? "Selected" : "Select"}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {gameOptions.length === 0 && (
              <div className="rounded border border-dashed border-slate-800 px-3 py-2 text-xs text-slate-400">
                No supported ROMs detected across lobby players yet.{" "}
                {localAvailableRomCount === 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void onAddRomToLibrary()}
                    className="ml-1 font-medium text-sky-300 underline hover:text-sky-200"
                  >
                    Add a ROM to your library
                  </button>
                )}
              </div>
            )}

            <div className="border-t border-slate-800 pt-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-slate-300">Randomizer Preset (.rnqs): </span>
                  <span className="font-mono text-slate-200">
                    {snapshot.setup.preset ? snapshot.setup.preset.fileName : "None (Vanilla)"}
                  </span>
                </div>
                {isHost && (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busy || isOffline}
                      onClick={() => void onAttachPreset()}
                      className="rounded bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                    >
                      {snapshot.setup.preset ? "Replace .rnqs" : "Attach .rnqs"}
                    </button>
                    {snapshot.setup.preset && (
                      <button
                        type="button"
                        disabled={busy || isOffline}
                        onClick={handleRemovePreset}
                        className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-400 hover:text-rose-300 disabled:opacity-40"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                )}
              </div>
              {snapshot.setup.preset && (
                <p className="mt-1 text-[11px] text-slate-500">
                  Synced to every player automatically; each player generates a fresh random seed
                  per run.
                </p>
              )}
            </div>

            <div className="border-t border-slate-800 pt-2.5">
              <RulesSummaryBar
                rules={snapshot.projected.rules}
                includeSoulLink={true}
                disabled={!isHost || busy || isOffline}
                buttonLabel={isHost ? "Edit Rules…" : "Host Rules"}
                onConfigure={() => setRulesModalOpen(true)}
              />
            </div>
          </div>

          <div className="flex flex-col justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-3">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  2. Players &amp; Readiness ({activeMembers.length})
                </h3>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onAddRomToLibrary()}
                  className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                >
                  + Add ROM
                </button>
              </div>

              <div className="mt-2.5 flex flex-col gap-2">
                {activeMembers.map((member) => {
                  const badge = getMemberReadinessBadge(
                    member,
                    snapshot.setup.setupRevision,
                    hasGameSelected,
                  );
                  const memberIsHost = member.memberId === snapshot.hostMemberId;
                  return (
                    <div
                      key={member.memberId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900/70 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-block h-2 w-2 rounded-full ${
                              member.connected ? "bg-emerald-400" : "bg-slate-600"
                            }`}
                          />
                          <span className="font-semibold text-white">{member.displayName}</span>
                          {memberIsHost && (
                            <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300">
                              Host
                            </span>
                          )}
                          {member.isLocal && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                              You
                            </span>
                          )}
                        </div>
                        {badge.detail && (
                          <div className="mt-0.5 text-[11px] text-slate-400">{badge.detail}</div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {member.isLocal && member.lobbyState?.readiness === "missing_rom" && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void onAddRomToLibrary()}
                            className="rounded bg-sky-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                          >
                            Add ROM
                          </button>
                        )}
                        {member.isLocal && member.lobbyState?.readiness === "missing_tools" && (
                          <button
                            type="button"
                            onClick={onOpenSetup}
                            className="rounded bg-amber-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-amber-500"
                          >
                            Open Setup
                          </button>
                        )}
                        {isHost && !member.isLocal && (
                          <button
                            type="button"
                            disabled={busy || isOffline}
                            onClick={() => void onKickMember(member.memberId)}
                            className="rounded border border-rose-500/35 bg-rose-950/35 px-2 py-0.5 text-[11px] text-rose-300 hover:bg-rose-900/50 disabled:opacity-40"
                          >
                            Kick
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="border-t border-slate-800 pt-3">
              {isHost ? (
                <div className="flex flex-col gap-1.5">
                  <button
                    type="button"
                    disabled={busy || !startGate.canStart}
                    onClick={() => void onPromoteRoom(snapshot.setup.setupRevision)}
                    className="w-full rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Start Soul Link (Run #1)
                  </button>
                  {startGate.reason && (
                    <p className="text-center text-[11px] text-slate-400">{startGate.reason}</p>
                  )}
                </div>
              ) : (
                <p className="text-center text-xs text-slate-400">
                  {startGate.canStart
                    ? `All players ready — waiting for ${hostMember?.displayName ?? "the host"} to start Run #1.`
                    : (startGate.reason ?? "Waiting for host setup…")}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {rulesModalOpen && isHost && (
        <RulesModal
          title={`Lobby Rules — ${snapshot.roomName}`}
          mode="soul_link"
          initialRules={snapshot.projected.rules}
          presets={rulePresets}
          busy={busy || isOffline}
          onSavePreset={onSaveRulePreset}
          onDeletePreset={onDeleteRulePreset}
          onApply={(nextRules) => {
            void handleApplyRules(nextRules);
          }}
          onClose={() => setRulesModalOpen(false)}
        />
      )}
    </section>
  );
}
