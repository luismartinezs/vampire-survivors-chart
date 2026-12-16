import { WIKI_BASE_URL } from "@/lib/wiki";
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
import { TAGS, arcanas, itemTags, stages, type TStage } from "@/data/game-data";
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
  /** Group filter rows (damage types, status effects, arcanas), in display order. */
  groupFilters?: TGroupFilter[];
  /** Stage picker: the chart items on each stage's map, by record key. */
  stages?: TStage[];
};

/** One button of a group filter: picking it keeps the recipes that use one of its items. */
export type TGroupButton = {
  /** Unique across every group filter of the chart. */
  key: string;
  label: string;
  icon: string;
  tip: string;
  /** Wiki page, linked from the drawer when the button is clicked. None on the Warhammer charts. */
  href?: string;
  /** Item names. */
  items: string[];
};

export type TGroupFilter = {
  /** The saved selection (client/store.ts). */
  field: "selectedTags" | "selectedStatuses" | "selectedArcanas";
  /**
   * How the buttons are drawn: wide damage-tag badges (VS, from the wiki), a
   * badge with a small icon and the name (Warhammer damage types and status
   * effects; a type without an icon shows just its name), or arcana cards.
   */
  look: "tag" | "badge" | "arcana";
  /** The Settings switch that hides the row, and its label there (client/settings.ts). */
  setting: { key: "showDamageTypes" | "showStatusEffects" | "showArcanas"; label: string };
  /** The search box also finds these buttons by name; what to call them in its label. */
  searchNoun?: string;
  /** Button rows, each with a label for screen readers. */
  rows: { label: string; buttons: TGroupButton[] }[];
};

const nameOf = (key: string) => (weapons[key] ?? passives[key])!.name;

/** "XIV - Jaws of a Golden Sky" -> the wiki page "Jaws_of_a_Golden_Sky_(XIV)". */
const arcanaWikiPath = (name: string) => {
  const [numeral, title] = name.split(" - ");
  return `${title} (${numeral})`.replaceAll(" ", "_");
};

const arcanaButton = (arcana: (typeof arcanas)[number]): TGroupButton => ({
  key: `a${arcana.id}`,
  label: arcana.name,
  icon: `icon-arcana-${arcana.id}`,
  tip: `${arcana.name}: ${arcana.description}`,
  href: `${WIKI_BASE_URL}/${arcanaWikiPath(arcana.name)}`,
  items: arcana.items.map(nameOf),
});

/** The VS chart's group filters: damage tags, then arcanas and darkanas. */
const vsGroupFilters: TGroupFilter[] = [
  {
    field: "selectedTags",
    look: "tag",
    setting: { key: "showDamageTypes", label: "Damage types" },
    rows: [
      {
        label: "Damage type",
        buttons: TAGS.map((tag) => ({
          key: tag.key,
          label: tag.label,
          icon: tag.icon,
          tip: `Recipes with a ${tag.label} weapon`,
          href: `${WIKI_BASE_URL}/${tag.label}_damage`,
          items: Object.entries(itemTags)
            .filter(([, tags]) => tags.includes(tag.key))
            .map(([key]) => nameOf(key)),
        })),
      },
    ],
  },
  {
    field: "selectedArcanas",
    look: "arcana",
    setting: { key: "showArcanas", label: "Arcanas and darkanas" },
    searchNoun: "arcanas and darkanas",
    rows: [
      { label: "Arcanas", buttons: arcanas.filter((a) => !a.dark).map(arcanaButton) },
      { label: "Darkanas", buttons: arcanas.filter((a) => a.dark).map(arcanaButton) },
    ],
  },
];

const WARHAMMER_SOURCES = ["data/warhammer.json", "data/warhammer.ts"];

/**
 * A Warhammer chart's filter rows, from the game data: damage types, status
 * effects, and the universe's arcana deck (Emperor's Tarot, Celestial Arcana).
 * No wiki to link to, so the drawer shows names without links.
 */
const warhammerGroupFilters = (universe: typeof warhammer40k, deck: string): TGroupFilter[] => [
  {
    field: "selectedTags",
    look: "badge",
    setting: { key: "showDamageTypes", label: "Damage types" },
    rows: [
      {
        label: "Damage type",
        buttons: universe.damageTypes.map((d) => ({
          key: d.key,
          label: d.label,
          icon: d.image ?? "",
          tip: `Recipes with a ${d.label} damage weapon`,
          items: d.items,
        })),
      },
    ],
  },
  {
    field: "selectedStatuses",
    look: "badge",
    setting: { key: "showStatusEffects", label: "Status effects" },
    rows: [
      {
        label: "Status effect",
        // Prefixed: the game names damage types and status effects from one
        // vocabulary (HEALING is both), and all button keys share one map.
        buttons: universe.statusEffects.map((st) => ({
          key: `status-${st.key}`,
          label: st.label,
          icon: st.image ?? "",
          tip: `Recipes with a weapon that applies ${st.label}`,
          items: st.items,
        })),
      },
    ],
  },
  {
    field: "selectedArcanas",
    look: "arcana",
    setting: { key: "showArcanas", label: deck },
    searchNoun: deck === "Emperor's Tarot" ? "Tarot cards" : "Celestial Arcana",
    rows: [
      {
        label: deck,
        buttons: universe.arcanas.map((a) => ({
          key: `a${a.id}`,
          label: a.name,
          icon: `icon-ws-arcana-${a.id}`,
          tip: `${a.name}: ${a.description}`,
          items: a.items,
        })),
      },
    ],
  },
];

const warhammerChart = (
  key: string,
  path: string,
  title: string,
  universe: typeof warhammer40k,
  dlc: TDlc,
  /** The universe's arcana deck, as the game titles it. */
  deck: string
): TChart => ({
  key,
  path,
  title,
  storageKey: `chart-${key}`,
  tracked: false,
  dlcs: [dlc],
  evolutions: universe.evolutions,
  weapons: universe.weapons,
  passives: universe.passives,
  notes: universe.notes,
  items: [...Object.values(universe.passives), ...Object.values(universe.weapons)],
  sources: WARHAMMER_SOURCES,
  groupFilters: warhammerGroupFilters(universe, deck),
  stages: universe.stages,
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
      "data/vs-arcanas.json",
    ],
    stages,
    groupFilters: vsGroupFilters,
  },
  warhammerChart(
    "w40k",
    "/warhammersurvivors/40k",
    "Warhammer Survivors: Warhammer 40,000 weapon evolutions",
    warhammer40k,
    w40k,
    "Emperor's Tarot"
  ),
  warhammerChart(
    "aos",
    "/warhammersurvivors/ageofsigmar",
    "Warhammer Survivors: Age of Sigmar weapon evolutions",
    ageOfSigmar,
    aos,
    "Celestial Arcana"
  ),
];
