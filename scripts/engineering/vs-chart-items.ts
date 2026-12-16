/**
 * Prints the Vampire Survivors chart's weapons and passives as JSON
 * ({ weapons: [[key, name, dlc]], passives: [...] }), in source order.
 * Read by extract-vs-order.py to match record keys to game ids.
 */
import { passives } from "@/data/passives";
import { weapons } from "@/data/weapons";
import type { TItem } from "@/data/types";

const rows = (record: Record<string, TItem>) =>
  Object.entries(record).map(([key, item]) => [key, item.name, item.dlc ?? null]);

console.log(JSON.stringify({ weapons: rows(weapons), passives: rows(passives) }));
