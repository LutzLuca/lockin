import {
  DEFAULT_SYNC_SERVER_URL,
  formatGameDisplayName,
  type AppInfo,
  type AttemptCheckpointRecord,
  type AttemptStatus,
  type AttemptTrackerView,
  type ChallengeWithAttempts,
  type CreateChallengeInput,
  type CreateSyncRoomInput,
  type EditPartyPokemonInput,
  type ImportedRnqsPreset,
  type JoinSyncRoomInput,
  type LevelCapOverride,
  type LiveGameState,
  type LiveSessionStatus,
  type PlayerCorrectionPayload,
  type RandomizerPresetRecord,
  type RomLibraryEntry,
  type RuleApplyMode,
  type RulePresetRecord,
  type RunRules,
  type SaveRandomizerPresetInput,
  type SaveRulePresetInput,
  type SoulLinkOverridePayload,
  type SoulLinkRoomSnapshot,
  type SpawnPokemonInput,
  type ToolSettings,
  type ToolStatus,
  type UpdateCheckResult,
  type UpdateRoomSetupInput,
} from "@lockin/domain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

export type Workspace = "live" | "challenges" | "setup" | "library" | "room" | "inspection";
export type LiveSubTab = "live" | "links" | "areas" | "roster" | "graveyard";
export interface PendingAction {
  readonly label: string;
  readonly kind: "checkpoint" | "save-close" | "other";
}
export type ToolDrawer = "bag" | "pokemon" | "checkpoints";

export function useLockinApp() {
  const api = window.lockin;
  const [settings, setSettings] = useState<ToolSettings>({
    bizhawkPath: null,
    randomizerJarPath: null,
    javaPath: "java",
    syncServerUrl: DEFAULT_SYNC_SERVER_URL,
    hideUnseenTrainerPokemon: true,
    showStatusEffects: false,
    showAbilitiesAndItems: false,
    spriteStyle: "gen5-animated",
    autoCheckpointEnabled: true,
    autoCheckpointIntervalMinutes: 5,
    autoCheckpointOnMilestones: true,
    autoCheckpointMaxCount: 5,
  });
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [updateBannerDismissedVersion, setUpdateBannerDismissedVersion] = useState<string | null>(
    null,
  );
  const [toolStatus, setToolStatus] = useState<ToolStatus | null>(null);
  const [romLibrary, setRomLibrary] = useState<readonly RomLibraryEntry[]>([]);
  const [challenges, setChallenges] = useState<readonly ChallengeWithAttempts[]>([]);
  const [rulePresets, setRulePresets] = useState<readonly RulePresetRecord[]>([]);
  const [randomizerPresets, setRandomizerPresets] = useState<readonly RandomizerPresetRecord[]>([]);
  const [syncRooms, setSyncRooms] = useState<readonly SoulLinkRoomSnapshot[]>([]);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [liveTab, setLiveTab] = useState<LiveSubTab>("live");
  const [activeToolDrawer, setActiveToolDrawer] = useState<ToolDrawer | null>(null);
  const [steadyRepelBusy, setSteadyRepelBusy] = useState(false);
  const [openRoomId, setOpenRoomId] = useState<string | null>(null);
  const [session, setSession] = useState<LiveSessionStatus | null>(null);
  const [liveState, setLiveState] = useState<LiveGameState | null>(null);
  const [activeTracker, setActiveTracker] = useState<AttemptTrackerView | null>(null);
  const [inspectedTracker, setInspectedTracker] = useState<{
    readonly label: string;
    readonly view: AttemptTrackerView;
  } | null>(null);
  const [hasTrace, setHasTrace] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<PendingAction | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingChallengeRulesId, setEditingChallengeRulesId] = useState<string | null>(null);

  const inspectReqSeq = useRef(0);
  const lastSeenCheckpointPath = useRef<string | null>(null);
  const lastSeenRewindId = useRef<string | null>(null);
  const lastSyncProvisionKey = useRef<string>("");
  const receivedSessionPush = useRef(false);
  const receivedLivePush = useRef(false);
  const receivedTrackerPush = useRef(false);
  const receivedSyncPush = useRef(false);
  const syncPushSeq = useRef(0);
  const prevActiveAttemptRef = useRef<string | null>(null);
  const lastLaunchedAttemptIdRef = useRef<string | null>(null);
  const inspectedAttemptIdRef = useRef<string | null>(null);

  useEffect(() => {
    inspectedAttemptIdRef.current = inspectedTracker?.view.attemptId ?? null;
  }, [inspectedTracker]);

  const activeSessionAttemptId = session?.attemptId ?? null;

  const refreshData = useCallback(async () => {
    if (!api) return;
    const startSyncSeq = syncPushSeq.current;
    const [s, ts, roms, ch, presets, randoPresets, rooms] = await Promise.all([
      api.getSettings(),
      api.checkToolStatus(),
      api.listRomLibrary(),
      api.listChallenges(),
      api.listRulePresets(),
      api.listRandomizerPresets(),
      api.listSyncRooms(),
    ]);
    setSettings(s);
    setToolStatus(ts);
    setRomLibrary(roms);
    setChallenges(ch);
    setRulePresets(presets);
    setRandomizerPresets(randoPresets);
    if (syncPushSeq.current === startSyncSeq) {
      setSyncRooms(rooms);
    }
  }, [api]);

  const runAction = useCallback(
    async (
      label: string,
      fn: () => Promise<void>,
      kind: PendingAction["kind"] = "other",
    ): Promise<boolean> => {
      setBusy({ label, kind });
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
        setActiveToolDrawer(null);
      } else {
        setActiveToolDrawer((current) => {
          if (current === "bag" && !next.capabilities.bagEditor) return null;
          if (current === "pokemon" && !next.capabilities.pokemonEditor) return null;
          return current;
        });
      }
      const launchedNewAttempt =
        next.state === "launching" &&
        next.attemptId !== null &&
        next.attemptId !== lastLaunchedAttemptIdRef.current;
      if (launchedNewAttempt) {
        lastLaunchedAttemptIdRef.current = next.attemptId;
        setActiveToolDrawer(null);
        setLiveTab("live");
        setWorkspace(null);
      } else if (next.attemptId !== null) {
        lastLaunchedAttemptIdRef.current = next.attemptId;
      }
      const cpChanged = next.lastCheckpointPath !== lastSeenCheckpointPath.current;
      if (cpChanged) {
        lastSeenCheckpointPath.current = next.lastCheckpointPath;
      }
      const nextRewind = next.lastRewind;
      const rewindChanged = nextRewind !== null && nextRewind.id !== lastSeenRewindId.current;
      if (rewindChanged) {
        lastSeenRewindId.current = nextRewind.id;
        if (nextRewind.reason !== "checkpoint_restore") {
          const count = nextRewind.discardedEventCount;
          const evWord = count === 1 ? "event" : "events";
          if (nextRewind.checkpointLabel) {
            setNotice(
              `Tracker rewound ${count} unsaved ${evWord} to match "${nextRewind.checkpointLabel}".`,
            );
          } else if (nextRewind.targetSeq === 0) {
            setNotice(`Tracker cleared ${count} unsaved ${evWord} (no saved checkpoint yet).`);
          } else {
            setNotice(`Tracker rewound ${count} unsaved ${evWord} to match last checkpoint.`);
          }
        }
        if (inspectedAttemptIdRef.current === nextRewind.attemptId) {
          const rewoundAttemptId = nextRewind.attemptId;
          const reqSeq = ++inspectReqSeq.current;
          void api
            .getAttemptTrackerView(rewoundAttemptId)
            .then((fresh) => {
              if (!cancelled && inspectReqSeq.current === reqSeq) {
                setInspectedTracker((curr) =>
                  curr && curr.view.attemptId === rewoundAttemptId
                    ? { ...curr, view: fresh }
                    : curr,
                );
              }
            })
            .catch(() => undefined);
        }
      }
      if (next.state === "idle" || cpChanged || rewindChanged || launchedNewAttempt) {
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
      const provisionKey = nextRooms
        .map(
          (r) =>
            `${r.roomId}:${r.challengeId ?? ""}:${r.activeRunNumber}:${r.projected.members.find((m) => m.isLocal)?.boundAttemptId ?? ""}:${r.stats?.allRunsTotal.totalKilledMons ?? 0}:${r.stats?.allRunsTotal.bestBadgesReached ?? -1}`,
        )
        .join("|");
      if (provisionKey !== lastSyncProvisionKey.current) {
        lastSyncProvisionKey.current = provisionKey;
        void api.listChallenges().then((list) => {
          if (!cancelled) setChallenges(list);
        });
      }
    });

    void api.getSessionStatus().then((initialSess) => {
      if (!cancelled && !receivedSessionPush.current) {
        lastSeenCheckpointPath.current = initialSess.lastCheckpointPath;
        lastSeenRewindId.current = initialSess.lastRewind?.id ?? null;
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
      api.getAppInfo(),
      api.getSettings(),
      api.checkToolStatus(),
      api.listRomLibrary(),
      api.listChallenges(),
      api.listRulePresets(),
      api.listRandomizerPresets(),
      api.hasDebugTrace(),
    ])
      .then(([info, s, ts, roms, ch, presets, randoPresets, traceAvailable]) => {
        if (cancelled) return;
        setAppInfo(info);
        setSettings(s);
        setToolStatus(ts);
        setRomLibrary(roms);
        setChallenges(ch);
        setRulePresets(presets);
        setRandomizerPresets(randoPresets);
        setHasTrace((prev) => prev || traceAvailable);
        if (info.isPackaged) {
          void api
            .checkForUpdates()
            .then((result) => {
              if (!cancelled && result.status !== "unavailable") {
                setUpdateInfo(result);
              }
            })
            .catch(() => undefined);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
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
  const activeRoomBoundToAttempt = useMemo(() => {
    if (!activeSessionRoom || !activeAttemptId) return null;
    const localMember = activeSessionRoom.projected.members.find((m) => m.isLocal);
    return localMember?.boundAttemptId === activeAttemptId ? activeSessionRoom : null;
  }, [activeSessionRoom, activeAttemptId]);
  const activeLocalLinkedStatus = useMemo(
    () =>
      activeRoomBoundToAttempt?.projected.members.find((m) => m.isLocal)?.pokemonEffectiveStatus,
    [activeRoomBoundToAttempt],
  );
  const partyMismatchesByInstance = useMemo(() => {
    const record = activeRoomBoundToAttempt?.projected.members.find(
      (m) => m.isLocal,
    )?.partyMismatchByInstanceKey;
    if (!record) return undefined;
    const map = new Map(Object.entries(record));
    return map.size > 0 ? map : undefined;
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

  const selectWorkspace = useCallback(
    (next: Workspace) => {
      setWorkspace(next);
      window.scrollTo(0, 0);
      if (next === "challenges" && api) {
        void api
          .listChallenges()
          .then((list) => setChallenges(list))
          .catch(() => undefined);
      }
    },
    [api],
  );

  const openRoom = useCallback(
    (room: SoulLinkRoomSnapshot) => {
      setOpenRoomId(room.roomId);
      if (activeRunning && room.challengeId === session?.challengeId) {
        setLiveTab("links");
        selectWorkspace("live");
      } else {
        selectWorkspace("room");
      }
    },
    [activeRunning, selectWorkspace, session?.challengeId],
  );

  const handleSetLevelCapOverride = useCallback(
    async (override: LevelCapOverride | null) => {
      if (!api || !activeSessionAttemptId) return;
      setBusy({ label: "Updating level cap...", kind: "other" });
      setError(null);
      try {
        await api.setAttemptLevelCapOverride({ attemptId: activeSessionAttemptId, override });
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

  const handleSetSteadyRepel = useCallback(
    async (enabled: boolean) => {
      if (!api) return;
      setSteadyRepelBusy(true);
      setError(null);
      try {
        const nextStatus = await api.setSteadyRepel(enabled);
        setSession((prev) => (prev ? { ...prev, steadyRepel: nextStatus } : prev));
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setSteadyRepelBusy(false);
      }
    },
    [api],
  );

  const handleSetE4ItemsUsed = useCallback(
    async (count: number) => {
      if (!api || !activeSessionAttemptId) return;
      setError(null);
      try {
        await api.applyPlayerCorrection({
          attemptId: activeSessionAttemptId,
          payload: {
            type: "player_correction",
            action: "set_e4_items_used",
            count,
          },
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

  const handleSaveRandomizerPreset = useCallback(
    async (input: SaveRandomizerPresetInput): Promise<RandomizerPresetRecord | null> => {
      if (!api) return null;
      setError(null);
      try {
        const saved = await api.saveRandomizerPreset(input);
        const list = await api.listRandomizerPresets();
        setRandomizerPresets(list);
        return saved;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return null;
      }
    },
    [api],
  );

  const handleDeleteRandomizerPreset = useCallback(
    async (id: string): Promise<boolean> => {
      if (!api) return false;
      setError(null);
      try {
        await api.deleteRandomizerPreset(id);
        const list = await api.listRandomizerPresets();
        setRandomizerPresets(list);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        return false;
      }
    },
    [api],
  );

  const handleImportRnqsPreset = useCallback(async (): Promise<ImportedRnqsPreset | null> => {
    if (!api) return null;
    const picked = await api.pickFile("preset");
    if (!picked) return null;
    return api.importRnqsPreset(picked);
  }, [api]);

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

  const handleCheckForUpdates = useCallback(async () => {
    if (!api) return;
    setCheckingUpdates(true);
    try {
      const result = await api.checkForUpdates();
      setUpdateInfo(result);
      if (result.status === "update_available") {
        setUpdateBannerDismissedVersion(null);
      }
    } finally {
      setCheckingUpdates(false);
    }
  }, [api]);

  const handleOpenReleaseUrl = useCallback(
    async (url: string) => {
      if (!api) return;
      try {
        await api.openReleaseUrl(url);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [api],
  );

  const handleDismissUpdateBanner = useCallback(() => {
    if (updateInfo?.latestVersion) {
      setUpdateBannerDismissedVersion(updateInfo.latestVersion);
    }
  }, [updateInfo]);

  const handlePickTool = useCallback(
    async (field: "bizhawkPath" | "randomizerJarPath" | "javaPath") => {
      if (!api) return;
      const pickerKind =
        field === "bizhawkPath" ? "bizhawk" : field === "randomizerJarPath" ? "randomizer" : "java";
      const picked = await api.pickFile(pickerKind);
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

  const handleAddRomToLibrary = useCallback(async (): Promise<RomLibraryEntry | null> => {
    if (!api) return null;
    const picked = await api.pickFile("rom");
    if (!picked) return null;
    const result: { entry: RomLibraryEntry | null } = { entry: null };
    const ok = await runAction("Adding ROM to library...", async () => {
      result.entry = await api.addRomToLibrary(picked);
    });
    if (ok && result.entry) {
      setNotice(
        `Added ${formatGameDisplayName(result.entry.gameId, result.entry.language)} [${result.entry.gameCode}] to ROM Library.`,
      );
      return result.entry;
    }
    return null;
  }, [api, runAction]);

  const handleScanRomFolder = useCallback(async () => {
    if (!api) return;
    const picked = await api.pickFile("rom_folder");
    if (!picked) return;
    const result: { summary: string | null } = { summary: null };
    const ok = await runAction("Scanning folder for supported ROMs...", async () => {
      const res = await api.scanRomFolderToLibrary(picked);
      const parts: string[] = [];
      if (res.added > 0) parts.push(`${res.added} added`);
      if (res.updated > 0) parts.push(`${res.updated} updated`);
      if (res.skippedUnsupported > 0) parts.push(`${res.skippedUnsupported} unsupported skipped`);
      result.summary =
        parts.length > 0 ? `ROM scan complete: ${parts.join(", ")}.` : "No ROMs found.";
    });
    if (ok && result.summary) {
      setNotice(result.summary);
    }
  }, [api, runAction]);

  const handleRemoveRomFromLibrary = useCallback(
    (id: string) => {
      if (!api) return Promise.resolve(false);
      return runAction("Removing ROM from library...", async () => {
        await api.removeRomFromLibrary(id);
      });
    },
    [api, runAction],
  );

  const handlePickPreset = useCallback(async (): Promise<string | null> => {
    if (!api) return null;
    return api.pickFile("preset");
  }, [api]);

  const handleCreateChallenge = useCallback(
    (input: CreateChallengeInput) => {
      if (!api) return Promise.resolve(false);
      return runAction("Preparing Solo challenge & Attempt #1...", async () => {
        await api.createChallenge(input);
      });
    },
    [api, runAction],
  );

  const handleDeleteChallenge = useCallback(
    async (challengeId: string) => {
      if (!api) return false;
      const target = challenges.find((c) => c.id === challengeId);
      const ok = await runAction("Removing challenge...", async () => {
        await api.deleteChallenge(challengeId);
        if (target) {
          const deletedAttemptIds = new Set(target.attempts.map((a) => a.id));
          setInspectedTracker((prev) =>
            prev && deletedAttemptIds.has(prev.view.attemptId) ? null : prev,
          );
        }
      });
      if (ok && target) {
        setNotice(`Removed challenge "${target.name}".`);
      }
      return ok;
    },
    [api, challenges, runAction],
  );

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
        setLiveTab("areas");
        selectWorkspace("live");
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
    [activeRunning, activeTracker?.attemptId, api, selectWorkspace],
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
        const updated = await api.applyPlayerCorrection({ attemptId, payload });
        setInspectedTracker((prev) =>
          prev && prev.view.attemptId === attemptId ? { ...prev, view: updated } : prev,
        );
        void api
          .listChallenges()
          .then((list) => setChallenges(list))
          .catch(() => undefined);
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
    return runAction(
      "Saving checkpoint...",
      async () => {
        await api.saveCheckpoint();
      },
      "checkpoint",
    );
  }, [api, runAction]);

  const handleListAttemptCheckpoints = useCallback(
    async (attemptId: string): Promise<readonly AttemptCheckpointRecord[]> => {
      if (!api) return [];
      return api.listAttemptCheckpoints(attemptId);
    },
    [api],
  );

  const connectedAttemptId = session?.state === "connected" ? session.attemptId : null;

  const handleRestoreAttemptCheckpoint = useCallback(
    (attemptId: string, checkpointId: string, confirmWipeRollback?: boolean) => {
      if (!api) return Promise.resolve(false);
      const isLive = connectedAttemptId === attemptId;
      return runAction(
        isLive ? "Loading checkpoint into BizHawk..." : "Setting active checkpoint...",
        async () => {
          const restored = await api.restoreAttemptCheckpoint({
            attemptId,
            checkpointId,
            ...(confirmWipeRollback !== undefined ? { confirmWipeRollback } : {}),
          });
          if (inspectedAttemptIdRef.current === attemptId) {
            const fresh = await api.getAttemptTrackerView(attemptId);
            setInspectedTracker((prev) =>
              prev && prev.view.attemptId === attemptId ? { ...prev, view: fresh } : prev,
            );
          }
          setNotice(
            isLive
              ? `Loaded checkpoint (${restored.label ?? restored.kind}).`
              : `Active checkpoint set to ${restored.label ?? restored.kind}.`,
          );
        },
      );
    },
    [api, connectedAttemptId, runAction],
  );

  const handleRestoreAndLaunchCheckpoint = useCallback(
    (attemptId: string, checkpointId: string, confirmWipeRollback?: boolean) => {
      if (!api) return Promise.resolve(false);
      return runAction("Restoring checkpoint and launching BizHawk...", async () => {
        await api.restoreAttemptCheckpoint({
          attemptId,
          checkpointId,
          ...(confirmWipeRollback !== undefined ? { confirmWipeRollback } : {}),
        });
        await api.launchAttempt(attemptId);
        setLiveTab("live");
        setWorkspace(null);
        window.scrollTo(0, 0);
      });
    },
    [api, runAction],
  );

  const handleDeleteAttemptCheckpoint = useCallback(
    (attemptId: string, checkpointId: string, confirmWipeRollback?: boolean) => {
      if (!api) return Promise.resolve(false);
      return runAction("Deleting checkpoint...", async () => {
        await api.deleteAttemptCheckpoint({
          attemptId,
          checkpointId,
          ...(confirmWipeRollback !== undefined ? { confirmWipeRollback } : {}),
        });
        if (inspectedAttemptIdRef.current === attemptId) {
          const fresh = await api.getAttemptTrackerView(attemptId);
          setInspectedTracker((prev) =>
            prev && prev.view.attemptId === attemptId ? { ...prev, view: fresh } : prev,
          );
        }
        setNotice("Checkpoint deleted.");
      });
    },
    [api, runAction],
  );

  const handleCloseSession = useCallback(
    (saveBeforeClose: boolean) => {
      if (!api) return Promise.resolve(false);
      return runAction(
        saveBeforeClose ? "Saving & closing BizHawk..." : "Closing BizHawk without saving...",
        async () => {
          await api.closeSession(saveBeforeClose);
        },
        saveBeforeClose ? "save-close" : "other",
      );
    },
    [api, runAction],
  );

  const handleCreateAttempt = useCallback(
    (challengeId: string, randomize: boolean) => {
      if (!api) return Promise.resolve(false);
      return runAction("Generating fresh randomized attempt...", async () => {
        await api.createAttempt({ challengeId, randomize });
      });
    },
    [api, runAction],
  );

  const handleSetAttemptStatus = useCallback(
    (attemptId: string, status: AttemptStatus) => {
      if (!api) return Promise.resolve(false);
      return runAction("Updating attempt status...", async () => {
        await api.setAttemptStatus({ attemptId, status });
      });
    },
    [api, runAction],
  );

  const handleLaunchAttempt = useCallback(
    (attemptId: string) => {
      if (!api) return Promise.resolve(false);
      return runAction("Launching BizHawk...", async () => {
        await api.launchAttempt(attemptId);
        setLiveTab("live");
        setWorkspace(null);
        window.scrollTo(0, 0);
      });
    },
    [api, runAction],
  );

  const handleSwitchToActiveRoomRun = useCallback(
    (roomId: string) => {
      if (!api) return Promise.resolve(false);
      return runAction("Switching to active Soul Link run...", async () => {
        await api.switchToActiveRoomRun(roomId);
        setLiveTab("live");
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
      readonly applyMode: RuleApplyMode;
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
      return runAction("Creating Soul Link lobby...", async () => {
        const createdRoom = await api.createSyncRoom(input);
        openRoom(createdRoom);
      });
    },
    [api, openRoom, runAction],
  );

  const handleJoinSyncRoom = useCallback(
    (input: JoinSyncRoomInput) => {
      if (!api) return Promise.resolve(false);
      return runAction("Joining Soul Link lobby...", async () => {
        const joinedRoom = await api.joinSyncRoom(input);
        openRoom(joinedRoom);
      });
    },
    [api, openRoom, runAction],
  );

  const handleUpdateRoomSetup = useCallback(
    (input: UpdateRoomSetupInput) => {
      if (!api) return Promise.resolve(false);
      return runAction("Updating lobby setup...", async () => {
        await api.updateRoomSetup(input);
      });
    },
    [api, runAction],
  );

  const handlePickAndAttachRoomPreset = useCallback(
    async (room: SoulLinkRoomSnapshot) => {
      if (!api) return false;
      const picked = await api.pickFile("preset");
      if (!picked) return false;
      return runAction("Attaching .rnqs preset to lobby...", async () => {
        await api.updateRoomSetup({
          roomId: room.roomId,
          expectedSetupRevision: room.setup.setupRevision,
          presetPath: picked,
        });
      });
    },
    [api, runAction],
  );

  const handlePromoteSyncRoom = useCallback(
    (roomId: string, expectedSetupRevision: number) => {
      if (!api) return Promise.resolve(false);
      return runAction("Starting Soul Link & provisioning Run #1...", async () => {
        await api.promoteSyncRoom({ roomId, expectedSetupRevision });
      });
    },
    [api, runAction],
  );

  const handleKickSyncMember = useCallback(
    (roomId: string, targetMemberId: string) => {
      if (!api) return Promise.resolve(false);
      return runAction("Removing player from room...", async () => {
        await api.kickSyncMember({ roomId, targetMemberId });
      });
    },
    [api, runAction],
  );

  const handleVoteNextRun = useCallback(
    (roomId: string, expectedActiveRunNumber: number, ready: boolean) => {
      if (!api) return Promise.resolve(false);
      return runAction(
        ready
          ? `Voting to start Run #${expectedActiveRunNumber + 1}...`
          : "Canceling next-run vote...",
        async () => {
          await api.voteNextRun({ roomId, expectedActiveRunNumber, ready });
        },
      );
    },
    [api, runAction],
  );

  const handleRetryRoomProvisioning = useCallback(
    (roomId: string) => {
      if (!api) return Promise.resolve(false);
      return runAction("Retrying local run provisioning...", async () => {
        await api.retryRoomProvisioning(roomId);
      });
    },
    [api, runAction],
  );

  const handleUpdateSyncRules = useCallback(
    (roomId: string, rules: RunRules, applyMode: RuleApplyMode) => {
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
          await api.leaveSyncRoom({ roomId, forceLocal });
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
  const syncRoomByChallengeId = useMemo(() => {
    const map = new Map<string, SoulLinkRoomSnapshot>();
    for (const r of syncRooms) {
      if (r.challengeId) {
        map.set(r.challengeId, r);
      }
    }
    return map;
  }, [syncRooms]);
  const unlinkedRooms = useMemo(
    () => syncRooms.filter((r) => r.phase !== "active" || r.challengeId === null),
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
      label: "History",
      available: Boolean(inspectedTracker && !inspectedIsActive),
    },
    { id: "library", label: "Library", available: true },
    { id: "setup", label: "Settings", available: true },
  ] as const;
  const currentWorkspace: Workspace = workspaces.some(
    (item) => item.id === workspace && item.available,
  )
    ? (workspace ?? (activeRunning ? "live" : "challenges"))
    : activeRunning
      ? "live"
      : "challenges";
  const effectiveLiveTab =
    (liveTab === "links" && !activeSessionRoom) ||
    (liveTab !== "live" && liveTab !== "links" && !activeTracker)
      ? "live"
      : liveTab;

  return {
    bridgeAvailable: Boolean(api),
    appInfo,
    updateInfo,
    checkingUpdates,
    showUpdateBanner:
      updateInfo?.status === "update_available" &&
      Boolean(updateInfo.latestVersion && updateInfo.releaseUrl) &&
      updateBannerDismissedVersion !== updateInfo.latestVersion,
    settings,
    toolStatus,
    romLibrary,
    challenges,
    rulePresets,
    randomizerPresets,
    unlinkedRooms,
    activeToolDrawer,
    setActiveToolDrawer,
    steadyRepelBusy,
    setOpenRoomId,
    session,
    liveState,
    activeTracker,
    inspectedTracker,
    hasTrace,
    notice,
    setNotice,
    busy,
    error,
    setError,
    editingChallengeRulesId,
    setEditingChallengeRulesId,
    activeRunning,
    activeSessionRoom,
    activeRoomBoundToAttempt,
    activeLocalLinkedStatus,
    partyMismatchesByInstance,
    deadInstanceKeys,
    linkedDeadLabelsByInstance,
    canSaveCheckpoint,
    inspectedIsActive,
    syncRoomByChallengeId,
    otherRoom,
    workspaces,
    currentWorkspace,
    liveTab: effectiveLiveTab,
    setLiveTab,
    selectWorkspace,
    openRoom,
    handleSetLevelCapOverride,
    handleLoadBag,
    handleApplyBagEdits,
    handleSetSteadyRepel,
    handleSetE4ItemsUsed,
    handleSaveRulePreset,
    handleDeleteRulePreset,
    handleSaveRandomizerPreset,
    handleDeleteRandomizerPreset,
    handleImportRnqsPreset,
    handleLoadPokemonEditor,
    handleSpawnPokemon,
    handleEditPartyPokemon,
    handleUndoLastPokemonEdit,
    handleSetDebugPokemonIgnored,
    handleCheckForUpdates,
    handleOpenReleaseUrl,
    handleDismissUpdateBanner,
    handlePickTool,
    handleSaveSettingsPatch,
    handleAddRomToLibrary,
    handleScanRomFolder,
    handleRemoveRomFromLibrary,
    handlePickPreset,
    handleCreateChallenge,
    handleDeleteChallenge,
    handleExportTrace,
    handleInspectAttempt,
    handleCloseInspection,
    handleApplyCorrection,
    handleSaveCheckpoint,
    handleListAttemptCheckpoints,
    handleRestoreAttemptCheckpoint,
    handleRestoreAndLaunchCheckpoint,
    handleDeleteAttemptCheckpoint,
    handleCloseSession,
    handleCreateAttempt,
    handleSetAttemptStatus,
    handleLaunchAttempt,
    handleSwitchToActiveRoomRun,
    handleUpdateChallengeRules,
    handleCreateSyncRoom,
    handleJoinSyncRoom,
    handleUpdateRoomSetup,
    handlePickAndAttachRoomPreset,
    handlePromoteSyncRoom,
    handleKickSyncMember,
    handleVoteNextRun,
    handleRetryRoomProvisioning,
    handleUpdateSyncRules,
    handleApplySoulLinkOverride,
    handleLeaveSyncRoom,
  };
}
