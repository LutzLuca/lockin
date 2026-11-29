import {
  DEFAULT_SOUL_LINK_RULES,
  LEVEL_CAP_RULE_ADJUSTED_HARDCORE,
  type CreateSyncRoomInput,
  type JoinSyncRoomInput,
  type LevelCapRule,
} from "@lockin/domain";
import { useState } from "react";
import {
  LEVEL_CAP_PRESETS,
  matchLevelCapPresetId,
  resolveLevelCapPresetRule,
} from "./level-cap-presets.ts";

export function RoomSetupForm({
  challengeId,
  defaultRoomName,
  latestAttemptId,
  busy,
  onCreate,
  onJoin,
}: {
  readonly challengeId: string;
  readonly defaultRoomName: string;
  readonly latestAttemptId: string | null;
  readonly busy: boolean;
  readonly onCreate: (input: CreateSyncRoomInput) => Promise<boolean>;
  readonly onJoin: (input: JoinSyncRoomInput) => Promise<boolean>;
}) {
  const [tab, setTab] = useState<"create" | "join">("create");
  const [displayName, setDisplayName] = useState("");
  const [roomName, setRoomName] = useState(defaultRoomName);
  const [roomCode, setRoomCode] = useState("");
  const [sharedDupes, setSharedDupes] = useState(DEFAULT_SOUL_LINK_RULES.sharedDupesClause);
  const [primaryType, setPrimaryType] = useState(DEFAULT_SOUL_LINK_RULES.primaryTypeClause);
  const [starterRareCandies, setStarterRareCandies] = useState(false);
  const [levelCapRule, setLevelCapRule] = useState<LevelCapRule>(LEVEL_CAP_RULE_ADJUSTED_HARDCORE);

  const canSubmit =
    !busy &&
    displayName.trim().length > 0 &&
    (tab === "create" ? roomName.trim().length > 0 : roomCode.trim().length > 0);

  const handleSubmit = async () => {
    if (!canSubmit) return;
    if (tab === "create") {
      await onCreate({
        challengeId,
        roomName: roomName.trim(),
        displayName: displayName.trim(),
        boundAttemptId: latestAttemptId,
        rules: {
          sharedDupesClause: sharedDupes,
          primaryTypeClause: primaryType,
          ...(starterRareCandies ? { starterRareCandies: true } : {}),
          levelCapRule,
        },
      });
    } else {
      await onJoin({
        challengeId,
        roomCode: roomCode.trim(),
        displayName: displayName.trim(),
        boundAttemptId: latestAttemptId,
      });
    }
  };

  return (
    <div className="mt-2 rounded-lg border border-indigo-500/30 bg-indigo-950/20 p-2 text-xs">
      <div className="flex items-center gap-2">
        <button
          type="button"
          aria-pressed={tab === "create"}
          onClick={() => setTab("create")}
          className={`rounded px-2.5 py-1 font-medium ${
            tab === "create" ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300"
          }`}
        >
          Create Room
        </button>
        <button
          type="button"
          aria-pressed={tab === "join"}
          onClick={() => setTab("join")}
          className={`rounded px-2.5 py-1 font-medium ${
            tab === "join" ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300"
          }`}
        >
          Join by Code
        </button>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          placeholder="Your player name"
          className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
        />
        {tab === "create" ? (
          <input
            type="text"
            value={roomName}
            onChange={(e) => setRoomName(e.target.value)}
            placeholder="Room name"
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500"
          />
        ) : (
          <input
            type="text"
            value={roomCode}
            onChange={(e) => setRoomCode(e.target.value)}
            placeholder="Invite code (e.g. K7P9M-2XQ4V)"
            className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs uppercase text-white placeholder:text-slate-500"
          />
        )}
        <button
          type="button"
          disabled={!canSubmit}
          onClick={() => void handleSubmit()}
          className="rounded bg-indigo-600 px-3 py-1.5 font-semibold text-white hover:bg-indigo-500 disabled:opacity-40"
        >
          {tab === "create" ? "Create & Connect" : "Join & Connect"}
        </button>
      </div>

      {tab === "create" && (
        <div className="mt-2 flex flex-wrap items-center gap-4 text-[11px] text-slate-300">
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={sharedDupes}
              onChange={(e) => setSharedDupes(e.target.checked)}
            />
            Shared Dupes Clause
          </label>
          <label className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={primaryType}
              onChange={(e) => setPrimaryType(e.target.checked)}
            />
            Primary-Type Party Clause
          </label>
          <label
            className="flex items-center gap-1.5"
            title="Automatically grants 999× Rare Candy once per bound attempt upon entering the overworld"
          >
            <input
              type="checkbox"
              checked={starterRareCandies}
              onChange={(e) => setStarterRareCandies(e.target.checked)}
            />
            Starter Rare Candies (999×)
          </label>
          <label className="flex items-center gap-1.5">
            <span>Level Cap:</span>
            <select
              aria-label="Room level cap rule"
              value={matchLevelCapPresetId(levelCapRule)}
              onChange={(e) => {
                const next = resolveLevelCapPresetRule(e.target.value);
                if (next) setLevelCapRule(next);
              }}
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[11px] text-slate-200"
            >
              {LEVEL_CAP_PRESETS.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
