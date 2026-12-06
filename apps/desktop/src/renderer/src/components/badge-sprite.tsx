import { memo, useState } from "react";
import { buildBadgeSpriteUrl } from "../hooks/sprite-url.ts";

export interface BadgeSpriteProps {
  readonly badgeId: number;
  readonly badgeName: string;
  readonly size?: number;
  readonly className?: string;
}

export const BadgeSprite = memo(function BadgeSprite({
  badgeId,
  badgeName,
  size = 22,
  className = "",
}: BadgeSpriteProps) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = buildBadgeSpriteUrl(badgeId);

  if (!src || failedSrc === src) {
    return (
      <span
        role="img"
        aria-label={`${badgeName} Badge`}
        style={{ width: size, height: size }}
        className={`inline-flex shrink-0 items-center justify-center rounded-full bg-slate-800 text-[9px] font-semibold text-slate-300 select-none ${className}`}
      >
        {badgeName.slice(0, 2).toUpperCase()}
      </span>
    );
  }

  return (
    <img
      src={src}
      alt={`${badgeName} Badge`}
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailedSrc(src)}
      className={`shrink-0 object-contain select-none ${className}`}
      style={{ width: size, height: size }}
    />
  );
});
