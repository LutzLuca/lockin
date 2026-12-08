import {
  getRomRandomizerCapabilities,
  hasMiscTweak,
  toggleMiscTweak,
  type AbilitiesMod,
  type BaseStatisticsMod,
  type EvolutionsMod,
  type ExpCurve,
  type ExpCurveMod,
  type FieldItemsMod,
  type InGameTradesMod,
  type MoveCompatMod,
  type MovesetsMod,
  type PickupItemsMod,
  type RandomizerCategoryId,
  type RandomizerSettings,
  type ShopItemsMod,
  type StartersMod,
  type StaticPokemonMod,
  type TMsMod,
  type TrainersMod,
  type TypesMod,
  type WildPokemonMod,
  type WildPokemonRestrictionMod,
} from "@lockin/domain";
import { Checkbox } from "../../components/ui/checkbox.tsx";
import { Input, Select } from "../../components/ui/input.tsx";
import {
  ModeRadioList,
  SettingSection,
  ToggleRow,
  ToggleSliderRow,
  ToggleStepperRow,
} from "./randomizer-controls.tsx";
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
  readonly readOnly?: boolean;
  readonly onUpdate: <K extends keyof RandomizerSettings>(
    key: K,
    value: RandomizerSettings[K],
  ) => void;
  readonly onPatch: (patch: Partial<RandomizerSettings>) => void;
}

function parseExpCurve(value: string): ExpCurve {
  switch (value) {
    case "erratic":
    case "fluctuating":
    case "medium_slow":
    case "fast":
    case "slow":
    case "medium_fast":
      return value;
    default:
      return "medium_fast";
  }
}

function formatSignedPercent(v: number): string {
  return `${v > 0 ? "+" : ""}${v}%`;
}

export function RandomizerSectionContent({
  category,
  draft,
  gameId,
  readOnly = false,
  onUpdate,
  onPatch,
}: RandomizerSectionProps) {
  const caps = getRomRandomizerCapabilities(gameId);
  const gen = caps.generation;
  const maxDexForGame = caps.maxCustomStarterDex;
  const maxSelectableGen = caps.maxSelectableGen;

  if (category === "general") {
    const gr = draft.genRestrictions;
    const noGenSelected =
      draft.limitPokemon &&
      !(
        gr.allowGen1 ||
        gr.allowGen2 ||
        gr.allowGen3 ||
        (maxSelectableGen >= 4 && gr.allowGen4) ||
        (maxSelectableGen >= 5 && gr.allowGen5)
      );

    const setGenFlag = (key: keyof RandomizerSettings["genRestrictions"], checked: boolean) => {
      onUpdate("genRestrictions", { ...draft.genRestrictions, [key]: checked });
    };

    return (
      <div className="space-y-4">
        <SettingSection
          title="Pokemon Generation Pool"
          subtitle="Restrict which generations of Pokemon can be chosen across wild encounters, trainers, starters, statics, and evolutions."
        >
          <ToggleRow
            id="rando-limit-pokemon"
            label="Limit Allowed Generations"
            description="Off allows every Pokemon available in the base ROM. Turn on to hand-pick specific generations."
            checked={draft.limitPokemon}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("limitPokemon", v)}
          />

          {draft.limitPokemon && (
            <div className="space-y-3 rounded-md border border-border bg-surface/70 p-3">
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
                label="Include Cross-Gen Evolutionary Relatives"
                description="Also include pre-evolutions and later evolutions of allowed Pokemon (for example, allowing Gen 1 will also allow Crobat, Steelix, and Electivire)."
                checked={gr.allowEvolutionaryRelatives}
                disabled={readOnly}
                onCheckedChange={(v) => setGenFlag("allowEvolutionaryRelatives", v)}
              />

              {noGenSelected && (
                <p className="rounded border border-warn-border bg-warn-surface/60 px-2.5 py-1.5 text-xs text-warn-fg">
                  Select at least one generation compatible with this ROM, otherwise PokeRandoZX
                  will have no valid species pool.
                </p>
              )}
            </div>
          )}
        </SettingSection>

        <SettingSection
          title="Global Safety & Race Options"
          subtitle="High-level behavior that affects randomization output and alternate forms."
        >
          {caps.supportsBanIrregularAltFormes && (
            <ToggleRow
              id="rando-ban-irregular-alt"
              label="Exclude In-Battle & Fusion Forms"
              description="Prevents battle-only transformations and fused forms (such as Zen Darmanitan or Kyurem-Black/White) from being rolled when alternate forms are enabled."
              badge="Gen 5+"
              checked={draft.banIrregularAltFormes}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("banIrregularAltFormes", v)}
            />
          )}

          <ToggleRow
            id="rando-race-mode"
            label="Race Mode (Suppress Spoiler Log)"
            description="Prevents Lockin from saving a spoiler log next to the randomized ROM. Requires either Wild Pokemon or Trainer Pokemon randomization. (Note: PokeRandoZX CLI does not print the GUI race check value.)"
            note={
              draft.raceMode &&
              draft.wildPokemonMod === "unchanged" &&
              draft.trainersMod === "unchanged"
                ? "PokeRandoZX requires either Wild Pokemon or Trainer Pokemon randomization to be enabled for Race Mode."
                : undefined
            }
            checked={draft.raceMode}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("raceMode", v)}
          />
        </SettingSection>
      </div>
    );
  }

  if (category === "traits") {
    const baseStatGenChoices = [6, 7, 8, 9].filter((g) => gen === null || g > gen);
    const activeExpCurve =
      EXP_CURVE_OPTIONS.find((opt) => opt.value === draft.selectedExpCurve) ?? EXP_CURVE_OPTIONS[0];

    return (
      <div className="space-y-4">
        <SettingSection
          title="Base Stats"
          subtitle="Control how each species' six base stats (HP, Atk, Def, SpA, SpD, Speed) are distributed."
        >
          <ModeRadioList<BaseStatisticsMod>
            name="Base statistics mode"
            value={draft.baseStatisticsMod}
            readOnly={readOnly}
            onChange={(v) => onUpdate("baseStatisticsMod", v)}
            options={[
              {
                value: "unchanged",
                label: "Unchanged",
                description: "Keep every Pokemon's vanilla base stats.",
              },
              {
                value: "shuffle",
                label: "Shuffle Existing Stats",
                description:
                  "Swap a Pokemon's own stat values around (for example, its Attack and Special Attack trade places). Keeps the exact same strengths, just redistributed.",
              },
              {
                value: "random",
                label: "Randomize Within Same Stat Total",
                description:
                  "Roll brand-new base stats that add up to the Pokemon's original Base Stat Total. Can make species much better or worse depending on the spread.",
              },
            ]}
          />

          {draft.baseStatisticsMod !== "unchanged" && (
            <div className="space-y-3 border-t border-border pt-3">
              <ToggleRow
                id="rando-stats-follow-evos"
                label="Keep Stat Spread Across Evolutions"
                description="Evolutions inherit the same stat shuffle order or stat proportions as their base form, so a physical attacker stays a physical attacker when it evolves."
                checked={draft.baseStatsFollowEvolutions}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("baseStatsFollowEvolutions", v)}
              />
              {draft.baseStatisticsMod === "random" && draft.baseStatsFollowEvolutions && (
                <ToggleRow
                  id="rando-stats-evo-random"
                  label="Randomize Bonus Stats Gained on Evolution"
                  description="Instead of keeping identical stat ratios on evolution, distribute only the extra Base Stat Total gained upon evolving randomly on top of the pre-evolution's stats."
                  checked={draft.assignEvoStatsRandomly}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("assignEvoStatsRandomly", v)}
                />
              )}
            </div>
          )}

          <div className="space-y-2.5 border-t border-border pt-3">
            <ToggleRow
              id="rando-update-base-stats"
              label="Use Modern Base Stats"
              description="Update existing Pokemon to their buffed/adjusted base stats from a newer generation (does not add new Pokemon)."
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
              <div className="ml-1 flex items-center justify-between gap-3 rounded-md border border-border bg-surface/70 px-3 py-2">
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

        <SettingSection
          title="EXP Growth Curves"
          subtitle="Equalize how much EXP different species need to level up."
        >
          <ToggleRow
            id="rando-standardize-exp"
            label="Standardize EXP Curves"
            description="Sets every non-excluded Pokemon to one shared leveling speed. Also unlocks many more possible random evolutions, since PokeRandoZX only evolves species that share the same EXP curve."
            checked={draft.standardizeExpCurves}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("standardizeExpCurves", v)}
          />

          {draft.standardizeExpCurves && (
            <div className="space-y-3 rounded-md border border-border bg-surface/70 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-fg">Shared EXP Curve</div>
                  {activeExpCurve && (
                    <div className="text-xs text-fg-subtle">{activeExpCurve.detail}</div>
                  )}
                </div>
                <Select
                  aria-label="Selected EXP curve"
                  disabled={readOnly}
                  value={draft.selectedExpCurve}
                  onChange={(e) => onUpdate("selectedExpCurve", parseExpCurve(e.target.value))}
                >
                  {EXP_CURVE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </div>

              <ModeRadioList<ExpCurveMod>
                name="EXP curve scope"
                value={draft.expCurveMod}
                readOnly={readOnly}
                onChange={(v) => onUpdate("expCurveMod", v)}
                options={[
                  {
                    value: "legendaries",
                    label: "Keep All Legendaries on Slow Curve",
                    description:
                      "Normal Pokemon use the shared curve above, while all Legendaries stay on the Slow curve.",
                  },
                  {
                    value: "strong_legendaries",
                    label: "Keep Only 600+ BST Legendaries on Slow Curve",
                    description:
                      "Only cover-tier Legendaries (over 600 Base Stat Total) stay Slow; minor Legendaries use the shared curve.",
                  },
                  {
                    value: "all",
                    label: "Apply to Every Pokemon (Including Legendaries)",
                    description: "Every single species in the game levels at the exact same speed.",
                  },
                ]}
              />
            </div>
          )}
        </SettingSection>

        <SettingSection
          title="Pokemon Types"
          subtitle="Change the elemental typing of Pokemon species."
        >
          <ModeRadioList<TypesMod>
            name="Pokemon types mode"
            value={draft.typesMod}
            readOnly={readOnly}
            onChange={(v) => onUpdate("typesMod", v)}
            options={[
              {
                value: "unchanged",
                label: "Unchanged",
                description: "Keep every Pokemon's original types.",
              },
              {
                value: "random_follow_evolutions",
                label: "Random (Consistent Across Evolutions)",
                description:
                  "Each evolution line gets a random typing and keeps it as it evolves (sometimes gaining a second type on evolution). Branch evolutions like Eevee still diverge.",
              },
              {
                value: "completely_random",
                label: "Completely Random per Species",
                description:
                  "Every individual species rolls unrelated types, so evolving will usually change your Pokemon's types completely.",
              },
            ]}
          />

          {draft.typesMod !== "unchanged" && (
            <div className="border-t border-border pt-3">
              <ToggleRow
                id="rando-dual-type-only"
                label="Force Dual Typing"
                description="Every Pokemon is guaranteed to receive two distinct types instead of sometimes rolling a single mono-type."
                checked={draft.dualTypeOnly}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("dualTypeOnly", v)}
              />
            </div>
          )}
        </SettingSection>

        <SettingSection
          title="Pokemon Abilities"
          subtitle="Randomize passive abilities and filter out frustrating or overpowered outliers."
        >
          <ModeRadioList<AbilitiesMod>
            name="Abilities mode"
            value={draft.abilitiesMod}
            readOnly={readOnly}
            columns={2}
            onChange={(v) => onUpdate("abilitiesMod", v)}
            options={[
              {
                value: "unchanged",
                label: "Unchanged",
                description: "Keep all vanilla abilities.",
              },
              {
                value: "randomize",
                label: "Randomize Abilities",
                description:
                  "Assign new random abilities to every species (Shedinja keeps Wonder Guard for balance).",
              },
            ]}
          />

          {draft.abilitiesMod === "randomize" && (
            <div className="space-y-3 border-t border-border pt-3">
              <ToggleRow
                id="rando-abilities-follow-evos"
                label="Keep Abilities Across Evolutions"
                description="Linear evolutions inherit their pre-evolution's randomized abilities instead of re-rolling."
                checked={draft.abilitiesFollowEvolutions}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("abilitiesFollowEvolutions", v)}
              />
              <ToggleRow
                id="rando-abilities-ensure-two"
                label="Always Give Two Ability Slots"
                description="Guarantees every species gets two different possible abilities (normally there is only a 50% chance of getting a second slot)."
                checked={draft.ensureTwoAbilities}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("ensureTwoAbilities", v)}
              />
              <ToggleRow
                id="rando-abilities-combine-dupes"
                label="Normalize Identical-Effect Abilities"
                description="Treats functionally identical ability pairs (such as Huge Power/Pure Power, Insomnia/Vital Spirit, Battle Armor/Shell Armor, Filter/Solid Rock) as a single shared entry so they are not twice as common."
                checked={draft.weighDuplicateAbilitiesTogether}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("weighDuplicateAbilitiesTogether", v)}
              />
              <ToggleRow
                id="rando-abilities-ban-trapping"
                label="Ban Trapping Abilities"
                description="Removes Arena Trap, Magnet Pull, and Shadow Tag from the random pool so wild or trainer battles cannot unexpectedly trap and wipe your lead."
                checked={draft.banTrappingAbilities}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("banTrappingAbilities", v)}
              />
              <ToggleRow
                id="rando-abilities-ban-negative"
                label="Ban Purely Negative Abilities"
                description="Removes strictly harmful abilities: Truant, Slow Start, Defeatist, Klutz, and Stall."
                checked={draft.banNegativeAbilities}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("banNegativeAbilities", v)}
              />
              <ToggleRow
                id="rando-abilities-ban-bad"
                label="Ban Useless / Doubles-Only Abilities"
                description="Removes low-impact abilities (Minus, Plus, Anticipation, Forewarn, Frisk, Honey Gather) plus Doubles-only abilities unless Double Battle Mode is on."
                checked={draft.banBadAbilities}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("banBadAbilities", v)}
              />
              <ToggleRow
                id="rando-abilities-wonder-guard"
                label="Allow Wonder Guard on Any Pokemon"
                description="Adds Shedinja's Wonder Guard (only super-effective moves hit) to the general pool. Can create near-unkillable Pokemon on either side."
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
      <div className="space-y-4">
        <SettingSection
          title="Evolution Quality of Life"
          subtitle="These fixes work even when evolutions are left unrandomized, making solo and Nuzlocke runs much smoother."
        >
          <ToggleRow
            id="rando-change-impossible-evos"
            label="Fix Impossible & Trade Evolutions"
            description="Replaces evolutions that require trading (like Haunter, Kadabra, Scyther, Machoke), missing locations, missing contests, or missing clocks with solo-friendly level-up or item evolutions."
            checked={draft.changeImpossibleEvolutions}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("changeImpossibleEvolutions", v)}
          />
          <ToggleRow
            id="rando-make-evos-easier"
            label="Lower High Evolution Levels & Friendship"
            description="Caps final evolutions at Level 40, middle stages at Level 30, party-requirement evos at Level 35, and lowers friendship evolutions from 220 to 160 happiness so late bloomers are usable before the Elite Four."
            checked={draft.makeEvolutionsEasier}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("makeEvolutionsEasier", v)}
          />
          <ToggleRow
            id="rando-remove-time-evos"
            label="Remove Day/Night Time Requirements"
            description="Allows time-of-day evolutions to trigger at any hour. Split day/night evolutions (such as Eevee to Espeon/Umbreon) become Sun Stone and Moon Stone evolutions instead."
            checked={draft.removeTimeBasedEvolutions}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("removeTimeBasedEvolutions", v)}
          />
        </SettingSection>

        <SettingSection
          title="Randomize Evolutions"
          subtitle="Change what species Pokemon evolve into. Note: PokeRandoZX only matches evolutions that share the same EXP curve (use Standardize EXP Curves for maximum variety)."
        >
          <ModeRadioList<EvolutionsMod>
            name="Evolutions mode"
            value={draft.evolutionsMod}
            readOnly={readOnly}
            onChange={(v) => onUpdate("evolutionsMod", v)}
            options={[
              {
                value: "unchanged",
                label: "Unchanged",
                description: "Every Pokemon evolves into its normal species.",
              },
              {
                value: "random",
                label: "Random Evolutions",
                description:
                  "Randomize what each Pokemon evolves into while keeping normal evolution levels and triggers.",
              },
              {
                value: "random_every_level",
                label: "Randomize Every Single Level",
                description:
                  "Replaces all evolutions so every Pokemon evolves into a new random species every single time it levels up. Loops are expected.",
              },
            ]}
          />

          {draft.evolutionsMod !== "unchanged" && (
            <div className="space-y-3 border-t border-border pt-3">
              <ToggleRow
                id="rando-evo-similar-strength"
                label="Prefer Similar Strength"
                description="Prefers evolution targets with a Base Stat Total close to the original evolution. Takes lower priority than the typing and stage-limit rules below."
                checked={draft.evosSimilarStrength}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("evosSimilarStrength", v)}
              />
              <ToggleRow
                id="rando-evo-same-typing"
                label="Share at Least One Type"
                description="Prefers evolutions that share at least one type with the pre-evolution whenever possible."
                checked={draft.evosSameTyping}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("evosSameTyping", v)}
              />
              {draft.evolutionsMod === "random" && (
                <ToggleRow
                  id="rando-evo-max-three"
                  label="Cap Chains at 3 Stages"
                  description="Prevents infinite or 4+ stage evolution chains so lines stay at most 3 stages long."
                  checked={draft.evosMaxThreeStages}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("evosMaxThreeStages", v)}
                />
              )}
              <ToggleRow
                id="rando-evo-force-change"
                label="Guarantee Different Species"
                description="Ensures no Pokemon rolls its original vanilla evolution."
                checked={draft.evosForceChange}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("evosForceChange", v)}
              />
              {caps.supportsEvoAltFormes && (
                <ToggleRow
                  id="rando-evo-alt-formes"
                  label="Allow Alternate Forms as Evolutions"
                  description="Allows Pokemon to evolve into alternate forms where supported."
                  badge="Gen 5+"
                  checked={draft.evosAllowAltFormes}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("evosAllowAltFormes", v)}
                />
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
      <div className="space-y-4">
        <SettingSection
          title="Starter Pokemon"
          subtitle="Choose how the three starting Pokemon offered at the beginning of the game are picked."
        >
          <ModeRadioList<StartersMod>
            name="Starters mode"
            value={draft.startersMod}
            readOnly={readOnly}
            onChange={(v) => onUpdate("startersMod", v)}
            options={[
              {
                value: "unchanged",
                label: "Unchanged",
                description: "Keep the game's original three starters.",
              },
              {
                value: "random_with_two_evolutions",
                label: "Random 3-Stage Starters (Classic Balance)",
                description:
                  "Picks 3 random basic Pokemon that each evolve twice (like Charmander, Abra, or Shinx) so your starter scales naturally through the run.",
              },
              {
                value: "completely_random",
                label: "Completely Random",
                description:
                  "Picks any 3 Pokemon from the allowed pool, including single-stage Pokemon and Legendaries.",
              },
              {
                value: "custom",
                label: "Pick Specific Starters (by Dex #)",
                description:
                  "Enter exact National Pokedex numbers for each of the 3 starter slots, or leave a slot at 0 for Random.",
              },
            ]}
          />

          {draft.startersMod === "custom" && (
            <div className="space-y-2 rounded-md border border-border bg-surface/70 p-3">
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
              <p className="text-[11px] text-fg-subtle">
                0 = Random. Examples: 1 Bulbasaur, 4 Charmander, 7 Squirtle, 25 Pikachu, 133 Eevee,
                387 Turtwig, 390 Chimchar, 393 Piplup (max #{maxDexForGame}
                {caps.excludedFinalDexName
                  ? `; PokeRandoZX replaces ${caps.excludedFinalDexName} due to an upper-bound check`
                  : ""}
                ).
              </p>
            </div>
          )}

          {caps.supportsStarterHeldItems && (
            <div className="space-y-3 border-t border-border pt-3">
              <ToggleRow
                id="rando-starter-held-items"
                label="Randomize Starter Held Items"
                description="Gives starters a random held item when received (in Gen 3 and Gen 4 DP/Platinum, all three starters share the rolled item)."
                badge={caps.starterHeldItemsNeedsV461 ? "ZX v4.6.1+" : "Gen 3 / DPPt"}
                badgeTone={caps.starterHeldItemsNeedsV461 ? "info" : "neutral"}
                note={
                  caps.starterHeldItemsNeedsV461
                    ? "Starter held items in Diamond/Pearl/Platinum require PokeRandoZX v4.6.1 or newer (ignored on v4.6.0)."
                    : undefined
                }
                checked={draft.randomizeStartersHeldItems}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("randomizeStartersHeldItems", v)}
              />
              {draft.randomizeStartersHeldItems && (
                <ToggleRow
                  id="rando-starter-ban-bad-items"
                  label="Exclude Useless Starter Held Items"
                  description="Removes mail, low-value berries, and junk items from the starter held-item pool."
                  checked={draft.banBadRandomStarterHeldItems}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("banBadRandomStarterHeldItems", v)}
                />
              )}
            </div>
          )}
        </SettingSection>

        <SettingSection
          title="Static, Gift & Overworld Pokemon"
          subtitle="Applies to overworld encounters (Snorlax, Giratina, Rotom), gifts (Eevee, Togepi Egg, Fossils), and Game Corner prizes."
        >
          <ModeRadioList<StaticPokemonMod>
            name="Static Pokemon mode"
            value={draft.staticPokemonMod}
            readOnly={readOnly}
            onChange={(v) => onUpdate("staticPokemonMod", v)}
            options={[
              {
                value: "unchanged",
                label: "Unchanged",
                description: "Keep all static, gift, fossil, and legendary encounters vanilla.",
              },
              {
                value: "random_matching",
                label: "Swap Legendaries <-> Legendaries, Normals <-> Normals",
                description:
                  "Legendary encounters stay Legendaries and regular gifts/statics stay non-Legendaries.",
              },
              {
                value: "similar_strength",
                label: "Randomize With Similar Strength",
                description:
                  "Replaces each static or gift encounter with another Pokemon of a similar Base Stat Total.",
              },
              {
                value: "completely_random",
                label: "Completely Random",
                description:
                  "Any species can replace any static or gift encounter (for example, a Legendary in the Game Corner or a Magikarp at Spear Pillar).",
              },
            ]}
          />

          <div className="space-y-3 border-t border-border pt-3">
            {draft.staticPokemonMod === "similar_strength" && (
              <>
                <ToggleRow
                  id="rando-static-limit-main-leg"
                  label="Cap Main-Story Box Legendaries"
                  description="Applies an upper strength cap and wider matching window to mandatory story Legendaries so they do not roll extreme 680+ BST bosses."
                  checked={draft.limitMainGameLegendaries}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("limitMainGameLegendaries", v)}
                />
                <ToggleRow
                  id="rando-static-limit-600"
                  label="Treat 600+ BST Statics as Pure Random"
                  description="Bypasses Similar Strength for 600+ BST encounters (pseudo-legendaries and Legendaries) so they can roll any species."
                  checked={draft.limit600}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("limit600", v)}
                />
              </>
            )}

            {caps.supportsStaticAltFormes && draft.staticPokemonMod !== "unchanged" && (
              <ToggleRow
                id="rando-static-alt-formes"
                label="Allow Alternate Forms for Statics"
                description="Lets alternate forms appear in static, gift, and legendary encounters."
                badge="Gen 5+"
                checked={draft.allowStaticAltFormes}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("allowStaticAltFormes", v)}
              />
            )}

            {caps.supportsStaticMusicFix && draft.staticPokemonMod !== "unchanged" && (
              <ToggleRow
                id="rando-static-fix-music"
                label="Preserve Special Encounter Music"
                description="Keeps iconic Legendary battle themes playing on randomized static encounters (note: in Gen 4-5, that theme will also play if you encounter that species in the wild)."
                badge="Gen 4+"
                checked={draft.correctStaticMusic}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("correctStaticMusic", v)}
              />
            )}

            <ToggleSliderRow
              id="rando-static-level-mod"
              label="Scale Static Encounter Levels"
              description="Raises or lowers the level of every static and overworld Pokemon by a percentage."
              checked={draft.staticLevelModified}
              value={draft.staticLevelModifier}
              min={-50}
              max={50}
              step={1}
              formatValue={formatSignedPercent}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("staticLevelModified", v)}
              onValueChange={(v) => onUpdate("staticLevelModifier", v)}
            />
          </div>
        </SettingSection>

        <SettingSection
          title="In-Game NPC Trades"
          subtitle="Modify the fixed trades offered by NPCs in towns and routes."
        >
          <ModeRadioList<InGameTradesMod>
            name="In-game trades mode"
            value={draft.inGameTradesMod}
            readOnly={readOnly}
            onChange={(v) => onUpdate("inGameTradesMod", v)}
            options={[
              {
                value: "unchanged",
                label: "Unchanged",
                description: "NPCs request and give their original Pokemon.",
              },
              {
                value: "randomize_given",
                label: "Randomize Only the Pokemon You Receive",
                description:
                  "The NPC still asks for the normal Pokemon, but rewards you with a random species.",
              },
              {
                value: "randomize_given_and_requested",
                label: "Randomize Both Requested & Received Pokemon",
                description:
                  "Both the Pokemon the NPC asks for and the Pokemon they trade you are randomized.",
              },
            ]}
          />

          {draft.inGameTradesMod !== "unchanged" && (
            <div className="grid grid-cols-1 gap-2.5 border-t border-border pt-3 sm:grid-cols-2">
              <ToggleRow
                id="rando-trade-nicknames"
                label="Randomize Nicknames"
                description="Give traded Pokemon new random nicknames."
                checked={draft.randomizeInGameTradesNicknames}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("randomizeInGameTradesNicknames", v)}
              />
              <ToggleRow
                id="rando-trade-ots"
                label="Randomize Original Trainer"
                description="Randomize the trade NPC's OT name and ID."
                checked={draft.randomizeInGameTradesOTs}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("randomizeInGameTradesOTs", v)}
              />
              <ToggleRow
                id="rando-trade-ivs"
                label="Randomize Set IVs"
                description="Roll fresh IVs instead of the trade's fixed IVs."
                checked={draft.randomizeInGameTradesIVs}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("randomizeInGameTradesIVs", v)}
              />
              <ToggleRow
                id="rando-trade-items"
                label="Give Random Held Item"
                description="Attach a random held item to every traded Pokemon."
                checked={draft.randomizeInGameTradesItems}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("randomizeInGameTradesItems", v)}
              />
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
      <div className="space-y-4">
        <SettingSection
          title="Wild Encounter Randomization"
          subtitle="How wild grass, cave, surfing, and fishing encounter slots are replaced."
        >
          <ModeRadioList<WildPokemonMod>
            name="Wild Pokemon mode"
            value={draft.wildPokemonMod}
            readOnly={readOnly}
            onChange={handleWildModeChange}
            options={[
              {
                value: "unchanged",
                label: "Unchanged",
                description: "Keep all vanilla wild encounters.",
              },
              {
                value: "area_mapping",
                label: "Swap per Area (1-to-1)",
                description:
                  "Each species in a route is replaced consistently across all its slots in that area (for example, every Pidgey slot on Route 1 becomes Mareep), giving each route a distinct small roster.",
              },
              {
                value: "random",
                label: "Completely Random per Slot",
                description:
                  "Every individual encounter slot rolls independently, packing each route with many different species.",
              },
              {
                value: "global_mapping",
                label: "Swap Globally (1-to-1 Everywhere)",
                description:
                  "Every occurrence of a species across the entire region becomes the same replacement (for example, every Zubat in every cave becomes Trapinch).",
              },
            ]}
          />

          {draft.wildPokemonMod !== "unchanged" && (
            <div className="space-y-2.5 border-t border-border pt-3">
              <div>
                <div className="text-xs font-medium text-fg">Encounter Distribution Rule</div>
                <div className="text-xs text-fg-subtle">
                  Optional constraint controlling which species are eligible for each wild slot.
                </div>
              </div>
              <ModeRadioList<WildPokemonRestrictionMod>
                name="Wild encounter rule"
                value={draft.wildPokemonRestrictionMod}
                readOnly={readOnly}
                columns={2}
                onChange={(v) => onUpdate("wildPokemonRestrictionMod", v)}
                options={[
                  {
                    value: "none",
                    label: "No Restriction",
                    description: "Any allowed species can appear in any area.",
                  },
                  {
                    value: "similar_strength",
                    label: "Similar Strength",
                    description:
                      "Matches replacements to the original encounter's Base Stat Total so early routes stay fair and late caves stay rewarding.",
                  },
                  {
                    value: "catch_em_all",
                    label: "Catch 'Em All (No Repeats Until Full)",
                    description:
                      "Cycles through every allowed species before repeating any, maximizing Pokedex variety across the run.",
                    disabled: isGlobalMapping,
                    badge: isGlobalMapping ? "Not with Global 1:1" : undefined,
                  },
                  {
                    value: "type_theme_areas",
                    label: "Type-Themed Routes & Caves",
                    description:
                      "Picks one random elemental type per area and fills that area exclusively with Pokemon of that type.",
                    disabled: isGlobalMapping,
                    badge: isGlobalMapping ? "Not with Global 1:1" : undefined,
                  },
                ]}
              />
            </div>
          )}
        </SettingSection>

        <SettingSection
          title="Catch Rate, Levels & Wild Extras"
          subtitle="Adjust catchability, level scaling, Legendaries, and held items in wild battles."
        >
          <ToggleSliderRow
            id="rando-min-catch-rate"
            label="Boost Low Catch Rates"
            description="Raises the catch rate of hard-to-catch Pokemon (like Beldum, Snorlax, or Legendaries) so randomized encounters do not drain all your Poke Balls."
            checked={draft.useMinimumCatchRate}
            value={draft.minimumCatchRateLevel}
            min={1}
            max={5}
            step={1}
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
            label="Scale Wild Pokemon Levels"
            description="Increases or decreases every wild Pokemon's level across the entire game by a fixed percentage."
            checked={draft.wildLevelsModified}
            value={draft.wildLevelModifier}
            min={-50}
            max={50}
            step={1}
            formatValue={formatSignedPercent}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("wildLevelsModified", v)}
            onValueChange={(v) => onUpdate("wildLevelModifier", v)}
          />

          {draft.wildPokemonMod !== "unchanged" && (
            <div className="space-y-3 border-t border-border pt-3">
              <ToggleRow
                id="rando-wild-no-legendaries"
                label="Exclude Legendaries From Wild Encounters"
                description="Prevents Legendary Pokemon from spawning randomly in grass, caves, or water."
                checked={draft.blockWildLegendaries}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("blockWildLegendaries", v)}
              />
              {caps.supportsTimeBasedEncounters && (
                <ToggleRow
                  id="rando-wild-time-encounters"
                  label="Separate Morning / Day / Night & Season Tables"
                  description="Randomizes each time-of-day (HGSS) or season (Gen 5) encounter table separately instead of using one shared table for the whole route."
                  badge="HGSS / Gen 5"
                  checked={draft.useTimeBasedEncounters}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("useTimeBasedEncounters", v)}
                />
              )}
              {canBalanceShakingGrass && (
                <ToggleRow
                  id="rando-wild-shaking-grass"
                  label="Balance Shaking Grass Encounters"
                  description="Tones down high-BST rare spawns in early Gen 5 rustling grass, dust clouds, and rippling water (applies to Random + Similar Strength)."
                  badge="Gen 5"
                  checked={draft.balanceShakingGrass}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("balanceShakingGrass", v)}
                />
              )}
              {caps.supportsWildAltFormes && (
                <ToggleRow
                  id="rando-wild-alt-formes"
                  label="Allow Alternate Forms in the Wild"
                  description="Allows alternate forms to appear as wild encounters."
                  badge="Gen 5+"
                  checked={draft.allowWildAltFormes}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("allowWildAltFormes", v)}
                />
              )}
            </div>
          )}

          <div className="space-y-3 border-t border-border pt-3">
            <ToggleRow
              id="rando-wild-held-items"
              label="Randomize Wild Held Items"
              description="Replaces the items wild Pokemon can carry (useful with Thief or Covet)."
              checked={draft.randomizeWildPokemonHeldItems}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("randomizeWildPokemonHeldItems", v)}
            />
            {draft.randomizeWildPokemonHeldItems && (
              <ToggleRow
                id="rando-wild-ban-bad-items"
                label="Exclude Useless Wild Held Items"
                description="Removes mail, weak berries, and junk items from wild Pokemon held-item drops."
                checked={draft.banBadRandomWildPokemonHeldItems}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("banBadRandomWildPokemonHeldItems", v)}
              />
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

    const trainerOptions = [
      {
        value: "unchanged" as const,
        label: "Unchanged",
        description: "Keep all vanilla trainer teams.",
      },
      {
        value: "random" as const,
        label: "Completely Random",
        description: "Every trainer Pokemon is replaced with a fresh random species.",
      },
      {
        value: "distributed" as const,
        label: "Even Spread (All Trainers)",
        description:
          "Spreads species evenly across all trainers in the game so you do not keep seeing the same few Pokemon over and over.",
      },
      ...(caps.supportsMainPlaythroughTrainers
        ? [
            {
              value: "main_playthrough" as const,
              label: "Even Spread (Main Story Only)",
              description:
                "Balances species evenly across main-story trainers while leaving post-game trainers pure random.",
              badge: "Gen 5",
            },
          ]
        : []),
      {
        value: "type_themed" as const,
        label: "Type-Themed (Every Trainer)",
        description:
          "Assigns every trainer a random elemental type and builds their team from that type. Each Gym shares one random type across its trainers and Leader.",
      },
      {
        value: "type_themed_elite4_gyms" as const,
        label: "Type-Themed (Gyms & Elite Four Only)",
        description:
          "Keeps Gyms and the Elite Four cohesive with a single random type per leader, while regular route trainers stay fully random.",
      },
    ];

    return (
      <div className="space-y-4">
        <SettingSection
          title="Trainer Team Randomization"
          subtitle="Choose how opponent trainers, Rivals, Gym Leaders, Evil Teams, and the Elite Four build their teams."
        >
          <ModeRadioList<TrainersMod>
            name="Trainer Pokemon mode"
            value={draft.trainersMod}
            readOnly={readOnly}
            onChange={(v) => onUpdate("trainersMod", v)}
            options={trainerOptions}
          />

          {canRivalCarryStarter && (
            <div className="border-t border-border pt-3">
              <ToggleRow
                id="rando-trainer-rival-starter"
                label="Rival Keeps Their Starter Line"
                description="Ensures your Rival brings their chosen starter (evolved at later encounters) in every rival battle while randomizing the rest of their team."
                checked={draft.rivalCarriesStarterThroughout}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("rivalCarriesStarterThroughout", v)}
              />
            </div>
          )}

          {trainersRandomized && (
            <div className="space-y-3 border-t border-border pt-3">
              <ToggleRow
                id="rando-trainer-similar-strength"
                label="Match Original Strength (Similar BST)"
                description="Replaces each trainer Pokemon with one of roughly similar Base Stat Total so early Youngsters do not send out fully evolved monsters."
                checked={draft.trainersUsePokemonOfSimilarStrength}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("trainersUsePokemonOfSimilarStrength", v)}
              />
              {draft.trainersMod === "type_themed" && (
                <ToggleRow
                  id="rando-trainer-weight-types"
                  label="Weight Trainer Types by Species Count"
                  description="Types with more available Pokemon (like Water or Normal) appear more often than tiny types (like Ghost or Dragon), reducing repeat species."
                  checked={draft.trainersMatchTypingDistribution}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("trainersMatchTypingDistribution", v)}
                />
              )}
              <ToggleRow
                id="rando-trainer-no-legendaries"
                label="Exclude Legendaries From Trainers"
                description="Prevents opponent trainers from rolling Legendary Pokemon."
                checked={draft.trainersBlockLegendaries}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("trainersBlockLegendaries", v)}
              />
              <ToggleRow
                id="rando-trainer-no-early-wg"
                label="Block Early-Game Wonder Guard (< Lv 20)"
                description="Stops trainers below Level 20 from having Shedinja (or Wonder Guard Pokemon) before your team has decent type coverage."
                checked={draft.trainersBlockEarlyWonderGuard}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("trainersBlockEarlyWonderGuard", v)}
              />
              <ToggleStepperRow
                id="rando-trainer-e4-unique"
                label="Unique Ace Pokemon for Elite Four & Champion"
                description="Reserves 1 or 2 signature highest-level Pokemon per League member that cannot appear on any other trainer (applies to initial Pokemon League battles, not post-game rematches)."
                value={draft.eliteFourUniquePokemonNumber}
                maxActive={2}
                formatActive={(v) => `${v} unique`}
                disabled={readOnly}
                onChange={(v) => onUpdate("eliteFourUniquePokemonNumber", v)}
              />
              {caps.supportsTrainerAltFormes && (
                <ToggleRow
                  id="rando-trainer-alt-formes"
                  label="Allow Alternate Forms on Trainers"
                  description="Lets trainers use alternate forms (such as Rotom appliances or Deoxys forms)."
                  badge="Gen 4+"
                  checked={draft.allowTrainerAlternateFormes}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("allowTrainerAlternateFormes", v)}
                />
              )}
            </div>
          )}
        </SettingSection>

        <SettingSection
          title="Difficulty, Levels & Battle Format"
          subtitle="These options work even if trainer species are left unrandomized."
        >
          <ToggleSliderRow
            id="rando-trainer-level-mod"
            label="Scale Trainer Pokemon Levels"
            description="Raises or lowers every enemy trainer Pokemon's level by a percentage (popular for harder Nuzlockes: +10% to +25%)."
            checked={draft.trainersLevelModified}
            value={draft.trainersLevelModifier}
            min={-50}
            max={50}
            step={1}
            formatValue={formatSignedPercent}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("trainersLevelModified", v)}
            onValueChange={(v) => onUpdate("trainersLevelModifier", v)}
          />

          <ToggleSliderRow
            id="rando-trainer-force-evo"
            label="Force Fully Evolved Above Level"
            description="Any trainer Pokemon at or above this level is evolved to its final stage, keeping mid- and late-game fights challenging."
            checked={draft.trainersForceFullyEvolved}
            value={draft.trainersForceFullyEvolvedLevel}
            min={30}
            max={65}
            step={1}
            formatValue={(v) => `Lv ${v}+`}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("trainersForceFullyEvolved", v)}
            onValueChange={(v) => onUpdate("trainersForceFullyEvolvedLevel", v)}
          />

          <ToggleRow
            id="rando-trainer-better-movesets"
            label="Smarter Trainer Movesets"
            description="Upgrades trainer Pokemon movesets with synergistic TM, Move Tutor, Egg, and pre-evolution moves that fit their stats and ability."
            checked={draft.betterTrainerMovesets}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("betterTrainerMovesets", v)}
          />

          <ToggleRow
            id="rando-trainer-double-battles"
            label="All Trainer Battles Are Double Battles"
            description="Converts every trainer fight (except the very first Rival battle) into a 2v2 Double Battle."
            badge="Caution"
            badgeTone="warn"
            note="Keep at least 2 conscious Pokemon in your party: entering a forced Double Battle with only 1 Pokemon causes a softlock/glitch sprite in Gen 3 and Gen 4."
            checked={draft.doubleBattleMode}
            disabled={readOnly}
            onCheckedChange={(v) => onUpdate("doubleBattleMode", v)}
          />

          <div className="space-y-2.5 border-t border-border pt-3">
            <div className="text-xs font-medium text-fg">Add Extra Party Slots to Trainers</div>
            <ToggleStepperRow
              id="rando-extra-boss"
              label="Boss Trainers"
              description="Gym Leaders, Evil Team Leaders, Elite Four, and Champion (capped at 6 total Pokemon)."
              value={draft.additionalBossTrainerPokemon}
              maxActive={5}
              formatActive={(v) => `+${v} mon`}
              disabled={readOnly}
              onChange={(v) => onUpdate("additionalBossTrainerPokemon", v)}
            />
            <ToggleStepperRow
              id="rando-extra-important"
              label="Important Trainers"
              description="Rivals, Team Admins/Commanders, and major story fights."
              value={draft.additionalImportantTrainerPokemon}
              maxActive={5}
              formatActive={(v) => `+${v} mon`}
              disabled={readOnly}
              onChange={(v) => onUpdate("additionalImportantTrainerPokemon", v)}
            />
            <ToggleStepperRow
              id="rando-extra-regular"
              label="Regular Route Trainers"
              description="All standard trainers on routes, caves, and gyms."
              value={draft.additionalRegularTrainerPokemon}
              maxActive={5}
              formatActive={(v) => `+${v} mon`}
              disabled={readOnly}
              onChange={(v) => onUpdate("additionalRegularTrainerPokemon", v)}
            />
          </div>
        </SettingSection>

        <SettingSection
          title="Trainer Held Items & Cosmetics"
          subtitle="Equip enemy teams with randomized held items or shuffle trainer flavor text."
        >
          <div className="space-y-2.5">
            <ToggleRow
              id="rando-items-boss"
              label="Give Held Items to Boss Trainers"
              description="Adds or replaces held items for Gym Leaders, Team Leaders, Elite Four, and Champion."
              checked={draft.randomizeHeldItemsForBossTrainerPokemon}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("randomizeHeldItemsForBossTrainerPokemon", v)}
            />
            <ToggleRow
              id="rando-items-important"
              label="Give Held Items to Important Trainers"
              description="Adds or replaces held items for Rivals and Team Admins."
              checked={draft.randomizeHeldItemsForImportantTrainerPokemon}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("randomizeHeldItemsForImportantTrainerPokemon", v)}
            />
            <ToggleRow
              id="rando-items-regular"
              label="Give Held Items to Regular Trainers"
              description="Adds or replaces held items for everyday route trainers."
              checked={draft.randomizeHeldItemsForRegularTrainerPokemon}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("randomizeHeldItemsForRegularTrainerPokemon", v)}
            />

            {anyTrainerHeldItems && (
              <div className="space-y-2.5 rounded-md border border-border bg-surface/70 p-3">
                <ToggleRow
                  id="rando-items-sensible"
                  label="Pick Synergistic Items Only"
                  description="Only assigns items that actually help that Pokemon (for example, type-boosting items match its attacks, and resist berries match its weaknesses)."
                  checked={draft.sensibleItemsOnlyForTrainerPokemon}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("sensibleItemsOnlyForTrainerPokemon", v)}
                />
                <ToggleRow
                  id="rando-items-consumable"
                  label="Consumable Items Only"
                  description="Limits trainer held items to single-use items like Berries, Focus Sash, and White Herb."
                  checked={draft.consumableItemsOnlyForTrainerPokemon}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("consumableItemsOnlyForTrainerPokemon", v)}
                />
                <ToggleRow
                  id="rando-items-highest-only"
                  label="Ace Pokemon Only"
                  description="Gives a held item only to each trainer's highest-level Pokemon instead of their whole party."
                  checked={draft.highestLevelOnlyGetsItemsForTrainerPokemon}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("highestLevelOnlyGetsItemsForTrainerPokemon", v)}
                />
              </div>
            )}
          </div>

          <div className="space-y-2.5 border-t border-border pt-3">
            <ToggleRow
              id="rando-trainer-names"
              label="Randomize Trainer Names"
              description="Replaces individual trainer names with random names."
              checked={draft.randomizeTrainerNames}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("randomizeTrainerNames", v)}
            />
            <ToggleRow
              id="rando-trainer-classes"
              label="Randomize Trainer Class Titles"
              description="Replaces class titles (like Youngster, Hiker, or Ace Trainer) with random titles."
              checked={draft.randomizeTrainerClassNames}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("randomizeTrainerClassNames", v)}
            />
          </div>
        </SettingSection>
      </div>
    );
  }

  if (category === "moves_tms") {
    const moveGenChoices = [4, 5, 6, 7, 8, 9].filter((g) => gen === null || g > gen);
    const isMetronome = draft.movesetsMod === "metronome_only";

    return (
      <div className="space-y-4">
        <SettingSection
          title="Move Stats & Balance Updates"
          subtitle="Modify move power, accuracy, PP, type, or modernize move numbers to a later generation."
        >
          <div className="space-y-2.5">
            <ToggleRow
              id="rando-update-moves"
              label="Use Modern Move Stats"
              description="Updates existing moves' power, accuracy, and PP to match a newer generation (does not add the Fairy type or brand-new secondary effects)."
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
              <div className="ml-1 flex items-center justify-between gap-3 rounded-md border border-border bg-surface/70 px-3 py-2">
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

          <div className="grid grid-cols-1 gap-2.5 border-t border-border pt-3 sm:grid-cols-2">
            <ToggleRow
              id="rando-move-power"
              label="Randomize Move Power"
              description="Rolls new base power (mostly 20-150) for fixed-power damaging moves."
              checked={draft.randomizeMovePowers}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("randomizeMovePowers", v)}
            />
            <ToggleRow
              id="rando-move-accuracy"
              label="Randomize Move Accuracy"
              description="Randomizes accuracy while avoiding broken 100%-accurate OHKO moves."
              checked={draft.randomizeMoveAccuracies}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("randomizeMoveAccuracies", v)}
            />
            <ToggleRow
              id="rando-move-pp"
              label="Randomize Move PP"
              description="Sets each move's base PP to a random multiple of 5 between 5 and 40."
              checked={draft.randomizeMovePPs}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("randomizeMovePPs", v)}
            />
            <ToggleRow
              id="rando-move-types"
              label="Randomize Move Types"
              description="Re-rolls the elemental type of every move except Struggle."
              checked={draft.randomizeMoveTypes}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("randomizeMoveTypes", v)}
            />
            {caps.supportsPhysicalSpecialSplit && (
              <ToggleRow
                id="rando-move-category"
                label="Randomize Physical / Special Split"
                description="Randomly flips damaging moves between Physical and Special (requires Gen 4+)."
                badge="Gen 4+"
                checked={draft.randomizeMoveCategory}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("randomizeMoveCategory", v)}
              />
            )}
          </div>
        </SettingSection>

        <SettingSection
          title="Pokemon Level-Up Movesets"
          subtitle="Control the moves Pokemon learn naturally as they level up."
        >
          <ModeRadioList<MovesetsMod>
            name="Movesets mode"
            value={draft.movesetsMod}
            readOnly={readOnly}
            onChange={(v) => onUpdate("movesetsMod", v)}
            options={[
              {
                value: "unchanged",
                label: "Unchanged",
                description: "Pokemon keep their vanilla level-up learnsets.",
              },
              {
                value: "random_prefer_same_type",
                label: "Random (Preferring Same Type / STAB)",
                description:
                  "Randomizes level-up moves while strongly favoring moves that match the Pokemon's type(s). Guarantees at least one reliable early damaging move.",
              },
              {
                value: "completely_random",
                label: "Completely Random",
                description:
                  "Picks level-up moves from the entire move pool without favoring STAB types.",
              },
              {
                value: "metronome_only",
                label: "Metronome Only Mode",
                description:
                  "Every Pokemon, TM, and Move Tutor in the game knows only Metronome (buffed to 40 PP).",
              },
            ]}
          />

          {!isMetronome && (
            <div className="space-y-3 border-t border-border pt-3">
              <ToggleRow
                id="rando-moves-reorder"
                label="Sort Damaging Moves Weakest to Strongest"
                description="Arranges damaging moves in level-up learnsets so weaker attacks are learned early and heavy hitters unlock at higher levels."
                checked={draft.reorderDamagingMoves}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("reorderDamagingMoves", v)}
              />
              {draft.movesetsMod !== "unchanged" && (
                <>
                  <ToggleSliderRow
                    id="rando-moves-guaranteed-lv1"
                    label="Guarantee Level 1 Starting Moves"
                    description="Ensures every Pokemon starts with at least this many moves at Level 1 (set to 4 so every caught Pokemon starts with a full moveset)."
                    checked={draft.startWithGuaranteedMoves}
                    value={draft.guaranteedMoveCount}
                    min={2}
                    max={4}
                    step={1}
                    formatValue={(v) => `${v} moves`}
                    disabled={readOnly}
                    onCheckedChange={(v) => onUpdate("startWithGuaranteedMoves", v)}
                    onValueChange={(v) => onUpdate("guaranteedMoveCount", v)}
                  />
                  <ToggleRow
                    id="rando-moves-ban-broken"
                    label="Ban Early-Game Broken Moves"
                    description="Removes fixed-damage run-enders (Dragon Rage and SonicBoom) from randomized level-up learnsets."
                    checked={draft.blockBrokenMovesetMoves}
                    disabled={readOnly}
                    onCheckedChange={(v) => onUpdate("blockBrokenMovesetMoves", v)}
                  />
                  <ToggleSliderRow
                    id="rando-moves-good-damaging"
                    label="Force Minimum % of Solid Damaging Moves"
                    description="Guarantees at least this percentage of each randomized learnset consists of reliable damaging attacks instead of status moves."
                    checked={draft.movesetsForceGoodDamaging}
                    value={draft.movesetsGoodDamagingPercent}
                    min={0}
                    max={100}
                    step={1}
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

        <SettingSection
          title="TMs & HMs"
          subtitle="Randomize which moves TMs teach (HM moves themselves are never replaced). Compatibility below controls who can learn each TM and HM."
        >
          <ModeRadioList<TMsMod>
            name="TM moves mode"
            value={draft.tmsMod}
            readOnly={readOnly || isMetronome}
            columns={2}
            onChange={(v) => onUpdate("tmsMod", v)}
            options={[
              {
                value: "unchanged",
                label: "Keep Original TM Moves",
                description: "Every TM teaches its vanilla move.",
              },
              {
                value: "random",
                label: "Randomize TM Moves",
                description:
                  "Assigns each TM a unique new random move. HM moves are never touched.",
              },
            ]}
          />

          {draft.tmsMod === "random" && !isMetronome && (
            <div className="space-y-3 border-t border-border pt-3">
              <ToggleRow
                id="rando-tm-keep-field"
                label="Keep Utility Field-Move TMs"
                description="Leaves overworld utility TMs (such as Dig, Flash, or Teleport) unchanged."
                checked={draft.keepFieldMoveTMs}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("keepFieldMoveTMs", v)}
              />
              <ToggleRow
                id="rando-tm-ban-broken"
                label="Ban Early-Game Broken Moves in TMs"
                description="Excludes Dragon Rage and SonicBoom from randomized TMs."
                checked={draft.blockBrokenTMMoves}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("blockBrokenTMMoves", v)}
              />
              <ToggleSliderRow
                id="rando-tm-good-damaging"
                label="Force Minimum % of Solid Damaging TMs"
                description="Ensures at least this percentage of randomized TMs are reliable attacking moves."
                checked={draft.tmsForceGoodDamaging}
                value={draft.tmsGoodDamagingPercent}
                min={0}
                max={100}
                step={1}
                formatValue={(v) => `${v}%`}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("tmsForceGoodDamaging", v)}
                onValueChange={(v) => onUpdate("tmsGoodDamagingPercent", v)}
              />
            </div>
          )}

          <div className="space-y-3 border-t border-border pt-3">
            <div>
              <div className="text-xs font-medium text-fg">TM &amp; HM Learnability</div>
              <div className="text-xs text-fg-subtle">
                Choose which Pokemon are allowed to learn each TM and HM.
              </div>
            </div>
            <ModeRadioList<MoveCompatMod>
              name="TM compatibility mode"
              value={draft.tmsHmsCompatibilityMod}
              readOnly={readOnly}
              columns={2}
              onChange={(v) => onUpdate("tmsHmsCompatibilityMod", v)}
              options={[
                {
                  value: "unchanged",
                  label: "Unchanged",
                  description: "Keep vanilla TM/HM compatibility flags.",
                },
                {
                  value: "random_prefer_type",
                  label: "Random (Prefer Same Type)",
                  description:
                    "90% learnable if matching Pokemon's type, 50% for Normal moves, 25% otherwise.",
                },
                {
                  value: "completely_random",
                  label: "Completely Random (50/50)",
                  description: "Flat 50% chance for every Pokemon to learn any TM or HM.",
                },
                {
                  value: "full",
                  label: "Everyone Learns Every TM & HM",
                  description: "Every Pokemon can learn 100% of TMs and HMs.",
                },
              ]}
            />

            {draft.tmsHmsCompatibilityMod !== "full" && (
              <>
                <ToggleRow
                  id="rando-full-hm-compat"
                  label="Everyone Can Learn All HMs"
                  description="Lets any Pokemon learn Surf, Fly, Cut, Strength, Rock Smash, etc. so you cannot get stuck without a compatible HM user."
                  checked={draft.fullHMCompat}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("fullHMCompat", v)}
                />
                <ToggleRow
                  id="rando-tm-sanity"
                  label="Always Allow TMs Already Learned by Level-Up"
                  description="If a Pokemon naturally learns a move by leveling up, guarantees it can also learn that same move via TM."
                  checked={draft.tmLevelUpMoveSanity}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("tmLevelUpMoveSanity", v)}
                />
              </>
            )}

            {(draft.tmsHmsCompatibilityMod === "random_prefer_type" ||
              draft.tmsHmsCompatibilityMod === "completely_random") && (
              <ToggleRow
                id="rando-tm-follow-evos"
                label="Inherit TM Compatibility on Evolution"
                description="Evolved Pokemon keep all TMs their pre-evolution could learn, plus extra chances for newly gained types."
                checked={draft.tmsFollowEvolutions}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("tmsFollowEvolutions", v)}
              />
            )}
          </div>
        </SettingSection>

        {caps.supportsMoveTutors && (
          <SettingSection
            title="Move Tutors"
            subtitle="Randomize moves taught by Move Tutor NPCs (such as FireRed's tutors and Platinum's Shard Tutors)."
          >
            <ModeRadioList<TMsMod>
              name="Move tutor moves mode"
              value={draft.moveTutorMovesMod}
              readOnly={readOnly || isMetronome}
              columns={2}
              onChange={(v) => onUpdate("moveTutorMovesMod", v)}
              options={[
                {
                  value: "unchanged",
                  label: "Keep Original Tutor Moves",
                  description: "Move Tutors teach their original moves.",
                },
                {
                  value: "random",
                  label: "Randomize Tutor Moves",
                  description:
                    "Gives every Move Tutor a unique random move that will not duplicate TMs or HMs.",
                },
              ]}
            />

            {draft.moveTutorMovesMod === "random" && !isMetronome && (
              <div className="space-y-3 border-t border-border pt-3">
                <ToggleRow
                  id="rando-tutor-keep-field"
                  label="Keep Utility Field-Move Tutors"
                  description="Leaves field-use Move Tutors (such as Headbutt) unchanged."
                  checked={draft.keepFieldMoveTutors}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("keepFieldMoveTutors", v)}
                />
                <ToggleRow
                  id="rando-tutor-ban-broken"
                  label="Ban Early-Game Broken Tutor Moves"
                  description="Excludes Dragon Rage and SonicBoom from randomized Move Tutors."
                  checked={draft.blockBrokenTutorMoves}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("blockBrokenTutorMoves", v)}
                />
                <ToggleSliderRow
                  id="rando-tutor-good-damaging"
                  label="Force Minimum % of Solid Damaging Tutors"
                  description="Ensures at least this percentage of randomized Tutor moves are reliable damaging attacks."
                  checked={draft.tutorsForceGoodDamaging}
                  value={draft.tutorsGoodDamagingPercent}
                  min={0}
                  max={100}
                  step={1}
                  formatValue={(v) => `${v}%`}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("tutorsForceGoodDamaging", v)}
                  onValueChange={(v) => onUpdate("tutorsGoodDamagingPercent", v)}
                />
              </div>
            )}

            <div className="space-y-3 border-t border-border pt-3">
              <div>
                <div className="text-xs font-medium text-fg">Move Tutor Learnability</div>
                <div className="text-xs text-fg-subtle">
                  Choose which Pokemon can learn moves from Move Tutors.
                </div>
              </div>
              <ModeRadioList<MoveCompatMod>
                name="Move tutor compatibility mode"
                value={draft.moveTutorsCompatibilityMod}
                readOnly={readOnly}
                columns={2}
                onChange={(v) => onUpdate("moveTutorsCompatibilityMod", v)}
                options={[
                  {
                    value: "unchanged",
                    label: "Unchanged",
                    description: "Keep vanilla Move Tutor compatibility.",
                  },
                  {
                    value: "random_prefer_type",
                    label: "Random (Prefer Same Type)",
                    description:
                      "90% learnable if matching type, 50% for Normal moves, 25% otherwise.",
                  },
                  {
                    value: "completely_random",
                    label: "Completely Random (50/50)",
                    description: "Flat 50% chance for any Pokemon to learn each Tutor move.",
                  },
                  {
                    value: "full",
                    label: "Everyone Learns Every Tutor Move",
                    description: "Every Pokemon can learn every Move Tutor move.",
                  },
                ]}
              />

              {draft.moveTutorsCompatibilityMod !== "full" && (
                <ToggleRow
                  id="rando-tutor-sanity"
                  label="Always Allow Tutors Already Learned by Level-Up"
                  description="Guarantees Pokemon can learn Move Tutor moves that already appear in their level-up learnset."
                  checked={draft.tutorLevelUpMoveSanity}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("tutorLevelUpMoveSanity", v)}
                />
              )}

              {(draft.moveTutorsCompatibilityMod === "random_prefer_type" ||
                draft.moveTutorsCompatibilityMod === "completely_random") && (
                <ToggleRow
                  id="rando-tutor-follow-evos"
                  label="Inherit Tutor Compatibility on Evolution"
                  description="Evolutions retain their pre-evolution's Move Tutor compatibilities."
                  checked={draft.tutorFollowEvolutions}
                  disabled={readOnly}
                  onCheckedChange={(v) => onUpdate("tutorFollowEvolutions", v)}
                />
              )}
            </div>
          </SettingSection>
        )}
      </div>
    );
  }

  // category === "items_tweaks"
  const visibleTweaks = MISC_TWEAK_LIST.filter((tweak) =>
    isMiscTweakAvailableForGame(tweak, gameId),
  );

  return (
    <div className="space-y-4">
      <SettingSection
        title="Ground & Hidden Items"
        subtitle="Randomize Poke Ball pickups on the ground and invisible Dowsing Machine items. Key Items are never moved."
      >
        <ModeRadioList<FieldItemsMod>
          name="Field items mode"
          value={draft.fieldItemsMod}
          readOnly={readOnly}
          onChange={(v) => onUpdate("fieldItemsMod", v)}
          options={[
            {
              value: "unchanged",
              label: "Unchanged",
              description: "Leave all ground and hidden items in their normal spots.",
            },
            {
              value: "shuffle",
              label: "Shuffle Existing Pickups",
              description:
                "Swaps the existing pool of ground items and TM balls around without adding Master Balls or out-of-pool items.",
            },
            {
              value: "random",
              label: "Completely Random",
              description:
                "Fills every item ball with any non-Key item (including Master Balls and rare items). Every TM still appears at least once.",
            },
            {
              value: "random_even",
              label: "Random (Evenly Distributed)",
              description:
                "Like Completely Random, but limits duplicates so you see a much broader variety of items across the playthrough.",
            },
          ]}
        />

        {(draft.fieldItemsMod === "random" || draft.fieldItemsMod === "random_even") && (
          <div className="border-t border-border pt-3">
            <ToggleRow
              id="rando-field-ban-bad"
              label="Exclude Useless Ground Items"
              description="Removes junk items like mail and weak berries from randomized ground pickups."
              checked={draft.banBadRandomFieldItems}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("banBadRandomFieldItems", v)}
            />
          </div>
        )}
      </SettingSection>

      {caps.supportsShopRandomization && (
        <SettingSection
          title="Special Shops & Marts"
          badge="Gen 4+"
          subtitle="Modify non-standard specialty shops (like Department Stores and herbal/vitamins shops; standard Poke Ball & Potion stock stays usable)."
        >
          <ModeRadioList<ShopItemsMod>
            name="Shop items mode"
            value={draft.shopItemsMod}
            readOnly={readOnly}
            onChange={(v) => onUpdate("shopItemsMod", v)}
            options={[
              {
                value: "unchanged",
                label: "Unchanged",
                description: "Keep all shop inventories vanilla.",
              },
              {
                value: "shuffle",
                label: "Shuffle Specialty Shop Items",
                description: "Redistributes existing specialty shop items across different shops.",
              },
              {
                value: "random",
                label: "Randomize Specialty Shop Items",
                description: "Stocks specialty shops with brand-new random items.",
              },
            ]}
          />

          {draft.shopItemsMod === "random" && (
            <div className="space-y-3 border-t border-border pt-3">
              <ToggleRow
                id="rando-shop-balance-prices"
                label="Balance Shop Prices"
                description="Re-prices items that normally have broken or dirt-cheap buy prices (strongly recommended when randomizing shops)."
                checked={draft.balanceShopPrices}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("balanceShopPrices", v)}
              />
              <ToggleRow
                id="rando-shop-ban-op"
                label="Ban Overpowered Shop Items"
                description="Prevents Lucky Eggs and high-profit sellable items from appearing in shops."
                checked={draft.banOPShopItems}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("banOPShopItems", v)}
              />
              <ToggleRow
                id="rando-shop-ban-bad"
                label="Exclude Useless Shop Items"
                description="Removes mail and low-utility berries from shop shelves."
                checked={draft.banBadRandomShopItems}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("banBadRandomShopItems", v)}
              />
              <ToggleRow
                id="rando-shop-ban-regular"
                label="Exclude Standard Mart Items"
                description="Avoids filling specialty shops with everyday items already sold at regular Poke Marts."
                checked={draft.banRegularShopItems}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("banRegularShopItems", v)}
              />
              <ToggleRow
                id="rando-shop-guarantee-evo"
                label="Guarantee All Evolution Items"
                description="Ensures every Evolution Stone and held evolution item is sold in at least one shop."
                checked={draft.guaranteeEvolutionItems}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("guaranteeEvolutionItems", v)}
              />
              <ToggleRow
                id="rando-shop-guarantee-x"
                label="Guarantee All X-Battle Items"
                description="Ensures every X-stat item, Guard Spec., and Dire Hit appears in at least one shop."
                checked={draft.guaranteeXItems}
                disabled={readOnly}
                onCheckedChange={(v) => onUpdate("guaranteeXItems", v)}
              />
            </div>
          )}
        </SettingSection>
      )}

      <SettingSection
        title="Pickup Ability Drops"
        subtitle="Randomize the loot table used by Pokemon with the Pickup ability after battle."
      >
        <ModeRadioList<PickupItemsMod>
          name="Pickup items mode"
          value={draft.pickupItemsMod}
          readOnly={readOnly}
          columns={2}
          onChange={(v) => onUpdate("pickupItemsMod", v)}
          options={[
            {
              value: "unchanged",
              label: "Unchanged",
              description: "Keep the vanilla Pickup drop table.",
            },
            {
              value: "random",
              label: "Randomize Pickup Items",
              description: "Fill the Pickup table with random items.",
            },
          ]}
        />
        {draft.pickupItemsMod === "random" && (
          <div className="border-t border-border pt-3">
            <ToggleRow
              id="rando-pickup-ban-bad"
              label="Exclude Useless Pickup Items"
              description="Removes mail and low-value berries from the Pickup drop pool."
              checked={draft.banBadRandomPickupItems}
              disabled={readOnly}
              onCheckedChange={(v) => onUpdate("banBadRandomPickupItems", v)}
            />
          </div>
        )}
      </SettingSection>

      <SettingSection
        title="ROM Quality-of-Life Patches (Code Tweaks)"
        subtitle="Optional binary patches applied by PokeRandoZX. Unsupported tweaks for a given ROM are safely ignored."
      >
        <div className="space-y-3">
          {visibleTweaks.map((tweak) => (
            <ToggleRow
              key={tweak.key}
              id={`rando-tweak-${tweak.key}`}
              label={tweak.label}
              description={tweak.description}
              note={tweak.note}
              badge={tweak.gameTag}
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
