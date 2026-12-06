import {
  DEFAULT_SYNC_SERVER_URL,
  formatGameDisplayName,
  type AttemptStatus,
  type SpriteStyle,
} from "@lockin/domain";
import { useState } from "react";
import { BagEditorDrawer } from "./bag-editor-drawer.tsx";
import { CheckpointBackupsPanel } from "./checkpoint-backups-panel.tsx";
import { useLockinApp } from "./hooks/use-lockin-app.ts";
import { LiveStatePanel } from "./live-state-panel.tsx";
import { PokemonEditorDrawer } from "./pokemon-editor-drawer.tsx";
import { RulesModal, RulesSummaryBar } from "./rules-modal.tsx";
import { SoulLinkPanel } from "./soul-link-panel.tsx";
import { TrackerPanel, type TrackerChallengeKilledTotals } from "./tracker-panel.tsx";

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

  const [lobbyActionTab, setLobbyActionTab] = useState<"closed" | "create" | "join">("closed");
  const [lobbyDisplayName, setLobbyDisplayName] = useState("");
  const [lobbyRoomName, setLobbyRoomName] = useState("");
  const [lobbyRoomCode, setLobbyRoomCode] = useState("");
  const [confirmDeleteChallengeId, setConfirmDeleteChallengeId] = useState<string | null>(null);
  const [expandedBackupsAttemptId, setExpandedBackupsAttemptId] = useState<string | null>(null);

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

  const availableLibraryRoms = romLibrary.filter((r) => r.available && r.memoryProfile !== null);

  const handleSubmitLobbyEntry = async () => {
    const trimmedName = lobbyDisplayName.trim();
    if (!trimmedName) return;
    if (lobbyActionTab === "create") {
      if (!lobbyRoomName.trim()) return;
      const ok = await handleCreateSyncRoom({
        roomName: lobbyRoomName.trim(),
        displayName: trimmedName,
      });
      if (ok) {
        setLobbyRoomName("");
        setLobbyActionTab("closed");
      }
    } else if (lobbyActionTab === "join") {
      if (!lobbyRoomCode.trim()) return;
      const ok = await handleJoinSyncRoom({
        roomCode: lobbyRoomCode.trim(),
        displayName: trimmedName,
      });
      if (ok) {
        setLobbyRoomCode("");
        setLobbyActionTab("closed");
      }
    }
  };

  if (!bridgeAvailable) {
    return (
      <main className="mx-auto max-w-2xl p-8 text-slate-300">
        <h1 className="text-xl font-semibold text-white">Lockin</h1>
        <p className="mt-2 text-sm text-rose-400">Desktop preload bridge unavailable.</p>
      </main>
    );
  }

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
                    {session.lastCheckpointKind && (
                      <span className="ml-1.5 text-slate-500">
                        (
                        {session.lastCheckpointKind === "auto"
                          ? `Auto${session.lastCheckpointLabel ? ` · ${session.lastCheckpointLabel}` : ""}`
                          : (session.lastCheckpointLabel ?? "Manual")}
                        )
                      </span>
                    )}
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
                    {(() => {
                      const repel = session.steadyRepel;
                      const manualRepelActive = !repel.enabled && (liveState?.repelSteps ?? 0) > 0;
                      const label = repel.enabled
                        ? repel.pending
                          ? "Steady Repel: Pending"
                          : "Steady Repel: ON"
                        : repel.pending
                          ? "Steady Repel: Clearing…"
                          : manualRepelActive
                            ? "Steady Repel: OFF · In-Game"
                            : "Steady Repel: OFF";
                      const title = repel.pending
                        ? (repel.reason ??
                          (repel.enabled
                            ? "Steady Repel armed: activates automatically in the overworld."
                            : "Deactivating Repel automatically in the overworld."))
                        : repel.enabled
                          ? "Steady Repel active: keeps Max Repel topped up automatically without popups (repels wild Pokémon below your lead's level). Click to turn off cleanly."
                          : manualRepelActive
                            ? "An in-game Repel is currently active. Click to enable Steady Repel so it stays topped up automatically."
                            : "Activate Steady Repel: keeps Max Repel active automatically (repels wild Pokémon below your lead's level).";
                      const buttonTone = repel.pending
                        ? "border-amber-500/55 bg-amber-950/50 text-amber-100 hover:bg-amber-950/70"
                        : repel.enabled
                          ? "border-cyan-400/60 bg-cyan-950/60 text-cyan-100 hover:bg-cyan-950/80"
                          : manualRepelActive
                            ? "border-cyan-500/35 bg-slate-900 text-cyan-200 hover:bg-cyan-950/35"
                            : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800";
                      const dotTone = repel.pending
                        ? "bg-amber-400"
                        : repel.enabled
                          ? "bg-cyan-400"
                          : manualRepelActive
                            ? "bg-cyan-500/60"
                            : "bg-slate-600";
                      return (
                        <button
                          type="button"
                          aria-pressed={repel.enabled}
                          title={title}
                          disabled={session.state !== "connected" || steadyRepelBusy}
                          onClick={() => void handleSetSteadyRepel(!repel.enabled)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${buttonTone}`}
                        >
                          <span className={`inline-block h-2 w-2 rounded-full ${dotTone}`} />
                          {label}
                        </button>
                      );
                    })()}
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
                  onClick={() => void handleSaveCheckpoint()}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-40"
                >
                  Save Checkpoint
                </button>
                {session.attemptId && (
                  <button
                    type="button"
                    aria-expanded={checkpointDrawerOpen}
                    disabled={session.state !== "connected"}
                    onClick={() => setCheckpointDrawerOpen((prev) => !prev)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${
                      checkpointDrawerOpen
                        ? "border-cyan-500/60 bg-cyan-950/60 text-cyan-100"
                        : "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800"
                    }`}
                  >
                    {checkpointDrawerOpen ? "Hide Backups" : "Backups"}
                  </button>
                )}
                <button
                  type="button"
                  disabled={!canSaveCheckpoint}
                  onClick={() => void handleCloseSession(true)}
                  className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-40"
                >
                  Save &amp; Close
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void handleCloseSession(false)}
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
              spriteStyle={settings.spriteStyle ?? "gen5-animated"}
              gameId={challenges.find((c) => c.id === session.challengeId)?.gameId ?? null}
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
            {checkpointDrawerOpen && session.attemptId && (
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
                key={`${room.roomId}:${room.phase}:${room.activeRunNumber}`}
                snapshot={room}
                romLibrary={romLibrary}
                rulePresets={rulePresets}
                busy={Boolean(busy)}
                canLaunch={!activeRunning && Boolean(toolStatus?.bizhawkOk)}
                onSaveRulePreset={handleSaveRulePreset}
                onDeleteRulePreset={handleDeleteRulePreset}
                onUpdateSetup={handleUpdateRoomSetup}
                onAttachPreset={() => handlePickAndAttachRoomPreset(room)}
                onPromoteRoom={(expectedSetupRevision) =>
                  handlePromoteSyncRoom(room.roomId, expectedSetupRevision)
                }
                onKickMember={(targetMemberId) => handleKickSyncMember(room.roomId, targetMemberId)}
                onVoteNextRun={(expectedActiveRunNumber, ready) =>
                  handleVoteNextRun(room.roomId, expectedActiveRunNumber, ready)
                }
                onRetryProvisioning={() => handleRetryRoomProvisioning(room.roomId)}
                onLaunchAttempt={handleLaunchAttempt}
                onUpdateRules={(rules, applyMode) =>
                  handleUpdateSyncRules(room.roomId, rules, applyMode)
                }
                onApplyOverride={(runNumber, override) =>
                  handleApplySoulLinkOverride(room.roomId, runNumber, override)
                }
                onLeaveRoom={(forceLocal) => handleLeaveSyncRoom(room.roomId, forceLocal)}
                onAddRomToLibrary={handleAddRomToLibrary}
                onOpenSetup={() => selectWorkspace("setup")}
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
              challengeTotals={computeChallengeKilledTotals(
                activeTracker.attemptId,
                activeTracker,
                activeLocalLinkedStatus,
              )}
              busy={Boolean(busy)}
              onCorrect={(payload) => handleApplyCorrection(activeTracker.attemptId, payload)}
            />
          </div>
        )}

        {inspectedTracker && !inspectedIsActive && (
          <div hidden={currentWorkspace !== "inspection"}>
            <TrackerPanel
              title={`Attempt Tracker: ${inspectedTracker.label}`}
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
                void handleSaveSettingsPatch("Saving sync server URL...", {
                  syncServerUrl: syncUrlDraft.trim() || DEFAULT_SYNC_SERVER_URL,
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
                void handleSaveSettingsPatch("Saving battle overlay preference...", {
                  hideUnseenTrainerPokemon: e.target.checked,
                })
              }
            />
            Hide unseen trainer Pokémon in battle overlay (show &ldquo;?&rdquo; until sent out)
          </label>

          <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-300">
            <label htmlFor="sprite-style-select" className="font-semibold text-slate-300">
              Pokémon Sprite Style
            </label>
            <select
              id="sprite-style-select"
              disabled={Boolean(busy)}
              value={settings.spriteStyle ?? "gen5-animated"}
              onChange={(e) => {
                const value = e.target.value;
                const nextStyle: SpriteStyle =
                  value === "gen5-static" || value === "game-native" ? value : "gen5-animated";
                void handleSaveSettingsPatch("Saving sprite style...", {
                  spriteStyle: nextStyle,
                });
              }}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white disabled:opacity-40"
            >
              <option value="gen5-animated">Gen 5 Animated (Active Party &amp; Battle)</option>
              <option value="gen5-static">Gen 5 Static (Low CPU)</option>
              <option value="game-native">Game-Native Static (FireRed / Emerald / Platinum)</option>
            </select>
            <span className="text-[11px] text-slate-500">
              Cached locally on disk after first view
            </span>
          </div>

          <div className="mt-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2.5 text-xs text-slate-300">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 font-semibold text-slate-200">
                <input
                  type="checkbox"
                  disabled={Boolean(busy)}
                  checked={settings.autoCheckpointEnabled ?? true}
                  onChange={(e) =>
                    void handleSaveSettingsPatch("Saving auto-checkpoint preference...", {
                      autoCheckpointEnabled: e.target.checked,
                    })
                  }
                />
                Auto-Checkpoints &amp; Rolling Backups
              </label>
              <span className="text-[11px] text-slate-500">
                Manual checkpoints are always kept separate and never auto-deleted
              </span>
            </div>
            {(settings.autoCheckpointEnabled ?? true) && (
              <div className="mt-2.5 flex flex-wrap items-center gap-3 border-t border-slate-800/80 pt-2.5">
                <div className="flex items-center gap-1.5">
                  <label htmlFor="auto-cp-interval-select" className="text-slate-400">
                    Periodic
                  </label>
                  <select
                    id="auto-cp-interval-select"
                    disabled={Boolean(busy)}
                    value={settings.autoCheckpointIntervalMinutes ?? 5}
                    onChange={(e) => {
                      const minutes = Number.parseInt(e.target.value, 10);
                      void handleSaveSettingsPatch("Saving auto-checkpoint interval...", {
                        autoCheckpointIntervalMinutes: Number.isInteger(minutes) ? minutes : 5,
                      });
                    }}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white disabled:opacity-40"
                  >
                    <option value={0}>Off (milestones only)</option>
                    <option value={3}>Every 3 min</option>
                    <option value={5}>Every 5 min</option>
                    <option value={10}>Every 10 min</option>
                    <option value={15}>Every 15 min</option>
                  </select>
                </div>
                <label className="flex items-center gap-1.5 text-slate-300">
                  <input
                    type="checkbox"
                    disabled={Boolean(busy)}
                    checked={settings.autoCheckpointOnMilestones ?? true}
                    onChange={(e) =>
                      void handleSaveSettingsPatch("Saving milestone auto-checkpoint setting...", {
                        autoCheckpointOnMilestones: e.target.checked,
                      })
                    }
                  />
                  Save on milestones (badges &amp; catches)
                </label>
                <div className="flex items-center gap-1.5">
                  <label htmlFor="auto-cp-max-select" className="text-slate-400">
                    Retention
                  </label>
                  <select
                    id="auto-cp-max-select"
                    disabled={Boolean(busy)}
                    value={settings.autoCheckpointMaxCount ?? 5}
                    onChange={(e) => {
                      const count = Number.parseInt(e.target.value, 10);
                      void handleSaveSettingsPatch("Saving backup retention limit...", {
                        autoCheckpointMaxCount: Number.isInteger(count) ? count : 5,
                      });
                    }}
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-white disabled:opacity-40"
                  >
                    <option value={3}>Keep last 3 auto</option>
                    <option value={5}>Keep last 5 auto</option>
                    <option value={8}>Keep last 8 auto</option>
                    <option value={10}>Keep last 10 auto</option>
                  </select>
                </div>
              </div>
            )}
          </div>

          <div className="mt-4 border-t border-slate-800 pt-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  ROM Library ({romLibrary.length})
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Indexed in place. Used for Solo runs and automatic Soul Link lobby matching.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void handleAddRomToLibrary()}
                  className="rounded bg-sky-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                >
                  + Add ROM
                </button>
                <button
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => void handleScanRomFolder()}
                  className="rounded bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                >
                  Scan Folder
                </button>
              </div>
            </div>
            {romLibrary.length === 0 ? (
              <p className="mt-2 rounded-lg border border-dashed border-slate-800 px-3 py-2 text-xs text-slate-500">
                No ROMs added yet. Click &ldquo;+ Add ROM&rdquo; or &ldquo;Scan Folder&rdquo; to
                index supported ROMs.
              </p>
            ) : (
              <div className="mt-2 flex flex-col gap-1.5">
                {romLibrary.map((entry) => (
                  <div
                    key={entry.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-white">
                          {formatGameDisplayName(entry.gameId, entry.language)}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">
                          [{entry.gameCode}] Rev {entry.revision} • {entry.system.toUpperCase()}
                        </span>
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                            entry.available
                              ? "bg-emerald-500/15 text-emerald-300"
                              : "bg-rose-500/15 text-rose-300"
                          }`}
                        >
                          {entry.available ? "Available" : "Missing"}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                        {entry.filePath}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => void handleRemoveRomFromLibrary(entry.id)}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-400 hover:text-rose-300 disabled:opacity-40"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section
          hidden={currentWorkspace !== "challenges"}
          className="rounded-xl border border-slate-800 bg-slate-900/60 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-400">
              Challenges &amp; Soul Link Lobbies
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={lobbyActionTab === "create"}
                onClick={() =>
                  setLobbyActionTab((prev) => (prev === "create" ? "closed" : "create"))
                }
                className="rounded-lg border border-indigo-500/40 bg-indigo-950/50 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-900/50"
              >
                + Create Soul Link Lobby
              </button>
              <button
                type="button"
                aria-pressed={lobbyActionTab === "join"}
                onClick={() => setLobbyActionTab((prev) => (prev === "join" ? "closed" : "join"))}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                Join by Code
              </button>
            </div>
          </div>

          {lobbyActionTab !== "closed" && (
            <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-indigo-500/35 bg-indigo-950/20 p-2.5 text-xs">
              <input
                type="text"
                value={lobbyDisplayName}
                onChange={(e) => setLobbyDisplayName(e.target.value)}
                placeholder="Your player name"
                className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
              />
              {lobbyActionTab === "create" ? (
                <input
                  type="text"
                  value={lobbyRoomName}
                  onChange={(e) => setLobbyRoomName(e.target.value)}
                  placeholder="Room name (e.g. Platinum Duo)"
                  className="min-w-48 flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
                />
              ) : (
                <input
                  type="text"
                  value={lobbyRoomCode}
                  onChange={(e) => setLobbyRoomCode(e.target.value)}
                  placeholder="Invite code (e.g. K7P9M-2XQ4V)"
                  className="min-w-48 flex-1 rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs uppercase text-white placeholder:text-slate-500"
                />
              )}
              <button
                type="button"
                disabled={
                  Boolean(busy) ||
                  !lobbyDisplayName.trim() ||
                  (lobbyActionTab === "create" ? !lobbyRoomName.trim() : !lobbyRoomCode.trim())
                }
                onClick={() => void handleSubmitLobbyEntry()}
                className="rounded bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
              >
                {lobbyActionTab === "create" ? "Create Lobby" : "Join Lobby"}
              </button>
              <button
                type="button"
                onClick={() => setLobbyActionTab("closed")}
                className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
              >
                Cancel
              </button>
            </div>
          )}

          {unlinkedRooms.length > 0 && (
            <div className="mt-2.5 flex flex-col gap-2">
              {unlinkedRooms.map((room) => {
                const activeCount = room.projected.members.filter(
                  (m) => m.leftAtMs === null,
                ).length;
                return (
                  <div
                    key={room.roomId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-500/35 bg-indigo-950/20 px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-white">{room.roomName}</span>
                      <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[11px] text-indigo-200">
                        {room.roomCode}
                      </span>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                        {room.phase === "closed"
                          ? "Closed"
                          : room.phase === "lobby"
                            ? `Lobby • ${activeCount} player${activeCount === 1 ? "" : "s"}`
                            : `Provisioning Run #${room.activeRunNumber}`}
                      </span>
                      {room.setup.gameLabel && (
                        <span className="text-slate-400">{room.setup.gameLabel}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => openRoom(room)}
                      className="rounded bg-indigo-600 px-3 py-1 text-xs font-medium text-white hover:bg-indigo-500"
                    >
                      Open Lobby
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <details className="mt-2.5 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
            <summary className="cursor-pointer text-xs font-semibold text-slate-200">
              New Solo Challenge
            </summary>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Select ROM from library"
                    value={selectedLibraryRomId}
                    onChange={(e) => handleSelectLibraryRom(e.target.value)}
                    className="min-w-52 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                  >
                    <option value="">
                      {availableLibraryRoms.length > 0
                        ? "Choose ROM from Library…"
                        : "No ROMs in Library yet"}
                    </option>
                    {availableLibraryRoms.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {formatGameDisplayName(entry.gameId, entry.language)} [{entry.gameCode}]
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={Boolean(busy)}
                    onClick={() => void handleAddAndSelectRomForChallenge()}
                    className="rounded-lg bg-sky-600 px-3 py-2 text-xs font-medium text-white hover:bg-sky-500 disabled:opacity-40"
                  >
                    + Add ROM
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handlePickPreset()}
                    className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                  >
                    Choose .rnqs Preset (Optional)
                  </button>
                  {newPresetPath && (
                    <p className="truncate font-mono text-xs text-slate-400">{newPresetPath}</p>
                  )}
                </div>
                {selectedLibraryRom && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/20 px-3 py-2 text-xs">
                    <div className="font-semibold text-emerald-300">
                      {formatGameDisplayName(
                        selectedLibraryRom.gameId,
                        selectedLibraryRom.language,
                      )}
                    </div>
                    <div className="mt-0.5 font-mono text-slate-400">
                      Code: {selectedLibraryRom.gameCode} • Rev {selectedLibraryRom.revision} •{" "}
                      {selectedLibraryRom.system.toUpperCase()} • SHA256{" "}
                      {selectedLibraryRom.sha256.slice(0, 12)}…
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-3">
                <input
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Solo challenge name (e.g. Platinum Hardcore)"
                  className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-500"
                />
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
                    disabled={!selectedLibraryRom || !newName.trim() || Boolean(busy)}
                    onClick={() => void handleCreateChallenge()}
                    className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                  >
                    Create Solo Challenge
                  </button>
                </div>
                <RulesSummaryBar
                  rules={newRules}
                  includeSoulLink={false}
                  disabled={Boolean(busy)}
                  onConfigure={() => setNewRulesModalOpen(true)}
                />
              </div>
            </div>
          </details>
          {challenges.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">
              No challenges yet. Create a Soul Link Lobby above or open New Solo Challenge.
            </p>
          ) : (
            <div className="mt-3 flex flex-col gap-4">
              {challenges.map((ch) => {
                const room = syncRoomByChallengeId.get(ch.id);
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
                        {ch.historyStats && (
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500">
                            <span>
                              {ch.historyStats.totalAttempts} attempt
                              {ch.historyStats.totalAttempts === 1 ? "" : "s"}
                            </span>
                            {ch.historyStats.bestBadgesReached !== null && (
                              <span>
                                · Best:{" "}
                                <span className="font-mono text-slate-400">
                                  {ch.historyStats.bestBadgesReached}/8
                                </span>{" "}
                                badges
                              </span>
                            )}
                            <span>
                              · Total killed:{" "}
                              <span className="font-mono text-slate-400">
                                {ch.historyStats.totalDirectDeaths +
                                  ch.historyStats.totalLinkedLosses}
                              </span>
                              {ch.historyStats.totalLinkedLosses > 0 && (
                                <>
                                  {" "}
                                  ({ch.historyStats.totalDirectDeaths} direct,{" "}
                                  {ch.historyStats.totalLinkedLosses} partner)
                                </>
                              )}
                            </span>
                            {ch.historyStats.totalWipes > 0 && (
                              <span>
                                · {ch.historyStats.totalWipes} wipe
                                {ch.historyStats.totalWipes === 1 ? "" : "s"}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {room && (
                          <button
                            type="button"
                            onClick={() => openRoom(room)}
                            className="rounded-lg border border-indigo-500/40 bg-indigo-950/40 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-900/50"
                          >
                            Soul Link: {room.roomCode} ({room.connectionState})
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
                        {!room && (
                          <button
                            type="button"
                            disabled={Boolean(busy)}
                            onClick={() => void handleCreateAttempt(ch.id, Boolean(ch.presetPath))}
                            className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-40"
                          >
                            + New Attempt {ch.presetPath ? "(Fresh Seed)" : ""}
                          </button>
                        )}
                        {confirmDeleteChallengeId === ch.id ? (
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={Boolean(busy)}
                              onClick={() => {
                                setConfirmDeleteChallengeId(null);
                                void handleDeleteChallenge(ch.id);
                              }}
                              className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-40"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteChallengeId(null)}
                              className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-300"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={
                              Boolean(busy) ||
                              Boolean(room) ||
                              (activeRunning && session?.challengeId === ch.id)
                            }
                            title={
                              room
                                ? `Leave Soul Link room ${room.roomCode} first to remove this challenge`
                                : activeRunning && session?.challengeId === ch.id
                                  ? "Close the running BizHawk session first"
                                  : "Delete this challenge and its local attempt files"
                            }
                            onClick={() => setConfirmDeleteChallengeId(ch.id)}
                            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-400 hover:text-rose-300 disabled:opacity-40"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 flex flex-col gap-2">
                      {ch.attempts.map((att) => {
                        const isThisRunning = session?.attemptId === att.id && activeRunning;
                        const backupsExpanded = expandedBackupsAttemptId === att.id;
                        return (
                          <div
                            key={att.id}
                            className="rounded-md border border-slate-800/80 bg-slate-900/70 px-3 py-2 text-xs"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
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
                                    void handleSetAttemptStatus(att.id, nextStatus);
                                  }}
                                  className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-200 disabled:opacity-40"
                                >
                                  <option value="active">active</option>
                                  <option value="completed">completed</option>
                                  <option value="failed">failed</option>
                                </select>
                                {att.summary &&
                                  (att.summary.badgesReached !== null ||
                                    att.summary.caughtCount > 0 ||
                                    att.summary.directDeaths > 0 ||
                                    att.summary.linkedLosses > 0 ||
                                    att.summary.wipeCount > 0) && (
                                    <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                                      {att.summary.badgesReached !== null && (
                                        <span className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-slate-200">
                                          {att.summary.badgesReached}/8 badges
                                        </span>
                                      )}
                                      {att.summary.caughtCount > 0 && (
                                        <span>{att.summary.caughtCount} caught</span>
                                      )}
                                      {att.summary.directDeaths + att.summary.linkedLosses > 0 ? (
                                        <span className="text-rose-300">
                                          {att.summary.directDeaths + att.summary.linkedLosses}{" "}
                                          killed
                                          {att.summary.linkedLosses > 0
                                            ? ` (${att.summary.directDeaths} direct, ${att.summary.linkedLosses} partner)`
                                            : ""}
                                        </span>
                                      ) : att.summary.caughtCount > 0 ? (
                                        <span className="text-emerald-300/80">0 killed</span>
                                      ) : null}
                                      {att.summary.wipeCount > 0 && (
                                        <span className="text-amber-300">
                                          {att.summary.wipeCount} wipe
                                          {att.summary.wipeCount === 1 ? "" : "s"}
                                        </span>
                                      )}
                                    </span>
                                  )}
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
                                {att.latestCheckpointPath && (
                                  <button
                                    type="button"
                                    aria-expanded={backupsExpanded}
                                    disabled={Boolean(busy)}
                                    onClick={() =>
                                      setExpandedBackupsAttemptId((prev) =>
                                        prev === att.id ? null : att.id,
                                      )
                                    }
                                    className={`rounded border px-2.5 py-1 text-xs font-medium disabled:opacity-40 ${
                                      backupsExpanded
                                        ? "border-cyan-500/50 bg-cyan-950/40 text-cyan-200"
                                        : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
                                    }`}
                                  >
                                    Backups
                                  </button>
                                )}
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
                                  disabled={
                                    Boolean(busy) || activeRunning || !toolStatus?.bizhawkOk
                                  }
                                  onClick={() => void handleLaunchAttempt(att.id)}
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
                            {backupsExpanded && (
                              <CheckpointBackupsPanel
                                attemptId={att.id}
                                isRunningAttempt={isThisRunning}
                                isConnected={isThisRunning && session.state === "connected"}
                                canLaunch={!activeRunning && Boolean(toolStatus?.bizhawkOk)}
                                busy={Boolean(busy)}
                                refreshKey={`${att.latestCheckpointPath ?? ""}:${att.latestCheckpointAtMs ?? ""}`}
                                settings={settings}
                                onList={handleListAttemptCheckpoints}
                                onRestore={handleRestoreAttemptCheckpoint}
                                onRestoreAndLaunch={
                                  isThisRunning ? undefined : handleRestoreAndLaunchCheckpoint
                                }
                                onDelete={handleDeleteAttemptCheckpoint}
                                onClose={() => setExpandedBackupsAttemptId(null)}
                              />
                            )}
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
              title={`Rules: ${ch.name}`}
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
  );
}
