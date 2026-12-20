import {
  getRomRandomizerCapabilities,
  hasMiscTweak,
  toggleMiscTweak,
  type MovesetsMod,
  type RandomizerCategoryId,
  type RandomizerSettings,
  type RandomizerSettingKey,
  type TMsMod,
  type TmCompatMod,
  type WildPokemonMod,
} from "@lockin/domain";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Input, Select } from "../../components/ui/input.tsx";
import {
  ModeSelect,
  type ModeOption,
  SettingSection,
  ToggleRow,
  ToggleSliderRow,
  ToggleStepperRow,
} from "../../components/settings/setting-controls.tsx";
import {
  EXP_CURVE_OPTIONS,
  MIN_CATCH_RATE_TIERS,
  MISC_TWEAK_LIST,
  isMiscTweakAvailableForGame,
} from "./randomizer-copy.ts";

export interface RandomizerSectionProps {
  readonly category: RandomizerCategoryId;
  readonly draft: RandomizerSettings;
  readonly gameId?: string | null;
  readonly supportsAttackBasedTmCompat?: boolean;
  readonly readOnly?: boolean;
  readonly onUpdate: <K extends keyof RandomizerSettings>(
    key: K,
    value: RandomizerSettings[K],
  ) => void;
  readonly onPatch: (patch: Partial<RandomizerSettings>) => void;
}

type ToggleSpec = readonly [
  key: RandomizerSettingKey<boolean>,
  label: string,
  description: string,
  opts?: {
    readonly badge?: string | undefined;
    readonly badgeTone?: "neutral" | "warn" | "info" | undefined;
    readonly note?: string | undefined;
    readonly show?: boolean | undefined;
  },
];

const GEN_POOL_CHOICES = [
  ["allowGen1", "Gen 1 (Kanto, #1-151)", 1],
  ["allowGen2", "Gen 2 (Johto, #152-251)", 2],
  ["allowGen3", "Gen 3 (Hoenn, #252-386)", 3],
  ["allowGen4", "Gen 4 (Sinnoh, #387-493)", 4],
  ["allowGen5", "Gen 5 (Unova, #494-649)", 5],
] as const;

const COMMON_COMPAT_OPTIONS: readonly ModeOption<
  "random_prefer_type" | "completely_random" | "full"
>[] = [
  [
    "random_prefer_type",
    "Prefer matching types",
    "Matching types have a 90% chance, Normal moves 50% and other moves 25%.",
  ],
  ["completely_random", "Equal chance", "Each Pokémon has a 50% chance of learning each move."],
];

const formatSignedPercent = (v: number): string => `${v > 0 ? "+" : ""}${v}%`;
const formatPercent = (v: number): string => `${v}%`;
const formatExtraMon = (v: number): string => `+${v} mon`;

export function RandomizerSectionContent({
  category,
  draft,
  gameId,
  supportsAttackBasedTmCompat = true,
  readOnly = false,
  onUpdate,
  onPatch,
}: RandomizerSectionProps) {
  const caps = getRomRandomizerCapabilities(gameId);
  const gen = caps.generation;
  const maxDexForGame = caps.maxCustomStarterDex;

  const toggle = ([key, label, description, opts]: ToggleSpec) => {
    if (opts?.show === false) return null;
    const isWarningOrInfo = opts?.badgeTone === "warn" || opts?.badgeTone === "info";
    return (
      <ToggleRow
        key={key}
        id={"rando-" + key}
        label={label}
        description={description}
        badge={isWarningOrInfo ? opts.badge : gen === null ? opts?.badge : undefined}
        {...(opts?.badgeTone ? { badgeTone: opts.badgeTone } : {})}
        note={opts?.note}
        checked={draft[key]}
        disabled={readOnly}
        onCheckedChange={(checked) => onUpdate(key, checked)}
      />
    );
  };

  const toggleGroup = (items: readonly ToggleSpec[], className = "space-y-4") => (
    <div className={className}>{items.map(toggle)}</div>
  );

  function mode<K extends RandomizerSettingKey<string>>(
    key: K,
    name: string,
    options: readonly ModeOption<RandomizerSettings[K]>[],
    onChange: (value: RandomizerSettings[K]) => void = (value) => onUpdate(key, value),
  ) {
    return (
      <ModeSelect
        name={name}
        value={draft[key]}
        options={options}
        readOnly={readOnly}
        onChange={onChange}
      />
    );
  }

  function slider(
    checkedKey: RandomizerSettingKey<boolean>,
    valueKey: RandomizerSettingKey<number>,
    label: string,
    description: string,
    min: number,
    max: number,
    formatValue: (v: number) => string,
    valueHint?: string,
  ) {
    return (
      <ToggleSliderRow
        id={"rando-" + checkedKey}
        label={label}
        description={description}
        checked={draft[checkedKey]}
        value={draft[valueKey]}
        min={min}
        max={max}
        formatValue={formatValue}
        valueHint={valueHint}
        disabled={readOnly}
        onCheckedChange={(v) => onUpdate(checkedKey, v)}
        onValueChange={(v) => onUpdate(valueKey, v)}
      />
    );
  }

  function stepper(
    valueKey: RandomizerSettingKey<number>,
    label: string,
    description: string,
    maxActive: number,
    formatActive: (v: number) => string,
  ) {
    return (
      <ToggleStepperRow
        id={"rando-" + valueKey}
        label={label}
        description={description}
        value={draft[valueKey] || null}
        maxActive={maxActive}
        formatActive={formatActive}
        disabled={readOnly}
        onChange={(v) => onUpdate(valueKey, v ?? 0)}
      />
    );
  }

  function genTargetToggle(
    checkedKey: "updateBaseStats" | "updateMoves",
    genKey: "updateBaseStatsToGeneration" | "updateMovesToGeneration",
    label: string,
    description: string,
    selectLabel: string,
    ariaLabel: string,
    choices: readonly number[],
  ) {
    const minChoice = choices[0] ?? 6;
    return (
      <div className="space-y-4">
        <ToggleRow
          id={"rando-" + checkedKey}
          label={label}
          description={description}
          checked={draft[checkedKey]}
          disabled={readOnly}
          onCheckedChange={(v) =>
            onPatch({
              [checkedKey]: v,
              [genKey]: draft[genKey] >= minChoice ? draft[genKey] : 6,
            })
          }
        />
        {draft[checkedKey] && (
          <div className="flex items-center justify-between gap-3 border-l-2 border-border pl-4">
            <span className="text-xs text-fg-muted">{selectLabel}</span>
            <Select
              aria-label={ariaLabel}
              disabled={readOnly}
              value={draft[genKey] || minChoice}
              onChange={(e) => onUpdate(genKey, Number(e.target.value))}
            >
              {choices.map((g) => (
                <option key={g} value={g}>
                  Generation {g}
                </option>
              ))}
            </Select>
          </div>
        )}
      </div>
    );
  }

  if (category === "general") {
    const gr = draft.genRestrictions;
    const setGenFlag = (key: keyof RandomizerSettings["genRestrictions"], checked: boolean) =>
      onUpdate("genRestrictions", { ...draft.genRestrictions, [key]: checked });

    return (
      <div className="space-y-5">
        <SettingSection title="Pokémon pool">
          {toggle([
            "limitPokemon",
            "Limit generations",
            "Choose which generations can appear in encounters, teams, starters and evolutions.",
          ])}

          {draft.limitPokemon && (
            <div className="space-y-4 border-l-2 border-border pl-4">
              <div className="flex flex-wrap gap-3">
                {GEN_POOL_CHOICES.filter(([, , gNum]) => gNum <= caps.maxSelectableGen).map(
                  ([key, label]) => (
                    <label
                      key={key}
                      className="flex cursor-pointer items-center gap-2 rounded border border-border bg-bg px-2.5 py-1.5 text-xs text-fg"
                    >
                      <Checkbox
                        checked={gr[key]}
                        disabled={readOnly}
                        onCheckedChange={(c) => setGenFlag(key, c === true)}
                      />
                      {label}
                    </label>
                  ),
                )}
              </div>

              <ToggleRow
                id="rando-gen-relatives"
                label="Include related Pokémon"
                description="Allow relatives from other generations. Choosing Gen 1 can also include Crobat and Steelix."
                checked={gr.allowEvolutionaryRelatives}
                disabled={readOnly}
                onCheckedChange={(v) => setGenFlag("allowEvolutionaryRelatives", v)}
              />
            </div>
          )}
        </SettingSection>

        <SettingSection title="Global options">
          {toggle([
            "banIrregularAltFormes",
            "Exclude battle and fusion forms",
            "Keep forms like Zen Darmanitan and fused Kyurem out of the pool.",
            { badge: "Gen 5+", show: caps.supportsBanIrregularAltFormes },
          ])}
          {toggle([
            "raceMode",
            "Race mode",
            "Don’t save a spoiler log. Requires random wild encounters or trainer teams.",
          ])}
        </SettingSection>
      </div>
    );
  }

  if (category === "traits") {
    const baseStatGenChoices = [6, 7, 8, 9].filter((g) => gen === null || g > gen);

    return (
      <div className="space-y-5">
        <SettingSection title="Base stats">
          {mode("baseStatisticsMod", "Stat distribution", [
            ["unchanged", "Original", "Keep each species’ original stats."],
            [
              "shuffle",
              "Shuffle",
              "Swap the six existing stats around. Attack could trade places with Speed.",
            ],
            [
              "random",
              "Redistribute",
              "Roll new values for all six stats while keeping the same total.",
            ],
          ])}

          {draft.baseStatisticsMod !== "unchanged" &&
            toggleGroup([
              [
                "baseStatsFollowEvolutions",
                "Keep stat patterns through evolution",
                "Evolutions inherit the same shuffle or proportions. A physical attacker keeps its focus on Attack.",
              ],
              [
                "assignEvoStatsRandomly",
                "Randomize stat gains",
                "Keep the original spread and distribute only the extra points gained on evolution.",
                { show: draft.baseStatisticsMod === "random" && draft.baseStatsFollowEvolutions },
              ],
            ])}

          {genTargetToggle(
            "updateBaseStats",
            "updateBaseStatsToGeneration",
            "Use updated base stats",
            "Use stat values from a later generation for existing Pokémon.",
            "Target generation for base stat values",
            "Target base stat generation",
            baseStatGenChoices,
          )}
        </SettingSection>

        <SettingSection title="Experience">
          {toggle([
            "standardizeExpCurves",
            "Share an EXP curve",
            "Level up at the same rate. This also gives random evolutions more possible targets.",
          ])}

          {draft.standardizeExpCurves && (
            <div className="space-y-4 border-l-2 border-border pl-4">
              {mode(
                "selectedExpCurve",
                "Shared growth rate",
                EXP_CURVE_OPTIONS.map((opt) => [opt.value, opt.label, opt.detail]),
              )}
              {mode("expCurveMod", "Who uses the shared curve?", [
                ["legendaries", "Non-Legendaries", "All Legendaries level up on the Slow curve."],
                [
                  "strong_legendaries",
                  "Except strong Legendaries",
                  "Only Legendaries with over 600 total base stats stay on the Slow curve.",
                ],
                ["all", "All Pokémon", "Every species needs the same amount of EXP to level up."],
              ])}
            </div>
          )}
        </SettingSection>

        <SettingSection title="Types">
          {mode("typesMod", "Type assignment", [
            ["unchanged", "Original", "Keep each species’ original types."],
            [
              "random_follow_evolutions",
              "By evolution line",
              "Related Pokémon share a type. Evolutions can gain a second type or branch off.",
            ],
            [
              "completely_random",
              "By species",
              "Each species gets its own types, so evolving can change both types.",
            ],
          ])}

          {draft.typesMod !== "unchanged" &&
            toggleGroup([
              ["dualTypeOnly", "Always assign two types", "Give each species two distinct types."],
            ])}
        </SettingSection>

        <SettingSection title="Abilities">
          {mode("abilitiesMod", "Ability assignment", [
            ["unchanged", "Original", "Keep each species’ original abilities."],
            [
              "randomize",
              "Random",
              "Roll new abilities for each species. Shedinja keeps Wonder Guard.",
            ],
          ])}

          {draft.abilitiesMod === "randomize" &&
            toggleGroup([
              [
                "abilitiesFollowEvolutions",
                "Keep abilities through evolution",
                "Evolutions without a branching path inherit the previous form’s abilities.",
              ],
              [
                "ensureTwoAbilities",
                "Give every species two abilities",
                "Each species gets two possible abilities, even if it originally had one.",
              ],
              [
                "weighDuplicateAbilitiesTogether",
                "Group equivalent abilities",
                "Count pairs like Huge Power and Pure Power once so their effect is no more common.",
              ],
              [
                "banTrappingAbilities",
                "Exclude trapping abilities",
                "Remove Arena Trap, Magnet Pull and Shadow Tag so they can’t prevent switches.",
              ],
              [
                "banNegativeAbilities",
                "Exclude harmful abilities",
                "Remove Truant, Slow Start, Defeatist, Klutz and Stall.",
              ],
              [
                "banBadAbilities",
                "Exclude low-impact abilities",
                "Skip abilities like Honey Gather. Doubles-only abilities also stay out unless double battles are enabled.",
              ],
              [
                "allowWonderGuard",
                "Allow Wonder Guard on any Pokémon",
                "Only super-effective attacks can hit. Some opponents may be nearly impossible to damage.",
                { badge: "Caution", badgeTone: "warn" },
              ],
            ])}
        </SettingSection>
      </div>
    );
  }

  if (category === "evolutions") {
    return (
      <div className="space-y-5">
        <SettingSection title="Evolution requirements">
          {toggleGroup([
            [
              "changeImpossibleEvolutions",
              "Allow solo evolutions",
              "Replace trades and other unavailable requirements with levels or items.",
            ],
            [
              "makeEvolutionsEasier",
              "Lower evolution requirements",
              "Cap middle stages at level 30 and final stages at 40. Friendship drops from 220 to 160.",
            ],
            [
              "removeTimeBasedEvolutions",
              "Evolve at any time",
              "Remove time limits. Split evolutions like Espeon and Umbreon use Sun and Moon Stones.",
            ],
          ])}
        </SettingSection>

        <SettingSection title="Evolution paths">
          {mode("evolutionsMod", "Evolution targets", [
            ["unchanged", "Original", "Each Pokémon evolves into its usual species."],
            [
              "random",
              "Random",
              "Change the evolved species while keeping the trigger. Targets share the same EXP curve.",
            ],
            [
              "random_every_level",
              "Every level",
              "Each level triggers a random evolution. Pokémon can evolve back into earlier forms.",
            ],
          ])}

          {draft.evolutionsMod !== "unchanged" &&
            toggleGroup([
              [
                "evosSimilarStrength",
                "Prefer similar strength",
                "Try to match the original evolution’s base stat total after applying type and stage rules.",
              ],
              [
                "evosSameTyping",
                "Share at least one type",
                "Prefers evolutions that share at least one type with the pre-evolution whenever possible.",
              ],
              [
                "evosMaxThreeStages",
                "Cap chains at 3 stages",
                "Prevents infinite or 4+ stage evolution chains so lines stay at most 3 stages long.",
                { show: draft.evolutionsMod === "random" },
              ],
              [
                "evosForceChange",
                "Guarantee different species",
                "Ensures no Pokémon rolls its original vanilla evolution.",
              ],
              [
                "evosAllowAltFormes",
                "Allow alternate forms as evolutions",
                "Allows Pokémon to evolve into alternate forms where supported.",
                { badge: "Gen 5+", show: caps.supportsEvoAltFormes },
              ],
            ])}
        </SettingSection>
      </div>
    );
  }

  if (category === "starters_statics") {
    const updateStarterSlot = (slotIdx: 0 | 1 | 2, rawValue: string) => {
      const parsed = Number.parseInt(rawValue, 10);
      const clamped = Number.isInteger(parsed) ? Math.min(maxDexForGame, Math.max(0, parsed)) : 0;
      const next: [number, number, number] = [
        draft.customStarters[0],
        draft.customStarters[1],
        draft.customStarters[2],
      ];
      next[slotIdx] = clamped;
      onUpdate("customStarters", next);
    };

    return (
      <div className="space-y-5">
        <SettingSection title="Starters">
          {mode("startersMod", "Starter choices", [
            ["unchanged", "Original", "Keep the game’s three starters."],
            [
              "random_with_two_evolutions",
              "Three-stage lines",
              "Offer three basic Pokémon that can each evolve twice.",
            ],
            [
              "completely_random",
              "Any species",
              "Pick three Pokémon from the allowed pool, including Legendaries.",
            ],
            [
              "custom",
              "By Pokédex number",
              "Enter a National Pokédex number for each starter. Use 0 for a random pick.",
            ],
          ])}

          {draft.startersMod === "custom" && (
            <div className="space-y-4 border-l-2 border-border pl-4">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {([0, 1, 2] as const).map((idx) => (
                  <div key={idx} className="space-y-1">
                    <label
                      htmlFor={`rando-custom-starter-${idx}`}
                      className="text-xs font-medium text-fg-muted"
                    >
                      Starter #{idx + 1} (Dex #)
                    </label>
                    <Input
                      id={`rando-custom-starter-${idx}`}
                      type="number"
                      min={0}
                      max={maxDexForGame}
                      disabled={readOnly}
                      value={draft.customStarters[idx]}
                      onChange={(e) => updateStarterSlot(idx, e.target.value)}
                      className="font-mono tabular-nums"
                    />
                    <div className="text-[11px] text-fg-subtle">
                      {draft.customStarters[idx] === 0
                        ? "Random"
                        : `National Dex #${draft.customStarters[idx]}`}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-fg-muted">
                Highest available number is #{maxDexForGame}.
                {caps.excludedFinalDexName &&
                  " PokeRandoZX replaces " + caps.excludedFinalDexName + " with a random pick."}
              </p>
            </div>
          )}

          {caps.supportsStarterHeldItems &&
            toggleGroup([
              [
                "randomizeStartersHeldItems",
                "Randomize starter items",
                "Give all three starters the same randomly chosen item.",
                {
                  badge: caps.starterHeldItemsNeedsV461
                    ? "Requires ZX v4.6.1+"
                    : gen === null
                      ? "Gen 3 / DPPt"
                      : undefined,
                  badgeTone: caps.starterHeldItemsNeedsV461 ? "info" : "neutral",
                },
              ],
              [
                "banBadRandomStarterHeldItems",
                "Exclude useless starter held items",
                "Removes mail, low-value berries, and junk items from the starter held-item pool.",
                { show: draft.randomizeStartersHeldItems },
              ],
            ])}
        </SettingSection>

        <SettingSection title="Static encounters">
          {mode("staticPokemonMod", "Gifts and fixed encounters", [
            [
              "unchanged",
              "Original",
              "Keep the original gifts, fossils, prizes and overworld encounters.",
            ],
            [
              "random_matching",
              "Match Legendary status",
              "Replace Legendaries with other Legendaries and regular Pokémon with other regular Pokémon.",
            ],
            [
              "similar_strength",
              "Similar strength",
              "Choose replacements with a similar base stat total.",
            ],
            [
              "completely_random",
              "Any species",
              "Any allowed species can appear, even a Legendary as a gift.",
            ],
          ])}

          <div className="space-y-4">
            {toggleGroup([
              [
                "limitMainGameLegendaries",
                "Limit story Legendary strength",
                "Cap the strength of replacements for mandatory Legendary battles.",
                { show: draft.staticPokemonMod === "similar_strength" },
              ],
              [
                "limit600",
                "Allow any replacement for strong Pokémon",
                "Skip strength matching for encounters with at least 600 total base stats.",
                { show: draft.staticPokemonMod === "similar_strength" },
              ],
              [
                "allowStaticAltFormes",
                "Allow alternate forms for statics",
                "Lets alternate forms appear in static, gift, and legendary encounters.",
                {
                  badge: "Gen 5+",
                  show: caps.supportsStaticAltFormes && draft.staticPokemonMod !== "unchanged",
                },
              ],
              [
                "correctStaticMusic",
                "Keep special battle music",
                "The replacement inherits the encounter theme, even when found in the wild in Gen 4 and 5.",
                {
                  badge: "Gen 4+",
                  show: caps.supportsStaticMusicFix && draft.staticPokemonMod !== "unchanged",
                },
              ],
            ])}

            {slider(
              "staticLevelModified",
              "staticLevelModifier",
              "Scale static encounter levels",
              "Raises or lowers the level of every static and overworld Pokémon by a percentage.",
              -50,
              50,
              formatSignedPercent,
            )}
          </div>
        </SettingSection>

        <SettingSection title="In-game trades">
          {mode("inGameTradesMod", "Pokémon in trades", [
            ["unchanged", "Original", "Keep both sides of each trade."],
            [
              "randomize_given",
              "Received only",
              "Traders ask for their usual Pokémon and give you a random one.",
            ],
            [
              "randomize_given_and_requested",
              "Both sides",
              "Randomize both the Pokémon requested and the one you receive.",
            ],
          ])}

          {draft.inGameTradesMod !== "unchanged" &&
            toggleGroup([
              [
                "randomizeInGameTradesNicknames",
                "Randomize nicknames",
                "Give traded Pokémon new random nicknames.",
              ],
              [
                "randomizeInGameTradesOTs",
                "Randomize original trainer",
                "Randomize the trade NPC's OT name and ID.",
              ],
              [
                "randomizeInGameTradesIVs",
                "Randomize IVs",
                "Roll fresh IVs instead of the trade's fixed IVs.",
              ],
              [
                "randomizeInGameTradesItems",
                "Randomize held items",
                "Attach a random held item to every traded Pokémon.",
              ],
            ])}
        </SettingSection>
      </div>
    );
  }

  if (category === "wild") {
    const isGlobalMapping = draft.wildPokemonMod === "global_mapping";
    const activeCatchTier =
      MIN_CATCH_RATE_TIERS.find((t) => t.level === draft.minimumCatchRateLevel) ??
      MIN_CATCH_RATE_TIERS[0];

    const handleWildModeChange = (next: WildPokemonMod) => {
      if (
        next === "global_mapping" &&
        (draft.wildPokemonRestrictionMod === "catch_em_all" ||
          draft.wildPokemonRestrictionMod === "type_theme_areas")
      ) {
        onPatch({ wildPokemonMod: next, wildPokemonRestrictionMod: "none" });
      } else {
        onUpdate("wildPokemonMod", next);
      }
    };

    const canBalanceShakingGrass =
      caps.supportsShakingGrass &&
      draft.wildPokemonMod === "random" &&
      draft.wildPokemonRestrictionMod === "similar_strength";

    return (
      <div className="space-y-5">
        <SettingSection title="Wild encounters">
          {mode(
            "wildPokemonMod",
            "Replace species",
            [
              ["unchanged", "Original", "Keep the usual Pokémon in grass, caves and water."],
              [
                "area_mapping",
                "Once per area",
                "Every Pidgey on Route 1 might become Mareep. On Route 2, Pidgey can become something else.",
              ],
              [
                "random",
                "Per encounter slot",
                "Pick each slot independently. Two Pidgey slots on one route can become different species.",
              ],
              [
                "global_mapping",
                "Once per game",
                "Use the same replacement everywhere. If Zubat becomes Trapinch, it changes in every cave.",
              ],
            ],
            handleWildModeChange,
          )}

          {draft.wildPokemonMod !== "unchanged" && (
            <div className="space-y-4">
              {mode("wildPokemonRestrictionMod", "Choose replacements", [
                ["none", "Any species", "Choose freely from the allowed generations."],
                [
                  "similar_strength",
                  "Similar strength",
                  "Match the original base stat total so early routes stay manageable.",
                ],
                [
                  "catch_em_all",
                  "Catch ’em all",
                  "Use every allowed species before repeating one.",
                  isGlobalMapping ? "Choose per area or per slot to use this rule." : undefined,
                ],
                [
                  "type_theme_areas",
                  "One type per area",
                  "Each area gets one type. All its wild Pokémon share that type.",
                  isGlobalMapping ? "Choose per area or per slot to use this rule." : undefined,
                ],
              ])}
              {toggleGroup([
                [
                  "blockWildLegendaries",
                  "Exclude Legendaries",
                  "Keep Legendary Pokémon out of random wild encounters.",
                ],
                [
                  "useTimeBasedEncounters",
                  "Vary encounters by time or season",
                  "Roll separate lists for each time of day in HeartGold and SoulSilver or each season in Gen 5.",
                  { badge: "HGSS / Gen 5", show: caps.supportsTimeBasedEncounters },
                ],
                [
                  "balanceShakingGrass",
                  "Balance rare encounters",
                  "Limit strong early encounters in shaking grass, dust clouds and rippling water.",
                  { badge: "Gen 5", show: canBalanceShakingGrass },
                ],
                [
                  "allowWildAltFormes",
                  "Include alternate forms",
                  "Different forms of a species can appear in the wild.",
                  { badge: "Gen 5+", show: caps.supportsWildAltFormes },
                ],
              ])}
            </div>
          )}
        </SettingSection>

        <SettingSection title="Catch rates and levels">
          {slider(
            "useMinimumCatchRate",
            "minimumCatchRateLevel",
            "Set a minimum catch rate",
            "Make hard catches like Beldum easier. Higher catch rates stay unchanged.",
            1,
            5,
            (v) => `Lv ${v}: ${MIN_CATCH_RATE_TIERS.find((t) => t.level === v)?.name ?? v}`,
            activeCatchTier?.summary,
          )}
          {slider(
            "wildLevelsModified",
            "wildLevelModifier",
            "Scale wild levels",
            "Raise or lower all wild Pokémon levels by the same percentage.",
            -50,
            50,
            formatSignedPercent,
          )}
        </SettingSection>

        <SettingSection title="Held items">
          {toggleGroup([
            [
              "randomizeWildPokemonHeldItems",
              "Randomize held items",
              "Change what wild Pokémon can carry when you catch them or use Thief.",
            ],
            [
              "banBadRandomWildPokemonHeldItems",
              "Exclude low-value items",
              "Remove mail, weak berries and other low-value items from the pool.",
              { show: draft.randomizeWildPokemonHeldItems },
            ],
          ])}
        </SettingSection>
      </div>
    );
  }

  if (category === "trainers") {
    const trainersRandomized = draft.trainersMod !== "unchanged";
    const canRivalCarryStarter =
      draft.evolutionsMod !== "random_every_level" &&
      (draft.startersMod !== "unchanged" || trainersRandomized);
    const anyTrainerHeldItems =
      draft.randomizeHeldItemsForBossTrainerPokemon ||
      draft.randomizeHeldItemsForImportantTrainerPokemon ||
      draft.randomizeHeldItemsForRegularTrainerPokemon;

    return (
      <div className="space-y-5">
        <SettingSection title="Trainer teams">
          {mode("trainersMod", "Team composition", [
            ["unchanged", "Original", "Keep each trainer’s original Pokémon."],
            ["random", "Random", "Choose a new species for each team slot."],
            [
              "distributed",
              "Even distribution",
              "Spread species evenly across all trainers to reduce repeats.",
            ],
            [
              "main_playthrough",
              "Even in main story",
              "Spread species evenly during the story and choose freely in the postgame.",
              caps.supportsMainPlaythroughTrainers ? undefined : "Only available in Gen 5.",
            ],
            [
              "type_themed",
              "Type-themed teams",
              "Each trainer specializes in one type. Gym trainers share their leader’s type.",
            ],
            [
              "type_themed_elite4_gyms",
              "Themed gyms & Elite Four",
              "Give gym and Elite Four teams a type theme. Other trainers get random teams.",
            ],
          ])}

          {canRivalCarryStarter &&
            toggleGroup([
              [
                "rivalCarriesStarterThroughout",
                "Rival keeps their starter",
                "Your rival brings the starter or its evolution to later battles.",
              ],
            ])}

          {trainersRandomized && (
            <div className="space-y-4">
              {toggleGroup([
                [
                  "trainersUsePokemonOfSimilarStrength",
                  "Match the original strength",
                  "Choose Pokémon with a similar base stat total to keep early fights manageable.",
                ],
                [
                  "trainersMatchTypingDistribution",
                  "Favor common types",
                  "Types with more species appear more often, reducing repeats.",
                  { show: draft.trainersMod === "type_themed" },
                ],
                [
                  "trainersBlockLegendaries",
                  "Exclude Legendaries from trainers",
                  "Prevents opponent trainers from rolling Legendary Pokémon.",
                ],
                [
                  "trainersBlockEarlyWonderGuard",
                  "Block early Wonder Guard",
                  "Exclude Pokémon with Wonder Guard below level 20.",
                ],
              ])}
              {stepper(
                "eliteFourUniquePokemonNumber",
                "Unique Pokémon for the Elite Four and Champion",
                "Reserve one or two ace species per member for the first League battles. Other trainers can’t use them.",
                2,
                (v) => `${v} unique`,
              )}
              {toggle([
                "allowTrainerAlternateFormes",
                "Allow alternate forms on trainers",
                "Lets trainers use alternate forms (such as Rotom appliances or Deoxys forms).",
                { badge: "Gen 4+", show: caps.supportsTrainerAltFormes },
              ])}
            </div>
          )}
        </SettingSection>

        <SettingSection title="Battle difficulty">
          {slider(
            "trainersLevelModified",
            "trainersLevelModifier",
            "Scale trainer levels",
            "Raise or lower levels on all opposing teams by the same percentage.",
            -50,
            50,
            formatSignedPercent,
          )}
          {slider(
            "trainersForceFullyEvolved",
            "trainersForceFullyEvolvedLevel",
            "Require final evolutions",
            "Fully evolve every trainer Pokémon at or above the chosen level.",
            30,
            65,
            (v) => `Lv ${v}+`,
          )}
          {toggleGroup([
            [
              "betterTrainerMovesets",
              "Improve trainer movesets",
              "Choose moves that suit the Pokémon’s stats and ability, including egg, TM and tutor moves.",
            ],
            [
              "doubleBattleMode",
              "Force double battles",
              "Make every trainer fight after the first rival battle a two-on-two battle.",
              {
                badge: "Caution",
                badgeTone: "warn",
                note:
                  draft.doubleBattleMode && gen !== 5
                    ? "Keep two conscious Pokémon in your party. In Gen 3 and 4, a forced double battle with just one can freeze the game."
                    : undefined,
              },
            ],
          ])}
        </SettingSection>

        <SettingSection title="Extra team members">
          {stepper(
            "additionalBossTrainerPokemon",
            "Boss trainers",
            "Gym Leaders, Evil Team Leaders, Elite Four, and Champion (capped at 6 total Pokémon).",
            5,
            formatExtraMon,
          )}
          {stepper(
            "additionalImportantTrainerPokemon",
            "Important trainers",
            "Rivals, Team Admins/Commanders, and major story fights.",
            5,
            formatExtraMon,
          )}
          {stepper(
            "additionalRegularTrainerPokemon",
            "Regular route trainers",
            "All standard trainers on routes, caves, and gyms.",
            5,
            formatExtraMon,
          )}
        </SettingSection>

        <SettingSection title="Held items and names">
          <div className="space-y-4">
            {toggleGroup([
              [
                "randomizeHeldItemsForBossTrainerPokemon",
                "Give held items to boss trainers",
                "Adds or replaces held items for Gym Leaders, Team Leaders, Elite Four, and Champion.",
              ],
              [
                "randomizeHeldItemsForImportantTrainerPokemon",
                "Give held items to important trainers",
                "Adds or replaces held items for Rivals and Team Admins.",
              ],
              [
                "randomizeHeldItemsForRegularTrainerPokemon",
                "Give held items to regular trainers",
                "Adds or replaces held items for everyday route trainers.",
              ],
            ])}

            {anyTrainerHeldItems &&
              toggleGroup(
                [
                  [
                    "sensibleItemsOnlyForTrainerPokemon",
                    "Match items to their holder",
                    "Choose useful items, such as a berry that covers a weakness.",
                  ],
                  [
                    "consumableItemsOnlyForTrainerPokemon",
                    "Consumable items only",
                    "Limits trainer held items to single-use items like Berries, Focus Sash, and White Herb.",
                  ],
                  [
                    "highestLevelOnlyGetsItemsForTrainerPokemon",
                    "Ace Pokémon only",
                    "Gives a held item only to each trainer's highest-level Pokémon instead of their whole party.",
                  ],
                ],
                "space-y-4 border-l-2 border-border pl-4",
              )}
          </div>

          {toggleGroup([
            [
              "randomizeTrainerNames",
              "Randomize trainer names",
              "Replaces individual trainer names with random names.",
            ],
            [
              "randomizeTrainerClassNames",
              "Randomize trainer class titles",
              "Replaces class titles (like Youngster, Hiker, or Ace Trainer) with random titles.",
            ],
          ])}
        </SettingSection>
      </div>
    );
  }

  if (category === "moves_tms") {
    const moveGenChoices = [4, 5, 6, 7, 8, 9].filter((g) => gen === null || g > gen);
    const isMetronome = draft.movesetsMod === "metronome_only";
    const attackBasedTmUnavailable = isMetronome
      ? "Unavailable when Metronome only is enabled."
      : draft.tmsMod !== "random"
        ? "Set TM moves to Random to use attack-based compatibility."
        : !supportsAttackBasedTmCompat
          ? "Not supported for this ROM build."
          : undefined;

    const handleMovesetsModChange = (next: MovesetsMod) => {
      if (next === "metronome_only" && draft.tmsHmsCompatibilityMod === "vanilla_by_move") {
        onPatch({ movesetsMod: next, tmsHmsCompatibilityMod: "unchanged" });
      } else {
        onUpdate("movesetsMod", next);
      }
    };

    const handleTmsModChange = (next: TMsMod) => {
      if (next !== "random" && draft.tmsHmsCompatibilityMod === "vanilla_by_move") {
        onPatch({ tmsMod: next, tmsHmsCompatibilityMod: "unchanged" });
      } else {
        onUpdate("tmsMod", next);
      }
    };

    const handleTmCompatChange = (next: TmCompatMod) => {
      if (next === "vanilla_by_move") {
        onPatch({ tmsHmsCompatibilityMod: next, tmsFollowEvolutions: false });
      } else {
        onUpdate("tmsHmsCompatibilityMod", next);
      }
    };

    return (
      <div className="space-y-5">
        <SettingSection title="Move properties">
          {genTargetToggle(
            "updateMoves",
            "updateMovesToGeneration",
            "Use updated moves",
            "Use power, accuracy and PP from a later generation.",
            "Target generation for move data",
            "Target move update generation",
            moveGenChoices,
          )}

          {toggleGroup([
            [
              "randomizeMovePowers",
              "Randomize move power",
              "Rolls new base power (mostly 20-150) for fixed-power damaging moves.",
            ],
            [
              "randomizeMoveAccuracies",
              "Randomize move accuracy",
              "Randomizes accuracy while avoiding broken 100%-accurate OHKO moves.",
            ],
            [
              "randomizeMovePPs",
              "Randomize move PP",
              "Sets each move's base PP to a random multiple of 5 between 5 and 40.",
            ],
            [
              "randomizeMoveTypes",
              "Randomize move types",
              "Re-rolls the elemental type of every move except Struggle.",
            ],
            [
              "randomizeMoveCategory",
              "Randomize physical and special moves",
              "Randomly flips damaging moves between Physical and Special (requires Gen 4+).",
              { badge: "Gen 4+", show: caps.supportsPhysicalSpecialSplit },
            ],
          ])}
        </SettingSection>

        <SettingSection title="Level-up moves">
          {mode(
            "movesetsMod",
            "Moves learned by level",
            [
              ["unchanged", "Original", "Keep each species’ usual level-up moves."],
              [
                "random_prefer_same_type",
                "Prefer matching types",
                "Favor moves that match the Pokémon’s type and guarantee an early damaging move.",
              ],
              [
                "completely_random",
                "Any type",
                "Choose from all moves without favoring the Pokémon’s type.",
              ],
              [
                "metronome_only",
                "Metronome only",
                "All Pokémon, TMs and tutors get only Metronome, with 40 PP.",
              ],
            ],
            handleMovesetsModChange,
          )}

          {!isMetronome && (
            <div className="space-y-4">
              {toggle([
                "reorderDamagingMoves",
                "Learn weaker attacks first",
                "Sort damaging moves by power so stronger attacks come later.",
              ])}
              {draft.movesetsMod !== "unchanged" && (
                <>
                  {slider(
                    "startWithGuaranteedMoves",
                    "guaranteedMoveCount",
                    "Minimum starting moves",
                    "Choose how many moves every Pokémon knows at level 1.",
                    2,
                    4,
                    (v) => `${v} moves`,
                  )}
                  {toggle([
                    "blockBrokenMovesetMoves",
                    "Exclude Dragon Rage and SonicBoom",
                    "Keep fixed-damage moves that can end early runs out of level-up movesets.",
                  ])}
                  {slider(
                    "movesetsForceGoodDamaging",
                    "movesetsGoodDamagingPercent",
                    "Minimum share of damaging moves",
                    "Set the share of each learnset reserved for reliable attacks.",
                    0,
                    100,
                    formatPercent,
                  )}
                </>
              )}
            </div>
          )}
        </SettingSection>

        <SettingSection title="TMs and HMs">
          {mode(
            "tmsMod",
            "TM moves",
            [
              ["unchanged", "Original", "Each TM teaches its usual move."],
              ["random", "Random", "Give each TM a unique random move. HM moves stay the same."],
            ],
            handleTmsModChange,
          )}

          {draft.tmsMod === "random" && !isMetronome && (
            <div className="space-y-4">
              {toggleGroup([
                [
                  "keepFieldMoveTMs",
                  "Keep TMs used outside battle",
                  "Leaves overworld utility TMs (such as Dig, Flash, or Teleport) unchanged.",
                ],
                [
                  "blockBrokenTMMoves",
                  "Exclude Dragon Rage and SonicBoom",
                  "Avoid fixed-damage TMs that can knock out low-level Pokémon in one hit.",
                ],
              ])}
              {slider(
                "tmsForceGoodDamaging",
                "tmsGoodDamagingPercent",
                "Minimum share of damaging TMs",
                "Set the share of TMs reserved for reliable attacks.",
                0,
                100,
                formatPercent,
              )}
            </div>
          )}

          <div className="space-y-4">
            {mode(
              "tmsHmsCompatibilityMod",
              "TM and HM compatibility",
              [
                ["unchanged", "Original", "Keep the usual TM and HM compatibility."],
                [
                  "vanilla_by_move",
                  "By move learnset (Lockin)",
                  "Match each randomized TM's move to vanilla learnsets (level-up, TM/HM, tutor, egg, and pre-evolutions; Mew learns all TMs). Applied by Lockin after randomization.",
                  attackBasedTmUnavailable,
                ],
                ...COMMON_COMPAT_OPTIONS,
                ["full", "Everyone", "Every Pokémon can learn every TM and HM move."],
              ],
              handleTmCompatChange,
            )}

            {toggleGroup([
              [
                "fullHMCompat",
                "Allow every HM",
                "Any Pokémon can learn field moves like Surf and Cut.",
                { show: draft.tmsHmsCompatibilityMod !== "full" },
              ],
              [
                "tmLevelUpMoveSanity",
                "Match level-up moves",
                "If a Pokémon learns a move by leveling up, it can also learn it from a TM.",
                { show: draft.tmsHmsCompatibilityMod !== "full" },
              ],
              [
                "tmsFollowEvolutions",
                "Keep TM compatibility on evolution",
                "Evolutions keep access to earlier TMs and can gain more when their types change.",
                {
                  show:
                    draft.tmsHmsCompatibilityMod === "random_prefer_type" ||
                    draft.tmsHmsCompatibilityMod === "completely_random",
                },
              ],
            ])}
          </div>
        </SettingSection>

        {caps.supportsMoveTutors && (
          <SettingSection title="Move tutors">
            {mode("moveTutorMovesMod", "Tutor moves", [
              ["unchanged", "Original", "Each tutor teaches their usual move."],
              ["random", "Random", "Give each tutor a unique move that no TM or HM teaches."],
            ])}

            {draft.moveTutorMovesMod === "random" && !isMetronome && (
              <div className="space-y-4">
                {toggleGroup([
                  [
                    "keepFieldMoveTutors",
                    "Keep tutor moves used outside battle",
                    "Leaves field-use Move Tutors (such as Headbutt) unchanged.",
                  ],
                  [
                    "blockBrokenTutorMoves",
                    "Exclude Dragon Rage and SonicBoom",
                    "Keep tutors from teaching fixed-damage moves that dominate early battles.",
                  ],
                ])}
                {slider(
                  "tutorsForceGoodDamaging",
                  "tutorsGoodDamagingPercent",
                  "Minimum share of damaging tutor moves",
                  "Set the share of tutor moves reserved for reliable attacks.",
                  0,
                  100,
                  formatPercent,
                )}
              </div>
            )}

            <div className="space-y-4">
              {mode("moveTutorsCompatibilityMod", "Tutor compatibility", [
                ["unchanged", "Original", "Keep the usual tutor compatibility."],
                ...COMMON_COMPAT_OPTIONS,
                ["full", "Everyone", "Every Pokémon can learn every tutor move."],
              ])}

              {toggleGroup([
                [
                  "tutorLevelUpMoveSanity",
                  "Match level-up moves",
                  "Guarantees Pokémon can learn Move Tutor moves that already appear in their level-up learnset.",
                  { show: draft.moveTutorsCompatibilityMod !== "full" },
                ],
                [
                  "tutorFollowEvolutions",
                  "Inherit tutor compatibility on evolution",
                  "Evolutions retain their pre-evolution's Move Tutor compatibilities.",
                  {
                    show:
                      draft.moveTutorsCompatibilityMod === "random_prefer_type" ||
                      draft.moveTutorsCompatibilityMod === "completely_random",
                  },
                ],
              ])}
            </div>
          </SettingSection>
        )}
      </div>
    );
  }

  const visibleTweaks = MISC_TWEAK_LIST.filter((tweak) =>
    isMiscTweakAvailableForGame(tweak, gameId),
  );

  return (
    <div className="space-y-5">
      <SettingSection title="Field items">
        {mode("fieldItemsMod", "Ground and hidden items", [
          ["unchanged", "Original", "Keep items in their usual locations."],
          ["shuffle", "Shuffle", "Move existing items and TMs to new locations."],
          [
            "random",
            "Random",
            "Pick new items, including rare ones. Key items stay put and each TM appears at least once.",
          ],
          ["random_even", "Limit repeats", "Pick new items and limit duplicates for more variety."],
        ])}

        {(draft.fieldItemsMod === "random" || draft.fieldItemsMod === "random_even") &&
          toggleGroup([
            [
              "banBadRandomFieldItems",
              "Exclude useless ground items",
              "Removes junk items like mail and weak berries from randomized ground pickups.",
            ],
          ])}
      </SettingSection>

      {caps.supportsShopRandomization && (
        <SettingSection title="Shops">
          {mode("shopItemsMod", "Specialty shop stock", [
            ["unchanged", "Original", "Keep each shop’s usual inventory."],
            ["shuffle", "Shuffle", "Redistribute existing items among specialty shops."],
            [
              "random",
              "Random",
              "Pick new stock for specialty shops. Standard Poké Mart supplies stay available.",
            ],
          ])}

          {draft.shopItemsMod === "random" &&
            toggleGroup([
              [
                "balanceShopPrices",
                "Rebalance prices",
                "Adjust unusual prices on items that shops don’t normally sell.",
              ],
              [
                "banOPShopItems",
                "Ban overpowered shop items",
                "Prevents Lucky Eggs and high-profit sellable items from appearing in shops.",
              ],
              [
                "banBadRandomShopItems",
                "Exclude useless shop items",
                "Removes mail and low-utility berries from shop shelves.",
              ],
              [
                "banRegularShopItems",
                "Exclude standard Mart items",
                "Avoids filling specialty shops with everyday items already sold at regular Poke Marts.",
              ],
              [
                "guaranteeEvolutionItems",
                "Guarantee all evolution items",
                "Ensures every Evolution Stone and held evolution item is sold in at least one shop.",
              ],
              [
                "guaranteeXItems",
                "Stock all X items",
                "Ensures every X-stat item, Guard Spec., and Dire Hit appears in at least one shop.",
              ],
            ])}
        </SettingSection>
      )}

      <SettingSection title="Pickup ability">
        {mode("pickupItemsMod", "Items found after battle", [
          ["unchanged", "Original", "Keep the usual items for Pokémon with Pickup."],
          ["random", "Random", "Choose a new set of items that Pokémon with Pickup can find."],
        ])}
        {draft.pickupItemsMod === "random" &&
          toggleGroup([
            [
              "banBadRandomPickupItems",
              "Exclude useless Pickup items",
              "Removes mail and low-value berries from the Pickup drop pool.",
            ],
          ])}
      </SettingSection>

      <SettingSection title="Game tweaks">
        <div className="space-y-4">
          {visibleTweaks.map((tweak) => (
            <ToggleRow
              key={tweak.key}
              id={`rando-tweak-${tweak.key}`}
              label={tweak.label}
              description={tweak.description}
              note={tweak.note}
              badge={gen === null ? tweak.gameTag : undefined}
              checked={hasMiscTweak(draft.miscTweaksMask, tweak.bit)}
              disabled={readOnly}
              onCheckedChange={(enabled) =>
                onUpdate(
                  "miscTweaksMask",
                  toggleMiscTweak(draft.miscTweaksMask, tweak.bit, enabled),
                )
              }
            />
          ))}
        </div>
      </SettingSection>
    </div>
  );
}
