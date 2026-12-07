import {
  formatGameDisplayName,
  type AttemptCheckpointRecord,
  type AttemptStatus,
  type ChallengeWithAttempts,
  type LiveSessionStatus,
  type RomLibraryEntry,
  type RunRules,
  type SoulLinkRoomSnapshot,
  type ToolSettings,
} from "@lockin/domain";
import {
  Archive,
  FolderPlus,
  History,
  Link2,
  MoreHorizontal,
  Play,
  Plus,
  ScrollText,
  Trash2,
  Users,
} from "lucide-react";
import { useState } from "react";
import { CheckpointBackupsPanel } from "../checkpoint-backups-panel.tsx";
import { GameCover } from "./game-cover.tsx";
import { Button } from "./ui/button.tsx";
import { Checkbox } from "./ui/checkbox.tsx";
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
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu.tsx";
import { Input, Select } from "./ui/input.tsx";

function formatTime(ms: number | null): string {
  if (!ms) return "Never";
  return new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ChallengesView({
  challenges,
  unlinkedRooms,
  syncRoomByChallengeId,
  romLibrary,
  session,
  activeRunning,
  canLaunchBizhawk,
  settings,
  busy,
  newName,
  setNewName,
  selectedLibraryRomId,
  selectedLibraryRom,
  newPresetPath,
  randomizeFirst,
  setRandomizeFirst,
  onSelectLibraryRom,
  onAddAndSelectRomForChallenge,
  onPickPreset,
  onOpenNewRules,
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
  onListAttemptCheckpoints,
  onRestoreAttemptCheckpoint,
  onRestoreAndLaunchCheckpoint,
  onDeleteAttemptCheckpoint,
}: {
  readonly challenges: readonly ChallengeWithAttempts[];
  readonly unlinkedRooms: readonly SoulLinkRoomSnapshot[];
  readonly syncRoomByChallengeId: ReadonlyMap<string, SoulLinkRoomSnapshot>;
  readonly romLibrary: readonly RomLibraryEntry[];
  readonly session: LiveSessionStatus | null;
  readonly activeRunning: boolean;
  readonly canLaunchBizhawk: boolean;
  readonly settings: ToolSettings;
  readonly busy: boolean;
  readonly newName: string;
  readonly setNewName: (name: string) => void;
  readonly selectedLibraryRomId: string;
  readonly selectedLibraryRom: RomLibraryEntry | null;
  readonly newPresetPath: string | null;
  readonly newRules: RunRules;
  readonly randomizeFirst: boolean;
  readonly setRandomizeFirst: (v: boolean) => void;
  readonly onSelectLibraryRom: (id: string) => void;
  readonly onAddAndSelectRomForChallenge: () => Promise<void>;
  readonly onPickPreset: () => Promise<void>;
  readonly onOpenNewRules: () => void;
  readonly onCreateChallenge: () => Promise<void>;
  readonly onEditChallengeRules: (challengeId: string) => void;
  readonly onCreateAttempt: (challengeId: string, randomize: boolean) => Promise<boolean>;
  readonly onDeleteChallenge: (challengeId: string) => Promise<boolean>;
  readonly onSetAttemptStatus: (attemptId: string, status: AttemptStatus) => Promise<boolean>;
  readonly onInspectAttempt: (attemptId: string, label: string) => Promise<void>;
  readonly onLaunchAttempt: (attemptId: string) => Promise<boolean>;
  readonly onCreateSyncRoom: (input: {
    readonly roomName: string;
    readonly displayName: string;
  }) => Promise<boolean>;
  readonly onJoinSyncRoom: (input: {
    readonly roomCode: string;
    readonly displayName: string;
  }) => Promise<boolean>;
  readonly onOpenRoom: (room: SoulLinkRoomSnapshot) => void;
  readonly onListAttemptCheckpoints: (
    attemptId: string,
  ) => Promise<readonly AttemptCheckpointRecord[]>;
  readonly onRestoreAttemptCheckpoint: (
    attemptId: string,
    checkpointId: string,
  ) => Promise<boolean>;
  readonly onRestoreAndLaunchCheckpoint: (
    attemptId: string,
    checkpointId: string,
  ) => Promise<boolean>;
  readonly onDeleteAttemptCheckpoint: (attemptId: string, checkpointId: string) => Promise<boolean>;
}) {
  const [lobbyDialog, setLobbyDialog] = useState<"closed" | "create" | "join">("closed");
  const [soloDialogOpen, setSoloDialogOpen] = useState(false);
  const [lobbyDisplayName, setLobbyDisplayName] = useState("");
  const [lobbyRoomName, setLobbyRoomName] = useState("");
  const [lobbyRoomCode, setLobbyRoomCode] = useState("");
  const [confirmDeleteChallengeId, setConfirmDeleteChallengeId] = useState<string | null>(null);
  const [expandedBackupsAttemptId, setExpandedBackupsAttemptId] = useState<string | null>(null);

  const availableLibraryRoms = romLibrary.filter((r) => r.available && r.memoryProfile !== null);

  const handleSubmitLobby = async () => {
    const trimmedName = lobbyDisplayName.trim();
    if (!trimmedName) return;
    if (lobbyDialog === "create") {
      if (!lobbyRoomName.trim()) return;
      const ok = await onCreateSyncRoom({
        roomName: lobbyRoomName.trim(),
        displayName: trimmedName,
      });
      if (ok) {
        setLobbyRoomName("");
        setLobbyDialog("closed");
      }
    } else if (lobbyDialog === "join") {
      if (!lobbyRoomCode.trim()) return;
      const ok = await onJoinSyncRoom({
        roomCode: lobbyRoomCode.trim(),
        displayName: trimmedName,
      });
      if (ok) {
        setLobbyRoomCode("");
        setLobbyDialog("closed");
      }
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">
          Challenges &amp; Lobbies
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="default" onClick={() => setLobbyDialog("create")}>
            <Users className="h-3.5 w-3.5" />
            Create Soul Link
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setLobbyDialog("join")}>
            <Link2 className="h-3.5 w-3.5" />
            Join Code
          </Button>
          <Button size="sm" variant="outline" onClick={() => setSoloDialogOpen(true)}>
            <Plus className="h-3.5 w-3.5" />
            New Solo
          </Button>
        </div>
      </div>

      {unlinkedRooms.length > 0 && (
        <section className="rounded-lg border border-border bg-surface p-3.5">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
            Open Lobbies
          </div>
          <div className="space-y-2">
            {unlinkedRooms.map((room) => {
              const activeCount = room.projected.members.filter((m) => m.leftAtMs === null).length;
              return (
                <div
                  key={room.roomId}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-bg/70 px-3 py-2 text-[13px]"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <GameCover gameId={room.setup.gameId} size="sm" />
                    <span className="truncate font-semibold text-fg">{room.roomName}</span>
                    <span className="font-mono text-xs text-fg-muted">{room.roomCode}</span>
                    <span className="text-xs text-fg-subtle">
                      {room.phase === "closed"
                        ? "Closed"
                        : room.phase === "lobby"
                          ? `${activeCount} player${activeCount === 1 ? "" : "s"}`
                          : `Provisioning Run #${room.activeRunNumber}`}
                    </span>
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => onOpenRoom(room)}>
                    Open Lobby
                  </Button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {challenges.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border bg-surface/40 px-6 py-14 text-center">
          <p className="text-[15px] font-medium text-fg">No challenges yet</p>
          <p className="mx-auto mt-1.5 max-w-sm text-[13px] text-fg-muted">
            Use the buttons above to create a Soul Link lobby, join by invite code, or start a solo
            Nuzlocke.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {challenges.map((ch) => {
            const room = syncRoomByChallengeId.get(ch.id);
            const totalKilled = ch.historyStats
              ? ch.historyStats.totalDirectDeaths + ch.historyStats.totalLinkedLosses
              : 0;

            return (
              <section key={ch.id} className="rounded-lg border border-border bg-surface p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <GameCover gameId={ch.gameId} size="md" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="truncate text-[15px] font-semibold text-fg">{ch.name}</h3>
                        <span className="text-xs text-fg-subtle">
                          {ch.mode === "soul_link" ? "Soul Link" : "Solo"}
                        </span>
                      </div>
                      {ch.historyStats && (
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-fg-muted">
                          <span>
                            {ch.historyStats.totalAttempts} run
                            {ch.historyStats.totalAttempts === 1 ? "" : "s"}
                          </span>
                          {ch.historyStats.bestBadgesReached !== null && (
                            <span className="font-mono tabular-nums">
                              Best {ch.historyStats.bestBadgesReached}/8
                            </span>
                          )}
                          <span
                            className={cn(
                              "font-mono tabular-nums",
                              totalKilled > 0 && "text-danger-fg/90",
                            )}
                          >
                            {totalKilled} killed
                          </span>
                          {ch.historyStats.totalWipes > 0 && (
                            <span className="text-warn-fg">
                              {ch.historyStats.totalWipes} wipe
                              {ch.historyStats.totalWipes === 1 ? "" : "s"}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {room && (
                      <Button size="sm" variant="secondary" onClick={() => onOpenRoom(room)}>
                        <Link2 className="h-3.5 w-3.5" />
                        <span className="font-mono">{room.roomCode}</span>
                      </Button>
                    )}

                    {!room && (
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void onCreateAttempt(ch.id, Boolean(ch.presetPath))}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        New Run
                      </Button>
                    )}

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="icon" variant="ghost" aria-label={`Actions for ${ch.name}`}>
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        {(!room || ch.mode === "solo") && (
                          <DropdownMenuItem
                            disabled={busy}
                            onSelect={() => onEditChallengeRules(ch.id)}
                          >
                            <ScrollText className="h-3.5 w-3.5 text-fg-muted" />
                            <span>Edit Rules</span>
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          disabled={
                            busy ||
                            Boolean(room) ||
                            (activeRunning && session?.challengeId === ch.id)
                          }
                          onSelect={() => setConfirmDeleteChallengeId(ch.id)}
                          className="text-danger-fg"
                        >
                          <Trash2 className="h-3.5 w-3.5 text-danger" />
                          <span>Delete Challenge</span>
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>

                {confirmDeleteChallengeId === ch.id && (
                  <div className="mt-3 flex items-center justify-between gap-2 rounded-md border border-danger-border bg-danger-surface px-3 py-2 text-xs text-danger-fg">
                    <span>Delete &ldquo;{ch.name}&rdquo; and its local attempt files?</span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="xs"
                        variant="destructive"
                        disabled={busy}
                        onClick={() => {
                          setConfirmDeleteChallengeId(null);
                          void onDeleteChallenge(ch.id);
                        }}
                      >
                        Confirm Delete
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => setConfirmDeleteChallengeId(null)}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}

                <div className="mt-3 space-y-1.5">
                  {ch.attempts.map((att) => {
                    const isThisRunning = session?.attemptId === att.id && activeRunning;
                    const backupsExpanded = expandedBackupsAttemptId === att.id;
                    const attKilled = att.summary
                      ? att.summary.directDeaths + att.summary.linkedLosses
                      : 0;

                    return (
                      <div key={att.id} className="rounded-md bg-bg/70 px-3 py-2 text-[13px]">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="font-mono font-semibold text-fg tabular-nums">
                              Run #{att.attemptNumber}
                            </span>

                            {att.summary && (
                              <div className="flex items-center gap-2.5 text-xs text-fg-muted">
                                {att.summary.badgesReached !== null && (
                                  <span className="font-mono tabular-nums text-fg">
                                    {att.summary.badgesReached}/8 badges
                                  </span>
                                )}
                                {att.summary.caughtCount > 0 && (
                                  <span>{att.summary.caughtCount} caught</span>
                                )}
                                {attKilled > 0 && (
                                  <span className="text-danger-fg">{attKilled} killed</span>
                                )}
                              </div>
                            )}

                            {att.latestCheckpointAtMs && (
                              <span className="hidden text-xs text-fg-subtle sm:inline">
                                Saved {formatTime(att.latestCheckpointAtMs)}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <Select
                              aria-label={`Attempt #${att.attemptNumber} status`}
                              value={att.status}
                              disabled={busy}
                              className="h-7 px-2 text-xs text-fg-muted"
                              onChange={(e) => {
                                const v = e.target.value;
                                const nextStatus: AttemptStatus =
                                  v === "completed" || v === "failed" ? v : "active";
                                void onSetAttemptStatus(att.id, nextStatus);
                              }}
                            >
                              <option value="active">Active</option>
                              <option value="completed">Completed</option>
                              <option value="failed">Failed</option>
                            </Select>

                            {att.latestCheckpointPath && (
                              <Button
                                size="sm"
                                variant={backupsExpanded ? "secondary" : "ghost"}
                                disabled={busy}
                                onClick={() =>
                                  setExpandedBackupsAttemptId((prev) =>
                                    prev === att.id ? null : att.id,
                                  )
                                }
                              >
                                <Archive className="h-3.5 w-3.5" />
                                Backups
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() =>
                                void onInspectAttempt(
                                  att.id,
                                  `${ch.name} · Run #${att.attemptNumber}`,
                                )
                              }
                            >
                              <History className="h-3.5 w-3.5" />
                              Log
                            </Button>
                            <Button
                              size="sm"
                              variant={isThisRunning ? "secondary" : "default"}
                              disabled={busy || activeRunning || !canLaunchBizhawk}
                              onClick={() => void onLaunchAttempt(att.id)}
                            >
                              <Play className="h-3.5 w-3.5" />
                              {isThisRunning
                                ? "Running"
                                : att.latestCheckpointPath
                                  ? "Continue"
                                  : "Play"}
                            </Button>
                          </div>
                        </div>

                        {backupsExpanded && (
                          <div className="mt-2.5">
                            <CheckpointBackupsPanel
                              attemptId={att.id}
                              isRunningAttempt={isThisRunning}
                              isConnected={isThisRunning && session.state === "connected"}
                              canLaunch={!activeRunning && canLaunchBizhawk}
                              busy={busy}
                              refreshKey={`${att.latestCheckpointPath ?? ""}:${att.latestCheckpointAtMs ?? ""}`}
                              settings={settings}
                              onList={onListAttemptCheckpoints}
                              onRestore={onRestoreAttemptCheckpoint}
                              onRestoreAndLaunch={
                                isThisRunning ? undefined : onRestoreAndLaunchCheckpoint
                              }
                              onDelete={onDeleteAttemptCheckpoint}
                              onClose={() => setExpandedBackupsAttemptId(null)}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      <Dialog
        open={lobbyDialog !== "closed"}
        onOpenChange={(open) => {
          if (!open) setLobbyDialog("closed");
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-[15px]">
              {lobbyDialog === "create" ? "Create Soul Link Lobby" : "Join Soul Link Lobby"}
            </DialogTitle>
            <DialogDescription className="text-xs">
              {lobbyDialog === "create"
                ? "Pick a room name and invite friends with the generated code."
                : "Enter the invite code shared by your Soul Link host."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5 p-4 text-[13px]">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-muted">Your Name</label>
              <Input
                value={lobbyDisplayName}
                onChange={(e) => setLobbyDisplayName(e.target.value)}
                placeholder="Player name"
                className="text-[13px]"
              />
            </div>
            {lobbyDialog === "create" ? (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-fg-muted">Room Name</label>
                <Input
                  value={lobbyRoomName}
                  onChange={(e) => setLobbyRoomName(e.target.value)}
                  placeholder="e.g. Platinum Duo"
                  className="text-[13px]"
                />
              </div>
            ) : (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-fg-muted">Invite Code</label>
                <Input
                  value={lobbyRoomCode}
                  onChange={(e) => setLobbyRoomCode(e.target.value)}
                  placeholder="K7P9M-2XQ4V"
                  className="font-mono text-[13px] uppercase"
                />
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button variant="ghost" onClick={() => setLobbyDialog("closed")}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={
                  busy ||
                  !lobbyDisplayName.trim() ||
                  (lobbyDialog === "create" ? !lobbyRoomName.trim() : !lobbyRoomCode.trim())
                }
                onClick={() => void handleSubmitLobby()}
              >
                {lobbyDialog === "create" ? "Create Lobby" : "Join Lobby"}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={soloDialogOpen} onOpenChange={setSoloDialogOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-[15px]">New Solo Challenge</DialogTitle>
            <DialogDescription className="text-xs">
              Select a ROM from your library and configure optional randomization and rules.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3.5 p-4 text-[13px]">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-muted">Challenge Name</label>
              <Input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="e.g. Platinum Hardcore"
                className="text-[13px]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-fg-muted">Base ROM</label>
              <div className="flex items-center gap-2">
                <Select
                  aria-label="Select ROM from library"
                  value={selectedLibraryRomId}
                  onChange={(e) => onSelectLibraryRom(e.target.value)}
                  className="flex-1 text-[13px]"
                >
                  <option value="">
                    {availableLibraryRoms.length > 0
                      ? "Choose ROM from Library…"
                      : "No ROMs in Library yet"}
                  </option>
                  {availableLibraryRoms.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {formatGameDisplayName(entry.gameId, entry.language)} [{entry.gameCode}]
                    </option>
                  ))}
                </Select>
                <Button
                  size="default"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => void onAddAndSelectRomForChallenge()}
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  Add ROM
                </Button>
              </div>
              {selectedLibraryRom && (
                <div className="mt-2 flex items-center gap-3 rounded-md border border-border bg-bg/70 px-3 py-2">
                  <GameCover gameId={selectedLibraryRom.gameId} size="sm" />
                  <div className="min-w-0">
                    <div className="font-semibold text-fg">
                      {formatGameDisplayName(
                        selectedLibraryRom.gameId,
                        selectedLibraryRom.language,
                      )}
                    </div>
                    <div className="font-mono text-xs text-fg-subtle">
                      {selectedLibraryRom.gameCode} · Rev {selectedLibraryRom.revision} ·{" "}
                      {selectedLibraryRom.system.toUpperCase()}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => void onPickPreset()}>
                .rnqs Preset (Optional)
              </Button>
              <Button size="sm" variant="outline" onClick={onOpenNewRules}>
                <ScrollText className="h-3.5 w-3.5" />
                Configure Rules
              </Button>
            </div>

            {newPresetPath && (
              <div className="space-y-2 rounded-md bg-bg/70 px-3 py-2">
                <div className="truncate font-mono text-xs text-fg-muted">{newPresetPath}</div>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-fg">
                  <Checkbox
                    checked={randomizeFirst}
                    onCheckedChange={(checked) => setRandomizeFirst(checked === true)}
                  />
                  Randomize Run #1 with preset
                </label>
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-border pt-3">
              <Button variant="ghost" onClick={() => setSoloDialogOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={!selectedLibraryRom || !newName.trim() || busy}
                onClick={() => {
                  void onCreateChallenge().then(() => {
                    setSoloDialogOpen(false);
                  });
                }}
              >
                Create Challenge
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
