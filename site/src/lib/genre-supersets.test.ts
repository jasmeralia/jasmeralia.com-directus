import { describe, expect, it } from "vitest";

import {
  expandGenreSlugs,
  genreCombos,
  hasGenreMembership,
  isRedundantSupersetGenre,
  normalizeGenreSlugs,
  shouldExcludeSuperset,
} from "./genre-supersets";

describe("genre superset helpers", () => {
  it("adds each configured superset to subset-only genres without dropping the source genres", () => {
    expect(expandGenreSlugs(["avn", "horror", "avn"])).toEqual([
      "avn",
      "horror",
      "visual-novel",
    ]);
    expect(expandGenreSlugs(["crpg", "jrpg"])).toEqual(["crpg", "jrpg", "rpg"]);
  });

  it("keeps explicit supersets and unrelated genres while expanding", () => {
    expect(expandGenreSlugs(["rpg", "arpg", "strategy"])).toEqual([
      "rpg",
      "arpg",
      "strategy",
    ]);
    expect(expandGenreSlugs(["adventure"])).toEqual(["adventure"]);
  });

  it("keeps inherited membership separate from distinct genre labels", () => {
    const effectiveGenres = expandGenreSlugs(["crpg"]);

    expect(effectiveGenres).toEqual(["crpg", "rpg"]);
    expect(normalizeGenreSlugs(effectiveGenres)).toEqual(["crpg"]);
  });

  it("matches inherited supersets but does not reverse the relationship", () => {
    expect(hasGenreMembership(["avn"], "visual-novel")).toBe(true);
    expect(hasGenreMembership(["crpg"], "rpg")).toBe(true);
    expect(hasGenreMembership(["visual-novel"], "avn")).toBe(false);
    expect(hasGenreMembership(["strategy"], "rpg")).toBe(false);
    expect(hasGenreMembership([], "rpg")).toBe(false);
  });

  it("deduplicates genres and removes supersets when a subset is present", () => {
    expect(normalizeGenreSlugs(["visual-novel", "avn", "avn", "horror"])).toEqual([
      "avn",
      "horror",
    ]);
    expect(normalizeGenreSlugs(["rpg", "jrpg", "arpg"])).toEqual(["jrpg", "arpg"]);
  });

  it("keeps a superset when none of its subsets are present", () => {
    expect(normalizeGenreSlugs(["rpg", "strategy", "rpg"])).toEqual([
      "rpg",
      "strategy",
    ]);
  });

  it("identifies only configured supersets with a present subset", () => {
    expect(shouldExcludeSuperset("visual-novel", ["adventure", "avn"])).toBe(true);
    expect(shouldExcludeSuperset("visual-novel", ["adventure"])).toBe(false);
    expect(shouldExcludeSuperset("strategy", ["rpg", "jrpg"])).toBe(false);
  });
});

describe("isRedundantSupersetGenre", () => {
  it("flags a superset genre with no match of its own", () => {
    expect(isRedundantSupersetGenre("visual-novel", 0)).toBe(true);
    expect(isRedundantSupersetGenre("rpg", 0)).toBe(true);
  });

  it("keeps supersets with their own matches and every other genre", () => {
    expect(isRedundantSupersetGenre("visual-novel", 3)).toBe(false);
    expect(isRedundantSupersetGenre("avn", 0)).toBe(false);
    expect(isRedundantSupersetGenre("unknown", 0)).toBe(false);
  });
});

describe("genreCombos", () => {
  type Game = { keys: string[]; genres?: Array<{ genres_id?: { slug?: string | null } | null }> | null };
  const game = (keys: string[], ...slugs: string[]): Game => ({
    keys,
    genres: slugs.map((slug) => ({ genres_id: { slug } })),
  });
  const combos = (games: Game[]) => genreCombos(games, (entry) => entry.keys)
    .map(({ prefix, genre, count, totalCount }) => `${prefix}/${genre}:${count}/${totalCount}`)
    .sort();

  it("reports no own match for a superset whose games all come from subset genres", () => {
    expect(combos([game(["a"], "avn"), game(["a"], "crpg")]))
      .toEqual(["a/avn:1/1", "a/crpg:1/1", "a/rpg:0/1", "a/visual-novel:0/1"]);
  });

  it("counts a superset's own match apart from the games it inherits", () => {
    expect(combos([game(["a"], "avn"), game(["a"], "visual-novel")]))
      .toEqual(["a/avn:1/1", "a/visual-novel:1/2"]);
  });

  it("counts each prefix separately", () => {
    expect(combos([game(["a", "b"], "avn"), game(["b"], "visual-novel")]))
      .toEqual(["a/avn:1/1", "a/visual-novel:0/1", "b/avn:1/1", "b/visual-novel:1/2"]);
  });

  it("groups games without genres as unknown and skips games with no prefix", () => {
    expect(combos([{ keys: ["a"], genres: null }, { keys: ["a"] }, game([], "avn")]))
      .toEqual(["a/unknown:2/2"]);
  });
});
