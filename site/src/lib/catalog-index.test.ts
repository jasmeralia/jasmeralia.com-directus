import { describe, expect, it } from "vitest";

import {
  CATALOG_PLAYER_STATUSES,
  mergeCatalogPlatforms,
  summarizeCatalogGames,
  type CatalogGame,
} from "./catalog-index";

describe("summarizeCatalogGames", () => {
  it("counts every player status, unknown status, and completion progress", () => {
    const games: CatalogGame[] = [
      ...CATALOG_PLAYER_STATUSES.map((player_status) => ({ player_status })),
      { player_status: "unexpected" },
      { player_status: null },
      { player_status: "completed", genres: [{ genres_id: { slug: "rpg" } }] },
      { player_status: "waiting_for_update", genres: [{ genres_id: { slug: "avn" } }] },
      { player_status: "waiting_for_update", genres: [{ genres_id: { slug: "rpg" } }] },
    ];

    const summary = summarizeCatalogGames(games);

    expect(summary.total).toBe(games.length);
    expect(summary.statuses).toEqual({
      not_started: 1,
      plan_to_play: 1,
      in_progress: 1,
      on_hold: 1,
      waiting_for_update: 3,
      did_not_finish: 1,
      completed: 2,
      not_set: 2,
    });
    expect(summary.completed).toBe(3);
    expect(summary.percent).toBe(25);
  });

  it("deduplicates platforms within a game and ignores non-download links", () => {
    const summary = summarizeCatalogGames([{
      links: [
        { url: "https://store.steampowered.com/app/1", kind: "download" },
        { url: "https://store.steampowered.com/app/1?ref=other", kind: "download" },
        { url: "https://creator.itch.io/game", kind: "download" },
        { url: "https://direct.example/game.zip", kind: "download" },
        { url: "https://guide.example/walkthrough", kind: "walkthrough" },
      ],
    }]);

    expect(summary.platforms.map(({ key }) => key)).toEqual(["steam", "itch", "other"]);
    expect(summary.platforms.find(({ key }) => key === "other")).toMatchObject({
      label: "Other/direct",
      icon: "/icons/link.svg",
    });
  });

  it("returns null progress for an empty group", () => {
    expect(summarizeCatalogGames([])).toEqual({
      total: 0,
      statuses: {
        not_started: 0,
        plan_to_play: 0,
        in_progress: 0,
        on_hold: 0,
        waiting_for_update: 0,
        did_not_finish: 0,
        completed: 0,
        not_set: 0,
      },
      completed: 0,
      percent: null,
      platforms: [],
    });
  });
});

describe("mergeCatalogPlatforms", () => {
  it("deduplicates the catalog-wide platform filters in stable order", () => {
    const summaries = [
      summarizeCatalogGames([
        { links: [{ url: "https://store.epicgames.com/p/game", kind: "download" }] },
        { links: [{ url: "https://creator.itch.io/game", kind: "download" }] },
      ]),
      summarizeCatalogGames([
        { links: [{ url: "https://store.epicgames.com/p/another", kind: "download" }] },
        { links: [{ url: "https://store.steampowered.com/app/2", kind: "download" }] },
      ]),
    ];

    expect(mergeCatalogPlatforms(summaries).map(({ key }) => key)).toEqual([
      "steam",
      "itch",
      "epic",
    ]);
  });
});
