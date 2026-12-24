export type TierListEntryRef = {
  id?: number | string | null;
  tier_list_id?: number | { id?: number | string | null } | null;
};

export type TierListEntryActivity = {
  item?: number | string | null;
  timestamp?: string | null;
};

function relationId(value: TierListEntryRef["tier_list_id"]): number | null {
  const id = typeof value === "object" && value !== null ? value.id : value;
  const parsed = Number(id);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function validTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || !value) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function latestTierListUpdateDates(
  entries: TierListEntryRef[],
  activities: TierListEntryActivity[],
  fallbackDates: Map<number, string | null>,
): Map<number, string | null> {
  const listIdByEntryId = new Map<number, number>();
  for (const entry of entries) {
    const entryId = Number(entry.id);
    const listId = relationId(entry.tier_list_id);
    if (Number.isInteger(entryId) && entryId > 0 && listId !== null) {
      listIdByEntryId.set(entryId, listId);
    }
  }

  const latestByList = new Map<number, number>();
  for (const activity of activities) {
    const listId = listIdByEntryId.get(Number(activity.item));
    const timestamp = validTimestamp(activity.timestamp);
    if (listId === undefined || timestamp === null) continue;
    latestByList.set(listId, Math.max(latestByList.get(listId) ?? 0, timestamp));
  }

  const result = new Map<number, string | null>();
  for (const [listId, fallback] of fallbackDates) {
    const fallbackTime = validTimestamp(fallback);
    const activityTime = latestByList.get(listId);
    result.set(
      listId,
      activityTime !== undefined && (fallbackTime === null || activityTime > fallbackTime)
        ? new Date(activityTime).toISOString()
        : fallback,
    );
  }
  return result;
}
