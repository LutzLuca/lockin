import { presetNameKey } from "@lockin/domain";
import { AlertTriangle, Check, ChevronDown, FileUp, RotateCcw, Save, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "../ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuLabel,
} from "../ui/dropdown-menu.tsx";
import { Input } from "../ui/input.tsx";
import { cleanIpcErrorMessage } from "../ui/toast-stack.tsx";

interface Preset<T> {
  readonly id: string;
  readonly name: string;
  readonly settings: T;
}

export function SettingsDialog<T>({
  title,
  settings,
  onLoad,
  defaults,
  defaultLabel,
  selectionLabel,
  equal,
  initialPresetId = "",
  initialPresetName = "",
  presets,
  readOnly = false,
  busy = false,
  staleNotice,
  onReloadFromRoom,
  onSavePreset,
  onDeletePreset,
  importPreset,
  onApply,
  onClose,
  applyLabel,
  validationError,
  presetError,
  children,
  renderFooter,
}: {
  readonly title: string;
  readonly settings: T;
  readonly onLoad: (next: T) => void;
  readonly defaults: T;
  readonly defaultLabel: string;
  readonly selectionLabel: string;
  readonly equal: (a: T, b: T) => boolean;
  readonly initialPresetId?: string;
  readonly initialPresetName?: string;
  readonly presets: readonly Preset<T>[];
  readonly readOnly?: boolean;
  readonly busy?: boolean;
  readonly staleNotice?: string | null;
  readonly onReloadFromRoom?: (() => void) | undefined;
  readonly onSavePreset?:
    | ((input: {
        readonly id?: string;
        readonly name: string;
        readonly settings: T;
      }) => Promise<Preset<T> | null>)
    | undefined;
  readonly onDeletePreset?: ((id: string) => Promise<boolean>) | undefined;
  readonly importPreset?:
    | {
        readonly label: string;
        readonly load: () => Promise<{ readonly name: string; readonly settings: T } | null>;
      }
    | undefined;
  readonly onApply?:
    | ((meta: {
        readonly profileId: string | null;
        readonly profileName: string | null;
      }) => Promise<void> | void)
    | undefined;
  readonly onClose: () => void;
  readonly applyLabel: string;
  readonly validationError?: string | undefined;
  readonly presetError?: string | undefined;
  readonly children: (disabled: boolean) => ReactNode;
  readonly renderFooter?: (disabled: boolean) => ReactNode;
}) {
  const [presetId, setPresetId] = useState(initialPresetId);
  const [sourceName, setSourceName] = useState(initialPresetName);
  const [panel, setPanel] = useState<"save" | "delete" | null>(null);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preset = presets.find((p) => p.id === presetId);
  const edited = preset && !equal(settings, preset.settings);
  const matchingPreset =
    panel === "save"
      ? presets.find((p) => presetNameKey(p.name) === presetNameKey(name))
      : undefined;
  const saveError =
    panel === "save" &&
    (presetError ??
      (matchingPreset && matchingPreset.id !== preset?.id
        ? "A preset with this name already exists."
        : undefined));
  const disabled = busy || pending;
  const label = preset?.name ?? (sourceName || selectionLabel);

  function load(next: T, source = "", id = "") {
    onLoad(next);
    setPresetId(id);
    setSourceName(source);
    setPanel(null);
    setError(null);
  }

  async function run(action: () => Promise<void>) {
    if (disabled) return;
    setPending(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(cleanIpcErrorMessage(err instanceof Error ? err.message : String(err)));
    } finally {
      setPending(false);
    }
  }

  function save(overwrite: boolean) {
    if (
      (!overwrite && matchingPreset) ||
      !name.trim() ||
      !onSavePreset ||
      typeof saveError === "string"
    )
      return;
    void run(async () => {
      const saved = await onSavePreset({
        ...(overwrite && preset ? { id: preset.id } : {}),
        name: name.trim(),
        settings,
      });
      if (saved) load(saved.settings, saved.name, saved.id);
      else setError("Could not save preset.");
    });
  }

  function apply() {
    if (!onApply || staleNotice || validationError) return;
    void run(async () => {
      await onApply({
        profileId: !edited && preset ? preset.id : null,
        profileName: edited
          ? preset.name.slice(0, 71) + " (Edited)"
          : (preset?.name ?? (sourceName || null)),
      });
    });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="h-[min(88vh,740px)] max-w-[960px]">
        <DialogHeader className="flex-row items-center gap-3 py-2.5 pr-14">
          <DialogTitle className="min-w-0 flex-1 truncate text-[15px]">{title}</DialogTitle>
          <DialogDescription className="sr-only">
            {readOnly
              ? "Review the host’s settings."
              : "Choose settings for this challenge or load a saved preset."}
          </DialogDescription>
          {!readOnly && (
            <div className="flex min-w-0 items-center gap-2">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    aria-label={"Choose preset, current selection is " + label}
                    disabled={disabled}
                    className="max-w-60 min-w-0 shrink justify-between text-fg"
                  >
                    <span className="truncate">{label}</span>
                    {edited && <span className="text-xs text-warn-fg">Edited</span>}
                    <ChevronDown className="size-3.5 shrink-0 text-fg-muted" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-64">
                  <DropdownMenuLabel>Saved presets</DropdownMenuLabel>
                  <div className="max-h-[36vh] overflow-y-auto">
                    {presets.length === 0 && (
                      <p className="px-2 py-1.5 text-xs text-fg-muted">No saved presets yet</p>
                    )}
                    {presets.map((p) => (
                      <DropdownMenuItem key={p.id} onSelect={() => load(p.settings, p.name, p.id)}>
                        <span className="flex-1 truncate">{p.name}</span>
                        {p.id === presetId && !edited && <Check className="size-3.5 text-ok" />}
                      </DropdownMenuItem>
                    ))}
                  </div>
                  <DropdownMenuSeparator />
                  {importPreset && (
                    <DropdownMenuItem
                      onSelect={() =>
                        void run(async () => {
                          const imported = await importPreset.load();
                          if (imported) load(imported.settings, imported.name);
                        })
                      }
                    >
                      <FileUp className="size-3.5" /> {importPreset.label}
                    </DropdownMenuItem>
                  )}
                  {edited && (
                    <DropdownMenuItem
                      onSelect={() => load(preset.settings, preset.name, preset.id)}
                    >
                      <RotateCcw className="size-3.5" /> Revert to saved preset
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onSelect={() => load(defaults)}>
                    <RotateCcw className="size-3.5" /> Reset to {defaultLabel.toLowerCase()}
                  </DropdownMenuItem>
                  {preset && onDeletePreset && (
                    <DropdownMenuItem
                      className="text-danger-fg"
                      onSelect={() => setPanel("delete")}
                    >
                      <Trash2 className="size-3.5" /> Delete preset…
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
              {onSavePreset && (
                <Button
                  disabled={disabled}
                  onClick={() => {
                    setName(preset?.name ?? sourceName);
                    setPanel("save");
                    setError(null);
                  }}
                >
                  <Save className="size-3.5" /> Save preset
                </Button>
              )}
            </div>
          )}
        </DialogHeader>

        {!readOnly && panel && (
          <div className="flex items-center gap-2 border-b border-border bg-bg/50 px-4 py-2 text-xs">
            {panel === "save" ? (
              <>
                <label htmlFor="preset-name" className="shrink-0 text-fg-muted">
                  Preset name
                </label>
                <Input
                  id="preset-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Name this preset"
                  maxLength={80}
                  disabled={disabled}
                  className="min-w-0 flex-1"
                />
                <Button
                  size="sm"
                  variant={preset ? "secondary" : "default"}
                  disabled={
                    disabled || !name.trim() || Boolean(matchingPreset) || Boolean(saveError)
                  }
                  onClick={() => save(false)}
                >
                  {preset ? "Save as new" : "Save"}
                </Button>
                {preset && (
                  <Button
                    size="sm"
                    variant="default"
                    disabled={disabled || !name.trim() || Boolean(saveError)}
                    onClick={() => save(true)}
                  >
                    Update preset
                  </Button>
                )}
              </>
            ) : (
              preset &&
              onDeletePreset && (
                <>
                  <span className="min-w-0 flex-1 truncate">
                    Delete “{preset.name}” from saved presets?
                  </span>
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={disabled}
                    onClick={() =>
                      void run(async () => {
                        if (await onDeletePreset(preset.id)) load(settings);
                        else setError("Could not delete preset.");
                      })
                    }
                  >
                    Delete
                  </Button>
                </>
              )
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={disabled}
              onClick={() => {
                setPanel(null);
                setError(null);
              }}
            >
              Cancel
            </Button>
          </div>
        )}
        {!readOnly && staleNotice && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-warn-border bg-warn-surface/70 px-4 py-2 text-xs text-warn-fg">
            <span className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              {staleNotice}
            </span>
            {onReloadFromRoom && (
              <Button size="xs" variant="secondary" disabled={disabled} onClick={onReloadFromRoom}>
                <RotateCcw className="h-3 w-3" />
                Reload Latest
              </Button>
            )}
          </div>
        )}

        {children(readOnly || disabled)}

        <div className="flex items-center justify-end gap-2 border-t border-border px-4 py-3">
          {!readOnly && renderFooter?.(disabled)}
          {(Boolean(error) || Boolean(validationError) || typeof saveError === "string") && (
            <span role="alert" className="mr-auto text-xs text-warn-fg">
              {error ?? validationError ?? (typeof saveError === "string" ? saveError : null)}
            </span>
          )}
          {readOnly ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            <>
              <Button variant="ghost" disabled={disabled} onClick={onClose}>
                Cancel
              </Button>
              <Button
                variant="default"
                disabled={disabled || Boolean(validationError) || Boolean(staleNotice)}
                onClick={apply}
              >
                {applyLabel}
              </Button>
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
