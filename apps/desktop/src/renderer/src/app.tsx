import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./components/ui/sheet.tsx";
import { cleanIpcErrorMessage, ToastStack, type ToastItem } from "./components/ui/toast-stack.tsx";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import { ChallengesView } from "./features/challenges/challenges-view.tsx";
import { RulesModal } from "./features/challenges/rules-modal.tsx";
import { LiveHeaderBar, type AttentionItem } from "./features/live/live-header-bar.tsx";
import { LiveStatePanel } from "./features/live/live-state-panel.tsx";
import { SetupView } from "./features/setup/setup-view.tsx";
import { SoulLinkPanel } from "./features/soul-link/soul-link-panel.tsx";
import { BagEditorDrawer } from "./features/tools/bag-editor-drawer.tsx";
import { CheckpointBackupsPanel } from "./features/tools/checkpoint-backups-panel.tsx";
import { PokemonEditorDrawer } from "./features/tools/pokemon-editor-drawer.tsx";
import { computeChallengeKilledTotals } from "./features/tracker/tracker-helpers.ts";
import { TrackerPanel } from "./features/tracker/tracker-panel.tsx";
import { useLockinApp } from "./hooks/use-lockin-app.ts";
import { projectSoulLinkRunMismatch, projectSoulLinkRunWipe } from "./lib/soul-link-wipe.ts";

export function App() {
  const {
    bridgeAvailable,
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
    liveTab,
    setLiveTab,
    toolsMissing,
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
  } = useLockinApp();

  const [liveRoomRulesModalOpen, setLiveRoomRulesModalOpen] = useState(false);
  const [dismissedSessionError, setDismissedSessionError] = useState<string | null>(null);
  const isRandomizerPreviewScenario = useMemo(
    () =>
      import.meta.env.DEV &&
      window.lockin?.platform === "browser-preview" &&
      new URLSearchParams(window.location.search).get("scenario") === "randomizer",
    [],
  );
  const previewReadyForRandomizer = isRandomizerPreviewScenario && romLibrary.length > 0;

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 4_000);
    return () => clearTimeout(timer);
  }, [notice, setNotice]);

  useEffect(() => {
    if (!error) return undefined;
    const timer = setTimeout(() => setError(null), 8_000);
    return () => clearTimeout(timer);
  }, [error, setError]);

  const sessionWarnMsg =
    session?.errorMessage &&
    session.errorMessage !== dismissedSessionError &&
    session.state !== "disconnected"
      ? session.errorMessage
      : null;

  useEffect(() => {
    if (!sessionWarnMsg) return undefined;
    const timer = setTimeout(() => setDismissedSessionError(sessionWarnMsg), 8_000);
    return () => clearTimeout(timer);
  }, [sessionWarnMsg]);

  const toasts = useMemo((): readonly ToastItem[] => {
    const list: ToastItem[] = [];
    if (error) {
      list.push({ id: "error", tone: "error", message: cleanIpcErrorMessage(error) });
    }
    if (sessionWarnMsg) {
      list.push({
        id: "session-error",
        tone: "warn",
        message: cleanIpcErrorMessage(sessionWarnMsg),
      });
    }
    if (notice) {
      list.push({ id: "notice", tone: "ok", message: notice });
    }
    return list;
  }, [error, notice, sessionWarnMsg]);

  const activeChallenge =
    activeRunning && session?.challengeId
      ? (challenges.find((c) => c.id === session.challengeId) ?? null)
      : null;
  const activeAttempt =
    activeChallenge && session?.attemptId
      ? (activeChallenge.attempts.find((a) => a.id === session.attemptId) ?? null)
      : null;

  const activeLocalLinkedDeathDetails = useMemo(
    () => activeRoomBoundToAttempt?.projected.members.find((m) => m.isLocal)?.linkedDeathDetails,
    [activeRoomBoundToAttempt],
  );

  const unresolvedCount = activeTracker
    ? activeTracker.pokemon.filter((m) => m.unresolved && m.status !== "ignored").length
    : 0;
  const deadCount = useMemo(() => {
    if (!activeTracker) return 0;
    return activeTracker.pokemon.filter((m) => {
      if (m.unresolved) return false;
      if (m.status === "dead") return true;
      const eff = activeLocalLinkedStatus?.[m.pokemonId];
      return eff === "linked_dead" || eff === "link_broken";
    }).length;
  }, [activeLocalLinkedStatus, activeTracker]);

  const activeRoomWipe = useMemo(
    () => projectSoulLinkRunWipe(activeRoomBoundToAttempt, activeTracker),
    [activeRoomBoundToAttempt, activeTracker],
  );
  const activeRoomMismatch = useMemo(
    () =>
      projectSoulLinkRunMismatch({
        room: activeSessionRoom,
        playingAttemptId: activeRunning ? (session?.attemptId ?? null) : null,
        playingRunNumber: activeAttempt?.attemptNumber ?? null,
      }),
    [activeAttempt?.attemptNumber, activeRunning, activeSessionRoom, session?.attemptId],
  );

  const activeSessionRoomId = activeSessionRoom?.roomId ?? null;
  const handleLiveVoteNextRun = useCallback(
    (expectedActiveRunNumber: number, ready: boolean) => {
      if (!activeSessionRoomId) return Promise.resolve(false);
      return handleVoteNextRun(activeSessionRoomId, expectedActiveRunNumber, ready);
    },
    [activeSessionRoomId, handleVoteNextRun],
  );
  const handleLiveRetryProvisioning = useCallback(() => {
    if (!activeSessionRoomId) return Promise.resolve(false);
    return handleRetryRoomProvisioning(activeSessionRoomId);
  }, [activeSessionRoomId, handleRetryRoomProvisioning]);
  const handleLiveSwitchToActiveRoomRun = useCallback(() => {
    if (!activeSessionRoomId) return Promise.resolve(false);
    return handleSwitchToActiveRoomRun(activeSessionRoomId);
  }, [activeSessionRoomId, handleSwitchToActiveRoomRun]);

  const attentionItems = useMemo((): readonly AttentionItem[] => {
    const items: AttentionItem[] = [];
    if (toolsMissing) {
      items.push({
        id: "tools-missing",
        severity: "warn",
        title: "Emulator tools missing",
        detail: "Configure BizHawk and Java in Setup before launching a run.",
        actionLabel: "Setup",
        onAction: () => selectWorkspace("setup"),
      });
    }
    if (activeRunning && session && (session.state === "disconnected" || session.restoreFailed)) {
      items.push({
        id: "session-disconnected",
        severity: "danger",
        title: session.restoreFailed ? "Checkpoint restore failed" : "BizHawk bridge disconnected",
        detail:
          session.errorMessage ?? "Displaying last known game state until BizHawk reconnects.",
      });
    }
    if (activeSessionRoom && activeSessionRoom.connectionState !== "connected") {
      items.push({
        id: "sync-offline",
        severity: activeSessionRoom.connectionState === "error" ? "danger" : "warn",
        title: `Soul Link ${activeSessionRoom.connectionState}`,
        detail:
          activeSessionRoom.lastError ??
          "Changes stay local and will sync once connection resumes.",
      });
    }
    if (activeRoomMismatch && !activeRoomMismatch.isProvisioning) {
      const hasSwitchTarget = Boolean(activeRoomMismatch.targetAttemptId);
      items.push({
        id: `room-run-mismatch-${activeRoomMismatch.roomRunNumber}`,
        severity: "warn",
        title: "Not synced with Soul Link",
        detail:
          activeRoomMismatch.playingRunNumber !== null
            ? `Playing Run #${activeRoomMismatch.playingRunNumber}. Live sync is only active on Run #${activeRoomMismatch.roomRunNumber}.`
            : `This attempt is not bound to the room's active Run #${activeRoomMismatch.roomRunNumber}.`,
        ...(hasSwitchTarget
          ? {
              actionLabel: `Switch to #${activeRoomMismatch.roomRunNumber}`,
              actionDisabled: !canSaveCheckpoint,
              actionTitle: canSaveCheckpoint
                ? `Save this run and launch Run #${activeRoomMismatch.roomRunNumber}`
                : "Reconnect BizHawk or resolve checkpoint restore before saving and switching.",
              onAction: () => {
                void handleLiveSwitchToActiveRoomRun();
              },
            }
          : {}),
      });
    }
    if (unresolvedCount > 0) {
      items.push({
        id: "unresolved-mons",
        severity: "warn",
        title: `${unresolvedCount} Pokémon need classification`,
        detail: "Assign their route or starter slot when convenient.",
        actionLabel: "Classify",
        onAction: () => {
          selectWorkspace("live");
          setLiveTab("tracker");
        },
      });
    }
    const localWipeWarning = (activeTracker?.warnings ?? []).find((w) => w.code === "party_wipe");
    if (localWipeWarning) {
      items.push({
        id: "tracker-party_wipe",
        severity: "warn",
        title: "Party wipe",
        detail: localWipeWarning.message,
      });
    }
    for (const wipe of activeRoomWipe?.wipedMembers ?? []) {
      if (wipe.isLocal) continue;
      items.push({
        id: `room-wipe-${wipe.memberId}`,
        severity: "warn",
        title: "Party wipe",
        detail: wipe.latestAreaName
          ? `${wipe.displayName}'s party wiped at ${wipe.latestAreaName}.`
          : `${wipe.displayName}'s party wiped.`,
      });
    }
    const nonPartyTrackerWarnings = (activeTracker?.warnings ?? []).filter(
      (w) => w.code !== "unclassified_pokemon" && w.code !== "party_wipe",
    );
    for (const w of nonPartyTrackerWarnings.slice(0, 3)) {
      items.push({
        id: `tracker-${w.code}-${w.pokemonId ?? w.slotKey ?? ""}`,
        severity: "warn",
        title: "Tracker warning",
        detail: w.message,
      });
    }
    return items;
  }, [
    activeRoomMismatch,
    activeRoomWipe,
    activeRunning,
    activeSessionRoom,
    activeTracker?.warnings,
    canSaveCheckpoint,
    handleLiveSwitchToActiveRoomRun,
    selectWorkspace,
    session,
    setLiveTab,
    toolsMissing,
    unresolvedCount,
  ]);

  if (!bridgeAvailable) {
    return (
      <main className="mx-auto max-w-xl p-8 text-fg-muted">
        <h1 className="text-base font-semibold text-fg">Lockin</h1>
        <p className="mt-2 text-xs text-danger-fg">Desktop preload bridge unavailable.</p>
      </main>
    );
  }

  const showE4Counter = Boolean(
    activeTracker &&
    activeTracker.activeRules.eliteFourOutOfBattleItemCap !== null &&
    (activeTracker.e4GauntletActive || activeTracker.e4ItemsUsed > 0),
  );

  const activeTrackerTotals = activeTracker
    ? computeChallengeKilledTotals(
        challenges,
        activeTracker.attemptId,
        activeTracker,
        activeLocalLinkedStatus,
      )
    : null;

  return (
    <TooltipProvider>
      <div className="flex min-h-screen flex-col bg-bg text-fg">
        <LiveHeaderBar
          workspaces={workspaces}
          currentWorkspace={currentWorkspace}
          onSelectWorkspace={selectWorkspace}
          activeRunning={activeRunning}
          session={session}
          liveState={liveState}
          gameId={activeChallenge?.gameId ?? null}
          attemptNumber={activeAttempt?.attemptNumber ?? null}
          levelCap={activeTracker?.levelCap}
          onSetLevelCapOverride={session?.attemptId ? handleSetLevelCapOverride : undefined}
          activeSessionRoom={activeSessionRoom}
          roomRunMismatch={activeRoomMismatch}
          attentionItems={attentionItems}
          hasTrace={hasTrace}
          steadyRepelBusy={steadyRepelBusy}
          canSaveCheckpoint={canSaveCheckpoint}
          busyLabel={busy}
          liveTab={liveTab}
          onSelectLiveTab={setLiveTab}
          hasActiveTracker={Boolean(activeTracker)}
          unresolvedCount={unresolvedCount}
          deadCount={deadCount}
          e4ItemsUsed={activeTracker?.e4ItemsUsed ?? 0}
          e4ItemCap={activeTracker?.activeRules.eliteFourOutOfBattleItemCap ?? null}
          showE4Counter={showE4Counter}
          onSetE4ItemsUsed={session?.attemptId ? handleSetE4ItemsUsed : undefined}
          onOpenRules={
            activeRoomBoundToAttempt
              ? () => setLiveRoomRulesModalOpen(true)
              : activeSessionRoom
                ? null
                : activeChallenge
                  ? () => setEditingChallengeRulesId(activeChallenge.id)
                  : null
          }
          onToggleSteadyRepel={() => {
            if (session) void handleSetSteadyRepel(!session.steadyRepel.enabled);
          }}
          onOpenBag={() => setActiveToolDrawer("bag")}
          onOpenSpawner={() => setActiveToolDrawer("pokemon")}
          onSaveCheckpoint={() => void handleSaveCheckpoint()}
          onOpenBackups={() => setActiveToolDrawer("checkpoints")}
          onExportTrace={() => void handleExportTrace()}
          onCloseSession={(save) => void handleCloseSession(save)}
        />

        <ToastStack
          toasts={toasts}
          onDismiss={(id) => {
            if (id === "notice") setNotice(null);
            else if (id === "error") setError(null);
            else if (id === "session-error" && session?.errorMessage) {
              setDismissedSessionError(session.errorMessage);
            }
          }}
        />

        <main className="flex flex-1 flex-col">
          {currentWorkspace === "live" && activeRunning && session && (
            <div className="flex flex-1 flex-col">
              {liveTab === "live" && (
                <LiveStatePanel
                  sessionState={session.state}
                  hasMemoryProfile={Boolean(session.memoryProfile)}
                  liveState={liveState}
                  tracker={activeTracker}
                  room={activeRoomBoundToAttempt}
                  sessionRoom={activeSessionRoom}
                  roomRunMismatch={activeRoomMismatch}
                  activeRules={activeTracker?.activeRules}
                  encounterHint={activeTracker?.liveEncounterHint}
                  levelCap={activeTracker?.levelCap}
                  deadInstanceKeys={deadInstanceKeys}
                  linkedDeadLabelsByInstance={linkedDeadLabelsByInstance}
                  partyMismatchesByInstance={partyMismatchesByInstance}
                  hideUnseenTrainerPokemon={settings.hideUnseenTrainerPokemon}
                  spriteStyle={settings.spriteStyle}
                  gameId={activeChallenge?.gameId ?? null}
                  busy={Boolean(busy)}
                  canSwitchRun={canSaveCheckpoint}
                  onVoteNextRun={activeRoomBoundToAttempt ? handleLiveVoteNextRun : undefined}
                  onRetryProvisioning={activeSessionRoom ? handleLiveRetryProvisioning : undefined}
                  onSwitchToActiveRoomRun={
                    activeRoomMismatch ? handleLiveSwitchToActiveRoomRun : undefined
                  }
                />
              )}

              {liveTab === "links" && activeSessionRoom && (
                <SoulLinkPanel
                  key={`${activeSessionRoom.roomId}:${activeSessionRoom.phase}:${activeSessionRoom.activeRunNumber}`}
                  snapshot={activeSessionRoom}
                  romLibrary={romLibrary}
                  rulePresets={rulePresets}
                  randomizerPresets={randomizerPresets}
                  busy={Boolean(busy)}
                  canLaunch={false}
                  embeddedInLive
                  onSaveRulePreset={handleSaveRulePreset}
                  onDeleteRulePreset={handleDeleteRulePreset}
                  onSaveRandomizerPreset={handleSaveRandomizerPreset}
                  onDeleteRandomizerPreset={handleDeleteRandomizerPreset}
                  onImportRnqsPreset={handleImportRnqsPreset}
                  onUpdateSetup={handleUpdateRoomSetup}
                  onAttachPreset={() => handlePickAndAttachRoomPreset(activeSessionRoom)}
                  onPromoteRoom={(expectedSetupRevision) =>
                    handlePromoteSyncRoom(activeSessionRoom.roomId, expectedSetupRevision)
                  }
                  onKickMember={(targetMemberId) =>
                    handleKickSyncMember(activeSessionRoom.roomId, targetMemberId)
                  }
                  onVoteNextRun={(expectedActiveRunNumber, ready) =>
                    handleVoteNextRun(activeSessionRoom.roomId, expectedActiveRunNumber, ready)
                  }
                  onRetryProvisioning={() => handleRetryRoomProvisioning(activeSessionRoom.roomId)}
                  onLaunchAttempt={handleLaunchAttempt}
                  onUpdateRules={(rules, applyMode) =>
                    handleUpdateSyncRules(activeSessionRoom.roomId, rules, applyMode)
                  }
                  onApplyOverride={(runNumber, override) =>
                    handleApplySoulLinkOverride(activeSessionRoom.roomId, runNumber, override)
                  }
                  onLeaveRoom={(forceLocal) =>
                    handleLeaveSyncRoom(activeSessionRoom.roomId, forceLocal)
                  }
                  onAddRomToLibrary={handleAddRomToLibrary}
                  onOpenSetup={() => selectWorkspace("setup")}
                />
              )}

              {liveTab === "tracker" && activeTracker && (
                <TrackerPanel
                  title="Attempt Tracker"
                  view={activeTracker}
                  linkedStatusByPokemonId={activeLocalLinkedStatus}
                  linkedDeathDetails={activeLocalLinkedDeathDetails}
                  challengeTotals={activeTrackerTotals}
                  busy={Boolean(busy)}
                  embeddedInLive
                  onCorrect={(payload) => handleApplyCorrection(activeTracker.attemptId, payload)}
                />
              )}

              {liveTab === "graveyard" && activeTracker && (
                <TrackerPanel
                  key="graveyard-view"
                  title="Graveyard"
                  view={activeTracker}
                  linkedStatusByPokemonId={activeLocalLinkedStatus}
                  linkedDeathDetails={activeLocalLinkedDeathDetails}
                  challengeTotals={activeTrackerTotals}
                  busy={Boolean(busy)}
                  initialTab="graveyard"
                  embeddedInLive
                  onCorrect={(payload) => handleApplyCorrection(activeTracker.attemptId, payload)}
                />
              )}
            </div>
          )}

          {currentWorkspace === "room" && otherRoom && (
            <SoulLinkPanel
              key={`${otherRoom.roomId}:${otherRoom.phase}:${otherRoom.activeRunNumber}`}
              snapshot={otherRoom}
              romLibrary={romLibrary}
              rulePresets={rulePresets}
              randomizerPresets={randomizerPresets}
              busy={Boolean(busy)}
              canLaunch={!activeRunning && Boolean(toolStatus?.bizhawkOk)}
              onSaveRulePreset={handleSaveRulePreset}
              onDeleteRulePreset={handleDeleteRulePreset}
              onSaveRandomizerPreset={handleSaveRandomizerPreset}
              onDeleteRandomizerPreset={handleDeleteRandomizerPreset}
              onImportRnqsPreset={handleImportRnqsPreset}
              onUpdateSetup={handleUpdateRoomSetup}
              onAttachPreset={() => handlePickAndAttachRoomPreset(otherRoom)}
              onPromoteRoom={(expectedSetupRevision) =>
                handlePromoteSyncRoom(otherRoom.roomId, expectedSetupRevision)
              }
              onKickMember={(targetMemberId) =>
                handleKickSyncMember(otherRoom.roomId, targetMemberId)
              }
              onVoteNextRun={(expectedActiveRunNumber, ready) =>
                handleVoteNextRun(otherRoom.roomId, expectedActiveRunNumber, ready)
              }
              onRetryProvisioning={() => handleRetryRoomProvisioning(otherRoom.roomId)}
              onLaunchAttempt={handleLaunchAttempt}
              onUpdateRules={(rules, applyMode) =>
                handleUpdateSyncRules(otherRoom.roomId, rules, applyMode)
              }
              onApplyOverride={(runNumber, override) =>
                handleApplySoulLinkOverride(otherRoom.roomId, runNumber, override)
              }
              onLeaveRoom={(forceLocal) => handleLeaveSyncRoom(otherRoom.roomId, forceLocal)}
              onAddRomToLibrary={handleAddRomToLibrary}
              onOpenSetup={() => selectWorkspace("setup")}
              onClose={() => {
                setOpenRoomId(null);
                selectWorkspace("challenges");
              }}
            />
          )}

          {currentWorkspace === "inspection" && inspectedTracker && !inspectedIsActive && (
            <TrackerPanel
              title={inspectedTracker.label}
              view={inspectedTracker.view}
              linkedStatusByPokemonId={inspectedTracker.view.linkedStatusByPokemonId}
              challengeTotals={computeChallengeKilledTotals(
                challenges,
                inspectedTracker.view.attemptId,
                inspectedTracker.view,
                inspectedTracker.view.linkedStatusByPokemonId,
              )}
              busy={Boolean(busy)}
              onCorrect={(payload) =>
                handleApplyCorrection(inspectedTracker.view.attemptId, payload)
              }
              onClose={handleCloseInspection}
            />
          )}

          {currentWorkspace === "challenges" && (
            <ChallengesView
              key={previewReadyForRandomizer ? "preview-randomizer-ready" : "challenges-default"}
              challenges={challenges}
              unlinkedRooms={unlinkedRooms}
              syncRoomByChallengeId={syncRoomByChallengeId}
              romLibrary={romLibrary}
              rulePresets={rulePresets}
              randomizerPresets={randomizerPresets}
              session={session}
              activeRunning={activeRunning}
              canLaunchBizhawk={Boolean(toolStatus?.bizhawkOk)}
              randomizerReady={Boolean(toolStatus?.randomizerOk && toolStatus.javaOk)}
              initialSoloDialogOpen={previewReadyForRandomizer}
              initialSoloRomId={previewReadyForRandomizer ? (romLibrary[0]?.id ?? "") : ""}
              initialRandomizerModalOpen={previewReadyForRandomizer}
              initialRandomizerPresetId={
                previewReadyForRandomizer ? (randomizerPresets[0]?.id ?? "") : ""
              }
              settings={settings}
              busy={Boolean(busy)}
              onAddRomToLibrary={handleAddRomToLibrary}
              onPickPreset={handlePickPreset}
              onSaveRulePreset={handleSaveRulePreset}
              onDeleteRulePreset={handleDeleteRulePreset}
              onSaveRandomizerPreset={handleSaveRandomizerPreset}
              onDeleteRandomizerPreset={handleDeleteRandomizerPreset}
              onImportRnqsPreset={handleImportRnqsPreset}
              onCreateChallenge={handleCreateChallenge}
              onEditChallengeRules={(id) => setEditingChallengeRulesId(id)}
              onCreateAttempt={handleCreateAttempt}
              onDeleteChallenge={handleDeleteChallenge}
              onSetAttemptStatus={handleSetAttemptStatus}
              onInspectAttempt={handleInspectAttempt}
              onLaunchAttempt={handleLaunchAttempt}
              onCreateSyncRoom={handleCreateSyncRoom}
              onJoinSyncRoom={handleJoinSyncRoom}
              onOpenRoom={openRoom}
              onListAttemptCheckpoints={handleListAttemptCheckpoints}
              onRestoreAttemptCheckpoint={handleRestoreAttemptCheckpoint}
              onRestoreAndLaunchCheckpoint={handleRestoreAndLaunchCheckpoint}
              onDeleteAttemptCheckpoint={handleDeleteAttemptCheckpoint}
            />
          )}

          {currentWorkspace === "setup" && (
            <SetupView
              settings={settings}
              toolStatus={toolStatus}
              romLibrary={romLibrary}
              busy={Boolean(busy)}
              onPickTool={handlePickTool}
              onSaveSettingsPatch={handleSaveSettingsPatch}
              onAddRomToLibrary={handleAddRomToLibrary}
              onScanRomFolder={handleScanRomFolder}
              onRemoveRomFromLibrary={handleRemoveRomFromLibrary}
            />
          )}
        </main>

        <Sheet
          open={activeToolDrawer === "bag" && Boolean(session?.capabilities.bagEditor)}
          onOpenChange={(open) => setActiveToolDrawer(open ? "bag" : null)}
        >
          <SheetContent className="max-w-xl">
            <SheetHeader>
              <SheetTitle>Bag &amp; Items</SheetTitle>
              <SheetDescription>Safe overworld RAM bag editor</SheetDescription>
            </SheetHeader>
            <div className="@container flex-1 overflow-y-auto p-4">
              {activeToolDrawer === "bag" && session?.capabilities.bagEditor && (
                <BagEditorDrawer
                  key={`${session.attemptId ?? "none"}:${liveState?.epoch ?? "init"}`}
                  scene={liveState?.scene ?? null}
                  challengeStarted={activeTracker?.challengeStarted ?? false}
                  disabled={Boolean(busy) || session.state !== "connected"}
                  onLoadBag={handleLoadBag}
                  onApplyEdits={handleApplyBagEdits}
                />
              )}
            </div>
          </SheetContent>
        </Sheet>

        <Sheet
          open={activeToolDrawer === "pokemon" && Boolean(session?.capabilities.pokemonEditor)}
          onOpenChange={(open) => setActiveToolDrawer(open ? "pokemon" : null)}
        >
          <SheetContent className="max-w-xl">
            <SheetHeader>
              <SheetTitle>Pokémon Spawner &amp; Editor</SheetTitle>
              <SheetDescription>Safe overworld party editor and spawner</SheetDescription>
            </SheetHeader>
            <div className="@container flex-1 overflow-y-auto p-4">
              {activeToolDrawer === "pokemon" && session?.capabilities.pokemonEditor && (
                <PokemonEditorDrawer
                  key={`${session.attemptId ?? "none"}:${liveState?.epoch ?? "init"}`}
                  scene={liveState?.scene ?? null}
                  disabled={Boolean(busy) || session.state !== "connected"}
                  onLoadEditor={handleLoadPokemonEditor}
                  onSpawnPokemon={handleSpawnPokemon}
                  onEditPartyPokemon={handleEditPartyPokemon}
                  onUndoLastEdit={handleUndoLastPokemonEdit}
                  onSetDebugIgnored={handleSetDebugPokemonIgnored}
                />
              )}
            </div>
          </SheetContent>
        </Sheet>

        <Sheet
          open={activeToolDrawer === "checkpoints" && Boolean(session?.attemptId)}
          onOpenChange={(open) => setActiveToolDrawer(open ? "checkpoints" : null)}
        >
          <SheetContent className="max-w-lg">
            <SheetHeader>
              <SheetTitle>Checkpoint Backups</SheetTitle>
              <SheetDescription>Restore or delete manual and rolling backups</SheetDescription>
            </SheetHeader>
            <div className="@container flex-1 overflow-y-auto p-4">
              {activeToolDrawer === "checkpoints" && session?.attemptId && (
                <CheckpointBackupsPanel
                  attemptId={session.attemptId}
                  isRunningAttempt
                  isConnected={session.state === "connected"}
                  canLaunch={false}
                  busy={Boolean(busy)}
                  refreshKey={`${session.lastCheckpointPath ?? ""}:${session.lastCheckpointAtMs ?? ""}:${activeTracker?.lastEventSeq ?? 0}:${activeTracker?.wipes.filter((w) => w.enforced).length ?? 0}`}
                  settings={settings}
                  onList={handleListAttemptCheckpoints}
                  onRestore={handleRestoreAttemptCheckpoint}
                  onDelete={handleDeleteAttemptCheckpoint}
                  onClose={() => setActiveToolDrawer(null)}
                />
              )}
            </div>
          </SheetContent>
        </Sheet>

        {liveRoomRulesModalOpen && activeSessionRoom && (
          <RulesModal
            title={`Room Rules · ${activeSessionRoom.roomName}`}
            mode="soul_link"
            initialRules={activeSessionRoom.projected.rules}
            presets={rulePresets}
            showApplyMode={true}
            busy={Boolean(busy) || activeSessionRoom.connectionState !== "connected"}
            onSavePreset={handleSaveRulePreset}
            onDeletePreset={handleDeleteRulePreset}
            onApply={async (rules, applyMode) => {
              const ok = await handleUpdateSyncRules(activeSessionRoom.roomId, rules, applyMode);
              if (ok) {
                setLiveRoomRulesModalOpen(false);
              }
            }}
            onClose={() => setLiveRoomRulesModalOpen(false)}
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
                title={`Rules · ${ch.name}`}
                mode={ch.mode}
                initialRules={ch.rules}
                presets={rulePresets}
                showApplyMode={Boolean(activeAttemptForCh)}
                busy={Boolean(busy)}
                onSavePreset={handleSaveRulePreset}
                onDeletePreset={handleDeleteRulePreset}
                onApply={async (rules, applyMode) => {
                  await handleUpdateChallengeRules({
                    challengeId: ch.id,
                    rules,
                    applyMode,
                    attemptId: activeAttemptForCh,
                  });
                }}
                onClose={() => setEditingChallengeRulesId(null)}
              />
            );
          })()}
      </div>
    </TooltipProvider>
  );
}
