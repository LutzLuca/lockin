import type { GameId, SpriteStyle } from "@lockin/domain";

export type PokemonSpriteMode = "animated" | "static" | "icon";

function resolvePokemonSpriteVariant(params: {
  readonly mode: PokemonSpriteMode;
  readonly spriteStyle?: SpriteStyle | undefined;
  readonly gameId?: GameId | null | undefined;
}): "gen5-ani" | "gen5" | "frlg" | "emerald" | "platinum" | "hgss" | "icon" {
  const { mode, spriteStyle = "gen5-animated", gameId } = params;
  if (mode === "icon") {
    return "icon";
  }
  if (spriteStyle === "game-native") {
    if (gameId === "firered" || gameId === "leafgreen") return "frlg";
    if (gameId === "emerald") return "emerald";
    if (gameId === "heartgold" || gameId === "soulsilver") return "hgss";
    if (gameId === "platinum") return "platinum";
    return "gen5";
  }
  if (mode === "animated" && spriteStyle === "gen5-animated") {
    return "gen5-ani";
  }
  return "gen5";
}

const POKEAPI_SPRITES_BASE =
  "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon";
const SHOWDOWN_TRAINERS_BASE = "https://play.pokemonshowdown.com/sprites/trainers";

function isBrowserPreview(): boolean {
  return (
    import.meta.env.DEV &&
    typeof window !== "undefined" &&
    window.lockin?.platform === "browser-preview"
  );
}

function buildBrowserPreviewSpriteUrl(
  variant: "gen5-ani" | "gen5" | "frlg" | "emerald" | "platinum" | "hgss" | "icon",
  speciesId: number,
  isShiny: boolean,
): string {
  const shinyPath = isShiny && variant !== "icon" ? "shiny/" : "";
  switch (variant) {
    case "gen5-ani":
      return `${POKEAPI_SPRITES_BASE}/versions/generation-v/black-white/animated/${shinyPath}${speciesId}.gif`;
    case "gen5":
      return `${POKEAPI_SPRITES_BASE}/versions/generation-v/black-white/${shinyPath}${speciesId}.png`;
    case "frlg":
      return `${POKEAPI_SPRITES_BASE}/versions/generation-iii/firered-leafgreen/${shinyPath}${speciesId}.png`;
    case "emerald":
      return `${POKEAPI_SPRITES_BASE}/versions/generation-iii/emerald/${shinyPath}${speciesId}.png`;
    case "hgss":
    case "platinum":
      return `${POKEAPI_SPRITES_BASE}/versions/generation-iv/${variant === "hgss" ? "heartgold-soulsilver" : "platinum"}/${shinyPath}${speciesId}.png`;
    case "icon":
    default:
      return `${POKEAPI_SPRITES_BASE}/versions/generation-vii/icons/${speciesId}.png`;
  }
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
  if (isBrowserPreview()) {
    return buildBrowserPreviewSpriteUrl(variant, speciesId, isShiny);
  }
  const ext = variant === "gen5-ani" ? "gif" : "png";
  const shinySegment = isShiny && variant !== "icon" ? "shiny/" : "";
  return `lockin-sprite://pokemon/${variant}/${shinySegment}${speciesId}.${ext}`;
}

export function buildBadgeSpriteUrl(badgeId: number): string | null {
  if (!Number.isInteger(badgeId) || badgeId < 1 || badgeId > 45) return null;
  if (isBrowserPreview()) {
    return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/badges/${badgeId}.png`;
  }
  return `lockin-sprite://badge/${badgeId}.png`;
}

export function buildTrainerSpriteUrl(trainerSlug: string): string | null {
  if (!/^[a-z0-9-]+$/.test(trainerSlug)) return null;
  if (isBrowserPreview()) {
    return `${SHOWDOWN_TRAINERS_BASE}/${trainerSlug}.png`;
  }
  return `lockin-sprite://trainer/${trainerSlug}.png`;
}

export function buildItemSpriteUrl(itemSlug: string): string | null {
  if (!/^[a-z0-9-]+$/.test(itemSlug)) return null;
  if (isBrowserPreview()) {
    return `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/items/${itemSlug}.png`;
  }
  return `lockin-sprite://item/${itemSlug}.png`;
}
