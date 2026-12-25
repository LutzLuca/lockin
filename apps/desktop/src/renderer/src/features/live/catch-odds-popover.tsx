import type { LiveCatchOdds } from "@lockin/domain";
import { ItemGlyph } from "../../components/item-glyph.tsx";
import { PokeBallGlyph } from "../../components/pokeball-glyph.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "../../components/ui/popover.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip.tsx";
import { formatGameName } from "../../lib/pokemon-display.ts";

function formatChance(probability: number) {
  if (probability === 1) return "100%";
  if (probability > 0.9999) return ">99.99%";
  if (probability > 0 && probability < 0.0001) return "<0.01%";
  return `${(probability * 100).toFixed(2)}%`;
}

export function CatchOddsTable({ balls }: LiveCatchOdds) {
  return (
    <table className="w-full text-left text-sm tabular-nums">
      <thead className="sticky top-0 bg-surface text-xs text-fg-muted">
        <tr>
          <th className="pb-2 font-medium">Ball</th>
          <th className="pb-2 text-right font-medium">Left</th>
          <th className="pb-2 text-right font-medium">Per throw</th>
        </tr>
      </thead>
      <tbody>
        {balls.map((ball) => (
          <tr key={ball.itemId} className="border-t border-border">
            <td className="py-1">
              <span className="flex items-center gap-2">
                <ItemGlyph pocket="pokeballs" name={ball.name} spriteSlug={ball.spriteSlug} />
                {formatGameName(ball.name)}
              </span>
            </td>
            <td className="text-right text-fg-muted">{ball.quantity}</td>
            <td className="text-right">{formatChance(ball.probability)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function CatchOddsPopover({ odds }: { readonly odds: LiveCatchOdds }) {
  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label="View catch odds"
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded hover:bg-surface-2 data-[state=open]:bg-surface-2"
            >
              <PokeBallGlyph variant="open" size={18} />
            </button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>View catch odds</TooltipContent>
      </Tooltip>
      <PopoverContent
        aria-label="Catch odds"
        collisionPadding={12}
        className="max-h-[min(24rem,var(--radix-popover-content-available-height))] overflow-y-auto"
      >
        <CatchOddsTable {...odds} />
      </PopoverContent>
    </Popover>
  );
}
