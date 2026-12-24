import { describe, expect, it } from "vitest";

import {
  completionGuid,
  completionsForYear,
  laCalendarDay,
  laYear,
  completionPubDate,
  type CompletionEvent,
} from "./completion-events";
import { mockDirectusFetch } from "../test/directus-mock";
import { buildCompletedFeedEntries } from "./feed-builder";

const event = (overrides: Partial<CompletionEvent> = {}): CompletionEvent => ({
  id: 1,
  games_id: { id: 10, title: "Example", slug: "example" },
  bundle_member_id: null,
  kind: "final",
  completed_on: "2026-12-31",
  date_created: "2027-01-01T01:00:00Z",
  ...overrides,
});

describe("completion event dates and identifiers", () => {
  it("uses the Los Angeles calendar day and year at UTC year boundaries", () => {
    expect(laCalendarDay(new Date("2027-01-01T01:00:00Z"))).toBe("2026-12-31");
    expect(laYear("2026-12-31")).toBe(2026);
    expect(laYear("2027-01-01")).toBe(2027);
  });

  it("uses date_created only when its Los Angeles day matches completed_on", () => {
    expect(completionPubDate(event())).toEqual(new Date("2027-01-01T01:00:00Z"));
    expect(completionPubDate(event({ date_created: "2027-01-02T00:00:00Z" })))
      .toEqual(new Date("2026-12-31T20:00:00Z"));
    expect(completionPubDate(event({
      completed_on: "2026-12-30",
      date_created: "2026-12-31T09:00:00Z",
    }))).toEqual(new Date("2026-12-30T20:00:00Z"));
  });

  it("keeps final GUIDs stable and gives milestones event-specific GUIDs", () => {
    expect(completionGuid(event())).toBe("game:example:currently_completed:1970-01-01T00:00:00Z");
    expect(completionGuid(event({ kind: "available_content", id: 42 })))
      .toBe("game:example:available_content_42:1970-01-01T00:00:00Z");
    expect(completionGuid(event({
      kind: "final",
      bundle_member_id: { id: 9, title: "Included" },
    }))).toBe("game:example-member-9:currently_completed:1970-01-01T00:00:00Z");
    expect(completionGuid(event({
      kind: "available_content",
      id: 42,
      bundle_member_id: { id: 9, title: "Included" },
    }))).toBe("game:example-member-9:available_content_42:1970-01-01T00:00:00Z");
  });

  it("counts final and available content separately for the Los Angeles year", () => {
    const result = completionsForYear([
      event({ id: 1, completed_on: "2026-12-31" }),
      event({ id: 2, kind: "available_content", completed_on: "2027-01-01" }),
      event({ id: 3, completed_on: null as unknown as string }),
    ], 2026);
    expect(result).toEqual({ final: 1, available_content: 0 });
    expect(completionsForYear([
      event({ id: 2, kind: "available_content", completed_on: "2027-01-01" }),
    ], 2027)).toEqual({ final: 0, available_content: 1 });
  });
});

describe("completed feed events", () => {
  it("uses dated events only, preserves final GUIDs, supports milestones and members", async () => {
    mockDirectusFetch([{
      match: "/items/completion_events?",
      data: [
        event({ id: 1, completed_on: "2026-10-02", date_created: "2026-10-03T01:00:00Z" }),
        event({ id: 2, kind: "available_content", completed_on: "2026-10-04", date_created: "2026-10-05T01:00:00Z" }),
        event({ id: 3, kind: "available_content", completed_on: "2026-10-05", date_created: "2026-10-06T01:00:00Z" }),
        event({ id: 4, completed_on: null as unknown as string }),
        event({
          id: 5,
          bundle_member_id: { id: 9, title: "Included", slug: "included" },
          games_id: { id: 10, title: "Example", slug: "example", nsfw: false },
        }),
      ],
    }]);
    const entries = await buildCompletedFeedEntries();
    expect(entries).toHaveLength(4);
    expect(entries.map((entry) => entry.title)).toContain("Game Completed: Example");
    expect(entries.map((entry) => entry.title)).toContain("Caught Up: Example");
    expect(entries.map((entry) => entry.title)).toContain("Included Game Completed: Included");
    expect(entries.find((entry) => entry.title === "Game Completed: Example")?.guid)
      .toBe("game:example:currently_completed:1970-01-01T00:00:00Z");
    expect(entries.find((entry) => entry.title === "Game Completed: Example")?.pubDate.toISOString())
      .toBe("2026-10-03T01:00:00.000Z");
    expect(entries.find((entry) => entry.title === "Included Game Completed: Included")?.guid)
      .toBe("game:example-member-9:currently_completed:1970-01-01T00:00:00Z");
    expect(entries.find((entry) => entry.title === "Caught Up: Example")?.description)
      .toContain("not final");
  });

  it("omits completed games that have no completion event", async () => {
    mockDirectusFetch([{ match: "/items/completion_events?", data: [] }]);
    await expect(buildCompletedFeedEntries()).resolves.toEqual([]);
  });

  it("does not use date_updated and reorders corrected dates without changing GUIDs", async () => {
    const events = [
      event({
        id: 1,
        games_id: { id: 10, title: "First", slug: "first" },
        completed_on: "2026-10-01",
        date_created: "2026-10-02T01:00:00Z",
        date_updated: "2030-01-01T00:00:00Z",
      } as Partial<CompletionEvent>),
      event({ id: 2, games_id: { id: 11, title: "Second", slug: "second" }, completed_on: "2026-10-02", date_created: "2026-10-03T01:00:00Z" }),
    ];
    mockDirectusFetch([{ match: "/items/completion_events?", data: events }]);
    const before = await buildCompletedFeedEntries();
    expect(before[0].guid).toContain("currently_completed");
    expect(before.map((entry) => entry.title)).toEqual(["Game Completed: Second", "Game Completed: First"]);
    expect(before[0].pubDate.toISOString()).toBe("2026-10-03T01:00:00.000Z");
    const corrected = [{ ...events[0], completed_on: "2026-10-04" }, events[1]];
    mockDirectusFetch([{ match: "/items/completion_events?", data: corrected }]);
    const after = await buildCompletedFeedEntries();
    expect(after[0].guid).toBe(before[1].guid);
    expect(after[0].pubDate.toISOString()).toBe("2026-10-04T19:00:00.000Z");
  });
});
