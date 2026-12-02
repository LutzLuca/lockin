import {
  DEFAULT_RUN_RULES,
  DEFAULT_SYNC_SERVER_URL,
  formatGameDisplayName,
  type AttemptStatus,
  type AttemptTrackerView,
  type ChallengeMode,
  type ChallengeWithAttempts,
  type EditPartyPokemonInput,
  type LevelCapOverride,
  type LiveGameState,
  type LiveSessionStatus,
  type PlayerCorrectionPayload,
  type RomIdentity,
  type RulePresetRecord,
  type RunRules,
  type SaveRulePresetInput,
  type SoulLinkRoomSnapshot,
  type SpawnPokemonInput,
  type ToolSettings,
  type ToolStatus,
} from "@lockin/domain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BagEditorDrawer } from "./bag-editor-drawer.tsx";
import { LiveStatePanel } from "./live-state-panel.tsx";
import { PokemonEditorDrawer } from "./pokemon-editor-drawer.tsx";
import { RoomSetupForm } from "./room-setup-form.tsx";
import { RulesModal, RulesSummaryBar } from "./rules-modal.tsx";
import { SoulLinkPanel } from "./soul-link-panel.tsx";
import { TrackerPanel } from "./tracker-panel.tsx";

type Workspace = "live" | "challenges" | "setup" | "room" | "inspection";
type LivePane = "soul-link" | "tracker";

const workspaceButtonClass = (selected: boolean) =>
  `rounded-md px-2.5 py-1 text-xs font-medium ${
    selected
      ? "bg-slate-800 text-white"
      : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-100"
  }`;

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
  const [rulePresets, setRulePresets] = useState<readonly RulePresetRecord[]>([]);
  const [syncRooms, setSyncRooms] = useState<readonly SoulLinkRoomSnapshot[]>([]);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [livePane, setLivePane] = useState<LivePane | null>(null);
  const [bagDrawerOpen, setBagDrawerOpen] = useState(false);
  const [pokemonDrawerOpen, setPokemonDrawerOpen] = useState(false);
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
  const [newRules, setNewRules] = useState<RunRules>(() => ({ ...DEFAULT_RUN_RULES }));
  const [newRulesModalOpen, setNewRulesModalOpen] = useState(false);
  const [editingChallengeRulesId, setEditingChallengeRulesId] = useState<string | null>(null);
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

  const activeSessionAttemptId = session?.attemptId ?? null;
  const handleSetLevelCapOverride = useCallback(
    async (override: LevelCapOverride | null) => {
      if (!api || !activeSessionAttemptId) return;
      setBusy("Updating level cap...");
      setError(null);
      try {
        await api.setAttemptLevelCapOverride(activeSessionAttemptId, override);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(null);
      }
    },
    [api, activeSessionAttemptId],
  );

  const handleLoadBag = useCallback(() => {
    if (!api) {
      return Promise.reject(new Error("Desktop preload bridge unavailable."));
    }
    return api.getLiveBag();
  }, [api]);

  const handleApplyBagEdits = useCallback(
    (edits: readonly { readonly itemId: number; readonly quantity: number }[]) => {
      if (!api) {
        return Promise.reject(new Error("Desktop preload bridge unavailable."));
      }
      return api.applyBagEdits({ edits });
    },
    [api],
  );

  const handleSetE4ItemsUsed = useCallback(
    async (count: number) => {
      if (!api || !activeSessionAttemptId) return;
      setError(null);
      try {
        await api.applyPlayerCorrection(activeSessionAttemptId, {
          type: "player_correction",
          action: "set_e4_items_used",
          count,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [api, activeSessionAttemptId],
  );

  const handleSaveRulePreset = useCallback(
    async (input: SaveRulePresetInput): Promise<RulePresetRecord | null> => {
      if (!api) return null;
      setError(null);
      try {
        const saved = await api.saveRulePreset(input);
        const list = await api.listRulePresets();
        setRulePresets(list);
        return saved;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      }
    },
    [api],
  );

  const handleDeleteRulePreset = useCallback(
    async (id: string): Promise<boolean> => {
      if (!api) return false;
      setError(null);
      try {
        await api.deleteRulePreset(id);
        const list = await api.listRulePresets();
        setRulePresets(list);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [api],
  );

  const handleLoadPokemonEditor = useCallback(() => {
    if (!api) {
      return Promise.reject(new Error("Desktop preload bridge unavailable."));
    }
    return api.getLivePokemonEditor();
  }, [api]);

  const handleSpawnPokemon = useCallback(
    (input: SpawnPokemonInput) => {
      if (!api) {
        return Promise.reject(new Error("Desktop preload bridge unavailable."));
      }
      return api.spawnPokemon(input);
    },
    [api],
  );

  const handleEditPartyPokemon = useCallback(
    (input: EditPartyPokemonInput) => {
      if (!api) {
        return Promise.reject(new Error("Desktop preload bridge unavailable."));
      }
      return api.editPartyPokemon(input);
    },
    [api],
  );

  const handleUndoLastPokemonEdit = useCallback(() => {
    if (!api) {
      return Promise.reject(new Error("Desktop preload bridge unavailable."));
    }
    return api.undoLastPokemonEdit();
  }, [api]);

  const handleSetDebugPokemonIgnored = useCallback(
    (instanceKey: string, ignored: boolean) => {
      if (!api) {
        return Promise.reject(new Error("Desktop preload bridge unavailable."));
      }
      return api.setDebugPokemonIgnored({ instanceKey, ignored });
    },
    [api],
  );

  const refreshData = useCallback(async () => {
    if (!api) return;
    const startSyncSeq = syncPushSeq.current;
    const [s, ts, ch, presets, rooms] = await Promise.all([
      api.getSettings(),
      api.checkToolStatus(),
      api.listChallenges(),
      api.listRulePresets(),
      api.listSyncRooms(),
    ]);
    setSettings(s);
    setSyncUrlDraft(s.syncServerUrl ?? DEFAULT_SYNC_SERVER_URL);
    setToolStatus(ts);
    setChallenges(ch);
    setRulePresets(presets);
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
      if (next.state === "idle" || next.state === "error") {
        setBagDrawerOpen(false);
        setPokemonDrawerOpen(false);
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
      api.listRulePresets(),
      api.hasDebugTrace(),
    ]).then(([s, ts, ch, presets, traceAvailable]) => {
      if (cancelled) return;
      setSettings(s);
      setSyncUrlDraft(s.syncServerUrl ?? DEFAULT_SYNC_SERVER_URL);
      setToolStatus(ts);
      setChallenges(ch);
      setRulePresets(presets);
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

  const activeRunning = Boolean(session && session.state !== "idle" && session.state !== "error");
  const activeChallengeId = activeRunning ? (session?.challengeId ?? null) : null;
  const activeAttemptId = activeRunning ? (session?.attemptId ?? null) : null;
  const activeSessionRoom = useMemo(
    () =>
      activeChallengeId
        ? (syncRooms.find((r) => r.challengeId === activeChallengeId) ?? null)
        : null,
    [activeChallengeId, syncRooms],
  );
  const activeLocalLinkedStatus = useMemo(
    () => activeSessionRoom?.projected.members.find((m) => m.isLocal)?.pokemonEffectiveStatus,
    [activeSessionRoom],
  );
  const activeRoomBoundToAttempt = useMemo(() => {
    if (!activeSessionRoom || !activeAttemptId) return null;
    const localMember = activeSessionRoom.projected.members.find((m) => m.isLocal);
    return localMember?.boundAttemptId === activeAttemptId ? activeSessionRoom : null;
  }, [activeSessionRoom, activeAttemptId]);
  const partyMismatchesByInstance = useMemo(() => {
    const record = activeRoomBoundToAttempt?.projected.members.find(
      (m) => m.isLocal,
    )?.partyMismatchByInstanceKey;
    if (!record) return undefined;
    const map = new Map(Object.entries(record));
    return map.size > 0 ? map : undefined;
  }, [activeRoomBoundToAttempt]);
  const partyLinkWarnings = useMemo(() => {
    const warnings = activeRoomBoundToAttempt?.projected.warnings.filter(
      (w) => w.code === "party_link_mismatch" || w.code === "party_location_conflict",
    );
    return warnings && warnings.length > 0 ? warnings : undefined;
  }, [activeRoomBoundToAttempt]);
  const deadInstanceKeys = useMemo(() => {
    if (!activeTracker) return undefined;
    return new Set(
      activeTracker.pokemon.filter((m) => m.status === "dead").map((m) => m.instanceKey),
    );
  }, [activeTracker]);
  const linkedDeadLabelsByInstance = useMemo(() => {
    const map = new Map<string, "LINKED DEAD" | "RETIRE AFTER BATTLE" | "LINK BROKEN">();
    if (activeTracker && activeLocalLinkedStatus) {
      for (const mon of activeTracker.pokemon) {
        const eff = activeLocalLinkedStatus[mon.pokemonId];
        if (eff === "linked_dead") {
          map.set(mon.instanceKey, "LINKED DEAD");
        } else if (eff === "linked_dead_grace") {
          map.set(mon.instanceKey, "RETIRE AFTER BATTLE");
        } else if (eff === "link_broken") {
          map.set(mon.instanceKey, "LINK BROKEN");
        }
      }
    }
    return map.size > 0 ? map : undefined;
  }, [activeTracker, activeLocalLinkedStatus]);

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
        rules: newRules,
      });
      setNewName("");
      setNewRomPath("");
      setNewRomInfo(null);
      setNewPresetPath(null);
      setNewRules({ ...DEFAULT_RUN_RULES });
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

  const selectWorkspace = (next: Workspace) => {
    setWorkspace(next);
    window.scrollTo(0, 0);
  };

  const selectLivePane = (next: LivePane) => {
    setLivePane(next);
    selectWorkspace("live");
  };

  const openRoom = (room: SoulLinkRoomSnapshot) => {
    setOpenRoomId(room.roomId);
    if (activeRunning && room.challengeId === session?.challengeId) {
      selectLivePane("soul-link");
    } else {
      selectWorkspace("room");
    }
  };

  const handleInspectAttempt = async (attemptId: string, label: string) => {
    setError(null);
    if (activeRunning && activeTracker?.attemptId === attemptId) {
      inspectReqSeq.current += 1;
      setInspectedTracker(null);
      selectLivePane("tracker");
      return;
    }
    const reqSeq = ++inspectReqSeq.current;
    try {
      const view = await api.getAttemptTrackerView(attemptId);
      if (inspectReqSeq.current !== reqSeq) return;
      setInspectedTracker({ label, view });
      selectWorkspace("inspection");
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
  const explicitlySelectedRoom = openRoomId
    ? (syncRooms.find((r) => r.roomId === openRoomId) ?? null)
    : null;
  const otherRoom =
    explicitlySelectedRoom?.roomId === activeSessionRoom?.roomId ? null : explicitlySelectedRoom;
  const workspaces = [
    { id: "live", label: "Live Run", available: activeRunning },
    { id: "challenges", label: "Challenges", available: true },
    { id: "room", label: "Open Room", available: Boolean(otherRoom) },
    {
      id: "inspection",
      label: "Inspected Attempt",
      available: Boolean(inspectedTracker && !inspectedIsActive),
    },
    { id: "setup", label: "Setup", available: true },
  ] as const;
  const currentWorkspace = workspaces.some((item) => item.id === workspace && item.available)
    ? workspace
    : activeRunning
      ? "live"
      : "challenges";
  const currentLivePane =
    activeSessionRoom && (!activeTracker || livePane !== "tracker") ? "soul-link" : "tracker";
  const toolsMissing = toolStatus && (!toolStatus.bizhawkOk || !toolStatus.javaOk);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="sticky top-0 z-10 border-b border-slate-800 bg-slate-900 px-4 py-2">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-400" />
            <h1 className="text-lg font-semibold tracking-tight">Lockin</h1>
          </div>
          <nav aria-label="Workspace" className="flex flex-wrap items-center gap-1">
            {workspaces
              .filter((item) => item.available)
              .map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={currentWorkspace === item.id}
                  className={workspaceButtonClass(currentWorkspace === item.id)}
                  onClick={() => selectWorkspace(item.id)}
                >
                  {item.label}
                  {item.id === "setup" && toolsMissing && (
                    <span className="ml-1.5 text-amber-300">· Tools missing</span>
                  )}
                </button>
              ))}
          </nav>
          <button
            type="button"
            disabled={!hasTrace}
            onClick={() => void handleExportTrace()}
            title="Export the bounded in-memory session trace as a replayable JSON file (includes in-game names/IDs, omits host file paths)"
            className="rounded border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
          >
            Export Debug Trace
          </button>
        </div>
        {currentWorkspace === "live" && activeSessionRoom && activeTracker && (
          <nav
            aria-label="Live Run"
            className="mx-auto mt-1 flex max-w-6xl gap-1 border-t border-slate-800 pt-1"
          >
            <button
              type="button"
              aria-pressed={currentLivePane === "soul-link"}
              className={workspaceButtonClass(currentLivePane === "soul-link")}
              onClick={() => selectLivePane("soul-link")}
            >
              Soul Link
            </button>
            <button
              type="button"
              aria-pressed={currentLivePane === "tracker"}
              className={workspaceButtonClass(currentLivePane === "tracker")}
              onClick={() => selectLivePane("tracker")}
            >
              Attempt Tracker
            </button>
          </nav>
        )}
      </header>

      <main className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3">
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
            className={`rounded-xl border px-3 py-2 ${
              session.restoreFailed || session.state === "disconnected"
                ? "border-amber-500/50 bg-amber-950/25"
                : "border-emerald-500/40 bg-emerald-950/25"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`inline-block h-2 w-2 rounded-full ${
                      session.state === "connected" && !session.restoreFailed
                        ? "bg-emerald-400"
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
                {session.memoryProfile && (
                  <>
                    <button
                      type="button"
                      aria-expanded={bagDrawerOpen}
                      disabled={session.state !== "connected"}
                      onClick={() => setBagDrawerOpen((prev) => !prev)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${
                        bagDrawerOpen
                          ? "border-indigo-500/60 bg-indigo-950/60 text-indigo-100"
                          : "border-indigo-500/35 bg-slate-900 text-indigo-200 hover:bg-indigo-950/40"
                      }`}
                    >
                      {bagDrawerOpen ? "Hide Bag / Cheats" : "Bag / Cheats"}
                    </button>
                    <button
                      type="button"
                      aria-expanded={pokemonDrawerOpen}
                      disabled={session.state !== "connected"}
                      onClick={() => setPokemonDrawerOpen((prev) => !prev)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${
                        pokemonDrawerOpen
                          ? "border-emerald-500/60 bg-emerald-950/60 text-emerald-100"
                          : "border-emerald-500/35 bg-slate-900 text-emerald-200 hover:bg-emerald-950/40"
                      }`}
                    >
                      {pokemonDrawerOpen ? "Hide Pokémon Spawner" : "Pokémon Spawner"}
                    </button>
                  </>
                )}
                <button
                  type="button"
                  disabled={!canSaveCheckpoint}
                  onClick={() =>
                    void runAction("Saving checkpoint...", async () => {
                      await api.saveCheckpoint();
                    })
                  }
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40"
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
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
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
                  className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 disabled:opacity-40"
                >
                  Close Without Saving
                </button>
              </div>
            </div>
            <LiveStatePanel
              sessionState={session.state}
              hasMemoryProfile={Boolean(session.memoryProfile)}
              liveState={liveState}
              activeRules={activeTracker?.activeRules}
              e4ItemsUsed={activeTracker?.e4ItemsUsed}
              e4GauntletActive={activeTracker?.e4GauntletActive}
              onSetE4ItemsUsed={session.attemptId ? handleSetE4ItemsUsed : undefined}
              encounterHint={activeTracker?.liveEncounterHint}
              levelCap={activeTracker?.levelCap}
              onSetLevelCapOverride={session.attemptId ? handleSetLevelCapOverride : undefined}
              busy={Boolean(busy)}
              deadInstanceKeys={deadInstanceKeys}
              linkedDeadLabelsByInstance={linkedDeadLabelsByInstance}
              partyMismatchesByInstance={partyMismatchesByInstance}
              partyLinkWarnings={partyLinkWarnings}
              hideUnseenTrainerPokemon={settings.hideUnseenTrainerPokemon ?? true}
            />
            {bagDrawerOpen && session.memoryProfile && (
              <BagEditorDrawer
                key={liveState?.epoch ?? "init"}
                scene={liveState?.scene ?? null}
                challengeStarted={activeTracker?.challengeStarted ?? false}
                disabled={Boolean(busy) || session.state !== "connected"}
                onLoadBag={handleLoadBag}
                onApplyEdits={handleApplyBagEdits}
              />
            )}
            {pokemonDrawerOpen && session.memoryProfile && (
              <PokemonEditorDrawer
                key={liveState?.epoch ?? "init"}
                scene={liveState?.scene ?? null}
                disabled={Boolean(busy) || session.state !== "connected"}
                onLoadEditor={handleLoadPokemonEditor}
                onSpawnPokemon={handleSpawnPokemon}
                onEditPartyPokemon={handleEditPartyPokemon}
                onUndoLastEdit={handleUndoLastPokemonEdit}
                onSetDebugIgnored={handleSetDebugPokemonIgnored}
              />
            )}
          </section>
        )}

        {[activeSessionRoom, otherRoom].map((room) => {
          if (!room) return null;
          const isActiveRoom = room.roomId === activeSessionRoom?.roomId;
          return (
            <div
              key={room.roomId}
              hidden={
                isActiveRoom
                  ? currentWorkspace !== "live" || currentLivePane !== "soul-link"
                  : currentWorkspace !== "room"
              }
            >
              <SoulLinkPanel
                key={`${room.roomId}:${room.activeRunNumber}`}
                snapshot={room}
                localAttempts={challenges.find((c) => c.id === room.challengeId)?.attempts ?? []}
                rulePresets={rulePresets}
                busy={Boolean(busy)}
                onSaveRulePreset={handleSaveRulePreset}
                onDeleteRulePreset={handleDeleteRulePreset}
                onBindAttempt={(runNumber, attemptId) =>
                  runAction("Binding attempt to Soul Link run...", async () => {
                    await api.bindSyncAttempt({ roomId: room.roomId, runNumber, attemptId });
                  })
                }
                onStartRun={(expectedActiveRunNumber, boundAttemptId) =>
                  runAction("Starting new Soul Link run...", async () => {
                    await api.startSyncRun({
                      roomId: room.roomId,
                      expectedActiveRunNumber,
                      boundAttemptId,
                    });
                  })
                }
                onUpdateRules={(rules, applyMode) =>
                  runAction("Updating Soul Link rules...", async () => {
                    await api.updateSyncRules({ roomId: room.roomId, rules, applyMode });
                  })
                }
                onApplyOverride={(runNumber, override) =>
                  runAction("Updating Soul Link pair...", async () => {
                    await api.applySoulLinkOverride({
                      roomId: room.roomId,
                      runNumber,
                      override,
                    });
                  })
                }
                onLeaveRoom={(forceLocal) =>
                  runAction(
                    forceLocal ? "Removing Soul Link room locally..." : "Leaving Soul Link room...",
                    async () => {
                      await api.leaveSyncRoom(room.roomId, forceLocal);
                      setOpenRoomId((id) => (id === room.roomId ? null : id));
                    },
                  )
                }
                onClose={
                  isActiveRoom
                    ? undefined
                    : () => {
                        setOpenRoomId(null);
                        selectWorkspace("challenges");
                      }
                }
              />
            </div>
          );
        })}

        {activeRunning && activeTracker && (
          <div hidden={currentWorkspace !== "live" || currentLivePane !== "tracker"}>
            <TrackerPanel
              title="Live Attempt Tracker"
              view={activeTracker}
              linkedStatusByPokemonId={activeLocalLinkedStatus}
              busy={Boolean(busy)}
              onCorrect={(payload) => handleApplyCorrection(activeTracker.attemptId, payload)}
            />
          </div>
        )}

        {inspectedTracker && !inspectedIsActive && (
          <div hidden={currentWorkspace !== "inspection"}>
            <TrackerPanel
              title={`Attempt Tracker — ${inspectedTracker.label}`}
              view={inspectedTracker.view}
              linkedStatusByPokemonId={inspectedTracker.view.linkedStatusByPokemonId}
              busy={Boolean(busy)}
              onCorrect={(payload) =>
                handleApplyCorrection(inspectedTracker.view.attemptId, payload)
              }
              onClose={() => {
                inspectReqSeq.current += 1;
                setInspectedTracker(null);
                selectWorkspace("challenges");
              }}
            />
          </div>
        )}

        <section
          hidden={currentWorkspace !== "setup"}
          className="rounded-xl border border-slate-800 bg-slate-900/60 p-3"
        >
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Tool Setup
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

        <section
          hidden={currentWorkspace !== "challenges"}
          className="rounded-xl border border-slate-800 bg-slate-900/60 p-3"
        >
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
            Challenges &amp; Attempts
          </h2>
          <details className="mt-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
            <summary className="cursor-pointer text-xs font-semibold text-slate-200">
              New Challenge
            </summary>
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
                  <p className="truncate font-mono text-xs text-slate-400">
                    Preset: {newPresetPath}
                  </p>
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
                <RulesSummaryBar
                  rules={newRules}
                  includeSoulLink={newMode === "soul_link"}
                  disabled={Boolean(busy)}
                  onConfigure={() => setNewRulesModalOpen(true)}
                />
              </div>
            </div>
          </details>
          {challenges.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">
              No challenges yet. Open New Challenge to choose a ROM.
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
                            onClick={() => openRoom(room)}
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
                        {(!room || ch.mode === "solo") && (
                          <button
                            type="button"
                            disabled={Boolean(busy)}
                            onClick={() => setEditingChallengeRulesId(ch.id)}
                            className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                          >
                            Rules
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
                        initialRules={ch.rules}
                        latestAttemptId={latestAttempt?.id ?? null}
                        rulePresets={rulePresets}
                        busy={Boolean(busy)}
                        onSaveRulePreset={handleSaveRulePreset}
                        onDeleteRulePreset={handleDeleteRulePreset}
                        onCreate={(input) =>
                          runAction("Creating Soul Link room...", async () => {
                            const createdRoom = await api.createSyncRoom(input);
                            setRoomSetupChallengeId(null);
                            openRoom(createdRoom);
                          })
                        }
                        onJoin={(input) =>
                          runAction("Joining Soul Link room...", async () => {
                            const joinedRoom = await api.joinSyncRoom(input);
                            setRoomSetupChallengeId(null);
                            openRoom(joinedRoom);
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
                                    setLivePane(null);
                                    setWorkspace(null);
                                    window.scrollTo(0, 0);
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

      {newRulesModalOpen && (
        <RulesModal
          title="New Challenge Rules"
          mode={newMode}
          initialRules={newRules}
          presets={rulePresets}
          busy={Boolean(busy)}
          onSavePreset={handleSaveRulePreset}
          onDeletePreset={handleDeleteRulePreset}
          onApply={(rules) => {
            setNewRules(rules);
            setNewRulesModalOpen(false);
          }}
          onClose={() => setNewRulesModalOpen(false)}
        />
      )}

      {editingChallengeRulesId &&
        (() => {
          const ch = challenges.find((c) => c.id === editingChallengeRulesId);
          if (!ch) return null;
          const activeAttemptForCh =
            session?.challengeId === ch.id && session.attemptId
              ? session.attemptId
              : (ch.attempts[0]?.id ?? null);
          return (
            <RulesModal
              title={`Rules — ${ch.name}`}
              mode={ch.mode}
              initialRules={ch.rules}
              presets={rulePresets}
              showApplyMode={Boolean(activeAttemptForCh)}
              busy={Boolean(busy)}
              onSavePreset={handleSaveRulePreset}
              onDeletePreset={handleDeleteRulePreset}
              onApply={async (rules, applyMode) => {
                const ok = await runAction("Updating challenge rules...", async () => {
                  await api.updateChallengeRules({
                    challengeId: ch.id,
                    rules,
                    applyMode,
                    attemptId: activeAttemptForCh,
                  });
                });
                if (ok) {
                  setEditingChallengeRulesId(null);
                }
              }}
              onClose={() => setEditingChallengeRulesId(null)}
            />
          );
        })()}
    </div>
  );
}
