import { isBossMilestoneDefeated, type LiveBossProgress, type LiveGameState } from "@lockin/domain";
import type { RomBossMilestoneSpec } from "../game-contracts.ts";

// IRED Normal Mode. Keep bit 5 unused for traces that included the opening starter battle.
export const BLACK2_BOSS_MILESTONES: readonly RomBossMilestoneSpec[] = [
  {
    id: "b2_rival_ranch",
    label: "Hugh (Floccesy Ranch)",
    kind: "rival",
    aceLevel: 8,
    completion: { kind: "boss_flag", bit: 6 },
    trainerIds: [166, 167, 168],
  },
  {
    id: "b2_cheren",
    label: "Cheren (Gym 1)",
    kind: "gym",
    aceLevel: 13,
    completion: { kind: "badge", bit: 0 },
    trainerIds: [156],
  },
  {
    id: "b2_roxie",
    label: "Roxie (Gym 2)",
    kind: "gym",
    aceLevel: 18,
    completion: { kind: "badge", bit: 1 },
    trainerIds: [157],
  },
  {
    id: "b2_burgh",
    label: "Burgh (Gym 3)",
    kind: "gym",
    aceLevel: 24,
    completion: { kind: "badge", bit: 2 },
    trainerIds: [154],
  },
  {
    id: "b2_colress_route4",
    label: "Colress (Route 4)",
    kind: "boss",
    aceLevel: 23,
    completion: { kind: "boss_flag", bit: 7 },
    trainerIds: [358],
  },
  {
    id: "b2_elesa",
    label: "Elesa (Gym 4)",
    kind: "gym",
    aceLevel: 30,
    completion: { kind: "badge", bit: 3 },
    trainerIds: [153],
  },
  {
    id: "b2_charles",
    label: "Charles (Route 5)",
    kind: "boss",
    aceLevel: 26,
    completion: { kind: "boss_flag", bit: 8 },
    trainerIds: [339],
  },
  {
    id: "b2_rood",
    label: "Rood (Driftveil City)",
    kind: "boss",
    aceLevel: 27,
    completion: { kind: "boss_flag", bit: 9 },
    trainerIds: [346],
  },
  {
    id: "b2_clay",
    label: "Clay (Gym 5)",
    kind: "gym",
    aceLevel: 33,
    completion: { kind: "badge", bit: 4 },
    trainerIds: [158],
  },
  {
    id: "b2_skyla",
    label: "Skyla (Gym 6)",
    kind: "gym",
    aceLevel: 39,
    completion: { kind: "badge", bit: 5 },
    trainerIds: [155],
  },
  {
    id: "b2_rival_undella",
    label: "Hugh (Undella Town)",
    kind: "rival",
    aceLevel: 41,
    completion: { kind: "boss_flag", bit: 10 },
    trainerIds: [378, 379, 380],
  },
  {
    id: "b2_zinzolin_lacunosa",
    label: "Zinzolin & Grunt (Lacunosa Town)",
    kind: "boss",
    aceLevel: 44,
    completion: { kind: "boss_flag", bit: 11 },
    trainerIds: [705, 704],
  },
  {
    id: "b2_drayden",
    label: "Drayden (Gym 7)",
    kind: "gym",
    aceLevel: 48,
    completion: { kind: "badge", bit: 6 },
    trainerIds: [159],
  },
  {
    id: "b2_zinzolin_opelucid",
    label: "Zinzolin (Opelucid City)",
    kind: "boss",
    aceLevel: 48,
    completion: { kind: "boss_flag", bit: 12 },
    trainerIds: [584],
  },
  {
    id: "b2_shadow_opelucid",
    label: "Shadow Triad (Opelucid City)",
    kind: "boss",
    aceLevel: 48,
    completion: { kind: "boss_flag", bit: 13 },
    trainerIds: [583],
  },
  {
    id: "b2_marlon",
    label: "Marlon (Gym 8)",
    kind: "gym",
    aceLevel: 51,
    completion: { kind: "badge", bit: 7 },
    trainerIds: [160],
  },
  {
    id: "b2_zinzolin_frigate",
    label: "Zinzolin & Grunt (Plasma Frigate)",
    kind: "boss",
    aceLevel: 50,
    completion: { kind: "boss_flag", bit: 14 },
    trainerIds: [797, 347],
  },
  {
    id: "b2_zinzolin_final",
    label: "Zinzolin (Plasma Frigate)",
    kind: "boss",
    aceLevel: 51,
    completion: { kind: "boss_flag", bit: 15 },
    trainerIds: [497],
  },
  {
    id: "b2_colress_frigate",
    label: "Colress (Plasma Frigate)",
    kind: "boss",
    aceLevel: 52,
    completion: { kind: "boss_flag", bit: 16 },
    trainerIds: [344],
  },
  {
    id: "b2_shadow_frigate",
    label: "Shadow Triad (Plasma Frigate)",
    kind: "boss",
    aceLevel: 51,
    completion: { kind: "boss_flag", bit: 17 },
    trainerIds: [348, 498, 499],
  },
  {
    id: "b2_ghetsis",
    label: "Ghetsis (Giant Chasm)",
    kind: "boss",
    aceLevel: 52,
    completion: { kind: "boss_flag", bit: 18 },
    trainerIds: [345],
  },
  {
    id: "b2_rival_victory",
    label: "Hugh (Victory Road)",
    kind: "rival",
    aceLevel: 57,
    completion: { kind: "boss_flag", bit: 19 },
    trainerIds: [684, 685, 686],
  },
  {
    id: "b2_shauntal",
    label: "Shauntal (Elite Four)",
    kind: "e4",
    aceLevel: 58,
    completion: { kind: "boss_flag", bit: 0 },
    trainerIds: [38],
  },
  {
    id: "b2_grimsley",
    label: "Grimsley (Elite Four)",
    kind: "e4",
    aceLevel: 58,
    completion: { kind: "boss_flag", bit: 1 },
    trainerIds: [40],
  },
  {
    id: "b2_marshal",
    label: "Marshal (Elite Four)",
    kind: "e4",
    aceLevel: 58,
    completion: { kind: "boss_flag", bit: 2 },
    trainerIds: [39],
  },
  {
    id: "b2_caitlin",
    label: "Caitlin (Elite Four)",
    kind: "e4",
    aceLevel: 58,
    completion: { kind: "boss_flag", bit: 3 },
    trainerIds: [41],
  },
  {
    id: "b2_iris",
    label: "Champion Iris",
    kind: "champion",
    aceLevel: 59,
    completion: { kind: "boss_flag", bit: 4 },
    trainerIds: [341],
  },
];

// Rival and Gym scripts can wait through several pages of dialogue before recording a win.
export function pendingBlack2Victory(previous: LiveGameState | null, progress: LiveBossProgress) {
  const battle = previous?.battle;
  const trainerId =
    battle?.kind === "trainer" && battle.outcome === "win" ? battle.trainerId : null;
  const pending = previous?.trainer?.pendingMilestoneId;
  if (trainerId === null && pending === undefined) return null;
  const milestone = BLACK2_BOSS_MILESTONES.find((m) =>
    trainerId === null
      ? m.id === pending
      : (m.kind === "rival" || m.kind === "gym") && m.trainerIds.includes(trainerId),
  );
  return milestone && !isBossMilestoneDefeated(milestone, progress) ? milestone.id : null;
}
