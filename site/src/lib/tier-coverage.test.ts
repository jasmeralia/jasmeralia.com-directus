import { describe, expect, it } from "vitest";

import { gamesMissingFromTierLists, matchingTierLists, tierGapLabel } from "./tier-coverage";

const titles = (genreName: string, tierLists: Array<{ title: string; status?: string }>) =>
  matchingTierLists(genreName, tierLists).map((tierList) => tierList.title);

describe("matchingTierLists", () => {
  const tierLists = [{ title: "AVNs" }, { title: "Hack and Slashes" }, { title: "Horror" }];

  it("matches a genre name to its singular or plural tier list title", () => {
    expect(titles("AVN", tierLists)).toEqual(["AVNs"]);
    expect(titles("Hack and Slash", tierLists)).toEqual(["Hack and Slashes"]);
    expect(titles("Horror", tierLists)).toEqual(["Horror"]);
  });

  it("lists published tier lists first", () => {
    expect(titles("Card", [
      { title: "Card", status: "draft" },
      { title: "Cards", status: "published" },
    ])).toEqual(["Cards", "Card"]);
  });

  it("returns nothing when no title or genre name matches", () => {
    expect(titles("Racing", tierLists)).toEqual([]);
    expect(matchingTierLists(null, [{ title: null }])).toEqual([]);
  });
});

describe("gamesMissingFromTierLists", () => {
  const game = (id: number, player_status: string, ...slugs: string[]) => ({
    id,
    player_status,
    genres: slugs.map((slug) => ({ genres_id: { slug } })),
  });
  const games = [
    game(1, "completed", "avn"),
    game(2, "not_started", "avn"),
    game(3, "completed", "avn"),
    game(4, "completed", "arpg"),
  ];
  const ids = (list: Array<{ id: number }>) => list.map((entry) => entry.id);

  it("keeps games of the genre that are not on a matching tier list", () => {
    expect(ids(gamesMissingFromTierLists(games, "avn", new Set([3])))).toEqual([1, 2]);
  });

  it("counts subset genres as members of a superset genre", () => {
    expect(ids(gamesMissingFromTierLists(games, "rpg", new Set()))).toEqual([4]);
  });

  it("narrows the result with an extra condition", () => {
    const tracked = gamesMissingFromTierLists(games, "avn", new Set(), (entry) => entry.player_status === "completed");
    expect(ids(tracked)).toEqual([1, 3]);
  });

  it("handles games without genres", () => {
    expect(gamesMissingFromTierLists([{ id: 5, genres: null }, { id: 6 }], "avn", new Set())).toEqual([]);
  });
});

describe("tierGapLabel", () => {
  it("names the missing tier list, the genre, and any further condition", () => {
    expect(tierGapLabel("AVNs", "AVN")).toBe("Tier List: AVNs - Missing + Genre: AVN");
    expect(tierGapLabel("AVNs", "AVN", "Tracked Progress"))
      .toBe("Tier List: AVNs - Missing + Genre: AVN + Tracked Progress");
  });
});
