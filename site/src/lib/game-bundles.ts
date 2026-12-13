import type { DirectusFile } from "./directus";
import type { GameArtRow } from "./game-art";
import type { GameSection } from "./game-sections";
import { directGameSections, pluralizeNoun, sectionNoun, sectionProgressPercent, sectionProgressSummary } from "./game-sections";
import { compareLabels } from "./list-format";

export type BundleSectionDataStatus = "unknown" | "not_applicable" | "tracked";
export type SectionDataState = "missing" | "partial" | "present" | "not_applicable";

export type BundleSourceGame = {
  id: number;
  title: string;
  slug: string;
  release_year?: number | null;
  art?: GameArtRow[] | null;
};

export type GameBundleMember = {
  id: number;
  sort?: number | null;
  slug: string;
  title: string;
  release_year?: number | null;
  cover_image?: DirectusFile | string | null;
  player_status?: string | null;
  section_data_status?: BundleSectionDataStatus | null;
  section_noun?: string | null;
  current_section?: number | null;
  current_render?: number | null;
  sections?: GameSection[] | null;
  source_game_id?: BundleSourceGame | number | null;
};

export type BundleAwareGame = {
  sections?: GameSection[] | null;
  bundle_members?: GameBundleMember[] | null;
};

export type BundleProgressSummary = {
  label: string;
  title: string;
  percent: number | null;
};

export const orderedBundleMembers = (
  members: GameBundleMember[] | null | undefined,
): GameBundleMember[] =>
  (members ?? []).slice().sort((a, b) => {
    const sortDelta = (a.sort ?? Number.MAX_SAFE_INTEGER)
      - (b.sort ?? Number.MAX_SAFE_INTEGER);
    return sortDelta || compareLabels(a.title ?? "", b.title ?? "");
  });

export const hasBundleMembers = (
  game: BundleAwareGame | null | undefined,
): boolean => (game?.bundle_members ?? []).length > 0;

export const shouldShowParentWaitingProgress = (
  playerStatus: string | null | undefined,
  members: GameBundleMember[] | null | undefined,
): boolean => playerStatus === "waiting_for_update" && (members ?? []).length === 0;

export const sectionDataState = (
  game: BundleAwareGame | null | undefined,
): SectionDataState => {
  const members = game?.bundle_members ?? [];
  if (!members.length) {
    return (game?.sections ?? []).length > 0 ? "present" : "missing";
  }

  const states = members.map((member) => member.section_data_status ?? "unknown");
  if (states.every((state) => state === "unknown")) return "missing";
  if (states.some((state) => state === "unknown")) return "partial";
  if (states.every((state) => state === "not_applicable")) return "not_applicable";
  return "present";
};

export type SectionDataIndicator = { partial: boolean; title: string; hasRenderCounts: boolean };

const hasRenderCounts = (sections: GameSection[] | null | undefined): boolean =>
  (sections ?? []).some((section) => Number.isInteger(section.render_count) && (section.render_count ?? -1) >= 0);

// Whether a game card should flag that section data exists. This is about the
// data, not the player's progress, so it ignores current_section entirely and
// uses the same "present"/"partial" definition as the section-data filters.
export const sectionDataIndicator = (
  game: (BundleAwareGame & { section_noun?: string | null }) | null | undefined,
): SectionDataIndicator | null => {
  const state = sectionDataState(game);
  if (state !== "present" && state !== "partial") return null;

  if (hasBundleMembers(game)) {
    return state === "partial"
      ? {
          partial: true,
          title: "Section data tracked for some included games",
          hasRenderCounts: (game?.bundle_members ?? []).some((member) => hasRenderCounts(member.sections)),
        }
      : {
          partial: false,
          title: "Section data tracked for included games",
          hasRenderCounts: (game?.bundle_members ?? []).some((member) => hasRenderCounts(member.sections)),
        };
  }

  const count = directGameSections(game?.sections).length;
  const noun = sectionNoun(game?.section_noun);
  const label = count === 1 ? noun : pluralizeNoun(noun);
  return {
    partial: false,
    title: count > 0 ? `${count} ${label} tracked` : "Section data tracked",
    hasRenderCounts: hasRenderCounts(game?.sections),
  };
};

// "Section Data Present + No Progress": the game has section data but nothing
// records the player's progress through it yet.
// - nonlinear (quest pool): no section is marked complete
// - linear: current_section is not set
// - omnibus: none of the tracked included games has a current_section
export const isSectionDataPresentNoProgress = (
  game:
    | (BundleAwareGame & { section_style?: string | null; current_section?: number | null })
    | null
    | undefined,
): boolean => {
  if (sectionDataState(game) !== "present") return false;

  const members = game?.bundle_members ?? [];
  if (members.length) {
    return members
      .filter((member) => member.section_data_status === "tracked")
      .every((member) => typeof member.current_section !== "number");
  }
  if (game?.section_style === "nonlinear") {
    return !directGameSections(game.sections).some((section) => section.completed);
  }
  return typeof game?.current_section !== "number";
};

// A linear game has section data but no tracked position. Bundle parents are
// excluded because their progress is stored on the individual members.
export const isLinearSectionDataPresentWithoutCurrentSection = (
  game:
    | (BundleAwareGame & { section_style?: string | null; current_section?: number | null })
    | null
    | undefined,
): boolean => sectionDataState(game) === "present"
  && !hasBundleMembers(game)
  && directGameSections(game?.sections).length > 0
  && game?.section_style === "linear"
  && typeof game?.current_section !== "number";

// Flags complete/waiting linear entries whose tracked position is behind the
// last direct section row. This catches stale ordinals after section research
// inserts or splits rows. Bundle parents keep progress on their members.
export const isLinearCurrentlyCompleteBeforeLastSection = (
  game:
    | (BundleAwareGame & { section_style?: string | null; current_section?: number | null })
    | null
    | undefined,
): boolean => {
  if (!game || hasBundleMembers(game) || game.section_style !== "linear") return false;
  if (typeof game.current_section !== "number" || !Number.isInteger(game.current_section)) return false;
  const sections = directGameSections(game.sections);
  if (!sections.length) return false;
  const lastSection = Math.max(...sections.map((section) => section.number));
  return game.current_section < lastSection;
};

export type SectionStyleAwareGame = BundleAwareGame & {
  section_style?: string | null;
};

// games.section_style defaults to "linear" in Directus, so hide that value
// until section data backs it up. Nonlinear is an explicit curation choice and
// remains useful on missing-section-data review pages.
export const effectiveSectionStyle = (
  game: SectionStyleAwareGame | null | undefined,
): string | null => {
  if (!game?.section_style) return null;
  if (game.section_style === "nonlinear") return game.section_style;
  return sectionDataState(game) === "present" ? game.section_style : null;
};

export const bundleProgressSummary = (
  game: BundleAwareGame | null | undefined,
): BundleProgressSummary | null => {
  const members = orderedBundleMembers(game?.bundle_members);
  if (!members.length) return null;

  const active = members.filter(
    (member) => member.player_status === "in_progress"
      || member.player_status === "on_hold",
  );
  const completed = members.filter(
    (member) => member.player_status === "completed",
  ).length;
  const waiting = members.filter(
    (member) => member.player_status === "waiting_for_update",
  ).length;
  const upToDate = completed + waiting;

  if (active.length > 0 && waiting > 0) {
    const activeSummaries = active.map((member) => ({
      member,
      progress: sectionProgressSummary(member, { nested: true }),
    }));
    const activeDetails = activeSummaries
      .filter(({ progress }) => progress !== null)
      .map(({ member, progress }) => `${member.title}: ${progress!.label}`);
    const label = `${upToDate} of ${members.length} included games up to date; ${active.length} in progress${activeDetails.length ? ` (${activeDetails.join("; ")})` : ""}`;
    const knownPercents = members.map((member) => {
      if (member.player_status === "completed" || member.player_status === "waiting_for_update") return 100;
      if (member.player_status === "not_started" || member.player_status === "plan_to_play") return 0;
      return sectionProgressSummary(member, { nested: true })?.percent ?? null;
    });
    let percent = Math.round((upToDate / members.length) * 100);
    if (knownPercents.every((value): value is number => value !== null)) {
      const average = Math.round(knownPercents.reduce((sum, value) => sum + value, 0) / members.length);
      // One unfinished member must not be rounded away into 100%.
      percent = knownPercents.every((value) => value === 100) ? average : Math.min(average, 99);
    }
    return {
      label,
      title: label,
      percent,
    };
  }

  if (active.length === 1) {
    const member = active[0];
    const total = member.sections?.length ?? 0;
    const current = typeof member.current_section === "number"
      ? member.current_section
      : null;
    if (current !== null && total > 0) {
      const noun = member.section_noun || "Chapter";
      const currentSection = (member.sections ?? []).find((section) => section.number === current);
      const percent = sectionProgressPercent(
        current,
        total,
        member.player_status,
        currentSection?.completed ?? false,
        member.sections,
        member.current_render,
      );
      return {
        label: `${member.title}: ${noun} ${current}/${total}`,
        title: `${member.title}: ${noun} ${current} of ${total}`,
        percent,
      };
    }
    return {
      label: `${member.title}: In Progress`,
      title: `${member.title}: In Progress`,
      percent: null,
    };
  }

  if (active.length > 1) {
    const label = `${active.length} included games in progress`;
    return { label, title: label, percent: null };
  }

  if (members.length === 1 && waiting === 1) {
    const member = members.find((item) => item.player_status === "waiting_for_update")!;
    const progress = sectionProgressSummary(member, { nested: true });
    if (progress) {
      return {
        label: `${member.title}: ${progress.label}`,
        title: `${member.title}: ${progress.title}`,
        percent: progress.percent,
      };
    }
    return {
      label: `${member.title}: Available content: 100%`,
      title: `${member.title}: All currently available content played`,
      percent: 100,
    };
  }

  if (upToDate === members.length) {
    if (waiting === 0) {
      const label = `${completed} of ${members.length} included games completed`;
      return { label, title: label, percent: 100 };
    }
    const label = `${upToDate} of ${members.length} included games up to date (100%)`;
    return { label, title: label, percent: 100 };
  }
  const label = waiting > 0
    ? `${upToDate} of ${members.length} included games up to date`
    : `${completed} of ${members.length} included games completed`;
  return {
    label,
    title: label,
    percent: Math.round(((waiting > 0 ? upToDate : completed) / members.length) * 100),
  };
};
