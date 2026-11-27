import {
  DEFAULT_SYNC_SERVER_URL,
  formatGameDisplayName,
  type AttemptStatus,
  type AttemptTrackerView,
  type ChallengeMode,
  type ChallengeWithAttempts,
  type LiveGameState,
  type LiveSessionStatus,
  type PlayerCorrectionPayload,
  type RomIdentity,
  type SoulLinkRoomSnapshot,
  type ToolSettings,
  type ToolStatus,
} from "@lockin/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import { LiveStatePanel } from "./live-state-panel.tsx";
import { RoomSetupForm } from "./room-setup-form.tsx";
import { SoulLinkPanel } from "./soul-link-panel.tsx";
import { TrackerPanel } from "./tracker-panel.tsx";

function formatTime(ms: number | null): string {
  if (!ms) return "Never";
  return new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function App() {
  const api = window.lockin;
  const [settings, setSettings] = useState<ToolSettings>({
    bizhawkPath: null,
    randomizerJarPath: null,
    javaPath: "java",
    syncServerUrl: DEFAULT_SYNC_SERVER_URL,
    hideUnseenTrainerPokemon: true,
  });
  const [syncUrlDraft, setSyncUrlDraft] = useState(DEFAULT_SYNC_SERVER_URL);
  const [toolStatus, setToolStatus] = useState<ToolStatus | null>(null);
  const [challenges, setChallenges] = useState<readonly ChallengeWithAttempts[]>([]);
  const [syncRooms, setSyncRooms] = useState<readonly SoulLinkRoomSnapshot[]>([]);
  const [openRoomId, setOpenRoomId] = useState<string | null>(null);
  const [roomSetupChallengeId, setRoomSetupChallengeId] = useState<string | null>(null);
  const [session, setSession] = useState<LiveSessionStatus | null>(null);
  const [liveState, setLiveState] = useState<LiveGameState | null>(null);
  const [activeTracker, setActiveTracker] = useState<AttemptTrackerView | null>(null);
  const [inspectedTracker, setInspectedTracker] = useState<{
    readonly label: string;
    readonly view: AttemptTrackerView;
  } | null>(null);
  const [hasTrace, setHasTrace] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [newName, setNewName] = useState("");
  const [newMode, setNewMode] = useState<ChallengeMode>("soul_link");
  const [newRomPath, setNewRomPath] = useState("");
  const [newRomInfo, setNewRomInfo] = useState<RomIdentity | null>(null);
  const [newPresetPath, setNewPresetPath] = useState<string | null>(null);
  const [randomizeFirst, setRandomizeFirst] = useState(true);

  const romInspectSeq = useRef(0);
  const inspectReqSeq = useRef(0);
  const lastSeenCheckpointPath = useRef<string | null>(null);
  const receivedSessionPush = useRef(false);
  const receivedLivePush = useRef(false);
  const receivedTrackerPush = useRef(false);
  const receivedSyncPush = useRef(false);
  const syncPushSeq = useRef(0);
  const prevActiveAttemptRef = useRef<string | null>(null);
  const inspectedAttemptIdRef = useRef<string | null>(null);

  useEffect(() => {
    inspectedAttemptIdRef.current = inspectedTracker?.view.attemptId ?? null;
  }, [inspectedTracker]);

  const refreshData = useCallback(async () => {
    if (!api) return;
    const startSyncSeq = syncPushSeq.current;
    const [s, ts, ch, rooms] = await Promise.all([
      api.getSettings(),
      api.checkToolStatus(),
      api.listChallenges(),
      api.listSyncRooms(),
    ]);
    setSettings(s);
    setSyncUrlDraft(s.syncServerUrl ?? DEFAULT_SYNC_SERVER_URL);
    setToolStatus(ts);
    setChallenges(ch);
    if (syncPushSeq.current === startSyncSeq) {
      setSyncRooms(rooms);
    }
  }, [api]);

  useEffect(() => {
    if (!api) return undefined;
    let cancelled = false;

    const unsub = api.onSessionStatus((next) => {
      receivedSessionPush.current = true;
      setSession(next);
      if (next.state !== "idle") {
        setHasTrace(true);
      }
      const cpChanged = next.lastCheckpointPath !== lastSeenCheckpointPath.current;
      if (cpChanged) {
        lastSeenCheckpointPath.current = next.lastCheckpointPath;
      }
      if (next.state === "idle" || cpChanged) {
        void api.listChallenges().then((list) => {
          if (!cancelled) setChallenges(list);
        });
      }
    });

    const unsubLive = api.onLiveGameState((nextLive) => {
      receivedLivePush.current = true;
      setLiveState(nextLive);
    });

    const unsubTracker = api.onTrackerView((nextTracker) => {
      receivedTrackerPush.current = true;
      const prevAttemptId = prevActiveAttemptRef.current;
      const nextAttemptId = nextTracker?.attemptId ?? null;
      prevActiveAttemptRef.current = nextAttemptId;
      setActiveTracker(nextTracker);

      if (nextAttemptId) {
        // Clear any stale offline snapshot for the now-active attempt.
        setInspectedTracker((prev) =>
          prev && prev.view.attemptId === nextAttemptId ? null : prev,
        );
      } else if (prevAttemptId && inspectedAttemptIdRef.current === prevAttemptId) {
        // Refresh an open offline inspection if its session just ended.
        const reqSeq = ++inspectReqSeq.current;
        void api
          .getAttemptTrackerView(prevAttemptId)
          .then((fresh) => {
            if (!cancelled && inspectReqSeq.current === reqSeq) {
              setInspectedTracker((curr) =>
                curr && curr.view.attemptId === prevAttemptId ? { ...curr, view: fresh } : curr,
              );
            }
          })
          .catch(() => undefined);
      }
    });

    const unsubSync = api.onSyncRooms((nextRooms) => {
      receivedSyncPush.current = true;
      syncPushSeq.current += 1;
      setSyncRooms(nextRooms);
    });

    void api.getSessionStatus().then((initialSess) => {
      if (!cancelled && !receivedSessionPush.current) {
        lastSeenCheckpointPath.current = initialSess.lastCheckpointPath;
        setSession(initialSess);
      }
    });

    void api.getLiveGameState().then((initialLive) => {
      if (!cancelled && !receivedLivePush.current) {
        setLiveState(initialLive);
      }
    });

    void api.getActiveTrackerView().then((initialTracker) => {
      if (!cancelled && !receivedTrackerPush.current) {
        setActiveTracker(initialTracker);
      }
    });

    void api.listSyncRooms().then((initialRooms) => {
      if (!cancelled && !receivedSyncPush.current) {
        setSyncRooms(initialRooms);
      }
    });

    void Promise.all([
      api.getSettings(),
      api.checkToolStatus(),
      api.listChallenges(),
      api.hasDebugTrace(),
    ]).then(([s, ts, ch, traceAvailable]) => {
      if (cancelled) return;
      setSettings(s);
      setSyncUrlDraft(s.syncServerUrl ?? DEFAULT_SYNC_SERVER_URL);
      setToolStatus(ts);
      setChallenges(ch);
      setHasTrace((prev) => prev || traceAvailable);
    });

    return () => {
      cancelled = true;
      unsub();
      unsubLive();
      unsubTracker();
      unsubSync();
    };
  }, [api]);

  if (!api) {
    return (
      <main className="mx-auto max-w-2xl p-8 text-slate-300">
        <h1 className="text-xl font-semibold text-white">Lockin</h1>
        <p className="mt-2 text-sm text-rose-400">Desktop preload bridge unavailable.</p>
      </main>
    );
  }

  const runAction = async (label: string, fn: () => Promise<void>): Promise<boolean> => {
    setBusy(label);
    setError(null);
    try {
      await fn();
      await refreshData();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const handlePickTool = async (field: "bizhawkPath" | "randomizerJarPath") => {
    const picked = await api.pickFile(field === "bizhawkPath" ? "bizhawk" : "randomizer");
    if (!picked) return;
    await runAction("Saving tool path...", async () => {
      await api.saveSettings({ ...settings, [field]: picked });
    });
  };

  const handlePickRom = async () => {
    const picked = await api.pickFile("rom");
    if (!picked) return;
    const seq = ++romInspectSeq.current;
    setNewRomPath(picked);
    setNewRomInfo(null);
    setError(null);
    try {
      const info = await api.inspectRom(picked);
      if (romInspectSeq.current !== seq) return;
      setNewRomInfo(info);
      setNewName((prev) =>
        prev.trim() ? prev : formatGameDisplayName(info.gameId, info.language),
      );
    } catch (err) {
      if (romInspectSeq.current !== seq) return;
      setNewRomInfo(null);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePickPreset = async () => {
    const picked = await api.pickFile("preset");
    if (picked) setNewPresetPath(picked);
  };

  const handleCreateChallenge = async () => {
    if (!newRomPath || !newRomInfo || !newName.trim()) return;
    await runAction("Preparing challenge & Attempt #1...", async () => {
      await api.createChallenge({
        name: newName,
        mode: newMode,
        romPath: newRomPath,
        presetPath: newPresetPath,
        randomizeFirstAttempt: randomizeFirst && Boolean(newPresetPath),
      });
      setNewName("");
      setNewRomPath("");
      setNewRomInfo(null);
      setNewPresetPath(null);
    });
  };

  const handleExportTrace = async () => {
    setError(null);
    setNotice(null);
    try {
      const savedPath = await api.exportDebugTrace();
      if (savedPath) {
        setNotice(`Exported debug trace to ${savedPath}`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleInspectAttempt = async (attemptId: string, label: string) => {
    setError(null);
    if (activeRunning && activeTracker?.attemptId === attemptId) {
      inspectReqSeq.current += 1;
      setInspectedTracker(null);
      return;
    }
    const reqSeq = ++inspectReqSeq.current;
    try {
      const view = await api.getAttemptTrackerView(attemptId);
      if (inspectReqSeq.current !== reqSeq) return;
      setInspectedTracker({ label, view });
    } catch (err) {
      if (inspectReqSeq.current !== reqSeq) return;
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleApplyCorrection = async (attemptId: string, payload: PlayerCorrectionPayload) => {
    setError(null);
    try {
      const updated = await api.applyPlayerCorrection(attemptId, payload);
      // Active session updates arrive exclusively via onTrackerView; only update matching offline inspection here.
      setInspectedTracker((prev) =>
        prev && prev.view.attemptId === attemptId ? { ...prev, view: updated } : prev,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      throw err;
    }
  };

  const activeRunning = Boolean(session && session.state !== "idle" && session.state !== "error");
  const canSaveCheckpoint = Boolean(
    session && session.state === "connected" && !session.restoreFailed && !busy,
  );
  const inspectedIsActive = Boolean(
    activeRunning &&
    activeTracker &&
    inspectedTracker &&
    inspectedTracker.view.attemptId === activeTracker.attemptId,
  );

  const syncRoomByChallengeId = new Map(syncRooms.map((r) => [r.challengeId, r]));
  const activeSessionRoom =
    activeRunning && session?.challengeId
      ? (syncRoomByChallengeId.get(session.challengeId) ?? null)
      : null;
  const explicitlySelectedRoom = openRoomId
    ? (syncRooms.find((r) => r.roomId === openRoomId) ?? null)
    : null;
  const displayedRoom = explicitlySelectedRoom ?? activeSessionRoom;
  const displayedRoomChallenge = displayedRoom
    ? (challenges.find((c) => c.id === displayedRoom.challengeId) ?? null)
    : null;

  const activeLocalLinkedStatus = activeSessionRoom?.projected.members.find(
    (m) => m.isLocal,
  )?.pokemonEffectiveStatus;
  const linkedDeadLabelsByInstance = new Map<
    string,
    "LINKED DEAD" | "RETIRE AFTER BATTLE" | "LINK BROKEN"
  >();
  if (activeTracker && activeLocalLinkedStatus) {
    for (const mon of activeTracker.pokemon) {
      const eff = activeLocalLinkedStatus[mon.pokemonId];
      if (eff === "linked_dead") {
        linkedDeadLabelsByInstance.set(mon.instanceKey, "LINKED DEAD");
      } else if (eff === "linked_dead_grace") {
        linkedDeadLabelsByInstance.set(mon.instanceKey, "RETIRE AFTER BATTLE");
      } else if (eff === "link_broken") {
        linkedDeadLabelsByInstance.set(mon.instanceKey, "LINK BROKEN");
      }
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/70 px-6 py-4">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-400" />
            <h1 className="text-lg font-semibold tracking-tight">Lockin</h1>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-400">
              Nuzlocke &amp; Soul Link
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={!hasTrace}
              onClick={() => void handleExportTrace()}
              title="Export the bounded in-memory session trace as a replayable JSON file (includes in-game names/IDs, omits host file paths)"
              className="rounded border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              Export Debug Trace
            </button>
            <span className="text-xs text-slate-500">platform: {api.platform}</span>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-6 py-6">
        {notice && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-4 py-2.5 text-xs text-emerald-200">
            <span className="truncate">{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              className="shrink-0 text-emerald-300 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        {!activeRunning && session?.errorMessage && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-950/40 px-4 py-3 text-sm text-amber-200">
            {session.errorMessage}
          </div>
        )}

        {busy && (
          <div className="rounded-lg border border-sky-500/40 bg-sky-950/40 px-4 py-2.5 text-sm text-sky-200">
            {busy}
          </div>
        )}

        {activeRunning && session && (
          <section
            className={`rounded-xl border p-5 ${
              session.restoreFailed || session.state === "disconnected"
                ? "border-amber-500/50 bg-amber-950/25"
                : "border-emerald-500/40 bg-emerald-950/25"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      session.state === "connected" && !session.restoreFailed
                        ? "animate-pulse bg-emerald-400"
                        : "bg-amber-400"
                    }`}
                  />
                  <h2 className="text-sm font-semibold uppercase tracking-wider text-emerald-300">
                    BizHawk Session {session.state}
                  </h2>
                </div>
                <p className="mt-1 text-sm text-slate-300">
                  ROM:{" "}
                  <span className="font-mono text-white">
                    {session.emulatorGameName ?? "Loading..."}
                  </span>{" "}
                  • Frames: <span className="font-mono text-emerald-300">{session.frameCount}</span>{" "}
                  • Last heartbeat:{" "}
                  <span className="font-mono">{formatTime(session.lastHeartbeatMs)}</span>
                </p>
                {session.lastCheckpointAtMs && (
                  <p className="mt-0.5 text-xs text-slate-400">
                    Last checkpoint saved at {formatTime(session.lastCheckpointAtMs)}
                  </p>
                )}
                {session.errorMessage && (
                  <p className="mt-1.5 text-xs font-medium text-amber-300">
                    {session.errorMessage}
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!canSaveCheckpoint}
                  onClick={() =>
                    void runAction("Saving checkpoint...", async () => {
                      await api.saveCheckpoint();
                    })
                  }
                  className="rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40"
                >
                  Save Checkpoint
                </button>
                <button
                  type="button"
                  disabled={!canSaveCheckpoint}
                  onClick={() =>
                    void runAction("Saving & closing BizHawk...", async () => {
                      await api.closeSession(true);
                    })
                  }
                  className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  Save &amp; Close
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() =>
                    void runAction("Closing BizHawk without saving...", async () => {
                      await api.closeSession(false);
                    })
                  }
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                >
                  Close Without Saving
                </button>
              </div>
            </div>
            <LiveStatePanel
              session={session}
              liveState={liveState}
              encounterHint={activeTracker?.liveEncounterHint}
              deadInstanceKeys={
                activeTracker
                  ? new Set(
                      activeTracker.pokemon
                        .filter((m) => m.status === "dead")
                        .map((m) => m.instanceKey),
                    )
                  : undefined
              }
              linkedDeadLabelsByInstance={
                linkedDeadLabelsByInstance.size > 0 ? linkedDeadLabelsByInstance : undefined
              }
              hideUnseenTrainerPokemon={settings.hideUnseenTrainerPokemon ?? true}
            />
          </section>
        )}

        {displayedRoom && (
          <SoulLinkPanel
            key={`${displayedRoom.roomId}:${displayedRoom.activeRunNumber}`}
            snapshot={displayedRoom}
            localAttempts={displayedRoomChallenge?.attempts ?? []}
            busy={Boolean(busy)}
            onBindAttempt={(runNumber, attemptId) =>
              runAction("Binding attempt to Soul Link run...", async () => {
                await api.bindSyncAttempt({ roomId: displayedRoom.roomId, runNumber, attemptId });
              })
            }
            onStartRun={(expectedActiveRunNumber, boundAttemptId) =>
              runAction("Starting new Soul Link run...", async () => {
                await api.startSyncRun({
                  roomId: displayedRoom.roomId,
                  expectedActiveRunNumber,
                  boundAttemptId,
                });
              })
            }
            onUpdateRules={(rules) =>
              runAction("Updating Soul Link rules...", async () => {
                await api.updateSyncRules({ roomId: displayedRoom.roomId, rules });
              })
            }
            onApplyOverride={(runNumber, override) =>
              runAction("Updating Soul Link pair...", async () => {
                await api.applySoulLinkOverride({
                  roomId: displayedRoom.roomId,
                  runNumber,
                  override,
                });
              })
            }
            onLeaveRoom={(forceLocal) =>
              runAction(
                forceLocal ? "Removing Soul Link room locally..." : "Leaving Soul Link room...",
                async () => {
                  await api.leaveSyncRoom(displayedRoom.roomId, forceLocal);
                  setOpenRoomId(null);
                },
              )
            }
            onClose={
              activeSessionRoom && displayedRoom.roomId === activeSessionRoom.roomId
                ? undefined
                : () => setOpenRoomId(null)
            }
          />
        )}

        {activeRunning && activeTracker && (
          <TrackerPanel
            title="Live Attempt Tracker"
            view={activeTracker}
            linkedStatusByPokemonId={activeLocalLinkedStatus}
            busy={Boolean(busy)}
            onCorrect={(payload) => handleApplyCorrection(activeTracker.attemptId, payload)}
          />
        )}

        {inspectedTracker && !inspectedIsActive && (
          <TrackerPanel
            title={`Attempt Tracker — ${inspectedTracker.label}`}
            view={inspectedTracker.view}
            linkedStatusByPokemonId={inspectedTracker.view.linkedStatusByPokemonId}
            busy={Boolean(busy)}
            onCorrect={(payload) => handleApplyCorrection(inspectedTracker.view.attemptId, payload)}
            onClose={() => {
              inspectReqSeq.current += 1;
              setInspectedTracker(null);
            }}
          />
        )}

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            1. Tool Setup
          </h2>
          <div className="mt-3 grid gap-3 md:grid-cols-3">
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-300">BizHawk (EmuHawk.exe)</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                    toolStatus?.bizhawkOk
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-amber-500/15 text-amber-300"
                  }`}
                >
                  {toolStatus?.bizhawkOk ? "Ready" : "Missing"}
                </span>
              </div>
              <p className="mt-1 truncate font-mono text-xs text-slate-500">
                {settings.bizhawkPath ?? "Not selected"}
              </p>
              <button
                type="button"
                onClick={() => void handlePickTool("bizhawkPath")}
                className="mt-2.5 rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                Select EmuHawk.exe
              </button>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-300">PokeRandoZX.jar</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                    toolStatus?.randomizerOk
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-slate-700/60 text-slate-400"
                  }`}
                >
                  {toolStatus?.randomizerOk ? "Ready" : "Optional"}
                </span>
              </div>
              <p className="mt-1 truncate font-mono text-xs text-slate-500">
                {settings.randomizerJarPath ?? "Not selected"}
              </p>
              <button
                type="button"
                onClick={() => void handlePickTool("randomizerJarPath")}
                className="mt-2.5 rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
              >
                Select PokeRandoZX.jar
              </button>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-300">Java Runtime</span>
                <span
                  className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${
                    toolStatus?.javaOk
                      ? "bg-emerald-500/15 text-emerald-300"
                      : "bg-amber-500/15 text-amber-300"
                  }`}
                >
                  {toolStatus?.javaOk ? "Detected" : "Missing"}
                </span>
              </div>
              <p className="mt-1 truncate font-mono text-xs text-slate-500">
                {toolStatus?.javaVersion ?? settings.javaPath}
              </p>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs">
            <span className="font-semibold text-slate-300">Soul Link Sync Server</span>
            <input
              type="text"
              value={syncUrlDraft}
              onChange={(e) => setSyncUrlDraft(e.target.value)}
              placeholder={DEFAULT_SYNC_SERVER_URL}
              className="min-w-64 flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 font-mono text-xs text-white placeholder:text-slate-500"
            />
            <button
              type="button"
              disabled={Boolean(busy)}
              onClick={() =>
                void runAction("Saving sync server URL...", async () => {
                  await api.saveSettings({
                    ...settings,
                    syncServerUrl: syncUrlDraft.trim() || DEFAULT_SYNC_SERVER_URL,
                  });
                })
              }
              className="rounded bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
            >
              Save URL
            </button>
            <span className="text-[11px] text-slate-500">
              Local dev: <span className="font-mono">pnpm dev:sync</span> ({DEFAULT_SYNC_SERVER_URL}
              )
            </span>
          </div>

          <label className="mt-3 flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
            <input
              type="checkbox"
              disabled={Boolean(busy)}
              checked={settings.hideUnseenTrainerPokemon ?? true}
              onChange={(e) =>
                void runAction("Saving battle overlay preference...", async () => {
                  await api.saveSettings({
                    ...settings,
                    hideUnseenTrainerPokemon: e.target.checked,
                  });
                })
              }
            />
            Hide unseen trainer Pokémon in battle overlay (show &ldquo;?&rdquo; until sent out)
          </label>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            2. New Challenge
          </h2>
          <div className="mt-3 grid gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-3">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handlePickRom()}
                  className="rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-sky-500"
                >
                  Choose Clean ROM (.gba / .nds)
                </button>
                <button
                  type="button"
                  onClick={() => void handlePickPreset()}
                  className="rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  Choose .rnqs Preset (Optional)
                </button>
              </div>
              {newRomInfo && (
                <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-3 py-2 text-xs">
                  <div className="font-semibold text-emerald-300">
                    {formatGameDisplayName(newRomInfo.gameId, newRomInfo.language)}
                  </div>
                  <div className="mt-0.5 font-mono text-slate-400">
                    Code: {newRomInfo.gameCode} • Rev {newRomInfo.revision} •{" "}
                    {newRomInfo.system.toUpperCase()} • SHA256 {newRomInfo.sha256.slice(0, 12)}…
                  </div>
                </div>
              )}
              {newPresetPath && (
                <p className="truncate font-mono text-xs text-slate-400">Preset: {newPresetPath}</p>
              )}
            </div>

            <div className="flex flex-col gap-3">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Challenge name (e.g. Jaullink)"
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500"
                />
                <select
                  value={newMode}
                  onChange={(e) => setNewMode(e.target.value === "solo" ? "solo" : "soul_link")}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  <option value="soul_link">Soul Link</option>
                  <option value="solo">Solo</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={randomizeFirst && Boolean(newPresetPath)}
                    disabled={!newPresetPath}
                    onChange={(e) => setRandomizeFirst(e.target.checked)}
                  />
                  Randomize Attempt #1 with .rnqs preset
                </label>
                <button
                  type="button"
                  disabled={!newRomInfo || !newName.trim() || Boolean(busy)}
                  onClick={() => void handleCreateChallenge()}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  Create Challenge
                </button>
              </div>
            </div>
          </div>
        </section>

        <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-5">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            3. Challenges &amp; Attempts
          </h2>
          {challenges.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">
              No challenges yet. Pick a ROM above to create your first isolated challenge.
            </p>
          ) : (
            <div className="mt-3 flex flex-col gap-4">
              {challenges.map((ch) => {
                const room = syncRoomByChallengeId.get(ch.id);
                const latestAttempt = ch.attempts[0] ?? null;
                const isRoomSetupOpen = roomSetupChallengeId === ch.id;
                return (
                  <div
                    key={ch.id}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-semibold text-white">{ch.name}</h3>
                          <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] uppercase text-slate-300">
                            {ch.mode === "soul_link" ? "Soul Link" : "Solo"}
                          </span>
                          <span className="font-mono text-xs text-slate-400">
                            {formatGameDisplayName(ch.gameId, ch.language)} [{ch.gameCode}]
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {ch.mode === "soul_link" && room && (
                          <button
                            type="button"
                            onClick={() => setOpenRoomId(room.roomId)}
                            className="rounded-lg border border-indigo-500/40 bg-indigo-950/40 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-900/50"
                          >
                            Soul Link: {room.roomCode} ({room.connectionState})
                          </button>
                        )}
                        {ch.mode === "soul_link" && !room && (
                          <button
                            type="button"
                            onClick={() => setRoomSetupChallengeId(isRoomSetupOpen ? null : ch.id)}
                            className="rounded-lg border border-indigo-500/40 bg-indigo-950/40 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-900/50"
                          >
                            {isRoomSetupOpen ? "Cancel Room" : "Create / Join Room"}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={Boolean(busy)}
                          onClick={() =>
                            void runAction("Generating fresh randomized attempt...", async () => {
                              await api.createAttempt(ch.id, Boolean(ch.presetPath));
                            })
                          }
                          className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                        >
                          + New Attempt {ch.presetPath ? "(Fresh Seed)" : ""}
                        </button>
                      </div>
                    </div>

                    {ch.mode === "soul_link" && !room && isRoomSetupOpen && (
                      <RoomSetupForm
                        challengeId={ch.id}
                        defaultRoomName={ch.name}
                        latestAttemptId={latestAttempt?.id ?? null}
                        busy={Boolean(busy)}
                        onCreate={(input) =>
                          runAction("Creating Soul Link room...", async () => {
                            const createdRoom = await api.createSyncRoom(input);
                            setRoomSetupChallengeId(null);
                            setOpenRoomId(createdRoom.roomId);
                          })
                        }
                        onJoin={(input) =>
                          runAction("Joining Soul Link room...", async () => {
                            const joinedRoom = await api.joinSyncRoom(input);
                            setRoomSetupChallengeId(null);
                            setOpenRoomId(joinedRoom.roomId);
                          })
                        }
                      />
                    )}

                    <div className="mt-3 flex flex-col gap-2">
                      {ch.attempts.map((att) => {
                        const isThisRunning = session?.attemptId === att.id && activeRunning;
                        return (
                          <div
                            key={att.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-800/80 bg-slate-900/70 px-3 py-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-white">
                                Attempt #{att.attemptNumber}
                              </span>
                              <select
                                aria-label={`Attempt #${att.attemptNumber} status`}
                                value={att.status}
                                disabled={Boolean(busy)}
                                onChange={(e) => {
                                  const v = e.target.value;
                                  const nextStatus: AttemptStatus =
                                    v === "completed" || v === "failed" ? v : "active";
                                  void runAction("Updating attempt status...", async () => {
                                    await api.setAttemptStatus(att.id, nextStatus);
                                  });
                                }}
                                className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-200 disabled:opacity-40"
                              >
                                <option value="active">active</option>
                                <option value="completed">completed</option>
                                <option value="failed">failed</option>
                              </select>
                              {att.randomized && (
                                <span className="font-mono text-emerald-300">
                                  Seed: {att.randomizerSeed ?? "generated"}
                                </span>
                              )}
                              {att.latestCheckpointAtMs && (
                                <span className="text-slate-400">
                                  Checkpoint: {formatTime(att.latestCheckpointAtMs)}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={Boolean(busy)}
                                onClick={() =>
                                  void handleInspectAttempt(
                                    att.id,
                                    `${ch.name} • Attempt #${att.attemptNumber}`,
                                  )
                                }
                                className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                              >
                                Tracker
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(busy) || activeRunning || !toolStatus?.bizhawkOk}
                                onClick={() =>
                                  void runAction("Launching BizHawk...", async () => {
                                    await api.launchAttempt(att.id);
                                  })
                                }
                                className="rounded bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                              >
                                {isThisRunning
                                  ? "Running"
                                  : att.latestCheckpointPath
                                    ? "Continue"
                                    : "Play"}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
