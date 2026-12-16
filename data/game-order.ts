/**
 * The Vampire Survivors chart lists weapons, passives and evolutions in the
 * game's own order: the order of entries in its weapon tables (WEAPON_DATA and
 * one weaponData_<codename> per DLC), where each base weapon is followed by its
 * evolution. data/vs-game-order.json records each record key's place in those
 * tables; scripts/engineering/extract-vs-order.py regenerates it from a Steam
 * install. Re-run it after adding items: an item missing from it fails the build.
 *
 * Within that order the chart keeps its DLC blocks (VS_DLCS): Base Game items
 * first, then each DLC's.
 */

import gameOrder from "./vs-game-order.json";
import { ante, base, ed, em, lotbm, lotm, og, otc, todf } from "./constants";
import type { TDlc, TItem, TWeaponEvolution } from "./types";

/** The Vampire Survivors DLC toggles, in display order. */
export const VS_DLCS: TDlc[] = [base, lotm, lotbm, todf, em, og, otc, ed, ante];

/** Record key -> [game id, table index, position in that table]. */
const places = gameOrder.items as unknown as Record<string, [string, number, number]>;

type TRank = [dlcBlock: number, table: number, position: number];

const block = (dlc: TDlc | undefined) => {
  const i = VS_DLCS.indexOf(dlc ?? base);
  if (i < 0) throw new Error(`game order: ${dlc} is not a Vampire Survivors DLC`);
  return i;
};

/** Items missing from vs-game-order.json sort last within their DLC block. */
const rankOf = (key: string, item: TItem): TRank => {
  const place = places[key];
  return [block(item.dlc), place?.[1] ?? Infinity, place?.[2] ?? Infinity];
};

const compareRanks = (a: TRank, b: TRank) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

/** The record, re-keyed in game order (object key order is display order). */
export function sortByGameOrder<T extends Record<string, TItem>>(record: T): T {
  return Object.fromEntries(
    Object.entries(record).sort(([ka, a], [kb, b]) => compareRanks(rankOf(ka, a), rankOf(kb, b)))
  ) as T;
}

/** Record keys that vs-game-order.json does not place. */
export function missingGameOrder(record: Record<string, TItem>): string[] {
  return Object.keys(record).filter((key) => !places[key]);
}

/**
 * Evolutions in game order: by DLC block, then by where the recipe's first
 * weapon sits in the game's tables (the result breaks ties, then the id).
 * `weapons` maps record keys to the items the recipes reference.
 */
export function sortEvolutionsByGameOrder(
  evolutions: TWeaponEvolution[],
  weapons: Record<string, TItem>
): TWeaponEvolution[] {
  const rankByName = new Map(
    Object.entries(weapons).map(([key, item]) => [item.name, rankOf(key, item)])
  );
  const weaponRanks = (evolution: TWeaponEvolution) =>
    evolution.elements.flatMap((el) =>
      typeof el !== "string" && el.item.type === "weapon" ? [rankByName.get(el.item.name)!] : []
    );
  const key = (evolution: TWeaponEvolution) => {
    const ranks = weaponRanks(evolution);
    const first = ranks[0];
    const result = ranks[ranks.length - 1];
    if (!first) throw new Error(`game order: evolution ${evolution.id} has no weapon`);
    return [block(evolution.dlc), first[1], first[2], result[1], result[2], evolution.id];
  };
  const keys = new Map(evolutions.map((e) => [e, key(e)]));
  return [...evolutions].sort((a, b) => {
    const ka = keys.get(a)!;
    const kb = keys.get(b)!;
    for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
    return 0;
  });
}
