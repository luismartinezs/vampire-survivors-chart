/**
 * The stage picker's view model: for each stage, the chart items found there
 * (data/vs-stages.json, data/warhammer.json: its map, plus the few the game
 * spawns in code) as small
 * icons with a count and a tooltip.
 */

import type { TStage, TStageItem } from "@/data/game-data";
import type { TItem } from "@/data/types";
import { DLC_LABELS } from "@/lib/dlc";

type TStageIcon = { icon: string; name: string; count: number; tip: string };

export type TStageView = {
  /** Combobox options, in the game's stage order: name plus a DLC note. */
  options: { key: string; name: string; dlc: string }[];
  /** Each stage's items as two loadout-style blocks. Yellow Sign items join the passives. */
  stages: { key: string; name: string; weapons: TStageIcon[]; passives: TStageIcon[] }[];
};

/** "4 on the map: 1 always there, 3 may spawn", plus any condition. */
export function stageItemTip(name: string, item: TStageItem): string {
  const parts: string[] = [];
  const chance = item.guaranteed === undefined ? 0 : item.count - item.guaranteed;
  if (item.count > 1 || chance > 0) {
    const where = `${item.count} on the map`;
    if (chance === 0) parts.push(where);
    else if (item.guaranteed === 0) parts.push(item.count > 1 ? `${where}, each may spawn` : "may spawn");
    else parts.push(`${where}: ${item.guaranteed} always there, ${chance} may spawn`);
  }
  if (item.dlc) parts.push(`needs ${DLC_LABELS[item.dlc].full}`);
  if (item.relic) parts.push(`needs the ${item.relic} relic`);
  if (item.collection) parts.push("only once unlocked");
  if (item.how) parts.push(item.how);
  return parts.length ? `${name}: ${parts.join("; ")}` : name;
}

export function buildStageView(stages: TStage[], itemByKey: (key: string) => TItem): TStageView {
  const icon = (key: string, count: number, tip: (name: string) => string) => {
    const { name, image } = itemByKey(key);
    return { icon: image, name, count, tip: tip(name) };
  };
  const isPassive = (key: string) => itemByKey(key).type === "passive";
  return {
    options: stages.map((stage) => ({
      key: stage.key,
      name: stage.name,
      dlc: stage.dlc ? DLC_LABELS[stage.dlc].full : "",
    })),
    stages: stages.map((stage) => {
      const placed = stage.items.map((item) => ({
        passive: isPassive(item.key),
        view: icon(item.key, item.count, (name) => stageItemTip(name, item)),
      }));
      return {
        key: stage.key,
        name: stage.name,
        weapons: placed.filter((p) => !p.passive).map((p) => p.view),
        passives: [
          ...placed.filter((p) => p.passive).map((p) => p.view),
          ...stage.yellowSign.map((key) =>
            icon(key, 1, (name) => `${name}: needs the Yellow Sign relic`)
          ),
        ],
      };
    }),
  };
}
