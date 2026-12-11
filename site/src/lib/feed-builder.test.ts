import { describe, expect, it } from "vitest";

import { mockDirectusFetch } from "../test/directus-mock";
import { buildFeedEntries, buildSourceEntries, renderFeedXml, type FeedEntry } from "./feed-builder";

type FeedRouteConfig = {
  gameRevisions?: unknown[];
  reviewRevisions?: unknown[];
  tierListRevisions?: unknown[];
  bundleMemberRevisions?: unknown[];
  sectionRevisions?: unknown[];
  musicListRevisions?: unknown[];
  musicTrackRevisions?: unknown[];
  linkRevisions?: unknown[];
  tlgActivities?: unknown[];
  linkActivities?: unknown[];
  genreActivities?: unknown[];
  games?: unknown[];
  sectionRows?: unknown[];
  bundleMembers?: unknown[];
  tierLists?: unknown[];
  tlgItems?: unknown[];
  linkItems?: unknown[];
  musicLists?: unknown[];
  genreRows?: unknown[];
};

const feedRoutes = (config: FeedRouteConfig) => [
  { match: /\/revisions\?.*collection\]\[_eq\]=games(?:&|$)/, data: config.gameRevisions ?? [] },
  { match: /\/revisions\?.*collection\]\[_eq\]=reviews(?:&|$)/, data: config.reviewRevisions ?? [] },
  { match: /\/revisions\?.*collection\]\[_eq\]=tier_lists(?:&|$)/, data: config.tierListRevisions ?? [] },
  { match: /\/revisions\?.*collection\]\[_eq\]=game_bundle_members(?:&|$)/, data: config.bundleMemberRevisions ?? [] },
  { match: /\/revisions\?.*collection\]\[_eq\]=game_sections(?:&|$)/, data: config.sectionRevisions ?? [] },
  { match: /\/revisions\?.*collection\]\[_eq\]=games_music_lists(?:&|$)/, data: config.musicListRevisions ?? [] },
  { match: /\/revisions\?.*collection\]\[_eq\]=games_tracks(?:&|$)/, data: config.musicTrackRevisions ?? [] },
  { match: /\/revisions\?.*collection\]\[_eq\]=games_links(?:&|$)/, data: config.linkRevisions ?? [] },
  { match: /\/activity\?.*tier_list_games(?:&|$)/, data: config.tlgActivities ?? [] },
  { match: /\/activity\?.*games_links(?:&|$)/, data: config.linkActivities ?? [] },
  { match: /\/activity\?.*games_genres(?:&|$)/, data: config.genreActivities ?? [] },
  { match: "/items/tier_list_games?", data: config.tlgItems ?? [] },
  { match: "/items/games_links?", data: config.linkItems ?? [] },
  { match: "/items/reviews?", data: [] },
  { match: "/items/tier_lists?", data: config.tierLists ?? [] },
  { match: "/items/game_bundle_members?", data: config.bundleMembers ?? [] },
  { match: "/items/games?", data: config.games ?? [] },
  { match: "/items/game_sections?", data: config.sectionRows ?? [] },
  { match: "/items/games_music_lists?", data: config.musicLists ?? [] },
  { match: "/items/games_genres?", data: config.genreRows ?? [] },
];

describe("buildFeedEntries", () => {
  it("keeps the legacy feed window through older GSL synopsis revisions", async () => {
    const games = [
      { id: 1, title: "Added Game", slug: "added-game" },
      { id: 2, title: "Updated Game", slug: "updated-game" },
    ];
    const realRevisions = [
      { id: 3, item: "2", collection: "games", data: { ...games[1], player_status: "completed" }, delta: { player_status: "completed" }, activity: { id: 103, action: "update", timestamp: "2026-10-02T01:02:03Z" } },
      { id: 2, item: "2", collection: "games", data: { ...games[1], player_status: "in_progress" }, delta: { synopsis: "Previous snapshot" }, activity: { id: 102, action: "update", timestamp: "2026-10-01T02:02:03Z" } },
      { id: 1, item: "1", collection: "games", data: games[0], delta: {}, activity: { id: 101, action: "create", timestamp: "2026-10-01T01:02:03Z" } },
    ];
    mockDirectusFetch(feedRoutes({ games, gameRevisions: realRevisions }));
    const before = await buildFeedEntries();
    expect(before.map((entry) => entry.title)).toEqual(["Game Updated: Updated Game", "Game Added: Added Game"]);
    expect(before[0].description).toContain("In Progress");
    expect(before[0].description).toContain("Completed");

    const synopsisRevisions = Array.from({ length: 101 }, (_, i) => ({
      id: 200 + i, item: "2", collection: "games", data: games[1],
      delta: { synopsis: "A story.", synopsis_source: "gsl" },
      activity: { id: 1200 + i, action: "update", timestamp: "2026-10-03T01:02:03Z" },
    }));
    mockDirectusFetch(feedRoutes({ games, gameRevisions: [...synopsisRevisions, ...realRevisions] }));
    expect(await buildFeedEntries()).toEqual(before);
  });

  it("preserves the published GUID at the legacy revision-cap boundary", async () => {
    const game = { id: 1, title: "Boundary Game", slug: "boundary-game" };
    const statusUpdate = { id: 200, item: "1", collection: "games", data: { ...game, player_status: "completed" }, delta: { player_status: "completed" }, activity: { id: 1200, action: "update", timestamp: "2026-10-03T01:20:00Z" } };
    const metadata = Array.from({ length: 99 }, (_, i) => ({
      id: 199 - i, item: "1", collection: "games", data: { ...game, player_status: "in_progress" },
      delta: { date_updated: "2026-10-03T01:10:00Z" },
      activity: { id: 1199 - i, action: "update", timestamp: "2026-10-03T01:10:00Z" },
    }));
    const olderUpdate = { id: 100, item: "1", collection: "games", data: { ...game, player_status: "in_progress", release_year: 2024 }, delta: { release_year: 2024 }, activity: { id: 1100, action: "update", timestamp: "2026-10-03T01:00:00Z" } };
    const legacyWindow = [statusUpdate, ...metadata];
    mockDirectusFetch(feedRoutes({ games: [game], gameRevisions: legacyWindow }));
    const before = await buildFeedEntries();
    expect(before).toHaveLength(1);
    expect(before[0].guid).toBe("game:boundary-game:play_status:2026-10-03T01:20:00Z");
    const backfill = Array.from({ length: 101 }, (_, i) => ({
      id: 300 + i, item: "1", collection: "games", data: game,
      delta: { synopsis: "A story.", synopsis_source: "gsl", date_updated: "2026-10-04T01:00:00Z" },
      activity: { id: 1300 + i, action: "update", timestamp: "2026-10-04T01:00:00Z" },
    }));
    // The older event is outside the original cap; admitting it would consolidate
    // it with the published status update and replace that update's GUID.
    mockDirectusFetch(feedRoutes({ games: [game], gameRevisions: [...backfill, ...legacyWindow, olderUpdate] }));
    expect(await buildFeedEntries()).toEqual(before);
  });

  it("uses truthful available-content wording for Waiting for Update RSS status", async () => {
    const game = { id: 9, title: "Waiting Game", slug: "waiting-game", section_style: "linear", section_noun: "Chapter" };
    mockDirectusFetch(feedRoutes({
      games: [game],
      gameRevisions: [
        { id: 92, item: "9", collection: "games", data: { ...game, player_status: "waiting_for_update", current_section: 1 }, delta: { player_status: "waiting_for_update" }, activity: { action: "update", timestamp: "2026-10-03T02:00:00Z" } },
        { id: 91, item: "9", collection: "games", data: { ...game, player_status: "in_progress", current_section: 1 }, delta: {}, activity: { action: "update", timestamp: "2026-10-03T01:00:00Z" } },
      ],
      sectionRows: [
        { id: 901, games_id: 9, bundle_member_id: null, number: 1, title: "Opening", completed: false },
        { id: 902, games_id: 9, bundle_member_id: null, number: 2, title: "Finale", completed: false },
      ],
    }));
    const entry = (await buildFeedEntries())[0];
    expect(entry.description).toContain("**Play Status**: In Progress → Waiting for Update");
    expect(entry.description).toContain("**Available Content**: 100% (latest tracked section: Opening, 1/2 Chapters)");
  });

  it("does not show a zero-denominator section label for a waiting game without section rows", async () => {
    const game = { id: 9, title: "Untracked Waiting Game", slug: "untracked-waiting-game" };
    mockDirectusFetch(feedRoutes({
      games: [game],
      gameRevisions: [
        { id: 92, item: "9", collection: "games", data: { ...game, player_status: "waiting_for_update", current_section: 2 }, delta: { current_section: 2 }, activity: { action: "update", timestamp: "2026-10-03T02:00:00Z" } },
        { id: 91, item: "9", collection: "games", data: { ...game, player_status: "in_progress", current_section: 2 }, delta: {}, activity: { action: "update", timestamp: "2026-10-03T01:00:00Z" } },
      ],
    }));
    const entry = (await buildFeedEntries())[0];
    expect(entry.description).toContain("Available content: 100% (latest tracked section: Chapter 2)");
    expect(entry.description).not.toMatch(/\b2\/0\b/);
  });

  it("includes available-content context when a waiting game is created", async () => {
    const game = { id: 9, title: "Waiting Game", slug: "waiting-game" };
    mockDirectusFetch(feedRoutes({
      games: [game],
      gameRevisions: [{
        id: 92, item: "9", collection: "games",
        data: { ...game, player_status: "waiting_for_update" },
        delta: { player_status: "waiting_for_update" },
        activity: { action: "create", timestamp: "2026-10-03T02:00:00Z" },
      }],
    }));
    const entry = (await buildFeedEntries())[0];
    expect(entry.description).toContain("**Play Status**: Waiting for Update");
    expect(entry.description).toContain("**Available Content**: 100% (no chapters are tracked)");
  });

  it("announces a synopsis-only Steam backfill without exposing its text", async () => {
    const games = [
      { id: 1, title: "New Synopsis", slug: "new-synopsis" },
      { id: 2, title: "Changed Synopsis", slug: "changed-synopsis" },
    ];
    const revisions = [
      { id: 4, item: "2", collection: "games", data: { ...games[1], synopsis: "Replacement secret prose.", synopsis_source: "steam" }, delta: { synopsis: "Replacement secret prose.", synopsis_source: "steam" }, activity: { id: 104, action: "update", timestamp: "2026-10-03T02:00:00Z" } },
      { id: 3, item: "2", collection: "games", data: { ...games[1], synopsis: "Previous secret prose.", synopsis_source: "gsl" }, delta: { date_updated: "2026-10-03T01:59:00Z" }, activity: { id: 103, action: "update", timestamp: "2026-10-03T01:59:00Z" } },
      { id: 2, item: "1", collection: "games", data: { ...games[0], synopsis: "Private new prose.", synopsis_source: "steam" }, delta: { synopsis: "Private new prose.", synopsis_source: "steam" }, activity: { id: 102, action: "update", timestamp: "2026-10-03T01:00:00Z" } },
      { id: 1, item: "1", collection: "games", data: { ...games[0], synopsis: null, synopsis_source: null }, delta: { date_updated: "2026-10-03T00:59:00Z" }, activity: { id: 101, action: "update", timestamp: "2026-10-03T00:59:00Z" } },
    ];
    mockDirectusFetch(feedRoutes({ games, gameRevisions: revisions }));
    const entries = await buildFeedEntries();
    expect(entries.map(({ title, description, guid }) => ({ title, description, guid }))).toEqual([
      { title: "Synopsis Updated: Changed Synopsis", description: "**Synopsis**: Updated", guid: "game:changed-synopsis:synopsis_updated:2026-10-03T02:00:00Z" },
      { title: "Synopsis Added: New Synopsis", description: "**Synopsis**: Added", guid: "game:new-synopsis:synopsis_added:2026-10-03T01:00:00Z" },
    ]);
    expect(JSON.stringify(entries)).not.toContain("secret prose");
    expect(JSON.stringify(entries)).not.toContain("Private new prose");
  });

  it("caps the feed at 50 while keeping synopsis announcements content-free", async () => {
    const games = Array.from({ length: 220 }, (_, index) => ({
      id: index + 1,
      title: `Steam AVN ${index + 1}`,
      slug: `steam-avn-${index + 1}`,
    }));
    const revisions = games.flatMap((game, index) => [
      {
        id: 1000 + index,
        item: String(game.id),
        collection: "games",
        data: { ...game, synopsis: `private synopsis ${index}`, synopsis_source: "steam" },
        delta: { synopsis: `private synopsis ${index}`, synopsis_source: "steam" },
        activity: { id: 2000 + index, action: "update", timestamp: `2026-10-10T01:${String(index % 60).padStart(2, "0")}:03Z` },
      },
      {
        id: 500 + index,
        item: String(game.id),
        collection: "games",
        data: { ...game, synopsis: null, synopsis_source: null },
        delta: { date_updated: "2026-10-09T01:02:03Z" },
        activity: { id: 1500 + index, action: "update", timestamp: "2026-10-09T01:02:03Z" },
      },
    ]);
    mockDirectusFetch(feedRoutes({ games, gameRevisions: revisions }));

    const entries = await buildFeedEntries();
    expect(entries).toHaveLength(50);
    expect(entries.every((entry) => entry.description === "**Synopsis**: Added")).toBe(true);
    expect(JSON.stringify(entries)).not.toContain("private synopsis");
  });

  it("keeps a mixed Steam synopsis update when it falls outside the ordinary revision cap", async () => {
    const game = { id: 88, title: "Cap Game", slug: "cap-game" };
    const ordinary = Array.from({ length: 101 }, (_, index) => ({
      id: 102 - index,
      item: "88",
      collection: "games",
      data: { ...game, release_year: 2000 + index },
      delta: { release_year: 2000 + index },
      activity: { action: "update", timestamp: `2026-10-${String(1 + Math.floor(index / 24)).padStart(2, "0")}T${String(index % 24).padStart(2, "0")}:00:00Z` },
    }));
    const mixedSynopsis = {
      id: 1,
      item: "88",
      collection: "games",
      data: { ...game, synopsis: "New synopsis", synopsis_source: "steam", release_year: 2025 },
      delta: { synopsis: "New synopsis", synopsis_source: "steam", release_year: 2025 },
      activity: { action: "update", timestamp: "2026-12-10T12:00:00Z" },
    };
    mockDirectusFetch(feedRoutes({ games: [game], gameRevisions: [mixedSynopsis, ...ordinary] }));

    const entries = await buildFeedEntries();
    expect(entries.some((entry) => entry.description.includes("**Synopsis**: Added"))).toBe(true);
  });

  it("does not require timestamps from revisions outside the ordinary event window", async () => {
    const game = { id: 89, title: "Timestamp Game", slug: "timestamp-game" };
    const recent = Array.from({ length: 100 }, (_, index) => ({
      id: 101 - index,
      item: "89",
      collection: "games",
      data: { ...game, release_year: 1900 + index },
      delta: { release_year: 1900 + index },
      activity: { action: "update", timestamp: `2026-10-${String(1 + Math.floor(index / 24)).padStart(2, "0")}T${String(index % 24).padStart(2, "0")}:00:00Z` },
    }));
    mockDirectusFetch(feedRoutes({
      games: [game],
      gameRevisions: [
        ...recent,
        { id: 1, item: "89", collection: "games", data: { ...game, release_year: 1899 }, delta: { release_year: 1899 }, activity: { action: "update" } },
      ],
    }));

    await expect(buildFeedEntries()).resolves.toBeDefined();
  });

  it("keeps a status event when the same edit also changes the synopsis", async () => {
    const game = { id: 1, title: "Mixed Edit", slug: "mixed-edit" };
    mockDirectusFetch(feedRoutes({
      games: [game],
      gameRevisions: [
        { id: 2, item: "1", collection: "games", data: { ...game, player_status: "completed", synopsis: "Updated secret.", synopsis_source: "steam" }, delta: { synopsis: "Updated secret.", synopsis_source: "steam", player_status: "completed" }, activity: { id: 102, action: "update", timestamp: "2026-10-03T01:20:00Z" } },
        { id: 1, item: "1", collection: "games", data: { ...game, synopsis: "Old secret.", synopsis_source: "gsl" }, delta: { date_updated: "2026-10-03T01:19:00Z" }, activity: { id: 101, action: "update", timestamp: "2026-10-03T01:19:00Z" } },
      ],
    }));
    const entries = await buildFeedEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].description).toBe("**Play Status**: Completed\n**Synopsis**: Updated");
    expect(entries[0].guid).toBe("game:mixed-edit:play_status:2026-10-03T01:20:00Z");
    expect(entries[0].description).not.toContain("secret");
  });

  it("uses bundle-member revision snapshots for historical progress and live data only for display metadata", async () => {
    const parentGame = { id: 50, title: "Progress Bundle", slug: "progress-bundle" };
    const revisions = [
      {
        id: 502,
        item: "51",
        collection: "game_bundle_members",
        data: { id: 51, games_id: 50, title: "Snapshot Title", player_status: "in_progress", section_noun: "Episode", current_section: 2, current_render: 50 },
        delta: { current_render: 50 },
        activity: { id: 5020, action: "update", timestamp: "2026-10-02T00:00:00Z" },
      },
      {
        id: 501,
        item: "51",
        collection: "game_bundle_members",
        data: { id: 51, games_id: 50, title: "Snapshot Title", player_status: "in_progress", section_noun: "Episode", current_section: 2, current_render: 25 },
        delta: { current_render: 25 },
        activity: { id: 5010, action: "update", timestamp: "2026-10-01T00:00:00Z" },
      },
    ];
    mockDirectusFetch(feedRoutes({
      games: [parentGame],
      bundleMemberRevisions: revisions,
      bundleMembers: [{
        id: 51,
        games_id: 50,
        title: "Live Display Title",
        player_status: "completed",
        section_noun: "Episode",
        current_section: 3,
        current_render: 300,
      }],
      sectionRows: [
        { id: 511, bundle_member_id: 51, games_id: null, number: 1, title: "Episode 1", render_count: 100 },
        { id: 512, bundle_member_id: 51, games_id: null, number: 2, title: "Episode 2", render_count: 100 },
        { id: 513, bundle_member_id: 51, games_id: null, number: 3, title: "Episode 3", render_count: 300 },
      ],
    }));

    const entries = await buildFeedEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe("Included Game Updated - Live Display Title");
    expect(entries[0].description).toBe("**Current Progress**: Episode 2 (2/3, 25%) → Episode 2 (2/3, 30%)");
  });

  it("does not announce non-Steam synopsis revisions", async () => {
    mockDirectusFetch(feedRoutes({
      gameRevisions: [{
        id: 901,
        item: "901",
        collection: "games",
        data: { title: "Synopsis Game", slug: "synopsis-game", synopsis: "A story.", synopsis_source: "gsl" },
        delta: { synopsis: "A story.", synopsis_source: "gsl" },
        activity: { id: 1901, action: "update", timestamp: "2026-10-10T01:02:03Z" },
      }],
      games: [{ id: 901, title: "Synopsis Game", slug: "synopsis-game" }],
    }));

    expect(await buildFeedEntries()).toEqual([]);
  });

  it("characterizes existing feed output for event families affected by the refactor", async () => {
    const cases: { name: string; config: FeedRouteConfig; expected: Record<string, unknown> }[] = [
      {
        name: "game created",
        config: {
          gameRevisions: [{ id: 1, item: "1", collection: "games", data: { title: "New Game", slug: "new-game", release_year: 2024 }, delta: {}, activity: { id: 101, action: "create", timestamp: "2026-10-01T01:02:03Z" } }],
          games: [{ id: 1, title: "New Game", slug: "new-game" }],
        },
        expected: { title: "Game Added: New Game", description: "**Year**: 2024", guid: "game:new-game:created:2026-10-01T01:02:03Z", pubDate: "2026-10-01T01:02:03.000Z", nsfw: false, completed: false },
      },
      {
        name: "game updated",
        config: {
          gameRevisions: [
            { id: 2, item: "2", collection: "games", data: { title: "Updated Game", slug: "updated-game", player_status: "completed" }, delta: { player_status: "completed" }, activity: { id: 102, action: "update", timestamp: "2026-10-02T01:02:03Z" } },
            { id: 1, item: "2", collection: "games", data: { title: "Updated Game", slug: "updated-game", player_status: "in_progress" }, delta: {}, activity: { id: 101, action: "update", timestamp: "2026-10-02T01:01:03Z" } },
          ],
          games: [{ id: 2, title: "Updated Game", slug: "updated-game" }],
        },
        expected: { title: "Game Updated: Updated Game", description: "**Play Status**: In Progress → Completed", guid: "game:updated-game:play_status:2026-10-02T01:02:03Z", pubDate: "2026-10-02T01:02:03.000Z", nsfw: false, completed: true },
      },
      {
        name: "download link added",
        config: {
          linkActivities: [{ id: 201, action: "create", collection: "games_links", item: "21", timestamp: "2026-10-03T01:02:03Z" }],
          linkItems: [{ id: 21, games_id: 3, url: "https://store.test/game", kind: "download" }],
          games: [{ id: 3, title: "Linked Game", slug: "linked-game" }],
        },
        expected: { title: "Download Link Added: Linked Game", description: "**URL**: https://store.test/game", guid: "game:linked-game:link_create_download_201:2026-10-03T01:02:03Z", pubDate: "2026-10-03T01:02:03.000Z", nsfw: false, completed: false },
      },
      {
        name: "walkthrough link updated",
        config: {
          linkActivities: [{ id: 202, action: "update", collection: "games_links", item: "22", timestamp: "2026-10-04T01:02:03Z" }],
          linkItems: [{ id: 22, games_id: 4, url: "https://guide.test/new", kind: "walkthrough" }],
          games: [{ id: 4, title: "Guide Game", slug: "guide-game" }],
        },
        expected: { title: "Walkthrough Link Updated: Guide Game", description: "**URL**: https://guide.test/new", guid: "game:guide-game:link_update_walkthrough_202:2026-10-04T01:02:03Z", pubDate: "2026-10-04T01:02:03.000Z", nsfw: false, completed: false },
      },
      {
        name: "other link added",
        config: {
          linkActivities: [{ id: 203, action: "create", collection: "games_links", item: "23", timestamp: "2026-10-05T01:02:03Z" }],
          linkItems: [{ id: 23, games_id: 5, url: "https://social.test/page", kind: "other" }],
          games: [{ id: 5, title: "Other Game", slug: "other-game" }],
        },
        expected: { title: "Other Link Added: Other Game", description: "**URL**: https://social.test/page", guid: "game:other-game:link_create_other_203:2026-10-05T01:02:03Z", pubDate: "2026-10-05T01:02:03.000Z", nsfw: false, completed: false },
      },
      {
        name: "included game added",
        config: {
          bundleMemberRevisions: [{ id: 301, item: "31", collection: "game_bundle_members", data: { id: 31, games_id: 6, title: "First Included", release_year: 2020 }, delta: {}, activity: { id: 3010, action: "create", timestamp: "2026-10-06T01:02:03Z" } }],
          games: [{ id: 6, title: "Bundle Game", slug: "bundle-game" }],
        },
        expected: { title: "Included Game Added - First Included", description: "**Title**: First Included\n**Year**: 2020", guid: "game:bundle-game:member_created_31_301:2026-10-06T01:02:03Z", pubDate: "2026-10-06T01:02:03.000Z", nsfw: false, completed: false },
      },
      {
        name: "included game updated",
        config: {
          bundleMemberRevisions: [
            { id: 312, item: "32", collection: "game_bundle_members", data: { id: 32, games_id: 7, title: "Second Included", player_status: "completed" }, delta: { player_status: "completed" }, activity: { id: 3120, action: "update", timestamp: "2026-10-07T01:02:03Z" } },
            { id: 311, item: "32", collection: "game_bundle_members", data: { id: 32, games_id: 7, title: "Second Included", player_status: "in_progress" }, delta: { sort: 1 }, activity: { id: 3110, action: "update", timestamp: "2026-10-06T01:02:03Z" } },
          ],
          games: [{ id: 7, title: "Bundle Game Two", slug: "bundle-game-two" }],
        },
        expected: { title: "Included Game Updated - Second Included", description: "**Play Status**: In Progress \u2192 Completed", guid: "game:bundle-game-two:member_updated_32_312:2026-10-07T01:02:03Z", pubDate: "2026-10-07T01:02:03.000Z", nsfw: false, completed: true },
      },
      {
        name: "included game removed",
        config: {
          bundleMemberRevisions: [{ id: 321, item: "33", collection: "game_bundle_members", data: { id: 33, games_id: 8, title: "Removed Included" }, delta: null, activity: { id: 3210, action: "delete", timestamp: "2026-10-08T01:02:03Z" } }],
          games: [{ id: 8, title: "Bundle Game Three", slug: "bundle-game-three" }],
        },
        expected: { title: "Included Game Removed - Removed Included", description: "Included game removed.", guid: "game:bundle-game-three:member_removed_33_3210:2026-10-08T01:02:03Z", pubDate: "2026-10-08T01:02:03.000Z", nsfw: false, completed: false },
      },
      {
        name: "review published",
        config: {
          reviewRevisions: [{ id: 401, item: "41", collection: "reviews", data: { title: "A Review", slug: "a-review", status: "published", rating: 8, published_at: "2026-10-09T00:00:00Z" }, delta: {}, activity: { id: 4010, action: "create", timestamp: "2026-10-09T01:02:03Z" } }],
          tlgItems: [],
        },
        expected: { title: "Review Published: A Review", description: "**Rating**: 8/10\n**Published**: 2026-10-09", guid: "review:a-review:published:2026-10-09T01:02:03Z", pubDate: "2026-10-09T01:02:03.000Z", nsfw: false, completed: false },
      },
      {
        name: "review updated",
        config: {
          reviewRevisions: [{ id: 402, item: "42", collection: "reviews", data: { title: "A Review Update", slug: "a-review-update", status: "published" }, delta: { rating: 9 }, activity: { id: 4020, action: "update", timestamp: "2026-10-10T01:02:03Z" } }],
        },
        expected: { title: "Review Updated: A Review Update", description: "**Rating**: 9", guid: "review:a-review-update:updated:2026-10-10T01:02:03Z", pubDate: "2026-10-10T01:02:03.000Z", nsfw: false, completed: false },
      },
      {
        name: "tier list published",
        config: {
          tierListRevisions: [{ id: 501, item: "51", collection: "tier_lists", data: { title: "Top Games", slug: "top-games", description: "Favorites", status: "published" }, delta: { status: "published" }, activity: { id: 5010, action: "update", timestamp: "2026-10-11T01:02:03Z" } }],
          tierLists: [{ id: 51, title: "Top Games", slug: "top-games" }],
        },
        expected: { title: "Tier List Published: Top Games", description: "**Title**: Top Games\n**Description**: Favorites", guid: "tier-list:top-games:published:2026-10-11T01:02:03Z", pubDate: "2026-10-11T01:02:03.000Z", nsfw: false, completed: false },
      },
    ];

    for (const { name, config, expected } of cases) {
      mockDirectusFetch(feedRoutes(config));
      const entries = await buildFeedEntries();
      expect(entries, name).toHaveLength(1);
      const { title, description, guid, pubDate, nsfw, completed } = entries[0];
      expect({ title, description, guid, pubDate: pubDate.toISOString(), nsfw, completed }, name).toEqual(expected);
    }
  });

  it("suppresses game revisions containing only version fields and skipped noise", async () => {
    mockDirectusFetch(feedRoutes({
      gameRevisions: [
        {
          id: 2,
          item: "1",
          collection: "games",
          data: { title: "Versioned Game", slug: "versioned-game" },
          delta: {
            version_orion: "0.2",
            version_typhoon: "0.3",
            version_gsl: "0.4",
            date_updated: "2026-09-10T12:00:00Z",
          },
          activity: { action: "update", timestamp: "2026-09-10T12:00:00Z" },
        },
      ],
      games: [{ id: 1, title: "Versioned Game", slug: "versioned-game" }],
    }));

    await expect(buildFeedEntries()).resolves.toEqual([]);
  });

  it("shows old and new values on a review update when the previous revision is in the window", async () => {
    mockDirectusFetch(feedRoutes({
      reviewRevisions: [
        { id: 431, item: "43", collection: "reviews", data: { title: "R", slug: "r", status: "published", rating: 4 }, delta: { rating: 4 }, activity: { id: 4310, action: "update", timestamp: "2026-10-12T00:00:00Z" } },
        { id: 430, item: "43", collection: "reviews", data: { title: "R", slug: "r", status: "published", rating: 3 }, delta: { rating: 3 }, activity: { id: 4300, action: "update", timestamp: "2026-10-11T00:00:00Z" } },
      ],
    }));
    const entries = await buildFeedEntries();
    expect(entries.map(({ title, description, guid }) => ({ title, description, guid }))).toEqual([
      { title: "Review Updated: R", description: "**Rating**: 3 \u2192 4", guid: "review:r:updated:2026-10-12T00:00:00Z" },
      { title: "Review Updated: R", description: "**Rating**: 3", guid: "review:r:updated:2026-10-11T00:00:00Z" },
    ]);
  });

  it("emits a genre event and lists only initial genres in a new-game description", async () => {
    mockDirectusFetch(feedRoutes({
      gameRevisions: [{
        id: 700, item: "70", collection: "games",
        data: { title: "Genre Game", slug: "genre-game", release_year: 2025 }, delta: {},
        activity: { id: 7000, action: "create", timestamp: "2026-10-01T00:00:00Z" },
      }],
      genreRows: [
        { id: 701, games_id: 70, genres_id: { name: "Initial" } },
        { id: 702, games_id: 70, genres_id: { name: "Added Later" } },
      ],
      genreActivities: [
        { id: 7010, action: "create", collection: "games_genres", item: "701", timestamp: "2026-10-01T00:04:00Z" },
        { id: 7020, action: "create", collection: "games_genres", item: "702", timestamp: "2026-10-01T01:00:00Z" },
      ],
      games: [{ id: 70, title: "Genre Game", slug: "genre-game" }],
    }));

    const entries = await buildFeedEntries();
    expect(entries.map(({ title, description, guid }) => ({ title, description, guid }))).toEqual([
      {
        title: "Genre Added: Genre Game",
        description: "**Genre**: Added Later",
        guid: "game:genre-game:genre_added_7020:2026-10-01T01:00:00Z",
      },
      {
        title: "Game Added: Genre Game",
        description: "**Year**: 2025\n**Genres**: Initial",
        guid: "game:genre-game:created:2026-10-01T00:00:00Z",
      },
    ]);
  });

  it("uses shared event titles for other and GameStoryLog link kinds", async () => {
    mockDirectusFetch(feedRoutes({
      linkActivities: [
        { id: 801, action: "create", collection: "games_links", item: "81", timestamp: "2026-10-02T00:00:00Z" },
        { id: 802, action: "create", collection: "games_links", item: "82", timestamp: "2026-10-02T00:40:00Z" },
      ],
      linkItems: [
        { id: 81, games_id: 80, url: "https://other.test", kind: "other" },
        { id: 82, games_id: 80, url: "https://gsl.test", kind: "gamestorylog" },
      ],
      linkRevisions: [
        { id: 812, item: "82", collection: "games_links", data: { url: "https://gsl.test", kind: "gamestorylog" }, delta: {}, activity: { id: 802, action: "create", timestamp: "2026-10-02T00:40:00Z" } },
        { id: 811, item: "81", collection: "games_links", data: { url: "https://other.test", kind: "other" }, delta: {}, activity: { id: 801, action: "create", timestamp: "2026-10-02T00:00:00Z" } },
      ],
      games: [{ id: 80, title: "Kinds Game", slug: "kinds-game" }],
    }));
    const entries = await buildFeedEntries();
    expect(entries.map(({ title, description }) => ({ title, description }))).toEqual([
      { title: "GameStoryLog Link Added: Kinds Game", description: "**URL**: https://gsl.test\n**Kind**: GameStoryLog" },
      { title: "Other Link Added: Kinds Game", description: "**URL**: https://other.test\n**Kind**: Other link" },
    ]);
  });

  it("orders tied game, revisionless link, and game update events by activity ID", async () => {
    mockDirectusFetch(feedRoutes({
      games: [{ id: 80, title: "Ordered Game", slug: "ordered-game" }],
      gameRevisions: [
        { id: 20, item: "80", collection: "games", data: { title: "Ordered Game", slug: "ordered-game", player_status: "on_hold" }, delta: { player_status: "on_hold" }, activity: { id: 30, action: "update", timestamp: "2026-10-02T12:00:00Z" } },
        { id: 10, item: "80", collection: "games", data: { title: "Ordered Game", slug: "ordered-game", release_year: 2020 }, delta: {}, activity: { id: 10, action: "create", timestamp: "2026-10-02T12:00:00Z" } },
      ],
      linkActivities: [{ id: 20, action: "create", collection: "games_links", item: "81", timestamp: "2026-10-02T12:00:00Z" }],
      linkItems: [{ id: 81, games_id: 80, url: "https://store.test", kind: "download" }],
    }));
    const entries = await buildFeedEntries();
    expect(entries).toHaveLength(1);
    const description = entries[0].description;
    expect(description.indexOf("Year")).toBeLessThan(description.indexOf("URL"));
    expect(description.indexOf("URL")).toBeLessThan(description.indexOf("Play Status"));
  });

  it("requests bundle-member slugs for duplicate-title progress labels", async () => {
    const fetchMock = mockDirectusFetch(feedRoutes({
      games: [{ id: 30, title: "Saints & Sinners", slug: "saints-sinners" }],
      bundleMembers: [{ id: 91, games_id: 30, slug: "episode-one", title: "Episode", player_status: "in_progress" }],
      bundleMemberRevisions: [
        { id: 91, item: "91", collection: "game_bundle_members", data: { id: 91, games_id: 30, slug: "episode-one", title: "Episode", player_status: "in_progress" }, delta: {}, activity: { id: 901, action: "create", timestamp: "2026-10-02T12:00:00Z" } },
      ],
    }));
    await buildFeedEntries();
    const memberFetch = fetchMock.mock.calls
      .map(([input]) => decodeURIComponent(String(input)))
      .find((url) => url.includes("/items/game_bundle_members?"));
    expect(memberFetch).toContain("slug");
  });

  it("keeps a bundle-member create even when its delta contains only a silent progress field", async () => {
    mockDirectusFetch(feedRoutes({
      games: [{ id: 30, title: "Saints & Sinners", slug: "saints-sinners" }],
      bundleMembers: [{ id: 92, games_id: 30, slug: "episode-two", title: "Episode Two" }],
      bundleMemberRevisions: [{
        id: 92, item: "92", collection: "game_bundle_members",
        data: { id: 92, games_id: 30, slug: "episode-two", title: "Episode Two" },
        delta: { current_render: null },
        activity: { id: 902, action: "create", timestamp: "2026-10-02T13:00:00Z" },
      }],
    }));
    const entries = await buildFeedEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe("Included Game Added - Episode Two");
  });

  it("keeps a game create even when its delta contains only a silent progress field", async () => {
    mockDirectusFetch(feedRoutes({
      gameRevisions: [{
        id: 93, item: "93", collection: "games",
        data: { title: "New Game", slug: "new-game" },
        delta: { current_render: null },
        activity: { id: 903, action: "create", timestamp: "2026-10-02T14:00:00Z" },
      }],
    }));
    const entries = await buildFeedEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe("Game Added: New Game");
  });

  it("uses an earlier sparse title delta when describing a later rename", async () => {
    mockDirectusFetch(feedRoutes({
      gameRevisions: [
        { id: 2, item: "94", collection: "games", data: null, delta: { title: "Renamed" }, activity: { id: 904, action: "update", timestamp: "2026-10-02T15:00:00Z" } },
        { id: 1, item: "94", collection: "games", data: { title: "Original", slug: "original-title" }, delta: {}, activity: { id: 903, action: "create", timestamp: "2026-10-02T14:00:00Z" } },
      ],
      games: [{ id: 94, title: "Renamed", slug: "renamed" }],
    }));
    const entries = await buildFeedEntries();
    expect(entries.map((entry) => entry.description)).toContain("**Title**: Original → Renamed");
  });

  it("does not carry an unanchored title delta into later sparse feed events", async () => {
    mockDirectusFetch(feedRoutes({
      games: [{ id: 95, title: "Trusted Name", slug: "trusted-name" }],
      gameRevisions: [
        { id: 2, item: "95", collection: "games", data: null, delta: { player_status: "on_hold" }, activity: { id: 905, action: "update", timestamp: "2026-10-02T15:00:00Z" } },
        { id: 1, item: "95", collection: "games", data: null, delta: { title: "Untrusted Name" }, activity: { id: 904, action: "update", timestamp: "2026-10-02T14:00:00Z" } },
      ],
    }));
    const entries = await buildFeedEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe("Game Updated: Trusted Name");
    expect(entries[0].description).not.toContain("Untrusted Name");
  });

  it("uses a sparse create title as the anchor for a later rename", async () => {
    mockDirectusFetch(feedRoutes({
      games: [{ id: 97, title: "Renamed Game", slug: "renamed-game" }],
      gameRevisions: [
        { id: 2, item: "97", collection: "games", data: null, delta: { title: "Renamed Game" }, activity: { id: 907, action: "update", timestamp: "2026-10-02T17:00:00Z" } },
        { id: 1, item: "97", collection: "games", data: null, delta: { title: "Original Game" }, activity: { id: 906, action: "create", timestamp: "2026-10-02T16:45:00Z" } },
      ],
    }));
    const entries = await buildFeedEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0].description).toContain("Original Game → Renamed Game");
  });

  it("does not use an unanchored sparse title for a deleted bundle-member heading", async () => {
    mockDirectusFetch(feedRoutes({
      games: [{ id: 30, title: "Saints & Sinners", slug: "saints-sinners" }],
      bundleMemberRevisions: [
        { id: 103, item: "103", collection: "game_bundle_members", data: null, delta: {}, activity: { id: 1003, action: "delete", timestamp: "2026-10-02T18:00:00Z" } },
        { id: 102, item: "103", collection: "game_bundle_members", data: null, delta: { title: "Untrusted Member" }, activity: { id: 1002, action: "update", timestamp: "2026-10-02T17:30:00Z" } },
        { id: 101, item: "103", collection: "game_bundle_members", data: { games_id: 30 }, delta: {}, activity: { id: 1001, action: "create", timestamp: "2026-10-02T17:00:00Z" } },
      ],
    }));
    const entries = await buildFeedEntries();
    expect(entries).toEqual([]);
    expect(JSON.stringify(entries)).not.toContain("Untrusted Member");
  });

  it("uses reconstructed NSFW data for recovered games and treats unknown ratings conservatively", async () => {
    mockDirectusFetch(feedRoutes({
      gameRevisions: [
        { id: 4, item: "99", collection: "games", data: null, delta: { player_status: "on_hold" }, activity: { id: 909, action: "update", timestamp: "2026-10-02T19:00:00Z" } },
        { id: 3, item: "99", collection: "games", data: { title: "Unknown Rating", slug: "unknown-rating", nsfw: false }, delta: {}, activity: { id: 908, action: "create", timestamp: "2026-10-02T18:00:00Z" } },
        { id: 2, item: "98", collection: "games", data: null, delta: { player_status: "on_hold" }, activity: { id: 907, action: "update", timestamp: "2026-10-02T18:00:00Z" } },
        { id: 1, item: "98", collection: "games", data: { title: "Recovered NSFW", slug: "recovered-nsfw", nsfw: true, genres: [] }, delta: {}, activity: { id: 906, action: "create", timestamp: "2026-10-02T17:00:00Z" } },
      ],
    }));
    const entries = await buildFeedEntries();
    expect(entries.find(({ title }) => title === "Game Updated: Recovered NSFW")?.nsfw).toBe(true);
    expect(entries.find(({ title }) => title === "Game Updated: Unknown Rating")?.nsfw).toBe(true);
  });

  it("keeps the legacy consolidated GUID when a recovered event joins the session", async () => {
    const first = { id: 110, item: "110", collection: "games", data: { title: "Stable Game", slug: "stable-game", player_status: "in_progress" }, delta: { player_status: "in_progress" }, activity: { id: 1110, action: "update", timestamp: "2026-10-02T20:00:00Z" } };
    const second = { id: 111, item: "110", collection: "games", data: { title: "Stable Game", slug: "stable-game", player_status: "completed" }, delta: { player_status: "completed" }, activity: { id: 1111, action: "update", timestamp: "2026-10-02T20:10:00Z" } };
    mockDirectusFetch(feedRoutes({ games: [{ id: 110, title: "Stable Game", slug: "stable-game" }], gameRevisions: [second, first] }));
    const published = await buildFeedEntries();
    expect(published).toHaveLength(1);
    const legacyGuid = published[0].guid;

    const recovered = { id: 109, item: "110", collection: "games", data: null, delta: { release_year: 2024 }, activity: { id: 1109, action: "update", timestamp: "2026-10-02T19:50:00Z" } };
    mockDirectusFetch(feedRoutes({ games: [{ id: 110, title: "Stable Game", slug: "stable-game" }], gameRevisions: [second, first, recovered] }));
    const updated = await buildFeedEntries();
    expect(updated).toHaveLength(1);
    expect(updated[0].guid).toBe(legacyGuid);
  });

  it("suppresses an unanchored title change when no trusted title is available", async () => {
    mockDirectusFetch(feedRoutes({
      gameRevisions: [{
        id: 96, item: "96", collection: "games", data: null, delta: { title: "Untrusted Name" },
        activity: { id: 906, action: "update", timestamp: "2026-10-02T16:00:00Z" },
      }],
    }));
    await expect(buildFeedEntries()).resolves.toEqual([]);
  });

  it("emits mixed game revisions without version-field description lines", async () => {
    mockDirectusFetch(feedRoutes({
      gameRevisions: [
        {
          id: 3,
          item: "1",
          collection: "games",
          data: {
            title: "Versioned Game",
            slug: "versioned-game",
            player_status: "completed",
          },
          delta: {
            version_orion: "0.2",
            player_status: "completed",
          },
          activity: { action: "update", timestamp: "2026-09-10T13:00:00Z" },
        },
      ],
      games: [{ id: 1, title: "Versioned Game", slug: "versioned-game" }],
    }));

    const entries = await buildFeedEntries();

    expect(entries).toHaveLength(1);
    expect(entries[0].title).toBe("Game Updated: Versioned Game");
    expect(entries[0].description).toBe("**Play Status**: Completed");
    expect(entries[0].description).not.toContain("version_orion");
    expect(entries[0].guid).toContain(":play_status:");
  });

  it("adds music list and batched track feed entries with stable game links and no track metadata", async () => {
    const timestamp = "2026-10-04T01:02:03Z";
    mockDirectusFetch(feedRoutes({
      musicListRevisions: [
        { id: 70, item: "70", collection: "games_music_lists", data: { games_id: 7, title: "Soundtrack", url: "https://music.test" }, delta: null, activity: { id: 700, action: "create", timestamp } },
      ],
      musicTrackRevisions: Array.from({ length: 30 }, (_, index) => ({
        id: 80 + index, item: String(80 + index), collection: "games_tracks",
        data: { games_music_lists_id: 70, title: `secret track ${index}`, artist: "secret artist", url: "https://secret.track", scene: "secret scene", characters: ["secret character"], note: "secret note" },
        delta: null, activity: { id: 800 + index, action: "create", timestamp },
      })),
      musicLists: [{ id: 70, games_id: 7, title: "Soundtrack", url: "https://music.test" }],
      games: [{ id: 7, title: "Music Game", slug: "music-game", nsfw: true }],
    }));
    const entries = await buildFeedEntries();
    expect(entries).toHaveLength(1); // Same-game events consolidate into one feed item.
    expect(entries[0]).toMatchObject({
      title: "Game Updated: Music Game",
      link: "https://assets.test/games/music-game/index.html",
      nsfw: true,
      guid: expect.stringMatching(/^game:music-game:consolidated_/),
    });
    expect(entries[0].description).toContain("30 added");
    expect(entries[0].description).not.toMatch(/secret track|secret artist|secret\.track|secret scene|secret character|secret note/);
  });

  it("adds music list and batched track feed entries with stable game links and no track metadata", async () => {
    const timestamp = "2026-10-04T01:02:03Z";
    mockDirectusFetch(feedRoutes({
      musicListRevisions: [
        { id: 70, item: "70", collection: "games_music_lists", data: { games_id: 7, title: "Soundtrack", url: "https://music.test" }, delta: null, activity: { id: 700, action: "create", timestamp } },
      ],
      musicTrackRevisions: Array.from({ length: 30 }, (_, index) => ({
        id: 80 + index, item: String(80 + index), collection: "games_tracks",
        data: { games_music_lists_id: 70, title: `secret track ${index}`, artist: "secret artist", url: "https://secret.track", scene: "secret scene", characters: ["secret character"], note: "secret note" },
        delta: null, activity: { id: 800 + index, action: "create", timestamp },
      })),
      musicLists: [{ id: 70, games_id: 7, title: "Soundtrack", url: "https://music.test" }],
      games: [{ id: 7, title: "Music Game", slug: "music-game", nsfw: true }],
    }));
    const entries = await buildFeedEntries();
    expect(entries).toHaveLength(1); // Same-game events consolidate into one feed item.
    expect(entries[0]).toMatchObject({
      title: "Game Updated: Music Game",
      link: "https://assets.test/games/music-game/index.html",
      nsfw: true,
      guid: expect.stringMatching(/^game:music-game:consolidated_/),
    });
    expect(entries[0].description).toContain("30 added");
    expect(entries[0].description).not.toMatch(/secret track|secret artist|secret\.track|secret scene|secret character|secret note/);
  });

  describe("section count/completion tracking", () => {
    const game = { id: 10, title: "A House in the Rift", slug: "ahitr", section_style: "nonlinear", section_noun: "Mission" };

    // Three quest rows, all bulk-created together on 2026-07-01 (one run),
    // then row 102 is marked completed on 2026-08-01 (an older, separate
    // run) and row 101 is marked completed on 2026-09-16 (the most recent
    // run). Row 103 stays incomplete throughout.
    const bulkCreate = (item: string, id: number) => ({
      id,
      item,
      collection: "game_sections",
      data: { id: Number(item), games_id: 10, bundle_member_id: null, completed: false },
      delta: { games_id: 10, completed: false },
      activity: { action: "create", timestamp: "2026-07-01T00:00:00Z" },
    });

    const sectionRevisions = [
      bulkCreate("101", 5001),
      bulkCreate("102", 5002),
      bulkCreate("103", 5003),
      {
        id: 5004,
        item: "102",
        collection: "game_sections",
        data: { id: 102, games_id: 10, bundle_member_id: null, completed: true },
        delta: { completed: true },
        activity: { action: "update", timestamp: "2026-08-01T10:00:00Z" },
      },
      {
        id: 5005,
        item: "101",
        collection: "game_sections",
        data: { id: 101, games_id: 10, bundle_member_id: null, completed: true },
        delta: { completed: true },
        activity: { action: "update", timestamp: "2026-09-16T09:00:00Z" },
      },
    ];

    const sectionRows = [
      { id: 101, number: 1, title: "Mission 1", completed: true, games_id: 10, bundle_member_id: null },
      { id: 102, number: 2, title: "Mission 2", completed: true, games_id: 10, bundle_member_id: null },
      { id: 103, number: 3, title: "Mission 3", completed: false, games_id: 10, bundle_member_id: null },
    ];

    it("skips the initial bulk-population run (before.total === 0)", async () => {
      mockDirectusFetch(feedRoutes({
        // Only the bulk-create run, no later completion updates.
        sectionRevisions: sectionRevisions.slice(0, 3),
        games: [game],
        sectionRows,
      }));

      await expect(buildFeedEntries()).resolves.toEqual([]);
    });

    it("reports each historical completion run against its own point-in-time state, not today's live totals", async () => {
      mockDirectusFetch(feedRoutes({
        sectionRevisions,
        games: [game],
        sectionRows,
      }));

      const entries = await buildFeedEntries();
      const sectionEntries = entries.filter((e) => e.description.includes("**Missions**"));
      expect(sectionEntries).toHaveLength(2);

      // Sorted newest-first by buildFeedEntries.
      const [recent, historical] = sectionEntries;
      // The August run only reflects mission 102 flipping -- mission 101's
      // September completion must NOT leak into this older run's totals.
      expect(historical.description).toBe("**Missions**: 0/3 (0%) \u2192 1/3 (33%)");
      expect(historical.pubDate.toISOString()).toBe("2026-08-01T10:00:00.000Z");
      // The September run picks up from the true prior state (1/3, not 0/3).
      expect(recent.description).toBe("**Missions**: 1/3 (33%) \u2192 2/3 (67%)");
      expect(recent.pubDate.toISOString()).toBe("2026-09-16T09:00:00.000Z");
    });

    it("keeps historical bundle-member section events when all its live sections were deleted", async () => {
      const parentGame = { id: 20, title: "Legacy Bundle", slug: "legacy-bundle" };
      const member = { id: 41, games_id: 20, title: "Legacy Campaign", section_noun: "Episode" };
      const historicalRevisions = [
        {
          id: 7001,
          item: "301",
          collection: "game_sections",
          data: { id: 301, bundle_member_id: 41, completed: false },
          delta: { bundle_member_id: 41, completed: false },
          activity: { action: "create", timestamp: "2026-01-01T00:00:00Z" },
        },
        {
          id: 7002,
          item: "302",
          collection: "game_sections",
          data: { id: 302, bundle_member_id: 41, completed: false },
          delta: { bundle_member_id: 41, completed: false },
          activity: { action: "create", timestamp: "2026-02-01T00:00:00Z" },
        },
      ];
      mockDirectusFetch(feedRoutes({
        games: [parentGame],
        bundleMembers: [member],
        sectionRevisions: historicalRevisions,
        sectionRows: [],
      }));

      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        title: "Game Updated: Legacy Campaign",
        link: "https://assets.test/games/legacy-bundle/index.html",
        description: "**Episodes**: 1 → 2",
      });
    });

    it("formats a linear game's section-count run as a bare count, not a percent", async () => {
      const linearGame = { id: 20, title: "Beyond Time", slug: "beyond-time", section_style: "linear", section_noun: "Chapter" };
      const linearRevisions = [
        {
          id: 6001,
          item: "201",
          collection: "game_sections",
          data: { id: 201, games_id: 20, bundle_member_id: null, completed: false },
          delta: { games_id: 20 },
          activity: { action: "create", timestamp: "2026-01-01T00:00:00Z" },
        },
        {
          id: 6002,
          item: "208",
          collection: "game_sections",
          data: { id: 208, games_id: 20, bundle_member_id: null, completed: false },
          delta: { games_id: 20 },
          activity: { action: "create", timestamp: "2026-09-16T08:00:00Z" },
        },
      ];
      mockDirectusFetch(feedRoutes({
        sectionRevisions: linearRevisions,
        games: [linearGame],
        sectionRows: [
          { id: 201, number: 1, title: "Chapter 1", completed: false, games_id: 20, bundle_member_id: null },
          { id: 208, number: 8, title: "Chapter 8", completed: false, games_id: 20, bundle_member_id: null },
        ],
      }));

      const entries = await buildFeedEntries();
      const sectionEntry = entries.find((e) => e.description.includes("**Chapters**"));
      expect(sectionEntry?.description).toBe("**Chapters**: 1 \u2192 2");
    });
  });

  describe("same-game consolidation", () => {
    const game = { id: 30, title: "Saints & Sinners", slug: "saints-sinners" };

    it("merges same-game entries landing within 30 minutes into one feed item", async () => {
      mockDirectusFetch(feedRoutes({
        gameRevisions: [
          {
            id: 40,
            item: "30",
            collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners", release_year: 2020 },
            delta: { release_year: 2020 },
            activity: { action: "create", timestamp: "2026-09-16T06:41:01Z" },
          },
        ],
        linkActivities: [
          { id: 900, action: "create", collection: "games_links", item: "70", timestamp: "2026-09-16T06:41:08Z" },
          { id: 901, action: "create", collection: "games_links", item: "71", timestamp: "2026-09-16T06:55:00Z" },
        ],
        linkItems: [
          { id: 70, games_id: 30, url: "https://store.steampowered.com/app/916840/", kind: "download" },
          { id: 71, games_id: 30, url: "https://store.playstation.com/product/XYZ", kind: "download" },
        ],
        games: [game],
      }));

      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].title).toBe("Game Added: Saints & Sinners");
      expect(entries[0].description).toContain("store.steampowered.com");
      expect(entries[0].description).toContain("store.playstation.com");
      // Anchored/reported at the last event's time, per mergeGameSession.
      expect(entries[0].pubDate.toISOString()).toBe("2026-09-16T06:55:00.000Z");
    });

    it("does not merge same-game entries more than 30 minutes apart", async () => {
      mockDirectusFetch(feedRoutes({
        gameRevisions: [
          {
            id: 41,
            item: "30",
            collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners", release_year: 2020 },
            delta: { release_year: 2020 },
            activity: { action: "create", timestamp: "2026-09-16T06:00:00Z" },
          },
        ],
        linkActivities: [
          { id: 902, action: "create", collection: "games_links", item: "72", timestamp: "2026-09-16T07:00:00Z" },
        ],
        linkItems: [
          { id: 72, games_id: 30, url: "https://store.steampowered.com/app/916840/", kind: "download" },
        ],
        games: [game],
      }));

      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(2);
      expect(entries.map((e) => e.title).sort()).toEqual([
        "Download Link Added: Saints & Sinners",
        "Game Added: Saints & Sinners",
      ]);
    });

    it("does not merge entries across different games or non-game entry types", async () => {
      mockDirectusFetch(feedRoutes({
        gameRevisions: [
          {
            id: 42,
            item: "30",
            collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners", release_year: 2020 },
            delta: { release_year: 2020 },
            activity: { action: "create", timestamp: "2026-09-16T06:00:00Z" },
          },
          {
            id: 43,
            item: "31",
            collection: "games",
            data: { title: "Other Game", slug: "other-game", release_year: 2021 },
            delta: { release_year: 2021 },
            activity: { action: "create", timestamp: "2026-09-16T06:05:00Z" },
          },
        ],
        games: [game, { id: 31, title: "Other Game", slug: "other-game" }],
      }));

      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(2);
    });

    it("merges a link and game update using the explicit bare game title", async () => {
      mockDirectusFetch(feedRoutes({
        gameRevisions: [{
          id: 44, item: "30", collection: "games",
          data: { title: "Saints & Sinners", slug: "saints-sinners", release_year: 2020, player_status: "on_hold" },
          delta: { player_status: "on_hold" },
          activity: { action: "update", timestamp: "2026-09-16T06:41:08Z" },
        }],
        linkActivities: [{ id: 903, action: "create", collection: "games_links", item: "73", timestamp: "2026-09-16T06:41:08Z" }],
        linkRevisions: [{
          id: 45, item: "73", collection: "games_links",
          data: { id: 73, games_id: 30, url: "https://guide.test", kind: "walkthrough" },
          delta: { url: "https://guide.test", kind: "walkthrough" },
          activity: { id: 903, action: "create", timestamp: "2026-09-16T06:41:08Z" },
        }],
        linkItems: [{ id: 73, games_id: 30, url: "https://guide.test", kind: "walkthrough" }],
        games: [game],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].title).toBe("Game Updated: Saints & Sinners");
      expect(entries[0].description).toContain("**Play Status**: On Hold");
      expect(entries[0].description).toContain("**URL**: https://guide.test");
      expect(entries[0].description.indexOf("**Play Status**: On Hold"))
        .toBeLessThan(entries[0].description.indexOf("**URL**: https://guide.test"));
    });

    it("preserves completion when a title edit follows the transition inside the consolidation window", async () => {
      mockDirectusFetch(feedRoutes({
        gameRevisions: [
          {
            id: 46, item: "30", collection: "games",
            // Directus can omit unchanged fields from a later revision snapshot.
            data: { title: "Saints & Sinners Remastered", slug: "saints-sinners" },
            delta: { title: "Saints & Sinners Remastered" },
            activity: { action: "update", timestamp: "2026-09-16T06:10:00Z" },
          },
          {
            id: 45, item: "30", collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners", player_status: "completed" },
            delta: { player_status: "completed" },
            activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" },
          },
          {
            id: 44, item: "30", collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners", player_status: "in_progress" },
            delta: { player_status: "in_progress" },
            activity: { action: "update", timestamp: "2026-09-16T05:50:00Z" },
          },
        ],
        games: [game],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(true);
      expect(entries[0].description).toContain("Completed");
    });

    it("does not classify an unchanged completed status resubmitted with a game title edit", async () => {
      mockDirectusFetch(feedRoutes({
        gameRevisions: [
          {
            id: 48, item: "30", collection: "games",
            data: { title: "Renamed Completed Game", slug: "saints-sinners", player_status: "completed" },
            delta: { title: "Renamed Completed Game", player_status: "completed" },
            activity: { action: "update", timestamp: "2026-09-16T06:30:00Z" },
          },
          {
            id: 47, item: "30", collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners", player_status: "completed" },
            delta: { player_status: "completed" },
            activity: { action: "update", timestamp: "2026-09-16T06:20:00Z" },
          },
        ],
        games: [game],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(false);
    });

    it("does not classify a title-only edit as completion when its snapshot follows an in-progress revision", async () => {
      mockDirectusFetch(feedRoutes({
        gameRevisions: [
          {
            id: 52, item: "30", collection: "games",
            data: { title: "Renamed Game", slug: "saints-sinners", player_status: "completed" },
            delta: { title: "Renamed Game" },
            activity: { action: "update", timestamp: "2026-09-16T06:50:00Z" },
          },
          {
            id: 51, item: "30", collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners", player_status: "in_progress" },
            delta: { player_status: "in_progress" },
            activity: { action: "update", timestamp: "2026-09-16T06:40:00Z" },
          },
        ],
        games: [game],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(false);
    });

    it("does not classify a title edit as completion when prior status evidence is missing", async () => {
      mockDirectusFetch(feedRoutes({
        gameRevisions: [{
          id: 50, item: "30", collection: "games",
          data: { title: "Renamed Completed Game", slug: "saints-sinners", player_status: "completed" },
          delta: { title: "Renamed Completed Game", player_status: "completed" },
          activity: { action: "update", timestamp: "2026-09-16T06:50:00Z" },
        }],
        games: [game],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(false);
    });

    it("requires an explicit prior player status even when the prior snapshot exists", async () => {
      mockDirectusFetch(feedRoutes({
        gameRevisions: [
          {
            id: 54, item: "30", collection: "games",
            data: { title: "Renamed Completed Game", slug: "saints-sinners", player_status: "completed" },
            delta: { title: "Renamed Completed Game", player_status: "completed" },
            activity: { action: "update", timestamp: "2026-09-16T07:10:00Z" },
          },
          {
            id: 53, item: "30", collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners" },
            delta: { title: "Saints & Sinners" },
            activity: { action: "update", timestamp: "2026-09-16T07:00:00Z" },
          },
        ],
        games: [game],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(false);
    });

    it("does not preserve a completion badge after a same-session revert", async () => {
      mockDirectusFetch(feedRoutes({
        gameRevisions: [
          {
            id: 57, item: "30", collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners", player_status: "in_progress" },
            delta: { player_status: "in_progress" },
            activity: { action: "update", timestamp: "2026-09-16T07:20:00Z" },
          },
          {
            id: 56, item: "30", collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners", player_status: "completed" },
            delta: { player_status: "completed" },
            activity: { action: "update", timestamp: "2026-09-16T07:10:00Z" },
          },
          {
            id: 55, item: "30", collection: "games",
            data: { title: "Saints & Sinners", slug: "saints-sinners", player_status: "in_progress" },
            delta: { player_status: "in_progress" },
            activity: { action: "update", timestamp: "2026-09-16T07:00:00Z" },
          },
        ],
        games: [game],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(false);
    });

    it("does not classify an unchanged completed status resubmitted with a member title edit", async () => {
      mockDirectusFetch(feedRoutes({
        bundleMemberRevisions: [
          {
            id: 49, item: "34", collection: "game_bundle_members",
            data: { id: 34, games_id: 30, title: "Renamed Included Story", player_status: "completed" },
            delta: { title: "Renamed Included Story", player_status: "completed" },
            activity: { action: "update", timestamp: "2026-09-16T06:40:00Z" },
          },
          {
            id: 48, item: "34", collection: "game_bundle_members",
            data: { id: 34, games_id: 30, title: "Included Story", player_status: "completed" },
            delta: { player_status: "completed" },
            activity: { action: "update", timestamp: "2026-09-16T06:30:00Z" },
          },
        ],
        bundleMembers: [{ id: 34, games_id: 30, title: "Renamed Included Story", player_status: "completed" }],
        games: [game],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(false);
    });

    it("requires an explicit prior member status before classifying completion", async () => {
      mockDirectusFetch(feedRoutes({
        bundleMemberRevisions: [
          {
            id: 61, item: "34", collection: "game_bundle_members",
            data: { id: 34, games_id: 30, title: "Renamed Included Story", player_status: "completed" },
            delta: { title: "Renamed Included Story", player_status: "completed" },
            activity: { action: "update", timestamp: "2026-09-16T07:10:00Z" },
          },
          {
            id: 60, item: "34", collection: "game_bundle_members",
            data: { id: 34, games_id: 30, title: "Included Story" },
            delta: { title: "Included Story" },
            activity: { action: "update", timestamp: "2026-09-16T07:00:00Z" },
          },
        ],
        bundleMembers: [{ id: 34, games_id: 30, title: "Renamed Included Story", player_status: "completed" }],
        games: [game],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(false);
    });

    it("does not classify a title edit after completion as a new completion", async () => {
      mockDirectusFetch(feedRoutes({
        bundleMemberRevisions: [{
          id: 47, item: "34", collection: "game_bundle_members",
          data: { id: 34, games_id: 30, title: "Renamed Included Story", player_status: "completed" },
          delta: { title: "Renamed Included Story" },
          activity: { action: "update", timestamp: "2026-09-16T06:20:00Z" },
        }],
        bundleMembers: [{ id: 34, games_id: 30, title: "Renamed Included Story", player_status: "completed" }],
        games: [game],
      }));
      const entries = await buildFeedEntries();
      const memberEntry = entries.find((entry) => entry.title.includes("Renamed Included Story"));
      expect(memberEntry?.completed).toBe(false);
    });

    it("keeps a completed member when another member and its parent change", async () => {
      const member = (id: number, title: string) => ({
        id, games_id: 30, title, player_status: "in_progress", section_data_status: "not_applicable",
      });
      mockDirectusFetch(feedRoutes({
        games: [game],
        bundleMembers: [member(101, "Part One"), member(102, "Part Two")],
        gameRevisions: [
          { id: 32, item: "30", collection: "games", data: { ...game, player_status: "on_hold" }, delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:20:00Z" } },
          { id: 31, item: "30", collection: "games", data: { ...game, player_status: "in_progress" }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
        ],
        bundleMemberRevisions: [
          { id: 23, item: "102", collection: "game_bundle_members", data: { ...member(102, "Part Two"), player_status: "on_hold" }, delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:15:00Z" } },
          { id: 22, item: "102", collection: "game_bundle_members", data: { ...member(102, "Part Two") }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:10:00Z" } },
          { id: 12, item: "101", collection: "game_bundle_members", data: { ...member(101, "Part One"), player_status: "completed" }, delta: { player_status: "completed" }, activity: { action: "update", timestamp: "2026-09-16T06:05:00Z" } },
          { id: 11, item: "101", collection: "game_bundle_members", data: { ...member(101, "Part One"), player_status: "in_progress" }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
        ],
      }));

      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(true);
    });

    it("uses the parent title and labels each subject in mixed completed bundle sessions", async () => {
      // The parent and included game deliberately share a title: subject IDs
      // must still keep their status changes separate in the merged entry.
      const parent = { ...game, title: "Part One" };
      const part = (id: number, title: string, player_status: string) => ({
        id, games_id: 30, title, player_status, section_data_status: "not_applicable",
      });
      mockDirectusFetch(feedRoutes({
        games: [parent],
        bundleMembers: [part(101, "Part One", "completed"), part(102, "Part Two", "in_progress")],
        gameRevisions: [
          { id: 3, item: "30", collection: "games", data: { ...parent, player_status: "on_hold" }, delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:15:00Z" } },
          { id: 2, item: "30", collection: "games", data: { ...parent, player_status: "in_progress" }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
        ],
        bundleMemberRevisions: [
          { id: 12, item: "102", collection: "game_bundle_members", data: { ...part(102, "Part Two", "in_progress") }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:10:00Z" } },
          { id: 11, item: "102", collection: "game_bundle_members", data: { ...part(102, "Part Two", "on_hold") }, delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:05:00Z" } },
          { id: 10, item: "101", collection: "game_bundle_members", data: { ...part(101, "Part One", "completed") }, delta: { player_status: "completed" }, activity: { action: "update", timestamp: "2026-09-16T06:03:00Z" } },
          { id: 9, item: "101", collection: "game_bundle_members", data: { ...part(101, "Part One", "in_progress") }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:02:00Z" } },
        ],
      }));

      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].title).toBe("Game Updated: Part One");
      expect(entries[0].description).toContain("**Parent game: Part One**: **Play Status**: In Progress → On Hold");
      expect(entries[0].description).toContain("**Included game: Part One**: **Play Status**: In Progress → Completed");
      expect(entries[0].description).toContain("**Included game: Part Two**: **Play Status**: On Hold → In Progress");
      expect(entries[0].description).toContain("Included game: Part One");
      expect(entries[0].description).toContain("Parent game: Part One");
      expect(entries[0].completed).toBe(true);
      const sourceEntries = await buildSourceEntries();
      expect(sourceEntries.find((entry) => entry.guid.includes("consolidated_"))?.widget?.subject)
        .toBe("Part One");
    });

    it("keeps the Recent Updates tag and subject aligned with a parent update plus member creation", async () => {
      const parent = { ...game, title: "Parent Bundle", player_status: "in_progress" };
      const member = { id: 110, games_id: 30, slug: "first-campaign", title: "First Campaign", player_status: "not_started" };
      mockDirectusFetch(feedRoutes({
        games: [parent],
        bundleMembers: [member],
        gameRevisions: [{
          id: 502, item: "30", collection: "games", data: { ...parent, release_year: 2026 },
          delta: { release_year: 2026 }, activity: { action: "update", timestamp: "2026-09-16T06:10:00Z" },
        }],
        bundleMemberRevisions: [{
          id: 501, item: "110", collection: "game_bundle_members", data: member, delta: null,
          activity: { action: "create", timestamp: "2026-09-16T06:05:00Z" },
        }],
      }));
      const entries = await buildSourceEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].title).toBe("Game Updated: Parent Bundle");
      expect(entries[0].widget).toEqual({ tag: "updated", subject: "Parent Bundle" });
      expect(entries[0].description).toContain("Included game: First Campaign");
    });

    it("uses member slugs to disambiguate same-title included games", async () => {
      const sameTitle = (id: number, slug: string) => ({
        id, games_id: 30, slug, title: "Episode Collection", player_status: "in_progress",
      });
      mockDirectusFetch(feedRoutes({
        games: [game],
        bundleMembers: [sameTitle(111, "episode-one"), sameTitle(112, "episode-two")],
        bundleMemberRevisions: [
          { id: 512, item: "112", collection: "game_bundle_members", data: sameTitle(112, "episode-two"), delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:10:00Z" } },
          { id: 511, item: "111", collection: "game_bundle_members", data: sameTitle(111, "episode-one"), delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:05:00Z" } },
        ],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].description).toContain("Included game: Episode Collection (episode-one)");
      expect(entries[0].description).toContain("Included game: Episode Collection (episode-two)");
      expect(entries[0].description).not.toContain("(included game 111)");
    });

    it("orders tied revision timestamps by revision ID before consolidating status changes", async () => {
      mockDirectusFetch(feedRoutes({
        games: [game],
        gameRevisions: [
          { id: 103, item: "30", collection: "games", data: { ...game, player_status: "completed" }, delta: { player_status: "completed" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
          { id: 102, item: "30", collection: "games", data: { ...game, player_status: "in_progress" }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
          { id: 101, item: "30", collection: "games", data: { ...game, player_status: "on_hold" }, delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
        ],
      }));

      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      const body = entries[0].description;
      expect(body.indexOf("On Hold → In Progress")).toBeLessThan(body.indexOf("In Progress → Completed"));
      expect(entries[0].completed).toBe(true);
    });

    it("orders a tied game creation before its later revision updates", async () => {
      mockDirectusFetch(feedRoutes({
        games: [{ ...game, release_year: 2020 }],
        gameRevisions: [
          { id: 3, item: "30", collection: "games", data: { ...game, release_year: 2020, player_status: "completed" }, delta: { player_status: "completed" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
          { id: 2, item: "30", collection: "games", data: { ...game, release_year: 2020, player_status: "in_progress" }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
          { id: 1, item: "30", collection: "games", data: { ...game, release_year: 2020, player_status: "not_started" }, delta: {}, activity: { action: "create", timestamp: "2026-09-16T06:00:00Z" } },
        ],
      }));

      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      const body = entries[0].description;
      expect(body.indexOf("**Year**: 2020")).toBeLessThan(body.indexOf("Not Started → In Progress"));
      expect(body.indexOf("Not Started → In Progress")).toBeLessThan(body.indexOf("In Progress → Completed"));
    });

    it("orders separate game entries with tied timestamps by revision ID", async () => {
      const second = { id: 31, title: "Second Game", slug: "second-game" };
      mockDirectusFetch(feedRoutes({
        games: [game, second],
        gameRevisions: [
          { id: 10, item: "31", collection: "games", data: { ...second, player_status: "on_hold" }, delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
          { id: 9, item: "30", collection: "games", data: { ...game, player_status: "on_hold" }, delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
        ],
      }));
      const entries = await buildFeedEntries();
      expect(entries.map(({ title }) => title)).toEqual([
        "Game Updated: Second Game",
        "Game Updated: Saints & Sinners",
      ]);
    });

    it("keeps visible status events when newer render revisions round to no progress change", async () => {
      const revisions = [
        { id: 301, item: "30", collection: "games", data: { ...game, player_status: "in_progress", current_section: 1, current_render: 101 }, delta: { current_render: 101 }, activity: { action: "update", timestamp: "2026-09-16T06:03:00Z" } },
        ...Array.from({ length: 100 }, (_, index) => {
          const render = index + 1;
          return { id: 300 - index, item: "30", collection: "games", data: { ...game, player_status: "in_progress", current_section: 1, current_render: render }, delta: { current_render: render, current_section: 1, player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:02:00Z" } };
        }),
        { id: 200, item: "30", collection: "games", data: { ...game, player_status: "in_progress", current_section: 1, current_render: 0 }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:01:00Z" } },
        { id: 199, item: "30", collection: "games", data: { ...game, player_status: "on_hold", current_section: 1, current_render: 0 }, delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
      ];
      mockDirectusFetch(feedRoutes({ games: [game], gameRevisions: revisions, sectionRows: [
        { id: 301, games_id: 30, number: 1, title: "Chapter 1", render_count: 1000 },
      ] }));

      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].description).toContain("On Hold → In Progress");
    });

    it("keeps metadata revisions that accompany a visually silent render save", async () => {
      mockDirectusFetch(feedRoutes({
        games: [{ ...game, release_year: 2025 }],
        gameRevisions: [
          { id: 211, item: "30", collection: "games", data: { ...game, release_year: 2025, player_status: "in_progress", current_section: 1, current_render: 1 }, delta: { release_year: 2025, current_render: 1, current_section: 1, player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:03:00Z" } },
          { id: 210, item: "30", collection: "games", data: { ...game, release_year: 2024, player_status: "in_progress", current_section: 1, current_render: 0 }, delta: { release_year: 2024, player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
        ],
        sectionRows: [{ id: 301, games_id: 30, number: 1, title: "Chapter 1", render_count: 1000 }],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].description).toContain("2024 → 2025");
    });

    it("keeps a member status event ahead of silent render revisions that also include games_id", async () => {
      const member = { id: 104, games_id: 30, title: "Bundle Story", player_status: "in_progress", current_section: 1, current_render: 0 };
      const renderRevisions = Array.from({ length: 201 }, (_, index) => {
        const render = (index % 10) + 1;
        return {
          id: 401 - index,
          item: "104",
          collection: "game_bundle_members",
          data: { ...member, current_render: render },
          delta: { games_id: 30, current_render: render, current_section: 1 },
          activity: { action: "update", timestamp: "2026-09-16T06:03:00Z" },
        };
      });
      mockDirectusFetch(feedRoutes({
        games: [game],
        bundleMembers: [member],
        bundleMemberRevisions: [
          ...renderRevisions,
          { id: 200, item: "104", collection: "game_bundle_members", data: { ...member, player_status: "in_progress" }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:02:00Z" } },
          { id: 199, item: "104", collection: "game_bundle_members", data: { ...member, player_status: "on_hold" }, delta: { player_status: "on_hold" }, activity: { action: "update", timestamp: "2026-09-16T06:01:00Z" } },
        ],
        sectionRows: [{ id: 501, bundle_member_id: 104, number: 1, title: "Episode 1", render_count: 100000 }],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].description).toContain("On Hold → In Progress");
    });

    it("keeps the latest known member status when a later snapshot omits it", async () => {
      const part = (title: string, player_status?: string) => ({
        id: 104, games_id: 30, title, ...(player_status ? { player_status } : {}),
      });
      mockDirectusFetch(feedRoutes({
        games: [game],
        bundleMembers: [part("Renamed Story", "completed")],
        bundleMemberRevisions: [
          { id: 113, item: "104", collection: "game_bundle_members", data: part("Renamed Story"), delta: { title: "Renamed Story" }, activity: { action: "update", timestamp: "2026-09-16T06:10:00Z" } },
          { id: 112, item: "104", collection: "game_bundle_members", data: part("Story", "completed"), delta: { player_status: "completed" }, activity: { action: "update", timestamp: "2026-09-16T06:05:00Z" } },
          { id: 111, item: "104", collection: "game_bundle_members", data: part("Story", "in_progress"), delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T06:00:00Z" } },
        ],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(true);
    });

    it("uses reconstructed status to remove a bundle member completion after a sparse revert", async () => {
      const member = { id: 105, games_id: 30, title: "Reverted Story" };
      mockDirectusFetch(feedRoutes({
        games: [game],
        bundleMembers: [{ ...member, player_status: "in_progress" }],
        bundleMemberRevisions: [
          { id: 123, item: "105", collection: "game_bundle_members", data: {}, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T07:10:00Z" } },
          { id: 122, item: "105", collection: "game_bundle_members", data: { ...member, player_status: "completed" }, delta: { player_status: "completed" }, activity: { action: "update", timestamp: "2026-09-16T07:05:00Z" } },
          { id: 121, item: "105", collection: "game_bundle_members", data: { ...member, player_status: "in_progress" }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T07:00:00Z" } },
        ],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(false);
      expect(entries[0].description).toContain("Completed → In Progress");
    });

    it("keeps sparse game revisions from undoing a status revert in the completed feed", async () => {
      mockDirectusFetch(feedRoutes({
        games: [game],
        gameRevisions: [
          { id: 73, item: "30", collection: "games", data: {}, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T07:10:00Z" } },
          { id: 72, item: "30", collection: "games", data: { title: game.title, slug: game.slug, player_status: "completed" }, delta: { player_status: "completed" }, activity: { action: "update", timestamp: "2026-09-16T07:05:00Z" } },
          { id: 71, item: "30", collection: "games", data: { title: game.title, slug: game.slug, player_status: "in_progress" }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T07:00:00Z" } },
        ],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].completed).toBe(false);
      expect(entries[0].description).toContain("Completed → In Progress");
    });

    it("retains Waiting for Update when a render-only revision omits unchanged status", async () => {
      mockDirectusFetch(feedRoutes({
        games: [game],
        gameRevisions: [
          { id: 83, item: "30", collection: "games", data: { current_render: 25 }, delta: { current_render: 25 }, activity: { action: "update", timestamp: "2026-09-16T07:10:00Z" } },
          { id: 82, item: "30", collection: "games", data: { title: game.title, slug: game.slug, player_status: "waiting_for_update", current_section: 1 }, delta: { player_status: "waiting_for_update" }, activity: { action: "update", timestamp: "2026-09-16T07:05:00Z" } },
          { id: 81, item: "30", collection: "games", data: { title: game.title, slug: game.slug, player_status: "in_progress", current_section: 1, current_render: 0 }, delta: { player_status: "in_progress" }, activity: { action: "update", timestamp: "2026-09-16T07:00:00Z" } },
        ],
        sectionRows: [{ id: 301, games_id: 30, number: 1, title: "Opening", render_count: 100 }],
      }));
      const entries = await buildFeedEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0].description).toContain("Available Content**: 100%");
      expect(entries[0].description).not.toContain("25%");
    });
  });

  it("caps game metadata lookups to the visible revision window", async () => {
    const revisions = Array.from({ length: 150 }, (_, index) => {
      const id = 150 - index;
      return {
        id,
        item: String(id),
        collection: "games",
        data: { title: `Game ${id}`, slug: `game-${id}` },
        delta: {},
        activity: { id: 1000 + id, action: "create", timestamp: `2026-09-${String(1 + Math.floor(index / 24)).padStart(2, "0")}T${String(index % 24).padStart(2, "0")}:00:00Z` },
      };
    });
    const fetchMock = mockDirectusFetch(feedRoutes({ gameRevisions: revisions }));
    await buildFeedEntries();
    const requestedGameIds = fetchMock.mock.calls
      .map(([input]) => new URL(String(input)))
      .filter((url) => url.pathname === "/items/games")
      .flatMap((url) => (url.searchParams.get("filter[id][_in]") ?? "").split(",").filter(Boolean));
    expect(requestedGameIds).toHaveLength(100);
  });
});

describe("renderFeedXml", () => {
  it("renders channel metadata and entries without leaking the classification field", () => {
    const entries: FeedEntry[] = [{
      title: "Game Added: Example",
      link: "https://jasmeralia.com/games/example/index.html",
      description: "Example description",
      pubDate: new Date("2026-09-04T12:00:00Z"),
      imageUrl: "https://jasmeralia.com/media/example.png",
      guid: "game:example:created:2026-09-04T12:00:00Z",
      nsfw: true,
      completed: false,
    }];

    const xml = renderFeedXml(entries, {
      title: "Jasmeralia Feed (NSFW)",
      description: "NSFW-only feed.",
    });

    expect(xml).toContain("<title>Jasmeralia Feed (NSFW)</title>");
    expect(xml).toContain("<description>NSFW-only feed.</description>");
    expect(xml).toContain('type="image/png"');
    expect(xml).toContain("<guid isPermaLink=\"false\">game:example:created:2026-09-04T12:00:00Z</guid>");
    expect(xml).not.toContain("<nsfw>");
    expect(xml).not.toContain("<completed>");
  });
});
