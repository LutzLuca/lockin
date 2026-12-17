import {
  isBossMilestoneDefeated,
  type LiveGameScene,
  type LiveGameState,
  type LiveTrainerInfo,
} from "@lockin/domain";
import type { BizHawkRamSnapshot } from "../bridge-contracts.ts";
import type { RomBossMilestoneSpec } from "../game-contracts.ts";
import { countSetBits8 } from "./diagnostics.ts";

export function assembleLiveTrainer(
  snap: BizHawkRamSnapshot,
  scene: LiveGameScene,
  previous: LiveGameState | null,
  milestones: readonly RomBossMilestoneSpec[],
): LiveTrainerInfo | null {
  if (!snap.saveValid || !snap.trainer) return null;
  const trainer = { ...snap.trainer, badgeCount: countSetBits8(snap.trainer.badges) };
  if (scene !== "overworld") return trainer;

  // Rival and Gym scripts can wait through several pages of dialogue before recording a win.
  const battle = previous?.battle;
  const trainerId =
    battle?.kind === "trainer" && battle.outcome === "win" ? battle.trainerId : null;
  const pending = previous?.trainer?.pendingMilestoneId;
  if (trainerId === null && pending === undefined) return trainer;

  const milestone = milestones.find((m) =>
    trainerId === null
      ? m.id === pending
      : (m.kind === "rival" || m.kind === "gym") && m.trainerIds.includes(trainerId),
  );
  return milestone && !isBossMilestoneDefeated(milestone, trainer)
    ? { ...trainer, pendingMilestoneId: milestone.id }
    : trainer;
}
