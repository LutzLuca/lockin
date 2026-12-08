import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "../../components/ui/cn.ts";
import { Switch } from "../../components/ui/switch.tsx";

export function SettingSection({
  title,
  subtitle,
  badge,
  children,
}: {
  readonly title: string;
  readonly subtitle?: string;
  readonly badge?: string;
  readonly children: ReactNode;
}) {
  return (
    <section className="space-y-3.5 rounded-lg border border-border bg-bg p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">
            {title}
          </h3>
          {subtitle && <p className="mt-0.5 text-xs text-fg-muted">{subtitle}</p>}
        </div>
        {badge && (
          <span className="rounded border border-border bg-surface-2 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
            {badge}
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

export interface ModeOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly description: string;
  readonly badge?: string | undefined;
  readonly disabled?: boolean | undefined;
}

export function ModeRadioList<T extends string>({
  name,
  value,
  options,
  readOnly = false,
  onChange,
  columns = 1,
}: {
  readonly name: string;
  readonly value: T;
  readonly options: readonly ModeOption<T>[];
  readonly readOnly?: boolean;
  readonly onChange: (next: T) => void;
  readonly columns?: 1 | 2;
}) {
  const buttonRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const enabledIndices = options
    .map((opt, idx) => (readOnly || opt.disabled ? -1 : idx))
    .filter((idx) => idx >= 0);
  const selectedIndex = options.findIndex((opt) => opt.value === value);
  const tabbableIndex =
    selectedIndex >= 0 && enabledIndices.includes(selectedIndex)
      ? selectedIndex
      : (enabledIndices[0] ?? -1);

  const handleKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIdx: number) => {
    if (readOnly || enabledIndices.length === 0) return;
    const pos = enabledIndices.indexOf(currentIdx);
    if (pos < 0) return;

    let nextIdx: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIdx = enabledIndices[(pos + 1) % enabledIndices.length] ?? null;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIdx = enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length] ?? null;
    } else if (event.key === "Home") {
      nextIdx = enabledIndices[0] ?? null;
    } else if (event.key === "End") {
      nextIdx = enabledIndices[enabledIndices.length - 1] ?? null;
    }
    if (nextIdx === null) return;

    event.preventDefault();
    const targetOption = options[nextIdx];
    if (targetOption) {
      onChange(targetOption.value);
      buttonRefs.current[nextIdx]?.focus();
    }
  };

  return (
    <div
      role="radiogroup"
      aria-label={name}
      className={cn("grid gap-2", columns === 2 ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1")}
    >
      {options.map((opt, idx) => {
        const selected = value === opt.value;
        const disabled = readOnly || Boolean(opt.disabled);
        return (
          <button
            key={opt.value}
            ref={(el) => {
              buttonRefs.current[idx] = el;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={disabled ? -1 : idx === tabbableIndex ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(opt.value)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={cn(
              "flex items-start gap-2.5 rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:ring-1 focus-visible:ring-fg-muted focus-visible:outline-none",
              disabled ? "cursor-default opacity-60" : "cursor-pointer",
              selected
                ? "border-ok-border bg-ok-surface/45 text-fg"
                : "border-border bg-surface/60 text-fg-muted hover:border-border-strong hover:text-fg",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border",
                selected ? "border-ok bg-ok/20" : "border-border-strong bg-bg",
              )}
            >
              {selected && <span className="h-1.5 w-1.5 rounded-full bg-ok" />}
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-1.5">
                <span className={cn("text-[13px] font-medium", selected ? "text-fg" : "text-fg")}>
                  {opt.label}
                </span>
                {opt.badge && (
                  <span className="rounded bg-surface-3 px-1.5 py-0.5 font-mono text-[10px] text-fg-muted">
                    {opt.badge}
                  </span>
                )}
              </span>
              <span className="mt-0.5 block text-xs leading-relaxed text-fg-subtle">
                {opt.description}
              </span>
            </span>
          </button>
        );
      })}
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
    <div
      className={cn(
        "flex items-start justify-between gap-4 rounded-md border border-transparent px-1 py-0.5",
        disabled && "opacity-50",
      )}
    >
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
        <span className="mt-0.5 block text-xs leading-relaxed text-fg-subtle">{description}</span>
        {note && (
          <span className="mt-1 block rounded border border-warn-border/60 bg-warn-surface/40 px-2 py-1 text-[11px] leading-snug text-warn-fg">
            {note}
          </span>
        )}
      </label>
      <div className="pt-0.5">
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
  step = 1,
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
  readonly step?: number;
  readonly formatValue: (v: number) => string;
  readonly valueHint?: string | undefined;
  readonly disabled?: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
  readonly onValueChange: (value: number) => void;
}) {
  return (
    <div className={cn("space-y-2.5", disabled && "opacity-50")}>
      <ToggleRow
        id={id}
        label={label}
        description={description}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
      {checked && (
        <div className="ml-1 space-y-1.5 rounded-md border border-border bg-surface/80 px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <input
              type="range"
              aria-label={label}
              min={min}
              max={max}
              step={step}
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
  maxActive,
  formatActive,
  disabled = false,
  onChange,
}: {
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly value: number;
  readonly minActive?: number;
  readonly maxActive: number;
  readonly formatActive: (v: number) => string;
  readonly disabled?: boolean;
  readonly onChange: (next: number) => void;
}) {
  const active = value > 0;
  return (
    <div
      className={cn(
        "flex flex-wrap items-start justify-between gap-3 px-1 py-0.5",
        disabled && "opacity-50",
      )}
    >
      <label
        htmlFor={id}
        className={cn("min-w-0 flex-1", disabled ? "cursor-default" : "cursor-pointer")}
      >
        <span className="block text-[13px] font-medium text-fg">{label}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-fg-subtle">{description}</span>
      </label>
      <div className="flex items-center gap-2 pt-0.5">
        {active && (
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
            <span className="min-w-14 px-2 text-center font-mono text-xs font-medium text-fg tabular-nums">
              {formatActive(value)}
            </span>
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
        )}
        <Switch
          id={id}
          checked={active}
          disabled={disabled}
          onCheckedChange={(on) => onChange(on ? minActive : 0)}
        />
      </div>
    </div>
  );
}
