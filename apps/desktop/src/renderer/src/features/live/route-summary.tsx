import type { areaSummary } from "../../lib/run-display.ts";
import type { GameId, SpriteStyle } from "@lockin/domain";
import { PokeBallGlyph } from "../../components/pokeball-glyph.tsx";
import { PokemonSprite } from "../../components/pokemon-sprite.tsx";
import type { ProjectedMapNode } from "../../lib/maps/types.ts";
import { formatGameName, formatPokemonDisplayName } from "../../lib/pokemon-display.ts";
export function RouteSummary({
  node,
  summary,
  gameId,
  spriteStyle,
}: {
  readonly node: ProjectedMapNode | undefined;
  readonly summary: ReturnType<typeof areaSummary>;
  readonly gameId: GameId | null;
  readonly spriteStyle: SpriteStyle;
}) {
  return (
    <div className="mt-3">
      {summary && (
        <div className="flex items-center gap-2 text-[clamp(16px,2.15cqw,22px)] tracking-tight">
          {summary.variant && <PokeBallGlyph variant={summary.variant} size={20} />}
          {summary.label}
        </div>
      )}
      <div className="mt-[2cqw]">
        {node?.soulLinkPair?.partners
          .filter((p) => p.status !== "empty" && p.status !== "ignored")
          .map((p) => (
            <div
              key={p.memberId}
              className="flex h-[8cqw] items-center gap-2 text-[clamp(15px,1.92cqw,19px)] text-fg-muted"
            >
              {p.speciesId !== null && (
                <PokemonSprite
                  speciesId={p.speciesId}
                  speciesName={p.speciesName ?? undefined}
                  isShiny={p.isShiny}
                  spriteStyle={spriteStyle}
                  gameId={gameId}
                  size={88}
                  className="catch-art"
                />
              )}
              <span>
                {p.displayName} {p.status === "failed" ? "missed" : "caught"}{" "}
                <strong className="font-medium text-fg">
                  {p.speciesName
                    ? formatGameName(p.speciesName)
                    : p.pokemonName
                      ? formatPokemonDisplayName(p.pokemonName, p.speciesName)
                      : p.failedSpeciesName
                        ? formatGameName(p.failedSpeciesName)
                        : "this encounter"}
                </strong>
              </span>
            </div>
          ))}
      </div>
    </div>
  );
}
