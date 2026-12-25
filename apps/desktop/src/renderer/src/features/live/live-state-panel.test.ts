import { createElement } from "react";
import type { LiveSessionStatus } from "@lockin/domain";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import { TooltipProvider } from "../../components/ui/tooltip.tsx";
import { createPreviewApi, type PreviewScenario } from "../../dev/preview-bridge.ts";
import {
  partyMessage,
  projectBattle,
  areaSummary,
  projectPartyRows,
} from "../../lib/run-display.ts";
import { projectLinkedParty } from "../../lib/linked-party.ts";
import { projectRegionMap } from "../../lib/maps/projector.ts";
import { SINNOH_REGION_MAP } from "../../lib/maps/sinnoh.ts";
import { LiveHeaderBar } from "./live-header-bar.tsx";
import { CatchOddsTable } from "./catch-odds-popover.tsx";
import { LiveStatePanel } from "./live-state-panel.tsx";

const noop = () => undefined;

async function sample(scenario: PreviewScenario) {
  const api = createPreviewApi(scenario);
  const session = await api.getSessionStatus();
  const liveState = await api.getLiveGameState();
  const tracker = await api.getActiveTrackerView();
  const [room] = await api.listSyncRooms();
  if (!liveState || !tracker || !room) throw new Error("Missing live fixture");
  return { session, liveState, tracker, room };
}
function renderRun(
  { session, liveState, tracker, room }: Awaited<ReturnType<typeof sample>>,
  state: LiveSessionStatus["state"] = "connected",
) {
  return renderToStaticMarkup(
    createElement(
      TooltipProvider,
      null,
      createElement(LiveStatePanel, {
        session: { ...session, state },
        tracker,
        liveState,
        room,
        onSetLevelCapOverride: () => Promise.resolve(),
        onSetE4ItemsUsed: () => Promise.resolve(),
        onOpenJournal: () => undefined,
      }),
    ),
  );
}
describe("Live companion", () => {
  it("keeps the game, run, rules and both save actions outside the tools menu", async () => {
    const { session } = await sample("live-overworld");
    const renderHeader = (canSaveCheckpoint: boolean) =>
      renderToStaticMarkup(
        createElement(LiveHeaderBar, {
          session,
          gameId: "platinum",
          challengeName: "Weekend Link",
          attemptNumber: 3,
          currentWorkspace: "live",
          workspaces: [],
          activeRunning: true,
          hasRoom: true,
          liveTab: "live",
          hasActiveTracker: true,
          manualRepelActive: false,
          steadyRepelBusy: false,
          canSaveCheckpoint,
          hasTrace: false,
          pending: canSaveCheckpoint
            ? null
            : { kind: "save-close", label: "Saving & closing BizHawk..." },
          unresolvedCount: 0,
          onSelectLiveTab: noop,
          onSelectWorkspace: noop,
          onOpenRules: noop,
          onToggleSteadyRepel: noop,
          onOpenBag: noop,
          onOpenSpawner: noop,
          onSaveCheckpoint: noop,
          onOpenBackups: noop,
          onExportTrace: noop,
          onCloseSession: noop,
        }),
      );
    const html = renderHeader(true);
    expect(html).toContain("Pokémon Platinum");
    expect(html).toContain("Run 3");
    expect(html).toContain('title="Room rules"');
    expect(html).toContain('aria-label="Save checkpoint"');
    expect(html).toContain("Save &amp; close");
    expect(html).toContain('aria-label="Run tools"');
    expect(html).toContain('aria-label="Close without saving"');
    expect(html).not.toContain("Discard &amp; close");
    expect(renderHeader(false)).toContain("Saving…");
    expect(renderHeader(false)).not.toContain("Save &amp; close");
    expect(renderHeader(false).match(/<button[^>]* disabled=""/g)).toHaveLength(3);
  });
  it("keeps the active double battle visible and hides unseen reserves", async () => {
    const data = await sample("live-double-battle");
    const html = renderRun(data);
    expect(html).toContain("Double battle");
    expect(html).toContain("22/20");
    expect(html.indexOf("22/20")).toBeLessThan(html.indexOf("Double battle"));
    expect(html).toContain("1 item available");
    expect(html.indexOf("1 item available")).toBeLessThan(html.indexOf("Purugly"));
    expect(html).toContain("blur-[4px]");
    expect(html).toContain("Purugly");
    expect(html).toContain("Skuntank");
    expect(html).toContain("Unseen opponent");
    const opponent = html.slice(
      html.indexOf('aria-label="Opponent team"'),
      html.indexOf('aria-label="Party"'),
    );
    expect(opponent).toContain("Unseen opponent");
    expect(opponent).not.toContain("Bronzor");
    expect(html).toContain("Expand region map");
    expect(html).not.toMatch(/<rect[^>]+tabindex="0"/i);
    expect(opponent).not.toContain(">?<");
    expect(html.match(/in-battle/g)).toHaveLength(2);
    expect(html).not.toContain("Needs Attention");
  });
  it("switches from badges to league progress with healing controls", async () => {
    const data = await sample("live-overworld");
    const trainer = data.liveState.trainer;
    if (!trainer) throw new Error("Missing trainer");
    const html = renderRun({
      ...data,
      liveState: {
        ...data.liveState,
        trainer: { ...trainer, badges: 255, badgeCount: 8, bossProgressMask: 1 << 14 },
      },
      tracker: {
        ...data.tracker,
        activeRules: { ...data.tracker.activeRules, eliteFourOutOfBattleItemCap: 10 },
        e4GauntletActive: true,
        e4ItemsUsed: 6,
      },
    });
    expect(html).toContain("Pokémon League 1 of 5");
    expect(html).toContain("Add healing item");
  });
  it("shows a disconnected state and retains the party", async () => {
    const html = renderRun(await sample("live-overworld"), "disconnected");
    expect(html).toContain("last known state");
    expect(html).toContain("Route 205");
    expect(html).toContain("Party");
  });
  it("distinguishes a mapped unused area from missing or unsettled data", async () => {
    const { liveState, tracker } = await sample("live-overworld");
    const clean = { ...tracker, areaSlots: [], pokemon: [] };
    const node = projectRegionMap({
      spec: SINNOH_REGION_MAP,
      liveState,
      tracker: clean,
    }).nodes.find((n) => n.isPlayerHere);
    expect(areaSummary(liveState, clean, node)).toEqual({
      label: "Wild encounter open",
      variant: "open",
    });
    if (!node) throw new Error("Missing current area");
    expect(
      areaSummary(liveState, clean, {
        ...node,
        soulLinkPair: { status: "broken_failed", partners: [] },
      }),
    ).toEqual({ label: "Link broken", variant: "blocked" });
    expect(
      areaSummary(liveState, clean, {
        ...node,
        encounterStatus: "caught",
        soulLinkPair: { status: "linked_dead", partners: [] },
      }),
    ).toEqual({ label: "Encounter caught (link retired)", variant: "caught" });
    expect(areaSummary(liveState, null, node)).toBeNull();
    expect(areaSummary({ ...liveState, location: null }, clean, node)).toBeNull();
    expect(areaSummary(liveState, clean, undefined)).toBeNull();
    const waiting = { ...clean, challengeStarted: false };
    const message = { label: "Challenge hasn’t started", variant: null };
    expect(areaSummary(liveState, waiting, node)).toEqual(message);
    if (!liveState.location) throw new Error("Missing current location");
    const menu = { ...liveState, location: { ...liveState.location, settled: false } };
    expect(areaSummary(menu, waiting, undefined)).toEqual(message);
    expect(areaSummary({ ...menu, location: null }, waiting, undefined)).toEqual(message);
    expect(areaSummary({ ...menu, scene: "title" }, waiting, undefined)).toBeNull();
    expect(areaSummary(menu, clean, node)).toBeNull();
  });
  it("keeps the glyph consistent with local outcomes without a map", async () => {
    const { liveState, tracker } = await sample("live-overworld");
    const slot = tracker.areaSlots.find((s) => s.areaKey === tracker.currentAreaKey);
    if (!slot) throw new Error("Missing slot");
    const resolve = (status: typeof slot.status) =>
      areaSummary(liveState, { ...tracker, areaSlots: [{ ...slot, status }] }, undefined);
    expect(resolve("caught")?.variant).toBe("caught");
    expect(resolve("failed")).toEqual({ label: "Encounter missed", variant: "blocked" });
    expect(resolve("ignored")?.variant).toBeNull();
  });
  it("keeps local odds hidden until requested and removes access when the profile is revoked", async () => {
    const data = await sample("live-warnings");
    const odds = data.liveState.battle?.catchOdds;
    if (!odds) throw new Error("Missing wild battle odds");
    const closed = renderRun(data);
    expect(closed).toContain("View catch odds");
    expect(closed).not.toContain("40.96%");
    const session = {
      ...data.session,
      capabilities: { ...data.session.capabilities, catchOdds: false },
    };
    expect(renderRun({ ...data, session })).not.toContain("View catch odds");
    const table = renderToStaticMarkup(createElement(CatchOddsTable, odds));
    expect(table).toContain("40.96%");
    expect(table).toContain("100%");
    expect(table.indexOf("40.96%")).toBeLessThan(table.indexOf("100%"));
    const first = odds.balls[0];
    if (!first) throw new Error("Missing ball");
    const near = renderToStaticMarkup(
      createElement(CatchOddsTable, {
        ...odds,
        balls: [{ ...first, probability: 0.99994 }],
      }),
    );
    expect(near).toContain("&gt;99.99%");
    expect(near).not.toContain("100%");
  });

  it("applies duplicate and reroll rules per enemy in wild doubles", async () => {
    const data = await sample("live-warnings");
    const { liveState, tracker } = data;
    const hint = tracker.liveEncounterHint;
    const first = hint?.enemies[0];
    const battle = liveState.battle;
    const enemy = battle?.enemies[0];
    if (!hint || !first || !battle || !enemy) throw new Error("Missing wild battle");
    const wild = {
      ...battle,
      isDouble: true,
      enemies: [enemy, { ...enemy, slot: 1, speciesId: 25 }],
    };
    const paired = {
      ...hint,
      enemies: [first, { ...first, slot: 1, speciesId: 25, isDuplicateFamily: false }],
    };
    expect(projectBattle(wild, tracker, null, true).active[1]?.verdict?.label).not.toBe(
      "Eligible catch",
    );
    const shinyFirst = renderRun({
      ...data,
      liveState: {
        ...liveState,
        battle: {
          ...wild,
          enemies: [
            { ...enemy, isShiny: true },
            { ...enemy, slot: 1, speciesId: 25 },
          ],
        },
      },
      tracker: {
        ...tracker,
        liveEncounterHint: {
          ...paired,
          enemies: [
            { ...first, isShiny: true },
            { ...first, slot: 1, speciesId: 25, isDuplicateFamily: false },
          ],
        },
      },
    });
    expect(shinyFirst).toContain(`/shiny/${enemy.speciesId}.`);
    expect(shinyFirst).toContain(`Attempt ${paired.attemptsUsed}/${paired.maxAttempts}`);
    const result = projectBattle(wild, { ...tracker, liveEncounterHint: paired }, null, true);
    expect(result.active.map((a) => a.verdict?.label)).toEqual([
      "Reroll available",
      "Eligible catch",
    ]);
    expect(
      projectBattle(
        wild,
        { ...tracker, liveEncounterHint: { ...paired, attemptsUsed: 3 } },
        null,
        true,
      ).active[0]?.verdict?.label,
    ).toBe("Duplicate on final encounter");
  });
  it("aligns links by member identity when room order differs and omits offline HP", async () => {
    const { room, liveState, tracker } = await sample("live-overworld");
    const slots = projectLinkedParty({
      room,
      tracker,
      party: liveState.party,
      activePartySlots: new Set(),
      levelCap: null,
    });
    const slot = slots[0];
    if (!slot) throw new Error("Missing slot");
    const message = partyMessage({
      ...slot,
      deathState: "linked_dead",
      primaryTypeConflict: "Repeated type",
      mismatchReason: "Partner boxed",
    });
    expect(message).toContain("fallen");
    expect(message).toContain("Repeated type");
    expect(message).toContain("Partner boxed");
    const reversed = {
      ...room,
      projected: { ...room.projected, members: room.projected.members.toReversed() },
    };
    const rows = projectPartyRows(reversed, slots);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.flatMap((r) => r.links).some(Boolean)).toBe(true);
    for (const row of rows)
      for (const link of row.links) if (link) expect(link.memberId).toBe(row.id);
    const offline = projectPartyRows({ ...room, connectionState: "error" }, slots);
    for (const row of offline) {
      expect(row.location).toBe("Offline");
      for (const link of row.links) if (link) expect(link.hp).toBeNull();
    }
  });
});
