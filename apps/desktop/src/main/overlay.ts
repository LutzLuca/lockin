import {
  hasWildEncounterAreaKey,
  type AreaSlotView,
  type AttemptTrackerView,
  type LiveBattleState,
  type LiveGameState,
  type LiveLevelCapView,
  type LiveSessionStatus,
  type OverlayMode,
  type PokemonStatusCondition,
  type PresencePartyMon,
  type SoulLinkGroupView,
  type SoulLinkMemberProjection,
  type SoulLinkRoomSnapshot,
  type TrackedPokemonView,
} from "@lockin/domain";

type OverlayTone = "ok" | "warn" | "danger" | "shiny" | "info" | "muted" | "neutral";

interface OverlayBadgePill {
  readonly label: string;
  readonly tone: OverlayTone;
}

interface OverlayCapView {
  readonly label: string;
  readonly detail: string | null;
  readonly tone: OverlayTone;
}

interface OverlayEnemyRow {
  readonly label: string;
  readonly level: number;
  readonly status: string | null;
  readonly hp: number;
  readonly maxHp: number;
  readonly isActive: boolean;
  readonly isFainted: boolean;
  readonly isShiny: boolean;
  readonly spritePath: string | null;
  readonly verdictLabel: string | null;
  readonly verdictTone: OverlayTone;
  readonly verdictDetail: string | null;
  readonly verdictAttempts: string | null;
}

interface OverlayBattleView {
  readonly kind: "wild" | "trainer" | "other";
  readonly title: string;
  readonly verdictLabel: string | null;
  readonly verdictDetail: string | null;
  readonly verdictAttempts: string | null;
  readonly verdictTone: OverlayTone;
  readonly unseenCount: number;
  readonly enemies: readonly OverlayEnemyRow[];
}

interface OverlayAlertRow {
  readonly text: string;
  readonly tone: OverlayTone;
}

interface OverlayPartyLink {
  readonly partnerIndex: number;
  readonly label: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly state: "alive" | "dead" | "broken" | "grace" | "empty";
  readonly tone: OverlayTone;
  readonly spritePath: string | null;
}

interface OverlayPartyRow {
  readonly name: string;
  readonly level: number;
  readonly hp: number;
  readonly maxHp: number;
  readonly status: string | null;
  readonly capWarn: string | null;
  readonly tone: OverlayTone;
  readonly spritePath: string | null;
  readonly links: readonly OverlayPartyLink[];
  readonly extraLinksCount: number;
}

export interface OverlaySpriteNeed {
  readonly speciesId: number;
  readonly shiny: boolean;
}

interface OverlayModel {
  readonly mode: OverlayMode;
  readonly visible: boolean;
  readonly area: string | null;
  readonly areaStatus: OverlayBadgePill | null;
  readonly cap: OverlayCapView | null;
  readonly e4Items: OverlayBadgePill | null;
  readonly repel: OverlayBadgePill | null;
  readonly battle: OverlayBattleView | null;
  readonly alerts: readonly OverlayAlertRow[];
  readonly party: readonly OverlayPartyRow[];
  readonly missingSprites: readonly OverlaySpriteNeed[];
}

interface OverlayProjectionInput {
  readonly mode: OverlayMode;
  readonly session: LiveSessionStatus;
  readonly liveState: LiveGameState | null;
  readonly tracker: AttemptTrackerView | null;
  readonly room: SoulLinkRoomSnapshot | null;
  readonly hideUnseenTrainerPokemon: boolean;
  readonly timelineState?: "synced" | "buffering" | "desynced" | undefined;
  readonly resolveSpritePath?: ((speciesId: number, shiny: boolean) => string | null) | undefined;
}

const PRESERVED_UPPERCASE_WORDS = /^(TM|HM|VM|KP|AP|EP|LP|SP|X)$/i;

const STATUS_SHORT: Readonly<Record<PokemonStatusCondition, string>> = {
  sleep: "SLP",
  poison: "PSN",
  burn: "BRN",
  freeze: "FRZ",
  paralysis: "PAR",
  toxic: "TOX",
};

function formatGameName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  const lettersOnly = trimmed.replace(/[^a-zA-ZäöüÄÖÜß]/g, "");
  if (lettersOnly.length < 2 || lettersOnly !== lettersOnly.toUpperCase()) {
    return trimmed;
  }
  return trimmed.replace(/[A-Za-zÄÖÜäöüß]+(?:'[A-Za-zÄÖÜäöüß]+)?/g, (word) => {
    if (PRESERVED_UPPERCASE_WORDS.test(word)) {
      return word.toUpperCase();
    }
    return `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`;
  });
}

function formatPokemonName(displayName: string, speciesName?: string | null): string {
  const trimmed = displayName.trim();
  if (!trimmed) return displayName;
  if (speciesName) {
    const trimmedSpecies = speciesName.trim();
    if (trimmedSpecies.length > 0 && trimmed.toLowerCase() !== trimmedSpecies.toLowerCase()) {
      return trimmed;
    }
  }
  return formatGameName(trimmed);
}

function formatShortStatus(conditions: readonly PokemonStatusCondition[]): string | null {
  const first = conditions[0];
  return first ? STATUS_SHORT[first] : null;
}

function formatCapView(levelCap: LiveLevelCapView | null | undefined): OverlayCapView | null {
  if (!levelCap || levelCap.rule.kind === "none") return null;
  if (levelCap.allMilestonesCleared) {
    return { label: "All cleared", detail: null, tone: "ok" };
  }
  if (levelCap.capLevel === null) return null;

  const capText =
    levelCap.rule.kind === "flat"
      ? `${Math.max(1, levelCap.capLevel + levelCap.rule.offset)}`
      : (() => {
          const ace = Math.max(1, levelCap.capLevel + levelCap.rule.aceOffset);
          const rest = Math.max(1, Math.min(ace, levelCap.capLevel + levelCap.rule.restOffset));
          return rest !== ace ? `${ace}/${rest}` : `${ace}`;
        })();

  const violations = levelCap.violations.length;
  if (violations > 0) {
    return {
      label: `Cap ${capText}`,
      detail: `${violations} over`,
      tone: "danger",
    };
  }
  if (levelCap.inBattleGraceActive) {
    return {
      label: `Cap ${capText}`,
      detail: "Grace",
      tone: "warn",
    };
  }
  return {
    label: `Cap ${capText}`,
    detail: levelCap.milestoneLabel ? formatGameName(levelCap.milestoneLabel) : null,
    tone: "neutral",
  };
}

function isWildKind(kind: LiveBattleState["kind"]): boolean {
  return kind === "wild" || kind === "safari" || kind === "static" || kind === "roaming";
}

function deriveAreaStatus(
  liveState: LiveGameState,
  tracker: AttemptTrackerView | null,
  room: SoulLinkRoomSnapshot | null,
): OverlayBadgePill | null {
  if (liveState.battle && !isWildKind(liveState.battle.kind)) {
    return null;
  }
  if (!tracker) return null;
  if (!tracker.challengeStarted) {
    return { label: "Pre-run", tone: "muted" };
  }
  if (!liveState.location?.settled && !liveState.battle) {
    return null;
  }

  const hint = liveState.battle ? tracker.liveEncounterHint : null;
  const areaKey = hint?.areaKey ?? tracker.currentAreaKey;
  const slot: AreaSlotView | undefined = areaKey
    ? tracker.areaSlots.find(
        (s) =>
          s.areaKey === areaKey && (s.encounterKind === "wild" || s.encounterKind === "safari"),
      )
    : undefined;

  const matchingGroup =
    areaKey && room && room.phase === "active"
      ? room.projected.groups.find(
          (g) =>
            g.areaKey === areaKey &&
            (g.slotKey?.includes(":wild:") === true || g.slotKey?.includes(":safari:") === true),
        )
      : undefined;

  if (slot?.status === "ignored") {
    return { label: "Ignored", tone: "muted" };
  }
  if (matchingGroup?.status === "broken_failed") {
    return { label: "Link broken", tone: "danger" };
  }
  if (slot?.status === "caught") {
    const caught = tracker.pokemon.find((p) => p.pokemonId === slot.primaryPokemonId);
    const name = caught ? formatPokemonName(caught.displayName, caught.currentSpeciesName) : null;
    if (matchingGroup?.status === "linked_dead") {
      return { label: name ? `Retired (${name})` : "Link retired", tone: "danger" };
    }
    return { label: name ? `Caught ${name}` : "Caught", tone: "muted" };
  }
  if (matchingGroup?.status === "linked_dead") {
    return { label: "Link retired", tone: "danger" };
  }
  if (slot?.status === "failed") {
    return { label: "Missed", tone: "danger" };
  }
  if (slot?.status === "open") {
    return {
      label: slot.encounterKind === "safari" ? "Safari open" : "Wild open",
      tone: "ok",
    };
  }
  if (
    areaKey &&
    tracker.pokemon.some((p) => p.unresolved && p.status !== "ignored" && p.areaKey === areaKey)
  ) {
    return { label: "Check Journal", tone: "warn" };
  }
  if (hint && hint.slotStatus === "open") {
    if (hint.encounterKind === "safari") return { label: "Safari open", tone: "ok" };
    if (hint.encounterKind === "wild") return { label: "Wild open", tone: "ok" };
  }
  if (!slot && hasWildEncounterAreaKey(areaKey)) {
    return { label: "Wild open", tone: "ok" };
  }
  return null;
}

function resolveDupeOwnerDetail(
  familyRootId: number,
  tracker: AttemptTrackerView | null,
  room: SoulLinkRoomSnapshot | null,
): string | null {
  if (room && room.phase === "active") {
    const owners = room.projected.sharedExcludedFamilyOwners[familyRootId];
    if (owners && owners.length > 0) {
      const details: string[] = [];
      for (const ownerName of owners) {
        const member = room.projected.members.find((m) => m.displayName === ownerName);
        const matched = member?.tracker?.pokemon.find(
          (p) => p.familyRootId === familyRootId && p.status !== "ignored",
        );
        const label = member?.isLocal ? "You" : ownerName;
        details.push(matched ? `${label}: ${formatGameName(matched.currentSpeciesName)}` : label);
      }
      if (details.length > 0) return details.slice(0, 2).join(", ");
    }
  }
  const localMatch = tracker?.pokemon.find(
    (p) => p.familyRootId === familyRootId && p.status !== "ignored",
  );
  return localMatch ? formatGameName(localMatch.currentSpeciesName) : "Duplicate family";
}

function deriveTrainerAllowance(
  battle: LiveBattleState,
  tracker: AttemptTrackerView | null,
): { readonly label: string; readonly tone: OverlayTone } | null {
  if (battle.kind !== "trainer") return null;
  const mode = tracker?.activeRules.inBattleItems ?? "mirror_opponent";
  if (mode === "unlimited") return null;

  const trainerUsed = battle.trainerItemsUsed;
  const playerUsed = battle.playerItemsUsed;

  if (mode === "none") {
    if (playerUsed !== undefined && playerUsed > 0) {
      return {
        label: `${playerUsed} banned ${playerUsed === 1 ? "item" : "items"}`,
        tone: "danger",
      };
    }
    return { label: "No items", tone: "muted" };
  }

  if (trainerUsed === undefined || playerUsed === undefined) {
    return { label: "Mirror items", tone: "muted" };
  }

  const remaining = trainerUsed - playerUsed;
  if (remaining < 0) {
    return { label: `${-remaining} over item cap`, tone: "danger" };
  }
  if (remaining === 0) {
    return { label: "0 items left", tone: "muted" };
  }
  return {
    label: `${remaining} ${remaining === 1 ? "item" : "items"} left`,
    tone: "ok",
  };
}

interface WildVerdict {
  readonly kind: "shiny" | "eligible" | "dupes" | "blocked" | "neutral";
  readonly label: string;
  readonly detail: string | null;
  readonly attempts: string | null;
  readonly tone: OverlayTone;
}

function buildWildEnemyVerdict(
  battle: LiveBattleState,
  enemy: LiveBattleState["enemies"][number] | null,
  tracker: AttemptTrackerView | null,
  room: SoulLinkRoomSnapshot | null,
): WildVerdict {
  const hint = tracker?.liveEncounterHint ?? null;
  const shinyClause = tracker?.activeRules.shinyClause ?? "joker";

  if (enemy && enemy.hp <= 0) {
    return { kind: "neutral", label: "KO", detail: null, attempts: null, tone: "muted" };
  }

  const hintEnemy =
    hint && enemy
      ? (hint.enemies.find((e) => e.slot === enemy.slot && e.speciesId === enemy.speciesId) ?? null)
      : null;

  if (hint && (!enemy || hintEnemy)) {
    const attempts =
      !hint.exemptFromDupes && hint.maxAttempts !== null
        ? `${hint.attemptsUsed}/${hint.maxAttempts}`
        : null;

    const isShiny = hintEnemy ? hintEnemy.isShiny : hint.enemies.some((e) => e.isShiny);
    if (isShiny && shinyClause !== "off") {
      return {
        kind: "shiny",
        label: shinyClause === "joker" ? "Shiny Joker" : "Shiny Clause",
        detail: null,
        attempts: null,
        tone: "shiny",
      };
    }
    if (!hint.challengeStarted) {
      return {
        kind: "neutral",
        label: "Pre-run",
        detail: "Before Poké Balls",
        attempts: null,
        tone: "muted",
      };
    }
    if (hint.linkBrokenReason) {
      return {
        kind: "blocked",
        label: "Link broken",
        detail: hint.linkBrokenReason,
        attempts: null,
        tone: "danger",
      };
    }
    if (hint.slotStatus !== "open") {
      const label =
        hint.slotStatus === "caught"
          ? "Area caught"
          : hint.slotStatus === "failed"
            ? "Area failed"
            : "Area ignored";
      return {
        kind: "blocked",
        label,
        detail: null,
        attempts: null,
        tone: hint.slotStatus === "failed" ? "danger" : "muted",
      };
    }
    const isDupe = hintEnemy
      ? hintEnemy.isDuplicateFamily
      : hint.enemies.length > 0 && hint.enemies.every((e) => e.isDuplicateFamily);
    if (isDupe && !hint.exemptFromDupes) {
      const familyRootId = hintEnemy?.familyRootId ?? hint.enemies[0]?.familyRootId;
      const capHit = hint.maxAttempts !== null && hint.attemptsUsed >= hint.maxAttempts;
      return {
        kind: "dupes",
        label: capHit ? "Dupes (Final)" : "Dupes Reroll",
        detail:
          familyRootId !== undefined ? resolveDupeOwnerDetail(familyRootId, tracker, room) : null,
        attempts,
        tone: capHit ? "danger" : "warn",
      };
    }
    return {
      kind: "eligible",
      label: hint.exemptFromDupes ? "Exempt Catch" : "Eligible Catch",
      detail: null,
      attempts,
      tone: "ok",
    };
  }

  if (enemy?.isShiny && shinyClause !== "off") {
    return {
      kind: "shiny",
      label: shinyClause === "joker" ? "Shiny Joker" : "Shiny Clause",
      detail: null,
      attempts: null,
      tone: "shiny",
    };
  }

  const targetKind =
    battle.kind === "safari"
      ? "safari"
      : battle.kind === "roaming"
        ? "roaming"
        : battle.kind === "static"
          ? "static"
          : "wild";
  const slot = tracker?.currentAreaKey
    ? tracker.areaSlots.find(
        (s) => s.areaKey === tracker.currentAreaKey && s.encounterKind === targetKind,
      )
    : undefined;
  if (slot && slot.status !== "open") {
    return {
      kind: "blocked",
      label:
        slot.status === "caught"
          ? "Area caught"
          : slot.status === "failed"
            ? "Area failed"
            : "Area ignored",
      detail: null,
      attempts: null,
      tone: slot.status === "failed" ? "danger" : "muted",
    };
  }
  if (tracker && !tracker.challengeStarted) {
    return { kind: "neutral", label: "Pre-run", detail: null, attempts: null, tone: "muted" };
  }
  return {
    kind: "neutral",
    label:
      battle.outcome === "captured"
        ? "Caught"
        : battle.outcome === "fled" || battle.outcome === "enemy_fled"
          ? "Fled"
          : "Wild",
    detail: null,
    attempts: null,
    tone: "muted",
  };
}

function summarizeWildBattleVerdict(
  battle: LiveBattleState,
  enemyRows: readonly {
    readonly row: OverlayEnemyRow;
    readonly verdict: WildVerdict;
  }[],
  tracker: AttemptTrackerView | null,
  room: SoulLinkRoomSnapshot | null,
): WildVerdict {
  const alive = enemyRows.filter((e) => !e.row.isFainted);
  if (alive.length === 0) {
    return buildWildEnemyVerdict(battle, null, tracker, room);
  }
  if (alive.length === 1) {
    const single = alive[0];
    if (single) return single.verdict;
  }

  // Multiple living wild enemies (double wild encounter): avoid misattributing one enemy's
  // shiny/eligible/dupe status to the other enemy.
  const shiny = alive.filter((e) => e.verdict.kind === "shiny");
  if (shiny.length === alive.length && shiny[0]) {
    return shiny[0].verdict;
  }
  if (shiny.length === 1 && shiny[0]) {
    return {
      kind: "shiny",
      label: `Shiny: ${shiny[0].row.label}`,
      detail: null,
      attempts: null,
      tone: "shiny",
    };
  }

  const eligible = alive.filter((e) => e.verdict.kind === "eligible");
  const dupes = alive.filter((e) => e.verdict.kind === "dupes");
  if (eligible.length === alive.length && eligible[0]) {
    return eligible[0].verdict;
  }
  if (dupes.length === alive.length && dupes[0]) {
    return dupes[0].verdict;
  }
  if (eligible.length === 1 && eligible[0]) {
    return {
      kind: "eligible",
      label: `Catch ${eligible[0].row.label}`,
      detail: dupes[0] ? `${dupes[0].row.label}: dupe` : null,
      attempts: eligible[0].verdict.attempts,
      tone: "ok",
    };
  }

  const first = alive[0];
  return first ? first.verdict : buildWildEnemyVerdict(battle, null, tracker, room);
}

function enemyDisplayRank(enemy: OverlayEnemyRow): number {
  return enemy.isActive && !enemy.isFainted ? 0 : !enemy.isFainted ? 1 : 2;
}

const LINK_SEVERITY_RANK: Readonly<Record<OverlayPartyLink["state"], number>> = {
  dead: 0,
  broken: 0,
  grace: 1,
  alive: 2,
  empty: 3,
};

function buildBattleView(
  battle: LiveBattleState,
  tracker: AttemptTrackerView | null,
  room: SoulLinkRoomSnapshot | null,
  hideUnseenTrainerPokemon: boolean,
  lookupSprite: (speciesId: number, shiny: boolean) => string | null,
): OverlayBattleView {
  const isWild = isWildKind(battle.kind);
  const isTrainer = battle.kind === "trainer";

  const title = battle.isPartner
    ? "Partner battle"
    : battle.isDouble
      ? isWild
        ? "Wild pair"
        : "Double battle"
      : isWild
        ? battle.kind === "safari"
          ? "Safari"
          : battle.kind === "static"
            ? "Static"
            : battle.kind === "roaming"
              ? "Roaming"
              : "Wild encounter"
        : isTrainer
          ? "Trainer battle"
          : battle.kind === "tutorial"
            ? "Tutorial"
            : battle.kind === "unsupported"
              ? "Special battle"
              : "Battle";

  if (isWild) {
    const wildRows: { readonly row: OverlayEnemyRow; readonly verdict: WildVerdict }[] = [];
    for (const enemy of battle.enemies) {
      const isActive = battle.activeEnemyIndices.includes(enemy.slot);
      if (!isActive && battle.enemies.length > 1) continue;
      const verdict = buildWildEnemyVerdict(battle, enemy, tracker, room);
      wildRows.push({
        verdict,
        row: {
          label: formatGameName(enemy.speciesName),
          level: enemy.level,
          status: formatShortStatus(enemy.statusConditions),
          hp: enemy.hp,
          maxHp: enemy.maxHp,
          isActive,
          isFainted: enemy.hp <= 0,
          isShiny: enemy.isShiny,
          spritePath: enemy.speciesId > 0 ? lookupSprite(enemy.speciesId, enemy.isShiny) : null,
          verdictLabel: verdict.label,
          verdictTone: verdict.tone,
          verdictDetail: verdict.detail,
          verdictAttempts: verdict.attempts,
        },
      });
    }

    // Prioritize living wild targets first so a fainted sidekick never steals the primary slot.
    wildRows.sort((a, b) => Number(a.row.isFainted) - Number(b.row.isFainted));
    const summary = summarizeWildBattleVerdict(battle, wildRows, tracker, room);

    return {
      kind: "wild",
      title,
      verdictLabel: summary.label,
      verdictDetail: summary.detail,
      verdictAttempts: summary.attempts,
      verdictTone: summary.tone,
      unseenCount: 0,
      enemies: wildRows.map((e) => e.row),
    };
  }

  const enemies: OverlayEnemyRow[] = [];
  let unseenCount = 0;

  for (const enemy of battle.enemies) {
    const isActive = battle.activeEnemyIndices.includes(enemy.slot);
    const isSeen = isActive || battle.seenEnemyIndices.includes(enemy.slot);
    if (isTrainer && hideUnseenTrainerPokemon && !isSeen) {
      unseenCount += 1;
      continue;
    }
    enemies.push({
      label: formatGameName(enemy.speciesName),
      level: enemy.level,
      status: formatShortStatus(enemy.statusConditions),
      hp: enemy.hp,
      maxHp: enemy.maxHp,
      isActive,
      isFainted: enemy.hp <= 0,
      isShiny: enemy.isShiny,
      spritePath: enemy.speciesId > 0 ? lookupSprite(enemy.speciesId, enemy.isShiny) : null,
      verdictLabel: null,
      verdictTone: "neutral",
      verdictDetail: null,
      verdictAttempts: null,
    });
  }

  // Keep active opponents first, then other alive revealed opponents, then fainted ones,
  // so constrained sidebars never drop the active enemy behind 4 KO'd slots.
  const orderedEnemies = enemies.toSorted((a, b) => enemyDisplayRank(a) - enemyDisplayRank(b));

  const allowance = deriveTrainerAllowance(battle, tracker);
  return {
    kind: isTrainer ? "trainer" : "other",
    title,
    verdictLabel: allowance?.label ?? null,
    verdictDetail: null,
    verdictAttempts: null,
    verdictTone: allowance?.tone ?? "neutral",
    unseenCount,
    enemies: orderedEnemies,
  };
}

interface RankedAlert {
  readonly priority: number;
  readonly text: string;
  readonly tone: OverlayTone;
}

function buildAlerts(
  session: LiveSessionStatus,
  tracker: AttemptTrackerView | null,
  room: SoulLinkRoomSnapshot | null,
  partyAlerts: readonly RankedAlert[],
): readonly OverlayAlertRow[] {
  const ranked: RankedAlert[] = [];
  const seen = new Set<string>();
  const push = (priority: number, text: string, tone: OverlayTone) => {
    const key = text.trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    ranked.push({ priority, text: key, tone });
  };

  if (session.restoreFailed) {
    push(0, "Checkpoint restore failed", "danger");
  }

  const wipedMember =
    room && room.phase === "active" && room.projected.runNumber === room.activeRunNumber
      ? room.projected.members.find((m) =>
          (m.isLocal && tracker && m.boundAttemptId === tracker.attemptId
            ? tracker.wipes
            : (m.tracker?.wipes ?? [])
          ).some((w) => w.enforced),
        )
      : undefined;

  if (wipedMember) {
    push(
      1,
      wipedMember.isLocal ? "Run wiped (You)" : `Run wiped (${wipedMember.displayName})`,
      "danger",
    );
  } else if (tracker?.warnings.some((w) => w.code === "party_wipe")) {
    push(1, "Party wiped", "danger");
  }

  for (const alert of partyAlerts) {
    push(alert.priority, alert.text, alert.tone);
  }

  for (const w of tracker?.warnings ?? []) {
    if (w.code === "party_wipe") continue;
    const isCritical = w.code === "dead_in_party" || w.code === "e4_item_cap_exceeded";
    push(isCritical ? 2 : 5, w.message, isCritical ? "danger" : "warn");
  }

  if (room && room.phase === "active" && room.connectionState !== "connected") {
    push(4, `Soul Link ${room.connectionState}`, "warn");
  }

  if (room && room.phase === "active") {
    for (const w of room.projected.warnings) {
      if (w.code === "primary_type_conflict" || w.code === "party_link_mismatch") {
        push(5, w.message, "warn");
      }
    }
  }

  ranked.sort((a, b) => a.priority - b.priority);
  return ranked.slice(0, 3).map(({ text, tone }) => ({ text, tone }));
}

function resolvePartnerMonState(
  member: SoulLinkMemberProjection,
  pokemonId: string | null,
  speciesId: number | null,
  displayNameMon: string | null,
  room: SoulLinkRoomSnapshot,
): {
  readonly livePartyMon: PresencePartyMon | null;
  readonly trackedMon: TrackedPokemonView | null;
} {
  const trackedMon = pokemonId
    ? (member.tracker?.pokemon.find((p) => p.pokemonId === pokemonId) ?? null)
    : null;
  if (
    !member.connected ||
    room.connectionState !== "connected" ||
    !member.telemetry ||
    member.telemetry.runNumber !== room.projected.runNumber ||
    (member.boundAttemptId !== null && member.telemetry.attemptId !== member.boundAttemptId)
  ) {
    return { livePartyMon: null, trackedMon };
  }
  if (trackedMon) {
    const exact =
      member.telemetry.party.find((p) => p.instanceKey === trackedMon.instanceKey) ?? null;
    return { livePartyMon: exact, trackedMon };
  }
  if (speciesId !== null && displayNameMon) {
    const matches = member.telemetry.party.filter(
      (p) => p.speciesId === speciesId && p.displayName === displayNameMon,
    );
    if (matches.length === 1) {
      return { livePartyMon: matches[0] ?? null, trackedMon: null };
    }
  }
  return { livePartyMon: null, trackedMon: null };
}

function buildParty(
  liveState: LiveGameState,
  tracker: AttemptTrackerView | null,
  room: SoulLinkRoomSnapshot | null,
  lookupSprite: (speciesId: number, shiny: boolean) => string | null,
): {
  readonly party: readonly OverlayPartyRow[];
  readonly partyAlerts: readonly RankedAlert[];
} {
  const isActiveRoom = Boolean(room && room.phase === "active");
  const localMemberId = isActiveRoom ? (room?.projected.localMemberId ?? null) : null;
  const localMember: SoulLinkMemberProjection | undefined =
    isActiveRoom && localMemberId
      ? room?.projected.members.find((m) => m.memberId === localMemberId)
      : undefined;

  const activePartnerMembers: SoulLinkMemberProjection[] = [];
  if (isActiveRoom && room) {
    for (const member of room.projected.members) {
      if (member.isLocal || member.leftAtMs !== null) continue;
      activePartnerMembers.push(member);
    }
  }

  const trackedByInstance = new Map<string, TrackedPokemonView>();
  for (const mon of tracker?.pokemon ?? []) {
    trackedByInstance.set(mon.instanceKey, mon);
  }

  const capViolationByInstance = new Map<string, number>();
  for (const v of tracker?.levelCap?.violations ?? []) {
    capViolationByInstance.set(v.instanceKey, v.maxAllowedLevel);
  }

  const groupByLocalPokemonId = new Map<string, SoulLinkGroupView>();
  if (isActiveRoom && room && localMemberId) {
    for (const group of room.projected.groups) {
      for (const slot of group.members) {
        if (slot.memberId === localMemberId && slot.pokemonId) {
          groupByLocalPokemonId.set(slot.pokemonId, group);
        }
      }
    }
  }

  const partyAlerts: RankedAlert[] = [];
  const party: OverlayPartyRow[] = liveState.party.slice(0, 6).map((mon) => {
    const name = mon.isEgg ? "Egg" : formatPokemonName(mon.displayName, mon.speciesName);
    const tracked = trackedByInstance.get(mon.instanceKey);
    const effective = tracked ? localMember?.pokemonEffectiveStatus[tracked.pokemonId] : undefined;
    const isDead =
      tracked?.status === "dead" ||
      effective === "dead" ||
      effective === "linked_dead" ||
      effective === "link_broken";
    const isGrace = effective === "linked_dead_grace";
    const maxAllowedLevel = capViolationByInstance.get(mon.instanceKey);
    const capWarn = maxAllowedLevel !== undefined ? `>${maxAllowedLevel}` : null;

    if (effective === "linked_dead_grace") {
      partyAlerts.push({ priority: 3, text: `Retire ${name} after battle`, tone: "warn" });
    } else if (effective === "linked_dead") {
      partyAlerts.push({ priority: 2, text: `${name}: linked dead`, tone: "danger" });
    } else if (effective === "link_broken") {
      partyAlerts.push({ priority: 2, text: `${name}: link broken`, tone: "danger" });
    } else if (tracked?.status === "dead" || effective === "dead") {
      partyAlerts.push({ priority: 2, text: `Remove ${name} (dead)`, tone: "danger" });
    }

    let tone: OverlayTone = "neutral";
    if (isDead || (!mon.isEgg && mon.hp <= 0) || capWarn !== null) {
      tone = "danger";
    } else if (isGrace) {
      tone = "warn";
    }

    const allLinks: OverlayPartyLink[] = [];
    if (tracked && isActiveRoom && room && activePartnerMembers.length > 0) {
      const group = groupByLocalPokemonId.get(tracked.pokemonId);
      for (let partnerIndex = 0; partnerIndex < activePartnerMembers.length; partnerIndex++) {
        const partnerMember = activePartnerMembers[partnerIndex];
        if (!partnerMember) continue;
        const slot = group?.members.find((m) => m.memberId === partnerMember.memberId);
        if (!slot) {
          allLinks.push({
            partnerIndex,
            label: "Unlinked",
            hp: -1,
            maxHp: -1,
            state: "empty",
            tone: "muted",
            spritePath: null,
          });
          continue;
        }
        const { livePartyMon, trackedMon } = resolvePartnerMonState(
          partnerMember,
          slot.pokemonId,
          slot.speciesId,
          slot.displayNameMon,
          room,
        );
        const isPartnerEgg = trackedMon?.isEgg === true || livePartyMon?.isEgg === true;
        const spritePath =
          !isPartnerEgg && slot.speciesId !== null && slot.speciesId > 0
            ? lookupSprite(slot.speciesId, slot.isShiny)
            : null;
        const liveHp =
          !isPartnerEgg && livePartyMon && livePartyMon.maxHp > 0
            ? { hp: livePartyMon.hp, maxHp: livePartyMon.maxHp }
            : { hp: -1, maxHp: -1 };

        if (slot.status === "failed") {
          allLinks.push({
            partnerIndex,
            label: "Missed",
            hp: -1,
            maxHp: -1,
            state: "broken",
            tone: "danger",
            spritePath,
          });
        } else if (slot.status === "link_broken") {
          allLinks.push({
            partnerIndex,
            label: "Broken",
            hp: -1,
            maxHp: -1,
            state: "broken",
            tone: "danger",
            spritePath,
          });
        } else if (
          slot.status === "dead" ||
          slot.status === "linked_dead" ||
          (!isPartnerEgg && liveHp.maxHp > 0 && liveHp.hp <= 0)
        ) {
          const pName = isPartnerEgg
            ? "Egg"
            : slot.displayNameMon
              ? formatPokemonName(slot.displayNameMon, slot.speciesName)
              : "KO";
          allLinks.push({
            partnerIndex,
            label: pName,
            hp: isPartnerEgg ? -1 : 0,
            maxHp: liveHp.maxHp,
            state: "dead",
            tone: "danger",
            spritePath,
          });
        } else if (slot.status === "linked_dead_grace") {
          const pName = isPartnerEgg
            ? "Egg"
            : slot.displayNameMon
              ? formatPokemonName(slot.displayNameMon, slot.speciesName)
              : "Retire";
          allLinks.push({
            partnerIndex,
            label: pName,
            hp: liveHp.hp,
            maxHp: liveHp.maxHp,
            state: "grace",
            tone: "warn",
            spritePath,
          });
        } else if (isPartnerEgg) {
          allLinks.push({
            partnerIndex,
            label: "Egg",
            hp: -1,
            maxHp: -1,
            state: "alive",
            tone: "muted",
            spritePath: null,
          });
        } else if (slot.displayNameMon) {
          allLinks.push({
            partnerIndex,
            label: formatPokemonName(slot.displayNameMon, slot.speciesName),
            hp: liveHp.hp,
            maxHp: liveHp.maxHp,
            state: "alive",
            tone: "muted",
            spritePath,
          });
        } else {
          allLinks.push({
            partnerIndex,
            label: "Waiting",
            hp: -1,
            maxHp: -1,
            state: "empty",
            tone: "muted",
            spritePath: null,
          });
        }
      }
    }

    // Keep up to 2 visual link tiles, surfacing critical partner states (KO/broken/grace) first
    // in 4+ player rooms while reporting omitted partners via extraLinksCount.
    let visibleLinks = allLinks;
    let extraLinksCount = 0;
    if (allLinks.length > 2) {
      const prioritized = allLinks.toSorted((a, b) => {
        const diff = LINK_SEVERITY_RANK[a.state] - LINK_SEVERITY_RANK[b.state];
        return diff !== 0 ? diff : a.partnerIndex - b.partnerIndex;
      });
      const topTwo: OverlayPartyLink[] = [];
      for (let idx = 0; idx < 2; idx++) {
        const item = prioritized[idx];
        if (!item) break;
        topTwo.push({
          partnerIndex: idx,
          label: item.label,
          hp: item.hp,
          maxHp: item.maxHp,
          state: item.state,
          tone: item.tone,
          spritePath: item.spritePath,
        });
      }
      visibleLinks = topTwo;
      extraLinksCount = allLinks.length - 2;
    }

    return {
      name,
      level: mon.level,
      hp: mon.hp,
      maxHp: mon.maxHp,
      status: formatShortStatus(mon.statusConditions),
      capWarn,
      tone,
      spritePath: !mon.isEgg && mon.speciesId > 0 ? lookupSprite(mon.speciesId, mon.isShiny) : null,
      links: visibleLinks,
      extraLinksCount,
    };
  });

  return { party, partyAlerts };
}

export function buildOverlayModel(input: OverlayProjectionInput): OverlayModel {
  const {
    mode,
    session,
    liveState,
    tracker,
    room,
    hideUnseenTrainerPokemon,
    timelineState = "synced",
    resolveSpritePath,
  } = input;
  if (mode === "off") {
    return {
      mode: "off",
      visible: false,
      area: null,
      areaStatus: null,
      cap: null,
      e4Items: null,
      repel: null,
      battle: null,
      alerts: [],
      party: [],
      missingSprites: [],
    };
  }

  // Never display potentially stale gameplay advice when checkpoint restore failed or the
  // tracker timeline is desynchronized; surface a dedicated error-only alert instead.
  if (session.restoreFailed || timelineState === "desynced") {
    const message = session.restoreFailed
      ? "Checkpoint restore failed"
      : "Tracker timeline out of sync";
    return {
      mode,
      visible: true,
      area: null,
      areaStatus: null,
      cap: null,
      e4Items: null,
      repel: null,
      battle: null,
      alerts: [{ text: message, tone: "danger" }],
      party: [],
      missingSprites: [],
    };
  }

  if (timelineState === "buffering") {
    return {
      mode,
      visible: false,
      area: null,
      areaStatus: null,
      cap: null,
      e4Items: null,
      repel: null,
      battle: null,
      alerts: [],
      party: [],
      missingSprites: [],
    };
  }

  const hasSave =
    liveState !== null && liveState.scene !== "booting" && liveState.scene !== "title";
  if (!hasSave) {
    return {
      mode,
      visible: false,
      area: null,
      areaStatus: null,
      cap: null,
      e4Items: null,
      repel: null,
      battle: null,
      alerts: [],
      party: [],
      missingSprites: [],
    };
  }

  const missingSprites: OverlaySpriteNeed[] = [];
  const seenSpriteKeys = new Set<string>();
  const lookupSprite = (speciesId: number, shiny: boolean): string | null => {
    if (!resolveSpritePath) return null;
    const found = resolveSpritePath(speciesId, shiny);
    if (found) return found;
    const key = `${speciesId}:${shiny ? 1 : 0}`;
    if (!seenSpriteKeys.has(key)) {
      seenSpriteKeys.add(key);
      missingSprites.push({ speciesId, shiny });
    }
    return null;
  };

  const rawArea = liveState.battle?.locationName || liveState.location?.name || null;
  const area = rawArea ? formatGameName(rawArea) : null;
  const areaStatus = deriveAreaStatus(liveState, tracker, room);
  const cap = formatCapView(tracker?.levelCap);

  const e4Cap = tracker?.activeRules.eliteFourOutOfBattleItemCap ?? null;
  const e4Used = tracker?.e4ItemsUsed ?? 0;
  const e4Items: OverlayBadgePill | null =
    e4Cap !== null && (tracker?.e4GauntletActive || e4Used > 0)
      ? {
          label: `E4 ${e4Used}/${e4Cap}`,
          tone: e4Used > e4Cap ? "danger" : "neutral",
        }
      : null;

  const repel: OverlayBadgePill | null = session.steadyRepel.enabled
    ? {
        label: session.steadyRepel.pending ? "Repel..." : "Steady Repel",
        tone: session.steadyRepel.pending ? "warn" : "info",
      }
    : null;

  const battle = liveState.battle
    ? buildBattleView(liveState.battle, tracker, room, hideUnseenTrainerPokemon, lookupSprite)
    : null;

  const { party, partyAlerts } = buildParty(liveState, tracker, room, lookupSprite);
  const alerts = buildAlerts(session, tracker, room, partyAlerts);

  return {
    mode,
    visible: true,
    area,
    areaStatus,
    cap,
    e4Items,
    repel,
    battle,
    alerts,
    party,
    missingSprites,
  };
}

function cleanField(value: string | null | undefined): string {
  if (!value) return "";
  return value.replaceAll(/[\r\n\t]+/g, " ").trim();
}

export const OFF_OVERLAY_COMMAND = `OVERLAY:${Buffer.from("M\toff\t0", "utf8").toString("base64")}`;

export function serializeOverlayCommand(model: OverlayModel): string {
  const lines: string[] = [`M\t${model.mode}\t${model.visible ? "1" : "0"}`];

  if (model.visible) {
    lines.push(
      [
        "H",
        cleanField(model.area),
        cleanField(model.areaStatus?.label),
        model.areaStatus?.tone ?? "",
        cleanField(model.cap?.label),
        cleanField(model.cap?.detail),
        model.cap?.tone ?? "",
        cleanField(model.e4Items?.label),
        model.e4Items?.tone ?? "",
        cleanField(model.repel?.label),
        model.repel?.tone ?? "",
      ].join("\t"),
    );

    if (model.battle) {
      lines.push(
        [
          "B",
          model.battle.kind,
          cleanField(model.battle.title),
          cleanField(model.battle.verdictLabel),
          cleanField(model.battle.verdictDetail),
          cleanField(model.battle.verdictAttempts),
          model.battle.verdictTone,
          String(model.battle.unseenCount),
        ].join("\t"),
      );
      for (const enemy of model.battle.enemies) {
        const flags =
          (enemy.isActive ? "A" : "") + (enemy.isFainted ? "F" : "") + (enemy.isShiny ? "S" : "");
        lines.push(
          [
            "E",
            cleanField(enemy.label),
            String(enemy.level),
            cleanField(enemy.status),
            String(enemy.hp),
            String(enemy.maxHp),
            flags,
            cleanField(enemy.spritePath),
            cleanField(enemy.verdictLabel),
            enemy.verdictTone,
            cleanField(enemy.verdictDetail),
            cleanField(enemy.verdictAttempts),
          ].join("\t"),
        );
      }
    }

    for (const alert of model.alerts) {
      lines.push(["A", alert.tone, cleanField(alert.text)].join("\t"));
    }

    for (let idx = 0; idx < model.party.length; idx++) {
      const mon = model.party[idx];
      if (!mon) continue;
      lines.push(
        [
          "P",
          cleanField(mon.name),
          String(mon.level),
          String(mon.hp),
          String(mon.maxHp),
          cleanField(mon.status),
          mon.tone,
          cleanField(mon.spritePath),
          cleanField(mon.capWarn),
          String(mon.extraLinksCount),
        ].join("\t"),
      );
      for (const link of mon.links) {
        lines.push(
          [
            "K",
            String(idx + 1),
            String(link.partnerIndex + 1),
            cleanField(link.label),
            String(link.hp),
            String(link.maxHp),
            link.state,
            link.tone,
            cleanField(link.spritePath),
          ].join("\t"),
        );
      }
    }
  }

  const encoded = Buffer.from(lines.join("\n"), "utf8").toString("base64");
  return `OVERLAY:${encoded}`;
}
