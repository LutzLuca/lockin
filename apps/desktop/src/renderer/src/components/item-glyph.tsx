import type { BagPocketId } from "@lockin/domain";
import { Cherry, Disc3, FlaskConical, Package, Shield, Sparkles } from "lucide-react";
import { PokeBallGlyph } from "./pokeball-glyph.tsx";
import { cn } from "./ui/cn.ts";

export function formatGameName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  // Only normalize ALL-CAPS strings from Gen 3/4 ROM tables; leave mixed-case labels untouched.
  const lettersOnly = trimmed.replace(/[^a-zA-ZäöüÄÖÜß]/g, "");
  if (lettersOnly.length < 2 || lettersOnly !== lettersOnly.toUpperCase()) {
    return trimmed;
  }
  return trimmed.replace(/[A-Za-zÄÖÜäöüß]+/g, (word) => {
    if (/^(TM|HM|VM|KP|AP|EP|LP|SP|X)$/i.test(word)) {
      return word.toUpperCase();
    }
    const first = word.charAt(0).toUpperCase();
    const rest = word.slice(1).toLowerCase();
    return `${first}${rest}`;
  });
}

export function ItemGlyph({
  pocket,
  name = "",
  size = 15,
  className,
}: {
  readonly pocket?: BagPocketId | null | undefined;
  readonly name?: string | undefined;
  readonly size?: number;
  readonly className?: string;
}) {
  const lower = name.toLowerCase();
  if (pocket === "pokeballs" || lower.includes("ball")) {
    return <PokeBallGlyph variant="catchable" size={size} className={className} />;
  }
  if (pocket === "tms" || /^(tm|hm|vm)\d/i.test(name.trim())) {
    return (
      <Disc3
        style={{ width: size, height: size }}
        className={cn("shrink-0 text-info", className)}
      />
    );
  }
  if (pocket === "berries" || lower.includes("beere") || lower.includes("berry")) {
    return (
      <Cherry style={{ width: size, height: size }} className={cn("shrink-0 text-ok", className)} />
    );
  }
  if (lower.includes("bonbon") || lower.includes("candy")) {
    return (
      <Sparkles
        style={{ width: size, height: size }}
        className={cn("shrink-0 text-shiny", className)}
      />
    );
  }
  if (lower.includes("schutz") || lower.includes("repel")) {
    return (
      <Shield
        style={{ width: size, height: size }}
        className={cn("shrink-0 text-info", className)}
      />
    );
  }
  if (
    pocket === "medicine" ||
    lower.includes("trank") ||
    lower.includes("potion") ||
    lower.includes("genesung") ||
    lower.includes("heiler") ||
    lower.includes("elixier") ||
    lower.includes("ether")
  ) {
    return (
      <FlaskConical
        style={{ width: size, height: size }}
        className={cn("shrink-0 text-ok-fg", className)}
      />
    );
  }
  return (
    <Package
      style={{ width: size, height: size }}
      className={cn("shrink-0 text-fg-muted", className)}
    />
  );
}
