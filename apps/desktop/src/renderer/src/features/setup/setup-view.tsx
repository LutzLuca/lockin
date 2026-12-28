import { setLightTheme } from "../../lib/theme.ts";
import {
  DEFAULT_SYNC_SERVER_URL,
  type AppInfo,
  type ToolSettings,
  type ToolStatus,
  type UpdateCheckResult,
} from "@lockin/domain";
import { Check, Download, ExternalLink, RefreshCw } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Input, Select } from "../../components/ui/input.tsx";
import { Switch } from "../../components/ui/switch.tsx";
import {
  OVERLAY_MODE_OPTIONS,
  SPRITE_STYLE_OPTIONS,
  buildIntervalOptions,
  buildRetentionOptions,
  buildToolsView,
  parseOverlayMode,
  parseSpriteStyle,
  resolveSyncServerDraft,
  type ToolStatusItemView,
} from "./setup-view-model.ts";

function PreferenceGroup({
  id,
  title,
  description,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="grid grid-cols-1 gap-y-4 sm:grid-cols-[minmax(152px,23%)_minmax(0,1fr)] sm:gap-x-10"
    >
      <div className="pt-0.5">
        <h2 id={id} className="text-lg font-semibold tracking-tight text-fg">
          {title}
        </h2>
        <p className="mt-1 text-[13px] leading-relaxed text-fg-subtle">{description}</p>
      </div>
      <div className="min-w-0 space-y-6">{children}</div>
    </section>
  );
}

function isLoopbackUrl(raw: string): boolean {
  try {
    const { hostname } = new URL(raw);
    return hostname === "127.0.0.1" || hostname === "localhost" || hostname === "::1";
  } catch {
    return false;
  }
}

function ToolRow({
  item,
  busy,
  onPickTool,
  onResetJavaPath,
}: {
  readonly item: ToolStatusItemView;
  readonly busy: boolean;
  readonly onPickTool: (field: "bizhawkPath" | "randomizerJarPath" | "javaPath") => void;
  readonly onResetJavaPath: () => void;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5">
          <span className="font-medium text-fg">{item.name}</span>
          <span
            className={cn(
              "inline-flex items-center gap-1 text-xs",
              item.statusTone === "ok"
                ? "text-ok-fg"
                : item.statusTone === "warn"
                  ? "text-warn-fg"
                  : "text-fg-subtle",
            )}
          >
            {item.statusTone === "ok" && <Check className="h-3.5 w-3.5 text-ok" />}
            {item.statusLabel}
          </span>
        </div>

        <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">{item.description}</p>

        {item.locationLabel && (
          <div
            className="mt-1 truncate font-mono text-[11px] text-fg-subtle"
            title={item.locationTitle ?? item.locationLabel}
          >
            {item.locationLabel}
          </div>
        )}
      </div>

      {item.pickerField && item.actionLabel && (
        <div className="flex items-center gap-1.5">
          {item.resetActionLabel && item.pickerField === "javaPath" && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={onResetJavaPath}>
              {item.resetActionLabel}
            </Button>
          )}
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() => {
              if (item.pickerField) onPickTool(item.pickerField);
            }}
          >
            {item.actionLabel}
          </Button>
        </div>
      )}
    </div>
  );
}

function SyncServerRow({
  initialUrl,
  isPackaged,
  disabled,
  saving,
  onSave,
}: {
  readonly initialUrl: string;
  readonly isPackaged: boolean;
  readonly disabled: boolean;
  readonly saving: boolean;
  readonly onSave: (url: string) => void;
}) {
  const [draft, setDraft] = useState(initialUrl);
  const resolved = resolveSyncServerDraft(draft);
  const isDirty = resolved !== initialUrl;
  const isCustom = initialUrl !== DEFAULT_SYNC_SERVER_URL;
  const showLocalhostHint = isPackaged && isLoopbackUrl(initialUrl);

  return (
    <form
      className="space-y-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || saving || !isDirty) return;
        onSave(resolved);
      }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <div>
          <label htmlFor="sync-server-url" className="font-medium text-fg">
            Sync server
          </label>
          <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">
            Paste your group&apos;s Cloudflare Worker URL for online Soul Link play. Existing rooms
            keep their own server URL, and you can also override it per lobby.
          </p>
        </div>
        {isCustom && (
          <Button
            size="xs"
            variant="ghost"
            disabled={disabled || saving}
            onClick={() => onSave(DEFAULT_SYNC_SERVER_URL)}
          >
            Reset default
          </Button>
        )}
      </div>

      <div className="flex items-center gap-2">
        <Input
          id="sync-server-url"
          value={draft}
          disabled={disabled || saving}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="https://lockin-sync.<account>.workers.dev"
          className="font-mono text-xs"
        />
        <Button
          type="submit"
          size="default"
          variant="secondary"
          disabled={disabled || saving || !isDirty}
        >
          {saving ? "Saving..." : "Save"}
        </Button>
      </div>
      {showLocalhostHint && (
        <p className="text-xs text-warn-fg">
          Currently set to localhost. Paste your group&apos;s deployed Cloudflare Worker URL to play
          online with friends.
        </p>
      )}
    </form>
  );
}

function ThemePreference() {
  const [light, setLight] = useState(
    () => typeof document !== "undefined" && document.documentElement.classList.contains("light"),
  );
  return (
    <div className="flex items-center justify-between gap-4">
      <label htmlFor="light-theme" className="cursor-pointer font-medium">
        Light theme
      </label>
      <Switch
        id="light-theme"
        checked={light}
        onCheckedChange={(enabled) => {
          setLightTheme(enabled);
          setLight(enabled);
        }}
      />
    </div>
  );
}

export function SetupView({
  appInfo = null,
  updateInfo = null,
  checkingUpdates = false,
  settings,
  toolStatus,
  hasTrace = false,
  busy,
  onPickTool,
  onSaveSettingsPatch,
  onCheckForUpdates,
  onOpenReleaseUrl,
  onExportTrace,
}: {
  readonly appInfo?: AppInfo | null;
  readonly updateInfo?: UpdateCheckResult | null;
  readonly checkingUpdates?: boolean;
  readonly settings: ToolSettings;
  readonly toolStatus: ToolStatus | null;
  readonly hasTrace?: boolean;
  readonly busy: boolean;
  readonly onPickTool: (field: "bizhawkPath" | "randomizerJarPath" | "javaPath") => Promise<void>;
  readonly onSaveSettingsPatch: (label: string, patch: Partial<ToolSettings>) => Promise<boolean>;
  readonly onCheckForUpdates?: () => Promise<void>;
  readonly onOpenReleaseUrl?: (url: string) => Promise<void>;
  readonly onExportTrace?: () => Promise<void>;
}) {
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const tools = useMemo(() => buildToolsView(settings, toolStatus), [settings, toolStatus]);
  const intervalOptions = useMemo(
    () => buildIntervalOptions(settings.autoCheckpointIntervalMinutes),
    [settings.autoCheckpointIntervalMinutes],
  );
  const retentionOptions = useMemo(
    () => buildRetentionOptions(settings.autoCheckpointMaxCount),
    [settings.autoCheckpointMaxCount],
  );

  const saveSetting = async (key: string, label: string, patch: Partial<ToolSettings>) => {
    setSavingKey(key);
    try {
      await onSaveSettingsPatch(label, patch);
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="workspace-page flex flex-col gap-9">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>

      <div className="space-y-10">
        <PreferenceGroup
          id="setup-tools-heading"
          title="Tools"
          description="Emulator and optional randomizer."
        >
          {tools.map((item) => (
            <ToolRow
              key={item.id}
              item={item}
              busy={busy}
              onPickTool={(field) => void onPickTool(field)}
              onResetJavaPath={() =>
                void saveSetting("javaPath", "Resetting Java path to PATH...", {
                  javaPath: "java",
                })
              }
            />
          ))}
        </PreferenceGroup>

        <PreferenceGroup
          id="setup-display-heading"
          title="Display"
          description="Theme, sprites and battle overlay."
        >
          <ThemePreference />
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <label htmlFor="sprite-style-select" className="font-medium text-fg">
                Sprite style
              </label>
              <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">
                Artwork used across party, tracker, and battle views.
              </p>
            </div>
            <Select
              id="sprite-style-select"
              disabled={busy || savingKey === "spriteStyle"}
              value={settings.spriteStyle}
              className="w-44 text-[13px]"
              onChange={(event) => {
                const nextStyle = parseSpriteStyle(event.target.value);
                void saveSetting("spriteStyle", "Saving sprite style...", {
                  spriteStyle: nextStyle,
                });
              }}
            >
              {SPRITE_STYLE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <label htmlFor="overlay-mode-select" className="font-medium text-fg">
                In-game overlay
              </label>
              <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">
                Shows route status, level cap, battle verdict, alerts, and sprites inside BizHawk
                (visible in Discord screen-share). Auto fills the Hybrid duplicate screen or black
                bars when available, falling back to a compact top HUD over snug windows.
              </p>
            </div>
            <Select
              id="overlay-mode-select"
              disabled={busy || savingKey === "overlayMode"}
              value={settings.overlayMode}
              className="w-44 text-[13px]"
              onChange={(event) => {
                const nextMode = parseOverlayMode(event.target.value);
                void saveSetting("overlayMode", "Saving in-game overlay mode...", {
                  overlayMode: nextMode,
                });
              }}
            >
              {OVERLAY_MODE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </div>

          <div className="flex items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <label htmlFor="setting-hide-unseen" className="cursor-pointer font-medium text-fg">
                Hide unseen trainer Pokémon
              </label>
              <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">
                Keep opponent slots hidden in battle until sent out.
              </p>
            </div>
            <Switch
              id="setting-hide-unseen"
              disabled={busy || savingKey === "hideUnseenTrainerPokemon"}
              checked={settings.hideUnseenTrainerPokemon}
              onCheckedChange={(checked) =>
                void saveSetting(
                  "hideUnseenTrainerPokemon",
                  "Saving battle overlay preference...",
                  { hideUnseenTrainerPokemon: checked },
                )
              }
            />
          </div>
        </PreferenceGroup>

        <PreferenceGroup
          id="setup-backups-heading"
          title="Backups"
          description="Automatic saves while playing."
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0 flex-1">
                <label htmlFor="setting-auto-cp" className="cursor-pointer font-medium text-fg">
                  Auto-checkpoints
                </label>
                <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">
                  Rolling backups. Manual checkpoints stay separate and are never auto-deleted.
                </p>
              </div>
              <Switch
                id="setting-auto-cp"
                disabled={busy || savingKey === "autoCheckpointEnabled"}
                checked={settings.autoCheckpointEnabled}
                onCheckedChange={(checked) =>
                  void saveSetting(
                    "autoCheckpointEnabled",
                    "Saving auto-checkpoint preference...",
                    { autoCheckpointEnabled: checked },
                  )
                }
              />
            </div>

            {settings.autoCheckpointEnabled && (
              <div className="space-y-3.5 rounded-lg bg-surface/65 px-4 py-3.5 text-xs">
                <div className="flex items-center justify-between gap-4">
                  <label htmlFor="setting-cp-interval" className="text-fg-muted">
                    Interval
                  </label>
                  <Select
                    id="setting-cp-interval"
                    aria-label="Auto-checkpoint interval"
                    disabled={busy || savingKey === "interval"}
                    value={settings.autoCheckpointIntervalMinutes}
                    className="w-36"
                    onChange={(event) => {
                      const minutes = Number.parseInt(event.target.value, 10);
                      void saveSetting("interval", "Saving auto-checkpoint interval...", {
                        autoCheckpointIntervalMinutes: Number.isInteger(minutes) ? minutes : 5,
                      });
                    }}
                  >
                    {intervalOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <label htmlFor="setting-cp-retention" className="text-fg-muted">
                    Retention
                  </label>
                  <Select
                    id="setting-cp-retention"
                    aria-label="Backup retention"
                    disabled={busy || savingKey === "retention"}
                    value={settings.autoCheckpointMaxCount}
                    className="w-36"
                    onChange={(event) => {
                      const count = Number.parseInt(event.target.value, 10);
                      void saveSetting("retention", "Saving backup retention limit...", {
                        autoCheckpointMaxCount: Number.isInteger(count) ? count : 5,
                      });
                    }}
                  >
                    {retentionOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="flex items-center justify-between gap-4">
                  <label htmlFor="setting-cp-milestones" className="cursor-pointer text-fg">
                    Save on badges and catches
                  </label>
                  <Switch
                    id="setting-cp-milestones"
                    disabled={busy || savingKey === "milestones"}
                    checked={settings.autoCheckpointOnMilestones}
                    onCheckedChange={(checked) =>
                      void saveSetting(
                        "milestones",
                        "Saving milestone auto-checkpoint setting...",
                        { autoCheckpointOnMilestones: checked },
                      )
                    }
                  />
                </div>
              </div>
            )}
          </div>
        </PreferenceGroup>

        <PreferenceGroup
          id="setup-sync-heading"
          title="Soul Link"
          description="Multiplayer room sync."
        >
          <SyncServerRow
            key={settings.syncServerUrl}
            initialUrl={settings.syncServerUrl}
            isPackaged={appInfo?.isPackaged ?? false}
            disabled={busy}
            saving={savingKey === "syncServerUrl"}
            onSave={(syncServerUrl) =>
              void saveSetting("syncServerUrl", "Saving sync server URL...", { syncServerUrl })
            }
          />
        </PreferenceGroup>

        <PreferenceGroup
          id="setup-about-heading"
          title="About"
          description="Version, updates, and diagnostics."
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-fg">
                  Lockin {appInfo ? `v${appInfo.version}` : ""}
                </span>
                {updateInfo?.status === "update_available" && updateInfo.latestVersion && (
                  <span className="text-xs font-medium text-primary">
                    v{updateInfo.latestVersion} available
                  </span>
                )}
                {updateInfo?.status === "up_to_date" && (
                  <span className="inline-flex items-center gap-1 text-xs text-ok-fg">
                    <Check className="h-3.5 w-3.5 text-ok" />
                    Up to date
                  </span>
                )}
              </div>
              <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">
                {updateInfo?.status === "unavailable" && updateInfo.errorMessage
                  ? updateInfo.errorMessage
                  : "Local-first Nuzlocke and Soul Link companion for Windows."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {updateInfo?.status === "update_available" &&
                updateInfo.releaseUrl &&
                onOpenReleaseUrl && (
                  <Button
                    size="sm"
                    variant="default"
                    disabled={busy}
                    onClick={() => {
                      if (updateInfo.releaseUrl) void onOpenReleaseUrl(updateInfo.releaseUrl);
                    }}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Download v{updateInfo.latestVersion}
                  </Button>
                )}
              {onCheckForUpdates && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={busy || checkingUpdates}
                  onClick={() => void onCheckForUpdates()}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {checkingUpdates ? "Checking..." : "Check for updates"}
                </Button>
              )}
            </div>
          </div>

          {onExportTrace && (
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-fg">Session diagnostics</div>
                <p className="mt-1 text-[13px] leading-relaxed text-fg-muted">
                  Export recent emulator state snapshots for bug reports. Includes your in-game
                  trainer name and trainer ID.
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy || !hasTrace}
                onClick={() => void onExportTrace()}
              >
                <Download className="h-3.5 w-3.5" />
                Export Trace
              </Button>
            </div>
          )}
        </PreferenceGroup>
      </div>
    </div>
  );
}
