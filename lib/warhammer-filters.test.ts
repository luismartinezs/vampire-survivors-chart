import { describe, expect, it } from "vitest";
import { CHARTS } from "@/lib/charts";

describe("Warhammer filter rows and stages", () => {
  for (const key of ["w40k", "aos"]) {
    const chart = CHARTS.find((c) => c.key === key)!;
    const names = new Set(chart.items.map((item) => item.name));

    it(`${key}: offers damage types, status effects and its arcana deck`, () => {
      expect(chart.groupFilters?.map((f) => f.field)).toEqual([
        "selectedTags",
        "selectedStatuses",
        "selectedArcanas",
      ]);
      for (const filter of chart.groupFilters!) {
        const buttons = filter.rows.flatMap((r) => r.buttons);
        expect(buttons.length).toBeGreaterThan(0);
        for (const button of buttons) {
          expect(button.items.length).toBeGreaterThan(0);
          for (const name of button.items) expect(names).toContain(name);
        }
      }
    });

    it(`${key}: group filter keys are unique across rows`, () => {
      const keys = chart.groupFilters!.flatMap((f) => f.rows.flatMap((r) => r.buttons.map((b) => b.key)));
      expect(new Set(keys).size).toBe(keys.length);
    });

    it(`${key}: every stage item is on the chart`, () => {
      expect(chart.stages!.length).toBeGreaterThan(0);
      for (const stage of chart.stages!) {
        for (const item of stage.items) {
          expect(chart.weapons[item.key] ?? chart.passives[item.key]).toBeDefined();
        }
      }
    });
  }

  it("keeps the universes apart: 40K's Tarot and AoS's Celestial Arcana", () => {
    const deck = (key: string) =>
      CHARTS.find((c) => c.key === key)!.groupFilters!.find((f) => f.field === "selectedArcanas")!
        .rows[0].label;
    expect(deck("w40k")).toBe("Emperor's Tarot");
    expect(deck("aos")).toBe("Celestial Arcana");
  });
});
