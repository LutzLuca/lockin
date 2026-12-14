import {
  DEFAULT_RANDOMIZER_SETTINGS,
  activeRandomizerCategories,
  randomizerSettingsEqual,
  validateRandomizerSettings,
  type ImportedRnqsPreset,
  type RandomizerPresetRecord,
  type RandomizerSettings,
  type SaveRandomizerPresetInput,
} from "@lockin/domain";

import { useState } from "react";
import { SettingsCategories } from "../../components/settings/settings-categories.tsx";
import { SettingsDialog } from "../../components/settings/settings-dialog.tsx";
import { RANDOMIZER_CATEGORIES } from "./randomizer-copy.ts";
import { RandomizerSectionContent } from "./randomizer-sections.tsx";

export function RandomizerModal({
  title,
  gameId = null,
  supportsAttackBasedTmCompat = true,
  initialSettings,
  initialProfileId = "",
  initialProfileName = "",
  presets,
  readOnly = false,
  busy = false,
  staleNotice = null,
  onReloadFromRoom,
  onSavePreset,
  onDeletePreset,
  onImportRnqs,
  onApply,
  onClose,
}: {
  readonly title: string;
  readonly gameId?: string | null;
  readonly supportsAttackBasedTmCompat?: boolean;
  readonly initialSettings: RandomizerSettings;
  readonly initialProfileId?: string;
  readonly initialProfileName?: string;
  readonly presets: readonly RandomizerPresetRecord[];
  readonly readOnly?: boolean;
  readonly busy?: boolean;
  readonly staleNotice?: string | null;
  readonly onReloadFromRoom?: (() => void) | undefined;
  readonly onSavePreset?: (
    input: SaveRandomizerPresetInput,
  ) => Promise<RandomizerPresetRecord | null>;
  readonly onDeletePreset?: (id: string) => Promise<boolean>;
  readonly onImportRnqs?: () => Promise<ImportedRnqsPreset | null>;
  readonly onApply?: (
    settings: RandomizerSettings,
    meta: { readonly profileId: string | null; readonly profileName: string | null },
  ) => Promise<void> | void;
  readonly onClose: () => void;
}) {
  const [draft, setDraft] = useState(initialSettings);

  const settings = readOnly ? initialSettings : draft;
  const active = activeRandomizerCategories(settings);
  const hasChanges = Object.values(active).some(Boolean);

  const validationError =
    validateRandomizerSettings(settings, gameId)[0] ??
    (settings.tmsHmsCompatibilityMod === "vanilla_by_move" && !supportsAttackBasedTmCompat
      ? "Attack-based TM compatibility is not supported for this ROM build."
      : undefined);

  return (
    <SettingsDialog
      title={title}
      settings={settings}
      onLoad={setDraft}
      defaults={DEFAULT_RANDOMIZER_SETTINGS}
      defaultLabel="Vanilla"
      selectionLabel={hasChanges ? "Custom settings" : "Vanilla"}
      equal={randomizerSettingsEqual}
      initialPresetId={initialProfileId}
      initialPresetName={initialProfileName}
      presets={presets}
      readOnly={readOnly}
      busy={busy}
      staleNotice={staleNotice}
      onReloadFromRoom={onReloadFromRoom}
      onSavePreset={onSavePreset}
      onDeletePreset={onDeletePreset}
      importPreset={
        onImportRnqs && {
          label: "Import .rnqs",
          load: async () => {
            const imported = await onImportRnqs();
            return (
              imported && {
                settings: imported.settings,
                name: imported.fileName.replace(/\.rnqs$/i, "").slice(0, 80),
              }
            );
          },
        }
      }
      validationError={validationError}
      presetError={validateRandomizerSettings(settings)[0]}
      applyLabel={hasChanges ? "Apply settings" : "Use vanilla"}
      onApply={onApply && ((meta) => onApply(settings, meta))}
      onClose={onClose}
    >
      {(disabled) => (
        <SettingsCategories categories={RANDOMIZER_CATEGORIES} modified={active}>
          {(category) => (
            <RandomizerSectionContent
              category={category}
              draft={settings}
              gameId={gameId}
              supportsAttackBasedTmCompat={supportsAttackBasedTmCompat}
              readOnly={disabled}
              onUpdate={(key, value) => setDraft((prev) => ({ ...prev, [key]: value }))}
              onPatch={(patch) => setDraft((prev) => ({ ...prev, ...patch }))}
            />
          )}
        </SettingsCategories>
      )}
    </SettingsDialog>
  );
}
