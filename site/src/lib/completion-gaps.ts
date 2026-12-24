import { sortByTitle } from "./list-format";

export type CompletionGapGame = {
  id: number;
  title: string;
  slug?: string | null;
  player_status?: string | null;
};

export type CompletionGapEvent = {
  games_id: number | { id: number };
  bundle_member_id: number | { id: number } | null;
  kind: "final" | "available_content";
};

const relationId = (value: number | { id: number } | null): number | null => {
  if (typeof value === "number") return value;
  return value && typeof value === "object" ? value.id : null;
};

const isTwiceBurned = (game: CompletionGapGame): boolean =>
  game.title.trim().toLowerCase() === "twice burned" ||
  game.slug?.toLowerCase().includes("twice-burned") === true;

export const completionDateGaps = <T extends CompletionGapGame>(
  games: T[],
  events: CompletionGapEvent[],
): T[] => {
  const standaloneKindsByGame = new Map<number, Set<CompletionGapEvent["kind"]>>();

  for (const event of events) {
    if (event.bundle_member_id !== null) continue;
    const gameId = relationId(event.games_id);
    if (gameId === null) continue;
    const kinds = standaloneKindsByGame.get(gameId) ?? new Set<CompletionGapEvent["kind"]>();
    kinds.add(event.kind);
    standaloneKindsByGame.set(gameId, kinds);
  }

  return sortByTitle(games.filter((game) => {
    if (isTwiceBurned(game)) return false;
    const kinds = standaloneKindsByGame.get(game.id);
    if (game.player_status === "completed") return !kinds?.has("final");
    if (game.player_status === "waiting_for_update") return !kinds?.has("available_content") && !kinds?.has("final");
    return false;
  }));
};
