import type { GameId, SpriteStyle } from "@lockin/domain";

export type PokemonSpriteMode = "animated" | "static" | "icon";

export function resolvePokemonSpriteVariant(params: {
  readonly mode: PokemonSpriteMode;
  readonly spriteStyle?: SpriteStyle | undefined;
  readonly gameId?: GameId | null | undefined;
}): "gen5-ani" | "gen5" | "frlg" | "emerald" | "platinum" | "icon" {
  const { mode, spriteStyle = "gen5-animated", gameId } = params;
  if (mode === "icon") {
    return "icon";
  }
  if (spriteStyle === "game-native") {
    if (gameId === "firered" || gameId === "leafgreen") return "frlg";
    if (gameId === "emerald") return "emerald";
    if (gameId === "platinum") return "platinum";
    return "gen5";
  }
  if (mode === "animated" && spriteStyle === "gen5-animated") {
    return "gen5-ani";
  }
  return "gen5";
}

export function buildPokemonSpriteUrl(params: {
  readonly speciesId: number;
  readonly isShiny?: boolean | undefined;
  readonly mode?: PokemonSpriteMode | undefined;
  readonly spriteStyle?: SpriteStyle | undefined;
  readonly gameId?: GameId | null | undefined;
}): string | null {
  const { speciesId, isShiny = false, mode = "static", spriteStyle, gameId } = params;
  if (!Number.isInteger(speciesId) || speciesId < 1 || speciesId > 1025) {
    return null;
  }
  const variant = resolvePokemonSpriteVariant({ mode, spriteStyle, gameId });
  const ext = variant === "gen5-ani" ? "gif" : "png";
  const shinySegment = isShiny && variant !== "icon" ? "shiny/" : "";
  return `lockin-sprite://pokemon/${variant}/${shinySegment}${speciesId}.${ext}`;
}
