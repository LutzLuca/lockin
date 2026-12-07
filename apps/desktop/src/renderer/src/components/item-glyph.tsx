import type { BagPocketId } from "@lockin/domain";
import { Cherry, Disc3, FlaskConical, Package, Shield, Sparkles } from "lucide-react";
import { useState } from "react";
import { buildItemSpriteUrl } from "../hooks/sprite-url.ts";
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

const ITEM_SPRITE_RULES: readonly (readonly [RegExp, string])[] = [
  [/^(?:hm|vm)\d/i, "hm-normal"],
  [/^tm\d/i, "tm-normal"],
  [/meister\s*ball|master\s*ball/i, "master-ball"],
  [/hyper\s*ball|ultra\s*ball/i, "ultra-ball"],
  [/super\s*ball|great\s*ball/i, "great-ball"],
  [/safari\s*ball/i, "safari-ball"],
  [/netz\s*ball|net\s*ball/i, "net-ball"],
  [/tauch\s*ball|dive\s*ball/i, "dive-ball"],
  [/nest\s*ball/i, "nest-ball"],
  [/wieder\s*ball|repeat\s*ball/i, "repeat-ball"],
  [/timer\s*ball/i, "timer-ball"],
  [/luxus\s*ball|luxury\s*ball/i, "luxury-ball"],
  [/premier\s*ball/i, "premier-ball"],
  [/finster\s*ball|dusk\s*ball/i, "dusk-ball"],
  [/heil\s*ball|heal\s*ball/i, "heal-ball"],
  [/flott\s*ball|quick\s*ball/i, "quick-ball"],
  [/jubel\s*ball|cherish\s*ball/i, "cherish-ball"],
  [/pok[eé]\s*ball/i, "poke-ball"],
  [/sonderbonbon|rare\s*candy/i, "rare-candy"],
  [/top-?schutz|max\s*repel/i, "max-repel"],
  [/super\s*schutz|super\s*repel/i, "super-repel"],
  [/schutz|repel/i, "repel"],
  [/top-?genesung|full\s*restore/i, "full-restore"],
  [/top-?trank|max\s*potion/i, "max-potion"],
  [/hyper\s*trank|hyper\s*potion/i, "hyper-potion"],
  [/super\s*trank|super\s*potion/i, "super-potion"],
  [/trank|potion/i, "potion"],
  [/hyperheiler|full\s*heal/i, "full-heal"],
  [/gegengift|antidote/i, "antidote"],
  [/feuerheiler|burn\s*heal/i, "burn-heal"],
  [/eisheiler|ice\s*heal/i, "ice-heal"],
  [/aufwecker|awakening/i, "awakening"],
  [/para-?heiler|paralyze?\s*heal/i, "paralyze-heal"],
  [/top-?beleber|max\s*revive/i, "max-revive"],
  [/beleber|revive/i, "revive"],
  [/top-?elixier|max\s*elixir/i, "max-elixir"],
  [/elixier|elixir/i, "elixir"],
  [/top-?[äa]ther|max\s*ether/i, "max-ether"],
  [/[äa]ther|ether/i, "ether"],
  [/x-?angriff|x\s*attack/i, "x-attack"],
  [/x-?abwehr|x\s*defen[cs]e|x\s*defend/i, "x-defense"],
  [/x-?tempo|x\s*speed/i, "x-speed"],
  [/x-?sp\.?\s*ver|x\s*sp\.?\s*def/i, "x-sp-def"],
  [/x-?spezial|x\s*special|x\s*sp\.?\s*atk/i, "x-sp-atk"],
  [/x-?treffer|x\s*accuracy/i, "x-accuracy"],
  [/angriffplus|dire\s*hit/i, "dire-hit"],
  [/megablock|guard\s*spec/i, "guard-spec"],
  [/tsitrubeere|sitrus\s*berry/i, "sitrus-berry"],
  [/sinelbeere|oran\s*berry/i, "oran-berry"],
];

const POCKET_DEFAULT_SPRITE: Readonly<Record<BagPocketId, string | null>> = {
  pokeballs: "poke-ball",
  tms: "tm-normal",
  hms: "hm-normal",
  berries: "oran-berry",
  medicine: "potion",
  battle_items: "x-attack",
  items: null,
};

export function resolveItemSpriteSlug({
  spriteSlug,
  pocket,
  name = "",
}: {
  readonly spriteSlug?: string | null | undefined;
  readonly pocket?: BagPocketId | null | undefined;
  readonly name?: string | undefined;
}): string | null {
  if (spriteSlug && spriteSlug.trim().length > 0) {
    return spriteSlug.trim();
  }
  const trimmed = name.trim();
  if (trimmed.length > 0) {
    for (const [pattern, slug] of ITEM_SPRITE_RULES) {
      if (pattern.test(trimmed)) {
        return slug;
      }
    }
    const lower = trimmed.toLowerCase();
    if (lower.includes("beere") || lower.includes("berry")) return "oran-berry";
  }

  return pocket ? POCKET_DEFAULT_SPRITE[pocket] : null;
}

function ItemFallbackGlyph({
  pocket,
  name = "",
  size = 15,
  className,
}: {
  readonly pocket?: BagPocketId | null | undefined;
  readonly name?: string | undefined;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}) {
  const lower = name.toLowerCase();
  if (pocket === "pokeballs" || lower.includes("ball")) {
    return <PokeBallGlyph variant="catchable" size={size} className={className} />;
  }
  if (pocket === "tms" || pocket === "hms" || /^(tm|hm|vm)\d/i.test(name.trim())) {
    return (
      <Disc3
        style={{ width: size, height: size }}
        className={cn(
          "shrink-0",
          pocket === "hms" || /^(hm|vm)\d/i.test(name.trim()) ? "text-shiny" : "text-info",
          className,
        )}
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

export function ItemGlyph({
  spriteSlug,
  pocket,
  name = "",
  size = 24,
  className,
}: {
  readonly spriteSlug?: string | null | undefined;
  readonly pocket?: BagPocketId | null | undefined;
  readonly name?: string | undefined;
  readonly size?: number | undefined;
  readonly className?: string | undefined;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const slug = resolveItemSpriteSlug({ spriteSlug, pocket, name });
  const src = slug ? buildItemSpriteUrl(slug) : null;

  if (!src || failedSrc === src) {
    const fallbackSize = Math.min(size, 16);
    return (
      <span
        style={{ width: size, height: size }}
        className="inline-flex shrink-0 items-center justify-center"
      >
        <ItemFallbackGlyph pocket={pocket} name={name} size={fallbackSize} className={className} />
      </span>
    );
  }

  return (
    <img
      src={src}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailedSrc(src)}
      style={{ width: size, height: size }}
      className={cn("shrink-0 object-contain select-none", className)}
    />
  );
}
