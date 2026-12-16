/**
 * Persisted chart preferences. Reads and writes the exact localStorage shape the
 * previous zustand `persist` store used (`{"state": {...}, "version": N}` under
 * "app-store"), so returning visitors keep their filters across the rewrite.
 * Chart filters use separate keys; display settings use one shared key.
 */

import { DEFAULT_SETTINGS, loadSettings, saveSettings, type TSettings } from "./settings";

/** The Vampire Survivors chart's key, the only one with migrations. */
const VS_STORAGE_KEY = "app-store";

/**
 * Bump whenever a new DLC ships and add a migration below: a returning
 * visitor's saved selectedDlcs predates the new key, so without a migration the
 * DLC would land switched off for everyone who has used the site before.
 */
export const STORE_VERSION = 1;

const MIGRATIONS: Record<number, (state: TPersisted) => TPersisted> = {
  1: (state) => addDlc(state, "lotbm"),
};

export type TEvolutionControls = {
  sortByPassive: boolean;
  /** Most clicked recipes first; never on together with sortByPassive. */
  sortByPopularity: boolean;
  selectedDlcs: string[];
  /** Damage types (FIRE, BLOOD, HELL); none selected shows every recipe. */
  selectedTags: string[];
  /** Status effects (BURNING, STUNNED...), Warhammer charts only. */
  selectedStatuses: string[];
  /** Arcana and darkana filter keys (a<id>); none selected shows every recipe. */
  selectedArcanas: string[];
  /** Stage key (data/vs-stages.json, data/warhammer.json) whose map items are shown; "" for none. */
  selectedStage: string;
  selectedPassives: string[];
  selectedWeapons: string[];
};

export type TPersisted = TSettings & {
  evolutionControls: TEvolutionControls;
  /** `collapsible-<Title>-open` -> open. Missing keys use the section default. */
  collapsibleState: Record<string, boolean>;
};

function addDlc(state: TPersisted, dlc: string): TPersisted {
  const dlcs = new Set(state.evolutionControls.selectedDlcs);
  dlcs.add(dlc);
  return {
    ...state,
    evolutionControls: { ...state.evolutionControls, selectedDlcs: Array.from(dlcs) },
  };
}

export function defaultState(allDlcs: string[]): TPersisted {
  return {
    evolutionControls: {
      sortByPassive: false,
      sortByPopularity: false,
      selectedDlcs: [...allDlcs],
      selectedTags: [],
      selectedStatuses: [],
      selectedArcanas: [],
      selectedStage: "",
      selectedPassives: [],
      selectedWeapons: [],
    },
    collapsibleState: {},
    ...DEFAULT_SETTINGS,
  };
}

const isStringArray = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

/** Merge whatever was stored over the defaults, field by field. */
function merge(defaults: TPersisted, stored: Partial<TPersisted>): TPersisted {
  const c = (stored.evolutionControls ?? {}) as Partial<TEvolutionControls>;
  const d = defaults.evolutionControls;
  const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
  return {
    evolutionControls: {
      sortByPassive: bool(c.sortByPassive, d.sortByPassive),
      sortByPopularity: bool(c.sortByPopularity, d.sortByPopularity),
      selectedDlcs: isStringArray(c.selectedDlcs) ? c.selectedDlcs : d.selectedDlcs,
      selectedTags: isStringArray(c.selectedTags) ? c.selectedTags : d.selectedTags,
      selectedStatuses: isStringArray(c.selectedStatuses) ? c.selectedStatuses : d.selectedStatuses,
      selectedArcanas: isStringArray(c.selectedArcanas) ? c.selectedArcanas : d.selectedArcanas,
      selectedStage: typeof c.selectedStage === "string" ? c.selectedStage : d.selectedStage,
      selectedPassives: isStringArray(c.selectedPassives) ? c.selectedPassives : d.selectedPassives,
      selectedWeapons: isStringArray(c.selectedWeapons) ? c.selectedWeapons : d.selectedWeapons,
    },
    collapsibleState:
      stored.collapsibleState && typeof stored.collapsibleState === "object"
        ? stored.collapsibleState
        : {},
    passivesShowDerivedRecipes: bool(
      stored.passivesShowDerivedRecipes,
      defaults.passivesShowDerivedRecipes
    ),
    weaponsShowDerivedRecipes: bool(
      stored.weaponsShowDerivedRecipes,
      defaults.weaponsShowDerivedRecipes
    ),
    showSelectedWeaponsLoadout: bool(
      stored.showSelectedWeaponsLoadout,
      defaults.showSelectedWeaponsLoadout
    ),
    showSelectedPassivesLoadout: bool(
      stored.showSelectedPassivesLoadout,
      defaults.showSelectedPassivesLoadout
    ),
    showPassivesLoadout: bool(stored.showPassivesLoadout, defaults.showPassivesLoadout),
    isRecipeDrawerEnabled: bool(stored.isRecipeDrawerEnabled, defaults.isRecipeDrawerEnabled),
    showDamageTypes: bool(stored.showDamageTypes, defaults.showDamageTypes),
    showStatusEffects: bool(stored.showStatusEffects, defaults.showStatusEffects),
    showArcanas: bool(stored.showArcanas, defaults.showArcanas),
    showStagePicker: bool(stored.showStagePicker, defaults.showStagePicker),
  };
}

function loadChartState(storageKey: string, allDlcs: string[]): TPersisted {
  const defaults = defaultState(allDlcs);
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(storageKey);
  } catch {
    return defaults;
  }
  if (!raw) return defaults;

  try {
    const parsed = JSON.parse(raw) as { state?: Partial<TPersisted>; version?: unknown };
    let state = merge(defaults, parsed.state ?? {});
    // State written before versioning existed has no number, so floor it to 0.
    const from = typeof parsed.version === "number" ? parsed.version : 0;
    if (storageKey === VS_STORAGE_KEY) {
      for (let v = from + 1; v <= STORE_VERSION; v++) {
        state = MIGRATIONS[v]?.(state) ?? state;
      }
    }
    return state;
  } catch {
    return defaults;
  }
}

export function loadState(storageKey: string, allDlcs: string[]): TPersisted {
  const state = loadChartState(storageKey, allDlcs);
  const settings = loadSettings(state);
  saveSettings(settings);
  const restored = { ...state, ...settings };
  saveState(storageKey, restored);
  return restored;
}

export function saveState(storageKey: string, state: TPersisted): void {
  try {
    const { evolutionControls, collapsibleState } = state;
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({ state: { evolutionControls, collapsibleState }, version: STORE_VERSION })
    );
  } catch {
    // Storage full or blocked: preferences just won't persist.
  }
}
