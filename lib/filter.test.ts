import { describe, expect, it } from "vitest";

import { evolutions } from "@/data/evolutions";
import { items } from "@/data/items";
import type { TEvolutionElement, TEvolutionItem, TWeaponEvolution } from "@/data/types";
import { DLC_LABELS } from "@/lib/dlc";
import { buildFilterIndex, filterEvolutions, groupVisibleItems, type TFilterState } from "@/lib/filter";

const PASSIVE_NAME = "Attractorb";
const BASE_WEAPON_NAME = "Santa Water";
const UNION_WEAPON_NAME = "Hydro Storm";
const BASE_RESULT = "La Borra";
const UNION_RESULT = "Hydro Pump Climax";

const index = buildFilterIndex(evolutions, Object.values(items));
const itemNo = (name: string) => {
  const t = index.names.indexOf(name);
  if (t < 0) throw new Error(`unknown item ${name}`);
  return t;
};

const isItem = (element: TEvolutionElement): element is TEvolutionItem =>
  typeof element !== "string";

const resultName = (evolution: TWeaponEvolution): string => {
  const equalsIndex = evolution.elements.findIndex((element) => element === "=");
  const tail =
    equalsIndex === -1 ? evolution.elements.slice(-1) : evolution.elements.slice(equalsIndex + 1);
  return tail.find(isItem)?.item.name ?? "";
};

const byId = new Map(evolutions.map((e) => [e.id, e]));

function filteredResults(overrides: Partial<TFilterState>): string[] {
  const state: TFilterState = {
    selectedDlcs: new Set(Object.keys(DLC_LABELS)),
    selectedPassives: new Set(),
    selectedWeapons: new Set(),
    sortByPassive: false,
    passivesShowDerivedRecipes: false,
    weaponsShowDerivedRecipes: false,
    ...overrides,
  };
  return filterEvolutions(index, state).filtered.map((id) => resultName(byId.get(id)!));
}

const passives = (...names: string[]) => ({ selectedPassives: new Set(names.map(itemNo)) });
const weapons = (...names: string[]) => ({ selectedWeapons: new Set(names.map(itemNo)) });

describe("filterEvolutions: union recipes", () => {
  it("shows only direct matches when a passive is selected and derived recipes are off", () => {
    const results = filteredResults(passives(PASSIVE_NAME));
    expect(results).toContain(BASE_RESULT);
    expect(results).not.toContain(UNION_RESULT);
  });

  it("includes the related union when derived passive recipes are on", () => {
    const results = filteredResults({
      ...passives(PASSIVE_NAME),
      passivesShowDerivedRecipes: true,
    });
    expect(results).toContain(BASE_RESULT);
    expect(results).toContain(UNION_RESULT);
  });

  it("excludes the union when a base weapon is selected and derived recipes are off", () => {
    const results = filteredResults(weapons(BASE_WEAPON_NAME));
    expect(results).toContain(BASE_RESULT);
    expect(results).not.toContain(UNION_RESULT);
  });

  it("includes the related union when derived weapon recipes are on", () => {
    const results = filteredResults({
      ...weapons(BASE_WEAPON_NAME),
      weaponsShowDerivedRecipes: true,
    });
    expect(results).toContain(BASE_RESULT);
    expect(results).toContain(UNION_RESULT);
  });

  it("excludes the ancestor evolution when a union component is selected and derived recipes are off", () => {
    const results = filteredResults(weapons(UNION_WEAPON_NAME));
    expect(results).toContain(UNION_RESULT);
    expect(results).not.toContain(BASE_RESULT);
  });

  it("includes the ancestor evolution when a union component is selected and derived recipes are on", () => {
    const results = filteredResults({
      ...weapons(UNION_WEAPON_NAME),
      weaponsShowDerivedRecipes: true,
    });
    expect(results).toContain(UNION_RESULT);
    expect(results).toContain(BASE_RESULT);
  });
});

describe("filterEvolutions: DLCs and ordering", () => {
  it("drops evolutions of deselected DLCs from both lists", () => {
    const { filtered, excluded } = filterEvolutions(index, {
      selectedDlcs: new Set(["base"]),
      selectedPassives: new Set(),
      selectedWeapons: new Set(),
      sortByPassive: false,
      passivesShowDerivedRecipes: true,
      weaponsShowDerivedRecipes: true,
    });
    expect(excluded).toEqual([]);
    expect(filtered.every((id) => byId.get(id)!.dlc === "base")).toBe(true);
  });

  it("sorts by passive without losing or duplicating evolutions", () => {
    expect([...index.order.byPassive].sort((a, b) => a - b)).toEqual(
      [...index.order.natural].sort((a, b) => a - b)
    );
  });
});

describe("group filters (damage tags, arcanas)", () => {
  const grouped = buildFilterIndex(evolutions, Object.values(items), {
    groups: {
      FIRE: ["Fire Wand", "Hellfire"],
      HELL: ["Hellfire", "Pentagram"],
      a4: ["Tirajisú"],
      a9: ["Armor", "Hollow Heart"],
    },
  });
  const stateFor = (...families: string[][]): TFilterState => ({
    selectedDlcs: new Set(Object.keys(DLC_LABELS)),
    selectedPassives: new Set(),
    selectedWeapons: new Set(),
    selectedGroups: families.map((keys) => new Set(keys)),
    sortByPassive: false,
    passivesShowDerivedRecipes: false,
    weaponsShowDerivedRecipes: false,
  });
  const results = (...families: string[][]) =>
    filterEvolutions(grouped, stateFor(...families)).filtered.map((id) => resultName(byId.get(id)!));
  const visibleNames = (...families: string[][]) =>
    [...(groupVisibleItems(grouped, stateFor(...families)) ?? [])].map((t) => grouped.names[t]);

  it("shows every recipe and leaves the panels alone when nothing is picked", () => {
    expect(results([], []).length).toBe(evolutions.length);
    expect(groupVisibleItems(grouped, stateFor([], []))).toBeNull();
  });

  it("keeps recipes using an item of any picked group, base or evolved", () => {
    const fire = results(["FIRE"]);
    const hell = results(["HELL"]);
    expect(fire).toContain("Hellfire");
    expect(fire).not.toContain("Gorgeous Moon");
    expect(hell).toEqual(expect.arrayContaining(["Gorgeous Moon", "Hellfire"]));
    expect(new Set(results(["FIRE", "HELL"]))).toEqual(new Set([...fire, ...hell]));
  });

  it("needs every filter row to match", () => {
    expect(results(["HELL"], ["a9"])).toEqual(
      results(["HELL"]).filter((name) => results(["a9"]).includes(name))
    );
  });

  it("keeps panel items that are in a kept recipe or listed themselves", () => {
    const hell = visibleNames(["HELL"]);
    // Pentagram's recipe makes Gorgeous Moon; its passive comes along.
    expect(hell).toEqual(expect.arrayContaining(["Pentagram", "Crown", "Fire Wand", "Spinach"]));
    expect(hell).not.toContain("Whip");
    // An arcana can list an item no recipe uses: it still shows.
    expect(visibleNames(["a4"])).toContain("Tirajisú");
  });
});

describe("filterEvolutions: popularity", () => {
  const [a, b, c] = evolutions.slice(-3).map((e) => e.id);
  const ranked = buildFilterIndex(evolutions, Object.values(items), {
    popularity: new Map([
      [a, [5, 10]],
      [b, [9, 9]],
      [c, [5, 400]],
    ]),
  });
  const order = (sortByPopularity: boolean, sortByPassive = false) =>
    filterEvolutions(ranked, {
      selectedDlcs: new Set(Object.keys(DLC_LABELS)),
      selectedPassives: new Set(),
      selectedWeapons: new Set(),
      sortByPassive,
      sortByPopularity,
      passivesShowDerivedRecipes: false,
      weaponsShowDerivedRecipes: false,
    }).filtered;

  it("puts recent clicks first, all-time clicks break ties, the rest keep their order", () => {
    const sorted = order(true);
    expect(sorted.slice(0, 3)).toEqual([b, c, a]);
    expect(sorted.slice(3)).toEqual(order(false).filter((id) => ![a, b, c].includes(id)));
  });

  it("wins over the passive sort, and is ignored without click data", () => {
    expect(order(true, true).slice(0, 3)).toEqual([b, c, a]);
    expect(filterEvolutions(index, {
      selectedDlcs: new Set(Object.keys(DLC_LABELS)),
      selectedPassives: new Set(),
      selectedWeapons: new Set(),
      sortByPassive: false,
      sortByPopularity: true,
      passivesShowDerivedRecipes: false,
      weaponsShowDerivedRecipes: false,
    }).filtered).toEqual(index.order.natural);
  });
});
