import { memo, useState } from "react";
import { buildTrainerSpriteUrl } from "../hooks/sprite-url.ts";

export interface TrainerSpriteProps {
  readonly trainerSlug: string;
  readonly trainerName: string;
  readonly size?: number;
  readonly className?: string;
}

export const TrainerSprite = memo(function TrainerSprite({
  trainerSlug,
  trainerName,
  size = 24,
  className = "",
}: TrainerSpriteProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = buildTrainerSpriteUrl(trainerSlug);

  if (!src || failedSrc === src) {
    return (
      <span
        role="img"
        aria-label={trainerName}
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center rounded-full bg-surface-2 text-[9px] font-semibold text-fg-muted select-none ${className}`}
      >
        {trainerName.slice(0, 2).toUpperCase()}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={trainerName}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailedSrc(src)}
      className={`shrink-0 object-contain [image-rendering:pixelated] select-none ${className}`}
      style={{ width: size, height: size }}
    />
  );
});
