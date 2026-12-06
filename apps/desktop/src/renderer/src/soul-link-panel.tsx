import {
  formatFailedEncounterReason,
  type AttemptStatus,
  type RomLibraryEntry,
  type RuleApplyMode,
  type RulePresetRecord,
  type SaveRulePresetInput,
  type SoulLinkGroupStatus,
  type SoulLinkGroupView,
  type SoulLinkMemberProjection,
  type SoulLinkOverridePayload,
  type SoulLinkRoomSnapshot,
  type SoulLinkRoomStats,
  type SoulLinkRules,
  type SyncConnectionState,
  type UpdateRoomSetupInput,
} from "@lockin/domain";
import { useState } from "react";
import { RulesModal, RulesSummaryBar } from "./rules-modal.tsx";
import { SoulLinkLobby } from "./soul-link-lobby.tsx";

const CONNECTION_STYLES: Readonly<Record<SyncConnectionState, { label: string; dot: string }>> = {
  connected: { label: "Connected", dot: "bg-emerald-400" },
  connecting: { label: "Connecting…", dot: "bg-sky-400" },
  authenticating: { label: "Authenticating…", dot: "bg-sky-400" },
  disconnected: { label: "Offline (Local)", dot: "bg-amber-400" },
  error: { label: "Sync Error", dot: "bg-rose-400" },
};

const GROUP_STATUS_STYLES: Readonly<Record<SoulLinkGroupStatus, { label: string; badge: string }>> =
  {
    linked: {
      label: "Linked",
      badge: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
    },
    waiting_partner: {
      label: "Waiting",
      badge: "border-sky-500/35 bg-sky-500/15 text-sky-300",
    },
    linked_dead: {
      label: "Linked Dead",
      badge: "border-rose-500/40 bg-rose-500/20 text-rose-200",
    },
    broken_failed: {
      label: "Broken",
      badge: "border-rose-500/35 bg-rose-950/50 text-rose-300",
    },
    ignored: {
      label: "Ignored",
      badge: "border-slate-700 bg-slate-800 text-slate-400",
    },
  };

function memberGridColumns(count: number): string {
  return count >= 3 ? "sm:grid-cols-2 lg:grid-cols-3" : "sm:grid-cols-2";
}

type PairFilter = "active" | "retired" | "all";

function MemberPresenceCard({
  member,
  showPrimaryTypes,
  canKick,
  busy,
  onKick,
}: {
  readonly member: SoulLinkMemberProjection;
  readonly showPrimaryTypes: boolean;
  readonly canKick: boolean;
  readonly busy: boolean;
  readonly onKick: () => Promise<boolean>;
}) {
  const [confirmKick, setConfirmKick] = useState(false);
  const telemetry = member.telemetry;
  const sceneText = !telemetry
    ? member.connected
      ? "Online (idle)"
      : "Offline"
    : telemetry.scene === "battle"
      ? `In Battle${telemetry.battle ? ` (${telemetry.battle.kind})` : ""}`
      : telemetry.scene === "overworld"
        ? "Overworld"
        : telemetry.scene === "title"
          ? "Title"
          : "Booting";

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`inline-block h-2 w-2 shrink-0 rounded-full ${
              member.connected ? "bg-emerald-400" : "bg-slate-600"
            }`}
          />
          <span className="truncate font-semibold text-white">{member.displayName}</span>
          {member.isLocal && (
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
              You
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 font-mono text-[11px] text-slate-400">
          {telemetry?.badgeCount !== null && telemetry?.badgeCount !== undefined && (
            <span>Badges {telemetry.badgeCount}/8</span>
          )}
          <span className="text-slate-500">{sceneText}</span>
          {canKick &&
            (confirmKick ? (
              <span className="flex items-center gap-1 font-sans">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setConfirmKick(false);
                    void onKick();
                  }}
                  className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-medium text-white hover:bg-rose-500 disabled:opacity-40"
                >
                  Confirm Kick
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmKick(false)}
                  className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmKick(true)}
                className="rounded border border-rose-500/30 bg-rose-950/30 px-1.5 py-0.5 font-sans text-[10px] text-rose-300 hover:bg-rose-900/50 disabled:opacity-40"
              >
                Kick
              </button>
            ))}
        </div>
      </div>

      {telemetry?.areaName && (
        <div className="mt-1 text-[11px] text-slate-400">
          Location: <span className="text-slate-200">{telemetry.areaName}</span>
          {telemetry.battle && telemetry.battle.enemies.length > 0 && (
            <span className="ml-2 text-sky-300">
              • vs{" "}
              {telemetry.battle.enemies
                .map((e) => `${e.speciesName}${e.isShiny ? " ★" : ""} Lv.${e.level}`)
                .join(", ")}
            </span>
          )}
        </div>
      )}

      {telemetry && telemetry.party.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {telemetry.party.map((mon) => {
            const fainted = !mon.isEgg && mon.hp === 0;
            const mismatchReason = member.partyMismatchByInstanceKey?.[mon.instanceKey];
            return (
              <span
                key={`${mon.instanceKey}-${mon.slot}`}
                title={mismatchReason}
                className={`rounded border px-2 py-0.5 text-[11px] ${
                  fainted
                    ? "border-rose-500/40 bg-rose-950/30 text-rose-200"
                    : mismatchReason
                      ? "border-amber-500/45 bg-amber-950/30 text-amber-200"
                      : "border-slate-800 bg-slate-900 text-slate-200"
                }`}
              >
                {mismatchReason && !fainted ? "⚠ " : ""}
                {mon.displayName}
                {mon.isShiny ? " ★" : ""}
                {!mon.isEgg ? ` Lv.${mon.level}` : " (Egg)"}
                {showPrimaryTypes && mon.primaryTypeName ? (
                  <span className="ml-1 text-slate-400">[{mon.primaryTypeName}]</span>
                ) : null}
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
}

function GroupRow({
  group,
  members,
  disabled,
  onOverride,
}: {
  readonly group: SoulLinkGroupView;
  readonly members: readonly SoulLinkMemberProjection[];
  readonly disabled: boolean;
  readonly onOverride: (override: SoulLinkOverridePayload) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [targetMemberId, setTargetMemberId] = useState<string>(() => members[0]?.memberId ?? "");
  const [selectedPokemonId, setSelectedPokemonId] = useState<string>("");

  const statusStyle = GROUP_STATUS_STYLES[group.status];
  const selectedMember = members.find((m) => m.memberId === targetMemberId) ?? members[0];
  const candidatePokemon =
    selectedMember?.tracker?.pokemon.filter((m) => m.status !== "ignored") ?? [];
  const effectivePokemonId = candidatePokemon.some((m) => m.pokemonId === selectedPokemonId)
    ? selectedPokemonId
    : "";

  const handleAssign = async () => {
    if (!selectedMember?.boundAttemptId || !effectivePokemonId) return;
    const ok = await onOverride({
      action: "assign_group_member",
      groupId: group.groupId,
      label: group.label,
      memberId: selectedMember.memberId,
      attemptId: selectedMember.boundAttemptId,
      pokemonId: effectivePokemonId,
    });
    if (ok) {
      setSelectedPokemonId("");
      setEditing(false);
    }
  };

  return (
    <div
      className={`rounded-lg border px-2.5 py-1 text-xs ${
        group.status === "linked_dead"
          ? "border-rose-500/35 bg-rose-950/15"
          : group.status === "broken_failed"
            ? "border-rose-500/25 bg-rose-950/10"
            : group.status === "ignored"
              ? "border-slate-800 bg-slate-950/30 opacity-65"
              : group.partyStatus === "mismatch"
                ? "border-amber-500/40 bg-amber-950/15"
                : "border-slate-800 bg-slate-950/60"
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-white">{group.label}</span>
          <span
            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${statusStyle.badge}`}
          >
            {statusStyle.label}
          </span>
          {group.partyStatus === "matched" && (
            <span className="rounded border border-emerald-500/35 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
              In Party
            </span>
          )}
          {group.partyStatus === "in_party" && (
            <span
              title="In party for connected player(s); waiting for partner telemetry to check parity"
              className="rounded border border-sky-500/35 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300"
            >
              In Party
            </span>
          )}
          {group.partyStatus === "mismatch" && (
            <span className="rounded border border-amber-500/45 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
              Party Mismatch
            </span>
          )}
          {group.overridden && <span className="text-[10px] text-slate-500">(edited)</span>}
          {group.brokenReason && (
            <span className="text-[11px] text-rose-300/90">{group.brokenReason}</span>
          )}
        </div>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setEditing((prev) => !prev)}
          className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-800 disabled:opacity-40"
        >
          {editing ? "Close" : "Adjust Link"}
        </button>
      </div>

      <div
        className={`mt-1 grid gap-x-3 gap-y-1 border-t border-slate-800/80 pt-1 ${memberGridColumns(group.members.length)}`}
      >
        {group.members.map((slot) => (
          <div
            key={slot.memberId}
            className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5"
          >
            <span className="max-w-full break-words text-[11px] text-slate-400">
              {slot.displayName}
            </span>
            <div className="min-w-0 max-w-full break-words">
              {slot.pokemonId ? (
                <div className="font-medium text-slate-100">
                  <span
                    className={
                      slot.status === "dead" ||
                      slot.status === "linked_dead" ||
                      slot.status === "link_broken"
                        ? "text-rose-200 line-through"
                        : slot.status === "linked_dead_grace"
                          ? "text-amber-200"
                          : "text-white"
                    }
                  >
                    {slot.displayNameMon}
                  </span>
                  {slot.isShiny ? " ★" : ""}
                  {slot.speciesName &&
                  slot.displayNameMon &&
                  slot.speciesName.toLowerCase() !== slot.displayNameMon.toLowerCase() ? (
                    <span className="ml-1 text-[11px] text-slate-400">({slot.speciesName})</span>
                  ) : null}
                </div>
              ) : slot.status === "failed" ? (
                <div className="text-[11px] text-rose-300">
                  {slot.failedSpeciesName
                    ? formatFailedEncounterReason(slot.failedOutcome, slot.failedSpeciesName)
                    : "Failed encounter"}
                </div>
              ) : (
                <div className="text-[11px] text-slate-500">Not caught yet</div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {group.partyStatus === "mismatch" && slot.inParty === true && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200">
                  {slot.inPartyAltName ? `In Party (${slot.inPartyAltName})` : "In Party"}
                </span>
              )}
              {group.partyStatus === "mismatch" && slot.inParty === false && (
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                  Not in party
                </span>
              )}
              {slot.status === "dead" && (
                <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                  DEAD
                </span>
              )}
              {slot.status === "linked_dead" && (
                <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                  LINKED DEAD
                </span>
              )}
              {slot.status === "link_broken" && (
                <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200">
                  LINK BROKEN
                </span>
              )}
              {slot.status === "linked_dead_grace" && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                  RETIRE AFTER BATTLE
                </span>
              )}
              {slot.pokemonId && slot.attemptId && editing && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    void onOverride({
                      action: "unlink_pokemon",
                      memberId: slot.memberId,
                      attemptId: slot.attemptId ?? "",
                      pokemonId: slot.pokemonId ?? "",
                    })
                  }
                  className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-800"
                >
                  Unlink
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {editing && (
        <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2">
          <span className="text-[11px] text-slate-400">Assign:</span>
          <select
            value={selectedMember?.memberId ?? ""}
            disabled={disabled}
            onChange={(e) => {
              setTargetMemberId(e.target.value);
              setSelectedPokemonId("");
            }}
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
          >
            {members.map((m) => (
              <option key={m.memberId} value={m.memberId}>
                {m.displayName}
              </option>
            ))}
          </select>
          <select
            value={effectivePokemonId}
            disabled={disabled || candidatePokemon.length === 0}
            onChange={(e) => setSelectedPokemonId(e.target.value)}
            className="max-w-52 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
          >
            <option value="">Choose Pokémon…</option>
            {candidatePokemon.map((mon) => (
              <option key={mon.pokemonId} value={mon.pokemonId}>
                {mon.displayName}
                {mon.isShiny ? " ★" : ""} ({mon.currentSpeciesName})
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={disabled || !effectivePokemonId}
            onClick={() => void handleAssign()}
            className="rounded bg-sky-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-sky-500 disabled:opacity-40"
          >
            Pair Here
          </button>

          <span className="ml-auto flex items-center gap-1.5">
            {group.statusOverride !== null && (
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  void onOverride({
                    action: "override_group_status",
                    groupId: group.groupId,
                    status: null,
                    reason: null,
                  })
                }
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
              >
                Reset Auto
              </button>
            )}
            {group.status !== "linked" && (
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  void onOverride({
                    action: "override_group_status",
                    groupId: group.groupId,
                    status: "active",
                    reason: null,
                  })
                }
                className="rounded border border-emerald-500/35 bg-emerald-950/35 px-2 py-1 text-[11px] text-emerald-200 hover:bg-emerald-900/40"
              >
                Mark Active
              </button>
            )}
            {group.status !== "ignored" && (
              <button
                type="button"
                disabled={disabled}
                onClick={() =>
                  void onOverride({
                    action: "override_group_status",
                    groupId: group.groupId,
                    status: "ignored",
                    reason: null,
                  })
                }
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-400 hover:bg-slate-800"
              >
                Ignore Pair
              </button>
            )}
          </span>
        </div>
      )}
    </div>
  );
}

const RUN_OUTCOME_STYLES: Readonly<Record<AttemptStatus, { label: string; badge: string }>> = {
  active: {
    label: "Active",
    badge: "border-emerald-500/35 bg-emerald-500/15 text-emerald-300",
  },
  completed: {
    label: "Completed",
    badge: "border-sky-500/35 bg-sky-500/15 text-sky-300",
  },
  failed: {
    label: "Failed",
    badge: "border-rose-500/35 bg-rose-500/15 text-rose-300",
  },
};

function SoulLinkStatsPanel({ stats }: { readonly stats: SoulLinkRoomStats }) {
  const { currentRun, allRunsTotal, runs } = stats;
  const hasMultipleRuns = allRunsTotal.runCount > 1;
  const hasAnyTotalDeaths = allRunsTotal.totalKilledMons > 0;

  return (
    <div className="mt-2 rounded-lg border border-slate-800 bg-slate-950/65 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
            Run #{currentRun.runNumber} Killed
          </span>
          <span
            className={`rounded-md border px-2 py-0.5 font-mono text-sm font-semibold ${
              currentRun.totalKilledMons > 0
                ? "border-rose-500/45 bg-rose-500/20 text-rose-200"
                : "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
            }`}
          >
            {currentRun.totalKilledMons}
          </span>
          <span className="text-[11px] text-slate-400">
            {currentRun.totalDirectDeaths} direct · {currentRun.totalLinkedLosses} linked
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {currentRun.memberAttribution.map((member) => (
            <span
              key={member.memberId}
              title={`${member.displayName}: ${member.directDeaths} direct faint${member.directDeaths === 1 ? "" : "s"} (${member.partnerLossesCaused} partner mon${member.partnerLossesCaused === 1 ? "" : "s"} lost to link), ${member.linkedLossesSuffered} own mon${member.linkedLossesSuffered === 1 ? "" : "s"} lost from partner`}
              className={`rounded border px-2 py-0.5 text-[11px] ${
                member.directDeaths > 0
                  ? "border-rose-500/35 bg-rose-950/30 text-rose-200"
                  : "border-slate-800 bg-slate-900/80 text-slate-300"
              }`}
            >
              <span className="font-medium text-white">{member.displayName}:</span>{" "}
              <span className="font-mono font-semibold">{member.directDeaths}</span> direct
              {member.partnerLossesCaused > 0 && (
                <span className="text-rose-300/90"> (+{member.partnerLossesCaused} partner)</span>
              )}
              {member.linkedLossesSuffered > 0 && (
                <span className="text-slate-400">
                  {" "}
                  · {member.linkedLossesSuffered} from partner
                </span>
              )}
            </span>
          ))}
        </div>
      </div>

      {(hasMultipleRuns || hasAnyTotalDeaths) && (
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/70 pt-1.5 text-[11px] text-slate-500">
          <span>
            All runs ({allRunsTotal.runCount}):{" "}
            <span className="font-mono text-slate-400">{allRunsTotal.totalKilledMons}</span> total (
            {allRunsTotal.totalDirectDeaths} direct, {allRunsTotal.totalLinkedLosses} linked)
            {allRunsTotal.bestBadgesReached !== null && (
              <>
                {" "}
                · Best: <span className="font-mono">{allRunsTotal.bestBadgesReached}/8</span> badges
              </>
            )}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {allRunsTotal.memberAttribution.map((member) => (
              <span
                key={member.memberId}
                title={`All runs (${allRunsTotal.runCount}) - ${member.displayName}: ${member.directDeaths} direct deaths, ${member.partnerLossesCaused} partner mons taken down, ${member.linkedLossesSuffered} own mons lost from partner`}
              >
                {member.displayName}:{" "}
                <span className="font-mono text-slate-400">{member.directDeaths}</span> direct
                {member.partnerLossesCaused > 0 && ` (+${member.partnerLossesCaused}p)`}
              </span>
            ))}
          </div>
        </div>
      )}

      {runs.length > 1 && (
        <details className="mt-1.5 border-t border-slate-800/70 pt-1.5">
          <summary className="cursor-pointer text-[11px] font-medium text-slate-400 hover:text-slate-200">
            Run History ({runs.length} runs)
          </summary>
          <div className="mt-1.5 flex flex-col gap-1">
            {runs.map((run) => {
              const outcomeStyle = RUN_OUTCOME_STYLES[run.outcome];
              return (
                <div
                  key={run.runNumber}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-800/80 bg-slate-900/50 px-2.5 py-1 text-[11px]"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-slate-200">
                      Run #{run.runNumber}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${outcomeStyle.badge}`}
                    >
                      {outcomeStyle.label}
                    </span>
                    {run.badgesReached !== null && (
                      <span className="font-mono text-slate-300">{run.badgesReached}/8 badges</span>
                    )}
                    <span className="text-slate-400">
                      {run.totalKilledMons} killed ({run.totalDirectDeaths} direct,{" "}
                      {run.totalLinkedLosses} linked)
                    </span>
                    {run.wipeCount > 0 && (
                      <span className="text-amber-300">
                        {run.wipeCount} wipe{run.wipeCount === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-slate-400">
                    {run.memberAttribution.map((m) => (
                      <span key={m.memberId}>
                        {m.displayName}:{" "}
                        <span className="font-mono text-slate-200">{m.directDeaths}</span> direct
                        {m.partnerLossesCaused > 0 && ` (+${m.partnerLossesCaused} partner)`}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </details>
      )}
    </div>
  );
}

function createCustomGroupId(): string {
  return `custom:${crypto.randomUUID()}`;
}

export function SoulLinkPanel({
  snapshot,
  romLibrary,
  rulePresets,
  busy,
  canLaunch,
  onSaveRulePreset,
  onDeleteRulePreset,
  onUpdateSetup,
  onAttachPreset,
  onPromoteRoom,
  onKickMember,
  onVoteNextRun,
  onRetryProvisioning,
  onLaunchAttempt,
  onUpdateRules,
  onApplyOverride,
  onLeaveRoom,
  onAddRomToLibrary,
  onOpenSetup,
  onClose,
}: {
  readonly snapshot: SoulLinkRoomSnapshot;
  readonly romLibrary: readonly RomLibraryEntry[];
  readonly rulePresets: readonly RulePresetRecord[];
  readonly busy: boolean;
  readonly canLaunch: boolean;
  readonly onSaveRulePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord | null>;
  readonly onDeleteRulePreset: (id: string) => Promise<boolean>;
  readonly onUpdateSetup: (input: UpdateRoomSetupInput) => Promise<boolean>;
  readonly onAttachPreset: () => Promise<boolean>;
  readonly onPromoteRoom: (expectedSetupRevision: number) => Promise<boolean>;
  readonly onKickMember: (targetMemberId: string) => Promise<boolean>;
  readonly onVoteNextRun: (expectedActiveRunNumber: number, ready: boolean) => Promise<boolean>;
  readonly onRetryProvisioning: () => Promise<boolean>;
  readonly onLaunchAttempt: (attemptId: string) => Promise<boolean>;
  readonly onUpdateRules: (rules: SoulLinkRules, applyMode: RuleApplyMode) => Promise<boolean>;
  readonly onApplyOverride: (
    runNumber: number,
    override: SoulLinkOverridePayload,
  ) => Promise<boolean>;
  readonly onLeaveRoom: (forceLocal?: boolean) => Promise<boolean>;
  readonly onAddRomToLibrary: () => Promise<RomLibraryEntry | null>;
  readonly onOpenSetup: () => void;
  readonly onClose?: (() => void) | undefined;
}) {
  const [copied, setCopied] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [rulesModalOpen, setRulesModalOpen] = useState(false);
  const [pairFilter, setPairFilter] = useState<PairFilter | null>(null);
  const [showCustomLink, setShowCustomLink] = useState(false);
  const [customLabel, setCustomLabel] = useState("");
  const [customMonId, setCustomMonId] = useState("");

  if (snapshot.phase !== "active") {
    return (
      <SoulLinkLobby
        snapshot={snapshot}
        romLibrary={romLibrary}
        rulePresets={rulePresets}
        busy={busy}
        onSaveRulePreset={onSaveRulePreset}
        onDeleteRulePreset={onDeleteRulePreset}
        onUpdateSetup={onUpdateSetup}
        onAttachPreset={onAttachPreset}
        onPromoteRoom={onPromoteRoom}
        onKickMember={onKickMember}
        onLeaveRoom={onLeaveRoom}
        onAddRomToLibrary={onAddRomToLibrary}
        onOpenSetup={onOpenSetup}
        onClose={onClose}
      />
    );
  }

  const connStyle = CONNECTION_STYLES[snapshot.connectionState];
  const isOffline = snapshot.connectionState !== "connected";
  const isHost = snapshot.localMemberId === snapshot.hostMemberId;
  const projected = snapshot.projected;
  const activeMembers = projected.members.filter((m) => m.leftAtMs === null);
  const localMember = projected.members.find((m) => m.isLocal);
  const localUnignoredMons =
    localMember?.tracker?.pokemon.filter((m) => m.status !== "ignored") ?? [];
  const nextRunVoteSet = new Set(snapshot.nextRunVotes);
  const localVotedNextRun = nextRunVoteSet.has(snapshot.localMemberId);
  const votedNames = activeMembers
    .filter((m) => nextRunVoteSet.has(m.memberId))
    .map((m) => m.displayName);
  const waitingVoteNames = activeMembers
    .filter((m) => !nextRunVoteSet.has(m.memberId))
    .map((m) => m.displayName);

  const activePairs = projected.groups.filter(
    (group) => group.status === "linked" || group.status === "waiting_partner",
  );
  const retiredPairs = projected.groups.filter(
    (group) => group.status === "broken_failed" || group.status === "linked_dead",
  );
  const ignoredPairs = projected.groups.filter((group) => group.status === "ignored");
  const selectedFilter = pairFilter ?? (activePairs.length > 0 ? "active" : "all");
  const pairFilters = [
    { id: "active", label: "Active", count: activePairs.length },
    { id: "retired", label: "Broken & Dead", count: retiredPairs.length },
    { id: "all", label: "All", count: projected.groups.length },
  ] as const;
  const canShowCustomLink = Boolean(localMember?.boundAttemptId && localUnignoredMons.length > 0);

  const handleCopyCode = () => {
    void navigator.clipboard.writeText(snapshot.roomCode).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    });
  };

  const handleCreateCustomGroup = async () => {
    if (!localMember?.boundAttemptId || !customMonId) return;
    const label = customLabel.trim() || "Custom Link";
    const groupId = createCustomGroupId();
    const ok = await onApplyOverride(snapshot.activeRunNumber, {
      action: "assign_group_member",
      groupId,
      label,
      memberId: localMember.memberId,
      attemptId: localMember.boundAttemptId,
      pokemonId: customMonId,
    });
    if (ok) {
      setCustomLabel("");
      setCustomMonId("");
    }
  };

  return (
    <section className="rounded-xl border border-indigo-500/35 bg-slate-900/75 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-indigo-300">
              Soul Link: {snapshot.roomName}
            </h2>
            <button
              type="button"
              onClick={handleCopyCode}
              title="Copy room invite code"
              className="rounded border border-indigo-500/40 bg-indigo-950/50 px-2 py-0.5 font-mono text-xs font-semibold text-indigo-200 hover:bg-indigo-900/50"
            >
              {snapshot.roomCode} {copied ? "✓" : "Copy"}
            </button>
            <span className="flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-950/70 px-2 py-0.5 text-[11px] text-slate-300">
              <span className={`inline-block h-2 w-2 rounded-full ${connStyle.dot}`} />
              {connStyle.label}
            </span>
            <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
              Run #{snapshot.activeRunNumber}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Server: <span className="font-mono text-slate-300">{snapshot.serverUrl}</span> • Synced
            seq #{projected.appliedServerSeq} • {activeMembers.length} active player
            {activeMembers.length === 1 ? "" : "s"}
          </p>
          {snapshot.lastError && (
            <p className="mt-1 text-xs text-amber-300">{snapshot.lastError}</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canLaunch && localMember?.boundAttemptId && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (localMember.boundAttemptId) {
                  void onLaunchAttempt(localMember.boundAttemptId);
                }
              }}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
            >
              Play Run #{snapshot.activeRunNumber}
            </button>
          )}
          <button
            type="button"
            aria-pressed={localVotedNextRun}
            disabled={busy || isOffline || snapshot.localProvisioning}
            onClick={() => void onVoteNextRun(snapshot.activeRunNumber, !localVotedNextRun)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40 ${
              localVotedNextRun
                ? "border-amber-500/50 bg-amber-950/50 text-amber-200 hover:bg-amber-900/50"
                : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
            }`}
          >
            {localVotedNextRun
              ? `Cancel Run #${snapshot.activeRunNumber + 1} Vote (${votedNames.length}/${activeMembers.length})`
              : `Vote Run #${snapshot.activeRunNumber + 1} (${votedNames.length}/${activeMembers.length})`}
          </button>
          {confirmLeave ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmLeave(false);
                  void onLeaveRoom(isOffline);
                }}
                className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500"
              >
                {isOffline ? "Remove Locally" : "Confirm Leave"}
              </button>
              <button
                type="button"
                onClick={() => setConfirmLeave(false)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmLeave(true)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-400 hover:text-rose-300"
            >
              Leave
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-400 hover:text-white"
            >
              Hide
            </button>
          )}
        </div>
      </div>

      {snapshot.localProvisioning && (
        <div className="mt-2 rounded-lg border border-sky-500/40 bg-sky-950/35 px-3 py-2 text-xs text-sky-200">
          Provisioning Run #{snapshot.activeRunNumber} locally
          {snapshot.setup.preset ? " (generating fresh randomized seed)" : ""}…
        </div>
      )}

      {snapshot.localProvisioningError && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs text-rose-200">
          <span>Provisioning failed: {snapshot.localProvisioningError}</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void onAddRomToLibrary()}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
            >
              Add ROM
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void onRetryProvisioning()}
              className="rounded bg-rose-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-rose-500"
            >
              Retry
            </button>
          </div>
        </div>
      )}

      {votedNames.length > 0 && (
        <div className="mt-2 rounded-lg border border-amber-500/35 bg-amber-950/25 px-3 py-1.5 text-xs text-amber-200">
          Run #{snapshot.activeRunNumber + 1} vote: {votedNames.join(", ")} ready
          {waitingVoteNames.length > 0 ? `, waiting for ${waitingVoteNames.join(", ")}` : ""}.
        </div>
      )}

      <div className="mt-2 flex flex-col gap-1.5">
        <RulesSummaryBar
          rules={projected.rules}
          includeSoulLink={true}
          disabled={busy || isOffline}
          buttonLabel="Edit Rules…"
          onConfigure={() => setRulesModalOpen(true)}
        />
        {projected.rules.primaryTypeClause && projected.primaryTypeCoveragePartial && (
          <span className="text-[11px] text-slate-400">
            (Partial type coverage: waiting for offline/unknown party telemetry)
          </span>
        )}
        {projected.partyLinkCoveragePartial &&
          activeMembers.length >= 2 &&
          projected.groups.some((g) => g.status === "linked") && (
            <span className="text-[11px] text-slate-400">
              (Partial party link check: waiting for offline/unloaded partner)
            </span>
          )}
      </div>

      {projected.warnings.length > 0 && (
        <div className="mt-2 flex flex-col gap-1 rounded-lg border border-amber-500/35 bg-amber-950/25 px-3 py-1.5 text-xs text-amber-200">
          {projected.warnings.map((w) => (
            <div
              key={`${w.code}-${w.pokemonId ?? w.groupId ?? w.areaKey ?? w.primaryTypeName ?? ""}-${w.message}`}
            >
              {w.code === "linked_dead_grace" ? "ℹ" : "⚠"} {w.message}
            </div>
          ))}
        </div>
      )}

      <div className={`mt-2 grid gap-2 ${memberGridColumns(activeMembers.length)}`}>
        {activeMembers.map((member) => (
          <MemberPresenceCard
            key={member.memberId}
            member={member}
            showPrimaryTypes={projected.rules.primaryTypeClause}
            canKick={isHost && !member.isLocal && !isOffline}
            busy={busy}
            onKick={() => onKickMember(member.memberId)}
          />
        ))}
      </div>

      {snapshot.stats && <SoulLinkStatsPanel stats={snapshot.stats} />}

      <div className="mt-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Linked Pairs ({projected.groups.length})
          </h3>
          <span className="text-[11px] text-slate-500">
            Shared excluded families: {projected.sharedExcludedFamilyRootIds.length}
          </span>
        </div>

        <div className="my-1.5 flex flex-wrap items-center justify-between gap-2">
          {projected.groups.length > 0 && (
            <div role="group" aria-label="Filter linked pairs" className="flex flex-wrap gap-1">
              {pairFilters.map((filter) => (
                <button
                  key={filter.id}
                  type="button"
                  aria-pressed={selectedFilter === filter.id}
                  onClick={() => setPairFilter(filter.id)}
                  className={`rounded-md px-2 py-1 text-xs font-medium ${
                    selectedFilter === filter.id
                      ? "bg-slate-800 text-white"
                      : "text-slate-400 hover:bg-slate-800/50 hover:text-slate-200"
                  }`}
                >
                  {filter.label} ({filter.count})
                </button>
              ))}
            </div>
          )}
          {canShowCustomLink && (
            <button
              type="button"
              aria-expanded={showCustomLink}
              onClick={() => setShowCustomLink((prev) => !prev)}
              className="ml-auto rounded border border-indigo-500/40 bg-indigo-950/40 px-2 py-1 text-xs font-medium text-indigo-200 hover:bg-indigo-900/50"
            >
              {showCustomLink ? "Hide Custom Link" : "+ Custom Link"}
            </button>
          )}
        </div>

        {canShowCustomLink && showCustomLink && (
          <div className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-slate-800/80 bg-slate-950/40 px-3 py-2 text-xs">
            <span className="text-[11px] text-slate-400">Create custom link group:</span>
            <input
              type="text"
              value={customLabel}
              disabled={busy || isOffline}
              onChange={(e) => setCustomLabel(e.target.value)}
              placeholder="Label (e.g. Gift Egg)"
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white placeholder:text-slate-500"
            />
            <select
              value={customMonId}
              disabled={busy || isOffline}
              onChange={(e) => setCustomMonId(e.target.value)}
              className="max-w-52 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-white"
            >
              <option value="">Choose your Pokémon…</option>
              {localUnignoredMons.map((m) => (
                <option key={m.pokemonId} value={m.pokemonId}>
                  {m.displayName} ({m.currentSpeciesName})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={busy || isOffline || !customMonId}
              onClick={() => void handleCreateCustomGroup()}
              className="rounded bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-500 disabled:opacity-40"
            >
              + Add Group
            </button>
          </div>
        )}
        {projected.groups.length === 0 ? (
          <p className="text-xs text-slate-500">
            No linked encounters recorded in Run #{snapshot.activeRunNumber} yet. Launch Run #
            {snapshot.activeRunNumber} to auto-link Starter &amp; Route encounters.
          </p>
        ) : (
          <div className="flex flex-col gap-1">
            {pairFilters.find((filter) => filter.id === selectedFilter)?.count === 0 && (
              <p className="text-xs text-slate-500">No pairs match this filter.</p>
            )}
            {[...activePairs, ...retiredPairs, ...ignoredPairs].map((group) => {
              const groupFilter =
                group.status === "linked" || group.status === "waiting_partner"
                  ? "active"
                  : group.status === "ignored"
                    ? "all"
                    : "retired";
              return (
                <div
                  key={group.groupId}
                  hidden={selectedFilter !== "all" && selectedFilter !== groupFilter}
                >
                  <GroupRow
                    group={group}
                    members={activeMembers}
                    disabled={busy || isOffline}
                    onOverride={(ov) => onApplyOverride(snapshot.activeRunNumber, ov)}
                  />
                </div>
              );
            })}
          </div>
        )}
      </div>

      {rulesModalOpen && (
        <RulesModal
          title={`Room Rules: ${snapshot.roomName}`}
          mode="soul_link"
          initialRules={projected.rules}
          presets={rulePresets}
          showApplyMode={true}
          busy={busy || isOffline}
          onSavePreset={onSaveRulePreset}
          onDeletePreset={onDeleteRulePreset}
          onApply={async (nextRules, applyMode) => {
            const ok = await onUpdateRules(nextRules, applyMode);
            if (ok) {
              setRulesModalOpen(false);
            }
          }}
          onClose={() => setRulesModalOpen(false)}
        />
      )}
    </section>
  );
}
