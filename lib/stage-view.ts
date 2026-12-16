/**
 * The stage picker's view model: for each stage, the chart items placed on its
 * map (data/vs-stages.json) as small icons with a count and a tooltip.
 */

import type { TStage, TStageItem } from "@/data/game-data";
import type { TItem } from "@/data/types";
import { DLC_LABELS } from "@/lib/dlc";

export type TStageView = {
  /** DLC groups for the <select>, in the game's DLC order. */
  groups: { label: string; stages: { key: string; name: string }[] }[];
  stages: {
    key: string;
    name: string;
    items: { icon: string; name: string; count: number; tip: string }[];
    yellowSign: { icon: string; name: string }[];
  }[];
};

/** "4 on the map: 1 always there, 3 may spawn", plus any condition. */
export function stageItemTip(name: string, item: TStageItem): string {
  const parts: string[] = [];
  const chance = item.count - item.guaranteed;
  if (item.count > 1 || chance > 0) {
    const where = `${item.count} on the map`;
    if (chance === 0) parts.push(where);
    else if (item.guaranteed === 0) parts.push(item.count > 1 ? `${where}, each may spawn` : "may spawn");
    else parts.push(`${where}: ${item.guaranteed} always there, ${chance} may spawn`);
  }
  if (item.dlc) parts.push(`needs ${DLC_LABELS[item.dlc].full}`);
  if (item.relic) parts.push(`needs the ${item.relic} relic`);
  if (item.collection) parts.push("only once unlocked");
  return parts.length ? `${name}: ${parts.join("; ")}` : name;
}

export function buildStageView(stages: TStage[], itemByKey: (key: string) => TItem): TStageView {
  const groups: TStageView["groups"] = [];
  for (const stage of stages) {
    const label = DLC_LABELS[stage.dlc].full;
    let group = groups.find((g) => g.label === label);
    if (!group) groups.push((group = { label, stages: [] }));
    group.stages.push({ key: stage.key, name: stage.name });
  }
  return {
    groups,
    stages: stages.map((stage) => ({
      key: stage.key,
      name: stage.name,
      items: stage.items.map((item) => {
        const { name, image } = itemByKey(item.key);
        return { icon: image, name, count: item.count, tip: stageItemTip(name, item) };
      }),
      yellowSign: stage.yellowSign.map((key) => {
        const { name, image } = itemByKey(key);
        return { icon: image, name };
      }),
    })),
  };
}
