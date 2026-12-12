import { Select } from "../ui/input.tsx";

export function PresetSelect<T extends { readonly id: string; readonly name: string }>({
  label,
  presets,
  value = "",
  defaultLabel,
  customLabel,
  disabled,
  onSelect,
}: {
  readonly label: string;
  readonly presets: readonly T[];
  readonly value?: string;
  readonly defaultLabel?: string;
  readonly customLabel?: string | undefined;
  readonly disabled: boolean;
  readonly onSelect: (preset: T | null) => void;
}) {
  return (
    <Select
      aria-label={label}
      value={customLabel ? "__custom__" : value}
      disabled={disabled}
      onChange={(event) => {
        const id = event.target.value;
        const preset = presets.find((p) => p.id === id);
        if (preset) onSelect(preset);
        else if (!id && defaultLabel) onSelect(null);
      }}
      className="w-full min-w-0 flex-1 text-xs"
    >
      <option value="" disabled={!defaultLabel}>
        {defaultLabel ?? "Apply saved preset…"}
      </option>
      {customLabel && (
        <option disabled value="__custom__">
          {customLabel}
        </option>
      )}
      {presets.map((preset) => (
        <option key={preset.id} value={preset.id}>
          {preset.name}
        </option>
      ))}
    </Select>
  );
}
