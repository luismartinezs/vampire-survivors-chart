/**
 * Every evolution chart the site renders. Each one becomes a page that
 * site/templates/chart.html renders from data/chart-<key>.json (the content
 * file picks it with `extra.chart`).
 */

import { evolutions } from "@/data/evolutions";
import { items } from "@/data/items";
import { passives } from "@/data/passives";
import { weapons } from "@/data/weapons";
import { ageOfSigmar, warhammer40k } from "@/data/warhammer";
import { aos, w40k } from "@/data/constants";
import { VS_DLCS } from "@/data/game-order";
import { TAGS, itemTags, stages, type TStage } from "@/data/game-data";
import type { TDlc, TItem, TLegendNote, TWeaponEvolution } from "@/data/types";

export type TChart = {
  key: string;
  /** Page path ("" for the homepage), as in the content file's `extra.path`. */
  path: string;
  /** What the chart covers, for llms.txt. */
  title: string;
  /** localStorage key for the page's saved filters. "app-store" predates the other charts. */
  storageKey: string;
  /** Send clicks to the tracker. Its wire ids (data/ids.ts) only cover Vampire Survivors. */
  tracked: boolean;
  /** DLC toggles, in display order. Items without a DLC belong to the first. */
  dlcs: TDlc[];
  evolutions: TWeaponEvolution[];
  weapons: Record<string, TItem>;
  passives: Record<string, TItem>;
  /** Every item the evolutions reference; its order numbers the items (`data-t`). */
  items: TItem[];
  /** Icon classes for the legend under the chart, keyed by what the template shows. */
  legend?: Record<string, string>;
  /** Extra legend lines: "[icon] = text". */
  notes?: TLegendNote[];
  /** Files whose last commit dates the chart's content (sitemap lastmod, JSON-LD dateModified). */
  sources: string[];
  /** Damage-tag filter row: the tags, and each item's tags by item name. */
  tags?: { defs: readonly TTagDef[]; byItem: ReadonlyMap<string, readonly string[]> };
  /** Stage picker: the chart items on each stage's map, by record key. */
  stages?: TStage[];
};

export type TTagDef = { key: string; label: string; icon: string };

const WARHAMMER_SOURCES = ["data/warhammer.json", "data/warhammer.ts"];

const warhammerChart = (
  key: string,
  path: string,
  title: string,
  universe: typeof warhammer40k,
  dlc: TDlc
): TChart => ({
  key,
  path,
  title,
  storageKey: `chart-${key}`,
  tracked: false,
  dlcs: [dlc],
  ...universe,
  items: [...Object.values(universe.passives), ...Object.values(universe.weapons)],
  sources: WARHAMMER_SOURCES,
});

export const CHARTS: TChart[] = [
  {
    key: "vs",
    path: "",
    title: "Vampire Survivors weapon evolutions",
    storageKey: "app-store",
    tracked: true,
    dlcs: VS_DLCS,
    evolutions,
    weapons,
    passives,
    items: Object.values(items),
    legend: {
      alucardShield: weapons.alucardShield.image,
      ringsOfCalamity: weapons.ringsOfCalamity.image,
      miracleOfMultiplication: weapons.miracleOfMultiplication.image,
      penshinFatcha: weapons.penshinFatcha.image,
    },
    sources: [
      "data/evolutions.ts",
      "data/items.ts",
      "data/passives.ts",
      "data/weapons.ts",
      "data/vs-tags.json",
      "data/vs-stages.json",
    ],
    stages,
    tags: {
      defs: TAGS,
      byItem: new Map(
        Object.entries(itemTags).map(([key, tags]) => [(weapons[key] ?? passives[key])!.name, tags])
      ),
    },
  },
  warhammerChart(
    "w40k",
    "/warhammersurvivors/40k",
    "Warhammer Survivors: Warhammer 40,000 weapon evolutions",
    warhammer40k,
    w40k
  ),
  warhammerChart(
    "aos",
    "/warhammersurvivors/ageofsigmar",
    "Warhammer Survivors: Age of Sigmar weapon evolutions",
    ageOfSigmar,
    aos
  ),
];
