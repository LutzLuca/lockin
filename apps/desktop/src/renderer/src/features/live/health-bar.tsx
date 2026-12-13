import { hpBarTone, hpPercent } from "../../lib/pokemon-display.ts";
import { cn } from "../../components/ui/cn.ts";
export function HealthBar({
  hp,
  maxHp,
  compact = false,
}: {
  readonly hp: number;
  readonly maxHp: number;
  readonly compact?: boolean;
}) {
  if (maxHp <= 0) return null;
  return (
    <span
      aria-hidden
      className={cn(
        "block overflow-hidden rounded-full bg-fg/12",
        compact ? "h-[3px] w-2/5" : "h-[5px] w-full",
      )}
    >
      <span
        className={cn(
          "block h-full rounded-full",
          compact && hp > maxHp / 2 ? "bg-fg-muted" : hpBarTone(hp, maxHp),
        )}
        style={{ width: hpPercent(hp, maxHp) + "%" }}
      />
    </span>
  );
}
