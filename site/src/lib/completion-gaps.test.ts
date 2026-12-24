import { describe, expect, it } from "vitest";
import { completionDateGaps } from "./completion-gaps";

const game = (id: number, title: string, player_status: string, slug?: string) => ({
  id,
  title,
  slug: slug ?? title.toLowerCase().replaceAll(" ", "-"),
  player_status,
});

const event = (games_id: number, kind: "final" | "available_content", bundle_member_id: number | null = null) => ({
  id: games_id,
  games_id,
  bundle_member_id,
  kind,
});

describe("completionDateGaps", () => {
  it("does not include a completed game with a final event", () => {
    expect(completionDateGaps([game(1, "A", "completed")], [event(1, "final")])).toEqual([]);
  });

  it("includes a completed game with only an available-content event", () => {
    expect(completionDateGaps([game(1, "A", "completed")], [event(1, "available_content")]).map(({ id }) => id)).toEqual([1]);
  });

  it("does not include a waiting game with an available-content event", () => {
    expect(completionDateGaps([game(1, "A", "waiting_for_update")], [event(1, "available_content")])).toEqual([]);
  });

  it("includes a waiting game with no completion event", () => {
    expect(completionDateGaps([game(1, "A", "waiting_for_update")], []).map(({ id }) => id)).toEqual([1]);
  });

  it("never includes in-progress or not-started games", () => {
    const games = [game(1, "A", "in_progress"), game(2, "B", "not_started")];
    expect(completionDateGaps(games, []).map(({ id }) => id)).toEqual([]);
  });

  it("does not let bundle-member events satisfy the parent game's gap", () => {
    expect(completionDateGaps([game(1, "A", "completed")], [event(1, "final", 42)]).map(({ id }) => id)).toEqual([1]);
  });

  it("excludes Twice Burned by title or slug", () => {
    const games = [game(1, "Twice Burned", "completed"), game(2, "Other", "completed", "twice-burned-special")];
    expect(completionDateGaps(games, []).map(({ id }) => id)).toEqual([]);
  });

  it("sorts results with the repository title sort", () => {
    const games = [game(1, "zeta", "completed"), game(2, "Alpha", "waiting_for_update"), game(3, "beta", "completed")];
    expect(completionDateGaps(games, []).map(({ title }) => title)).toEqual(["Alpha", "beta", "zeta"]);
  });
});
