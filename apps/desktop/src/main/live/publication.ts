import type { LiveGameState, SessionCapabilities } from "@lockin/domain";

export function prepareLiveUpdate(decoded: LiveGameState, capabilities: SessionCapabilities) {
  let state = decoded;
  if (!capabilities.catchOdds && decoded.battle?.catchOdds) {
    const { catchOdds: _odds, ...battle } = decoded.battle;
    state = { ...decoded, battle };
  }
  // Compare heartbeats using the same fields the session can publish.
  const fingerprint = JSON.stringify({
    epoch: state.epoch,
    scene: state.scene,
    location: state.location,
    trainer: state.trainer,
    hasPokeballs: state.hasPokeballs,
    currentBox: state.currentBox,
    boxedCount: state.boxedCount,
    warning: state.warning,
    partyUnsettled: state.partyUnsettled,
    party: state.party,
    battle: state.battle,
    e4HealingItemCount: state.e4HealingItemCount,
    repelActive: (state.repelSteps ?? 0) > 0,
  });
  return { state, fingerprint };
}
