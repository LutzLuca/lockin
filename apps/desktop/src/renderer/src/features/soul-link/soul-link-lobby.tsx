import {
  DEFAULT_RANDOMIZER_SETTINGS,
  decodeRnqsFromBase64,
  formatRandomizerSummaryParts,
  isRandomizerSettingsModified,
  validateRandomizerSettings,
  type ImportedRnqsPreset,
  type RandomizerPresetRecord,
  type RandomizerSettings,
  type RomLibraryEntry,
  type RulePresetRecord,
  type RunRules,
  type SaveRandomizerPresetInput,
  type SaveRulePresetInput,
  type SoulLinkMemberProjection,
  type SoulLinkRoomSnapshot,
  type UpdateRoomSetupInput,
} from "@lockin/domain";
import {
  AlertTriangle,
  Check,
  Copy,
  Crown,
  Eye,
  FolderPlus,
  Play,
  ScrollText,
  Shuffle,
  UserX,
  WifiOff,
} from "lucide-react";
import { useMemo, useState } from "react";
import { GameCover } from "../../components/game-cover.tsx";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Select } from "../../components/ui/input.tsx";
import { RulesModal } from "../challenges/rules-modal.tsx";
import { RandomizerModal } from "../randomizer/randomizer-modal.tsx";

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

function getMemberReadiness(
  member: SoulLinkMemberProjection,
  setupRevision: number,
  hasGameSelected: boolean,
): {
  readonly state: "ready" | "warn" | "muted";
  readonly label: string;
  readonly detail: string | null;
} {
  if (!member.connected) {
    return { state: "muted", label: "Offline", detail: null };
  }
  const lobby = member.lobbyState;
  if (!lobby) {
    return { state: "muted", label: "Syncing…", detail: null };
  }
  if (!hasGameSelected || lobby.readiness === "no_game_selected") {
    const count = lobby.availableGames.length;
    return {
      state: "muted",
      label: count > 0 ? `${count} ROM${count === 1 ? "" : "s"}` : "No ROMs",
      detail: null,
    };
  }
  if (lobby.readySetupRevision !== setupRevision) {
    return { state: "muted", label: "Checking…", detail: null };
  }
  if (lobby.readiness === "ready") {
    return { state: "ready", label: "Ready", detail: lobby.matchedRomLabel };
  }
  if (lobby.readiness === "missing_rom") {
    return { state: "warn", label: "Missing ROM", detail: "Add matching ROM to library" };
  }
  return {
    state: "warn",
    label: "Missing Tools",
    detail: lobby.missingToolsReason ?? "Configure BizHawk & Java in Setup",
  };
}

export function SoulLinkLobby({
  snapshot,
  romLibrary,
  rulePresets,
  randomizerPresets,
  busy,
  onSaveRulePreset,
  onDeleteRulePreset,
  onSaveRandomizerPreset,
  onDeleteRandomizerPreset,
  onImportRnqsPreset,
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
  readonly randomizerPresets: readonly RandomizerPresetRecord[];
  readonly busy: boolean;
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
  readonly onLeaveRoom: (forceLocal?: boolean) => Promise<boolean>;
  readonly onAddRomToLibrary: () => Promise<RomLibraryEntry | null>;
  readonly onOpenSetup: () => void;
  readonly onClose?: (() => void) | undefined;
}) {
  const [copied, setCopied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [randomizerModalState, setRandomizerModalState] = useState<{
    readonly openedRevision: number;
    readonly reloadCount: number;
  } | null>(null);

  const decodedRoomPreset = useMemo(() => {
    const b64 = snapshot.setup.preset?.bytesBase64;
    if (!b64) return { kind: "none" as const };
    try {
      return { kind: "decoded" as const, settings: decodeRnqsFromBase64(b64).settings };
    } catch (err) {
      return {
        kind: "undecodable" as const,
        reason: err instanceof Error ? err.message : "Unsupported or legacy .rnqs format.",
      };
    }
  }, [snapshot.setup.preset?.bytesBase64]);

  const decodedSettings = decodedRoomPreset.kind === "decoded" ? decodedRoomPreset.settings : null;

  const roomRandoSummaryParts = useMemo(
    () => (decodedSettings ? formatRandomizerSummaryParts(decodedSettings) : []),
    [decodedSettings],
  );

  const presetCompatibilityError = useMemo(
    () =>
      decodedSettings
        ? (validateRandomizerSettings(decodedSettings, snapshot.setup.gameId)[0] ?? null)
        : null,
    [decodedSettings, snapshot.setup.gameId],
  );

  const isClosed = snapshot.phase === "closed";
  const isOffline = snapshot.connectionState !== "connected";
  const isHost = snapshot.localMemberId === snapshot.hostMemberId;
  const activeMembers = useMemo(
    () => snapshot.projected.members.filter((m) => m.leftAtMs === null),
    [snapshot.projected.members],
  );
  const hostMember = activeMembers.find((m) => m.memberId === snapshot.hostMemberId);
  const hasGameSelected = Boolean(snapshot.setup.gameId);
  const gameOptions = useMemo(() => buildLobbyGameOptions(activeMembers), [activeMembers]);
  const sharedGames = gameOptions.filter((g) => g.sharedByAll);
  const partialGames = gameOptions.filter((g) => !g.sharedByAll);
  const localAvailableRomCount = romLibrary.filter(
    (r) => r.available && r.memoryProfile !== null,
  ).length;

  const startGate = useMemo(() => {
    if (isClosed) return { canStart: false, blockers: ["Lobby is closed."] };
    if (isOffline) return { canStart: false, blockers: ["Reconnect to sync server to start."] };
    if (activeMembers.length < 2) {
      return { canStart: false, blockers: ["Need at least 2 players in the lobby."] };
    }
    if (!hasGameSelected) {
      return { canStart: false, blockers: ["Select a game everyone owns."] };
    }
    const blockers: string[] = [];
    if (presetCompatibilityError) {
      blockers.push(presetCompatibilityError);
    }
    for (const member of activeMembers) {
      const lobby = member.lobbyState;
      if (!member.connected) {
        blockers.push(`${member.displayName} is offline`);
      } else if (!lobby || lobby.readySetupRevision !== snapshot.setup.setupRevision) {
        blockers.push(`Syncing ${member.displayName}'s readiness`);
      } else if (lobby.readiness === "missing_rom") {
        blockers.push(
          `${member.displayName} is missing ${snapshot.setup.gameLabel ?? "the selected ROM"}`,
        );
      } else if (lobby.readiness === "missing_tools") {
        blockers.push(
          `${member.displayName}: ${lobby.missingToolsReason ?? "missing BizHawk or Java"}`,
        );
      } else if (lobby.readiness !== "ready") {
        blockers.push(`${member.displayName} is not ready`);
      }
    }
    return { canStart: blockers.length === 0, blockers };
  }, [
    activeMembers,
    hasGameSelected,
    isClosed,
    isOffline,
    presetCompatibilityError,
    snapshot.setup.gameLabel,
    snapshot.setup.setupRevision,
  ]);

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

  const handleApplyRules = async (nextRules: RunRules) => {
    const ok = await onUpdateSetup({
      roomId: snapshot.roomId,
      expectedSetupRevision: snapshot.setup.setupRevision,
      rules: nextRules,
    });
    if (ok) setRulesModalOpen(false);
  };

  const openRandomizerModal = () => {
    setRandomizerModalState({
      openedRevision: snapshot.setup.setupRevision,
      reloadCount: 0,
    });
  };

  const handleApplyRandomizerSettings = async (
    nextSettings: RandomizerSettings,
    meta: { readonly profileId: string | null; readonly profileName: string | null },
  ) => {
    const hasChanges = isRandomizerSettingsModified(nextSettings);
    const ok = await onUpdateSetup({
      roomId: snapshot.roomId,
      expectedSetupRevision: randomizerModalState?.openedRevision ?? snapshot.setup.setupRevision,
      randomizerSettings: hasChanges ? nextSettings : null,
      ...(hasChanges && meta.profileName ? { randomizerPresetName: meta.profileName } : {}),
    });
    if (ok) setRandomizerModalState(null);
  };

  const handleQuickSelectProfile = (presetId: string) => {
    if (!presetId) {
      handleRemovePreset();
      return;
    }
    const found = randomizerPresets.find((p) => p.id === presetId);
    if (!found) return;
    void onUpdateSetup({
      roomId: snapshot.roomId,
      expectedSetupRevision: snapshot.setup.setupRevision,
      randomizerSettings: found.settings,
      randomizerPresetName: found.name,
    });
  };

  return (
    <section className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface px-4 py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <GameCover gameId={snapshot.setup.gameId} size="sm" />
          <h2 className="truncate text-[15px] font-semibold text-fg">{snapshot.roomName}</h2>
          <button
            type="button"
            onClick={handleCopyCode}
            title="Copy room invite code"
            className="inline-flex cursor-pointer items-center gap-1.5 rounded bg-surface-2 px-2.5 py-1 font-mono text-xs text-fg hover:bg-surface-3"
          >
            <span>{snapshot.roomCode}</span>
            {copied ? (
              <Check className="h-3.5 w-3.5 text-ok" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-fg-muted" />
            )}
          </button>
          {isOffline && (
            <span className="inline-flex items-center gap-1 text-xs text-warn-fg">
              <WifiOff className="h-3.5 w-3.5" />
              Offline
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {isClosed ? (
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => void onLeaveRoom(true)}
            >
              Remove Closed Lobby
            </Button>
          ) : confirmLeave ? (
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="destructive"
                disabled={busy}
                onClick={() => {
                  setConfirmLeave(false);
                  void onLeaveRoom(isOffline);
                }}
              >
                {isOffline ? "Remove Locally" : isHost ? "Confirm Close" : "Confirm Leave"}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirmLeave(false)}>
                Cancel
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmLeave(true)}>
              {isHost ? "Close Lobby" : "Leave"}
            </Button>
          )}
          {onClose && (
            <Button size="sm" variant="ghost" onClick={onClose}>
              Back
            </Button>
          )}
        </div>
      </div>

      {snapshot.lastError && (
        <div className="rounded-md border border-warn-border bg-warn-surface px-3.5 py-2 text-xs text-warn-fg">
          {snapshot.lastError}
        </div>
      )}

      {isClosed ? (
        <div className="rounded-lg border border-border bg-surface p-6 text-center text-[13px] text-fg-muted">
          This lobby was closed by the host. You can remove it and create or join another lobby.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-4 rounded-lg border border-border bg-surface p-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                Game &amp; Setup
              </h3>
              {!isHost && (
                <span className="text-xs text-fg-subtle">
                  Host: {hostMember?.displayName ?? "Host"}
                </span>
              )}
            </div>

            {sharedGames.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs text-fg-muted">Shared games (everyone owns)</div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {sharedGames.map((opt) => {
                    const selected = snapshot.setup.gameId === opt.gameId;
                    return (
                      <button
                        key={opt.gameId}
                        type="button"
                        disabled={!isHost || busy || isOffline}
                        onClick={() => handleSelectGame(opt)}
                        className={cn(
                          "flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-left transition-colors disabled:cursor-default",
                          selected
                            ? "border-ok-border bg-ok-surface text-fg"
                            : "border-border bg-bg/70 text-fg-muted hover:border-border-strong hover:text-fg",
                        )}
                      >
                        <GameCover gameId={opt.gameId} size="sm" />
                        <span className="min-w-0 flex-1 truncate font-medium">{opt.gameLabel}</span>
                        {selected && <Check className="h-4 w-4 shrink-0 text-ok" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {partialGames.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs text-fg-subtle">Available on some players</div>
                <div className="space-y-1.5">
                  {partialGames.map((opt) => {
                    const selected = snapshot.setup.gameId === opt.gameId;
                    return (
                      <div
                        key={opt.gameId}
                        className="flex items-center justify-between gap-2 rounded-md bg-bg/70 px-3 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <GameCover gameId={opt.gameId} size="sm" />
                          <div className="min-w-0">
                            <div className="truncate font-medium text-fg">{opt.gameLabel}</div>
                            <div className="truncate text-xs text-warn-fg">
                              Missing: {opt.missingNames.join(", ")}
                            </div>
                          </div>
                        </div>
                        {isHost && (
                          <Button
                            size="xs"
                            variant={selected ? "secondary" : "ghost"}
                            disabled={busy || isOffline || selected}
                            onClick={() => handleSelectGame(opt)}
                          >
                            {selected ? "Selected" : "Select"}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {gameOptions.length === 0 && (
              <div className="rounded-md border border-dashed border-border px-3 py-5 text-center text-fg-subtle">
                No supported ROMs detected yet.
                {localAvailableRomCount === 0 && (
                  <div className="mt-2.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() => void onAddRomToLibrary()}
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      Add ROM
                    </Button>
                  </div>
                )}
              </div>
            )}

            {isHost && hasGameSelected && (
              <div>
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy || isOffline}
                  onClick={handleClearGame}
                >
                  Clear game selection
                </Button>
              </div>
            )}

            <div className="space-y-3 border-t border-border pt-3">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-medium text-fg">Randomizer (PokeRandoZX)</div>
                    <div className="truncate font-mono text-xs text-fg-subtle">
                      {snapshot.setup.preset ? snapshot.setup.preset.fileName : "None (Vanilla)"}
                    </div>
                  </div>
                  {isHost ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy || isOffline}
                        onClick={openRandomizerModal}
                      >
                        <Shuffle className="h-3.5 w-3.5" />
                        {decodedRoomPreset.kind === "undecodable"
                          ? "Replace Settings"
                          : "Configure"}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy || isOffline}
                        onClick={() => void onAttachPreset()}
                      >
                        .rnqs File
                      </Button>
                      {snapshot.setup.preset && (
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy || isOffline}
                          onClick={handleRemovePreset}
                        >
                          Remove
                        </Button>
                      )}
                    </div>
                  ) : (
                    decodedSettings && (
                      <Button size="sm" variant="secondary" onClick={openRandomizerModal}>
                        <Eye className="h-3.5 w-3.5" />
                        View Settings
                      </Button>
                    )
                  )}
                </div>

                {isHost && randomizerPresets.length > 0 && (
                  <Select
                    aria-label="Quick apply saved randomizer profile"
                    value=""
                    disabled={busy || isOffline}
                    onChange={(e) => {
                      if (e.target.value) handleQuickSelectProfile(e.target.value);
                    }}
                    className="w-full text-xs"
                  >
                    <option value="">Quick apply saved profile...</option>
                    {randomizerPresets.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </Select>
                )}

                {decodedRoomPreset.kind === "undecodable" && (
                  <div className="rounded border border-border bg-bg/80 px-2.5 py-1.5 text-xs text-fg-muted">
                    External or legacy .rnqs preset. Cannot be edited inline; Lockin will distribute
                    and apply it verbatim for every player.
                  </div>
                )}

                {presetCompatibilityError && (
                  <div className="flex items-center gap-1.5 rounded border border-warn-border bg-warn-surface/60 px-2.5 py-1.5 text-xs text-warn-fg">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    {presetCompatibilityError}
                  </div>
                )}

                {roomRandoSummaryParts.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {roomRandoSummaryParts.slice(0, 6).map((part) => (
                      <span
                        key={part}
                        className="rounded border border-border bg-bg/80 px-1.5 py-0.5 text-[11px] text-fg-muted"
                      >
                        {part}
                      </span>
                    ))}
                    {roomRandoSummaryParts.length > 6 && (
                      <span className="px-1 py-0.5 text-[11px] text-fg-subtle">
                        +{roomRandoSummaryParts.length - 6} more
                      </span>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-fg">Soul Link Rules</div>
                  <div className="text-xs text-fg-subtle">
                    Shared across all players in this room
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!isHost || busy || isOffline}
                  onClick={() => setRulesModalOpen(true)}
                >
                  <ScrollText className="h-3.5 w-3.5" />
                  {isHost ? "Configure Rules" : "Host Managed"}
                </Button>
              </div>
            </div>
          </div>

          <div className="flex flex-col justify-between gap-4 rounded-lg border border-border bg-surface p-4">
            <div>
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">
                  Players ({activeMembers.length})
                </h3>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void onAddRomToLibrary()}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  Add ROM
                </Button>
              </div>

              <div className="mt-2.5 space-y-2">
                {activeMembers.map((member) => {
                  const readiness = getMemberReadiness(
                    member,
                    snapshot.setup.setupRevision,
                    hasGameSelected,
                  );
                  const memberIsHost = member.memberId === snapshot.hostMemberId;
                  return (
                    <div
                      key={member.memberId}
                      className="flex items-center justify-between gap-2 rounded-md bg-bg/70 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "truncate font-semibold",
                              member.connected ? "text-fg" : "text-fg-subtle",
                            )}
                          >
                            {member.displayName}
                          </span>
                          {memberIsHost && <Crown className="h-3.5 w-3.5 shrink-0 text-shiny" />}
                          {member.isLocal && <span className="text-xs text-fg-subtle">(you)</span>}
                        </div>
                        {readiness.detail && (
                          <div className="truncate text-xs text-fg-subtle">{readiness.detail}</div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 text-xs font-medium",
                            readiness.state === "ready"
                              ? "text-ok-fg"
                              : readiness.state === "warn"
                                ? "text-warn-fg"
                                : "text-fg-subtle",
                          )}
                        >
                          {readiness.state === "ready" && <Check className="h-3.5 w-3.5 text-ok" />}
                          {readiness.state === "warn" && (
                            <AlertTriangle className="h-3.5 w-3.5 text-warn" />
                          )}
                          {readiness.label}
                        </span>

                        {member.isLocal && member.lobbyState?.readiness === "missing_rom" && (
                          <Button
                            size="xs"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => void onAddRomToLibrary()}
                          >
                            Add ROM
                          </Button>
                        )}
                        {member.isLocal && member.lobbyState?.readiness === "missing_tools" && (
                          <Button size="xs" variant="warn" onClick={onOpenSetup}>
                            Setup
                          </Button>
                        )}
                        {isHost && !member.isLocal && (
                          <Button
                            size="icon-xs"
                            variant="ghost"
                            disabled={busy || isOffline}
                            title={`Remove ${member.displayName}`}
                            onClick={() => void onKickMember(member.memberId)}
                          >
                            <UserX className="h-3.5 w-3.5 text-fg-subtle hover:text-danger" />
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 border-t border-border pt-3">
              {startGate.blockers.length > 0 && (
                <div className="rounded-md bg-warn-surface/60 px-3 py-2 text-xs text-warn-fg">
                  {startGate.blockers.join(" · ")}
                </div>
              )}

              {isHost ? (
                <Button
                  size="default"
                  variant="default"
                  disabled={busy || !startGate.canStart}
                  onClick={() => void onPromoteRoom(snapshot.setup.setupRevision)}
                  className="w-full"
                >
                  <Play className="h-4 w-4" />
                  Start Soul Link (Run #1)
                </Button>
              ) : (
                <p className="text-center text-xs text-fg-muted">
                  {startGate.canStart
                    ? `Everyone ready, waiting for ${hostMember?.displayName ?? "host"} to start.`
                    : "Waiting until all blockers above are resolved."}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {rulesModalOpen && isHost && (
        <RulesModal
          title={`Lobby Rules · ${snapshot.roomName}`}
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

      {randomizerModalState && (
        <RandomizerModal
          key={`${snapshot.roomId}:${randomizerModalState.reloadCount}`}
          title={`Lobby Randomizer · ${snapshot.roomName}`}
          gameId={snapshot.setup.gameId}
          initialSettings={decodedSettings ?? DEFAULT_RANDOMIZER_SETTINGS}
          initialProfileName={
            decodedSettings ? (snapshot.setup.preset?.fileName.replace(/\.rnqs$/i, "") ?? "") : ""
          }
          presets={randomizerPresets}
          readOnly={!isHost}
          busy={busy || isOffline}
          staleNotice={
            isHost && snapshot.setup.setupRevision !== randomizerModalState.openedRevision
              ? "Lobby setup changed while this editor was open. Reload latest room settings before applying."
              : null
          }
          onReloadFromRoom={() =>
            setRandomizerModalState((prev) =>
              prev
                ? {
                    openedRevision: snapshot.setup.setupRevision,
                    reloadCount: prev.reloadCount + 1,
                  }
                : null,
            )
          }
          onSavePreset={onSaveRandomizerPreset}
          onDeletePreset={onDeleteRandomizerPreset}
          onImportRnqs={onImportRnqsPreset}
          onApply={handleApplyRandomizerSettings}
          onClose={() => setRandomizerModalState(null)}
        />
      )}
    </section>
  );
}
