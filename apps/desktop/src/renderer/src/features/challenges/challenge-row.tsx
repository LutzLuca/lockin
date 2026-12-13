import type {
  AttemptCheckpointRecord,
  AttemptStatus,
  LiveSessionStatus,
  SoulLinkRoomSnapshot,
  ToolSettings,
} from "@lockin/domain";
import {
  Archive,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  History,
  Play,
  Plus,
  ScrollText,
  Trash2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { GameCover } from "../../components/game-cover.tsx";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";
import { CheckpointBackupsPanel } from "../tools/checkpoint-backups-panel.tsx";
import {
  buildAttemptInspectLabel,
  buildCheckpointRefreshKey,
  projectRunHistory,
  type ChallengeAttemptRowModel,
  type ChallengeRowModel,
  type ChallengeStatusTone,
  type ReturnTarget,
} from "./challenges-view-model.ts";

function formatCheckpointTime(ms: number): string {
  const date = new Date(ms);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return date.toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });
}

const STATUS_TONE_CLASS: Readonly<Record<ChallengeStatusTone, string>> = {
  ok: "text-ok-fg",
  info: "text-info-fg",
  warn: "text-warn-fg",
  danger: "text-danger-fg",
  muted: "text-fg-muted",
};

export function ChallengeRow({
  row,
  session,
  activeRunning,
  canLaunchBizhawk,
  settings,
  busy,
  onDeleteChallenge,
  onEditChallengeRules,
  onCreateAttempt,
  onSetAttemptStatus,
  onInspectAttempt,
  onLaunchAttempt,
  onOpenRoom,
  onReturnToLive,
  onListAttemptCheckpoints,
  onRestoreAttemptCheckpoint,
  onRestoreAndLaunchCheckpoint,
  onDeleteAttemptCheckpoint,
}: {
  readonly row: ChallengeRowModel;
  readonly session: LiveSessionStatus | null;
  readonly activeRunning: boolean;
  readonly canLaunchBizhawk: boolean;
  readonly settings: ToolSettings;
  readonly busy: boolean;
  readonly onDeleteChallenge: (challengeId: string) => Promise<boolean>;
  readonly onEditChallengeRules: (challengeId: string) => void;
  readonly onCreateAttempt: (challengeId: string, randomize: boolean) => Promise<boolean>;
  readonly onSetAttemptStatus: (attemptId: string, status: AttemptStatus) => Promise<boolean>;
  readonly onInspectAttempt: (attemptId: string, label: string) => Promise<void>;
  readonly onLaunchAttempt: (attemptId: string) => Promise<boolean>;
  readonly onOpenRoom: (room: SoulLinkRoomSnapshot) => void;
  readonly onReturnToLive?: (() => void) | undefined;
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
  const { challenge, room, primaryAction, statusCue } = row;

  const handleReturn = (attemptId: string, attemptNumber: number, target: ReturnTarget) => {
    switch (target) {
      case "live":
        onReturnToLive?.();
        return;
      case "room":
        if (room) {
          onOpenRoom(room);
        }
        return;
      case "tracker":
        void onInspectAttempt(attemptId, buildAttemptInspectLabel(challenge.name, attemptNumber));
        return;
    }
  };

  const handlePrimaryAction = () => {
    switch (primaryAction.kind) {
      case "return":
        if (row.currentAttempt) {
          handleReturn(
            primaryAction.attemptId,
            row.currentAttempt.attempt.attemptNumber,
            primaryAction.target,
          );
        }
        return;
      case "launching":
        return;
      case "room":
        onOpenRoom(primaryAction.room);
        return;
      case "continue":
      case "play":
        void onLaunchAttempt(primaryAction.attemptId);
        return;
      case "new_run":
        void createRun();
        return;
    }
  };

  const primaryDisabled = busy || primaryAction.disabled;
  const [manageOpen, setManageOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [page, setPage] = useState(0);
  const history = projectRunHistory(row.attempts, page);
  const [panel, setPanel] = useState<"delete" | { backups: string } | null>(null);
  const backupRun =
    panel !== null && typeof panel === "object"
      ? row.attempts.find((r) => r.attempt.id === panel.backups)
      : undefined;
  const inspect = (item: ChallengeAttemptRowModel) => {
    setPanel(null);
    void onInspectAttempt(
      item.attempt.id,
      buildAttemptInspectLabel(challenge.name, item.attempt.attemptNumber),
    );
  };
  const openBackups = (item: ChallengeAttemptRowModel) => setPanel({ backups: item.attempt.id });
  const runActions = (item: ChallengeAttemptRowModel) => (
    <>
      <DropdownMenuItem disabled={busy} onSelect={() => inspect(item)}>
        <History />
        View log
      </DropdownMenuItem>
      {item.hasBackups && (
        <DropdownMenuItem disabled={busy} onSelect={() => openBackups(item)}>
          <Archive />
          Backups
        </DropdownMenuItem>
      )}
    </>
  );
  async function createRun() {
    if (await onCreateAttempt(challenge.id, Boolean(challenge.presetPath))) setPage(0);
  }
  const showNewRunInManage = row.canCreateAttempt && primaryAction.kind !== "new_run";
  const hasChallengeActions =
    Boolean(row.canOpenRoom && room) || showNewRunInManage || row.canEditRules;

  const manageMenu = (
    <>
      {row.currentAttempt && (
        <>
          <DropdownMenuLabel>{row.runLabel}</DropdownMenuLabel>
          {runActions(row.currentAttempt)}
          {(hasChallengeActions || row.canDeleteChallenge) && <DropdownMenuSeparator />}
        </>
      )}
      {hasChallengeActions && (
        <>
          <DropdownMenuLabel>Challenge</DropdownMenuLabel>
          {row.canOpenRoom && room && (
            <DropdownMenuItem onSelect={() => onOpenRoom(room)}>
              <ArrowUpRight className="text-fg-muted" />
              Open room
            </DropdownMenuItem>
          )}
          {showNewRunInManage && (
            <DropdownMenuItem disabled={busy} onSelect={() => void createRun()}>
              <Plus className="text-fg-muted" />
              New run
            </DropdownMenuItem>
          )}
          {row.canEditRules && (
            <DropdownMenuItem
              disabled={busy}
              onSelect={() => {
                setPanel(null);
                onEditChallengeRules(challenge.id);
              }}
            >
              <ScrollText className="text-fg-muted" />
              Edit rules
            </DropdownMenuItem>
          )}
        </>
      )}
      {row.canDeleteChallenge && (
        <>
          {hasChallengeActions && <DropdownMenuSeparator />}
          <DropdownMenuItem
            className="text-danger-fg"
            disabled={busy}
            onSelect={() => setPanel("delete")}
          >
            <Trash2 className="text-danger" />
            Delete challenge
          </DropdownMenuItem>
        </>
      )}
    </>
  );

  return (
    <section
      className={cn(
        "rounded-xl border transition-colors",
        expanded ? "border-border/70 bg-surface" : "border-transparent hover:bg-surface/65",
      )}
    >
      <div
        onContextMenu={(event) => {
          event.preventDefault();
          setManageOpen(true);
        }}
        className="flex items-center gap-3 px-4 py-3.5"
      >
        <button
          type="button"
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-3.5 rounded-lg text-left focus-visible:ring-1 focus-visible:ring-border-strong focus-visible:outline-none"
          aria-expanded={expanded}
          onClick={() => {
            setExpanded(!expanded);
            setPage(0);
          }}
          title={expanded ? "Collapse runs" : "Show recent runs"}
        >
          <GameCover gameId={challenge.gameId} size="lg" />
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2">
              <span className="truncate text-[16px] font-semibold text-fg">{challenge.name}</span>
              {statusCue && (
                <span
                  className={cn("shrink-0 text-xs font-medium", STATUS_TONE_CLASS[statusCue.tone])}
                >
                  {statusCue.label}
                </span>
              )}
              <ChevronDown
                className={cn(
                  "size-4 shrink-0 text-fg-subtle transition-transform",
                  expanded && "rotate-180 text-fg",
                )}
              />
            </span>
            <span className="mt-1 flex gap-x-4 text-[13px] text-fg-muted tabular-nums">
              <span className={challenge.mode === "soul_link" ? "text-info-fg" : "text-shiny-fg"}>
                {row.modeLabel}
              </span>
              <span>{row.runLabel ?? "No runs yet"}</span>
              {row.badgeProgressLabel && <span>{row.badgeProgressLabel}</span>}
            </span>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            size="default"
            className="min-w-[106px] disabled:bg-surface-3 disabled:text-fg-muted disabled:opacity-75 [&_svg]:size-4"
            variant={primaryAction.emphasis === "primary" ? "default" : "secondary"}
            disabled={primaryDisabled}
            title={primaryAction.title ?? undefined}
            onClick={handlePrimaryAction}
          >
            {primaryAction.kind === "continue" || primaryAction.kind === "play" ? (
              <Play />
            ) : primaryAction.kind === "return" || primaryAction.kind === "room" ? (
              <ArrowUpRight />
            ) : primaryAction.kind === "new_run" ? (
              <Plus />
            ) : null}
            {primaryAction.label}
          </Button>
          <DropdownMenu open={manageOpen} onOpenChange={setManageOpen}>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="default"
                aria-label={`Actions for ${challenge.name}`}
                className="px-2.5 text-fg-muted hover:text-fg data-[state=open]:bg-surface-2 data-[state=open]:text-fg"
              >
                Manage
                <ChevronDown
                  className={cn("size-3.5 transition-transform", manageOpen && "rotate-180")}
                />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent className="[&_svg]:size-4">{manageMenu}</DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      {expanded && (
        <div className="px-4 pt-1 pb-3">
          <div className="flex items-center justify-between gap-4 px-3 py-1.5 text-xs text-fg-muted">
            <h3 className="font-semibold tracking-wide uppercase">
              {history.page === 0 ? "Recent runs" : "Earlier runs"}
            </h3>
            <div className="flex items-center gap-3">
              {showNewRunInManage && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void createRun()}
                  className="inline-flex cursor-pointer items-center gap-1 font-medium text-fg-muted transition-colors hover:text-fg disabled:cursor-default disabled:opacity-40"
                >
                  <Plus className="size-3.5" />
                  New run
                </button>
              )}
              {history.pages > 1 && (
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-1 font-medium text-fg-muted hover:text-fg disabled:cursor-default disabled:opacity-40"
                    disabled={history.page === 0}
                    onClick={() => setPage(history.page - 1)}
                  >
                    <ChevronLeft className="size-3.5" />
                    Newer
                  </button>
                  <span className="tabular-nums">
                    {history.page + 1} / {history.pages}
                  </span>
                  <button
                    type="button"
                    className="inline-flex cursor-pointer items-center gap-1 font-medium text-fg-muted hover:text-fg disabled:cursor-default disabled:opacity-40"
                    disabled={history.page + 1 >= history.pages}
                    onClick={() => setPage(history.page + 1)}
                  >
                    Older
                    <ChevronRight className="size-3.5" />
                  </button>
                </div>
              )}
            </div>
          </div>
          {history.runs.length === 0 ? (
            <p className="px-3 py-2 text-sm text-fg-muted">No runs yet.</p>
          ) : (
            <div className="mt-0.5 space-y-0.5">
              {history.runs.map((item) => {
                const { attempt } = item;
                return (
                  <RunHistoryRow
                    key={attempt.id}
                    item={item}
                    busy={busy}
                    onPlay={() => {
                      if (item.actionKind === "return" && item.returnTarget)
                        handleReturn(attempt.id, attempt.attemptNumber, item.returnTarget);
                      else if (item.actionKind === "play" || item.actionKind === "continue")
                        void onLaunchAttempt(attempt.id);
                    }}
                    menu={
                      <>
                        {runActions(item)}
                        <DropdownMenuSeparator />
                        <DropdownMenuLabel>Run status</DropdownMenuLabel>
                        {(["active", "completed", "failed"] as const).map((status) => (
                          <DropdownMenuItem
                            key={status}
                            disabled={busy || status === attempt.status}
                            onSelect={() => void onSetAttemptStatus(attempt.id, status)}
                          >
                            <Check className={status === attempt.status ? "" : "invisible"} />
                            <span className="capitalize">{status}</span>
                          </DropdownMenuItem>
                        ))}
                      </>
                    }
                  />
                );
              })}
            </div>
          )}
        </div>
      )}
      <Dialog
        open={panel === "delete" || Boolean(backupRun)}
        onOpenChange={(open) => {
          if (!open) setPanel(null);
        }}
      >
        {(panel === "delete" || backupRun) && (
          <DialogContent
            className={cn(
              "gap-5 p-6",
              panel === "delete"
                ? "max-w-md"
                : "top-[15vh] max-h-[76vh] max-w-[42rem] translate-y-0",
            )}
          >
            <div className="flex shrink-0 items-center gap-3 pr-7">
              <GameCover gameId={challenge.gameId} size="md" />
              <div className="min-w-0 flex-1">
                <DialogTitle className="truncate text-lg">{challenge.name}</DialogTitle>
                <DialogDescription>
                  {panel === "delete"
                    ? "Delete challenge"
                    : `Run ${backupRun?.attempt.attemptNumber ?? ""} backups`}
                </DialogDescription>
              </div>
            </div>
            {panel === "delete" ? (
              <>
                <p className="text-sm">
                  Delete this challenge and all its local run files? This cannot be undone.
                </p>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setPanel(null)}>
                    Cancel
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={busy || !row.canDeleteChallenge}
                    onClick={() => void onDeleteChallenge(challenge.id)}
                  >
                    Delete challenge
                  </Button>
                </div>
              </>
            ) : backupRun ? (
              <div className="min-h-0 overflow-y-auto">
                <CheckpointBackupsPanel
                  key={backupRun.attempt.id}
                  attemptId={backupRun.attempt.id}
                  isRunningAttempt={backupRun.isRunning}
                  isConnected={backupRun.isRunning && session?.state === "connected"}
                  canLaunch={!activeRunning && canLaunchBizhawk}
                  busy={busy}
                  refreshKey={buildCheckpointRefreshKey(backupRun.attempt)}
                  settings={settings}
                  onList={onListAttemptCheckpoints}
                  onRestore={onRestoreAttemptCheckpoint}
                  onRestoreAndLaunch={
                    backupRun.isRunning ? undefined : onRestoreAndLaunchCheckpoint
                  }
                  onDelete={onDeleteAttemptCheckpoint}
                />
              </div>
            ) : null}
          </DialogContent>
        )}
      </Dialog>
    </section>
  );
}

export function RunHistoryRow({
  item,
  busy,
  menu,
  onPlay,
}: {
  readonly item: ChallengeAttemptRowModel;
  readonly busy: boolean;
  readonly menu: ReactNode;
  readonly onPlay: () => void;
}) {
  const { attempt } = item;
  const saved = attempt.latestCheckpointAtMs;
  const [open, setOpen] = useState(false);
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger
        type="button"
        aria-label={`Actions for Run ${attempt.attemptNumber}`}
        onContextMenu={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
        className="flex h-10 w-full cursor-pointer items-center gap-4 rounded-lg px-3 text-left text-[13px] text-fg-muted tabular-nums transition-colors hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-none data-[state=open]:bg-surface-2"
      >
        <span className="w-16 shrink-0 text-sm font-medium text-fg">
          Run {attempt.attemptNumber}
        </span>
        {item.isRunning ? (
          <span className="font-medium text-ok-fg">Live</span>
        ) : (
          attempt.status !== "active" && (
            <span
              className={cn(
                "font-medium capitalize",
                attempt.status === "failed" ? "text-danger-fg" : "text-ok-fg",
              )}
            >
              {attempt.status}
            </span>
          )
        )}
        <span className="ml-auto">
          {saved !== null && saved > 0 && (
            <time dateTime={new Date(saved).toISOString()} title={new Date(saved).toLocaleString()}>
              Saved {formatCheckpointTime(saved)}
            </time>
          )}
        </span>
        <ChevronDown
          className={cn("size-4 text-fg-subtle transition-transform", open && "rotate-180 text-fg")}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="[&_svg]:size-4">
        <DropdownMenuLabel>Run {attempt.attemptNumber}</DropdownMenuLabel>
        <DropdownMenuItem
          disabled={busy || item.actionDisabled}
          title={item.actionTitle ?? undefined}
          onSelect={onPlay}
        >
          {item.actionKind === "return" ? <ArrowUpRight /> : <Play />}
          {item.actionLabel}
        </DropdownMenuItem>
        {menu}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
