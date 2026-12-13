import { setLightTheme } from "../../lib/theme.ts";
import { DEFAULT_SYNC_SERVER_URL, type ToolSettings, type ToolStatus } from "@lockin/domain";
import { Check } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button.tsx";
import { cn } from "../../components/ui/cn.ts";
import { Input, Select } from "../../components/ui/input.tsx";
import { Switch } from "../../components/ui/switch.tsx";
import {
  SPRITE_STYLE_OPTIONS,
  buildIntervalOptions,
  buildRetentionOptions,
  buildToolsView,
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

function ToolRow({
  item,
  busy,
  onPickTool,
}: {
  readonly item: ToolStatusItemView;
  readonly busy: boolean;
  readonly onPickTool: (field: "bizhawkPath" | "randomizerJarPath") => void;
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
      )}
    </div>
  );
}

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
  const resolved = resolveSyncServerDraft(draft);
  const isDirty = resolved !== initialUrl;
  const isCustom = initialUrl !== DEFAULT_SYNC_SERVER_URL;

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
            Default hosted server works out of the box. Change only if self-hosting.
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
          placeholder={DEFAULT_SYNC_SERVER_URL}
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
  settings,
  toolStatus,
  busy,
  onPickTool,
  onSaveSettingsPatch,
}: {
  readonly settings: ToolSettings;
  readonly toolStatus: ToolStatus | null;
  readonly busy: boolean;
  readonly onPickTool: (field: "bizhawkPath" | "randomizerJarPath") => Promise<void>;
  readonly onSaveSettingsPatch: (label: string, patch: Partial<ToolSettings>) => Promise<boolean>;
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
            disabled={busy}
            saving={savingKey === "syncServerUrl"}
            onSave={(syncServerUrl) =>
              void saveSetting("syncServerUrl", "Saving sync server URL...", { syncServerUrl })
            }
          />
        </PreferenceGroup>
      </div>
    </div>
  );
}
