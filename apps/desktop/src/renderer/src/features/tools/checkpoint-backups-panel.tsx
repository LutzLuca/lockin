import type { AttemptCheckpointRecord, ToolSettings } from "@lockin/domain";
import { useCallback, useEffect, useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { WIPE_RESET_CONFIRMATION_MESSAGE } from "../tracker/tracker-helpers.ts";

interface CheckpointBackupsPanelProps {
  readonly attemptId: string;
  readonly isRunningAttempt: boolean;
  readonly isConnected: boolean;
  readonly canLaunch: boolean;
  readonly busy: boolean;
  readonly refreshKey: string | null;
  readonly settings: ToolSettings;
  readonly onList: (attemptId: string) => Promise<readonly AttemptCheckpointRecord[]>;
  readonly onRestore: (
    attemptId: string,
    checkpointId: string,
    confirmWipeRollback?: boolean,
  ) => Promise<boolean>;
  readonly onRestoreAndLaunch?:
    | ((attemptId: string, checkpointId: string, confirmWipeRollback?: boolean) => Promise<boolean>)
    | undefined;
  readonly onDelete: (
    attemptId: string,
    checkpointId: string,
    confirmWipeRollback?: boolean,
  ) => Promise<boolean>;
}

function formatBytes(bytes: number): string {
  if (bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function formatTimestamp(ms: number): string {
  const date = new Date(ms);
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  return sameDay
    ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : `${date.toLocaleDateString([], { month: "short", day: "numeric" })} ${date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

function summarizeAutoPolicy(settings: ToolSettings): string {
  if (!settings.autoCheckpointEnabled) return "Auto-checkpoints off";
  const triggers: string[] = [];
  if (settings.autoCheckpointIntervalMinutes > 0) {
    triggers.push(`every ${settings.autoCheckpointIntervalMinutes}m`);
  }
  if (settings.autoCheckpointOnMilestones) triggers.push("milestones");
  if (triggers.length === 0) return "Auto-checkpoints enabled (no triggers selected)";
  return `Auto: ${triggers.join(" + ")}, keeping last ${settings.autoCheckpointMaxCount}`;
}

export function CheckpointBackupsPanel({
  attemptId,
  isRunningAttempt,
  isConnected,
  canLaunch,
  busy,
  refreshKey,
  settings,
  onList,
  onRestore,
  onRestoreAndLaunch,
  onDelete,
}: CheckpointBackupsPanelProps) {
  const [checkpoints, setCheckpoints] = useState<readonly AttemptCheckpointRecord[]>([]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmWipeRollback, setConfirmWipeRollback] = useState<
    | {
        readonly kind: "restore";
        readonly checkpoint: AttemptCheckpointRecord;
        readonly launch: boolean;
      }
    | {
        readonly kind: "delete";
        readonly checkpoint: AttemptCheckpointRecord;
      }
    | null
  >(null);
  const [reloadNonce, setReloadNonce] = useState(0);

  const requestKey = `${attemptId}:${refreshKey ?? ""}:${reloadNonce}`;

  useEffect(() => {
    let cancelled = false;
    void onList(attemptId)
      .then((list) => {
        if (cancelled) return;
        setCheckpoints(list);
        setLoadError(null);
        setLoadedKey(requestKey);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLoadError(err instanceof Error ? err.message : String(err));
        setLoadedKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [attemptId, onList, requestKey]);

  const loading = loadedKey !== requestKey;

  const triggerReload = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  const executeRestore = useCallback(
    (cp: AttemptCheckpointRecord, launch: boolean, confirmWipeRollbackFlag = false) => {
      if (launch && onRestoreAndLaunch) {
        void onRestoreAndLaunch(attemptId, cp.id, confirmWipeRollbackFlag);
        return;
      }
      void onRestore(attemptId, cp.id, confirmWipeRollbackFlag).then((ok) => {
        if (ok) triggerReload();
      });
    },
    [attemptId, onRestore, onRestoreAndLaunch, triggerReload],
  );

  const requestRestore = useCallback(
    (cp: AttemptCheckpointRecord, launch: boolean) => {
      if (cp.rewindsPastWipe) {
        setConfirmDeleteId(null);
        setConfirmWipeRollback({ kind: "restore", checkpoint: cp, launch });
        return;
      }
      executeRestore(cp, launch, false);
    },
    [executeRestore],
  );

  const executeDelete = useCallback(
    (cp: AttemptCheckpointRecord, confirmWipeRollbackFlag = false) => {
      void onDelete(attemptId, cp.id, confirmWipeRollbackFlag).then((ok) => {
        if (ok) triggerReload();
      });
    },
    [attemptId, onDelete, triggerReload],
  );

  const manualCount = checkpoints.filter((cp) => cp.kind === "manual").length;
  const autoCount = checkpoints.filter((cp) => cp.kind === "auto").length;

  return (
    <div className="space-y-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-fg-subtle">
        <div className="flex items-center gap-3 font-medium text-fg-muted">
          {!loading && checkpoints.length > 0 && (
            <>
              <span>{manualCount} manual</span>
              <span>{autoCount} auto</span>
            </>
          )}
        </div>
        <span>{summarizeAutoPolicy(settings)}</span>
      </div>

      {loadError && <p className="text-xs text-danger-fg">{loadError}</p>}

      {confirmWipeRollback && (
        <div className="rounded-md border border-warn-border bg-warn-surface px-3 py-2.5 text-xs text-warn-fg">
          <p className="font-medium">{WIPE_RESET_CONFIRMATION_MESSAGE}</p>
          <div className="mt-2.5 flex items-center justify-end gap-2">
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              onClick={() => setConfirmWipeRollback(null)}
            >
              Cancel
            </Button>
            <Button
              size="xs"
              variant="warn"
              disabled={busy}
              onClick={() => {
                const pending = confirmWipeRollback;
                setConfirmWipeRollback(null);
                if (pending.kind === "delete") {
                  executeDelete(pending.checkpoint, true);
                } else {
                  executeRestore(pending.checkpoint, pending.launch, true);
                }
              }}
            >
              {confirmWipeRollback.kind === "delete"
                ? "Confirm Delete & Rollback"
                : confirmWipeRollback.launch
                  ? "Confirm & Play"
                  : "Confirm Rollback"}
            </Button>
          </div>
        </div>
      )}

      {loading && checkpoints.length === 0 ? (
        <p className="py-4 text-center text-fg-subtle">Loading checkpoints…</p>
      ) : checkpoints.length === 0 ? (
        <p className="py-4 text-center text-fg-subtle">No saved checkpoints yet for this run.</p>
      ) : (
        <div className="flex max-h-72 flex-col gap-1.5 overflow-y-auto pr-0.5">
          {checkpoints.map((cp) => {
            const sizeText = formatBytes(cp.fileSizeBytes);
            return (
              <div
                key={cp.id}
                className={cn(
                  "flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2",
                  cp.isLatest ? "border-ok-border bg-ok-surface/40" : "border-border bg-bg/60",
                )}
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase",
                      cp.kind === "auto"
                        ? "bg-surface-3 text-fg-muted"
                        : "bg-info-surface text-info-fg",
                    )}
                  >
                    {cp.kind === "auto" ? "Auto" : "Manual"}
                  </span>
                  <span className="font-medium text-fg">
                    {cp.label ?? (cp.kind === "auto" ? "Auto" : "Manual")}
                  </span>
                  {cp.isLatest && (
                    <span className="text-[11px] font-medium text-ok-fg">Active</span>
                  )}
                  <span
                    className="font-mono text-[11px] text-fg-muted tabular-nums"
                    title={new Date(cp.createdAtMs).toLocaleString()}
                  >
                    {formatTimestamp(cp.createdAtMs)}
                  </span>
                  {sizeText && (
                    <span className="font-mono text-[11px] text-fg-subtle tabular-nums">
                      {sizeText}
                    </span>
                  )}
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  {isRunningAttempt ? (
                    <Button
                      size="xs"
                      variant="ok"
                      disabled={busy || !isConnected}
                      title={
                        isConnected
                          ? "Load this checkpoint into the running BizHawk session"
                          : "BizHawk bridge is not connected"
                      }
                      onClick={() => requestRestore(cp, false)}
                    >
                      Load Now
                    </Button>
                  ) : (
                    <>
                      {!cp.isLatest && (
                        <Button
                          size="xs"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => requestRestore(cp, false)}
                        >
                          Set Active
                        </Button>
                      )}
                      {onRestoreAndLaunch && (
                        <Button
                          size="xs"
                          variant="ok"
                          disabled={busy || !canLaunch}
                          onClick={() => requestRestore(cp, true)}
                        >
                          Play from Here
                        </Button>
                      )}
                    </>
                  )}
                  {confirmDeleteId === cp.id ? (
                    <>
                      <Button
                        size="xs"
                        variant="destructive"
                        disabled={busy}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          executeDelete(cp, false);
                        }}
                      >
                        Confirm
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(null)}
                      >
                        Cancel
                      </Button>
                    </>
                  ) : (
                    <Button
                      size="xs"
                      variant="ghost"
                      className="text-fg-muted hover:text-danger-fg"
                      disabled={busy}
                      onClick={() => {
                        if (cp.deleteRewindsPastWipe) {
                          setConfirmDeleteId(null);
                          setConfirmWipeRollback({ kind: "delete", checkpoint: cp });
                        } else {
                          setConfirmWipeRollback(null);
                          setConfirmDeleteId(cp.id);
                        }
                      }}
                    >
                      Delete
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
