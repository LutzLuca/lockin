import { Check, ChevronDown } from "lucide-react";
import { Select } from "radix-ui";
import { useId, useState, type ReactNode } from "react";
import { cn } from "../ui/cn.ts";
import { Switch } from "../ui/switch.tsx";

export function SettingSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-4 border-t border-border pt-5 first:border-0 first:pt-0">
      <h2 className="text-sm font-semibold tracking-tight text-fg">{title}</h2>
      {children}
    </section>
  );
}

export type ModeOption<T> = readonly [
  value: T,
  label: string,
  description: string,
  unavailable?: string | undefined,
];

export function ModeSelect<T extends string>({
  name,
  value,
  options,
  readOnly,
  onChange,
}: {
  readonly name: string;
  readonly value: T;
  readonly options: readonly ModeOption<T>[];
  readonly readOnly: boolean;
  readonly onChange: (next: T) => void;
}) {
  const id = useId();
  const selected = options.find(([key]) => key === value);
  return (
    <div className="flex items-center justify-between gap-5">
      <div className="min-w-0">
        <label htmlFor={id} className="block text-[13px] font-medium">
          {name}
        </label>
        <p id={id + "-help"} className="mt-0.5 text-xs leading-5 text-fg-muted">
          {selected?.[3] ?? selected?.[2]}
        </p>
      </div>
      <Select.Root
        value={value}
        disabled={readOnly}
        onValueChange={(next) => {
          const option = options.find(([key]) => key === next);
          if (option && !option[3]) onChange(option[0]);
        }}
      >
        <Select.Trigger
          id={id}
          aria-describedby={id + "-help"}
          className="inline-flex h-8 w-52 max-w-[48%] shrink-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-border bg-bg px-2.5 text-xs hover:border-border-strong focus-visible:ring-1 focus-visible:ring-fg-muted focus-visible:outline-none disabled:cursor-default"
        >
          <span className="truncate">
            <Select.Value>{selected?.[1]}</Select.Value>
          </span>
          {!readOnly && (
            <Select.Icon asChild>
              <ChevronDown className="size-3.5 shrink-0 text-fg-muted" />
            </Select.Icon>
          )}
        </Select.Trigger>
        <Select.Portal>
          <Select.Content
            position="popper"
            sideOffset={4}
            align="end"
            collisionPadding={12}
            className="z-50 max-h-[var(--radix-select-content-available-height)] w-96 max-w-[var(--radix-select-content-available-width)] overflow-hidden rounded-md border border-border-strong bg-surface text-fg shadow-xl"
          >
            <Select.Viewport className="p-1">
              {options.map(([key, label, description, unavailable]) => (
                <Select.Item
                  key={key}
                  value={key}
                  disabled={Boolean(unavailable)}
                  textValue={label}
                  className="relative cursor-pointer rounded py-2 pr-3 pl-8 text-xs outline-none select-none data-[disabled]:cursor-default data-[disabled]:opacity-60 data-[highlighted]:bg-surface-3"
                >
                  <Select.ItemIndicator className="absolute top-2 left-2 text-ok">
                    <Check className="size-4" />
                  </Select.ItemIndicator>
                  <Select.ItemText>
                    <span className="font-medium">{label}</span>
                  </Select.ItemText>
                  <span className="mt-0.5 block leading-5 text-fg-muted">
                    {unavailable ?? description}
                  </span>
                </Select.Item>
              ))}
            </Select.Viewport>
          </Select.Content>
        </Select.Portal>
      </Select.Root>
    </div>
  );
}

export function ToggleRow({
  id,
  label,
  description,
  note,
  badge,
  badgeTone = "neutral",
  checked,
  disabled = false,
  onCheckedChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly note?: string | undefined;
  readonly badge?: string | undefined;
  readonly badgeTone?: "neutral" | "warn" | "info";
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-5">
      <label
        htmlFor={id}
        className={cn("min-w-0 flex-1", disabled ? "cursor-default" : "cursor-pointer")}
      >
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="text-[13px] font-medium text-fg">{label}</span>
          {badge && (
            <span
              className={cn(
                "rounded px-1.5 py-0.5 font-mono text-[10px]",
                badgeTone === "warn"
                  ? "border border-warn-border bg-warn-surface text-warn-fg"
                  : badgeTone === "info"
                    ? "border border-info-border bg-info-surface text-info-fg"
                    : "border border-border bg-surface-2 text-fg-muted",
              )}
            >
              {badge}
            </span>
          )}
        </span>
        <span className="mt-0.5 block text-xs leading-5 text-fg-muted">{description}</span>
        {note && (
          <span className="mt-1 block rounded border border-warn-border/60 bg-warn-surface/40 px-2 py-1 text-[11px] leading-snug text-warn-fg">
            {note}
          </span>
        )}
      </label>
      <div className="shrink-0">
        <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
      </div>
    </div>
  );
}

export function ToggleSliderRow({
  id,
  label,
  description,
  checked,
  value,
  min,
  max,
  formatValue,
  valueHint,
  disabled = false,
  onCheckedChange,
  onValueChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly checked: boolean;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly formatValue: (v: number) => string;
  readonly valueHint?: string | undefined;
  readonly disabled?: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly onValueChange: (value: number) => void;
}) {
  return (
    <div className="space-y-2.5">
      <ToggleRow
        id={id}
        label={label}
        description={description}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
      {checked && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <input
              type="range"
              aria-label={label}
              min={min}
              max={max}
              aria-valuetext={formatValue(value)}
              value={value}
              disabled={disabled}
              onChange={(e) => onValueChange(Number(e.target.value))}
              className="h-1.5 flex-1 cursor-pointer accent-ok disabled:cursor-default"
            />
            <span className="min-w-20 rounded border border-border bg-bg px-2 py-0.5 text-center font-mono text-xs font-medium text-fg tabular-nums">
              {formatValue(value)}
            </span>
          </div>
          {valueHint && <p className="text-xs leading-relaxed text-fg-muted">{valueHint}</p>}
        </div>
      )}
    </div>
  );
}

export function ToggleStepperRow({
  id,
  label,
  description,
  value,
  minActive = 1,
  initialValue = minActive,
  maxActive,
  formatActive,
  disabled = false,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly value: number | null;
  readonly initialValue?: number;
  readonly minActive?: number;
  readonly maxActive: number;
  readonly formatActive?: (v: number) => string;
  readonly disabled?: boolean;
  readonly onChange: (next: number | null) => void;
}) {
  const [empty, setEmpty] = useState(false);
  return (
    <div className="flex flex-wrap items-center justify-between gap-5">
      <label
        htmlFor={id}
        className={cn("min-w-0 flex-1", disabled ? "cursor-default" : "cursor-pointer")}
      >
        <span className="block text-[13px] font-medium text-fg">{label}</span>
        <span className="mt-0.5 block text-xs leading-5 text-fg-muted">{description}</span>
      </label>
      <div className="flex items-center gap-2 pt-0.5">
        {value !== null ? (
          <div className="inline-flex items-center rounded-md border border-border bg-surface">
            <button
              type="button"
              disabled={disabled || value <= minActive}
              aria-label={`Decrease ${label}`}
              onClick={() => onChange(Math.max(minActive, value - 1))}
              className="h-7 w-7 cursor-pointer text-xs text-fg-muted hover:bg-surface-2 hover:text-fg disabled:cursor-default disabled:opacity-35"
            >
              -
            </button>
            {formatActive ? (
              <span className="min-w-14 px-2 text-center font-mono text-xs font-medium text-fg tabular-nums">
                {formatActive(value)}
              </span>
            ) : (
              <input
                type="number"
                aria-label={label}
                min={minActive}
                max={maxActive}
                disabled={disabled}
                value={empty ? "" : value}
                onFocus={(event) => event.currentTarget.select()}
                onBlur={() => setEmpty(false)}
                onChange={(event) => {
                  const input = event.currentTarget;
                  setEmpty(input.value === "");
                  if (input.value !== "" && input.validity.valid) onChange(input.valueAsNumber);
                }}
                className="h-7 w-12 appearance-none border-x border-border bg-bg text-center font-mono text-xs tabular-nums focus-visible:outline-fg-muted [&::-webkit-inner-spin-button]:appearance-none"
              />
            )}
            <button
              type="button"
              disabled={disabled || value >= maxActive}
              aria-label={`Increase ${label}`}
              onClick={() => onChange(Math.min(maxActive, value + 1))}
              className="h-7 w-7 cursor-pointer text-xs text-fg-muted hover:bg-surface-2 hover:text-fg disabled:cursor-default disabled:opacity-35"
            >
              +
            </button>
          </div>
        ) : !formatActive ? (
          <span className="text-xs text-fg-muted">Unlimited</span>
        ) : null}
        <Switch
          id={id}
          checked={value !== null}
          disabled={disabled}
          onCheckedChange={(on) => onChange(on ? initialValue : null)}
        />
      </div>
    </div>
  );
}
