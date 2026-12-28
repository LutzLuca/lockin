import type { SoulLinkRoomSnapshot } from "@lockin/domain";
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

function useAutoDismiss(value: string | null, delayMs: number, onExpire: (value: string) => void) {
  useEffect(() => {
    if (!value) return undefined;
    const timer = setTimeout(() => onExpire(value), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs, onExpire, value]);
}

export function App() {
  const app = useLockinApp();
  const {
    actions,
    session,
    liveState,
    activeTracker,
    activeSessionRoom,
    activeRoomBoundToAttempt,
    setNotice,
    setError,
  } = app;

  const [liveRoomRulesModalOpen, setLiveRoomRulesModalOpen] = useState(false);
  const [dismissedSessionError, setDismissedSessionError] = useState<string | null>(null);
  const isRandomizerPreviewScenario = useMemo(
    () =>
      import.meta.env.DEV &&
      window.lockin?.platform === "browser-preview" &&
      new URLSearchParams(window.location.search).get("scenario") === "randomizer",
    [],
  );
  const previewReadyForRandomizer = isRandomizerPreviewScenario && app.romLibrary.length > 0;

  const sessionWarnMsg =
    session?.errorMessage &&
    session.errorMessage !== dismissedSessionError &&
    session.state !== "disconnected"
      ? session.errorMessage
      : null;

  const clearNotice = useCallback(() => setNotice(null), [setNotice]);
  const clearError = useCallback(() => setError(null), [setError]);
  useAutoDismiss(app.notice, 4_000, clearNotice);
  useAutoDismiss(app.error, 8_000, clearError);
  useAutoDismiss(sessionWarnMsg, 8_000, setDismissedSessionError);

  const toasts = useMemo((): readonly ToastItem[] => {
    const list: ToastItem[] = [];
    if (app.error)
      list.push({ id: "error", tone: "error", message: cleanIpcErrorMessage(app.error) });
    if (sessionWarnMsg) {
      list.push({
        id: "session-error",
        tone: "warn",
        message: cleanIpcErrorMessage(sessionWarnMsg),
      });
    }
    if (app.notice) list.push({ id: "notice", tone: "ok", message: app.notice });
    return list;
  }, [app.error, app.notice, sessionWarnMsg]);

  const activeChallenge =
    app.activeRunning && session?.challengeId
      ? (app.challenges.find((c) => c.id === session.challengeId) ?? null)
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
        playingAttemptId: app.activeRunning ? (session?.attemptId ?? null) : null,
        playingRunNumber: activeAttempt?.attemptNumber ?? null,
      }),
    [activeAttempt?.attemptNumber, app.activeRunning, activeSessionRoom, session?.attemptId],
  );

  const activeSessionRoomId = activeSessionRoom?.roomId ?? null;
  const handleLiveVoteNextRun = useCallback(
    (expectedActiveRunNumber: number, ready: boolean) =>
      activeSessionRoomId
        ? actions.voteNextRun(activeSessionRoomId, expectedActiveRunNumber, ready)
        : Promise.resolve(false),
    [actions, activeSessionRoomId],
  );
  const handleLiveRetryProvisioning = useCallback(
    () =>
      activeSessionRoomId
        ? actions.retryRoomProvisioning(activeSessionRoomId)
        : Promise.resolve(false),
    [actions, activeSessionRoomId],
  );
  const handleLiveSwitchToActiveRoomRun = useCallback(
    () =>
      activeSessionRoomId
        ? actions.switchToActiveRoomRun(activeSessionRoomId)
        : Promise.resolve(false),
    [actions, activeSessionRoomId],
  );

  if (!app.bridgeAvailable) {
    return (
      <main className="mx-auto max-w-xl p-8 text-fg-muted">
        <h1 className="text-base font-semibold text-fg">Lockin</h1>
        <p className="mt-2 text-xs text-danger-fg">Desktop preload bridge unavailable.</p>
      </main>
    );
  }

  const renderSoulLinkPanel = (
    room: SoulLinkRoomSnapshot,
    opts: {
      readonly embeddedInLive?: boolean;
      readonly canLaunch: boolean;
      readonly onClose?: () => void;
    },
  ) => (
    <SoulLinkPanel
      key={`${room.roomId}:${room.phase}:${room.activeRunNumber}`}
      snapshot={room}
      romLibrary={app.romLibrary}
      rulePresets={app.rulePresets}
      randomizerPresets={app.randomizerPresets}
      busy={Boolean(app.busy)}
      canLaunch={opts.canLaunch}
      {...(opts.embeddedInLive ? { embeddedInLive: true } : {})}
      onSaveRulePreset={actions.saveRulePreset}
      onDeleteRulePreset={actions.deleteRulePreset}
      onSaveRandomizerPreset={actions.saveRandomizerPreset}
      onDeleteRandomizerPreset={actions.deleteRandomizerPreset}
      onImportRnqsPreset={actions.importRnqsPreset}
      onUpdateSetup={actions.updateRoomSetup}
      onAttachPreset={() => actions.pickAndAttachRoomPreset(room)}
      onPromoteRoom={(rev) => actions.promoteSyncRoom(room.roomId, rev)}
      onKickMember={(memberId) => actions.kickSyncMember(room.roomId, memberId)}
      onVoteNextRun={(runNum, ready) => actions.voteNextRun(room.roomId, runNum, ready)}
      onRetryProvisioning={() => actions.retryRoomProvisioning(room.roomId)}
      onLaunchAttempt={actions.launchAttempt}
      onUpdateRules={(rules, mode) => actions.updateSyncRules(room.roomId, rules, mode)}
      onApplyOverride={(runNum, override) =>
        actions.applySoulLinkOverride(room.roomId, runNum, override)
      }
      onLeaveRoom={(forceLocal) => actions.leaveSyncRoom(room.roomId, forceLocal)}
      onAddRomToLibrary={actions.addRomToLibrary}
      onOpenSetup={() => actions.selectWorkspace("setup")}
      onClose={opts.onClose}
    />
  );

  const activeTrackerTotals = activeTracker
    ? computeChallengeKilledTotals(
        app.challenges,
        activeTracker.attemptId,
        activeTracker,
        app.activeLocalLinkedStatus,
      )
    : null;
  const editingChallenge = app.editingChallengeRulesId
    ? (app.challenges.find((c) => c.id === app.editingChallengeRulesId) ?? null)
    : null;
  const editingChallengeAttemptId = editingChallenge
    ? session?.challengeId === editingChallenge.id && session.attemptId
      ? session.attemptId
      : (editingChallenge.attempts[0]?.id ?? null)
    : null;

  return (
    <TooltipProvider>
      <div className="flex min-h-screen flex-col bg-bg text-fg">
        <LiveHeaderBar
          workspaces={app.workspaces}
          currentWorkspace={app.currentWorkspace}
          onSelectWorkspace={actions.selectWorkspace}
          activeRunning={app.activeRunning}
          session={session}
          gameId={activeChallenge?.gameId ?? null}
          challengeName={activeChallenge?.name}
          attemptNumber={activeAttempt?.attemptNumber ?? null}
          hasRoom={Boolean(activeSessionRoom)}
          manualRepelActive={!session?.steadyRepel.enabled && (liveState?.repelSteps ?? 0) > 0}
          overlayMode={app.settings.overlayMode}
          overlayModeBusy={Boolean(app.busy)}
          hasTrace={app.hasTrace}
          steadyRepelBusy={app.steadyRepelBusy}
          canSaveCheckpoint={app.canSaveCheckpoint}
          pending={app.busy}
          liveTab={app.liveTab}
          onSelectLiveTab={app.setLiveTab}
          hasActiveTracker={Boolean(activeTracker)}
          unresolvedCount={unresolvedCount}
          onOpenRules={
            activeRoomBoundToAttempt
              ? () => setLiveRoomRulesModalOpen(true)
              : activeSessionRoom
                ? null
                : activeChallenge
                  ? () => app.setEditingChallengeRulesId(activeChallenge.id)
                  : null
          }
          onSelectOverlayMode={(nextMode) => {
            void actions.saveSettingsPatch("Updating in-game overlay...", {
              overlayMode: nextMode,
            });
          }}
          onToggleSteadyRepel={() => {
            if (session) void actions.setSteadyRepel(!session.steadyRepel.enabled);
          }}
          onOpenBag={() => app.setActiveToolDrawer("bag")}
          onOpenSpawner={() => app.setActiveToolDrawer("pokemon")}
          onSaveCheckpoint={() => void actions.saveCheckpoint()}
          onOpenBackups={() => app.setActiveToolDrawer("checkpoints")}
          onExportTrace={() => void actions.exportTrace()}
          onCloseSession={(save) => void actions.closeSession(save)}
        />

        <ToastStack
          toasts={toasts}
          onDismiss={(id) => {
            if (id === "notice") app.setNotice(null);
            else if (id === "error") app.setError(null);
            else if (id === "session-error" && session?.errorMessage) {
              setDismissedSessionError(session.errorMessage);
            }
          }}
        />

        {app.showUpdateBanner && app.updateInfo?.latestVersion && app.updateInfo.releaseUrl && (
          <div className="border-b border-border bg-surface/80 px-4 py-2 text-xs text-fg">
            <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2">
              <span>
                Lockin <span className="font-semibold">v{app.updateInfo.latestVersion}</span> is
                available on GitHub Releases.
              </span>
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => {
                    if (app.updateInfo?.releaseUrl) {
                      void actions.openReleaseUrl(app.updateInfo.releaseUrl);
                    }
                  }}
                >
                  <ExternalLink className="h-3 w-3" />
                  Download
                </Button>
                <button
                  type="button"
                  aria-label="Dismiss update notification"
                  className="cursor-pointer rounded p-1 text-fg-muted hover:text-fg"
                  onClick={app.dismissUpdateBanner}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        <main className="flex flex-1 flex-col">
          {app.currentWorkspace === "live" && app.activeRunning && session && (
            <div className="flex flex-1 flex-col">
              {app.liveTab === "live" && (
                <LiveStatePanel
                  session={session}
                  onSetLevelCapOverride={actions.setLevelCapOverride}
                  onSetE4ItemsUsed={actions.setE4ItemsUsed}
                  onOpenJournal={app.setLiveTab}
                  liveState={liveState}
                  tracker={activeTracker}
                  room={activeRoomBoundToAttempt}
                  sessionRoom={activeSessionRoom}
                  roomRunMismatch={activeRoomMismatch}
                  deadInstanceKeys={app.deadInstanceKeys}
                  linkedDeadLabelsByInstance={app.linkedDeadLabelsByInstance}
                  partyMismatchesByInstance={app.partyMismatchesByInstance}
                  hideUnseenTrainerPokemon={app.settings.hideUnseenTrainerPokemon}
                  spriteStyle={app.settings.spriteStyle}
                  gameId={activeChallenge?.gameId ?? null}
                  busy={Boolean(app.busy)}
                  canSwitchRun={app.canSaveCheckpoint}
                  onVoteNextRun={activeRoomBoundToAttempt ? handleLiveVoteNextRun : undefined}
                  onRetryProvisioning={activeSessionRoom ? handleLiveRetryProvisioning : undefined}
                  onSwitchToActiveRoomRun={
                    activeRoomMismatch ? handleLiveSwitchToActiveRoomRun : undefined
                  }
                />
              )}

              {app.liveTab === "links" &&
                activeSessionRoom &&
                renderSoulLinkPanel(activeSessionRoom, { embeddedInLive: true, canLaunch: false })}

              {app.liveTab !== "live" && app.liveTab !== "links" && activeTracker && (
                <TrackerPanel
                  initialTab={app.liveTab}
                  title="Journal"
                  view={activeTracker}
                  linkedStatusByPokemonId={app.activeLocalLinkedStatus}
                  linkedDeathDetails={activeLocalLinkedDeathDetails}
                  challengeTotals={activeTrackerTotals}
                  busy={Boolean(app.busy)}
                  embeddedInLive
                  onCorrect={(payload) => actions.applyCorrection(activeTracker.attemptId, payload)}
                />
              )}
            </div>
          )}

          {app.currentWorkspace === "room" &&
            app.otherRoom &&
            renderSoulLinkPanel(app.otherRoom, {
              canLaunch: !app.activeRunning && Boolean(app.toolStatus?.bizhawkOk),
              onClose: () => {
                app.setOpenRoomId(null);
                actions.selectWorkspace("challenges");
              },
            })}

          {app.currentWorkspace === "inspection" &&
            app.inspectedTracker &&
            !app.inspectedIsActive && (
              <TrackerPanel
                title={app.inspectedTracker.label}
                view={app.inspectedTracker.view}
                linkedStatusByPokemonId={app.inspectedTracker.view.linkedStatusByPokemonId}
                challengeTotals={computeChallengeKilledTotals(
                  app.challenges,
                  app.inspectedTracker.view.attemptId,
                  app.inspectedTracker.view,
                  app.inspectedTracker.view.linkedStatusByPokemonId,
                )}
                busy={Boolean(app.busy)}
                onCorrect={(payload) =>
                  actions.applyCorrection(app.inspectedTracker?.view.attemptId ?? "", payload)
                }
                onClose={actions.closeInspection}
              />
            )}

          {app.currentWorkspace === "challenges" && (
            <ChallengesView
              key={previewReadyForRandomizer ? "preview-randomizer-ready" : "challenges-default"}
              challenges={app.challenges}
              unlinkedRooms={app.unlinkedRooms}
              syncRoomByChallengeId={app.syncRoomByChallengeId}
              romLibrary={app.romLibrary}
              rulePresets={app.rulePresets}
              randomizerPresets={app.randomizerPresets}
              session={session}
              activeRunning={app.activeRunning}
              canLaunchBizhawk={Boolean(app.toolStatus?.bizhawkOk)}
              appInfo={app.appInfo}
              randomizerReady={Boolean(app.toolStatus?.randomizerOk && app.toolStatus.javaOk)}
              initialSoloDialogOpen={previewReadyForRandomizer}
              initialSoloRomId={previewReadyForRandomizer ? (app.romLibrary[0]?.id ?? "") : ""}
              initialRandomizerModalOpen={previewReadyForRandomizer}
              initialRandomizerPresetId={
                previewReadyForRandomizer ? (app.randomizerPresets[0]?.id ?? "") : ""
              }
              settings={app.settings}
              busy={Boolean(app.busy)}
              onOpenSetup={() => actions.selectWorkspace("setup")}
              onOpenLibrary={() => actions.selectWorkspace("library")}
              onAddRomToLibrary={actions.addRomToLibrary}
              onPickPreset={actions.pickPreset}
              onSaveRulePreset={actions.saveRulePreset}
              onDeleteRulePreset={actions.deleteRulePreset}
              onSaveRandomizerPreset={actions.saveRandomizerPreset}
              onDeleteRandomizerPreset={actions.deleteRandomizerPreset}
              onImportRnqsPreset={actions.importRnqsPreset}
              onCreateChallenge={actions.createChallenge}
              onEditChallengeRules={(id) => app.setEditingChallengeRulesId(id)}
              onCreateAttempt={actions.createAttempt}
              onDeleteChallenge={actions.deleteChallenge}
              onSetAttemptStatus={actions.setAttemptStatus}
              onReturnToLive={() => {
                app.setLiveTab("live");
                actions.selectWorkspace("live");
              }}
              onInspectAttempt={actions.inspectAttempt}
              onLaunchAttempt={actions.launchAttempt}
              onCreateSyncRoom={actions.createSyncRoom}
              onJoinSyncRoom={actions.joinSyncRoom}
              onOpenRoom={actions.openRoom}
              onListAttemptCheckpoints={actions.listAttemptCheckpoints}
              onRestoreAttemptCheckpoint={actions.restoreAttemptCheckpoint}
              onRestoreAndLaunchCheckpoint={actions.restoreAndLaunchCheckpoint}
              onDeleteAttemptCheckpoint={actions.deleteAttemptCheckpoint}
            />
          )}

          {app.currentWorkspace === "setup" && (
            <SetupView
              appInfo={app.appInfo}
              updateInfo={app.updateInfo}
              checkingUpdates={app.checkingUpdates}
              settings={app.settings}
              toolStatus={app.toolStatus}
              hasTrace={app.hasTrace}
              busy={Boolean(app.busy)}
              onPickTool={actions.pickTool}
              onSaveSettingsPatch={actions.saveSettingsPatch}
              onCheckForUpdates={actions.checkForUpdates}
              onOpenReleaseUrl={actions.openReleaseUrl}
              onExportTrace={actions.exportTrace}
            />
          )}

          {app.currentWorkspace === "library" && (
            <div className="workspace-page">
              <RomLibrarySection
                romLibrary={app.romLibrary}
                busy={Boolean(app.busy)}
                onAddRomToLibrary={actions.addRomToLibrary}
                onScanRomFolder={actions.scanRomFolder}
                onRemoveRomFromLibrary={actions.removeRomFromLibrary}
              />
            </div>
          )}
        </main>

        <Sheet
          open={app.activeToolDrawer === "bag" && Boolean(session?.capabilities.bagEditor)}
          onOpenChange={(open) => app.setActiveToolDrawer(open ? "bag" : null)}
        >
          <SheetContent className="max-w-xl">
            <SheetHeader>
              <SheetTitle>Bag &amp; Items</SheetTitle>
              <SheetDescription>Safe overworld RAM bag editor</SheetDescription>
            </SheetHeader>
            <div className="@container flex-1 overflow-y-auto p-4">
              {app.activeToolDrawer === "bag" && session?.capabilities.bagEditor && (
                <BagEditorDrawer
                  key={`${session.attemptId ?? "none"}:${liveState?.epoch ?? "init"}`}
                  scene={liveState?.scene ?? null}
                  challengeStarted={activeTracker?.challengeStarted ?? false}
                  disabled={Boolean(app.busy) || session.state !== "connected"}
                  onLoadBag={actions.loadBag}
                  onApplyEdits={actions.applyBagEdits}
                />
              )}
            </div>
          </SheetContent>
        </Sheet>

        <Sheet
          open={app.activeToolDrawer === "pokemon" && Boolean(session?.capabilities.pokemonEditor)}
          onOpenChange={(open) => app.setActiveToolDrawer(open ? "pokemon" : null)}
        >
          <SheetContent className="max-w-xl">
            <SheetHeader>
              <SheetTitle>Pokémon Spawner &amp; Editor</SheetTitle>
              <SheetDescription>Safe overworld party editor and spawner</SheetDescription>
            </SheetHeader>
            <div className="@container flex-1 overflow-y-auto p-4">
              {app.activeToolDrawer === "pokemon" && session?.capabilities.pokemonEditor && (
                <PokemonEditorDrawer
                  key={`${session.attemptId ?? "none"}:${liveState?.epoch ?? "init"}`}
                  scene={liveState?.scene ?? null}
                  disabled={Boolean(app.busy) || session.state !== "connected"}
                  onLoadEditor={actions.loadPokemonEditor}
                  onSpawnPokemon={actions.spawnPokemon}
                  onEditPartyPokemon={actions.editPartyPokemon}
                  onUndoLastEdit={actions.undoLastPokemonEdit}
                  onSetDebugIgnored={actions.setDebugPokemonIgnored}
                />
              )}
            </div>
          </SheetContent>
        </Sheet>

        <Sheet
          open={app.activeToolDrawer === "checkpoints" && Boolean(session?.attemptId)}
          onOpenChange={(open) => app.setActiveToolDrawer(open ? "checkpoints" : null)}
        >
          <SheetContent className="max-w-lg">
            <SheetHeader>
              <SheetTitle>Checkpoint Backups</SheetTitle>
              <SheetDescription>Restore or delete manual and rolling backups</SheetDescription>
            </SheetHeader>
            <div className="@container flex-1 overflow-y-auto p-4">
              {app.activeToolDrawer === "checkpoints" && session?.attemptId && (
                <CheckpointBackupsPanel
                  attemptId={session.attemptId}
                  isRunningAttempt
                  isConnected={session.state === "connected"}
                  canLaunch={false}
                  busy={Boolean(app.busy)}
                  refreshKey={`${session.lastCheckpointPath ?? ""}:${session.lastCheckpointAtMs ?? ""}:${activeTracker?.lastEventSeq ?? 0}:${activeTracker?.wipes.filter((w) => w.enforced).length ?? 0}`}
                  settings={app.settings}
                  onList={actions.listAttemptCheckpoints}
                  onRestore={actions.restoreAttemptCheckpoint}
                  onDelete={actions.deleteAttemptCheckpoint}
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
            presets={app.rulePresets}
            showApplyMode={true}
            busy={Boolean(app.busy) || activeSessionRoom.connectionState !== "connected"}
            onSavePreset={actions.saveRulePreset}
            onDeletePreset={actions.deleteRulePreset}
            onApply={async (rules, applyMode) => {
              if (await actions.updateSyncRules(activeSessionRoom.roomId, rules, applyMode)) {
                setLiveRoomRulesModalOpen(false);
              }
            }}
            onClose={() => setLiveRoomRulesModalOpen(false)}
          />
        )}

        {editingChallenge && (
          <RulesModal
            title={`Rules (${editingChallenge.name})`}
            mode={editingChallenge.mode}
            initialRules={editingChallenge.rules}
            presets={app.rulePresets}
            showApplyMode={Boolean(editingChallengeAttemptId)}
            busy={Boolean(app.busy)}
            onSavePreset={actions.saveRulePreset}
            onDeletePreset={actions.deleteRulePreset}
            onApply={async (rules, applyMode) => {
              await actions.updateChallengeRules({
                challengeId: editingChallenge.id,
                rules,
                applyMode,
                attemptId: editingChallengeAttemptId,
              });
            }}
            onClose={() => app.setEditingChallengeRulesId(null)}
          />
        )}
      </div>
    </TooltipProvider>
  );
}
