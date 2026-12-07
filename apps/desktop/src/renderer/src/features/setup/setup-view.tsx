import {
  DEFAULT_SYNC_SERVER_URL,
  formatGameDisplayName,
  type RomLibraryEntry,
  type SpriteStyle,
  type ToolSettings,
  type ToolStatus,
} from "@lockin/domain";
import { AlertTriangle, Check, FolderSearch, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { GameCover } from "../../components/game-cover.tsx";
import { Button } from "../../components/ui/button.tsx";
import { Input, Select } from "../../components/ui/input.tsx";
import { Switch } from "../../components/ui/switch.tsx";

function SyncServerRow({
  initialUrl,
  disabled,
  saving,
  onSave,
}: {
  readonly initialUrl: string;
  readonly disabled: boolean;
  readonly saving: boolean;
  readonly onSave: (url: string) => void;
}) {
  const [draft, setDraft] = useState(initialUrl);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
      <label htmlFor="sync-server-url" className="font-medium text-fg">
        Soul Link Sync Server
      </label>
      <div className="flex min-w-64 flex-1 items-center gap-2 sm:max-w-md">
        <Input
          id="sync-server-url"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={DEFAULT_SYNC_SERVER_URL}
          className="font-mono text-[13px]"
        />
        <Button
          size="default"
          variant="secondary"
          disabled={disabled || saving}
          onClick={() => onSave(draft.trim() || DEFAULT_SYNC_SERVER_URL)}
        >
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );
}

export function SetupView({
  settings,
  toolStatus,
  romLibrary,
  busy,
  onPickTool,
  onSaveSettingsPatch,
  onAddRomToLibrary,
  onScanRomFolder,
  onRemoveRomFromLibrary,
}: {
  readonly settings: ToolSettings;
  readonly toolStatus: ToolStatus | null;
  readonly romLibrary: readonly RomLibraryEntry[];
  readonly busy: boolean;
  readonly onPickTool: (field: "bizhawkPath" | "randomizerJarPath") => Promise<void>;
  readonly onSaveSettingsPatch: (label: string, patch: Partial<ToolSettings>) => Promise<boolean>;
  readonly onAddRomToLibrary: () => Promise<RomLibraryEntry | null>;
  readonly onScanRomFolder: () => Promise<void>;
  readonly onRemoveRomFromLibrary: (id: string) => Promise<boolean>;
}) {
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const saveSetting = async (key: string, label: string, patch: Partial<ToolSettings>) => {
    setSavingKey(key);
    try {
      await onSaveSettingsPatch(label, patch);
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 text-[13px]">
      <section className="rounded-lg border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-fg-subtle">
              ROM Library
            </h2>
            <span className="font-mono text-xs text-fg-muted tabular-nums">
              {romLibrary.length}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="default"
              disabled={busy}
              onClick={() => void onAddRomToLibrary()}
            >
              <Plus className="h-3.5 w-3.5" />
              Add ROM
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => void onScanRomFolder()}
            >
              <FolderSearch className="h-3.5 w-3.5" />
              Scan Folder
            </Button>
          </div>
        </div>

        {romLibrary.length === 0 ? (
          <div className="mt-3 rounded-md border border-dashed border-border px-4 py-7 text-center text-[13px] text-fg-subtle">
            No ROMs added yet. Add a ROM or scan your ROM folder.
          </div>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {romLibrary.map((entry) => (
              <div
                key={entry.id}
                className="flex items-center justify-between gap-3 rounded-md border border-border bg-bg/70 px-3 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <GameCover gameId={entry.gameId} size="lg" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[14px] font-semibold text-fg">
                        {formatGameDisplayName(entry.gameId, entry.language)}
                      </span>
                      {!entry.available && (
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-danger" />
                      )}
                    </div>
                    <div className="mt-0.5 font-mono text-xs text-fg-muted">
                      {entry.gameCode} · Rev {entry.revision} · {entry.system.toUpperCase()}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-fg-subtle">
                      {entry.filePath}
                    </div>
                  </div>
                </div>
                <Button
                  size="icon"
                  variant="ghost"
                  disabled={busy}
                  title="Remove from library"
                  aria-label={`Remove ${entry.gameCode}`}
                  onClick={() => void onRemoveRomFromLibrary(entry.id)}
                >
                  <Trash2 className="h-4 w-4 text-fg-subtle hover:text-danger" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="mb-3.5 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
          Emulator &amp; Tools
        </h2>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 font-medium text-fg">
                <span>BizHawk (EmuHawk.exe)</span>
                {toolStatus?.bizhawkOk ? (
                  <Check className="h-3.5 w-3.5 text-ok" />
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-normal text-warn-fg">
                    <AlertTriangle className="h-3.5 w-3.5 text-warn" />
                    Required to play
                  </span>
                )}
              </div>
              <div className="mt-0.5 truncate font-mono text-xs text-fg-subtle">
                {settings.bizhawkPath ?? "Not configured"}
              </div>
            </div>
            <Button size="sm" variant="secondary" onClick={() => void onPickTool("bizhawkPath")}>
              Select EmuHawk.exe
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 font-medium text-fg">
                <span>PokeRandoZX.jar</span>
                {toolStatus?.randomizerOk ? (
                  <Check className="h-3.5 w-3.5 text-ok" />
                ) : (
                  <span className="text-xs font-normal text-fg-subtle">Optional</span>
                )}
              </div>
              <div className="mt-0.5 truncate font-mono text-xs text-fg-subtle">
                {settings.randomizerJarPath ?? "Not configured"}
              </div>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void onPickTool("randomizerJarPath")}
            >
              Select JAR
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 font-medium text-fg">
                <span>Java Runtime</span>
                {toolStatus?.javaOk ? (
                  <Check className="h-3.5 w-3.5 text-ok" />
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-normal text-warn-fg">
                    <AlertTriangle className="h-3.5 w-3.5 text-warn" />
                    Required for randomizer
                  </span>
                )}
              </div>
              <div className="mt-0.5 truncate font-mono text-xs text-fg-subtle">
                {toolStatus?.javaVersion ?? settings.javaPath}
              </div>
            </div>
          </div>

          <SyncServerRow
            key={settings.syncServerUrl}
            initialUrl={settings.syncServerUrl}
            disabled={busy}
            saving={savingKey === "syncServerUrl"}
            onSave={(syncServerUrl) =>
              void saveSetting("syncServerUrl", "Saving sync server URL...", { syncServerUrl })
            }
          />
        </div>
      </section>

      <section className="rounded-lg border border-border bg-surface p-4">
        <h2 className="mb-3.5 text-xs font-semibold uppercase tracking-wider text-fg-subtle">
          Display &amp; Backups
        </h2>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label htmlFor="sprite-style-select" className="font-medium text-fg">
              Sprite Style
            </label>
            <Select
              id="sprite-style-select"
              disabled={busy || savingKey === "spriteStyle"}
              value={settings.spriteStyle}
              className="text-[13px]"
              onChange={(e) => {
                const value = e.target.value;
                const nextStyle: SpriteStyle =
                  value === "gen5-static" || value === "game-native" ? value : "gen5-animated";
                void saveSetting("spriteStyle", "Saving sprite style...", {
                  spriteStyle: nextStyle,
                });
              }}
            >
              <option value="gen5-animated">Gen 5 Animated</option>
              <option value="gen5-static">Gen 5 Static</option>
              <option value="game-native">Game-Native Static</option>
            </Select>
          </div>

          <div className="flex items-center justify-between gap-3">
            <label htmlFor="setting-hide-unseen" className="cursor-pointer font-medium text-fg">
              Hide unseen trainer Pokémon in battle until sent out
            </label>
            <Switch
              id="setting-hide-unseen"
              disabled={busy || savingKey === "hideUnseenTrainerPokemon"}
              checked={settings.hideUnseenTrainerPokemon}
              onCheckedChange={(checked) =>
                void saveSetting(
                  "hideUnseenTrainerPokemon",
                  "Saving battle overlay preference...",
                  {
                    hideUnseenTrainerPokemon: checked,
                  },
                )
              }
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <label htmlFor="setting-auto-cp" className="cursor-pointer font-medium text-fg">
                  Auto-Checkpoints &amp; Rolling Backups
                </label>
                <div className="mt-0.5 text-xs text-fg-subtle">
                  Manual checkpoints are kept separate and never auto-deleted.
                </div>
              </div>
              <Switch
                id="setting-auto-cp"
                disabled={busy || savingKey === "autoCheckpointEnabled"}
                checked={settings.autoCheckpointEnabled}
                onCheckedChange={(checked) =>
                  void saveSetting(
                    "autoCheckpointEnabled",
                    "Saving auto-checkpoint preference...",
                    {
                      autoCheckpointEnabled: checked,
                    },
                  )
                }
              />
            </div>

            {settings.autoCheckpointEnabled && (
              <div className="flex flex-wrap items-center gap-4 rounded-md bg-bg/70 px-3 py-2.5 text-xs text-fg-muted">
                <div className="flex items-center gap-2">
                  <span>Interval</span>
                  <Select
                    aria-label="Auto-checkpoint interval"
                    disabled={busy}
                    value={settings.autoCheckpointIntervalMinutes}
                    onChange={(e) => {
                      const minutes = Number.parseInt(e.target.value, 10);
                      void saveSetting("interval", "Saving auto-checkpoint interval...", {
                        autoCheckpointIntervalMinutes: Number.isInteger(minutes) ? minutes : 5,
                      });
                    }}
                  >
                    <option value={0}>Milestones only</option>
                    <option value={3}>Every 3m</option>
                    <option value={5}>Every 5m</option>
                    <option value={10}>Every 10m</option>
                    <option value={15}>Every 15m</option>
                  </Select>
                </div>

                <div className="flex items-center gap-2">
                  <span>Retention</span>
                  <Select
                    aria-label="Backup retention"
                    disabled={busy}
                    value={settings.autoCheckpointMaxCount}
                    onChange={(e) => {
                      const count = Number.parseInt(e.target.value, 10);
                      void saveSetting("retention", "Saving backup retention limit...", {
                        autoCheckpointMaxCount: Number.isInteger(count) ? count : 5,
                      });
                    }}
                  >
                    <option value={3}>Keep 3</option>
                    <option value={5}>Keep 5</option>
                    <option value={8}>Keep 8</option>
                    <option value={10}>Keep 10</option>
                  </Select>
                </div>

                <div className="flex items-center gap-2 sm:ml-auto">
                  <label htmlFor="setting-cp-milestones" className="cursor-pointer text-fg">
                    Save on badges &amp; catches
                  </label>
                  <Switch
                    id="setting-cp-milestones"
                    disabled={busy}
                    checked={settings.autoCheckpointOnMilestones}
                    onCheckedChange={(checked) =>
                      void saveSetting(
                        "milestones",
                        "Saving milestone auto-checkpoint setting...",
                        {
                          autoCheckpointOnMilestones: checked,
                        },
                      )
                    }
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
