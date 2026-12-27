import {
  isBossMilestoneDefeated,
  type LiveGameScene,
  type LiveGameState,
  type LiveTrainerInfo,
} from "@lockin/domain";
import type { BizHawkRamSnapshot } from "../bridge-contracts.ts";
import type { RomBossMilestoneSpec } from "../game-contracts.ts";
import { countBadgeBits } from "./diagnostics.ts";

export function assembleLiveTrainer(
  snap: BizHawkRamSnapshot,
  scene: LiveGameScene,
  previous: LiveGameState | null,
  milestones: readonly RomBossMilestoneSpec[],
): LiveTrainerInfo | null {
  if (!snap.saveValid || !snap.trainer) return null;
  const trainer = { ...snap.trainer, badgeCount: countBadgeBits(snap.trainer.badges) };
  if (scene !== "overworld") return trainer;

  // Rival, Gym, and story boss scripts can wait through several pages of dialogue before recording a win.
  const battle = previous?.battle;
  const wonTrainerIds: number[] = [];
  if (battle?.kind === "trainer" && battle.outcome === "win") {
    if (typeof battle.trainerId === "number") wonTrainerIds.push(battle.trainerId);
    if (typeof battle.trainerId2 === "number") wonTrainerIds.push(battle.trainerId2);
  }
  const pending = previous?.trainer?.pendingMilestoneId;
  if (wonTrainerIds.length === 0 && pending === undefined) return trainer;

  const milestone = milestones.find((m) =>
    wonTrainerIds.length === 0
      ? m.id === pending
      : (m.kind === "rival" || m.kind === "gym" || m.kind === "boss") &&
        wonTrainerIds.some((id) => m.trainerIds.includes(id)),
  );
  return milestone && !isBossMilestoneDefeated(milestone, trainer)
    ? { ...trainer, pendingMilestoneId: milestone.id }
    : trainer;
}
