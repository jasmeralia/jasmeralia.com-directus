import { describe, expect, it } from "vitest";
import {
  CARD_DENSITY_KEY,
  MAX_STEP,
  countTracks,
  densityLabel,
  densityValueText,
  densityView,
  loadStep,
  saveStep,
} from "./card-density";

const memoryStorage = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
};

describe("countTracks", () => {
  it("counts the columns of a laid out grid", () => {
    expect(countTracks("220px 220px 220px")).toBe(3);
    expect(countTracks("326px")).toBe(1);
  });

  it("returns null when the grid has no resolved columns", () => {
    expect(countTracks("none")).toBeNull();
    expect(countTracks("repeat(auto-fill, minmax(220px, 1fr))")).toBeNull();
    expect(countTracks("")).toBeNull();
  });
});

describe("densityView", () => {
  // Five default columns, as on a landscape tablet.
  const tablet = { base: 5, width: 1180, gap: 16 };

  it("keeps the responsive column count at the neutral step", () => {
    expect(densityView(0, tablet)).toEqual({ step: 0, min: -3, max: 3, columns: 5 });
  });

  it("adds or removes one column per step", () => {
    expect(densityView(1, tablet).columns).toBe(6);
    expect(densityView(-1, tablet).columns).toBe(4);
  });

  it("offers only the steps that change the layout on a narrow screen", () => {
    // A 390px phone: one default column, room for three compact cards.
    const phone = { base: 1, width: 326, gap: 16 };
    expect(densityView(-2, phone)).toEqual({ step: 0, min: 0, max: 2, columns: 1 });
    expect(densityView(3, phone)).toEqual({ step: 2, min: 0, max: 2, columns: 3 });
  });

  it("restores a preferred step when the screen grows again", () => {
    const preferred = 3;
    expect(densityView(preferred, { base: 1, width: 326, gap: 16 }).columns).toBe(3);
    expect(densityView(preferred, tablet).columns).toBe(8);
  });

  it("never offers fewer columns than the default as the densest choice", () => {
    expect(densityView(2, { base: 1, width: 90, gap: 16 })).toEqual({ step: 0, min: 0, max: 0, columns: 1 });
  });
});

describe("density feedback", () => {
  it("states the resulting cards per row beside the Cards per row label", () => {
    expect(densityLabel(5, 0)).toBe("5 (default)");
    expect(densityLabel(6, 1)).toBe("6");
  });

  it("describes the value and its distance from the default for screen readers", () => {
    expect(densityValueText(1, 0)).toBe("1 card per row, default");
    expect(densityValueText(7, 2)).toBe("7 cards per row, 2 more than default");
    expect(densityValueText(4, -1)).toBe("4 cards per row, 1 fewer than default");
  });
});

describe("stored step", () => {
  it("round-trips a relative step and forgets the neutral one", () => {
    const storage = memoryStorage();
    saveStep(() => storage, 2);
    expect(loadStep(() => storage)).toBe(2);
    saveStep(() => storage, 0);
    expect(storage.values.has(CARD_DENSITY_KEY)).toBe(false);
    expect(loadStep(() => storage)).toBe(0);
  });

  it("ignores values that are not a step", () => {
    for (const value of ["", "wide", "1.5", `${MAX_STEP + 1}`, `${-MAX_STEP - 1}`]) {
      expect(loadStep(() => memoryStorage({ [CARD_DENSITY_KEY]: value }))).toBe(0);
    }
  });

  it("falls back to the default when storage is blocked", () => {
    const blocked = () => {
      throw new Error("SecurityError");
    };
    expect(loadStep(blocked)).toBe(0);
    expect(() => saveStep(blocked, 1)).not.toThrow();
  });
});
