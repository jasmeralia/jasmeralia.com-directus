import type { GameSection } from "./game-sections";

export type RenderChartPoint = {
  title: string;
  number: number;
  count: number | null;
  isCurrent: boolean;
  currentPosition: number | null;
  progressFraction: number | null;
  markerCount: number;
};

export const buildRenderChartPoints = (
  sections: GameSection[] | null | undefined,
  currentSection: number | null,
  currentRender: number | null | undefined,
  playerStatus: string | null = null,
): RenderChartPoint[] => (sections ?? [])
  .flatMap((section) => {
    const renderCount = section.render_count;
    const count = typeof renderCount === "number" && Number.isInteger(renderCount) && renderCount >= 0
      ? renderCount
      : null;
    const isCurrent = playerStatus !== "completed" && section.number === currentSection;
    const canShowRecordedPosition = isCurrent
      && playerStatus !== "waiting_for_update"
      && Number.isInteger(currentRender)
      && (currentRender ?? -1) >= 0;

    const currentPosition = canShowRecordedPosition
      ? currentRender!
      : null;
    const progressFraction = currentPosition !== null && count !== null && count > 0
      ? Math.min(currentPosition / count, 1)
      : null;

    if (count === null && currentPosition === null) return [];

    return {
      title: section.title,
      number: section.number,
      count,
      isCurrent,
      currentPosition,
      progressFraction,
      markerCount: currentPosition ?? count ?? 0,
    };
  });
