import type { GameId } from "@lockin/domain";
import { memo } from "react";
import { PokemonSprite } from "./pokemon-sprite.tsx";
import { cn } from "./ui/cn.ts";

interface GameCoverMeta {
  readonly label: string;
  readonly shortCode: string;
  readonly mascotSpeciesId: number;
  readonly system: "GBA" | "DS";
  readonly bg: string;
  readonly border: string;
  readonly stripe: string;
}

const GAME_COVERS: Readonly<Record<GameId, GameCoverMeta>> = {
  firered: {
    label: "Pokémon FireRed",
    shortCode: "FR",
    mascotSpeciesId: 6,
    system: "GBA",
    bg: "#2d1516",
    border: "#6e292d",
    stripe: "#cf463d",
  },
  leafgreen: {
    label: "Pokémon LeafGreen",
    shortCode: "LG",
    mascotSpeciesId: 3,
    system: "GBA",
    bg: "#15291c",
    border: "#2a5d3b",
    stripe: "#42a35d",
  },
  ruby: {
    label: "Pokémon Ruby",
    shortCode: "R",
    mascotSpeciesId: 383,
    system: "GBA",
    bg: "#2c1419",
    border: "#6b2535",
    stripe: "#c7384f",
  },
  sapphire: {
    label: "Pokémon Sapphire",
    shortCode: "S",
    mascotSpeciesId: 382,
    system: "GBA",
    bg: "#141f30",
    border: "#284770",
    stripe: "#3c79cc",
  },
  emerald: {
    label: "Pokémon Emerald",
    shortCode: "E",
    mascotSpeciesId: 384,
    system: "GBA",
    bg: "#122920",
    border: "#256048",
    stripe: "#38b07b",
  },
  diamond: {
    label: "Pokémon Diamond",
    shortCode: "D",
    mascotSpeciesId: 483,
    system: "DS",
    bg: "#152130",
    border: "#2e4e73",
    stripe: "#639cd9",
  },
  pearl: {
    label: "Pokémon Pearl",
    shortCode: "P",
    mascotSpeciesId: 484,
    system: "DS",
    bg: "#291b27",
    border: "#61385c",
    stripe: "#c27fb8",
  },
  platinum: {
    label: "Pokémon Platinum",
    shortCode: "Pt",
    mascotSpeciesId: 487,
    system: "DS",
    bg: "#1d1e24",
    border: "#4b4e5e",
    stripe: "#b3b8c7",
  },
  heartgold: {
    label: "Pokémon HeartGold",
    shortCode: "HG",
    mascotSpeciesId: 250,
    system: "DS",
    bg: "#2b2214",
    border: "#6b5025",
    stripe: "#d49b38",
  },
  soulsilver: {
    label: "Pokémon SoulSilver",
    shortCode: "SS",
    mascotSpeciesId: 249,
    system: "DS",
    bg: "#1a222b",
    border: "#44586e",
    stripe: "#95b2cc",
  },
  black: {
    label: "Pokémon Black",
    shortCode: "B",
    mascotSpeciesId: 643,
    system: "DS",
    bg: "#17181c",
    border: "#3f434e",
    stripe: "#d2d6e0",
  },
  white: {
    label: "Pokémon White",
    shortCode: "W",
    mascotSpeciesId: 644,
    system: "DS",
    bg: "#24262b",
    border: "#595e6b",
    stripe: "#eef0f5",
  },
  black2: {
    label: "Pokémon Black 2",
    shortCode: "B2",
    mascotSpeciesId: 646,
    system: "DS",
    bg: "#161b24",
    border: "#36465e",
    stripe: "#5f93d6",
  },
  white2: {
    label: "Pokémon White 2",
    shortCode: "W2",
    mascotSpeciesId: 646,
    system: "DS",
    bg: "#231c1a",
    border: "#5c4239",
    stripe: "#d97a54",
  },
  unknown: {
    label: "Pokémon",
    shortCode: "PK",
    mascotSpeciesId: 25,
    system: "DS",
    bg: "#1c1e22",
    border: "#3b3f4a",
    stripe: "#8c93a3",
  },
};

const GAME_COVER_MAP: ReadonlyMap<string, GameCoverMeta> = new Map(Object.entries(GAME_COVERS));

function resolveGameCoverMeta(gameId: string | null | undefined): GameCoverMeta {
  if (!gameId) return GAME_COVERS.unknown;
  return GAME_COVER_MAP.get(gameId) ?? GAME_COVERS.unknown;
}

export function getGameAccentColor(gameId: string | null | undefined): string {
  return resolveGameCoverMeta(gameId).stripe;
}

export function getGameMeta(gameId: string | null | undefined): GameCoverMeta {
  return resolveGameCoverMeta(gameId);
}

export const GameCover = memo(function GameCover({
  gameId,
  size = "md",
  className,
}: {
  readonly gameId: string | null | undefined;
  readonly size?: "sm" | "md" | "lg";
  readonly className?: string;
}) {
  const meta = getGameMeta(gameId);

  const dims =
    size === "sm"
      ? { box: "h-9 w-9 rounded-md", sprite: 32, showBadge: false }
      : size === "md"
        ? { box: "h-12 w-11 rounded-md", sprite: 38, showBadge: true }
        : { box: "h-14 w-12 rounded-md", sprite: 44, showBadge: true };

  return (
    <div
      title={meta.label}
      style={{
        backgroundColor: meta.bg,
        borderColor: meta.border,
      }}
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-hidden border select-none",
        dims.box,
        className,
      )}
    >
      <span
        aria-hidden="true"
        style={{ backgroundColor: meta.stripe }}
        className="absolute inset-x-0 top-0 h-[2px]"
      />
      <PokemonSprite
        speciesId={meta.mascotSpeciesId}
        speciesName={meta.label}
        mode="static"
        spriteStyle="gen5-static"
        size={dims.sprite}
      />
      {dims.showBadge && (
        <span className="absolute right-0.5 bottom-0.5 rounded-[2px] bg-black/75 px-1 font-mono text-[8px] leading-tight font-semibold tracking-tight text-fg/90">
          {meta.shortCode}
        </span>
      )}
    </div>
  );
});
