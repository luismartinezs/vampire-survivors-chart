import { describe, expect, it } from "vitest";
import { itemTags, stages } from "@/data/game-data";
import { passives } from "@/data/passives";
import { weapons } from "@/data/weapons";
import { VS_DLCS } from "@/data/game-order";

const known = new Set([...Object.keys(weapons), ...Object.keys(passives)]);

describe("game data", () => {
  it("tags only chart items, with the three damage tags", () => {
    for (const [key, tags] of Object.entries(itemTags)) {
      expect(known.has(key), key).toBe(true);
      for (const tag of tags) expect(["FIRE", "BLOOD", "HELL"]).toContain(tag);
    }
    expect(itemTags.hellfire).toEqual(["FIRE", "HELL"]);
  });

  it("lists stages with chart items only", () => {
    expect(stages.length).toBeGreaterThan(0);
    for (const stage of stages) {
      expect(VS_DLCS).toContain(stage.dlc);
      expect(stage.items.length, stage.name).toBeGreaterThan(0);
      for (const item of [...stage.items.map((i) => i.key), ...stage.yellowSign]) {
        expect(known.has(item), `${stage.name}: ${item}`).toBe(true);
      }
      for (const item of stage.items) {
        expect(item.guaranteed).toBeLessThanOrEqual(item.count);
        if (item.dlc) expect(VS_DLCS).toContain(item.dlc);
      }
    }
  });

  it("matches the wiki's Mad Forest list", () => {
    const forest = stages.find((s) => s.key === "FOREST")!;
    expect(forest.items.map((i) => i.key).sort()).toEqual(
      ["clover", "hollowHeart", "pummarola", "skull_o_maniac", "spinach"].sort()
    );
    expect(forest.items.find((i) => i.key === "spinach")).toMatchObject({ count: 4, guaranteed: 1 });
  });
});
