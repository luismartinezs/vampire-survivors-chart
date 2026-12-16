import { describe, expect, it } from "vitest";
import { stageItemTip } from "@/lib/stage-view";

describe("stageItemTip", () => {
  it("names a single guaranteed item plainly", () => {
    expect(stageItemTip("Spinach", { key: "spinach", count: 1, guaranteed: 1 })).toBe("Spinach");
  });
  it("splits guaranteed and chance spots", () => {
    expect(stageItemTip("Spinach", { key: "spinach", count: 4, guaranteed: 1 })).toBe(
      "Spinach: 4 on the map: 1 always there, 3 may spawn"
    );
    expect(stageItemTip("Knife", { key: "knife", count: 1, guaranteed: 0 })).toBe("Knife: may spawn");
  });
  it("adds DLC and unlock conditions", () => {
    expect(
      stageItemTip("108 Responsive Prayers", {
        key: "responsivePrayers108",
        count: 1,
        guaranteed: 1,
        dlc: "lotbm",
        collection: true,
      })
    ).toBe("108 Responsive Prayers: needs Legacy of the Bloodmoon; only once unlocked");
    expect(
      stageItemTip("Epi Head", { key: "epiHead", count: 1, guaranteed: 1, relic: "Serpent Gate" })
    ).toBe("Epi Head: needs the Serpent Gate relic");
  });
});
