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

function formatSignedPercent(v: number): string {
  return `${v > 0 ? "+" : ""}${v}%`;
}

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
  const maxSelectableGen = caps.maxSelectableGen;

  function toggle(
    key: RandomizerSettingKey<boolean>,
    label: string,
    description: string,
    badge?: string,
  ) {
    return (
      <ToggleRow
        id={"rando-" + key}
        label={label}
        description={description}
        badge={gen === null ? badge : undefined}
        checked={draft[key]}
        disabled={readOnly}
        onCheckedChange={(checked) => onUpdate(key, checked)}
      />
    );
  }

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

  if (category === "general") {
    const gr = draft.genRestrictions;
    const setGenFlag = (key: keyof RandomizerSettings["genRestrictions"], checked: boolean) => {
      onUpdate("genRestrictions", { ...draft.genRestrictions, [key]: checked });
    };

    return (
      <div className="space-y-5">
        <SettingSection title="Pokémon pool">
          {toggle(
            "limitPokemon",
            "Limit generations",
            "Choose which generations can appear in encounters, teams, starters and evolutions.",
          )}

          {draft.limitPokemon && (
            <div className="space-y-4 border-l-2 border-border pl-4">
              <div className="flex flex-wrap gap-3">
                {(
                  [
                    ["allowGen1", "Gen 1 (Kanto, #1-151)", 1],
                    ["allowGen2", "Gen 2 (Johto, #152-251)", 2],
                    ["allowGen3", "Gen 3 (Hoenn, #252-386)", 3],
                    ["allowGen4", "Gen 4 (Sinnoh, #387-493)", 4],
                    ["allowGen5", "Gen 5 (Unova, #494-649)", 5],
                  ] as const
                )
                  .filter(([, , gNum]) => gNum <= maxSelectableGen)
                  .map(([key, label]) => (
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
                  ))}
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
          {caps.supportsBanIrregularAltFormes &&
            toggle(
              "banIrregularAltFormes",
              "Exclude battle and fusion forms",
              "Keep forms like Zen Darmanitan and fused Kyurem out of the pool.",
              "Gen 5+",
            )}

          {toggle(
            "raceMode",
            "Race mode",
            "Don’t save a spoiler log. Requires random wild encounters or trainer teams.",
          )}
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

          {draft.baseStatisticsMod !== "unchanged" && (
            <div className="space-y-4">
              {toggle(
                "baseStatsFollowEvolutions",
                "Keep stat patterns through evolution",
                "Evolutions inherit the same shuffle or proportions. A physical attacker keeps its focus on Attack.",
              )}
              {draft.baseStatisticsMod === "random" &&
                draft.baseStatsFollowEvolutions &&
                toggle(
                  "assignEvoStatsRandomly",
                  "Randomize stat gains",
                  "Keep the original spread and distribute only the extra points gained on evolution.",
                )}
            </div>
          )}

          <div className="space-y-4">
            <ToggleRow
              id="rando-update-base-stats"
              label="Use updated base stats"
              description="Use stat values from a later generation for existing Pokémon."
              checked={draft.updateBaseStats}
              disabled={readOnly}
              onCheckedChange={(v) =>
                onPatch({
                  updateBaseStats: v,
                  updateBaseStatsToGeneration:
                    draft.updateBaseStatsToGeneration >= 6 ? draft.updateBaseStatsToGeneration : 6,
                })
              }
            />
            {draft.updateBaseStats && (
              <div className="flex items-center justify-between gap-3 border-l-2 border-border pl-4">
                <span className="text-xs text-fg-muted">
                  Target generation for base stat values
                </span>
                <Select
                  aria-label="Target base stat generation"
                  disabled={readOnly}
                  value={draft.updateBaseStatsToGeneration || 6}
                  onChange={(e) => onUpdate("updateBaseStatsToGeneration", Number(e.target.value))}
                >
                  {baseStatGenChoices.map((g) => (
                    <option key={g} value={g}>
                      Generation {g}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>
        </SettingSection>

        <SettingSection title="Experience">
          {toggle(
            "standardizeExpCurves",
            "Share an EXP curve",
            "Level up at the same rate. This also gives random evolutions more possible targets.",
          )}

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

          {draft.typesMod !== "unchanged" && (
            <div className="space-y-4">
              {toggle(
                "dualTypeOnly",
                "Always assign two types",
                "Give each species two distinct types.",
              )}
            </div>
          )}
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

          {draft.abilitiesMod === "randomize" && (
            <div className="space-y-4">
              {toggle(
                "abilitiesFollowEvolutions",
                "Keep abilities through evolution",
                "Evolutions without a branching path inherit the previous form’s abilities.",
              )}
              {toggle(
                "ensureTwoAbilities",
                "Give every species two abilities",
                "Each species gets two possible abilities, even if it originally had one.",
              )}
              {toggle(
                "weighDuplicateAbilitiesTogether",
                "Group equivalent abilities",
                "Count pairs like Huge Power and Pure Power once so their effect is no more common.",
              )}
              {toggle(
                "banTrappingAbilities",
                "Exclude trapping abilities",
                "Remove Arena Trap, Magnet Pull and Shadow Tag so they can’t prevent switches.",
              )}
              {toggle(
                "banNegativeAbilities",
                "Exclude harmful abilities",
                "Remove Truant, Slow Start, Defeatist, Klutz and Stall.",
              )}
              {toggle(
                "banBadAbilities",
                "Exclude low-impact abilities",
                "Skip abilities like Honey Gather. Doubles-only abilities also stay out unless double battles are enabled.",
              )}
              <ToggleRow
                id="rando-abilities-wonder-guard"
                label="Allow Wonder Guard on any Pokémon"
                description="Only super-effective attacks can hit. Some opponents may be nearly impossible to damage."
                badge="Caution"
                badgeTone="warn"
                checked={draft.allowWonderGuard}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("allowWonderGuard", v)}
              />
            </div>
          )}
        </SettingSection>
      </div>
    );
  }

  if (category === "evolutions") {
    return (
      <div className="space-y-5">
        <SettingSection title="Evolution requirements">
          {toggle(
            "changeImpossibleEvolutions",
            "Allow solo evolutions",
            "Replace trades and other unavailable requirements with levels or items.",
          )}
          {toggle(
            "makeEvolutionsEasier",
            "Lower evolution requirements",
            "Cap middle stages at level 30 and final stages at 40. Friendship drops from 220 to 160.",
          )}
          {toggle(
            "removeTimeBasedEvolutions",
            "Evolve at any time",
            "Remove time limits. Split evolutions like Espeon and Umbreon use Sun and Moon Stones.",
          )}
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

          {draft.evolutionsMod !== "unchanged" && (
            <div className="space-y-4">
              {toggle(
                "evosSimilarStrength",
                "Prefer similar strength",
                "Try to match the original evolution’s base stat total after applying type and stage rules.",
              )}
              {toggle(
                "evosSameTyping",
                "Share at least one type",
                "Prefers evolutions that share at least one type with the pre-evolution whenever possible.",
              )}
              {draft.evolutionsMod === "random" &&
                toggle(
                  "evosMaxThreeStages",
                  "Cap chains at 3 stages",
                  "Prevents infinite or 4+ stage evolution chains so lines stay at most 3 stages long.",
                )}
              {toggle(
                "evosForceChange",
                "Guarantee different species",
                "Ensures no Pokémon rolls its original vanilla evolution.",
              )}
              {caps.supportsEvoAltFormes &&
                toggle(
                  "evosAllowAltFormes",
                  "Allow alternate forms as evolutions",
                  "Allows Pokémon to evolve into alternate forms where supported.",
                  "Gen 5+",
                )}
            </div>
          )}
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

          {caps.supportsStarterHeldItems && (
            <div className="space-y-4">
              <ToggleRow
                id="rando-starter-held-items"
                label="Randomize starter items"
                description="Give all three starters the same randomly chosen item."
                badge={
                  caps.starterHeldItemsNeedsV461
                    ? "Requires ZX v4.6.1+"
                    : gen === null
                      ? "Gen 3 / DPPt"
                      : undefined
                }
                badgeTone={caps.starterHeldItemsNeedsV461 ? "info" : "neutral"}
                checked={draft.randomizeStartersHeldItems}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("randomizeStartersHeldItems", v)}
              />
              {draft.randomizeStartersHeldItems &&
                toggle(
                  "banBadRandomStarterHeldItems",
                  "Exclude useless starter held items",
                  "Removes mail, low-value berries, and junk items from the starter held-item pool.",
                )}
            </div>
          )}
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
            {draft.staticPokemonMod === "similar_strength" && (
              <>
                {toggle(
                  "limitMainGameLegendaries",
                  "Limit story Legendary strength",
                  "Cap the strength of replacements for mandatory Legendary battles.",
                )}
                {toggle(
                  "limit600",
                  "Allow any replacement for strong Pokémon",
                  "Skip strength matching for encounters with at least 600 total base stats.",
                )}
              </>
            )}

            {caps.supportsStaticAltFormes &&
              draft.staticPokemonMod !== "unchanged" &&
              toggle(
                "allowStaticAltFormes",
                "Allow alternate forms for statics",
                "Lets alternate forms appear in static, gift, and legendary encounters.",
                "Gen 5+",
              )}

            {caps.supportsStaticMusicFix &&
              draft.staticPokemonMod !== "unchanged" &&
              toggle(
                "correctStaticMusic",
                "Keep special battle music",
                "The replacement inherits the encounter theme, even when found in the wild in Gen 4 and 5.",
                "Gen 4+",
              )}

            <ToggleSliderRow
              id="rando-static-level-mod"
              label="Scale static encounter levels"
              description="Raises or lowers the level of every static and overworld Pokémon by a percentage."
              checked={draft.staticLevelModified}
              value={draft.staticLevelModifier}
              min={-50}
              max={50}
              formatValue={formatSignedPercent}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("staticLevelModified", v)}
              onValueChange={(v) => onUpdate("staticLevelModifier", v)}
            />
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

          {draft.inGameTradesMod !== "unchanged" && (
            <div className="space-y-4">
              {toggle(
                "randomizeInGameTradesNicknames",
                "Randomize nicknames",
                "Give traded Pokémon new random nicknames.",
              )}
              {toggle(
                "randomizeInGameTradesOTs",
                "Randomize original trainer",
                "Randomize the trade NPC's OT name and ID.",
              )}
              {toggle(
                "randomizeInGameTradesIVs",
                "Randomize IVs",
                "Roll fresh IVs instead of the trade's fixed IVs.",
              )}
              {toggle(
                "randomizeInGameTradesItems",
                "Randomize held items",
                "Attach a random held item to every traded Pokémon.",
              )}
            </div>
          )}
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
              {toggle(
                "blockWildLegendaries",
                "Exclude Legendaries",
                "Keep Legendary Pokémon out of random wild encounters.",
              )}
              {caps.supportsTimeBasedEncounters &&
                toggle(
                  "useTimeBasedEncounters",
                  "Vary encounters by time or season",
                  "Roll separate lists for each time of day in HeartGold and SoulSilver or each season in Gen 5.",
                  "HGSS / Gen 5",
                )}
              {canBalanceShakingGrass &&
                toggle(
                  "balanceShakingGrass",
                  "Balance rare encounters",
                  "Limit strong early encounters in shaking grass, dust clouds and rippling water.",
                  "Gen 5",
                )}
              {caps.supportsWildAltFormes &&
                toggle(
                  "allowWildAltFormes",
                  "Include alternate forms",
                  "Different forms of a species can appear in the wild.",
                  "Gen 5+",
                )}
            </div>
          )}
        </SettingSection>

        <SettingSection title="Catch rates and levels">
          <ToggleSliderRow
            id="rando-min-catch-rate"
            label="Set a minimum catch rate"
            description="Make hard catches like Beldum easier. Higher catch rates stay unchanged."
            checked={draft.useMinimumCatchRate}
            value={draft.minimumCatchRateLevel}
            min={1}
            max={5}
            formatValue={(v) => {
              const tier = MIN_CATCH_RATE_TIERS.find((t) => t.level === v);
              return `Lv ${v}: ${tier?.name ?? v}`;
            }}
            valueHint={activeCatchTier?.summary}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("useMinimumCatchRate", v)}
            onValueChange={(v) => onUpdate("minimumCatchRateLevel", v)}
          />

          <ToggleSliderRow
            id="rando-wild-level-mod"
            label="Scale wild levels"
            description="Raise or lower all wild Pokémon levels by the same percentage."
            checked={draft.wildLevelsModified}
            value={draft.wildLevelModifier}
            min={-50}
            max={50}
            formatValue={formatSignedPercent}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("wildLevelsModified", v)}
            onValueChange={(v) => onUpdate("wildLevelModifier", v)}
          />
        </SettingSection>
        <SettingSection title="Held items">
          <div className="space-y-4">
            {toggle(
              "randomizeWildPokemonHeldItems",
              "Randomize held items",
              "Change what wild Pokémon can carry when you catch them or use Thief.",
            )}
            {draft.randomizeWildPokemonHeldItems &&
              toggle(
                "banBadRandomWildPokemonHeldItems",
                "Exclude low-value items",
                "Remove mail, weak berries and other low-value items from the pool.",
              )}
          </div>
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

          {canRivalCarryStarter && (
            <div className="space-y-4">
              {toggle(
                "rivalCarriesStarterThroughout",
                "Rival keeps their starter",
                "Your rival brings the starter or its evolution to later battles.",
              )}
            </div>
          )}

          {trainersRandomized && (
            <div className="space-y-4">
              {toggle(
                "trainersUsePokemonOfSimilarStrength",
                "Match the original strength",
                "Choose Pokémon with a similar base stat total to keep early fights manageable.",
              )}
              {draft.trainersMod === "type_themed" &&
                toggle(
                  "trainersMatchTypingDistribution",
                  "Favor common types",
                  "Types with more species appear more often, reducing repeats.",
                )}
              {toggle(
                "trainersBlockLegendaries",
                "Exclude Legendaries from trainers",
                "Prevents opponent trainers from rolling Legendary Pokémon.",
              )}
              {toggle(
                "trainersBlockEarlyWonderGuard",
                "Block early Wonder Guard",
                "Exclude Pokémon with Wonder Guard below level 20.",
              )}
              <ToggleStepperRow
                id="rando-trainer-e4-unique"
                label="Unique Pokémon for the Elite Four and Champion"
                description="Reserve one or two ace species per member for the first League battles. Other trainers can’t use them."
                value={draft.eliteFourUniquePokemonNumber || null}
                maxActive={2}
                formatActive={(v) => `${v} unique`}
                disabled={readOnly}
                onChange={(v) => onUpdate("eliteFourUniquePokemonNumber", v ?? 0)}
              />
              {caps.supportsTrainerAltFormes &&
                toggle(
                  "allowTrainerAlternateFormes",
                  "Allow alternate forms on trainers",
                  "Lets trainers use alternate forms (such as Rotom appliances or Deoxys forms).",
                  "Gen 4+",
                )}
            </div>
          )}
        </SettingSection>

        <SettingSection title="Battle difficulty">
          <ToggleSliderRow
            id="rando-trainer-level-mod"
            label="Scale trainer levels"
            description="Raise or lower levels on all opposing teams by the same percentage."
            checked={draft.trainersLevelModified}
            value={draft.trainersLevelModifier}
            min={-50}
            max={50}
            formatValue={formatSignedPercent}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("trainersLevelModified", v)}
            onValueChange={(v) => onUpdate("trainersLevelModifier", v)}
          />

          <ToggleSliderRow
            id="rando-trainer-force-evo"
            label="Require final evolutions"
            description="Fully evolve every trainer Pokémon at or above the chosen level."
            checked={draft.trainersForceFullyEvolved}
            value={draft.trainersForceFullyEvolvedLevel}
            min={30}
            max={65}
            formatValue={(v) => `Lv ${v}+`}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("trainersForceFullyEvolved", v)}
            onValueChange={(v) => onUpdate("trainersForceFullyEvolvedLevel", v)}
          />

          {toggle(
            "betterTrainerMovesets",
            "Improve trainer movesets",
            "Choose moves that suit the Pokémon’s stats and ability, including egg, TM and tutor moves.",
          )}

          <ToggleRow
            id="rando-trainer-double-battles"
            label="Force double battles"
            description="Make every trainer fight after the first rival battle a two-on-two battle."
            badge="Caution"
            badgeTone="warn"
            note={
              draft.doubleBattleMode && gen !== 5
                ? "Keep two conscious Pokémon in your party. In Gen 3 and 4, a forced double battle with just one can freeze the game."
                : undefined
            }
            checked={draft.doubleBattleMode}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("doubleBattleMode", v)}
          />
        </SettingSection>
        <SettingSection title="Extra team members">
          <ToggleStepperRow
            id="rando-extra-boss"
            label="Boss trainers"
            description="Gym Leaders, Evil Team Leaders, Elite Four, and Champion (capped at 6 total Pokémon)."
            value={draft.additionalBossTrainerPokemon || null}
            maxActive={5}
            formatActive={(v) => `+${v} mon`}
            disabled={readOnly}
            onChange={(v) => onUpdate("additionalBossTrainerPokemon", v ?? 0)}
          />
          <ToggleStepperRow
            id="rando-extra-important"
            label="Important trainers"
            description="Rivals, Team Admins/Commanders, and major story fights."
            value={draft.additionalImportantTrainerPokemon || null}
            maxActive={5}
            formatActive={(v) => `+${v} mon`}
            disabled={readOnly}
            onChange={(v) => onUpdate("additionalImportantTrainerPokemon", v ?? 0)}
          />
          <ToggleStepperRow
            id="rando-extra-regular"
            label="Regular route trainers"
            description="All standard trainers on routes, caves, and gyms."
            value={draft.additionalRegularTrainerPokemon || null}
            maxActive={5}
            formatActive={(v) => `+${v} mon`}
            disabled={readOnly}
            onChange={(v) => onUpdate("additionalRegularTrainerPokemon", v ?? 0)}
          />
        </SettingSection>

        <SettingSection title="Held items and names">
          <div className="space-y-4">
            {toggle(
              "randomizeHeldItemsForBossTrainerPokemon",
              "Give held items to boss trainers",
              "Adds or replaces held items for Gym Leaders, Team Leaders, Elite Four, and Champion.",
            )}
            {toggle(
              "randomizeHeldItemsForImportantTrainerPokemon",
              "Give held items to important trainers",
              "Adds or replaces held items for Rivals and Team Admins.",
            )}
            {toggle(
              "randomizeHeldItemsForRegularTrainerPokemon",
              "Give held items to regular trainers",
              "Adds or replaces held items for everyday route trainers.",
            )}

            {anyTrainerHeldItems && (
              <div className="space-y-4 border-l-2 border-border pl-4">
                {toggle(
                  "sensibleItemsOnlyForTrainerPokemon",
                  "Match items to their holder",
                  "Choose useful items, such as a berry that covers a weakness.",
                )}
                {toggle(
                  "consumableItemsOnlyForTrainerPokemon",
                  "Consumable items only",
                  "Limits trainer held items to single-use items like Berries, Focus Sash, and White Herb.",
                )}
                {toggle(
                  "highestLevelOnlyGetsItemsForTrainerPokemon",
                  "Ace Pokémon only",
                  "Gives a held item only to each trainer's highest-level Pokémon instead of their whole party.",
                )}
              </div>
            )}
          </div>

          <div className="space-y-4">
            {toggle(
              "randomizeTrainerNames",
              "Randomize trainer names",
              "Replaces individual trainer names with random names.",
            )}
            {toggle(
              "randomizeTrainerClassNames",
              "Randomize trainer class titles",
              "Replaces class titles (like Youngster, Hiker, or Ace Trainer) with random titles.",
            )}
          </div>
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
        onPatch({
          movesetsMod: next,
          tmsHmsCompatibilityMod: "unchanged",
        });
      } else {
        onUpdate("movesetsMod", next);
      }
    };

    const handleTmsModChange = (next: TMsMod) => {
      if (next !== "random" && draft.tmsHmsCompatibilityMod === "vanilla_by_move") {
        onPatch({
          tmsMod: next,
          tmsHmsCompatibilityMod: "unchanged",
        });
      } else {
        onUpdate("tmsMod", next);
      }
    };

    const handleTmCompatChange = (next: TmCompatMod) => {
      if (next === "vanilla_by_move") {
        onPatch({
          tmsHmsCompatibilityMod: next,
          tmsFollowEvolutions: false,
        });
      } else {
        onUpdate("tmsHmsCompatibilityMod", next);
      }
    };

    return (
      <div className="space-y-5">
        <SettingSection title="Move properties">
          <div className="space-y-4">
            <ToggleRow
              id="rando-update-moves"
              label="Use updated moves"
              description="Use power, accuracy and PP from a later generation."
              checked={draft.updateMoves}
              disabled={readOnly}
              onCheckedChange={(v) =>
                onPatch({
                  updateMoves: v,
                  updateMovesToGeneration:
                    draft.updateMovesToGeneration >= (moveGenChoices[0] ?? 6)
                      ? draft.updateMovesToGeneration
                      : 6,
                })
              }
            />
            {draft.updateMoves && (
              <div className="flex items-center justify-between gap-3 border-l-2 border-border pl-4">
                <span className="text-xs text-fg-muted">Target generation for move data</span>
                <Select
                  aria-label="Target move update generation"
                  disabled={readOnly}
                  value={draft.updateMovesToGeneration || (moveGenChoices[0] ?? 6)}
                  onChange={(e) => onUpdate("updateMovesToGeneration", Number(e.target.value))}
                >
                  {moveGenChoices.map((g) => (
                    <option key={g} value={g}>
                      Generation {g}
                    </option>
                  ))}
                </Select>
              </div>
            )}
          </div>

          <div className="space-y-4">
            {toggle(
              "randomizeMovePowers",
              "Randomize move power",
              "Rolls new base power (mostly 20-150) for fixed-power damaging moves.",
            )}
            {toggle(
              "randomizeMoveAccuracies",
              "Randomize move accuracy",
              "Randomizes accuracy while avoiding broken 100%-accurate OHKO moves.",
            )}
            {toggle(
              "randomizeMovePPs",
              "Randomize move PP",
              "Sets each move's base PP to a random multiple of 5 between 5 and 40.",
            )}
            {toggle(
              "randomizeMoveTypes",
              "Randomize move types",
              "Re-rolls the elemental type of every move except Struggle.",
            )}
            {caps.supportsPhysicalSpecialSplit &&
              toggle(
                "randomizeMoveCategory",
                "Randomize physical and special moves",
                "Randomly flips damaging moves between Physical and Special (requires Gen 4+).",
                "Gen 4+",
              )}
          </div>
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
              {toggle(
                "reorderDamagingMoves",
                "Learn weaker attacks first",
                "Sort damaging moves by power so stronger attacks come later.",
              )}
              {draft.movesetsMod !== "unchanged" && (
                <>
                  <ToggleSliderRow
                    id="rando-moves-guaranteed-lv1"
                    label="Minimum starting moves"
                    description="Choose how many moves every Pokémon knows at level 1."
                    checked={draft.startWithGuaranteedMoves}
                    value={draft.guaranteedMoveCount}
                    min={2}
                    max={4}
                    formatValue={(v) => `${v} moves`}
                    disabled={readOnly}
                    onCheckedChange={(v) => onUpdate("startWithGuaranteedMoves", v)}
                    onValueChange={(v) => onUpdate("guaranteedMoveCount", v)}
                  />
                  {toggle(
                    "blockBrokenMovesetMoves",
                    "Exclude Dragon Rage and SonicBoom",
                    "Keep fixed-damage moves that can end early runs out of level-up movesets.",
                  )}
                  <ToggleSliderRow
                    id="rando-moves-good-damaging"
                    label="Minimum share of damaging moves"
                    description="Set the share of each learnset reserved for reliable attacks."
                    checked={draft.movesetsForceGoodDamaging}
                    value={draft.movesetsGoodDamagingPercent}
                    min={0}
                    max={100}
                    formatValue={(v) => `${v}%`}
                    disabled={readOnly}
                    onCheckedChange={(v) => onUpdate("movesetsForceGoodDamaging", v)}
                    onValueChange={(v) => onUpdate("movesetsGoodDamagingPercent", v)}
                  />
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
              {toggle(
                "keepFieldMoveTMs",
                "Keep TMs used outside battle",
                "Leaves overworld utility TMs (such as Dig, Flash, or Teleport) unchanged.",
              )}
              {toggle(
                "blockBrokenTMMoves",
                "Exclude Dragon Rage and SonicBoom",
                "Avoid fixed-damage TMs that can knock out low-level Pokémon in one hit.",
              )}
              <ToggleSliderRow
                id="rando-tm-good-damaging"
                label="Minimum share of damaging TMs"
                description="Set the share of TMs reserved for reliable attacks."
                checked={draft.tmsForceGoodDamaging}
                value={draft.tmsGoodDamagingPercent}
                min={0}
                max={100}
                formatValue={(v) => `${v}%`}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("tmsForceGoodDamaging", v)}
                onValueChange={(v) => onUpdate("tmsGoodDamagingPercent", v)}
              />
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
                [
                  "random_prefer_type",
                  "Prefer matching types",
                  "Matching types have a 90% chance, Normal moves 50% and other moves 25%.",
                ],
                [
                  "completely_random",
                  "Equal chance",
                  "Each Pokémon has a 50% chance of learning each move.",
                ],
                ["full", "Everyone", "Every Pokémon can learn every TM and HM move."],
              ],
              handleTmCompatChange,
            )}

            {draft.tmsHmsCompatibilityMod !== "full" && (
              <>
                {toggle(
                  "fullHMCompat",
                  "Allow every HM",
                  "Any Pokémon can learn field moves like Surf and Cut.",
                )}
                {toggle(
                  "tmLevelUpMoveSanity",
                  "Match level-up moves",
                  "If a Pokémon learns a move by leveling up, it can also learn it from a TM.",
                )}
              </>
            )}

            {(draft.tmsHmsCompatibilityMod === "random_prefer_type" ||
              draft.tmsHmsCompatibilityMod === "completely_random") &&
              toggle(
                "tmsFollowEvolutions",
                "Keep TM compatibility on evolution",
                "Evolutions keep access to earlier TMs and can gain more when their types change.",
              )}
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
                {toggle(
                  "keepFieldMoveTutors",
                  "Keep tutor moves used outside battle",
                  "Leaves field-use Move Tutors (such as Headbutt) unchanged.",
                )}
                {toggle(
                  "blockBrokenTutorMoves",
                  "Exclude Dragon Rage and SonicBoom",
                  "Keep tutors from teaching fixed-damage moves that dominate early battles.",
                )}
                <ToggleSliderRow
                  id="rando-tutor-good-damaging"
                  label="Minimum share of damaging tutor moves"
                  description="Set the share of tutor moves reserved for reliable attacks."
                  checked={draft.tutorsForceGoodDamaging}
                  value={draft.tutorsGoodDamagingPercent}
                  min={0}
                  max={100}
                  formatValue={(v) => `${v}%`}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("tutorsForceGoodDamaging", v)}
                  onValueChange={(v) => onUpdate("tutorsGoodDamagingPercent", v)}
                />
              </div>
            )}

            <div className="space-y-4">
              {mode("moveTutorsCompatibilityMod", "Tutor compatibility", [
                ["unchanged", "Original", "Keep the usual tutor compatibility."],
                [
                  "random_prefer_type",
                  "Prefer matching types",
                  "Matching types have a 90% chance, Normal moves 50% and other moves 25%.",
                ],
                [
                  "completely_random",
                  "Equal chance",
                  "Each Pokémon has a 50% chance of learning each move.",
                ],
                ["full", "Everyone", "Every Pokémon can learn every tutor move."],
              ])}

              {draft.moveTutorsCompatibilityMod !== "full" &&
                toggle(
                  "tutorLevelUpMoveSanity",
                  "Match level-up moves",
                  "Guarantees Pokémon can learn Move Tutor moves that already appear in their level-up learnset.",
                )}

              {(draft.moveTutorsCompatibilityMod === "random_prefer_type" ||
                draft.moveTutorsCompatibilityMod === "completely_random") &&
                toggle(
                  "tutorFollowEvolutions",
                  "Inherit tutor compatibility on evolution",
                  "Evolutions retain their pre-evolution's Move Tutor compatibilities.",
                )}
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

        {(draft.fieldItemsMod === "random" || draft.fieldItemsMod === "random_even") && (
          <div className="space-y-4">
            {toggle(
              "banBadRandomFieldItems",
              "Exclude useless ground items",
              "Removes junk items like mail and weak berries from randomized ground pickups.",
            )}
          </div>
        )}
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

          {draft.shopItemsMod === "random" && (
            <div className="space-y-4">
              {toggle(
                "balanceShopPrices",
                "Rebalance prices",
                "Adjust unusual prices on items that shops don’t normally sell.",
              )}
              {toggle(
                "banOPShopItems",
                "Ban overpowered shop items",
                "Prevents Lucky Eggs and high-profit sellable items from appearing in shops.",
              )}
              {toggle(
                "banBadRandomShopItems",
                "Exclude useless shop items",
                "Removes mail and low-utility berries from shop shelves.",
              )}
              {toggle(
                "banRegularShopItems",
                "Exclude standard Mart items",
                "Avoids filling specialty shops with everyday items already sold at regular Poke Marts.",
              )}
              {toggle(
                "guaranteeEvolutionItems",
                "Guarantee all evolution items",
                "Ensures every Evolution Stone and held evolution item is sold in at least one shop.",
              )}
              {toggle(
                "guaranteeXItems",
                "Stock all X items",
                "Ensures every X-stat item, Guard Spec., and Dire Hit appears in at least one shop.",
              )}
            </div>
          )}
        </SettingSection>
      )}

      <SettingSection title="Pickup ability">
        {mode("pickupItemsMod", "Items found after battle", [
          ["unchanged", "Original", "Keep the usual items for Pokémon with Pickup."],
          ["random", "Random", "Choose a new set of items that Pokémon with Pickup can find."],
        ])}
        {draft.pickupItemsMod === "random" && (
          <div className="space-y-4">
            {toggle(
              "banBadRandomPickupItems",
              "Exclude useless Pickup items",
              "Removes mail and low-value berries from the Pickup drop pool.",
            )}
          </div>
        )}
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
