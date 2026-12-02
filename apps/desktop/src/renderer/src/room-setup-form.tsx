import {
  normalizeRunRules,
  type CreateSyncRoomInput,
  type JoinSyncRoomInput,
  type RulePresetRecord,
  type RunRules,
  type SaveRulePresetInput,
} from "@lockin/domain";
import { useState } from "react";
import { RulesModal, RulesSummaryBar } from "./rules-modal.tsx";

export function RoomSetupForm({
  challengeId,
  defaultRoomName,
  initialRules,
  latestAttemptId,
  rulePresets,
  busy,
  onSaveRulePreset,
  onDeleteRulePreset,
  onCreate,
  onJoin,
}: {
  readonly challengeId: string;
  readonly defaultRoomName: string;
  readonly initialRules: RunRules;
  readonly latestAttemptId: string | null;
  readonly rulePresets: readonly RulePresetRecord[];
  readonly busy: boolean;
  readonly onSaveRulePreset: (input: SaveRulePresetInput) => Promise<RulePresetRecord | null>;
  readonly onDeleteRulePreset: (id: string) => Promise<boolean>;
  readonly onCreate: (input: CreateSyncRoomInput) => Promise<boolean>;
  readonly onJoin: (input: JoinSyncRoomInput) => Promise<boolean>;
}) {
  const [tab, setTab] = useState<"create" | "join">("create");
  const [displayName, setDisplayName] = useState("");
  const [roomName, setRoomName] = useState(defaultRoomName);
  const [roomCode, setRoomCode] = useState("");
  const [rules, setRules] = useState<RunRules>(() => normalizeRunRules(initialRules));
  const [rulesModalOpen, setRulesModalOpen] = useState(false);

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
        rules,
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
        <div className="mt-2">
          <RulesSummaryBar
            rules={rules}
            includeSoulLink={true}
            disabled={busy}
            onConfigure={() => setRulesModalOpen(true)}
          />
        </div>
      )}

      {rulesModalOpen && (
        <RulesModal
          title="Room Rules"
          mode="soul_link"
          initialRules={rules}
          presets={rulePresets}
          busy={busy}
          onSavePreset={onSaveRulePreset}
          onDeletePreset={onDeleteRulePreset}
          onApply={(nextRules) => {
            setRules(nextRules);
            setRulesModalOpen(false);
          }}
          onClose={() => setRulesModalOpen(false)}
        />
      )}
    </div>
  );
}
