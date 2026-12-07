import type { PokemonStatusCondition } from "@lockin/domain";
import { cn } from "./ui/cn.ts";

const STATUS_META: Readonly<
  Record<
    PokemonStatusCondition,
    { readonly code: string; readonly name: string; readonly cls: string }
  >
> = {
  paralysis: { code: "PAR", name: "Paralyzed", cls: "bg-[#6b5617] text-[#fae6a2]" },
  burn: { code: "BRN", name: "Burned", cls: "bg-[#6e241c] text-[#fac4be]" },
  poison: { code: "PSN", name: "Poisoned", cls: "bg-[#4f2666] text-[#e5c2fa]" },
  toxic: { code: "TOX", name: "Badly Poisoned", cls: "bg-[#631e5a] text-[#f5bde8]" },
  sleep: { code: "SLP", name: "Asleep", cls: "bg-[#383d47] text-[#d5dae3]" },
  freeze: { code: "FRZ", name: "Frozen", cls: "bg-[#1a4e61] text-[#b8ebfa]" },
};

export function StatusTag({
  condition,
  className,
}: {
  readonly condition: PokemonStatusCondition;
  readonly className?: string;
}) {
  const meta = STATUS_META[condition];
  return (
    <span
      title={meta.name}
      className={cn(
        "inline-flex shrink-0 items-center rounded-[3px] px-1 py-px font-mono text-[9px] leading-tight font-bold tracking-wider select-none",
        meta.cls,
        className,
      )}
    >
      {meta.code}
    </span>
  );
}
