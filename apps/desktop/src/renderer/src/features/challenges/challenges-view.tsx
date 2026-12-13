import type {
  AttemptCheckpointRecord,
  AttemptStatus,
  ChallengeWithAttempts,
  CreateChallengeInput,
  ImportedRnqsPreset,
  LiveSessionStatus,
  RandomizerPresetRecord,
  RomLibraryEntry,
  RulePresetRecord,
  SaveRandomizerPresetInput,
  SaveRulePresetInput,
  SoulLinkRoomSnapshot,
  ToolSettings,
} from "@lockin/domain";
import {
  Archive,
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
import { GameCover } from "../../components/game-cover.tsx";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import { Input, Select } from "../../components/ui/input.tsx";
import { CheckpointBackupsPanel } from "../tools/checkpoint-backups-panel.tsx";
import { NewSoloChallengeDialog } from "./new-solo-challenge-dialog.tsx";

function formatTime(ms: number | null): string {
  if (ms === null || ms <= 0) return "Never";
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
  rulePresets,
  randomizerPresets,
  session,
  activeRunning,
  canLaunchBizhawk,
  randomizerReady = true,
  initialSoloDialogOpen = false,
  initialSoloRomId = "",
  initialRandomizerModalOpen = false,
  initialRandomizerPresetId = "",
  settings,
  busy,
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
  readonly randomizerReady?: boolean;
  readonly initialSoloDialogOpen?: boolean;
  readonly initialSoloRomId?: string;
  readonly initialRandomizerModalOpen?: boolean;
  readonly initialRandomizerPresetId?: string;
  readonly settings: ToolSettings;
  readonly busy: boolean;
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
  const [confirmDeleteChallengeId, setConfirmDeleteChallengeId] = useState<string | null>(null);
  const [expandedBackupsAttemptId, setExpandedBackupsAttemptId] = useState<string | null>(null);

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
                    const activeRoom = room?.phase === "active" ? room : null;
                    const activeRoomBoundAttemptId =
                      activeRoom?.projected.members.find((m) => m.isLocal)?.boundAttemptId ?? null;
                    const isActiveRoomRun = Boolean(
                      activeRoom &&
                      activeRoomBoundAttemptId !== null &&
                      att.id === activeRoomBoundAttemptId,
                    );
                    const isAwaitingBinding = Boolean(
                      activeRoom &&
                      activeRoomBoundAttemptId === null &&
                      att.attemptNumber === activeRoom.activeRunNumber,
                    );
                    const isArchivedRoomRun = Boolean(
                      activeRoom && !isActiveRoomRun && !isAwaitingBinding,
                    );

                    return (
                      <div
                        key={att.id}
                        className={cn(
                          "rounded-md bg-bg/70 px-3 py-2 text-[13px]",
                          isActiveRoomRun && "ring-1 ring-border-strong",
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="font-mono font-semibold text-fg tabular-nums">
                              Run #{att.attemptNumber}
                            </span>

                            {isActiveRoomRun && (
                              <span className="rounded border border-ok-border bg-ok-surface px-1.5 py-0.5 text-[11px] font-medium text-ok-fg">
                                Active room run
                              </span>
                            )}
                            {isAwaitingBinding && (
                              <span className="rounded border border-info-border bg-info-surface px-1.5 py-0.5 text-[11px] font-medium text-info-fg">
                                Awaiting sync
                              </span>
                            )}
                            {isArchivedRoomRun && (
                              <span className="text-xs text-fg-subtle">Past run · Not synced</span>
                            )}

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

                            {att.latestCheckpointAtMs !== null && att.latestCheckpointAtMs > 0 && (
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
                              variant={
                                isThisRunning || isAwaitingBinding
                                  ? "secondary"
                                  : isArchivedRoomRun
                                    ? "ghost"
                                    : "default"
                              }
                              title={
                                isAwaitingBinding
                                  ? "Waiting for this run to finish binding with the Soul Link room."
                                  : isArchivedRoomRun && activeRoom
                                    ? `Past run. Live Soul Link sync is only active on Run #${activeRoom.activeRunNumber}.`
                                    : undefined
                              }
                              disabled={
                                busy || activeRunning || !canLaunchBizhawk || isAwaitingBinding
                              }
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
                              refreshKey={`${att.latestCheckpointPath ?? ""}:${att.latestCheckpointAtMs ?? ""}:${att.latestCheckpointEventSeq}:${att.status}:${att.summary?.wipeCount ?? 0}`}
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
