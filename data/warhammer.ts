/**
 * Warhammer Survivors items and evolutions. data/warhammer.json is extracted
 * from the game files by scripts/engineering/extract-warhammer.py; this module
 * shapes it into the same types the Vampire Survivors data uses, one chart per
 * universe. The universes play as separate games, so an item available in both
 * (Nuln Oil, every passive) appears in each chart as that universe's own.
 * The extractor also reads each weapon's damage types and status effects, the
 * Tarot / Celestial Arcana cards that list chart items, and the chart items on
 * each stage's map; they become each chart's filter rows and stage picker.
 */

import data from "./warhammer.json";
import { aos, w40k } from "./constants";
import type { TStage } from "./game-data";
import type {
  TEvolutionElement,
  TItem,
  TItemType,
  TLegendNote,
  TLegendPart,
  TWeaponEvolution,
} from "./types";

type TUniverse = typeof w40k | typeof aos;
/** An item as the extractor writes it; weapons may carry damage types and status effects (game keys). */
type TGameItem = {
  name: string;
  image: string;
  type: string;
  evolved: boolean;
  silos: string[];
  damage?: string[];
  status?: string[];
};
type TGameArcana = { id: number; name: string; description: string; silo: string; items: string[] };
type TGameStage = {
  key: string;
  name: string;
  silo: string;
  items: { key: string; count: number; guaranteed: number; collection?: boolean }[];
};
const gameItems = data.items as Record<string, TGameItem>;
const gameArcanas = data.arcanas as TGameArcana[];
const gameStages = data.stages as TGameStage[];

/** A filter button's data: picking it keeps recipes with one of its items (names). */
export type TWarhammerGroup = { key: string; label: string; image?: string; items: string[] };
/** A recipe as the extractor writes it (inferred JSON types can't express the empty lists). */
type TGameEvolution = {
  weapon: string;
  passives: string[];
  max: string[];
  result: string;
  /** Set on recipes with no passive: what makes them evolve (see TRIGGER_NOTES). */
  trigger: "special" | null;
  gift: boolean;
};
const gameEvolutions = data.evolutions as TGameEvolution[];

/**
 * Legend lines for the recipes with no passive (drawn "weapon ⇒ result"), keyed
 * by result. The extractor marks them with a `trigger`; every one needs a note.
 * `icon`: game id of the item the line starts with. `parts`: text, or `{ item: game id }` for an inline icon.
 */
const TRIGGER_NOTES: Record<string, { icon: string; parts: (string | { item: string })[] }> = {
  // The game keeps this condition in code. The relic's description and the
  // level-60 morph (atma.gg) say how it works.
  WS_AOS_LONG_FUSIL: {
    icon: "WS_AOS_LONG_FUSIL",
    parts: [
      "Collect Amberbone relic ",
      { item: "WS_AOS_RELIC_AMBERBONE" },
      ", then reach level 60 with Juntar Bernskyn",
    ],
  },
};

/** Items another recipe starts from: an evolved one among them stays pickable in the Weapons filter. */
const bases = new Set(gameEvolutions.map((evo) => evo.weapon));

function universe(key: TUniverse) {
  const items = new Map<string, TItem>();
  for (const [id, item] of Object.entries(gameItems)) {
    if (!item.silos.includes(key)) continue;
    items.set(id, {
      name: item.name,
      image: item.image,
      type: item.type as TItemType,
      evolved: item.evolved || undefined,
      pickable: (item.evolved && bases.has(id)) || undefined,
      dlc: key,
    });
  }
  const item = (id: string) => {
    const found = items.get(id);
    if (!found) throw new Error(`warhammer.json: ${id} is not in ${key}`);
    return found;
  };

  const evolutions: TWeaponEvolution[] = gameEvolutions
    .filter((evo) => items.has(evo.weapon))
    .map((evo, i) => ({
      id: i + 1,
      dlc: key,
      elements: evo.trigger
        ? [{ item: item(evo.weapon) }, "⇒", { item: item(evo.result) }]
        : [
            { item: item(evo.weapon) },
            ...evo.passives.flatMap((p): TEvolutionElement[] => [
              "+",
              evo.max.includes(p) ? { item: item(p), tags: ["max"] } : { item: item(p) },
            ]),
            "=",
            { item: item(evo.result) },
          ],
    }));

  const notes: TLegendNote[] = gameEvolutions
    .filter((evo) => evo.trigger && items.has(evo.weapon))
    .map((evo) => {
      const note = TRIGGER_NOTES[evo.result];
      if (!note) throw new Error(`warhammer.ts: no legend note for ${evo.result} (${evo.trigger})`);
      const icon = item(note.icon);
      const parts = note.parts.map((p): TLegendPart =>
        typeof p === "string" ? p : { icon: item(p.item).image }
      );
      return { icon: icon.image, name: icon.name, parts };
    });

  // Only items that appear in this universe's recipes, in recipe order.
  const used = new Map<string, TItem>();
  for (const evo of evolutions) {
    for (const el of evo.elements) if (typeof el !== "string") used.set(el.item.name, el.item);
  }
  const ofType = (type: TItemType) =>
    Object.fromEntries([...used].filter(([, it]) => it.type === type));

  // Filter rows: the game's damage types and status effects, in the game's
  // table order, each listing this chart's weapons that have it.
  const onChart = (id: string) => items.has(id) && used.has(item(id).name);
  const byField = (field: "damage" | "status"): TWarhammerGroup[] => {
    const groups = new Map<string, string[]>();
    for (const [id, gameItem] of Object.entries(gameItems)) {
      if (!onChart(id)) continue;
      for (const key of gameItem[field] ?? []) {
        groups.set(key, [...(groups.get(key) ?? []), item(id).name]);
      }
    }
    const order = Object.keys(field === "damage" ? data.damageTypes : data.statusEffects);
    return [...groups]
      .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
      .map(([key, names]) =>
        field === "damage"
          ? { key, label: data.damageTypes[key as keyof typeof data.damageTypes], items: names }
          : {
              key,
              label: data.statusEffects[key as keyof typeof data.statusEffects].label,
              image: data.statusEffects[key as keyof typeof data.statusEffects].image,
              items: names,
            }
      );
  };

  const arcanas = gameArcanas
    .filter((a) => a.silo === key)
    .map((a) => ({ ...a, items: a.items.filter(onChart).map((id) => item(id).name) }))
    .filter((a) => a.items.length > 0);

  // Stage items are keyed by item name, like this chart's weapons and passives.
  // Items no recipe of this universe uses (Chaos Sigil on AoS maps) are left out.
  const stages: TStage[] = gameStages
    .filter((stage) => stage.silo === key)
    .map((stage) => ({
      key: stage.key,
      name: stage.name,
      items: stage.items
        .filter((placed) => onChart(placed.key))
        .map((placed) => ({
          key: item(placed.key).name,
          count: placed.count,
          guaranteed: placed.guaranteed,
          ...(placed.collection ? { collection: true } : {}),
        })),
      yellowSign: [],
    }))
    .filter((stage) => stage.items.length > 0);

  return {
    evolutions,
    weapons: ofType("weapon"),
    passives: ofType("passive"),
    notes,
    damageTypes: byField("damage"),
    statusEffects: byField("status"),
    arcanas,
    stages,
  };
}

export const warhammer40k = universe(w40k);
export const ageOfSigmar = universe(aos);
