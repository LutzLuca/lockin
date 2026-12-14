import {
  formatRoomCode,
  normalizeRoomCode,
  type AppInfo,
  type AttemptCheckpointRecord,
  type AttemptStatus,
  type ChallengeWithAttempts,
  type CreateChallengeInput,
  type ImportedRnqsPreset,
  type LiveSessionStatus,
  type RandomizerPresetRecord,
  type RomLibraryEntry,
  type RulePresetRecord,
  type SaveRandomizerPresetInput,
  type SaveRulePresetInput,
  type SoulLinkRoomSnapshot,
  type ToolSettings,
} from "@lockin/domain";
import { ArrowUpRight, Check, Link2, Plus, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { GameCover } from "../../components/game-cover.tsx";
import { Button } from "../../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import { Input } from "../../components/ui/input.tsx";
import { ChallengeRow } from "./challenge-row.tsx";
import { projectChallengeRow, projectOpenLobbyRow } from "./challenges-view-model.ts";
import { NewSoloChallengeDialog } from "./new-solo-challenge-dialog.tsx";

export function ChallengesView({
  challenges,
  unlinkedRooms,
  syncRoomByChallengeId,
  romLibrary,
  rulePresets,
  randomizerPresets,
  session,
  activeRunning,
  canLaunchBizhawk,
  appInfo = null,
  randomizerReady = true,
  initialSoloDialogOpen = false,
  initialSoloRomId = "",
  initialRandomizerModalOpen = false,
  initialRandomizerPresetId = "",
  settings,
  busy,
  onOpenSetup,
  onOpenLibrary,
  onAddRomToLibrary,
  onPickPreset,
  onSaveRulePreset,
  onDeleteRulePreset,
  onSaveRandomizerPreset,
  onDeleteRandomizerPreset,
  onImportRnqsPreset,
  onCreateChallenge,
  onEditChallengeRules,
  onCreateAttempt,
  onDeleteChallenge,
  onSetAttemptStatus,
  onInspectAttempt,
  onLaunchAttempt,
  onCreateSyncRoom,
  onJoinSyncRoom,
  onOpenRoom,
  onReturnToLive,
  onListAttemptCheckpoints,
  onRestoreAttemptCheckpoint,
  onRestoreAndLaunchCheckpoint,
  onDeleteAttemptCheckpoint,
}: {
  readonly challenges: readonly ChallengeWithAttempts[];
  readonly unlinkedRooms: readonly SoulLinkRoomSnapshot[];
  readonly syncRoomByChallengeId: ReadonlyMap<string, SoulLinkRoomSnapshot>;
  readonly romLibrary: readonly RomLibraryEntry[];
  readonly rulePresets: readonly RulePresetRecord[];
  readonly randomizerPresets: readonly RandomizerPresetRecord[];
  readonly session: LiveSessionStatus | null;
  readonly activeRunning: boolean;
  readonly canLaunchBizhawk: boolean;
  readonly appInfo?: AppInfo | null;
  readonly randomizerReady?: boolean;
  readonly initialSoloDialogOpen?: boolean;
  readonly initialSoloRomId?: string;
  readonly initialRandomizerModalOpen?: boolean;
  readonly initialRandomizerPresetId?: string;
  readonly settings: ToolSettings;
  readonly busy: boolean;
  readonly onOpenSetup?: () => void;
  readonly onOpenLibrary?: () => void;
  readonly onAddRomToLibrary: () => Promise<RomLibraryEntry | null>;
  readonly onPickPreset: () => Promise<string | null>;
  readonly onSaveRulePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord | null>;
  readonly onDeleteRulePreset: (id: string) => Promise<boolean>;
  readonly onSaveRandomizerPreset: (
    input: SaveRandomizerPresetInput,
  ) => Promise<RandomizerPresetRecord | null>;
  readonly onDeleteRandomizerPreset: (id: string) => Promise<boolean>;
  readonly onImportRnqsPreset: () => Promise<ImportedRnqsPreset | null>;
  readonly onCreateChallenge: (input: CreateChallengeInput) => Promise<boolean>;
  readonly onEditChallengeRules: (challengeId: string) => void;
  readonly onCreateAttempt: (challengeId: string, randomize: boolean) => Promise<boolean>;
  readonly onDeleteChallenge: (challengeId: string) => Promise<boolean>;
  readonly onSetAttemptStatus: (attemptId: string, status: AttemptStatus) => Promise<boolean>;
  readonly onInspectAttempt: (attemptId: string, label: string) => Promise<void>;
  readonly onLaunchAttempt: (attemptId: string) => Promise<boolean>;
  readonly onCreateSyncRoom: (input: {
    readonly roomName: string;
    readonly displayName: string;
    readonly serverUrl?: string;
  }) => Promise<boolean>;
  readonly onJoinSyncRoom: (input: {
    readonly roomCode: string;
    readonly displayName: string;
    readonly serverUrl?: string;
  }) => Promise<boolean>;
  readonly onOpenRoom: (room: SoulLinkRoomSnapshot) => void;
  readonly onReturnToLive?: () => void;
  readonly onListAttemptCheckpoints: (
    attemptId: string,
  ) => Promise<readonly AttemptCheckpointRecord[]>;
  readonly onRestoreAttemptCheckpoint: (
    attemptId: string,
    checkpointId: string,
    confirmWipeRollback?: boolean,
  ) => Promise<boolean>;
  readonly onRestoreAndLaunchCheckpoint: (
    attemptId: string,
    checkpointId: string,
    confirmWipeRollback?: boolean,
  ) => Promise<boolean>;
  readonly onDeleteAttemptCheckpoint: (
    attemptId: string,
    checkpointId: string,
    confirmWipeRollback?: boolean,
  ) => Promise<boolean>;
}) {
  const [lobbyDialog, setLobbyDialog] = useState<"closed" | "create" | "join">("closed");
  const [soloDialogOpen, setSoloDialogOpen] = useState(initialSoloDialogOpen);
  const [lobbyDisplayName, setLobbyDisplayName] = useState("");
  const [lobbyRoomName, setLobbyRoomName] = useState("");
  const [lobbyRoomCode, setLobbyRoomCode] = useState("");
  const [lobbyServerUrl, setLobbyServerUrl] = useState("");
  const [showLobbyServerInput, setShowLobbyServerInput] = useState(false);
  const hasReturnHandler = Boolean(onReturnToLive);

  const isDefaultServerLoopback = useMemo(() => {
    try {
      const { hostname } = new URL(settings.syncServerUrl);
      return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
    } catch {
      return false;
    }
  }, [settings.syncServerUrl]);

  const openLobbyDialog = (mode: "create" | "join") => {
    setLobbyServerUrl(settings.syncServerUrl);
    setShowLobbyServerInput(Boolean(appInfo?.isPackaged && isDefaultServerLoopback));
    setLobbyDialog(mode);
  };

  const normalizedJoinCode = useMemo(() => normalizeRoomCode(lobbyRoomCode), [lobbyRoomCode]);
  const hasCompatibleRom = useMemo(
    () => romLibrary.some((entry) => entry.available && entry.memoryProfile !== null),
    [romLibrary],
  );

  const openLobbies = useMemo(
    () => unlinkedRooms.map((room) => projectOpenLobbyRow(room)),
    [unlinkedRooms],
  );

  const challengeRows = useMemo(
    () =>
      challenges.map((challenge) =>
        projectChallengeRow({
          challenge,
          room: syncRoomByChallengeId.get(challenge.id),
          session,
          activeRunning,
          canLaunchBizhawk,
          hasReturnHandler,
        }),
      ),
    [activeRunning, canLaunchBizhawk, challenges, hasReturnHandler, session, syncRoomByChallengeId],
  );

  const handleSubmitLobby = async () => {
    const trimmedName = lobbyDisplayName.trim();
    if (!trimmedName) return;
    const trimmedServerUrl = lobbyServerUrl.trim();
    const serverOverride =
      trimmedServerUrl && trimmedServerUrl !== settings.syncServerUrl
        ? { serverUrl: trimmedServerUrl }
        : {};
    if (lobbyDialog === "create") {
      if (!lobbyRoomName.trim()) return;
      const ok = await onCreateSyncRoom({
        roomName: lobbyRoomName.trim(),
        displayName: trimmedName,
        ...serverOverride,
      });
      if (ok) {
        setLobbyRoomName("");
        setLobbyDialog("closed");
      }
    } else if (lobbyDialog === "join") {
      if (!normalizedJoinCode) return;
      const ok = await onJoinSyncRoom({
        roomCode: formatRoomCode(normalizedJoinCode),
        displayName: trimmedName,
        ...serverOverride,
      });
      if (ok) {
        setLobbyRoomCode("");
        setLobbyDialog("closed");
      }
    }
  };

  const isEmpty = challengeRows.length === 0 && openLobbies.length === 0;

  return (
    <div className="workspace-page flex flex-col gap-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-fg">Challenges</h1>
        {!isEmpty && (
          <div className="flex flex-wrap items-center gap-2.5">
            <Button variant="secondary" onClick={() => setSoloDialogOpen(true)}>
              <Plus className="size-4" />
              New Solo
            </Button>
            <Button variant="ghost" onClick={() => openLobbyDialog("create")}>
              <Users className="size-4 text-info" />
              Create Soul Link
            </Button>
            <Button variant="ghost" onClick={() => openLobbyDialog("join")}>
              <Link2 className="size-4 text-primary" />
              Join Code
            </Button>
          </div>
        )}
      </div>

      {openLobbies.length > 0 && (
        <section aria-label="Open lobbies" className="space-y-2">
          <h2 className="text-xs font-medium text-fg-subtle">Open lobbies</h2>
          <div className="space-y-1.5">
            {openLobbies.map(({ room, statusText }) => (
              <div
                key={room.roomId}
                className="flex items-center justify-between gap-4 rounded-xl px-4 py-3 transition-colors hover:bg-surface/80"
              >
                <div className="flex min-w-0 items-center gap-3.5">
                  <GameCover gameId={room.setup.gameId} size="sm" />
                  <div className="min-w-0">
                    <div className="truncate text-[15px] font-medium text-fg">{room.roomName}</div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-fg-muted">
                      <span>{statusText}</span>
                      <span className="font-mono text-fg-subtle">{room.roomCode}</span>
                    </div>
                  </div>
                </div>
                <Button size="sm" variant="secondary" onClick={() => onOpenRoom(room)}>
                  <ArrowUpRight className="h-3.5 w-3.5" />
                  Open Lobby
                </Button>
              </div>
            ))}
          </div>
        </section>
      )}

      {isEmpty ? (
        <div className="flex flex-col items-center py-12 text-center">
          {(!canLaunchBizhawk || !hasCompatibleRom) && (
            <div className="mb-8 w-full max-w-md rounded-xl border border-border bg-surface/65 p-4 text-left">
              <div className="text-xs font-semibold tracking-wide text-fg-subtle uppercase">
                First-time setup
              </div>
              <div className="mt-3 space-y-2.5 text-[13px]">
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-fg">
                      {canLaunchBizhawk && <Check className="h-3.5 w-3.5 text-ok" />}
                      <span>1. Select BizHawk (EmuHawk.exe)</span>
                    </div>
                    <p className="text-xs text-fg-muted">
                      {canLaunchBizhawk ? "Ready" : "Required to launch and track runs."}
                    </p>
                  </div>
                  {!canLaunchBizhawk && onOpenSetup && (
                    <Button size="xs" variant="secondary" onClick={onOpenSetup}>
                      Open Settings
                    </Button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 font-medium text-fg">
                      {hasCompatibleRom && <Check className="h-3.5 w-3.5 text-ok" />}
                      <span>2. Add a supported ROM</span>
                    </div>
                    <p className="text-xs text-fg-muted">
                      {hasCompatibleRom
                        ? "Ready"
                        : "Supports German FireRed (BPRD rev 0) and German Platinum (CPUD rev 0)."}
                    </p>
                  </div>
                  {!hasCompatibleRom && onOpenLibrary && (
                    <Button size="xs" variant="secondary" onClick={onOpenLibrary}>
                      Open Library
                    </Button>
                  )}
                </div>
              </div>
              <p className="mt-3 text-xs text-fg-subtle">
                Optional: configure Java and PokeRandoZX in Settings for randomized runs.
              </p>
            </div>
          )}
          <p className="text-[15px] font-medium text-fg">No challenges yet</p>
          <p className="mt-1.5 max-w-sm text-[13px] text-fg-muted">
            Start a solo Nuzlocke, create a Soul Link lobby, or join one with an invite code.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
            <Button size="default" variant="default" onClick={() => setSoloDialogOpen(true)}>
              <Plus className="size-4" />
              New Solo
            </Button>
            <Button size="default" variant="secondary" onClick={() => openLobbyDialog("create")}>
              <Users className="size-4 text-info" />
              Create Soul Link
            </Button>
            <Button size="default" variant="ghost" onClick={() => openLobbyDialog("join")}>
              <Link2 className="size-4 text-primary" />
              Join Code
            </Button>
          </div>
        </div>
      ) : challengeRows.length === 0 ? (
        <p className="text-[13px] text-fg-subtle">No active challenges yet.</p>
      ) : (
        <div className="space-y-2">
          {challengeRows.map((row) => (
            <ChallengeRow
              key={row.challenge.id}
              row={row}
              session={session}
              activeRunning={activeRunning}
              canLaunchBizhawk={canLaunchBizhawk}
              settings={settings}
              busy={busy}
              onDeleteChallenge={onDeleteChallenge}
              onEditChallengeRules={onEditChallengeRules}
              onCreateAttempt={onCreateAttempt}
              onSetAttemptStatus={onSetAttemptStatus}
              onInspectAttempt={onInspectAttempt}
              onLaunchAttempt={onLaunchAttempt}
              onOpenRoom={onOpenRoom}
              onReturnToLive={onReturnToLive}
              onListAttemptCheckpoints={onListAttemptCheckpoints}
              onRestoreAttemptCheckpoint={onRestoreAttemptCheckpoint}
              onRestoreAndLaunchCheckpoint={onRestoreAndLaunchCheckpoint}
              onDeleteAttemptCheckpoint={onDeleteAttemptCheckpoint}
            />
          ))}
        </div>
      )}

      <Dialog
        open={lobbyDialog !== "closed"}
        onOpenChange={(open) => {
          if (!open) setLobbyDialog("closed");
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader className="px-6 pt-6 pb-2">
            <DialogTitle className="text-xl">
              {lobbyDialog === "create" ? "Create Soul Link Lobby" : "Join Soul Link Lobby"}
            </DialogTitle>
            <DialogDescription className="text-sm">
              {lobbyDialog === "create"
                ? "Pick a room name and invite friends with the generated code."
                : "Enter the invite code shared by your Soul Link host."}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-5 overflow-y-auto px-6 pt-4 pb-6 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              void handleSubmitLobby();
            }}
          >
            <div className="space-y-1.5">
              <label htmlFor="lobby-display-name" className="text-sm font-medium text-fg-muted">
                Your Name
              </label>
              <Input
                id="lobby-display-name"
                value={lobbyDisplayName}
                onChange={(e) => setLobbyDisplayName(e.target.value)}
                placeholder="Player name"
                className="h-9 text-sm"
              />
            </div>
            {lobbyDialog === "create" ? (
              <div className="space-y-1.5">
                <label htmlFor="lobby-room-name" className="text-sm font-medium text-fg-muted">
                  Room Name
                </label>
                <Input
                  id="lobby-room-name"
                  value={lobbyRoomName}
                  onChange={(e) => setLobbyRoomName(e.target.value)}
                  placeholder="e.g. Platinum Duo"
                  className="h-9 text-sm"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <label htmlFor="lobby-room-code" className="text-sm font-medium text-fg-muted">
                  Invite Code
                </label>
                <Input
                  id="lobby-room-code"
                  value={lobbyRoomCode}
                  onChange={(e) => setLobbyRoomCode(e.target.value)}
                  placeholder="K7P9M-2XQ4V"
                  className="h-9 font-mono text-sm uppercase"
                />
                {lobbyRoomCode.trim().length > 0 && !normalizedJoinCode && (
                  <p className="text-xs text-warn-fg">
                    Enter the 10-character invite code (for example K7P9M-2XQ4V).
                  </p>
                )}
              </div>
            )}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="lobby-server-url" className="text-xs font-medium text-fg-subtle">
                  Sync Server
                </label>
                {!showLobbyServerInput && (
                  <button
                    type="button"
                    className="cursor-pointer text-xs text-primary hover:underline"
                    onClick={() => setShowLobbyServerInput(true)}
                  >
                    Change server
                  </button>
                )}
              </div>
              {showLobbyServerInput ? (
                <>
                  <Input
                    id="lobby-server-url"
                    value={lobbyServerUrl}
                    onChange={(e) => setLobbyServerUrl(e.target.value)}
                    placeholder="https://lockin-sync.<account>.workers.dev"
                    className="h-9 font-mono text-xs"
                  />
                  <p className="text-xs text-fg-subtle">
                    Paste your group&apos;s Cloudflare Worker URL (saved for this room only).
                  </p>
                </>
              ) : (
                <div className="truncate font-mono text-xs text-fg-muted">
                  {lobbyServerUrl || settings.syncServerUrl}
                </div>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setLobbyDialog("closed")}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant="default"
                disabled={
                  busy ||
                  !lobbyDisplayName.trim() ||
                  (lobbyDialog === "create" ? !lobbyRoomName.trim() : !normalizedJoinCode)
                }
              >
                {lobbyDialog === "create" ? "Create Lobby" : "Join Lobby"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <NewSoloChallengeDialog
        open={soloDialogOpen}
        onOpenChange={setSoloDialogOpen}
        romLibrary={romLibrary}
        rulePresets={rulePresets}
        randomizerPresets={randomizerPresets}
        randomizerReady={randomizerReady}
        initialSelectedRomId={initialSoloRomId}
        initialRandomizerModalOpen={initialRandomizerModalOpen}
        initialRandomizerPresetId={initialRandomizerPresetId}
        busy={busy}
        onAddRomToLibrary={onAddRomToLibrary}
        onPickPreset={onPickPreset}
        onSaveRulePreset={onSaveRulePreset}
        onDeleteRulePreset={onDeleteRulePreset}
        onSaveRandomizerPreset={onSaveRandomizerPreset}
        onDeleteRandomizerPreset={onDeleteRandomizerPreset}
        onImportRnqsPreset={onImportRnqsPreset}
        onCreateChallenge={onCreateChallenge}
      />
    </div>
  );
}
