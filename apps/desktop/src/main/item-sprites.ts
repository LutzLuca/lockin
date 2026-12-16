// Canonical Gen 3–5 item ID -> PokeAPI item sprite slug tables.
// TMs and HMs resolve dynamically to type-colored 30x30 disc sprites via ROM tmHmMoves.

const MOVE_TYPES = [
  "normal",
  "fighting",
  "flying",
  "poison",
  "ground",
  "rock",
  "bug",
  "ghost",
  "steel",
  "fire",
  "water",
  "grass",
  "electric",
  "psychic",
  "ice",
  "dragon",
  "dark",
] as const;

const HM_TYPE_SPRITES: Readonly<Partial<Record<(typeof MOVE_TYPES)[number], string>>> = {
  normal: "hm-normal",
  flying: "hm-flying",
  water: "hm-water",
  fighting: "hm-fighting",
};

// Hex-like index into MOVE_TYPES for moves 0..467 (0..9, a..g) using Gen 3/4 move types.
const GEN1_TO_4_MOVE_TYPE_INDEX =
  "00100009ec000000220200b010114000000000003660g000000399eaaaeedae02211110bbb0bb3" +
  "bbb6f9cccc54443ddddd00d700000007a0dded00020073349aa0000dd010d306020a0b0d03a004" +
  "d50000000001g607907002b17e010g0034a4c070e140f5b005000c680000000009416f00g00881" +
  "0b001fa9gd0057d1ag000009egg9g01000cg0dd00b1d0110g09dd07g0a106dd2094eb00309a870" +
  "bg290568b0da67d14eab2e800fb12430cbadbf5ca8d2dd118da00220861ggggd0d0d3000ddg0bg" +
  "3dac91153ggab266ff5111b24g0g8ee7ce974dd8802dfc9bb53388505b206cba66650ffd09gb77";

function expandSpriteRanges(
  ranges: readonly (readonly [number, string])[],
): Readonly<Record<number, string>> {
  const out: Record<number, string> = {};
  for (const [startId, csv] of ranges) {
    const slugs = csv.split(",");
    for (let i = 0; i < slugs.length; i += 1) {
      const slug = slugs[i];
      if (slug) out[startId + i] = slug;
    }
  }
  return out;
}

const GEN3_ITEM_SPRITES = expandSpriteRanges([
  [
    1,
    [
      "master-ball,ultra-ball,great-ball,poke-ball,safari-ball,net-ball,dive-ball",
      "nest-ball,repeat-ball,timer-ball,luxury-ball,premier-ball,potion,antidote",
      "burn-heal,ice-heal,awakening,paralyze-heal,full-restore,max-potion",
      "hyper-potion,super-potion,full-heal,revive,max-revive,fresh-water,soda-pop",
      "lemonade,moomoo-milk,energy-powder,energy-root,heal-powder,revival-herb",
      "ether,max-ether,elixir,max-elixir,lava-cookie,blue-flute,yellow-flute",
      "red-flute,black-flute,white-flute,berry-juice,sacred-ash,shoal-salt",
      "shoal-shell,red-shard,blue-shard,yellow-shard,green-shard",
    ].join(","),
  ],
  [63, "hp-up,protein,iron,carbos,calcium,rare-candy,pp-up,zinc,pp-max"],
  [
    73,
    [
      "guard-spec,dire-hit,x-attack,x-defense,x-speed,x-accuracy,x-sp-atk,poke-doll",
      "fluffy-tail",
    ].join(","),
  ],
  [83, "super-repel,max-repel,escape-rope,repel"],
  [93, "sun-stone,moon-stone,fire-stone,thunder-stone,water-stone,leaf-stone"],
  [103, "tiny-mushroom,big-mushroom"],
  [106, "pearl,big-pearl,stardust,star-piece,nugget,heart-scale"],
  [
    121,
    [
      "orange-mail,harbor-mail,glitter-mail,mech-mail,wood-mail,wave-mail,bead-mail",
      "shadow-mail,tropic-mail,dream-mail,fab-mail,retro-mail,cheri-berry",
      "chesto-berry,pecha-berry,rawst-berry,aspear-berry,leppa-berry,oran-berry",
      "persim-berry,lum-berry,sitrus-berry,figy-berry,wiki-berry,mago-berry",
      "aguav-berry,iapapa-berry,razz-berry,bluk-berry,nanab-berry,wepear-berry",
      "pinap-berry,pomeg-berry,kelpsy-berry,qualot-berry,hondew-berry,grepa-berry",
      "tamato-berry,cornn-berry,magost-berry,rabuta-berry,nomel-berry,spelon-berry",
      "pamtre-berry,watmel-berry,durin-berry,belue-berry,liechi-berry,ganlon-berry",
      "salac-berry,petaya-berry,apicot-berry,lansat-berry,starf-berry,enigma-berry",
    ].join(","),
  ],
  [
    179,
    [
      "bright-powder,white-herb,macho-brace,exp-share,quick-claw,soothe-bell",
      "mental-herb,choice-band,kings-rock,silver-powder,amulet-coin,cleanse-tag",
      "soul-dew,deep-sea-tooth,deep-sea-scale,smoke-ball,everstone,focus-band",
      "lucky-egg,scope-lens,metal-coat,leftovers,dragon-scale,light-ball,soft-sand",
      "hard-stone,miracle-seed,black-glasses,black-belt,magnet,mystic-water",
      "sharp-beak,poison-barb,never-melt-ice,spell-tag,twisted-spoon,charcoal",
      "dragon-fang,silk-scarf,up-grade,shell-bell,sea-incense,lax-incense",
      "lucky-punch,metal-powder,thick-club,stick",
    ].join(","),
  ],
  [
    254,
    [
      "red-scarf,blue-scarf,pink-scarf,green-scarf,yellow-scarf,mach-bike,coin-case",
      "dowsing-machine,old-rod,good-rod,super-rod,ss-ticket,contest-pass",
    ].join(","),
  ],
  [268, "wailmer-pail,devon-goods,soot-sack"],
  [
    272,
    [
      "acro-bike,pokeblock-case,letter,eon-ticket,red-orb,blue-orb,scanner",
      "go-goggles,meteorite,rm-1-key,rm-2-key,rm-4-key,rm-6-key,storage-key",
      "root-fossil,claw-fossil,devon-scope",
    ].join(","),
  ],
  [
    349,
    [
      "parcel,poke-flute,secret-key,bike-voucher,gold-teeth,old-amber,card-key",
      "lift-key,helix-fossil,dome-fossil,silph-scope,bicycle,town-map,vs-seeker",
      "fame-checker,tm-case,berry-pouch,teachy-tv,tri-pass,rainbow-pass,tea",
      "mysticticket,auroraticket,powder-jar,ruby,sapphire",
    ].join(","),
  ],
]);

const GEN4_ITEM_SPRITES = expandSpriteRanges([
  [
    1,
    [
      "master-ball,ultra-ball,great-ball,poke-ball,safari-ball,net-ball,dive-ball",
      "nest-ball,repeat-ball,timer-ball,luxury-ball,premier-ball,dusk-ball",
      "heal-ball,quick-ball,cherish-ball,potion,antidote,burn-heal,ice-heal",
      "awakening,paralyze-heal,full-restore,max-potion,hyper-potion,super-potion",
      "full-heal,revive,max-revive,fresh-water,soda-pop,lemonade,moomoo-milk",
      "energy-powder,energy-root,heal-powder,revival-herb,ether,max-ether,elixir",
      "max-elixir,lava-cookie,berry-juice,sacred-ash,hp-up,protein,iron,carbos",
      "calcium,rare-candy,pp-up,zinc,pp-max,old-gateau,guard-spec,dire-hit,x-attack",
      "x-defense,x-speed,x-accuracy,x-sp-atk,x-sp-def,poke-doll,fluffy-tail",
      "blue-flute,yellow-flute,red-flute,black-flute,white-flute,shoal-salt",
      "shoal-shell,red-shard,blue-shard,yellow-shard,green-shard,super-repel",
      "max-repel,escape-rope,repel,sun-stone,moon-stone,fire-stone,thunder-stone",
      "water-stone,leaf-stone,tiny-mushroom,big-mushroom,pearl,big-pearl,stardust",
      "star-piece,nugget,heart-scale,honey,growth-mulch,damp-mulch,stable-mulch",
      "gooey-mulch,root-fossil,claw-fossil,helix-fossil,dome-fossil,old-amber",
      "armor-fossil,skull-fossil,rare-bone,shiny-stone,dusk-stone,dawn-stone",
      "oval-stone,odd-keystone,griseous-orb",
    ].join(","),
  ],
  [
    135,
    [
      "adamant-orb,lustrous-orb,grass-mail,flame-mail,bubble-mail,bloom-mail",
      "tunnel-mail,steel-mail,heart-mail,snow-mail,space-mail,air-mail,mosaic-mail",
      "brick-mail,cheri-berry,chesto-berry,pecha-berry,rawst-berry,aspear-berry",
      "leppa-berry,oran-berry,persim-berry,lum-berry,sitrus-berry,figy-berry",
      "wiki-berry,mago-berry,aguav-berry,iapapa-berry,razz-berry,bluk-berry",
      "nanab-berry,wepear-berry,pinap-berry,pomeg-berry,kelpsy-berry,qualot-berry",
      "hondew-berry,grepa-berry,tamato-berry,cornn-berry,magost-berry,rabuta-berry",
      "nomel-berry,spelon-berry,pamtre-berry,watmel-berry,durin-berry,belue-berry",
      "occa-berry,passho-berry,wacan-berry,rindo-berry,yache-berry,chople-berry",
      "kebia-berry,shuca-berry,coba-berry,payapa-berry,tanga-berry,charti-berry",
      "kasib-berry,haban-berry,colbur-berry,babiri-berry,chilan-berry,liechi-berry",
      "ganlon-berry,salac-berry,petaya-berry,apicot-berry,lansat-berry,starf-berry",
      "enigma-berry,micle-berry,custap-berry,jaboca-berry,rowap-berry,bright-powder",
      "white-herb,macho-brace,exp-share,quick-claw,soothe-bell,mental-herb",
      "choice-band,kings-rock,silver-powder,amulet-coin,cleanse-tag,soul-dew",
      "deep-sea-tooth,deep-sea-scale,smoke-ball,everstone,focus-band,lucky-egg",
      "scope-lens,metal-coat,leftovers,dragon-scale,light-ball,soft-sand,hard-stone",
      "miracle-seed,black-glasses,black-belt,magnet,mystic-water,sharp-beak",
      "poison-barb,never-melt-ice,spell-tag,twisted-spoon,charcoal,dragon-fang",
      "silk-scarf,up-grade,shell-bell,sea-incense,lax-incense,lucky-punch",
      "metal-powder,thick-club,stick,red-scarf,blue-scarf,pink-scarf,green-scarf",
      "yellow-scarf,wide-lens,muscle-band,wise-glasses,expert-belt,light-clay",
      "life-orb,power-herb,toxic-orb,flame-orb,quick-powder,focus-sash,zoom-lens",
      "metronome,iron-ball,lagging-tail,destiny-knot,black-sludge,icy-rock",
      "smooth-rock,heat-rock,damp-rock,grip-claw,choice-scarf,sticky-barb",
      "power-bracer,power-belt,power-lens,power-band,power-anklet,power-weight",
      "shed-shell,big-root,choice-specs,flame-plate,splash-plate,zap-plate",
      "meadow-plate,icicle-plate,fist-plate,toxic-plate,earth-plate,sky-plate",
      "mind-plate,insect-plate,stone-plate,spooky-plate,draco-plate,dread-plate",
      "iron-plate,odd-incense,rock-incense,full-incense,wave-incense,rose-incense",
      "luck-incense,pure-incense,protector,electirizer,magmarizer,dubious-disc",
      "reaper-cloth,razor-claw,razor-fang",
    ].join(","),
  ],
  [
    428,
    [
      "explorer-kit,loot-sack,rule-book,poke-radar,point-card,journal,seal-case",
      "fashion-case,seal-bag,pal-pad,works-key,old-charm,galactic-key,red-chain",
      "town-map,vs-seeker,coin-case,old-rod,good-rod,super-rod,sprayduck",
      "poffin-case,bicycle,suite-key,oaks-letter,lunar-wing,member-card,azure-flute",
      "ss-ticket,contest-pass,magma-stone,parcel,coupon-1,coupon-2,coupon-3",
      "storage-key,secret-potion,vs-recorder,gracidea,secret-key,apricorn-box",
      "unown-report,berry-pots,dowsing-machine,blue-card,slowpoke-tail,clear-bell",
      "card-key,basement-key,squirt-bottle,red-scale,lost-item,pass,machine-part",
      "silver-wing,rainbow-wing,mystery-egg,red-apricorn,yellow-apricorn",
      "blue-apricorn,green-apricorn,pink-apricorn,white-apricorn,black-apricorn",
      "fast-ball,level-ball,lure-ball,heavy-ball,love-ball,friend-ball,moon-ball",
      "sport-ball,park-ball,photo-album,gb-sounds,tidal-bell,rage-candy-bar",
      "data-card-01,data-card-02,data-card-03,data-card-04,data-card-05",
      "data-card-06,data-card-07,data-card-08,data-card-09,data-card-10",
      "data-card-11,data-card-12,data-card-13,data-card-14,data-card-15",
      "data-card-16,data-card-17,data-card-18,data-card-19,data-card-20",
      "data-card-21,data-card-22,data-card-23,data-card-24,data-card-25",
      "data-card-26,data-card-27,jade-orb,lock-capsule,red-orb,blue-orb",
      "enigma-stone",
    ].join(","),
  ],
]);

function resolveMoveType(moveId: number | undefined): (typeof MOVE_TYPES)[number] {
  if (moveId === undefined || moveId < 1 || moveId >= GEN1_TO_4_MOVE_TYPE_INDEX.length) {
    return "normal";
  }
  const ch = GEN1_TO_4_MOVE_TYPE_INDEX.charAt(moveId);
  const idx = Number.parseInt(ch, 17);
  return MOVE_TYPES[idx] ?? "normal";
}

export function resolveGen3ItemSpriteSlug(itemId: number, tmMoveId?: number): string | null {
  if (itemId >= 289 && itemId <= 338) {
    return `tm-${resolveMoveType(tmMoveId)}`;
  }
  if (itemId >= 339 && itemId <= 346) {
    return HM_TYPE_SPRITES[resolveMoveType(tmMoveId)] ?? "hm-normal";
  }
  return GEN3_ITEM_SPRITES[itemId] ?? null;
}

export function resolveGen4ItemSpriteSlug(itemId: number, tmMoveId?: number): string | null {
  if (itemId >= 328 && itemId <= 419) {
    return `tm-${resolveMoveType(tmMoveId)}`;
  }
  if (itemId >= 420 && itemId <= 427) {
    return HM_TYPE_SPRITES[resolveMoveType(tmMoveId)] ?? "hm-normal";
  }
  return GEN4_ITEM_SPRITES[itemId] ?? null;
}

const GEN5_ITEM_SPRITES = expandSpriteRanges([
  [116, "douse-drive,shock-drive,burn-drive,chill-drive"],
  [134, "sweet-heart"],
  [
    537,
    [
      "prism-scale,eviolite,float-stone,rocky-helmet,air-balloon,red-card,ring-target,binding-band",
      "absorb-bulb,cell-battery,eject-button,fire-gem,water-gem,electric-gem,grass-gem,ice-gem",
      "fighting-gem,poison-gem,ground-gem,flying-gem,psychic-gem,bug-gem,rock-gem,ghost-gem",
      "dragon-gem,dark-gem,steel-gem,normal-gem,health-wing,muscle-wing,resist-wing,genius-wing",
      "clever-wing,swift-wing,pretty-wing,cover-fossil,plume-fossil",
    ].join(","),
  ],
  [575, "pass-orb,dream-ball,poke-toy"],
  [
    580,
    [
      "balm-mushroom,big-nugget,pearl-string,comet-shard,relic-copper,relic-silver,relic-gold",
      "relic-vase,relic-band,relic-statue,relic-crown,casteliacone",
    ].join(","),
  ],
]);

export function resolveGen5ItemSpriteSlug(
  itemId: number,
  moveId?: number,
  typeId?: number,
): string | null {
  const type = (typeId === undefined ? undefined : MOVE_TYPES[typeId]) ?? resolveMoveType(moveId);
  if ((itemId >= 328 && itemId <= 419) || (itemId >= 618 && itemId <= 620)) return "tm-" + type;
  if (itemId >= 420 && itemId <= 425) return HM_TYPE_SPRITES[type] ?? "hm-normal";
  return GEN5_ITEM_SPRITES[itemId] ?? GEN4_ITEM_SPRITES[itemId] ?? null;
}

export const ALLOWED_ITEM_SPRITES: ReadonlySet<string> = new Set<string>([
  ...Object.values(GEN3_ITEM_SPRITES),
  ...Object.values(GEN4_ITEM_SPRITES),
  ...Object.values(GEN5_ITEM_SPRITES),
  ...MOVE_TYPES.map((type) => `tm-${type}`),
  ...Object.values(HM_TYPE_SPRITES).filter((s): s is string => typeof s === "string"),
]);
