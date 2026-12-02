import {
  DEFAULT_RUN_RULES,
  DEFAULT_SYNC_SERVER_URL,
  formatGameDisplayName,
  type AttemptStatus,
  type AttemptTrackerView,
  type ChallengeMode,
  type ChallengeWithAttempts,
  type CreateSyncRoomInput,
  type EditPartyPokemonInput,
  type JoinSyncRoomInput,
  type LevelCapOverride,
  type LiveGameState,
  type LiveSessionStatus,
  type PlayerCorrectionPayload,
  type RomIdentity,
  type RuleApplyMode,
  type RulePresetRecord,
  type RunRules,
  type SaveRulePresetInput,
  type SoulLinkOverridePayload,
  type SoulLinkRoomSnapshot,
  type SoulLinkRules,
  type SpawnPokemonInput,
  type ToolSettings,
  type ToolStatus,
} from "@lockin/domain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type Workspace = "live" | "challenges" | "setup" | "room" | "inspection";
export type LivePane = "soul-link" | "tracker";

export function useLockinApp() {
  const api = window.lockin;
  const [settings, setSettings] = useState<ToolSettings>({
    bizhawkPath: null,
    randomizerJarPath: null,
    javaPath: "java",
    syncServerUrl: DEFAULT_SYNC_SERVER_URL,
    hideUnseenTrainerPokemon: true,
    spriteStyle: "gen5-animated",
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

  const runAction = useCallback(
    async (label: string, fn: () => Promise<void>): Promise<boolean> => {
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
    },
    [refreshData],
  );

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
        setInspectedTracker((prev) =>
          prev && prev.view.attemptId === nextAttemptId ? null : prev,
        );
      } else if (prevAttemptId && inspectedAttemptIdRef.current === prevAttemptId) {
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

  const selectWorkspace = useCallback((next: Workspace) => {
    setWorkspace(next);
    window.scrollTo(0, 0);
  }, []);

  const selectLivePane = useCallback(
    (next: LivePane) => {
      setLivePane(next);
      selectWorkspace("live");
    },
    [selectWorkspace],
  );

  const openRoom = useCallback(
    (room: SoulLinkRoomSnapshot) => {
      setOpenRoomId(room.roomId);
      if (activeRunning && room.challengeId === session?.challengeId) {
        selectLivePane("soul-link");
      } else {
        selectWorkspace("room");
      }
    },
    [activeRunning, selectLivePane, selectWorkspace, session?.challengeId],
  );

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
    if (!api) return Promise.reject(new Error("Desktop preload bridge unavailable."));
    return api.getLiveBag();
  }, [api]);

  const handleApplyBagEdits = useCallback(
    (edits: readonly { readonly itemId: number; readonly quantity: number }[]) => {
      if (!api) return Promise.reject(new Error("Desktop preload bridge unavailable."));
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
    if (!api) return Promise.reject(new Error("Desktop preload bridge unavailable."));
    return api.getLivePokemonEditor();
  }, [api]);

  const handleSpawnPokemon = useCallback(
    (input: SpawnPokemonInput) => {
      if (!api) return Promise.reject(new Error("Desktop preload bridge unavailable."));
      return api.spawnPokemon(input);
    },
    [api],
  );

  const handleEditPartyPokemon = useCallback(
    (input: EditPartyPokemonInput) => {
      if (!api) return Promise.reject(new Error("Desktop preload bridge unavailable."));
      return api.editPartyPokemon(input);
    },
    [api],
  );

  const handleUndoLastPokemonEdit = useCallback(() => {
    if (!api) return Promise.reject(new Error("Desktop preload bridge unavailable."));
    return api.undoLastPokemonEdit();
  }, [api]);

  const handleSetDebugPokemonIgnored = useCallback(
    (instanceKey: string, ignored: boolean) => {
      if (!api) return Promise.reject(new Error("Desktop preload bridge unavailable."));
      return api.setDebugPokemonIgnored({ instanceKey, ignored });
    },
    [api],
  );

  const handlePickTool = useCallback(
    async (field: "bizhawkPath" | "randomizerJarPath") => {
      if (!api) return;
      const picked = await api.pickFile(field === "bizhawkPath" ? "bizhawk" : "randomizer");
      if (!picked) return;
      await runAction("Saving tool path...", async () => {
        await api.saveSettings({ ...settings, [field]: picked });
      });
    },
    [api, runAction, settings],
  );

  const handleSaveSettingsPatch = useCallback(
    (label: string, patch: Partial<ToolSettings>) => {
      if (!api) return Promise.resolve(false);
      return runAction(label, async () => {
        await api.saveSettings({ ...settings, ...patch });
      });
    },
    [api, runAction, settings],
  );

  const handlePickRom = useCallback(async () => {
    if (!api) return;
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
  }, [api]);

  const handlePickPreset = useCallback(async () => {
    if (!api) return;
    const picked = await api.pickFile("preset");
    if (picked) setNewPresetPath(picked);
  }, [api]);

  const handleCreateChallenge = useCallback(async () => {
    if (!api || !newRomPath || !newRomInfo || !newName.trim()) return;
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
  }, [
    api,
    newMode,
    newName,
    newPresetPath,
    newRomInfo,
    newRomPath,
    newRules,
    randomizeFirst,
    runAction,
  ]);

  const handleExportTrace = useCallback(async () => {
    if (!api) return;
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
  }, [api]);

  const handleInspectAttempt = useCallback(
    async (attemptId: string, label: string) => {
      if (!api) return;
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
    },
    [activeRunning, activeTracker?.attemptId, api, selectLivePane, selectWorkspace],
  );

  const handleCloseInspection = useCallback(() => {
    inspectReqSeq.current += 1;
    setInspectedTracker(null);
    selectWorkspace("challenges");
  }, [selectWorkspace]);

  const handleApplyCorrection = useCallback(
    async (attemptId: string, payload: PlayerCorrectionPayload) => {
      if (!api) return;
      setError(null);
      try {
        const updated = await api.applyPlayerCorrection(attemptId, payload);
        setInspectedTracker((prev) =>
          prev && prev.view.attemptId === attemptId ? { ...prev, view: updated } : prev,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        throw err;
      }
    },
    [api],
  );

  const handleSaveCheckpoint = useCallback(() => {
    if (!api) return Promise.resolve(false);
    return runAction("Saving checkpoint...", async () => {
      await api.saveCheckpoint();
    });
  }, [api, runAction]);

  const handleCloseSession = useCallback(
    (saveBeforeClose: boolean) => {
      if (!api) return Promise.resolve(false);
      return runAction(
        saveBeforeClose ? "Saving & closing BizHawk..." : "Closing BizHawk without saving...",
        async () => {
          await api.closeSession(saveBeforeClose);
        },
      );
    },
    [api, runAction],
  );

  const handleCreateAttempt = useCallback(
    (challengeId: string, randomize: boolean) => {
      if (!api) return Promise.resolve(false);
      return runAction("Generating fresh randomized attempt...", async () => {
        await api.createAttempt(challengeId, randomize);
      });
    },
    [api, runAction],
  );

  const handleSetAttemptStatus = useCallback(
    (attemptId: string, status: AttemptStatus) => {
      if (!api) return Promise.resolve(false);
      return runAction("Updating attempt status...", async () => {
        await api.setAttemptStatus(attemptId, status);
      });
    },
    [api, runAction],
  );

  const handleLaunchAttempt = useCallback(
    (attemptId: string) => {
      if (!api) return Promise.resolve(false);
      return runAction("Launching BizHawk...", async () => {
        await api.launchAttempt(attemptId);
        setLivePane(null);
        setWorkspace(null);
        window.scrollTo(0, 0);
      });
    },
    [api, runAction],
  );

  const handleUpdateChallengeRules = useCallback(
    async (input: {
      readonly challengeId: string;
      readonly rules: RunRules;
      readonly applyMode?: RuleApplyMode;
      readonly attemptId?: string | null;
    }) => {
      if (!api) return false;
      const ok = await runAction("Updating challenge rules...", async () => {
        await api.updateChallengeRules(input);
      });
      if (ok) {
        setEditingChallengeRulesId(null);
      }
      return ok;
    },
    [api, runAction],
  );

  const handleCreateSyncRoom = useCallback(
    (input: CreateSyncRoomInput) => {
      if (!api) return Promise.resolve(false);
      return runAction("Creating Soul Link room...", async () => {
        const createdRoom = await api.createSyncRoom(input);
        setRoomSetupChallengeId(null);
        openRoom(createdRoom);
      });
    },
    [api, openRoom, runAction],
  );

  const handleJoinSyncRoom = useCallback(
    (input: JoinSyncRoomInput) => {
      if (!api) return Promise.resolve(false);
      return runAction("Joining Soul Link room...", async () => {
        const joinedRoom = await api.joinSyncRoom(input);
        setRoomSetupChallengeId(null);
        openRoom(joinedRoom);
      });
    },
    [api, openRoom, runAction],
  );

  const handleBindSyncAttempt = useCallback(
    (roomId: string, runNumber: number, attemptId: string) => {
      if (!api) return Promise.resolve(false);
      return runAction("Binding attempt to Soul Link run...", async () => {
        await api.bindSyncAttempt({ roomId, runNumber, attemptId });
      });
    },
    [api, runAction],
  );

  const handleStartSyncRun = useCallback(
    (roomId: string, expectedActiveRunNumber: number, boundAttemptId: string | null) => {
      if (!api) return Promise.resolve(false);
      return runAction("Starting new Soul Link run...", async () => {
        await api.startSyncRun({ roomId, expectedActiveRunNumber, boundAttemptId });
      });
    },
    [api, runAction],
  );

  const handleUpdateSyncRules = useCallback(
    (roomId: string, rules: SoulLinkRules, applyMode: RuleApplyMode) => {
      if (!api) return Promise.resolve(false);
      return runAction("Updating Soul Link rules...", async () => {
        await api.updateSyncRules({ roomId, rules, applyMode });
      });
    },
    [api, runAction],
  );

  const handleApplySoulLinkOverride = useCallback(
    (roomId: string, runNumber: number, override: SoulLinkOverridePayload) => {
      if (!api) return Promise.resolve(false);
      return runAction("Updating Soul Link pair...", async () => {
        await api.applySoulLinkOverride({ roomId, runNumber, override });
      });
    },
    [api, runAction],
  );

  const handleLeaveSyncRoom = useCallback(
    (roomId: string, forceLocal = false) => {
      if (!api) return Promise.resolve(false);
      return runAction(
        forceLocal ? "Removing Soul Link room locally..." : "Leaving Soul Link room...",
        async () => {
          await api.leaveSyncRoom(roomId, forceLocal);
          setOpenRoomId((id) => (id === roomId ? null : id));
        },
      );
    },
    [api, runAction],
  );

  const canSaveCheckpoint = Boolean(
    session && session.state === "connected" && !session.restoreFailed && !busy,
  );
  const inspectedIsActive = Boolean(
    activeRunning &&
    activeTracker &&
    inspectedTracker &&
    inspectedTracker.view.attemptId === activeTracker.attemptId,
  );
  const syncRoomByChallengeId = useMemo(
    () => new Map(syncRooms.map((r) => [r.challengeId, r])),
    [syncRooms],
  );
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
  const currentWorkspace: Workspace = workspaces.some(
    (item) => item.id === workspace && item.available,
  )
    ? (workspace ?? (activeRunning ? "live" : "challenges"))
    : activeRunning
      ? "live"
      : "challenges";
  const currentLivePane: LivePane =
    activeSessionRoom && (!activeTracker || livePane !== "tracker") ? "soul-link" : "tracker";
  const toolsMissing = Boolean(toolStatus && (!toolStatus.bizhawkOk || !toolStatus.javaOk));

  return {
    bridgeAvailable: Boolean(api),
    settings,
    syncUrlDraft,
    setSyncUrlDraft,
    toolStatus,
    challenges,
    rulePresets,
    syncRooms,
    bagDrawerOpen,
    setBagDrawerOpen,
    pokemonDrawerOpen,
    setPokemonDrawerOpen,
    openRoomId,
    setOpenRoomId,
    roomSetupChallengeId,
    setRoomSetupChallengeId,
    session,
    liveState,
    activeTracker,
    inspectedTracker,
    setInspectedTracker,
    hasTrace,
    notice,
    setNotice,
    busy,
    error,
    setError,
    newName,
    setNewName,
    newMode,
    setNewMode,
    newRomInfo,
    newPresetPath,
    newRules,
    setNewRules,
    newRulesModalOpen,
    setNewRulesModalOpen,
    editingChallengeRulesId,
    setEditingChallengeRulesId,
    randomizeFirst,
    setRandomizeFirst,
    activeRunning,
    activeSessionRoom,
    activeLocalLinkedStatus,
    partyMismatchesByInstance,
    partyLinkWarnings,
    deadInstanceKeys,
    linkedDeadLabelsByInstance,
    canSaveCheckpoint,
    inspectedIsActive,
    syncRoomByChallengeId,
    otherRoom,
    workspaces,
    currentWorkspace,
    currentLivePane,
    toolsMissing,
    selectWorkspace,
    selectLivePane,
    openRoom,
    handleSetLevelCapOverride,
    handleLoadBag,
    handleApplyBagEdits,
    handleSetE4ItemsUsed,
    handleSaveRulePreset,
    handleDeleteRulePreset,
    handleLoadPokemonEditor,
    handleSpawnPokemon,
    handleEditPartyPokemon,
    handleUndoLastPokemonEdit,
    handleSetDebugPokemonIgnored,
    handlePickTool,
    handleSaveSettingsPatch,
    handlePickRom,
    handlePickPreset,
    handleCreateChallenge,
    handleExportTrace,
    handleInspectAttempt,
    handleCloseInspection,
    handleApplyCorrection,
    handleSaveCheckpoint,
    handleCloseSession,
    handleCreateAttempt,
    handleSetAttemptStatus,
    handleLaunchAttempt,
    handleUpdateChallengeRules,
    handleCreateSyncRoom,
    handleJoinSyncRoom,
    handleBindSyncAttempt,
    handleStartSyncRun,
    handleUpdateSyncRules,
    handleApplySoulLinkOverride,
    handleLeaveSyncRoom,
  };
}
