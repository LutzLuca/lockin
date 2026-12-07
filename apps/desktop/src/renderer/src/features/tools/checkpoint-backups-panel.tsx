import type { AttemptCheckpointRecord, ToolSettings } from "@lockin/domain";
import { useCallback, useEffect, useState } from "react";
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
  readonly onClose?: () => void;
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
    ? date.toLocaleTimeString()
    : `${date.toLocaleDateString()} ${date.toLocaleTimeString()}`;
}

function summarizeAutoPolicy(settings: ToolSettings): string {
  if (!settings.autoCheckpointEnabled) return "Auto-checkpoints off";
  const triggers: string[] = [];
  if (settings.autoCheckpointIntervalMinutes > 0) {
    triggers.push(`every ${settings.autoCheckpointIntervalMinutes}m`);
  }
  if (settings.autoCheckpointOnMilestones) triggers.push("milestones");
  if (triggers.length === 0) return "Auto-checkpoints enabled (no triggers selected)";
  return `Auto-checkpoints: ${triggers.join(" + ")} · keeping last ${settings.autoCheckpointMaxCount}`;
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
  onClose,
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
    <div className="rounded-md border border-border bg-bg p-3 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {!loading && checkpoints.length > 0 && (
            <span className="text-xs font-medium text-fg-muted">
              {manualCount} manual · {autoCount} auto
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-fg-subtle">{summarizeAutoPolicy(settings)}</span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded border border-border-strong bg-surface px-2 py-0.5 text-[11px] text-fg-muted hover:bg-surface-2"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      {loadError && <p className="mt-2 text-rose-300">{loadError}</p>}

      {confirmWipeRollback && (
        <div className="mt-2 rounded-md border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-100">
          <p className="font-medium">{WIPE_RESET_CONFIRMATION_MESSAGE}</p>
          <div className="mt-2 flex items-center justify-end gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmWipeRollback(null)}
              className="rounded border border-border-strong bg-surface px-2 py-0.5 text-[11px] text-fg-muted hover:text-white disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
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
              className="rounded bg-amber-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-amber-500 disabled:opacity-40"
            >
              {confirmWipeRollback.kind === "delete"
                ? "Confirm Delete & Rollback"
                : confirmWipeRollback.launch
                  ? "Confirm & Play"
                  : "Confirm Rollback"}
            </button>
          </div>
        </div>
      )}

      {loading && checkpoints.length === 0 ? (
        <p className="mt-2 text-fg-subtle">Loading checkpoints...</p>
      ) : checkpoints.length === 0 ? (
        <p className="mt-2 text-fg-subtle">No saved checkpoints yet for this attempt.</p>
      ) : (
        <div className="mt-2 flex max-h-56 flex-col gap-1.5 overflow-y-auto pr-0.5">
          {checkpoints.map((cp) => {
            const sizeText = formatBytes(cp.fileSizeBytes);
            return (
              <div
                key={cp.id}
                className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5 ${
                  cp.isLatest
                    ? "border-emerald-500/35 bg-emerald-950/15"
                    : "border-border bg-surface"
                }`}
              >
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                      cp.kind === "auto"
                        ? "bg-cyan-500/15 text-cyan-300"
                        : "bg-indigo-500/15 text-indigo-200"
                    }`}
                  >
                    {cp.kind === "auto" ? "Auto" : "Manual"}
                  </span>
                  <span className="font-medium text-fg">
                    {cp.label ?? (cp.kind === "auto" ? "Auto" : "Manual")}
                  </span>
                  {cp.isLatest && (
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                      Active
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-fg-muted">
                    {formatTimestamp(cp.createdAtMs)}
                  </span>
                  {sizeText && (
                    <span className="font-mono text-[11px] text-fg-subtle">{sizeText}</span>
                  )}
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  {isRunningAttempt ? (
                    <button
                      type="button"
                      disabled={busy || !isConnected}
                      title={
                        isConnected
                          ? "Load this checkpoint into the running BizHawk session"
                          : "BizHawk bridge is not connected"
                      }
                      onClick={() => {
                        requestRestore(cp, false);
                      }}
                      className="rounded border border-emerald-500/40 bg-emerald-950/40 px-2 py-0.5 text-[11px] font-medium text-emerald-200 hover:bg-emerald-900/50 disabled:opacity-40"
                    >
                      Load Now
                    </button>
                  ) : (
                    <>
                      {!cp.isLatest && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            requestRestore(cp, false);
                          }}
                          className="rounded border border-border-strong bg-surface-2 px-2 py-0.5 text-[11px] font-medium text-fg hover:bg-surface-3 disabled:opacity-40"
                        >
                          Set Active
                        </button>
                      )}
                      {onRestoreAndLaunch && (
                        <button
                          type="button"
                          disabled={busy || !canLaunch}
                          onClick={() => {
                            requestRestore(cp, true);
                          }}
                          className="rounded bg-emerald-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                        >
                          Play from Here
                        </button>
                      )}
                    </>
                  )}
                  {confirmDeleteId === cp.id ? (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setConfirmDeleteId(null);
                          executeDelete(cp, false);
                        }}
                        className="rounded bg-rose-600 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-rose-500 disabled:opacity-40"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(null)}
                        className="rounded border border-border-strong bg-surface px-1.5 py-0.5 text-[11px] text-fg-muted hover:text-white disabled:opacity-40"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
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
                      className="rounded border border-border bg-surface px-2 py-0.5 text-[11px] text-fg-muted hover:text-rose-300 disabled:opacity-40"
                    >
                      Delete
                    </button>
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
