/**
 * Chart page behavior. The page arrives fully rendered (every card and control
 * in its default state); this script restores the visitor's saved filters and
 * keeps the DOM in sync with them by toggling classes, `hidden`, and card order.
 */

import { filterEvolutions, groupVisibleItems, type TFilterEvo } from "@/lib/filter";
import type { TClientIndex, TItemKind } from "@/lib/chart-view";
import { track as sendEvent, type TTrackEvent } from "@/lib/track";
import { initCombobox } from "./combobox";
import { defaultState, loadState, saveState, type TPersisted } from "./store";
import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY, loadSettings, saveSettings } from "./settings";
import { initTooltip } from "./tooltip";

type FuseCtor = typeof import("fuse.js").default;

const index: TClientIndex = JSON.parse(document.getElementById("chart-index")!.textContent!);
const itemNo = new Map(index.items.map((item, t) => [item[0], t]));
const nameOf = (t: number) => index.items[t][0];
const kindOf = (t: number): TItemKind => index.items[t][3];
const evoById = new Map<number, TFilterEvo>(index.evos.map((e) => [e.id, e]));

let state: TPersisted = loadState(
  index.storageKey,
  index.dlcs.map((d) => d.key)
);
const track = (ev: TTrackEvent) => {
  if (index.tracked) sendEvent(ev);
};
let drawerItems: number[] = [];
/** The tag or arcana button clicked last, when the drawer shows it instead of items. */
let drawerGroup: HTMLElement | null = null;
let drawerOpen = false;
let searchMatches: Set<number> | null = null;
/** Searchable group buttons (arcanas) whose own name matches the search. */
let searchGroups = new Set<string>();
/** Items whose own name matches the search (searchMatches also holds the found arcanas' items). */
let searchItemHits = new Set<number>();

// ── DOM ────────────────────────────────────────────────────────────────────
const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) =>
  root.querySelector<T>(sel)!;
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) =>
  Array.from(root.querySelectorAll<T>(sel));

const evosEl = $("#evos");
const excludedEl = $("#evos-excluded");
const separatorEl = $("#excluded-sep");
const cardEls = new Map($$("#evos [data-id]").map((el) => [Number(el.dataset.id), el]));
const dlcButtons = $$("[data-dlc-toggle]");
/** Group filter buttons (damage tags, arcanas), per saved field, in page order. */
const groupButtons = new Map(
  index.groupFilters.map((f) => [f.field, $$(`[data-group-field=${f.field}]`)])
);
/** Which setting shows each group filter row; a hidden row's picks are ignored. */
const GROUP_SETTING = { selectedTags: "showDamageTypes", selectedArcanas: "showArcanas" } as const;
const groupShown = (field: keyof typeof GROUP_SETTING) => state[GROUP_SETTING[field]];
const groupLine = document.querySelector<HTMLElement>("#group-line");
const groupLineParts = groupLine ? (Array.from(groupLine.children) as HTMLElement[]) : [];
const stagePickerEl = document.querySelector<HTMLElement>("#stage-picker");
/** VS only: the stage picker, and the stage-items line atop the loadout with one list per stage. */
const stageInput = document.querySelector<HTMLInputElement>("#stage-input");
const stageClear = document.querySelector<HTMLElement>("#stage-clear");
const stageItemsEl = document.querySelector<HTMLElement>("#stage-items");
const stageLists = $$("[data-stage]");
const sortButton = $("[data-action=sort]");
/** Absent without click data (stats unavailable at build) and on untracked charts. */
const popularityButton = document.querySelector<HTMLElement>("[data-action=sort-popularity]");
const weaponButtons = $$("[data-controls=w] [data-t]");
const passiveButtons = $$("[data-controls=p] [data-t]");
const resetWeaponsButton = $("[data-action=reset-w]");
const resetPassivesButton = $("[data-action=reset-p]");
const collapsibles = $$("[data-collapsible]");
const loadoutEl = $("#loadout");
const loadoutSlots = { wide: $("#loadout-wide"), narrow: $("#loadout-narrow") };
const loadoutGroups = {
  selectedWeapons: $("[data-loadout=selected-w]", loadoutEl),
  selectedPassives: $("[data-loadout=selected-p]", loadoutEl),
  allPassives: $("[data-loadout=all-p]", loadoutEl),
};
/** Passives in the order of the Passives filter buttons as rendered (the game's order). */
const passiveOrder = passiveButtons.map((button) => Number(button.dataset.t));
/** Item number -> rank in the popularity order (absent without click data). */
const popularityRank = index.itemsByPopularity
  ? new Map(index.itemsByPopularity.map((t, rank) => [t, rank]))
  : null;
const searchInput = $<HTMLInputElement>("#search");
const searchClear = $("#search-clear");
const drawerEl = $("#drawer");
const drawerPanel = $("[data-panel]", drawerEl);
const drawerList = $("[data-list]", drawerEl);
const drawerRow = $<HTMLTemplateElement>("#drawer-row");
const drawerGroupRow = document.querySelector<HTMLTemplateElement>("#drawer-group-row");
const settingsModal = $("#settings-modal");
const settingsToggle = $("#settings-toggle");
const settingsPing = $("#settings-ping");
const settingInputs = $$<HTMLInputElement>("[data-setting]");

const COLLAPSIBLE_DEFAULT_OPEN: Record<string, boolean> = { Weapons: false, Passives: true };
const collapsibleKey = (title: string) => `collapsible-${title}-open`;

// ── State changes ──────────────────────────────────────────────────────────
function commit(next: TPersisted) {
  state = next;
  saveState(index.storageKey, state);
  render();
}

const controls = () => state.evolutionControls;

function activeWire(): string[] {
  const c = controls();
  const out: string[] = [];
  for (const n of [...c.selectedWeapons, ...c.selectedPassives]) {
    const t = itemNo.get(n);
    const wire = t === undefined ? "" : index.items[t][4];
    if (wire) out.push(wire);
  }
  for (const dlc of c.selectedDlcs) {
    const wire = index.dlcs.find((d) => d.key === dlc)?.wire;
    if (wire) out.push(wire);
  }
  return out;
}

/** Record a toggle with what else was active just before it. */
function trackToggle(wasOn: boolean, wire: string) {
  if (!wire) return;
  const ev: TTrackEvent = { a: wasOn ? "off" : "on", i: wire, c: activeWire() };
  track(ev);
}

const toggled = (list: string[], value: string) => {
  const set = new Set(list);
  if (set.has(value)) set.delete(value);
  else set.add(value);
  return Array.from(set);
};

function toggleDlc(dlc: string) {
  const c = controls();
  trackToggle(c.selectedDlcs.includes(dlc), index.dlcs.find((d) => d.key === dlc)?.wire ?? "");
  let selectedDlcs = toggled(c.selectedDlcs, dlc);
  // At least one DLC stays on.
  if (selectedDlcs.length === 0) selectedDlcs = [index.dlcs[0].key];
  commit({ ...state, evolutionControls: { ...c, selectedDlcs } });
}

function toggleGroup(field: TClientIndex["groupFilters"][number]["field"], key: string) {
  const c = controls();
  commit({ ...state, evolutionControls: { ...c, [field]: toggled(c[field], key) } });
}

/** Every filter and sort back to the page default; panels and settings stay. */
function resetAll() {
  const defaults = defaultState(index.dlcs.map((d) => d.key)).evolutionControls;
  commit({ ...state, evolutionControls: defaults });
}

function toggleItem(t: number) {
  const c = controls();
  const name = nameOf(t);
  const field = kindOf(t) === "p" ? "selectedPassives" : "selectedWeapons";
  trackToggle(c[field].includes(name), index.items[t][4]);
  commit({ ...state, evolutionControls: { ...c, [field]: toggled(c[field], name) } });
}

function reset(fields: ("selectedPassives" | "selectedWeapons")[]) {
  const c = { ...controls() };
  for (const field of fields) c[field] = [];
  commit({ ...state, evolutionControls: c });
}

function setStage(selectedStage: string) {
  commit({ ...state, evolutionControls: { ...controls(), selectedStage } });
}

const stagePicker = stageInput
  ? initCombobox({
      input: stageInput,
      button: $("#stage-button"),
      listbox: $("#stage-listbox"),
      onCommit: setStage,
    })
  : null;

// ── Rendering ──────────────────────────────────────────────────────────────
const setClass = (el: Element, cls: string) => {
  if (el.className !== cls) el.className = cls;
};

/**
 * Put exactly `ids` into `container`, in order, with the fewest DOM moves:
 * cards that stay put are never detached, so toggling a filter only restyles
 * the cards that actually appear or disappear.
 */
function placeCards(container: HTMLElement, ids: number[]) {
  const wanted = ids.map((id) => cardEls.get(id)!);
  const keep = new Set(wanted);
  for (const child of Array.from(container.children)) {
    if (!keep.has(child as HTMLElement)) child.remove();
  }
  let cursor = container.firstElementChild;
  for (const card of wanted) {
    if (card === cursor) {
      cursor = cursor.nextElementSibling;
    } else {
      container.insertBefore(card, cursor);
    }
  }
}

/** Selected names as item numbers; names no longer in the data are ignored. */
const toItems = (names: string[]) =>
  new Set(names.map((n) => itemNo.get(n)).filter((t): t is number => t !== undefined));

function render() {
  const c = controls();
  const selectedDlcs = new Set(c.selectedDlcs);
  const selectedPassives = toItems(c.selectedPassives);
  const selectedWeapons = toItems(c.selectedWeapons);

  // Only groups this page offers: a key dropped from the data must not empty the chart.
  const selectedGroups = index.groupFilters.map(
    (f) => new Set(groupShown(f.field) ? c[f.field].filter((key) => f.keys.includes(key)) : [])
  );

  const filterState = {
    selectedDlcs,
    selectedPassives,
    selectedWeapons,
    selectedGroups,
    sortByPassive: c.sortByPassive,
    sortByPopularity: c.sortByPopularity,
    passivesShowDerivedRecipes: state.passivesShowDerivedRecipes,
    weaponsShowDerivedRecipes: state.weaponsShowDerivedRecipes,
  };
  const { filtered, excluded } = filterEvolutions(index, filterState);
  /** Items the group filters keep in the Weapons and Passives panels (null: no group filter on). */
  const groupItems = groupVisibleItems(index, filterState);
  const matchesSearch = (id: number) =>
    !searchMatches || evoById.get(id)!.all.some((t) => searchMatches!.has(t));
  const visible = filtered.filter(matchesSearch);
  const visibleExcluded = excluded.filter(matchesSearch);

  placeCards(evosEl, visible);
  placeCards(excludedEl, visibleExcluded);
  separatorEl.hidden = visibleExcluded.length === 0;

  for (const [i, button] of dlcButtons.entries()) {
    const dlc = index.dlcs[i];
    setClass(button, dlc.cls[selectedDlcs.has(dlc.key) ? 1 : 0]);
  }
  // A saved popularity sort on a build without click data falls back to the passive sort.
  const byPopularity = c.sortByPopularity && Boolean(index.order.byPopularity);
  setClass(sortButton, index.sortCls[c.sortByPassive && !byPopularity ? 1 : 0]);
  if (popularityButton) setClass(popularityButton, index.sortCls[byPopularity ? 1 : 0]);
  for (const [i, f] of index.groupFilters.entries()) {
    const picked = selectedGroups[i];
    for (const button of groupButtons.get(f.field) ?? []) {
      const on = picked.has(button.dataset.groupToggle!);
      setClass(button, f.cls[on ? 1 : 0]);
      button.setAttribute("aria-pressed", String(on));
      if (f.searchable) {
        // Searching keeps arcanas named like the query or listing a matched item; picked ones stay.
        const key = button.dataset.groupToggle!;
        button.hidden =
          searchMatches !== null &&
          !on &&
          !searchGroups.has(key) &&
          !(index.groups[key] ?? []).some((t) => searchItemHits.has(t));
      }
    }
  }

  const inSearch = (t: number) => searchMatches === null || searchMatches.has(t);
  const inGroups = (t: number) => groupItems === null || groupItems.has(t);
  for (const button of weaponButtons) {
    const t = Number(button.dataset.t);
    const dlc = button.dataset.dlc as keyof TClientIndex["controlCls"];
    button.hidden = !selectedDlcs.has(dlc) || !inSearch(t) || !inGroups(t);
    setClass(button, index.controlCls[dlc]![selectedWeapons.has(t) ? 1 : 0]);
  }
  for (const button of passiveButtons) {
    const t = Number(button.dataset.t);
    const dlc = button.dataset.dlc as keyof TClientIndex["controlCls"];
    button.hidden = !inSearch(t) || !inGroups(t);
    setClass(button, index.controlCls[dlc]![selectedPassives.has(t) ? 1 : 0]);
  }
  orderControls(byPopularity);

  // Rows hidden in Settings; a divider shows only between two shown rows.
  for (const part of groupLineParts) {
    const field = part.dataset.groupRow as keyof typeof GROUP_SETTING | undefined;
    if (field) part.hidden = !groupShown(field);
  }
  for (const [i, part] of groupLineParts.entries()) {
    if (!("groupSep" in part.dataset)) continue;
    const before = groupLineParts.slice(0, i).some((p) => p.dataset.groupRow && !p.hidden);
    part.hidden = !before || groupLineParts[i + 1].hidden;
  }
  if (groupLine) groupLine.hidden = groupLineParts.every((p) => p.hidden);

  if (stageInput) {
    stagePickerEl!.hidden = !state.showStagePicker;
    // A stage dropped from the data falls back to none; a hidden picker shows none.
    const stage =
      state.showStagePicker && stageLists.some((l) => l.dataset.stage === c.selectedStage)
        ? c.selectedStage
        : "";
    stagePicker!.setValue(stage);
    stageClear!.hidden = stage === "";
    for (const list of stageLists) list.hidden = list.dataset.stage !== stage;
    stageItemsEl!.hidden = stage === "";
  }
  setClass(resetWeaponsButton, index.resetCls[c.selectedWeapons.length === 0 ? 1 : 0]);
  setClass(resetPassivesButton, index.resetCls[c.selectedPassives.length === 0 ? 1 : 0]);
  $("[data-count=w]").textContent = String(c.selectedWeapons.length);
  $("[data-count=p]").textContent = String(c.selectedPassives.length);

  for (const section of collapsibles) {
    const title = section.dataset.collapsible!;
    const open = state.collapsibleState[collapsibleKey(title)] ?? COLLAPSIBLE_DEFAULT_OPEN[title];
    section.toggleAttribute("data-open", open);
    setClass($("[data-action=collapse]", section), index.collapsibleCls[open ? 1 : 0]);
  }

  renderLoadout(selectedPassives, selectedWeapons);

  renderDrawer(selectedPassives, selectedWeapons);

  for (const input of settingInputs) {
    const key = input.dataset.setting!;
    input.checked = Boolean(state[key as keyof TPersisted]);
  }

  document.documentElement.classList.remove("restoring");
}

/**
 * Weapons and Passives panels in popularity order while Sort by Popularity is
 * on, else as rendered. Moves buttons only when the order changes; the reset
 * button stays first.
 */
let controlsByPopularity = false;
function orderControls(byPopularity: boolean) {
  const on = byPopularity && popularityRank !== null;
  if (on === controlsByPopularity) return;
  controlsByPopularity = on;
  for (const buttons of [weaponButtons, passiveButtons]) {
    const sorted = on
      ? [...buttons].sort(
          (a, b) =>
            (popularityRank!.get(Number(a.dataset.t)) ?? Infinity) -
            (popularityRank!.get(Number(b.dataset.t)) ?? Infinity)
        )
      : buttons;
    sorted[0]?.parentElement?.append(...sorted);
  }
}

// ── Loadout ────────────────────────────────────────────────────────────────
const loadoutKeys = new WeakMap<HTMLElement, string>();

/** Show `items` as small icons in `group`, rebuilding only when the list changed. */
function fillLoadoutGroup(group: HTMLElement, items: number[], show: boolean) {
  group.hidden = !show || items.length === 0;
  if (group.hidden) return;
  const key = items.join(",");
  if (loadoutKeys.get(group) === key) return;
  loadoutKeys.set(group, key);
  group.replaceChildren(
    ...items.map((t) => {
      const [name, icon] = index.items[t];
      const el = document.createElement("span");
      el.setAttribute("role", "listitem");
      el.title = name;
      el.className = `ico block size-4 sm:size-4.5 ${icon}`;
      el.setAttribute("aria-label", name);
      return el;
    })
  );
}

/** The selected passives plus every passive in the recipes of the selected weapons. */
function neededPassives(selectedPassives: Set<number>, selectedWeapons: Set<number>) {
  const needed = new Set(selectedPassives);
  if (selectedWeapons.size > 0) {
    const { filtered } = filterEvolutions(index, {
      selectedDlcs: new Set(controls().selectedDlcs),
      selectedPassives: new Set(),
      selectedWeapons,
      sortByPassive: false,
      passivesShowDerivedRecipes: state.passivesShowDerivedRecipes,
      weaponsShowDerivedRecipes: state.weaponsShowDerivedRecipes,
    });
    for (const id of filtered) for (const t of evoById.get(id)!.p) needed.add(t);
  }
  return needed;
}

/** Loadout groups follow the selection only; search does not change them. */
function renderLoadout(selectedPassives: Set<number>, selectedWeapons: Set<number>) {
  // Sets keep insertion order, so selected items appear in the order they were picked.
  fillLoadoutGroup(
    loadoutGroups.selectedWeapons,
    [...selectedWeapons],
    state.showSelectedWeaponsLoadout
  );
  fillLoadoutGroup(
    loadoutGroups.selectedPassives,
    [...selectedPassives],
    state.showSelectedPassivesLoadout
  );
  const needed = state.showPassivesLoadout
    ? neededPassives(selectedPassives, selectedWeapons)
    : new Set<number>();
  fillLoadoutGroup(
    loadoutGroups.allPassives,
    passiveOrder.filter((t) => needed.has(t)),
    state.showPassivesLoadout
  );
  loadoutEl.hidden =
    Object.values(loadoutGroups).every((group) => group.hidden) && (stageItemsEl?.hidden ?? true);
  for (const slot of Object.values(loadoutSlots)) {
    slot.hidden = loadoutEl.hidden || !slot.contains(loadoutEl);
  }
}

/** Below sm the loadout rides under the sticky search bar; from sm up it sits above the cards. */
const wideQuery = window.matchMedia("(min-width: 40rem)");
function placeLoadout() {
  const slot = wideQuery.matches ? loadoutSlots.wide : loadoutSlots.narrow;
  if (!slot.contains(loadoutEl)) slot.append(loadoutEl);
  for (const s of Object.values(loadoutSlots)) s.hidden = loadoutEl.hidden || s !== slot;
}
wideQuery.addEventListener("change", placeLoadout);
placeLoadout();

// ── Recipe drawer ──────────────────────────────────────────────────────────
function openDrawer(items: number[]) {
  if (!state.isRecipeDrawerEnabled) return;
  drawerItems = items.filter((t) => kindOf(t) !== "m");
  drawerGroup = null;
  drawerOpen = true;
  drawerPanel.setAttribute("aria-label", "Recipe");
  buildDrawerRows();
  // Only the drawer changed; skip re-filtering the chart.
  renderDrawer(toItems(controls().selectedPassives), toItems(controls().selectedWeapons));
}

/** Shows a tag or arcana in the drawer: a checkbox to pick it and its wiki link. */
function openGroupDrawer(button: HTMLElement) {
  if (!state.isRecipeDrawerEnabled || !drawerGroupRow) return;
  drawerItems = [];
  drawerGroup = button;
  drawerOpen = true;
  const name = button.getAttribute("aria-label")!;
  drawerPanel.setAttribute("aria-label", name);
  const row = drawerGroupRow.content.firstElementChild!.cloneNode(true) as HTMLElement;
  const [checkbox, iconEl, link] = Array.from(row.children) as HTMLElement[];
  checkbox.dataset.groupKey = button.dataset.groupToggle!;
  checkbox.dataset.groupField = button.dataset.groupField!;
  checkbox.setAttribute("aria-label", `Filter by ${name}`);
  iconEl.className = `${iconEl.className} ${button.firstElementChild!.className}`;
  (link as HTMLAnchorElement).href = button.dataset.href!;
  link.textContent = name;
  drawerList.replaceChildren(row);
}

function buildDrawerRows() {
  drawerList.replaceChildren(
    ...drawerItems.map((t) => {
      const [name, icon, href, kind] = index.items[t];
      const row = drawerRow.content.firstElementChild!.cloneNode(true) as HTMLElement;
      const [checkbox, spacer, iconEl, link, label] = Array.from(row.children) as HTMLElement[];
      const selectable = kind === "p" || kind === "w";
      if (selectable) {
        checkbox.dataset.t = String(t);
        checkbox.setAttribute("aria-label", `Filter by ${name}`);
        spacer.remove();
      } else {
        checkbox.remove();
      }
      iconEl.classList.add(icon);
      iconEl.setAttribute("aria-label", name);
      if (href) {
        (link as HTMLAnchorElement).href = href;
        link.textContent = name;
        label.remove();
      } else {
        label.textContent = name;
        link.remove();
      }
      return row;
    })
  );
}

const DRAWER_OPEN = "pointer-events-auto translate-y-0 opacity-100";
const DRAWER_CLOSED = "pointer-events-none translate-y-4 opacity-0";

function renderDrawer(selectedPassives: Set<number>, selectedWeapons: Set<number>) {
  drawerEl.hidden = !state.isRecipeDrawerEnabled || (drawerItems.length === 0 && !drawerGroup);
  if (drawerEl.hidden) return;
  drawerPanel.classList.remove(...(drawerOpen ? DRAWER_CLOSED : DRAWER_OPEN).split(" "));
  drawerPanel.classList.add(...(drawerOpen ? DRAWER_OPEN : DRAWER_CLOSED).split(" "));
  drawerPanel.setAttribute("aria-hidden", String(!drawerOpen));
  for (const checkbox of $$<HTMLInputElement>("input[data-group-key]", drawerList)) {
    checkbox.checked = drawerGroup?.getAttribute("aria-pressed") === "true";
  }
  for (const checkbox of $$<HTMLInputElement>("input[data-t]", drawerList)) {
    const t = Number(checkbox.dataset.t);
    checkbox.checked = kindOf(t) === "p" ? selectedPassives.has(t) : selectedWeapons.has(t);
  }
}

// ── Settings ───────────────────────────────────────────────────────────────
const SETTINGS_SEEN_KEY = "settings-widget-highlight-dismissed";
const SETTINGS_BUTTON =
  "flex items-center justify-center rounded-full border bg-primary-800/20 p-3 backdrop-blur-xs transition-colors duration-200 cursor-pointer";
const SETTINGS_DEFAULT =
  "border-primary-400/80 text-primary-400/80 hover:border-primary-400 hover:text-primary-400";
const SETTINGS_HIGHLIGHT =
  "border-amber-400 text-amber-100 ring-4 ring-amber-400/40 hover:border-amber-300 hover:text-white";

function setSettingsHighlight(on: boolean) {
  settingsPing.hidden = !on;
  setClass(settingsToggle, `${SETTINGS_BUTTON} ${on ? SETTINGS_HIGHLIGHT : SETTINGS_DEFAULT}`);
}

function openSettings() {
  settingsModal.hidden = false;
  settingsToggle.setAttribute("aria-expanded", "true");
  settingsToggle.setAttribute("aria-controls", "settings-modal");
  setSettingsHighlight(false);
  try {
    window.localStorage.setItem(SETTINGS_SEEN_KEY, "dismissed");
  } catch {
    // Best effort only.
  }
}

function closeSettings() {
  settingsModal.hidden = true;
  settingsToggle.setAttribute("aria-expanded", "false");
  settingsToggle.removeAttribute("aria-controls");
}

function applySetting(key: string, value: boolean) {
  if (!Object.hasOwn(DEFAULT_SETTINGS, key)) return;
  const settings = { ...loadSettings(state), [key]: value };
  saveSettings(settings);
  if (!settings.isRecipeDrawerEnabled) drawerOpen = false;
  state = { ...state, ...settings };
  // Search hits on arcana names depend on whether the arcanas are shown.
  if (searchInput.value.trim()) return void runSearch();
  render();
}

// ── Search ─────────────────────────────────────────────────────────────────
let fuse: InstanceType<FuseCtor> | null = null;
let fuseLoading: Promise<void> | null = null;

/** Fuse is only fetched once someone actually searches. */
function loadFuse(): Promise<void> {
  fuseLoading ??= import("fuse.js").then(({ default: Fuse }) => {
    const arcanaDocs = index.groupFilters
      .filter((f) => f.searchable)
      .flatMap((f) => groupButtons.get(f.field) ?? [])
      .map((button) => ({ name: button.getAttribute("aria-label")!, g: button.dataset.groupToggle! }));
    fuse = new Fuse<{ name: string; t?: number; g?: string }>(
      [...index.items.map((item, t) => ({ name: item[0], t })), ...arcanaDocs],
      { keys: ["name"], threshold: 0.3, ignoreLocation: true, minMatchCharLength: 2 }
    );
  });
  return fuseLoading;
}

async function runSearch() {
  const query = searchInput.value;
  searchClear.hidden = query === "";
  const trimmed = query.trim();
  if (!trimmed) {
    searchMatches = null;
    render();
    return;
  }
  await loadFuse();
  if (searchInput.value !== query) return; // a newer keystroke owns the render
  const hits = fuse!.search(trimmed).map((r) => r.item as { t?: number; g?: string });
  // Arcana names only count while the arcanas are shown.
  searchGroups = new Set(
    state.showArcanas ? hits.flatMap((hit) => (hit.g === undefined ? [] : [hit.g])) : []
  );
  searchItemHits = new Set(hits.flatMap((hit) => (hit.t === undefined ? [] : [hit.t])));
  // An arcana found by name brings its items, so its recipes show too.
  searchMatches = new Set([
    ...searchItemHits,
    ...[...searchGroups].flatMap((g) => index.groups[g] ?? []),
  ]);
  render();
}

// ── Events ─────────────────────────────────────────────────────────────────
function runAction(action: string, el: HTMLElement) {
  const c = controls();
  switch (action) {
    case "sort":
      return commit({
        ...state,
        evolutionControls: { ...c, sortByPassive: !c.sortByPassive, sortByPopularity: false },
      });
    case "sort-popularity":
      return commit({
        ...state,
        evolutionControls: { ...c, sortByPopularity: !c.sortByPopularity, sortByPassive: false },
      });
    case "collapse": {
      const title = el.closest<HTMLElement>("[data-collapsible]")!.dataset.collapsible!;
      const key = collapsibleKey(title);
      const open = state.collapsibleState[key] ?? COLLAPSIBLE_DEFAULT_OPEN[title];
      return commit({ ...state, collapsibleState: { ...state.collapsibleState, [key]: !open } });
    }
    case "reset-w":
      return reset(["selectedWeapons"]);
    case "reset-p":
      return reset(["selectedPassives"]);
    case "reset-all":
      // Snapshot what was active right before wiping: a candidate "completed
      // build" the visitor assembled, then cleared to start another.
      track({ a: "reset", c: activeWire() });
      return resetAll();
    case "close-drawer":
      drawerOpen = false;
      return render();
    case "open-settings":
      return openSettings();
    case "close-settings":
      return closeSettings();
  }
}

document.addEventListener("click", (e) => {
  const target = e.target as Element;
  if (target === settingsModal) return closeSettings();

  const actionEl = target.closest<HTMLElement>("[data-action]");
  if (actionEl) return runAction(actionEl.dataset.action!, actionEl);

  const dlcButton = target.closest<HTMLElement>("[data-dlc-toggle]");
  if (dlcButton) return toggleDlc(dlcButton.dataset.dlcToggle!);

  const groupButton = target.closest<HTMLElement>("[data-group-toggle]");
  if (groupButton) {
    const field = groupButton.dataset.groupField as TClientIndex["groupFilters"][number]["field"];
    openGroupDrawer(groupButton);
    return toggleGroup(field, groupButton.dataset.groupToggle!);
  }

  if (stageClear && target.closest("#stage-clear")) return setStage("");

  const control = target.closest<HTMLElement>("[data-controls] [data-t]");
  if (control) {
    const t = Number(control.dataset.t);
    openDrawer([t]);
    return toggleItem(t);
  }

  const card = target.closest<HTMLElement>("#evos [data-id], #evos-excluded [data-id]");
  if (card) {
    openDrawer(itemsInCard(card));
    track({ a: "evo", i: `e${card.dataset.id}`, c: activeWire() });
  }
});

/** Items in card order, duplicates kept, as the drawer lists them. */
const itemsInCard = (card: HTMLElement) => $$("[data-t]", card).map((el) => Number(el.dataset.t));

document.addEventListener("change", (e) => {
  const input = e.target as HTMLInputElement;
  if (input.dataset.setting) return applySetting(input.dataset.setting, input.checked);
  if (input.closest("#drawer") && input.dataset.t) toggleItem(Number(input.dataset.t));
  if (input.closest("#drawer") && input.dataset.groupKey) {
    const field = input.dataset.groupField as TClientIndex["groupFilters"][number]["field"];
    toggleGroup(field, input.dataset.groupKey);
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !settingsModal.hidden) closeSettings();
});

window.addEventListener("storage", (event) => {
  if (event.key !== SETTINGS_STORAGE_KEY && event.key !== null) return;
  state = { ...state, ...loadSettings() };
  if (!state.isRecipeDrawerEnabled) drawerOpen = false;
  render();
});

searchInput.addEventListener("input", runSearch);
searchInput.addEventListener("focus", () => void loadFuse(), { once: true });
searchClear.addEventListener("click", () => {
  searchInput.value = "";
  void runSearch();
});

initTooltip(
  "[data-tip], #evos [data-t], #evos-excluded [data-t], [data-controls] [data-t]",
  (trigger) => {
    if (trigger.dataset.tip) return { text: trigger.dataset.tip, size: "xs" };
    const [name, , href] = index.items[Number(trigger.dataset.t)];
    return { text: name, href: href || undefined };
  }
);

let settingsSeen = false;
try {
  settingsSeen = window.localStorage.getItem(SETTINGS_SEEN_KEY) === "dismissed";
} catch {
  settingsSeen = false;
}
setSettingsHighlight(!settingsSeen);

render();
// A search typed before this script ran (or restored by the browser) still applies.
if (searchInput.value) void runSearch();
