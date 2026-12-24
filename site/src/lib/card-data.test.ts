import { describe, expect, it } from "vitest";

import { buildCardData } from "./card-data";

describe("buildCardData", () => {
  it("derives filter and sort values for a game card", () => {
    const data = buildCardData({
      id: 1,
      slug: "dark-house",
      title: "Dark House",
      release_year: 2024,
      player_status: "in_progress",
      game_status: "released",
      date_created: "2026-05-02T10:00:00.000Z",
      date_updated: "2026-07-03T10:00:00.000Z",
      cover_is_placeholder: true,
      section_style: "linear",
      current_section: 1,
      sections: [{ id: 1, number: 1, title: "One" }, { id: 2, number: 2, title: "Two" }],
      genres: [{ genres_id: { slug: "avn", nsfw: true } }],
      engines: [{ engines_id: { title: "Unity" } }, { engines_id: null }],
      art: [{ kind: "capsule", file: { id: "f", filename_disk: "f.jpg" } }],
      links: [
        { kind: "download", url: "https://store.steampowered.com/app/1/" },
        { kind: "download", url: "https://example.com/get" },
        { kind: "walkthrough", url: "https://example.com/guide" },
        { kind: "other", url: "https://itch.io/x" },
      ],
    }, { reviewed: true, ratings: ["S"] });

    expect(data).toMatchObject({
      slug: "dark-house",
      t: "Dark House",
      y: 2024,
      p: "in_progress",
      s: "released",
      g: ["avn", "visual-novel"],
      e: ["Unity"],
      d: ["steam", "unknown"],
      r: ["S"],
      a: "2026-05-02T10:00:00",
      u: "2026-07-03T10:00:00",
    });
    expect(data.pr).toBeGreaterThan(0);
    expect(data.m).toEqual([
      "sections:yes", "style:linear", "rating:nsfw", "reviewed:yes",
      "placeholder:yes", "cover:present", "year:present", "walkthrough:yes",
    ]);
  });

  it("handles a game with nothing recorded", () => {
    const data = buildCardData({ slug: "bare", title: "Bare", date_created: "2026-05-02T00:00:00Z" }, {});
    expect(data).toMatchObject({ y: null, p: null, s: null, g: [], e: [], d: [], r: [], pr: null, u: "2026-05-02T00:00:00" });
    expect(data.m).toEqual([
      "sections:no", "rating:sfw", "reviewed:no",
      "placeholder:no", "cover:missing", "year:missing", "walkthrough:no",
    ]);
  });
});
