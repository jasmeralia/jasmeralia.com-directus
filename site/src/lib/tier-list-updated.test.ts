import { describe, expect, it } from "vitest";
import { latestTierListUpdateDates } from "./tier-list-updated";

describe("latestTierListUpdateDates", () => {
  it("uses the newest entry activity instead of a stale tier-list timestamp", () => {
    const dates = latestTierListUpdateDates(
      [{ id: 10, tier_list_id: 1 }, { id: 11, tier_list_id: { id: 1 } }],
      [
        { item: 10, timestamp: "2026-05-04T20:36:35Z" },
        { item: 11, timestamp: "2026-12-23T17:10:00Z" },
      ],
      new Map([[1, "2026-05-04T20:36:35Z"], [2, "2026-09-04T00:00:00Z"]]),
    );

    expect(dates.get(1)).toBe("2026-12-23T17:10:00.000Z");
    expect(dates.get(2)).toBe("2026-09-04T00:00:00Z");
  });

  it("ignores malformed and unrelated activities", () => {
    const dates = latestTierListUpdateDates(
      [{ id: 10, tier_list_id: 1 }],
      [
        { item: 10, timestamp: "invalid" },
        { item: 999, timestamp: "2026-12-23T17:10:00Z" },
      ],
      new Map([[1, "2026-05-04T20:36:35Z"]]),
    );

    expect(dates.get(1)).toBe("2026-05-04T20:36:35Z");
  });
});
