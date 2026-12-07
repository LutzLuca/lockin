import { useEffect, useMemo, useState } from "react";
import { BagEditorDrawer } from "./bag-editor-drawer.tsx";
import { CheckpointBackupsPanel } from "./checkpoint-backups-panel.tsx";
import { ChallengesView } from "./components/challenges-view.tsx";
import {
  LiveHeaderBar,
  type AttentionItem,
  type LiveSubTab,
} from "./components/live-header-bar.tsx";
import { SetupView } from "./components/setup-view.tsx";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./components/ui/sheet.tsx";
import { cleanIpcErrorMessage, ToastStack, type ToastItem } from "./components/ui/toast-stack.tsx";
import { TooltipProvider } from "./components/ui/tooltip.tsx";
import { useLockinApp } from "./hooks/use-lockin-app.ts";
import { LiveStatePanel } from "./live-state-panel.tsx";
import { PokemonEditorDrawer } from "./pokemon-editor-drawer.tsx";
import { RulesModal } from "./rules-modal.tsx";
import { SoulLinkPanel } from "./soul-link-panel.tsx";
import { TrackerPanel, type TrackerChallengeKilledTotals } from "./tracker-panel.tsx";

export function App() {
  const {
    bridgeAvailable,
    settings,
    syncUrlDraft,
    setSyncUrlDraft,
    toolStatus,
    romLibrary,
    challenges,
    rulePresets,
    unlinkedRooms,
    bagDrawerOpen,
    setBagDrawerOpen,
    pokemonDrawerOpen,
    setPokemonDrawerOpen,
    checkpointDrawerOpen,
    setCheckpointDrawerOpen,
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
    newName,
    setNewName,
    selectedLibraryRomId,
    selectedLibraryRom,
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
    deadInstanceKeys,
    linkedDeadLabelsByInstance,
    canSaveCheckpoint,
    inspectedIsActive,
    syncRoomByChallengeId,
    otherRoom,
    workspaces,
    currentWorkspace,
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
    handleSelectLibraryRom,
    handleAddAndSelectRomForChallenge,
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

  const [liveTab, setLiveTab] = useState<LiveSubTab>("live");
  const [liveRoomRulesModalOpen, setLiveRoomRulesModalOpen] = useState(false);
  const [dismissedSessionError, setDismissedSessionError] = useState<string | null>(null);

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
    !activeRunning && session?.errorMessage && session.errorMessage !== dismissedSessionError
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
    () => activeSessionRoom?.projected.members.find((m) => m.isLocal)?.linkedDeathDetails,
    [activeSessionRoom],
  );

  const effectiveLiveTab: LiveSubTab =
    liveTab === "links" && !activeSessionRoom
      ? "tracker"
      : liveTab === "graveyard" && !activeTracker
        ? "live"
        : liveTab;

  const computeChallengeKilledTotals = (
    attemptId: string,
    liveView: typeof activeTracker,
    linkedStatus?: Readonly<
      Record<
        string,
        "alive" | "dead" | "linked_dead" | "linked_dead_grace" | "link_broken" | "ignored"
      >
    >,
  ): TrackerChallengeKilledTotals | null => {
    const ch = challenges.find((c) => c.attempts.some((a) => a.id === attemptId));
    if (!ch) return null;
    let totalDirectDeaths = 0;
    let totalLinkedLosses = 0;
    for (const att of ch.attempts) {
      if (att.id === attemptId && liveView) {
        for (const mon of liveView.pokemon) {
          if (mon.status === "dead") {
            totalDirectDeaths += 1;
          } else if (mon.status === "alive") {
            const eff = (linkedStatus ?? liveView.linkedStatusByPokemonId)?.[mon.pokemonId];
            if (eff === "linked_dead" || eff === "linked_dead_grace") {
              totalLinkedLosses += 1;
            }
          }
        }
      } else if (att.summary) {
        totalDirectDeaths += att.summary.directDeaths;
        totalLinkedLosses += att.summary.linkedLosses;
      }
    }
    return {
      attemptCount: ch.attempts.length,
      totalKilledMons: totalDirectDeaths + totalLinkedLosses,
      totalDirectDeaths,
      totalLinkedLosses,
    };
  };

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
    const nonPartyTrackerWarnings = (activeTracker?.warnings ?? []).filter(
      (w) => w.code !== "unclassified_pokemon",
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
    activeRunning,
    activeSessionRoom,
    activeTracker?.warnings,
    selectWorkspace,
    session,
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
          attentionItems={attentionItems}
          hasTrace={hasTrace}
          steadyRepelBusy={steadyRepelBusy}
          canSaveCheckpoint={canSaveCheckpoint}
          busyLabel={busy}
          liveTab={effectiveLiveTab}
          onSelectLiveTab={setLiveTab}
          hasActiveTracker={Boolean(activeTracker)}
          unresolvedCount={unresolvedCount}
          deadCount={deadCount}
          e4ItemsUsed={activeTracker?.e4ItemsUsed ?? 0}
          e4ItemCap={activeTracker?.activeRules.eliteFourOutOfBattleItemCap ?? null}
          showE4Counter={showE4Counter}
          onSetE4ItemsUsed={session?.attemptId ? handleSetE4ItemsUsed : undefined}
          onOpenRules={
            activeSessionRoom
              ? () => setLiveRoomRulesModalOpen(true)
              : activeChallenge
                ? () => setEditingChallengeRulesId(activeChallenge.id)
                : null
          }
          onToggleSteadyRepel={() => {
            if (session) void handleSetSteadyRepel(!session.steadyRepel.enabled);
          }}
          onOpenBag={() => setBagDrawerOpen(true)}
          onOpenSpawner={() => setPokemonDrawerOpen(true)}
          onSaveCheckpoint={() => void handleSaveCheckpoint()}
          onOpenBackups={() => setCheckpointDrawerOpen(true)}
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
              {effectiveLiveTab === "live" && (
                <LiveStatePanel
                  sessionState={session.state}
                  hasMemoryProfile={Boolean(session.memoryProfile)}
                  liveState={liveState}
                  tracker={activeTracker}
                  room={activeSessionRoom}
                  activeRules={activeTracker?.activeRules}
                  encounterHint={activeTracker?.liveEncounterHint}
                  levelCap={activeTracker?.levelCap}
                  deadInstanceKeys={deadInstanceKeys}
                  linkedDeadLabelsByInstance={linkedDeadLabelsByInstance}
                  partyMismatchesByInstance={partyMismatchesByInstance}
                  hideUnseenTrainerPokemon={settings.hideUnseenTrainerPokemon}
                  spriteStyle={settings.spriteStyle}
                  gameId={activeChallenge?.gameId ?? null}
                />
              )}

              {effectiveLiveTab === "links" && activeSessionRoom && (
                <SoulLinkPanel
                  key={`${activeSessionRoom.roomId}:${activeSessionRoom.phase}:${activeSessionRoom.activeRunNumber}`}
                  snapshot={activeSessionRoom}
                  romLibrary={romLibrary}
                  rulePresets={rulePresets}
                  busy={Boolean(busy)}
                  canLaunch={false}
                  embeddedInLive
                  onSaveRulePreset={handleSaveRulePreset}
                  onDeleteRulePreset={handleDeleteRulePreset}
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

              {effectiveLiveTab === "tracker" && activeTracker && (
                <TrackerPanel
                  title="Attempt Tracker"
                  view={activeTracker}
                  linkedStatusByPokemonId={activeLocalLinkedStatus}
                  linkedDeathDetails={activeLocalLinkedDeathDetails}
                  challengeTotals={computeChallengeKilledTotals(
                    activeTracker.attemptId,
                    activeTracker,
                    activeLocalLinkedStatus,
                  )}
                  busy={Boolean(busy)}
                  embeddedInLive
                  onCorrect={(payload) => handleApplyCorrection(activeTracker.attemptId, payload)}
                />
              )}

              {effectiveLiveTab === "graveyard" && activeTracker && (
                <TrackerPanel
                  key="graveyard-view"
                  title="Graveyard"
                  view={activeTracker}
                  linkedStatusByPokemonId={activeLocalLinkedStatus}
                  linkedDeathDetails={activeLocalLinkedDeathDetails}
                  challengeTotals={computeChallengeKilledTotals(
                    activeTracker.attemptId,
                    activeTracker,
                    activeLocalLinkedStatus,
                  )}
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
              busy={Boolean(busy)}
              canLaunch={!activeRunning && Boolean(toolStatus?.bizhawkOk)}
              onSaveRulePreset={handleSaveRulePreset}
              onDeleteRulePreset={handleDeleteRulePreset}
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
              challenges={challenges}
              unlinkedRooms={unlinkedRooms}
              syncRoomByChallengeId={syncRoomByChallengeId}
              romLibrary={romLibrary}
              session={session}
              activeRunning={activeRunning}
              canLaunchBizhawk={Boolean(toolStatus?.bizhawkOk)}
              settings={settings}
              busy={Boolean(busy)}
              newName={newName}
              setNewName={setNewName}
              selectedLibraryRomId={selectedLibraryRomId}
              selectedLibraryRom={selectedLibraryRom}
              newPresetPath={newPresetPath}
              newRules={newRules}
              randomizeFirst={randomizeFirst}
              setRandomizeFirst={setRandomizeFirst}
              onSelectLibraryRom={handleSelectLibraryRom}
              onAddAndSelectRomForChallenge={handleAddAndSelectRomForChallenge}
              onPickPreset={handlePickPreset}
              onOpenNewRules={() => setNewRulesModalOpen(true)}
              onCreateChallenge={handleCreateChallenge}
              onEditChallengeRules={(id) => setEditingChallengeRulesId(id)}
              onCreateAttempt={handleCreateAttempt}
              onDeleteChallenge={handleDeleteChallenge}
              onSetAttemptStatus={handleSetAttemptStatus}
              onInspectAttempt={async (attemptId, label) => {
                if (activeRunning && activeTracker?.attemptId === attemptId) {
                  setLiveTab("tracker");
                }
                await handleInspectAttempt(attemptId, label);
              }}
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
              syncUrlDraft={syncUrlDraft}
              setSyncUrlDraft={setSyncUrlDraft}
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
          open={bagDrawerOpen && Boolean(session?.memoryProfile)}
          onOpenChange={setBagDrawerOpen}
        >
          <SheetContent className="max-w-xl">
            <SheetHeader>
              <SheetTitle>Bag &amp; Items</SheetTitle>
              <SheetDescription>Safe overworld RAM bag editor</SheetDescription>
            </SheetHeader>
            <div className="@container flex-1 overflow-y-auto p-4">
              {bagDrawerOpen && session?.memoryProfile && (
                <BagEditorDrawer
                  key={liveState?.epoch ?? "init"}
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
          open={pokemonDrawerOpen && Boolean(session?.memoryProfile)}
          onOpenChange={setPokemonDrawerOpen}
        >
          <SheetContent className="max-w-xl">
            <SheetHeader>
              <SheetTitle>Pokémon Spawner &amp; Editor</SheetTitle>
              <SheetDescription>Safe overworld party editor and spawner</SheetDescription>
            </SheetHeader>
            <div className="@container flex-1 overflow-y-auto p-4">
              {pokemonDrawerOpen && session?.memoryProfile && (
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
            </div>
          </SheetContent>
        </Sheet>

        <Sheet
          open={checkpointDrawerOpen && Boolean(session?.attemptId)}
          onOpenChange={setCheckpointDrawerOpen}
        >
          <SheetContent className="max-w-lg">
            <SheetHeader>
              <SheetTitle>Checkpoint Backups</SheetTitle>
              <SheetDescription>Restore or delete manual and rolling backups</SheetDescription>
            </SheetHeader>
            <div className="@container flex-1 overflow-y-auto p-4">
              {checkpointDrawerOpen && session?.attemptId && (
                <CheckpointBackupsPanel
                  attemptId={session.attemptId}
                  isRunningAttempt
                  isConnected={session.state === "connected"}
                  canLaunch={false}
                  busy={Boolean(busy)}
                  refreshKey={`${session.lastCheckpointPath ?? ""}:${session.lastCheckpointAtMs ?? ""}`}
                  settings={settings}
                  onList={handleListAttemptCheckpoints}
                  onRestore={handleRestoreAttemptCheckpoint}
                  onDelete={handleDeleteAttemptCheckpoint}
                  onClose={() => setCheckpointDrawerOpen(false)}
                />
              )}
            </div>
          </SheetContent>
        </Sheet>

        {newRulesModalOpen && (
          <RulesModal
            title="New Solo Challenge Rules"
            mode="solo"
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
