import { describe, expect, it } from "vitest";
import { arcanas, itemTags, stages } from "@/data/game-data";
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
      expect(stage.items.length + stage.yellowSign.length, stage.name).toBeGreaterThan(0);
      for (const item of [...stage.items.map((i) => i.key), ...stage.yellowSign]) {
        expect(known.has(item), `${stage.name}: ${item}`).toBe(true);
      }
      for (const item of stage.items) {
        expect(item.guaranteed).toBeLessThanOrEqual(item.count);
        if (item.dlc) expect(VS_DLCS).toContain(item.dlc);
      }
    }
  });

  it("lists the Yellow Sign items on the tiled stages without a map", () => {
    for (const key of ["MOLISE", "GREENACRES", "BONEZONE"]) {
      const stage = stages.find((s) => s.key === key)!;
      expect(stage.items).toEqual([]);
      expect(stage.yellowSign.sort()).toEqual(
        ["goldRing", "metaglio_left", "metaglio_right", "silver_ring"].sort()
      );
    }
  });

  it("adds the items the game spawns in code (levers, shops, bosses)", () => {
    const stage = (key: string) => stages.find((s) => s.key === key)!;
    expect(stage("BATCOUNTRY").items).toEqual([
      expect.objectContaining({ key: "goldRing", count: 9, how: expect.any(String) }),
    ]);
    expect(stage("LABORRATORY").items.map((i) => i.key)).toContain("santa_javelin");
    expect(stage("EX_LYCAEUM").items.map((i) => i.key)).toContain("emptyTome");
    expect(stage("EX_SCUTUM").yellowSign).toHaveLength(4);
    expect(stage("LEM_CHAMBER").items.map((i) => i.key)).toEqual(["outerSaboteur"]);
  });

  it("lists each arcana's chart items, arcanas and darkanas", () => {
    expect(arcanas.find((a) => a.id === 4)).toMatchObject({ dark: false, items: ["tiragisu"] });
    expect(arcanas.some((a) => a.dark)).toBe(true);
    for (const arcana of arcanas) {
      expect(arcana.items.length, arcana.name).toBeGreaterThan(0);
      for (const item of arcana.items) expect(known.has(item), `${arcana.name}: ${item}`).toBe(true);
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
