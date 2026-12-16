/**
 * Build-time view model for a chart page. Produces two documents:
 *
 *   - `page`: everything site/templates/chart.html renders into static HTML.
 *   - `client`: the compact index client/chart.ts filters with at runtime,
 *     inlined into the page as JSON.
 *
 * Class strings are resolved here with cn() (tailwind-merge) so the HTML and the
 * runtime class swaps produce exactly the strings the React components did.
 */

import { PASSIVE_IDS, WEAPON_IDS, DLC_IDS } from "@/data/ids";
import type { TDlc, TItem } from "@/data/types";
import type { TChart, TGroupFilter } from "@/lib/charts";
import { buildStageView } from "@/lib/stage-view";
import { DLC_LABELS, dlcClasses } from "@/lib/dlc";
import {
  buildFilterIndex,
  isPickableWeapon,
  type TFilterIndex,
  type TClicks,
} from "@/lib/filter";
import { cn } from "@/lib/utils";
import { getWikiHref } from "@/lib/wiki";

/** Item kind as the client sees it: passive, unevolved weapon, evolved weapon, misc. */
export type TItemKind = "p" | "w" | "e" | "m";

/** [name, icon class, wiki href ("" when none), kind, analytics wire id ("" when none)] */
export type TClientItem = [string, string, string, TItemKind, string];

/** Class strings for a toggleable control: [unselected, selected]. */
export type TToggleClasses = [string, string];

export type TClientIndex = TFilterIndex & {
  /** localStorage key the page's filters persist under. */
  storageKey: string;
  /** Whether clicks are sent to the tracker (its wire ids only cover Vampire Survivors). */
  tracked: boolean;
  items: TClientItem[];
  dlcs: { key: TDlc; wire: string; cls: TToggleClasses }[];
  /** Weapon/passive filter buttons, per DLC on the page. */
  controlCls: Partial<Record<TDlc, TToggleClasses>>;
  /** Reset-weapons / reset-passives buttons ("selected" when nothing is selected). */
  resetCls: TToggleClasses;
  sortCls: TToggleClasses;
  /**
   * Group filters (damage tags, arcanas): the saved field, its button keys in
   * page order, and [muted, idle, selected] classes. Idle is every button while
   * none of its filter is picked; once one is, the others go muted.
   */
  groupFilters: {
    field: TGroupFilter["field"];
    keys: string[];
    /** [idle, picked]. */
    cls: [string, string];
    /** The search box also filters these buttons (arcanas), by name or listed item. */
    searchable: boolean;
  }[];
  /** Collapsible header: [closed, open]. */
  collapsibleCls: TToggleClasses;
};

const BUTTON_BASE = "rounded font-medium transition-colors";
const BUTTON_SM = "px-1.5 py-0.5 text-xs sm:px-1 sm:py-0.5 sm:text-sm md:px-2 md:py-1 md:text-base";
const BUTTON_DEFAULT_SIZE = "px-2 py-1 sm:px-3 sm:py-1.5 md:px-4 md:py-2 lg:px-5 lg:py-2.5";
const BUTTON_OUTLINE =
  "border border-primary-400 text-primary-400 hover:bg-primary-500/10 hover:text-primary-300";

const smOutlineButton = (className: string) =>
  cn(BUTTON_BASE, BUTTON_SM, BUTTON_OUTLINE, className);

const toggle = (className: string, dlc: TDlc): TToggleClasses => [
  smOutlineButton(cn(className, dlcClasses[dlc].unselected)),
  smOutlineButton(cn(className, dlcClasses[dlc].selected)),
];

const collapsibleHeader = (open: boolean) =>
  cn(
    BUTTON_BASE,
    BUTTON_DEFAULT_SIZE,
    BUTTON_OUTLINE,
    "w-full flex items-center justify-between py-1 sm:py-3 px-2 sm:px-4",
    "text-xs sm:text-sm font-medium tracking-wide text-primary-100",
    "hover:bg-primary/10 active:bg-primary/20",
    "border border-primary-500 shadow-xs",
    "transition-colors duration-200 ease-in-out",
    open
      ? "rounded-t-[8px] sm:rounded-t-[12px] rounded-b-none border-b-0"
      : "rounded-[8px] sm:rounded-[12px]"
  );

/**
 * Group filter buttons are bare badges and cards, no border, always in full
 * color (color is how the cards tell apart). A picked one gets a 3px gold bar
 * underneath, like the marker under an active tab; every button keeps room for
 * it so picking shifts nothing.
 */
const GROUP_BASE =
  "relative cursor-pointer pb-[5px] transition duration-150 hover:brightness-125 focus-visible:ring-2 focus-visible:ring-white/70";
const GROUP_TOGGLE: [string, string] = [
  GROUP_BASE,
  cn(GROUP_BASE, "after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:rounded-sm after:bg-amber-300"),
];

/**
 * Badge and card sizes: VS tags at the badge's native 72x18, Warhammer badges
 * (icon + name) at about the same height, arcana cards (56x80) at half size.
 */
const GROUP_ICON: Record<TGroupFilter["look"], string> = {
  tag: "ico block h-[18px] w-[72px]",
  badge:
    "flex items-center gap-1 rounded-sm bg-primary-700 px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-primary-100 sm:text-sm",
  arcana: "block h-[34px] w-6 bg-contain bg-center bg-no-repeat sm:h-10 sm:w-7",
};
/** A badge's icon: the game's status icons (12-16 px) and hit effects (19-32 px), fitted to the text. */
const BADGE_GLYPH = "ico block size-4 shrink-0 bg-contain bg-center bg-no-repeat sm:size-5";

const cardClass = (dlc: TDlc) =>
  cn(
    "cursor-pointer rounded border p-1 text-left transition focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white/70 sm:p-2",
    dlcClasses[dlc].card.bg,
    dlcClasses[dlc].card.border,
    "hover:bg-white/10"
  );

/**
 * `clicks` maps tracker events (e<id>, w<id>, p<id>) to [recent, all-time]
 * clicks; given for the tracked chart when stats loaded, it adds the
 * popularity orders.
 */
export function buildChartView(chart: TChart, clicks?: ReadonlyMap<string, TClicks>) {
  const { evolutions, weapons, passives, items: itemList, dlcs: dlcKeys } = chart;
  // Items and evolutions without a DLC belong to the first one (Base Game on the VS chart).
  const mainDlc = dlcKeys[0];

  const wireByName = new Map<string, string>();
  if (chart.tracked) {
    for (const [key, w] of Object.entries(weapons)) {
      if (WEAPON_IDS[key] != null) wireByName.set(w.name, `w${WEAPON_IDS[key]}`);
    }
    for (const [key, p] of Object.entries(passives)) {
      if (PASSIVE_IDS[key] != null) wireByName.set(p.name, `p${PASSIVE_IDS[key]}`);
    }
  }

  const groupFilters = chart.groupFilters ?? [];
  // Button keys share one map (the filter index's groups) and the saved selections.
  const groupKeys = groupFilters.flatMap((f) => f.rows.flatMap((r) => r.buttons.map((b) => b.key)));
  const duplicate = groupKeys.find((k, i) => groupKeys.indexOf(k) !== i);
  if (duplicate) throw new Error(`${chart.key}: group filter key ${duplicate} is used twice`);
  const popular = chart.tracked && clicks?.size ? clicks : undefined;
  const filterIndex = buildFilterIndex(evolutions, itemList, {
    groups: Object.fromEntries(
      groupFilters.flatMap((f) => f.rows.flatMap((r) => r.buttons.map((b) => [b.key, b.items])))
    ),
    popularity: popular && new Map(evolutions.map((e) => [e.id, popular.get(`e${e.id}`) ?? [0, 0]])),
    itemPopularity:
      popular &&
      new Map(
        [...wireByName].map(([name, wire]) => [name, popular.get(wire) ?? ([0, 0] as const)])
      ),
  });
  const t = new Map(itemList.map((item, i) => [item.name, i]));
  const itemNo = (item: TItem) => t.get(item.name)!;

  const kindOf = (item: TItem): TItemKind =>
    item.type === "passive" ? "p" : item.type === "weapon" ? (isPickableWeapon(item) ? "w" : "e") : "m";

  const controlCls: TClientIndex["controlCls"] = Object.fromEntries(
    dlcKeys.map((dlc) => [dlc, toggle("p-1 aspect-square", dlc)])
  );
  const resetCls = toggle("p-1 aspect-square h-full", mainDlc);

  const seenIds = new Set<number>();
  for (const evo of evolutions) {
    if (seenIds.has(evo.id)) throw new Error(`Duplicate evolution id ${evo.id}`);
    seenIds.add(evo.id);
  }

  const dlcOf = (item: TItem) => {
    const dlc = item.dlc ?? mainDlc;
    if (!controlCls[dlc])
      throw new Error(`${chart.key}: ${item.name} is in ${dlc}, not on the page`);
    return dlc;
  };

  const control = (item: TItem) => ({
    t: itemNo(item),
    name: item.name,
    icon: item.image,
    dlc: dlcOf(item),
    cls: controlCls[dlcOf(item)]![0],
  });

  const viewItem = (item: TItem) => ({ t: itemNo(item), name: item.name, icon: item.image });

  const client: TClientIndex = {
    ...filterIndex,
    storageKey: chart.storageKey,
    tracked: chart.tracked,
    items: itemList.map((item) => [
      item.name,
      item.image,
      getWikiHref(item.wikiPath) ?? "",
      kindOf(item),
      wireByName.get(item.name) ?? "",
    ]),
    dlcs: dlcKeys.map((key) => ({
      key,
      wire: chart.tracked && DLC_IDS[key] != null ? `d${DLC_IDS[key]}` : "",
      cls: toggle("min-h-[30px] px-2", key),
    })),
    controlCls,
    resetCls,
    // Segments of one control: joined borders, rounded only at the ends.
    sortCls: toggle(
      "min-h-[30px] px-2 rounded-none -ml-px first:ml-0 first:rounded-l-md last:rounded-r-md",
      mainDlc
    ),
    groupFilters: groupFilters.map((f) => ({
      field: f.field,
      keys: f.rows.flatMap((r) => r.buttons.map((b) => b.key)),
      cls: GROUP_TOGGLE,
      searchable: Boolean(f.searchNoun),
    })),
    collapsibleCls: [collapsibleHeader(false), collapsibleHeader(true)],
  };

  const page = {
    storageKey: chart.storageKey,
    dlcs: dlcKeys.map((key) => ({
      key,
      full: DLC_LABELS[key].full,
      short: DLC_LABELS[key].short,
      cls: client.dlcs.find((d) => d.key === key)!.cls[1],
    })),
    sortCls: client.sortCls[0],
    hasPopularity: Boolean(filterIndex.order.byPopularity),
    groupRows: groupFilters.flatMap((f) =>
      f.rows.map((row) => ({
        label: row.label,
        field: f.field,
        buttons: row.buttons.map((b) => ({
          key: b.key,
          label: b.label,
          tip: b.tip,
          href: b.href ?? "",
          icon: f.look === "badge" ? GROUP_ICON.badge : cn(GROUP_ICON[f.look], b.icon),
          /** A badge's icon inside it, and its name. */
          glyph: f.look === "badge" && b.icon ? cn(BADGE_GLYPH, b.icon) : "",
          text: f.look === "badge" ? b.label : "",
          cls: GROUP_TOGGLE[0],
        })),
      }))
    ),
    /** Settings that hide this chart's optional filter rows (client/settings.ts). */
    filterSettings: [
      ...groupFilters.map((f) => f.setting),
      ...(chart.stages ? [{ key: "showStagePicker", label: "Stage" }] : []),
    ],
    searchLabel: (() => {
      const nouns = groupFilters.flatMap((f) => (f.searchNoun ? [f.searchNoun] : []));
      return nouns.length ? `Search items, ${nouns.join(", ")}` : "Search items";
    })(),
    stagePicker: chart.stages
      ? buildStageView(chart.stages, (key) => (weapons[key] ?? passives[key])!)
      : null,
    resetCls: resetCls[1],
    collapsible: { closed: client.collapsibleCls[0], open: client.collapsibleCls[1] },
    weapons: Object.values(weapons)
      .filter(isPickableWeapon)
      .map(control),
    passives: Object.values(passives).map(control),
    evolutions: evolutions.map((evo) => ({
      id: evo.id,
      cls: cardClass(evo.dlc ?? mainDlc),
      elements: evo.elements.map((el) =>
        typeof el === "string"
          ? { op: el }
          : {
              op: "",
              ...viewItem(el.item),
              // Only "max" has a badge; each badge stacks 8.5px below the previous tag slot.
              maxBadgeTops: (el.tags ?? []).flatMap((tag, n) =>
                tag.toLowerCase() === "max" ? [n * 8.5] : []
              ),
            }
      ),
    })),
    legend: chart.legend ?? null,
    // Parts as objects so the template can branch on a field.
    notes: (chart.notes ?? []).map((n) => ({
      icon: n.icon,
      name: n.name,
      parts: n.parts.map((p) => (typeof p === "string" ? { text: p, icon: "" } : { text: "", icon: p.icon })),
    })),
  };

  return { page, client };
}
