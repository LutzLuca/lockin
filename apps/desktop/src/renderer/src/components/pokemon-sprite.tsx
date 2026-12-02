import type { GameId, SpriteStyle } from "@lockin/domain";
import { memo, useEffect, useState } from "react";
import { buildPokemonSpriteUrl, type PokemonSpriteMode } from "../hooks/sprite-url.ts";

const MAX_AUTO_RETRIES = 2;
const RETRY_DELAY_MS = 35_000;

function PixelEggGraphic({ size }: { readonly size: number }) {
  const glyphSize = Math.max(20, Math.min(48, Math.round(size * 0.65)));
  return (
    <svg
      width={glyphSize}
      height={glyphSize}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ imageRendering: "pixelated" }}
    >
      <path
        fill="#334155"
        d="M6 1h4v1h2v2h1v3h1v4h-1v2h-1v1h-2v1H6v-1H4v-1H3v-2H2V7h1V4h1V2h2V1z"
      />
      <path fill="#f8fafc" d="M6 2h4v1h1v2h1v2h1v4h-1v2h-2v1H6v-1H4v-2H3V7h1V5h1V3h1V2z" />
      <path fill="#cbd5e1" d="M10 3h1v2h1v6h-1v2H9v-1h1v-2h1V5h-1V3z" />
      <rect x="5" y="5" width="2" height="2" fill="#22c55e" />
      <rect x="9" y="8" width="2" height="2" fill="#22c55e" />
      <rect x="5" y="10" width="2" height="2" fill="#86efac" />
    </svg>
  );
}

export interface PokemonSpriteProps {
  readonly speciesId: number;
  readonly speciesName?: string | undefined;
  readonly isShiny?: boolean | undefined;
  readonly isEgg?: boolean | undefined;
  readonly mode?: PokemonSpriteMode | undefined;
  readonly spriteStyle?: SpriteStyle | undefined;
  readonly gameId?: GameId | null | undefined;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}

/**
 * Pixel-accurate Pokémon sprite stage.
 * Renders trimmed/fixed-canvas pixel art with `image-rendering: pixelated` at natural proportions
 * (never upscaling small sprites unevenly into stretched blobs) and recovers cleanly after reconnect.
 */
export const PokemonSprite = memo(function PokemonSprite({
  speciesId,
  speciesName,
  isShiny = false,
  isEgg = false,
  mode = "static",
  spriteStyle = "gen5-animated",
  gameId = null,
  size = 64,
  className = "",
}: PokemonSpriteProps) {
  const [failureState, setFailureState] = useState<{
    readonly src: string;
    readonly failed: boolean;
    readonly retryCount: number;
  } | null>(null);

  const src = isEgg
    ? null
    : buildPokemonSpriteUrl({
        speciesId,
        isShiny,
        mode,
        spriteStyle,
        gameId,
      });

  const isFailed = Boolean(src && failureState?.src === src && failureState.failed);
  const retryCount = src && failureState?.src === src ? failureState.retryCount : 0;

  useEffect(() => {
    if (!isFailed || !src || retryCount >= MAX_AUTO_RETRIES) return undefined;
    const triggerRetry = () => {
      setFailureState((prev) =>
        prev && prev.src === src && prev.failed
          ? { src, failed: false, retryCount: prev.retryCount + 1 }
          : prev,
      );
    };
    window.addEventListener("online", triggerRetry);
    const timer = setTimeout(triggerRetry, RETRY_DELAY_MS);
    return () => {
      window.removeEventListener("online", triggerRetry);
      clearTimeout(timer);
    };
  }, [isFailed, retryCount, src]);

  if (isEgg) {
    return (
      <div
        role="img"
        aria-label="Pokémon Egg"
        style={{ width: size, height: size }}
        className={`flex shrink-0 items-center justify-center select-none ${className}`}
      >
        <PixelEggGraphic size={size} />
      </div>
    );
  }

  if (!src || isFailed) {
    const label = speciesName?.trim()
      ? speciesName.trim().slice(0, 3).toUpperCase()
      : `#${speciesId}`;
    return (
      <div
        role="img"
        aria-label={speciesName ?? `Pokémon #${speciesId}`}
        style={{ width: size, height: size }}
        className={`flex shrink-0 items-center justify-center rounded bg-slate-900/70 font-mono text-[10px] font-semibold text-slate-400 select-none ${className}`}
      >
        {label}
      </div>
    );
  }

  return (
    <div
      style={{ width: size, height: size }}
      className={`flex shrink-0 items-center justify-center overflow-hidden select-none ${className}`}
    >
      <img
        key={`${src}#${retryCount}`}
        src={src}
        alt={speciesName ?? `Pokémon #${speciesId}`}
        loading="lazy"
        decoding="async"
        draggable={false}
        onError={() =>
          setFailureState((prev) => ({
            src,
            failed: true,
            retryCount: prev?.src === src ? prev.retryCount : 0,
          }))
        }
        style={{ imageRendering: "pixelated" }}
        className="max-h-full max-w-full"
      />
    </div>
  );
});
