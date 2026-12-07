import { cn } from "./ui/cn.ts";

export type PokeBallGlyphVariant = "catchable" | "shiny" | "dupes" | "blocked" | "open" | "caught";

export function PokeBallGlyph({
  variant,
  size = 18,
  className,
  title,
}: {
  readonly variant: PokeBallGlyphVariant;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
  readonly title?: string | undefined;
}) {
  if (variant === "open") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 20 20"
        fill="none"
        aria-hidden={title ? undefined : true}
        aria-label={title}
        className={cn("shrink-0 text-fg-muted", className)}
      >
        <circle cx="10" cy="10" r="7.5" stroke="currentColor" strokeWidth="1.5" />
        <path d="M2.5 10h4.75M12.75 10h4.75" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="10" cy="10" r="2.25" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  }

  const topFill =
    variant === "catchable" || variant === "caught"
      ? "#d6454d"
      : variant === "shiny"
        ? "#e6b84c"
        : variant === "dupes"
          ? "#c78d32"
          : "#565c68";

  const bottomFill = variant === "blocked" ? "#2e3138" : "#e8ebf0";
  const ringStroke = variant === "blocked" ? "#454a54" : "#141519";

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden={title ? undefined : true}
      aria-label={title}
      className={cn("shrink-0", className)}
    >
      <path d="M2.5 10a7.5 7.5 0 0 1 15 0H2.5Z" fill={topFill} />
      <path d="M17.5 10a7.5 7.5 0 0 1-15 0h15Z" fill={bottomFill} />
      <path d="M2.5 10h15" stroke={ringStroke} strokeWidth="2.2" />
      <circle cx="10" cy="10" r="7.5" stroke={ringStroke} strokeWidth="1.5" />
      <circle cx="10" cy="10" r="2.9" fill={bottomFill} stroke={ringStroke} strokeWidth="1.6" />
      <circle
        cx="10"
        cy="10"
        r="1.15"
        fill={variant === "shiny" ? "#e6b84c" : variant === "blocked" ? "#565c68" : "#1b1d22"}
      />
      {variant === "blocked" && (
        <path d="M3.25 16.75 16.75 3.25" stroke="#e45668" strokeWidth="2" strokeLinecap="round" />
      )}
    </svg>
  );
}
