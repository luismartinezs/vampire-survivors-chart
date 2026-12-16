/**
 * Vampire Survivors data read from the game files by
 * scripts/engineering/extract-vs-data.py: each item's damage tags, the items
 * placed on each stage's map, and the items each arcana lists. All are keyed by
 * record key (data/*.ts).
 */

import arcanasFile from "./vs-arcanas.json";
import tagsFile from "./vs-tags.json";
import stagesFile from "./vs-stages.json";
import type { TDlc } from "./types";

/** The game's damage tags, in the game's order. Icons: styles/tags.css (from the wiki). */
export const TAGS = [
  { key: "FIRE", label: "Fire", icon: "icon-tag-fire" },
  { key: "BLOOD", label: "Blood", icon: "icon-tag-blood" },
  { key: "HELL", label: "Hell", icon: "icon-tag-hell" },
] as const;

export type TTag = (typeof TAGS)[number]["key"];

/** Record key -> damage tags. Items without tags are absent. */
export const itemTags = tagsFile.items as Record<string, TTag[]>;

export type TStageItem = {
  /** Record key. */
  key: string;
  /** Spots on the map. */
  count: number;
  /** Spots that always spawn; the rest have a chance. Unknown (Warhammer) when absent. */
  guaranteed?: number;
  /** Spawns only when this DLC is installed. */
  dlc?: TDlc;
  /** Spawns only once the item is in the Collection. */
  collection?: boolean;
  /** How the game spawns an item no map holds (levers, a shop, a boss); from the wiki. */
  how?: string;
  /** Spawns only with this relic (its English name). */
  relic?: string;
};

export type TStage = {
  key: string;
  name: string;
  /** The DLC the stage comes with, noted in the picker; absent on single-DLC charts. */
  dlc?: TDlc;
  items: TStageItem[];
  /** Record keys of the items that appear with the Yellow Sign relic. */
  yellowSign: string[];
};

/** Stages with chart items on their map, in the game's stage order per DLC. */
export const stages = stagesFile.stages as TStage[];

export type TArcana = {
  /** The game's arcana number: 1-21 arcanas, 23-43 darkanas. */
  id: number;
  /** "XVI - Slash" */
  name: string;
  description: string;
  /** A darkana (the game's EXTRA content group). */
  dark: boolean;
  /** Record keys of the weapons and passives the arcana lists (pickups left out). */
  items: string[];
};

/** Arcanas and darkanas that list chart items. Card icons: styles/arcanas.css (.icon-arcana-<id>). */
export const arcanas = arcanasFile.arcanas as TArcana[];
