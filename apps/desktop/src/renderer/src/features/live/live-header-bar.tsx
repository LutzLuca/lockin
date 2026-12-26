import type { GameId, LiveSessionStatus, OverlayMode } from "@lockin/domain";
import {
  Archive,
  Backpack,
  BookOpen,
  Check,
  Layers,
  Wrench,
  X,
  Hourglass,
  History,
  Library,
  Download,
  Power,
  Save,
  ScrollText,
  Settings,
  Shield,
  Sparkles,
  Users,
} from "lucide-react";
import { GameCover } from "../../components/game-cover.tsx";
import { useState } from "react";
import { Button } from "../../components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx";

import type { LiveSubTab, Workspace, PendingAction } from "../../hooks/use-lockin-app.ts";
import { resolveLiveGameId, selectSessionUtilityMenu } from "../../lib/live-state-view.ts";

const compactIcons = {
  room: Users,
  inspection: History,
  library: Library,
  live: null,
  challenges: null,
  setup: null,
};

export function LiveHeaderBar({
  workspaces,
  currentWorkspace,
  onSelectWorkspace,
  activeRunning,
  session,
  gameId,
  challengeName,
  attemptNumber,
  hasRoom,
  manualRepelActive,
  overlayMode,
  overlayModeBusy,
  hasTrace,
  steadyRepelBusy,
  canSaveCheckpoint,
  pending,
  liveTab,
  onSelectLiveTab,
  hasActiveTracker,
  unresolvedCount,
  onOpenRules,
  onSelectOverlayMode,
  onToggleSteadyRepel,
  onOpenBag,
  onOpenSpawner,
  onSaveCheckpoint,
  onOpenBackups,
  onExportTrace,
  onCloseSession,
}: {
  readonly workspaces: readonly {
    readonly id: Workspace;
    readonly label: string;
    readonly available: boolean;
  }[];
  readonly currentWorkspace: Workspace;
  readonly onSelectWorkspace: (ws: Workspace) => void;
  readonly activeRunning: boolean;
  readonly session: LiveSessionStatus | null;
  readonly attemptNumber: number | null;
  readonly gameId: GameId | null;
  readonly challengeName: string | undefined;
  readonly hasRoom: boolean;
  readonly manualRepelActive: boolean;
  readonly overlayMode?: OverlayMode | undefined;
  readonly overlayModeBusy?: boolean | undefined;
  readonly hasTrace: boolean;
  readonly steadyRepelBusy: boolean;
  readonly canSaveCheckpoint: boolean;
  readonly pending: PendingAction | null;
  readonly liveTab: LiveSubTab;
  readonly onSelectLiveTab: (tab: LiveSubTab) => void;
  readonly hasActiveTracker: boolean;
  readonly unresolvedCount: number;
  readonly onOpenRules: (() => void) | null;
  readonly onSelectOverlayMode?: ((mode: OverlayMode) => void) | undefined;
  readonly onToggleSteadyRepel: () => void;
  readonly onOpenBag: () => void;
  readonly onOpenSpawner: () => void;
  readonly onSaveCheckpoint: () => void;
  readonly onOpenBackups: () => void;
  readonly onExportTrace: () => void;
  readonly onCloseSession: (saveBeforeClose: boolean) => void;
}) {
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const resolvedGameId = resolveLiveGameId(gameId, session?.memoryProfile);
  const busy = pending !== null;
  const savingClose = pending?.kind === "save-close";
  const savingCheckpoint = pending?.kind === "checkpoint";
  const repel = session?.steadyRepel;
  const utilityMenu = selectSessionUtilityMenu(session?.capabilities);
  const live = activeRunning && currentWorkspace === "live";
  const journalOpen = liveTab !== "live" && liveTab !== "links";
  function openRun(tab: LiveSubTab) {
    onSelectLiveTab(tab);
    onSelectWorkspace("live");
  }
  return (
    <>
      <header className="sticky top-0 z-30 border-b border-border bg-bg">
        <div className="shell app-bar flex h-14 items-center gap-3 text-[15px] min-[900px]:gap-5">
          <button
            className="cursor-pointer text-[21px] font-bold tracking-tight text-primary"
            title="Challenges"
            onClick={() => onSelectWorkspace("challenges")}
          >
            Lockin
          </button>
          {activeRunning && session && (
            <div className="flex min-w-24 items-center gap-2">
              {resolvedGameId && <GameCover gameId={resolvedGameId} size="sm" />}
              <div className="min-w-0 text-sm leading-tight">
                {challengeName && (
                  <div title={challengeName} className="truncate font-medium">
                    {challengeName}
                  </div>
                )}
                {attemptNumber !== null && (
                  <div className="whitespace-nowrap text-xs text-fg-muted">Run {attemptNumber}</div>
                )}
              </div>
            </div>
          )}
          <nav
            aria-label="Navigation"
            className="ml-auto flex shrink-0 items-center gap-2.5 text-sm min-[900px]:gap-4"
          >
            {pending && (
              <span
                role="status"
                className={
                  pending.kind !== "other"
                    ? "sr-only"
                    : "pointer-events-none fixed bottom-5 left-1/2 -translate-x-1/2 rounded-lg bg-surface-3 px-4 py-2 text-sm text-fg shadow-lg"
                }
              >
                {pending.label}
              </span>
            )}
            {activeRunning && (!live || liveTab !== "live") && (
              <button
                className="cursor-pointer font-semibold text-primary hover:underline"
                onClick={() => openRun("live")}
              >
                Live run
              </button>
            )}
            {live ? (
              <>
                {hasActiveTracker && (
                  <button
                    className="run-link"
                    title="Journal"
                    aria-pressed={journalOpen}
                    onClick={() => openRun(journalOpen ? "live" : "areas")}
                  >
                    <BookOpen />
                    <span className="max-[900px]:sr-only">Journal</span>
                    {unresolvedCount > 0 && (
                      <span className="text-warn-fg" title="Unclassified Pokémon">
                        {unresolvedCount}
                      </span>
                    )}
                  </button>
                )}
                {hasRoom && (
                  <button
                    className="run-link"
                    title="Room"
                    aria-pressed={liveTab === "links"}
                    onClick={() => openRun(liveTab === "links" ? "live" : "links")}
                  >
                    <Users />
                    <span className="max-[900px]:sr-only">Room</span>
                  </button>
                )}
              </>
            ) : (
              workspaces
                .filter((w) => w.available && w.id !== "live" && w.id !== "setup")
                .map((w) => {
                  const Icon = activeRunning ? compactIcons[w.id] : null;
                  return (
                    <button
                      key={w.id}
                      title={w.label}
                      className="run-link"
                      aria-pressed={currentWorkspace === w.id}
                      onClick={() => onSelectWorkspace(w.id)}
                    >
                      {Icon && <Icon className="min-[900px]:hidden" />}
                      <span className={Icon ? "max-[900px]:sr-only" : undefined}>{w.label}</span>
                    </button>
                  );
                })
            )}
            {live && onOpenRules && (
              <button
                className="run-link"
                onClick={onOpenRules}
                title={hasRoom ? "Room rules" : "Run rules"}
              >
                <ScrollText />
                Rules
              </button>
            )}
            {activeRunning && session && (
              <>
                <div role="group" aria-label="Session controls" className="flex items-center gap-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="aria-busy:opacity-100"
                    aria-busy={savingCheckpoint}
                    aria-label="Save checkpoint"
                    title="Save checkpoint"
                    disabled={!canSaveCheckpoint}
                    onClick={onSaveCheckpoint}
                  >
                    {savingCheckpoint ? <Hourglass size={16} /> : <Save size={16} />}
                  </Button>
                  <Button
                    size="sm"
                    className="w-[108px] whitespace-nowrap bg-ok/15 text-ok-fg hover:bg-ok/25 hover:text-ok-fg aria-busy:opacity-100"
                    variant="ghost"
                    aria-busy={savingClose}
                    disabled={!canSaveCheckpoint}
                    onClick={() => onCloseSession(true)}
                  >
                    {savingClose ? "Saving…" : "Save & close"}
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="text-danger-fg hover:bg-danger/15 hover:text-danger-fg"
                    aria-label="Close without saving"
                    title="Close without saving"
                    disabled={busy}
                    onClick={() => setConfirmDiscardOpen(true)}
                  >
                    <X size={18} />
                  </Button>
                </div>
                {(utilityMenu.showUtilitiesSection ||
                  onSelectOverlayMode ||
                  session.attemptId ||
                  hasTrace) && (
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      className="run-link p-1"
                      title="Run tools"
                      aria-label="Run tools"
                    >
                      <Wrench />
                      <span className="max-[1000px]:sr-only">Tools</span>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="max-h-[80vh] w-60 overflow-y-auto">
                      {(utilityMenu.showUtilitiesSection || onSelectOverlayMode) && (
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>Utilities</DropdownMenuLabel>
                          {onSelectOverlayMode && overlayMode && (
                            <DropdownMenuSub>
                              <DropdownMenuSubTrigger
                                disabled={session.state !== "connected" || Boolean(overlayModeBusy)}
                              >
                                <Layers className="h-3.5 w-3.5 text-fg-muted" />
                                <span className="flex-1">
                                  In-game overlay:{" "}
                                  {overlayMode === "auto"
                                    ? "Auto"
                                    : overlayMode === "sidebar"
                                      ? "Sidebar"
                                      : "Off"}
                                </span>
                              </DropdownMenuSubTrigger>
                              <DropdownMenuSubContent>
                                <DropdownMenuRadioGroup
                                  value={overlayMode}
                                  onValueChange={(value) => {
                                    if (
                                      value === "auto" ||
                                      value === "sidebar" ||
                                      value === "off"
                                    ) {
                                      if (value !== overlayMode) {
                                        onSelectOverlayMode(value);
                                      }
                                    }
                                  }}
                                >
                                  <DropdownMenuRadioItem
                                    value="auto"
                                    disabled={Boolean(overlayModeBusy)}
                                  >
                                    Auto (fit margins)
                                  </DropdownMenuRadioItem>
                                  <DropdownMenuRadioItem
                                    value="sidebar"
                                    disabled={Boolean(overlayModeBusy)}
                                  >
                                    Sidebar (docked)
                                  </DropdownMenuRadioItem>
                                  <DropdownMenuRadioItem
                                    value="off"
                                    disabled={Boolean(overlayModeBusy)}
                                  >
                                    Off
                                  </DropdownMenuRadioItem>
                                </DropdownMenuRadioGroup>
                              </DropdownMenuSubContent>
                            </DropdownMenuSub>
                          )}
                          {utilityMenu.showSteadyRepel && (
                            <DropdownMenuItem
                              disabled={session.state !== "connected" || steadyRepelBusy}
                              onSelect={() => onToggleSteadyRepel()}
                            >
                              <Shield className="h-3.5 w-3.5 text-fg-muted" />
                              <span className="flex-1">
                                Steady Repel
                                {repel?.pending
                                  ? " (pending)"
                                  : manualRepelActive
                                    ? " (in-game)"
                                    : ""}
                              </span>
                              {repel?.enabled && <Check className="h-3.5 w-3.5 text-ok" />}
                            </DropdownMenuItem>
                          )}
                          {utilityMenu.showBagEditor && (
                            <DropdownMenuItem
                              disabled={session.state !== "connected"}
                              onSelect={() => onOpenBag()}
                            >
                              <Backpack className="h-3.5 w-3.5 text-fg-muted" />
                              <span>Bag &amp; Items</span>
                            </DropdownMenuItem>
                          )}
                          {utilityMenu.showPokemonEditor && (
                            <DropdownMenuItem
                              disabled={session.state !== "connected"}
                              onSelect={() => onOpenSpawner()}
                            >
                              <Sparkles className="h-3.5 w-3.5 text-fg-muted" />
                              <span>Pokémon Spawner</span>
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuGroup>
                      )}
                      {(session.attemptId || hasTrace) && (
                        <DropdownMenuGroup>
                          <DropdownMenuLabel>Session</DropdownMenuLabel>

                          {session.attemptId && (
                            <DropdownMenuItem
                              disabled={session.state !== "connected"}
                              onSelect={() => onOpenBackups()}
                            >
                              <Archive className="h-3.5 w-3.5 text-fg-muted" />
                              <span>Checkpoint Backups</span>
                            </DropdownMenuItem>
                          )}
                          {hasTrace && (
                            <DropdownMenuItem onSelect={() => onExportTrace()}>
                              <Download className="h-3.5 w-3.5 text-fg-muted" />
                              <span>Export Debug Trace</span>
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuGroup>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                )}
              </>
            )}
            <button
              title="Settings"
              aria-label="Settings"
              aria-pressed={currentWorkspace === "setup"}
              className="cursor-pointer p-1 text-fg-muted hover:text-fg aria-pressed:text-primary"
              onClick={() => onSelectWorkspace("setup")}
            >
              <Settings size={19} />
            </button>
          </nav>
        </div>
      </header>
      <Dialog open={confirmDiscardOpen} onOpenChange={setConfirmDiscardOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-[15px]">
              <Power className="h-4 w-4 text-danger" />
              Close BizHawk Without Saving?
            </DialogTitle>
            <DialogDescription className="text-[13px]">
              Any unsaved gameplay and tracker events since your last checkpoint will be discarded.
              Use Save &amp; Close to keep your current state.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-end gap-2 p-4">
            <Button variant="ghost" onClick={() => setConfirmDiscardOpen(false)}>
              Cancel
            </Button>
            {canSaveCheckpoint && (
              <Button
                variant="ok"
                onClick={() => {
                  setConfirmDiscardOpen(false);
                  onCloseSession(true);
                }}
              >
                Save &amp; close
              </Button>
            )}
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                setConfirmDiscardOpen(false);
                onCloseSession(false);
              }}
            >
              Discard &amp; close
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
