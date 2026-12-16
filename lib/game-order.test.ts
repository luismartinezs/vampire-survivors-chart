import { describe, expect, it } from "vitest";
import { evolutions } from "@/data/evolutions";
import { missingGameOrder } from "@/data/game-order";
import { passives } from "@/data/passives";
import { weapons } from "@/data/weapons";

describe("game order", () => {
  it("places every Vampire Survivors weapon and passive", () => {
    // Fails after adding an item: re-run scripts/engineering/extract-vs-order.py.
    expect(missingGameOrder(weapons)).toEqual([]);
    expect(missingGameOrder(passives)).toEqual([]);
  });

  it("follows the game's weapon table", () => {
    const keys = Object.keys(weapons);
    // Each base weapon is followed by its evolution.
    expect(keys.slice(0, 4)).toEqual(["whip", "bloodyTear", "magicWand", "holyWand"]);
    const after = (key: string) => keys[keys.indexOf(key) + 1];
    expect(after("garneton")).toBe("carnagonHeart");
    expect(after("martHello")).toBe("hammerDah");
  });

  it("keeps the DLC blocks and every evolution", () => {
    const blocks = evolutions.map((e) => e.dlc).filter((d, i, all) => d !== all[i - 1]);
    expect(blocks).toEqual(["base", "lotm", "lotbm", "todf", "em", "og", "otc", "ed", "ante"]);
    expect(new Set(evolutions.map((e) => e.id)).size).toBe(evolutions.length);
  });
});
