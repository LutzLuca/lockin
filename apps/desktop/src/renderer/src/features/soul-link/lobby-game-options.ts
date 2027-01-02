import {
  areSoulLinkGamesCompatible,
  type RoomSetup,
  type SoulLinkMemberProjection,
} from "@lockin/domain";

export interface LobbyGameOption {
  readonly gameId: string;
  readonly gameLabel: string;
  readonly displayLabel: string;
  readonly preferredRomSha256: string;
  readonly ownerNames: readonly string[];
  readonly missingNames: readonly string[];
  readonly sharedByAll: boolean;
  readonly selected: boolean;
}

export function buildLobbyGameOptions(
  activeMembers: readonly Pick<
    SoulLinkMemberProjection,
    "memberId" | "displayName" | "lobbyState"
  >[],
  hostMemberId: string,
  setup: RoomSetup,
): readonly LobbyGameOption[] {
  // The host chooses a build. Other players only need a compatible game.
  const host = activeMembers.find((member) => member.memberId === hostMemberId);
  const candidates = [...(host?.lobbyState?.availableGames ?? [])];
  const seenGames = new Set(candidates.map((game) => game.gameId));
  for (const member of activeMembers) {
    for (const game of member.lobbyState?.availableGames ?? []) {
      if (seenGames.has(game.gameId)) continue;
      seenGames.add(game.gameId);
      candidates.push(game);
    }
  }
  const labelCounts = new Map<string, number>();
  for (const candidate of candidates) {
    labelCounts.set(candidate.gameLabel, (labelCounts.get(candidate.gameLabel) ?? 0) + 1);
  }
  const eligible = candidates.filter((game) => game.gameId === setup.gameId);
  const selected = eligible.find((game) => game.sha256 === setup.preferredRomSha256) ?? eligible[0];
  const options: LobbyGameOption[] = [];
  for (const info of candidates) {
    const { gameId } = info;
    const ownerNames: string[] = [];
    const missingNames: string[] = [];
    for (const member of activeMembers) {
      if (
        member.lobbyState?.availableGames.some((game) =>
          areSoulLinkGamesCompatible(gameId, game.gameId),
        ) === true
      ) {
        ownerNames.push(member.displayName);
      } else {
        missingNames.push(member.displayName);
      }
    }
    const displayLabel =
      (labelCounts.get(info.gameLabel) ?? 0) > 1
        ? `${info.gameLabel} · ${info.sha256.slice(0, 8)}`
        : info.gameLabel;
    options.push({
      gameId,
      gameLabel: info.gameLabel,
      displayLabel,
      preferredRomSha256: info.sha256,
      selected: info === selected,
      ownerNames,
      missingNames,
      sharedByAll: activeMembers.length > 0 && missingNames.length === 0,
    });
  }

  return options.toSorted((a, b) => {
    if (a.sharedByAll !== b.sharedByAll) return a.sharedByAll ? -1 : 1;
    if (a.ownerNames.length !== b.ownerNames.length) {
      return b.ownerNames.length - a.ownerNames.length;
    }
    return a.displayLabel.localeCompare(b.displayLabel);
  });
}
