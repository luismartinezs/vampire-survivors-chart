# Updating the Warhammer Survivors charts from a new game build

The `/warhammersurvivors/40k` and `/warhammersurvivors/ageofsigmar` charts were first built on 2026-10-14
from the Steam demo, then updated on 2026-11-10 from the **full release**
(Unity 6000.0.74f1, IL2CPP): 19 evolutions for 40K, 18 for AoS, plus Nuln Oil →
Mordant Earth and D6 Dice → Sustained Fire Dice on both pages. Free Update 1
(2026-12-09, codename `WS_BRONCOS`) added 2 recipes to 40K and 3 to AoS. This guide gets
a new build (patch or DLC) into the charts in about 15 minutes.

## TL;DR

```bash
# 1. Extract (≈1 min). Rewrites data/warhammer.json, styles/warhammer/items.css, site/static/logos/*.webp
uv run --no-project --with UnityPy==1.25.4 --with Pillow \
  scripts/engineering/extract-warhammer.py \
  "$HOME/.local/share/Steam/steamapps/common/Warhammer Survivors"

# 2. Review what changed (new recipes, filter values, cards, stage items)
git diff --stat data/warhammer.json styles/warhammer/
git diff data/warhammer.json | grep '^[+-]' | grep -v '"image"' | head -80

# 3. Verify
./node_modules/.bin/tsc --noEmit && ./node_modules/.bin/vitest run
./node_modules/.bin/tsx scripts/build.ts --dev && ./node_modules/.bin/tsx scripts/preview.ts
```

Then open `/warhammersurvivors/40k` and `/warhammersurvivors/ageofsigmar` and compare them with the in-game
collection screens (see "Verify against the game" below).

Needs `uv` and `cwebp` (`sudo apt install webp`). UnityPy is pinned and pulled
by `uv` on the fly; it is not a project dependency. No AssetRipper or
VampireUnpacker needed: the data is not encrypted or bundled away.

## Where the game keeps things

All under `<game>/WarhammerSurvivors_Data/resources.assets`:

| What | Unity object | Notes |
|---|---|---|
| Weapons, passives, evolutions | TextAsset `WEAPON_DATA` | Same shape as Vampire Survivors. JSON with `//` comments and trailing commas |
| Characters (starting weapons) | TextAsset `CHARACTER_DATA` | Explains gift evolutions (e.g. Frag Grenade is Legend of Catachan's) |
| Universes | TextAsset `SILO_DATA` | `WH_40K`, `WH_AOS`. A DLC universe would add a key here |
| Item icons | Sprites in atlases `40K_Items`, `AOS_Items`, `WS_Items` | 16–22 px pixel art. Sprite name = `frameName` without `.png` |
| Content update data | TextAssets `weaponData_<codename>`, `itemData_<codename>`, `characterData_<codename>` | Same shape as the base tables. The extractor merges every `weaponData_*` / `itemData_*` after the base ones |
| Content update icons | Atlases `40K_Items_<Codename>`, `AOS_Items_<Codename>` in `StreamingAssets/aa/StandaloneWindows64/*_items_*.bundle` | Not in `resources.assets`. The extractor loads every `*_items_*` bundle, in a separate UnityPy environment (loading both in one breaks the `resources.assets.resS` lookup) |
| Header emblems | Sprite `Element_Decal_1_Trimmed` in `40K_UI_New` / `AOS_UI_New` | White silhouettes; the header tints them with a CSS mask |

Apart from the content update item atlases above, `StreamingAssets/aa/*.bundle`
(Addressables) holds audio, fonts, tilemaps, VFX and characters. The chart needs nothing else from there.

In `WEAPON_DATA`, each item maps to a list of levels; level 1 carries the identity:

- `evoInto`: result weapon id. `evoSynergy` / the result's `requires`: passives needed
- `silos`: which universe(s) the item is in
- `isEvolution`: the item is an evolved weapon. `isGiftEvo`: gift evolution (base weapon is a character's starting weapon)
- `requiresMax` on the result: those passives must be at max level (gold badge on the chart). Bladed Vortex spells `requires` as `Requires`
- `hasUniqueRequirements` on the result: the condition is in game code, not the data. The extractor writes the recipe with no passive and `trigger: "special"` (Long-Fusil: the Fusilier morphs at level 60 once the Amberbone relic is found)
- `addEvolvedWeapon` (Archeotech, Exotic Weaponry): weapon pickers that can turn into their evolved picker when an evolution chest opens. Not a base weapon and its evolution, so the extractor leaves them out
- Recipes with a `trigger` draw as `weapon ⇒ result`, and each needs a legend line in `TRIGGER_NOTES` in `data/warhammer.ts` (the build fails without one). Legend icons that are in no recipe (Amberbone, from `ITEM_DATA`) go in `LEGEND_ICONS` in the extractor
- `hidden` / `placeholder`: not in the level-up pool / unfinished. In the full release `placeholder` is stale (set on shipped items like Executioner Shotgun), so the extractor ignores it. `alwaysHidden` + `isSpecialOnly`: internal sub-weapons (explosions, damage zones), never shown
- The `*_UnlockAll_StandardEvolution` entries in `ACHIEVEMENT_DATA` list each universe's standard evolution results: a quick cross-check of the printed recipes (gift evolutions are not in it)

## What the extractor does

`scripts/engineering/extract-warhammer.py`:

1. Reads `WEAPON_DATA`. Keeps every weapon with an `evoInto`, its passives and its result. Nothing else
2. Writes `data/warhammer.json` (`items` by game id, `evolutions` as weapon + passives → result). `data/warhammer.ts` turns it into one chart per universe. Items in both universes (Nuln Oil, passives) appear on each page as that universe's own; the universes are treated as separate games on purpose
3. Exports each used item's sprite (choosing the right atlas when a name repeats) → lossless WebP → `.icon-ws-<id>` classes in `styles/warhammer/items.css`
4. Exports the two emblems to `site/static/logos/`
5. Adds the filter data to `data/warhammer.json`: each chart weapon's damage types and status effects, with their icons (damage types: a frame of the type's hit effect in `WS_VFX`; statuses: `WS_StatusIcons`); the Tarot / Celestial Arcana cards, with the items their in-game text names; and the chart items on each stage's map (`STAGE_MAPS` says which bundle; a new stage needs an entry). What each of these is in the game files, and the rules for where the files contradict themselves (stale card lists, `chance` 0, Healing as both damage type and status), is in `context/engineering/warhammer-survivors-game-data.md`. Read it before changing any of them
6. Prints every recipe as `[universe] Weapon + Passive = Result` for review, then each stage's item count (and chance-0 items left out), each card's items (and stale `weapons` entries dropped), each damage type's icon frame, and each universe's damage types, status effects and cards. Compare that output with the previous run's (or `git diff data/warhammer.json`): that is the update's effect

Nothing else needs touching for new evolutions within the two existing
universes: pages, filters, search and icons all follow from the JSON.

## Things that may need a code change

Check each of these against the printed recipe list:

| Situation | Symptom | Fix |
|---|---|---|
| Item with no `name` in the data | Name shows as a game id, e.g. `WS_40K_...` | Add it to `NAME_OVERRIDES` in the extractor. The demo needed this for the Frag Grenade |
| Data `name` differs from what the game shows | e.g. `Runic War Iron` in the data, `War-Iron` in game | The English names are in the localization table in `resources.assets` (`weaponLang/{<id>}name`, followed by the English string). Add new items' names to `NAME_OVERRIDES`. Several older items differ too (Lorai Fog / Nebulous Sea-Fog, Boot / Sabaton); they are left as they are until Luis decides |
| New update tables (new codename) | Recipes missing | Works as is if they follow the `weaponData_<codename>` naming. The extractor prints `tables: ...`: check the new one is listed |
| Evolution needs a **max-level** passive | | Works as is (`max` in the JSON → `tags: ["max"]`) |
| Evolved weapon evolves again (Uskavar → Ghal Maraz) | | Works as is: two recipes, the second starts from the first's result |
| New recipe with no passive (`trigger` set) | Build fails: `no legend note for ...` | Find the condition in the game's text (item descriptions in `ITEM_DATA`, `SECRET_DATA`; a fan site can tell you where to look, the game text is the source) and add a line to `TRIGGER_NOTES` |
| Unparseable `WEAPON_DATA` | `JSONDecodeError` | The game's JSON has `//` comments, also after values. `load_lenient_json` strips them outside strings; extend it for any new syntax |
| **Union** (two weapons merge) | Result's `requires` lists a weapon id | Works as is (rendered `A + B = C`). Check how the item renders: anything without a `Passive_` frame counts as a weapon |
| Evolution needs two passives | | Works as is |
| New **universe/DLC silo** (new key in `SILO_DATA`) | Its items are dropped | Add it to `SILOS` and `LOGOS` in the extractor; add `data/constants.ts` key, `TDlc`, `DLC_LABELS` + palette in `lib/dlc.ts`, a chart in `lib/charts.ts`, `site/content/<page>.md` (copy an existing one), a `[data-theme]` block in `styles/site.css`, and the link in `partials/header.html` + `footer.html` + `sitemap.xml` |
| A recipe's sprite is missing | Extractor exits with `sprite X not found` | The `frameName` doesn't match a sprite (case is already ignored: `W_BraceOfPistols` is `W_BraceofPistols`). Search the names (snippet below) and special-case it |
| UnityPy can't read the files | Parse error on load | Game moved to a newer Unity. Bump the UnityPy pin |
| New damage type or status effect on a weapon | It shows up in the filter row on its own | Nothing, unless its icon is missing: the extractor exits (`status icon X not found`) or prints `icon none` for a damage type. Look for the sprite (snippet below, search case-insensitively in full names) |
| New arcana card | It shows up if its text names chart items | If a `{[STAT]}` token has no `WS_<STAT>` passive, add it to `STAT_PASSIVE`; `smart_text` exits on a token with no name |
| New stage | Not in the stage picker | Add its key → `levels_assets_<name>` bundle to `STAGE_MAPS` (the bundles are `StreamingAssets/aa/StandaloneWindows64/levels_assets_*.bundle`) |

## Verify against the game

The collection screen (per universe) lists weapons and passives in
`WEAPON_DATA` order, with `?` for undiscovered ones. Count them:

- **Weapons in the collection** = items in the universe's silo, not `alwaysHidden`
- **Passives in the collection** = passives not `hidden`

Every weapon in the collection should be in the chart unless it has no
`evoInto` or `addEvolvedWeapon` and is no other weapon's result. In the full
release those are the hidden sub-weapons (K9 Retaliation, Pask/Vahl Squish). Passives that feed
no evolution are left out on purpose, like on the Vampire Survivors page.

This prints what the collection should contain, per universe:

```bash
python3 - <<'EOF'
import json, re, sys
s = open(sys.argv[1] if len(sys.argv) > 1 else "/tmp/WEAPON_DATA", encoding="utf-8-sig").read()
s = re.sub(r'("(?:\\.|[^"\\])*")|//[^\n]*', lambda m: m.group(1) or "", s); s = re.sub(r",(\s*[}\]])", r"\1", s)
for gid, levels in json.loads(s).items():
    e = levels[0]
    if e.get("alwaysHidden"): continue
    print(f"{'/'.join(e.get('silos') or []):14} {gid:42} {e.get('name')!s:26} evoInto={e.get('evoInto')} needs={e.get('evoSynergy')} hidden={e.get('hidden')}")
EOF
```

## Poking around a new build

When something doesn't line up, dump the raw data and list sprite names
(scratch directory, not the repo):

```bash
uv run --no-project --with UnityPy==1.25.4 python - "$GAME/WarhammerSurvivors_Data/resources.assets" <<'EOF'
import sys, UnityPy
env = UnityPy.load(sys.argv[1])
for obj in env.objects:
    if obj.type.name == "TextAsset":
        d = obj.read(); data = d.m_Script
        open(f"/tmp/{d.m_Name}", "wb").write(data.encode("utf-8", "surrogateescape") if isinstance(data, str) else data)
    elif obj.type.name == "Sprite" and obj.peek_name().startswith(("W_", "Passive_")):
        print(obj.peek_name())
EOF
```

This writes every TextAsset (`WEAPON_DATA`, `CHARACTER_DATA`, ...) to `/tmp`
and prints the weapon and passive sprite names. Relic sprites are `Relic_*`,
in the same atlases.

## After shipping

- Update `lib/charts.test.ts` if the sample recipes it checks change
- Regenerate the social preview images (`site/static/og/*.png`) from the new charts: `python3 scripts/engineering/og-warhammer.py` after a build
- Update the memory note `warhammer-survivors-charts`, and `context/engineering/warhammer-survivors-game-data.md` if a rule or count there changed
- Deploying is pushing to `main` (GitHub Actions runs `./deploy`): only with Luis's go-ahead
