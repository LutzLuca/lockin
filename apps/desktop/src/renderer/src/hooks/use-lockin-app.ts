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

const INITIAL_SETTINGS: ToolSettings = {
  bizhawkPath: null,
  randomizerJarPath: null,
  javaPath: "java",
  syncServerUrl: DEFAULT_SYNC_SERVER_URL,
  hideUnseenTrainerPokemon: true,
  showStatusEffects: false,
  showAbilitiesAndItems: false,
  spriteStyle: "gen5-animated",
  overlayMode: "auto",
  autoCheckpointEnabled: true,
  autoCheckpointIntervalMinutes: 5,
  autoCheckpointOnMilestones: true,
  autoCheckpointMaxCount: 5,
};

function toErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

const TOOL_PICKER_KIND = {
  bizhawkPath: "bizhawk",
  randomizerJarPath: "randomizer",
  javaPath: "java",
} as const;

export function useLockinApp() {
  const api = window.lockin;
  const [settings, setSettings] = useState<ToolSettings>(INITIAL_SETTINGS);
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
  const lastSyncProvisionKey = useRef("");
  const receivedPush = useRef({ session: false, live: false, tracker: false, sync: false });
  const syncPushSeq = useRef(0);
  const prevActiveAttemptRef = useRef<string | null>(null);
  const lastLaunchedAttemptIdRef = useRef<string | null>(null);
  const inspectedAttemptIdRef = useRef<string | null>(null);
  const settingsRef = useRef(settings);
  const challengesRef = useRef(challenges);

  useEffect(() => {
    inspectedAttemptIdRef.current = inspectedTracker?.view.attemptId ?? null;
  }, [inspectedTracker]);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    challengesRef.current = challenges;
  }, [challenges]);

  const activeSessionAttemptId = session?.attemptId ?? null;
  const connectedAttemptId = session?.state === "connected" ? session.attemptId : null;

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
        setError(toErrorMessage(err));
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

    const refreshInspectedIfMatching = (attemptId: string) => {
      if (inspectedAttemptIdRef.current !== attemptId) return;
      const reqSeq = ++inspectReqSeq.current;
      void api
        .getAttemptTrackerView(attemptId)
        .then((fresh) => {
          if (!cancelled && inspectReqSeq.current === reqSeq) {
            setInspectedTracker((curr) =>
              curr && curr.view.attemptId === attemptId ? { ...curr, view: fresh } : curr,
            );
          }
        })
        .catch(() => undefined);
    };

    const reloadChallenges = () => {
      void api.listChallenges().then((list) => {
        if (!cancelled) setChallenges(list);
      });
    };

    const unsub = api.onSessionStatus((next) => {
      receivedPush.current.session = true;
      setSession(next);
      if (next.state !== "idle") setHasTrace(true);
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
      if (cpChanged) lastSeenCheckpointPath.current = next.lastCheckpointPath;

      const nextRewind = next.lastRewind;
      const rewindChanged = nextRewind !== null && nextRewind.id !== lastSeenRewindId.current;
      if (rewindChanged) {
        lastSeenRewindId.current = nextRewind.id;
        if (nextRewind.reason !== "checkpoint_restore") {
          const count = nextRewind.discardedEventCount;
          const evWord = count === 1 ? "event" : "events";
          setNotice(
            nextRewind.checkpointLabel
              ? `Tracker rewound ${count} unsaved ${evWord} to match "${nextRewind.checkpointLabel}".`
              : nextRewind.targetSeq === 0
                ? `Tracker cleared ${count} unsaved ${evWord} (no saved checkpoint yet).`
                : `Tracker rewound ${count} unsaved ${evWord} to match last checkpoint.`,
          );
        }
        refreshInspectedIfMatching(nextRewind.attemptId);
      }
      if (next.state === "idle" || cpChanged || rewindChanged || launchedNewAttempt) {
        reloadChallenges();
      }
    });

    const unsubLive = api.onLiveGameState((nextLive) => {
      receivedPush.current.live = true;
      setLiveState(nextLive);
    });

    const unsubTracker = api.onTrackerView((nextTracker) => {
      receivedPush.current.tracker = true;
      const prevAttemptId = prevActiveAttemptRef.current;
      const nextAttemptId = nextTracker?.attemptId ?? null;
      prevActiveAttemptRef.current = nextAttemptId;
      setActiveTracker(nextTracker);

      if (nextAttemptId) {
        setInspectedTracker((prev) =>
          prev && prev.view.attemptId === nextAttemptId ? null : prev,
        );
      } else if (prevAttemptId) {
        refreshInspectedIfMatching(prevAttemptId);
      }
    });

    const unsubSync = api.onSyncRooms((nextRooms) => {
      receivedPush.current.sync = true;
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
        reloadChallenges();
      }
    });

    void api.getSessionStatus().then((initial) => {
      if (!cancelled && !receivedPush.current.session) {
        lastSeenCheckpointPath.current = initial.lastCheckpointPath;
        lastSeenRewindId.current = initial.lastRewind?.id ?? null;
        setSession(initial);
      }
    });
    void api.getLiveGameState().then((initial) => {
      if (!cancelled && !receivedPush.current.live) setLiveState(initial);
    });
    void api.getActiveTrackerView().then((initial) => {
      if (!cancelled && !receivedPush.current.tracker) setActiveTracker(initial);
    });
    void api.listSyncRooms().then((initial) => {
      if (!cancelled && !receivedPush.current.sync) setSyncRooms(initial);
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
              if (!cancelled && result.status !== "unavailable") setUpdateInfo(result);
            })
            .catch(() => undefined);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(toErrorMessage(err));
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
  const deadInstanceKeys = useMemo(
    () =>
      activeTracker
        ? new Set(
            activeTracker.pokemon.filter((m) => m.status === "dead").map((m) => m.instanceKey),
          )
        : undefined,
    [activeTracker],
  );
  const linkedDeadLabelsByInstance = useMemo(() => {
    const map = new Map<string, "LINKED DEAD" | "RETIRE AFTER BATTLE" | "LINK BROKEN">();
    if (activeTracker && activeLocalLinkedStatus) {
      for (const mon of activeTracker.pokemon) {
        const eff = activeLocalLinkedStatus[mon.pokemonId];
        if (eff === "linked_dead") map.set(mon.instanceKey, "LINKED DEAD");
        else if (eff === "linked_dead_grace") map.set(mon.instanceKey, "RETIRE AFTER BATTLE");
        else if (eff === "link_broken") map.set(mon.instanceKey, "LINK BROKEN");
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

  const actions = useMemo(() => {
    const reqApi = <R>(fn: (bridge: NonNullable<typeof api>) => Promise<R>): Promise<R> =>
      api ? fn(api) : Promise.reject(new Error("Desktop preload bridge unavailable."));

    const act = (
      label: string,
      fn: (bridge: NonNullable<typeof api>) => Promise<void>,
      kind: PendingAction["kind"] = "other",
    ): Promise<boolean> => (api ? runAction(label, () => fn(api), kind) : Promise.resolve(false));

    const caught = async <R>(
      fallback: R,
      fn: (bridge: NonNullable<typeof api>) => Promise<R>,
    ): Promise<R> => {
      if (!api) return fallback;
      setError(null);
      try {
        return await fn(api);
      } catch (err) {
        setError(toErrorMessage(err));
        return fallback;
      }
    };

    const refreshInspected = async (bridge: NonNullable<typeof api>, attemptId: string) => {
      if (inspectedAttemptIdRef.current !== attemptId) return;
      const fresh = await bridge.getAttemptTrackerView(attemptId);
      setInspectedTracker((prev) =>
        prev && prev.view.attemptId === attemptId ? { ...prev, view: fresh } : prev,
      );
    };

    const focusLive = () => {
      setLiveTab("live");
      setWorkspace(null);
      window.scrollTo(0, 0);
    };

    return {
      selectWorkspace,
      openRoom,
      setLevelCapOverride: async (override: LevelCapOverride | null) => {
        if (!api || !activeSessionAttemptId) return;
        setBusy({ label: "Updating level cap...", kind: "other" });
        setError(null);
        try {
          await api.setAttemptLevelCapOverride({ attemptId: activeSessionAttemptId, override });
        } catch (err) {
          setError(toErrorMessage(err));
        } finally {
          setBusy(null);
        }
      },
      loadBag: () => reqApi((b) => b.getLiveBag()),
      applyBagEdits: (edits: readonly { readonly itemId: number; readonly quantity: number }[]) =>
        reqApi((b) => b.applyBagEdits({ edits })),
      setSteadyRepel: async (enabled: boolean) => {
        if (!api) return;
        setSteadyRepelBusy(true);
        setError(null);
        try {
          const nextStatus = await api.setSteadyRepel(enabled);
          setSession((prev) => (prev ? { ...prev, steadyRepel: nextStatus } : prev));
        } catch (err) {
          setError(toErrorMessage(err));
        } finally {
          setSteadyRepelBusy(false);
        }
      },
      setE4ItemsUsed: async (count: number) => {
        if (!activeSessionAttemptId) return;
        await caught(undefined, async (b) => {
          await b.applyPlayerCorrection({
            attemptId: activeSessionAttemptId,
            payload: { type: "player_correction", action: "set_e4_items_used", count },
          });
        });
      },
      saveRulePreset: (input: SaveRulePresetInput) =>
        caught<RulePresetRecord | null>(null, async (b) => {
          const saved = await b.saveRulePreset(input);
          setRulePresets(await b.listRulePresets());
          return saved;
        }),
      deleteRulePreset: (id: string) =>
        caught(false, async (b) => {
          await b.deleteRulePreset(id);
          setRulePresets(await b.listRulePresets());
          return true;
        }),
      saveRandomizerPreset: (input: SaveRandomizerPresetInput) =>
        caught<RandomizerPresetRecord | null>(null, async (b) => {
          const saved = await b.saveRandomizerPreset(input);
          setRandomizerPresets(await b.listRandomizerPresets());
          return saved;
        }),
      deleteRandomizerPreset: (id: string) =>
        caught(false, async (b) => {
          await b.deleteRandomizerPreset(id);
          setRandomizerPresets(await b.listRandomizerPresets());
          return true;
        }),
      importRnqsPreset: async (): Promise<ImportedRnqsPreset | null> => {
        if (!api) return null;
        const picked = await api.pickFile("preset");
        return picked ? api.importRnqsPreset(picked) : null;
      },
      loadPokemonEditor: () => reqApi((b) => b.getLivePokemonEditor()),
      spawnPokemon: (input: SpawnPokemonInput) => reqApi((b) => b.spawnPokemon(input)),
      editPartyPokemon: (input: EditPartyPokemonInput) => reqApi((b) => b.editPartyPokemon(input)),
      undoLastPokemonEdit: () => reqApi((b) => b.undoLastPokemonEdit()),
      setDebugPokemonIgnored: (instanceKey: string, ignored: boolean) =>
        reqApi((b) => b.setDebugPokemonIgnored({ instanceKey, ignored })),
      checkForUpdates: async () => {
        if (!api) return;
        setCheckingUpdates(true);
        try {
          const result = await api.checkForUpdates();
          setUpdateInfo(result);
          if (result.status === "update_available") setUpdateBannerDismissedVersion(null);
        } finally {
          setCheckingUpdates(false);
        }
      },
      openReleaseUrl: (url: string) => caught(undefined, (b) => b.openReleaseUrl(url)),
      pickTool: async (field: keyof typeof TOOL_PICKER_KIND) => {
        if (!api) return;
        const picked = await api.pickFile(TOOL_PICKER_KIND[field]);
        if (!picked) return;
        await act("Saving tool path...", async (b) => {
          await b.saveSettings({ ...settingsRef.current, [field]: picked });
        });
      },
      saveSettingsPatch: (label: string, patch: Partial<ToolSettings>) =>
        act(label, async (b) => {
          await b.saveSettings({ ...settingsRef.current, ...patch });
        }),
      addRomToLibrary: async (): Promise<RomLibraryEntry | null> => {
        if (!api) return null;
        const picked = await api.pickFile("rom");
        if (!picked) return null;
        const result: { entry: RomLibraryEntry | null } = { entry: null };
        const ok = await act("Adding ROM to library...", async (b) => {
          result.entry = await b.addRomToLibrary(picked);
        });
        if (ok && result.entry) {
          setNotice(
            `Added ${formatGameDisplayName(result.entry.gameId, result.entry.language)} [${result.entry.gameCode}] to ROM Library.`,
          );
          return result.entry;
        }
        return null;
      },
      scanRomFolder: async () => {
        if (!api) return;
        const picked = await api.pickFile("rom_folder");
        if (!picked) return;
        const result: { summary: string | null } = { summary: null };
        const ok = await act("Scanning folder for supported ROMs...", async (b) => {
          const res = await b.scanRomFolderToLibrary(picked);
          const parts: string[] = [];
          if (res.added > 0) parts.push(`${res.added} added`);
          if (res.updated > 0) parts.push(`${res.updated} updated`);
          if (res.skippedUnsupported > 0) {
            parts.push(`${res.skippedUnsupported} unsupported skipped`);
          }
          result.summary =
            parts.length > 0 ? `ROM scan complete: ${parts.join(", ")}.` : "No ROMs found.";
        });
        if (ok && result.summary) setNotice(result.summary);
      },
      removeRomFromLibrary: (id: string) =>
        act("Removing ROM from library...", (b) => b.removeRomFromLibrary(id)),
      pickPreset: async (): Promise<string | null> => (api ? api.pickFile("preset") : null),
      createChallenge: (input: CreateChallengeInput) =>
        act("Preparing Solo challenge & Attempt #1...", async (b) => {
          await b.createChallenge(input);
        }),
      deleteChallenge: async (challengeId: string) => {
        const target = challengesRef.current.find((c) => c.id === challengeId);
        const ok = await act("Removing challenge...", async (b) => {
          await b.deleteChallenge(challengeId);
          if (target) {
            const deletedIds = new Set(target.attempts.map((a) => a.id));
            setInspectedTracker((prev) =>
              prev && deletedIds.has(prev.view.attemptId) ? null : prev,
            );
          }
        });
        if (ok && target) setNotice(`Removed challenge "${target.name}".`);
        return ok;
      },
      exportTrace: async () => {
        setNotice(null);
        await caught(undefined, async (b) => {
          const savedPath = await b.exportDebugTrace();
          if (savedPath) setNotice(`Exported debug trace to ${savedPath}`);
        });
      },
      inspectAttempt: async (attemptId: string, label: string) => {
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
          if (inspectReqSeq.current === reqSeq) setError(toErrorMessage(err));
        }
      },
      closeInspection: () => {
        inspectReqSeq.current += 1;
        setInspectedTracker(null);
        selectWorkspace("challenges");
      },
      applyCorrection: async (attemptId: string, payload: PlayerCorrectionPayload) => {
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
          setError(toErrorMessage(err));
          throw err;
        }
      },
      saveCheckpoint: () =>
        act(
          "Saving checkpoint...",
          async (b) => {
            await b.saveCheckpoint();
          },
          "checkpoint",
        ),
      listAttemptCheckpoints: async (
        attemptId: string,
      ): Promise<readonly AttemptCheckpointRecord[]> =>
        api ? api.listAttemptCheckpoints(attemptId) : [],
      restoreAttemptCheckpoint: (
        attemptId: string,
        checkpointId: string,
        confirmWipeRollback?: boolean,
      ) => {
        const isLive = connectedAttemptId === attemptId;
        return act(
          isLive ? "Loading checkpoint into BizHawk..." : "Setting active checkpoint...",
          async (b) => {
            const restored = await b.restoreAttemptCheckpoint({
              attemptId,
              checkpointId,
              ...(confirmWipeRollback !== undefined ? { confirmWipeRollback } : {}),
            });
            await refreshInspected(b, attemptId);
            setNotice(
              isLive
                ? `Loaded checkpoint (${restored.label ?? restored.kind}).`
                : `Active checkpoint set to ${restored.label ?? restored.kind}.`,
            );
          },
        );
      },
      restoreAndLaunchCheckpoint: (
        attemptId: string,
        checkpointId: string,
        confirmWipeRollback?: boolean,
      ) =>
        act("Restoring checkpoint and launching BizHawk...", async (b) => {
          await b.restoreAttemptCheckpoint({
            attemptId,
            checkpointId,
            ...(confirmWipeRollback !== undefined ? { confirmWipeRollback } : {}),
          });
          await b.launchAttempt(attemptId);
          focusLive();
        }),
      deleteAttemptCheckpoint: (
        attemptId: string,
        checkpointId: string,
        confirmWipeRollback?: boolean,
      ) =>
        act("Deleting checkpoint...", async (b) => {
          await b.deleteAttemptCheckpoint({
            attemptId,
            checkpointId,
            ...(confirmWipeRollback !== undefined ? { confirmWipeRollback } : {}),
          });
          await refreshInspected(b, attemptId);
          setNotice("Checkpoint deleted.");
        }),
      closeSession: (saveBeforeClose: boolean) =>
        act(
          saveBeforeClose ? "Saving & closing BizHawk..." : "Closing BizHawk without saving...",
          (b) => b.closeSession(saveBeforeClose),
          saveBeforeClose ? "save-close" : "other",
        ),
      createAttempt: (challengeId: string, randomize: boolean) =>
        act("Generating fresh randomized attempt...", async (b) => {
          await b.createAttempt({ challengeId, randomize });
        }),
      setAttemptStatus: (attemptId: string, status: AttemptStatus) =>
        act("Updating attempt status...", (b) => b.setAttemptStatus({ attemptId, status })),
      launchAttempt: (attemptId: string) =>
        act("Launching BizHawk...", async (b) => {
          await b.launchAttempt(attemptId);
          focusLive();
        }),
      switchToActiveRoomRun: (roomId: string) =>
        act("Switching to active Soul Link run...", async (b) => {
          await b.switchToActiveRoomRun(roomId);
          focusLive();
        }),
      updateChallengeRules: async (input: {
        readonly challengeId: string;
        readonly rules: RunRules;
        readonly applyMode: RuleApplyMode;
        readonly attemptId?: string | null;
      }) => {
        const ok = await act("Updating challenge rules...", (b) => b.updateChallengeRules(input));
        if (ok) setEditingChallengeRulesId(null);
        return ok;
      },
      createSyncRoom: (input: CreateSyncRoomInput) =>
        act("Creating Soul Link lobby...", async (b) => openRoom(await b.createSyncRoom(input))),
      joinSyncRoom: (input: JoinSyncRoomInput) =>
        act("Joining Soul Link lobby...", async (b) => openRoom(await b.joinSyncRoom(input))),
      updateRoomSetup: (input: UpdateRoomSetupInput) =>
        act("Updating lobby setup...", async (b) => {
          await b.updateRoomSetup(input);
        }),
      pickAndAttachRoomPreset: async (room: SoulLinkRoomSnapshot) => {
        if (!api) return false;
        const picked = await api.pickFile("preset");
        if (!picked) return false;
        return act("Attaching .rnqs preset to lobby...", async (b) => {
          await b.updateRoomSetup({
            roomId: room.roomId,
            expectedSetupRevision: room.setup.setupRevision,
            presetPath: picked,
          });
        });
      },
      promoteSyncRoom: (roomId: string, expectedSetupRevision: number) =>
        act("Starting Soul Link & provisioning Run #1...", async (b) => {
          await b.promoteSyncRoom({ roomId, expectedSetupRevision });
        }),
      kickSyncMember: (roomId: string, targetMemberId: string) =>
        act("Removing player from room...", async (b) => {
          await b.kickSyncMember({ roomId, targetMemberId });
        }),
      voteNextRun: (roomId: string, expectedActiveRunNumber: number, ready: boolean) =>
        act(
          ready
            ? `Voting to start Run #${expectedActiveRunNumber + 1}...`
            : "Canceling next-run vote...",
          async (b) => {
            await b.voteNextRun({ roomId, expectedActiveRunNumber, ready });
          },
        ),
      retryRoomProvisioning: (roomId: string) =>
        act("Retrying local run provisioning...", async (b) => {
          await b.retryRoomProvisioning(roomId);
        }),
      updateSyncRules: (roomId: string, rules: RunRules, applyMode: RuleApplyMode) =>
        act("Updating Soul Link rules...", async (b) => {
          await b.updateSyncRules({ roomId, rules, applyMode });
        }),
      applySoulLinkOverride: (
        roomId: string,
        runNumber: number,
        override: SoulLinkOverridePayload,
      ) =>
        act("Updating Soul Link pair...", async (b) => {
          await b.applySoulLinkOverride({ roomId, runNumber, override });
        }),
      leaveSyncRoom: (roomId: string, forceLocal = false) =>
        act(
          forceLocal ? "Removing Soul Link room locally..." : "Leaving Soul Link room...",
          async (b) => {
            await b.leaveSyncRoom({ roomId, forceLocal });
            setOpenRoomId((id) => (id === roomId ? null : id));
          },
        ),
    };
  }, [
    activeRunning,
    activeSessionAttemptId,
    activeTracker?.attemptId,
    api,
    connectedAttemptId,
    openRoom,
    runAction,
    selectWorkspace,
  ]);

  const dismissUpdateBanner = useCallback(() => {
    if (updateInfo?.latestVersion) setUpdateBannerDismissedVersion(updateInfo.latestVersion);
  }, [updateInfo]);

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
      if (r.challengeId) map.set(r.challengeId, r);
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
    dismissUpdateBanner,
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
    actions,
  };
}
