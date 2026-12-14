import { ExternalLink, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "./components/ui/button.tsx";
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
import { LiveHeaderBar } from "./features/live/live-header-bar.tsx";
import { LiveStatePanel } from "./features/live/live-state-panel.tsx";
import { SetupView } from "./features/setup/setup-view.tsx";
import { RomLibrarySection } from "./features/setup/rom-library-section.tsx";
import { SoulLinkPanel } from "./features/soul-link/soul-link-panel.tsx";
import { BagEditorDrawer } from "./features/tools/bag-editor-drawer.tsx";
import { CheckpointBackupsPanel } from "./features/tools/checkpoint-backups-panel.tsx";
import { PokemonEditorDrawer } from "./features/tools/pokemon-editor-drawer.tsx";
import { computeChallengeKilledTotals } from "./features/tracker/tracker-helpers.ts";
import { TrackerPanel } from "./features/tracker/tracker-panel.tsx";
import { useLockinApp } from "./hooks/use-lockin-app.ts";
import { projectSoulLinkRunMismatch } from "./lib/soul-link-wipe.ts";

export function App() {
  const {
    bridgeAvailable,
    appInfo,
    updateInfo,
    checkingUpdates,
    showUpdateBanner,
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

  if (!bridgeAvailable) {
    return (
      <main className="mx-auto max-w-xl p-8 text-fg-muted">
        <h1 className="text-base font-semibold text-fg">Lockin</h1>
        <p className="mt-2 text-xs text-danger-fg">Desktop preload bridge unavailable.</p>
      </main>
    );
  }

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
          gameId={activeChallenge?.gameId ?? null}
          challengeName={activeChallenge?.name}
          attemptNumber={activeAttempt?.attemptNumber ?? null}
          hasRoom={Boolean(activeSessionRoom)}
          manualRepelActive={!session?.steadyRepel.enabled && (liveState?.repelSteps ?? 0) > 0}
          hasTrace={hasTrace}
          steadyRepelBusy={steadyRepelBusy}
          canSaveCheckpoint={canSaveCheckpoint}
          pending={busy}
          liveTab={liveTab}
          onSelectLiveTab={setLiveTab}
          hasActiveTracker={Boolean(activeTracker)}
          unresolvedCount={unresolvedCount}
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

        {showUpdateBanner && updateInfo?.latestVersion && updateInfo.releaseUrl && (
          <div className="border-b border-border bg-surface/80 px-4 py-2 text-xs text-fg">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
              <span>
                Lockin <span className="font-semibold">v{updateInfo.latestVersion}</span> is
                available on GitHub Releases.
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => {
                    if (updateInfo.releaseUrl) void handleOpenReleaseUrl(updateInfo.releaseUrl);
                  }}
                >
                  <ExternalLink className="h-3 w-3" />
                  Download
                </Button>
                <button
                  type="button"
                  aria-label="Dismiss update notification"
                  className="cursor-pointer rounded p-1 text-fg-muted hover:text-fg"
                  onClick={handleDismissUpdateBanner}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        <main className="flex flex-1 flex-col">
          {currentWorkspace === "live" && activeRunning && session && (
            <div className="flex flex-1 flex-col">
              {liveTab === "live" && (
                <LiveStatePanel
                  session={session}
                  onSetLevelCapOverride={handleSetLevelCapOverride}
                  onSetE4ItemsUsed={handleSetE4ItemsUsed}
                  onOpenJournal={setLiveTab}
                  liveState={liveState}
                  tracker={activeTracker}
                  room={activeRoomBoundToAttempt}
                  sessionRoom={activeSessionRoom}
                  roomRunMismatch={activeRoomMismatch}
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

              {liveTab !== "live" && liveTab !== "links" && activeTracker && (
                <TrackerPanel
                  initialTab={liveTab}
                  title="Journal"
                  view={activeTracker}
                  linkedStatusByPokemonId={activeLocalLinkedStatus}
                  linkedDeathDetails={activeLocalLinkedDeathDetails}
                  challengeTotals={activeTrackerTotals}
                  busy={Boolean(busy)}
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
              appInfo={appInfo}
              randomizerReady={Boolean(toolStatus?.randomizerOk && toolStatus.javaOk)}
              initialSoloDialogOpen={previewReadyForRandomizer}
              initialSoloRomId={previewReadyForRandomizer ? (romLibrary[0]?.id ?? "") : ""}
              initialRandomizerModalOpen={previewReadyForRandomizer}
              initialRandomizerPresetId={
                previewReadyForRandomizer ? (randomizerPresets[0]?.id ?? "") : ""
              }
              settings={settings}
              busy={Boolean(busy)}
              onOpenSetup={() => selectWorkspace("setup")}
              onOpenLibrary={() => selectWorkspace("library")}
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
              onReturnToLive={() => {
                setLiveTab("live");
                selectWorkspace("live");
              }}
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
              appInfo={appInfo}
              updateInfo={updateInfo}
              checkingUpdates={checkingUpdates}
              settings={settings}
              toolStatus={toolStatus}
              hasTrace={hasTrace}
              busy={Boolean(busy)}
              onPickTool={handlePickTool}
              onSaveSettingsPatch={handleSaveSettingsPatch}
              onCheckForUpdates={handleCheckForUpdates}
              onOpenReleaseUrl={handleOpenReleaseUrl}
              onExportTrace={handleExportTrace}
            />
          )}
          {currentWorkspace === "library" && (
            <div className="workspace-page">
              <RomLibrarySection
                romLibrary={romLibrary}
                busy={Boolean(busy)}
                onAddRomToLibrary={handleAddRomToLibrary}
                onScanRomFolder={handleScanRomFolder}
                onRemoveRomFromLibrary={handleRemoveRomFromLibrary}
              />
            </div>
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
                />
              )}
            </div>
          </SheetContent>
        </Sheet>

        {liveRoomRulesModalOpen && activeSessionRoom && (
          <RulesModal
            title={`Room Rules (${activeSessionRoom.roomName})`}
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
                title={`Rules (${ch.name})`}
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
