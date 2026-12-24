export type CompletionKind = "final" | "available_content";

export type CompletionEvent = {
  id: number;
  games_id: number | { id: number; title?: string; slug?: string; nsfw?: boolean };
  bundle_member_id: null | number | { id: number; title?: string; slug?: string };
  kind: CompletionKind;
  completed_on: string | null;
  date_created: string;
  note?: string | null;
};

const relationId = (value: CompletionEvent["games_id"] | CompletionEvent["bundle_member_id"]): number | null => {
  if (typeof value === "number") return value;
  return value && typeof value === "object" ? value.id : null;
};

export const laCalendarDay = (date: Date): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
};

export const laYear = (date: string): number => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`Invalid completion date: ${date}`);
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error(`Invalid completion date: ${date}`);
  }
  return year;
};

const laNoonAsUtc = (date: string): Date => {
  const year = laYear(date);
  const month = Number(date.slice(5, 7));
  const day = Number(date.slice(8, 10));
  const candidate = new Date(Date.UTC(year, month - 1, day, 12));
  const localParts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(candidate);
  const localHour = Number(localParts.find((part) => part.type === "hour")?.value ?? 12);
  return new Date(candidate.getTime() + (12 - localHour) * 60 * 60 * 1000);
};

export const completionPubDate = (event: CompletionEvent): Date => {
  if (!event.completed_on) throw new Error(`Completion event ${event.id} has no completed_on date`);
  const created = new Date(event.date_created);
  if (Number.isNaN(created.getTime())) throw new Error(`Completion event ${event.id} has invalid date_created`);
  return laCalendarDay(created) === event.completed_on ? created : laNoonAsUtc(event.completed_on);
};

export const completionGuid = (event: CompletionEvent): string => {
  const game = typeof event.games_id === "object" ? event.games_id : null;
  const slug = game?.slug;
  if (!slug) throw new Error(`Completion event ${event.id} has no game slug`);
  const memberId = relationId(event.bundle_member_id);
  const key = memberId === null ? slug : `${slug}-member-${memberId}`;
  const kind = event.kind === "final" ? "currently_completed" : `available_content_${event.id}`;
  return `game:${key}:${kind}:1970-01-01T00:00:00Z`;
};

export const completionsForYear = (events: CompletionEvent[], year: number): { final: number; available_content: number } => {
  const result = { final: 0, available_content: 0 };
  for (const event of events) {
    if (!event.completed_on || laYear(event.completed_on) !== year) continue;
    if (event.kind === "final") result.final += 1;
    else if (event.kind === "available_content") result.available_content += 1;
  }
  return result;
};
