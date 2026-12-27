import { DEFAULT_ROOM_SETUP, type AvailableGameSummary } from "@lockin/domain";
import { describe, expect, it } from "vitest";
import { buildLobbyGameOptions } from "./lobby-game-options.ts";

function player(memberId: string, ...availableGames: AvailableGameSummary[]) {
  return {
    memberId,
    displayName: memberId,
    lobbyState: {
      availableGames,
      readySetupRevision: null,
      readiness: "no_game_selected",
      matchedRomLabel: null,
      missingToolsReason: null,
    },
  } as const;
}

describe("Soul Link game options", () => {
  it.each(["emerald", "black2"])(
    "offers both host languages for %s to a mixed-language room",
    (gameId) => {
      const de = { gameId, sha256: "de", gameLabel: "German" };
      const en = { gameId, sha256: "en", gameLabel: "English" };
      const options = buildLobbyGameOptions(
        [player("guest", { ...de, sha256: "guest-de" }), player("host", de, en)],
        "host",
        { ...DEFAULT_ROOM_SETUP, gameId, preferredRomSha256: en.sha256 },
      );
      expect(options).toHaveLength(2);
      expect(options.find((o) => o.gameLabel === "German")).toMatchObject({
        preferredRomSha256: de.sha256,
        sharedByAll: true,
        selected: false,
      });
      expect(options.find((o) => o.gameLabel === "English")).toMatchObject({
        preferredRomSha256: en.sha256,
        sharedByAll: true,
        selected: true,
      });
    },
  );

  it("keeps compatible Kanto editions and games only guests own visible", () => {
    const host = player("host", { gameId: "firered", gameLabel: "FireRed", sha256: "fr" });
    const guest = player(
      "guest",
      { gameId: "leafgreen", gameLabel: "LeafGreen", sha256: "lg" },
      { gameId: "platinum", gameLabel: "Platinum", sha256: "pt" },
    );
    const options = buildLobbyGameOptions([host, guest], "host", DEFAULT_ROOM_SETUP);
    expect(options.map((o) => [o.gameId, o.missingNames])).toEqual([
      ["firered", []],
      ["leafgreen", []],
      ["platinum", ["host"]],
    ]);
  });

  it("distinguishes different Platinum dumps with the same language label", () => {
    const game = { gameId: "platinum", gameLabel: "Platinum (EN)" };
    const host = player(
      "host",
      { ...game, sha256: "a".repeat(64) },
      { ...game, sha256: "b".repeat(64) },
    );
    const guest = player("guest", { ...game, sha256: "c".repeat(64) });
    const options = buildLobbyGameOptions([host, guest], "host", DEFAULT_ROOM_SETUP);
    expect(options.map((option) => option.displayLabel)).toEqual([
      "Platinum (EN) · aaaaaaaa",
      "Platinum (EN) · bbbbbbbb",
    ]);
    expect(options.every((option) => option.gameLabel === game.gameLabel)).toBe(true);
  });
});
