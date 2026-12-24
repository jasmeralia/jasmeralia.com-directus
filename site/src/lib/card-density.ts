// Client-safe cards-per-row logic for game card pages. This module is bundled
// into the browser, so it must not import anything that reaches Directus.

// The visitor's step relative to the responsive default is a preference for
// their own screen, so it is kept in localStorage and not in the page URL.
export const CARD_DENSITY_KEY = "card_density_step";
export const MAX_STEP = 3;
// Narrower cards than this cannot fit their links and tags.
const MIN_CARD_WIDTH = 96;

export type DensityScreen = {
  base: number; // columns the stylesheet gives the grid at this width
  width: number; // grid width in pixels
  gap: number; // column gap in pixels
};

export type DensityView = { step: number; min: number; max: number; columns: number };

// A laid out grid resolves its template to one pixel length per column.
export const countTracks = (template: string): number | null =>
  /^\s*[\d.]+px(?:\s+[\d.]+px)*\s*$/.test(template) ? template.trim().split(/\s+/).length : null;

export const densityView = (preferred: number, { base, width, gap }: DensityScreen): DensityView => {
  const mostColumns = Math.max(base, Math.floor((width + gap) / (MIN_CARD_WIDTH + gap)));
  const min = Math.max(-MAX_STEP, 1 - base);
  const max = Math.min(MAX_STEP, mostColumns - base);
  const step = Math.min(max, Math.max(min, preferred));
  return { step, min, max, columns: base + step };
};

// Shown after the "Cards per row" label.
export const densityLabel = (columns: number, step: number): string =>
  `${columns}${step ? "" : " (default)"}`;

export const densityValueText = (columns: number, step: number): string => {
  const distance = step ? `${Math.abs(step)} ${step > 0 ? "more" : "fewer"} than default` : "default";
  return `${columns} ${columns === 1 ? "card" : "cards"} per row, ${distance}`;
};

type StepStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

// Takes a getter because reading window.localStorage can itself throw.
export const loadStep = (storage: () => StepStorage): number => {
  try {
    const step = Number(storage().getItem(CARD_DENSITY_KEY));
    return Number.isInteger(step) && Math.abs(step) <= MAX_STEP ? step : 0;
  } catch {
    return 0;
  }
};

export const saveStep = (storage: () => StepStorage, step: number): void => {
  try {
    if (step) storage().setItem(CARD_DENSITY_KEY, String(step));
    else storage().removeItem(CARD_DENSITY_KEY);
  } catch {
    // The choice still applies to this page view.
  }
};
