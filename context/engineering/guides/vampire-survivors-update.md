# Updating the Vampire Survivors chart from a new game build

For a patch that adds weapons, passives or evolutions, or a new DLC. The chart
at `/` is written by hand in `data/*.ts`; the game files tell you what is new,
supply the icons, and give the order, damage tags, stage items and arcana lists.
The Warhammer charts have their own guide (`warhammer-survivors-update.md`).

Source of truth is the game files, not the wiki: names come from the game's
English text, icons from the game's sprites. Use the wiki only to understand a
mechanic the files don't spell out.

Tools: `uv` (pulls the pinned UnityPy), `bun`, `cwebp` and ImageMagick
(`sudo apt install webp imagemagick`), Pillow (via `uv --with Pillow`). Game:
Steam install at `$HOME/.local/share/Steam/steamapps/common/Vampire Survivors`
(Steam updates it; check `steamapps/appmanifest_1794680.acf` `buildid` if unsure).

## TL;DR

```bash
GAME="$HOME/.local/share/Steam/steamapps/common/Vampire Survivors"

# 1. What's new: the extractor prints "game evolutions not on the chart"
uv run --no-project --with UnityPy==1.25.4 scripts/engineering/extract-vs-data.py "$GAME"

# 2. Icons for the new items, straight from the game (sprite names are in the report)
uv run --no-project --with UnityPy==1.25.4 --with Pillow scripts/engineering/export-sprites.py \
  "$GAME" "$SCRATCH/icons/weapons" ex_cannon1=Garneton
./scripts/engineering/convert-to-webp.sh "$SCRATCH/icons/weapons"      # trims empty borders
./scripts/engineering/gen-icons-webp.sh "$SCRATCH/icons/weapons" "$SCRATCH/weapons.css"
#    append the classes to the right styles/<dlc>/*.css

# 3. Add the items and recipes to data/weapons.ts, data/passives.ts, data/ids.ts, data/evolutions.ts

# 4. Re-run step 1 until the report says 0, then verify
./node_modules/.bin/tsc --noEmit -p . && ./node_modules/.bin/vitest run
./node_modules/.bin/tsx scripts/build.ts --dev && ./node_modules/.bin/tsx scripts/preview.ts
```

`$SCRATCH` is any scratch folder outside the repo. Commit when it builds;
pushing to `main` deploys (GitHub Actions runs `./deploy`), so push only with
Luis's go-ahead.

## 1. Find what's new

`extract-vs-data.py` reads every weapon table (`WEAPON_DATA` in
`resources.assets`, plus `weaponData_<codename>` per DLC in
`StreamingAssets/aa/<platform>/<codename>_persistent_assets_all.bundle`) and
matches each chart record to a game id by its English name. It then prints:

```
game evolutions not on the chart: 2
  WEAPON_DATA: Garneton [EX_CANNON1, sprite ex_cannon1 in tps_lossless_icons] + max Spinach [POWER, sprite Leaf in tps_lossless_icons] = Carnagon Heart [EX_CANNON2, ...]; not on the chart: EX_CANNON1, EX_CANNON2
```

Each line is one recipe: the base weapon, what it needs (`max` = at max level,
from the result's `requiresMax`), the result, each with its game id and sprite,
and which of those ids the chart lacks. That is the to-do list. It never fails
the run: an entry can be one the chart leaves out on purpose (check its
`hidden` / `contentGroup` in the table if a line looks odd).

Not in the report, check by hand:

- **New passives that feed no evolution**: the chart lists only passives used in
  a recipe, so nothing to do.
- **Recipes without `evoInto`** (chained evolutions like Bracelet ⇒ Bi-Bracelet
  ⇒ Tri-Bracelet, unions, "evolve N times" triggers): these are written with
  `⇒` and sometimes a `//` note on the id (see `data/evolutions.ts` id 23, 141).
  The game's patch notes or the wiki tell you they exist; the tables have the items.
- **Renamed items**: the extractor exits with `unmatched chart items`. Rename the
  chart record's `name` to the game's English name, or pin the id in `OVERRIDES`.

The tables are JSON with comments; to read one whole, dump it with the snippet
in `warhammer-survivors-update.md` ("Poking around a new build"); the same code
works on this game.

## 2. Icons

New icons come from the game's sprites, at native size (the site renders them
pixelated). The report prints each item's sprite (`frameName` without `.png`)
and atlas. `export-sprites.py` saves them as PNG under the name you give
(`<sprite>=<FileName>`); that name becomes the class `.icon-<FileName>`.
Convention: the item's English name with spaces as `_` (`Carnagon_Heart`).

Then `convert-to-webp.sh <dir>` (lossless WebP, trimmed to content so items line
up) and `gen-icons-webp.sh <dir> <out.css>` (one class per file). Append the
classes to the DLC's stylesheet: `styles/<dlc>/weapons.css`,
`evolutions.css`, `passives.css`. Folders exist for `base`, `otc` and `ode`
(both Ode to Castlevania), `ed`, `ante`, `lotm`, `lotbm`; older DLCs' icons
sit in `styles/icons.css`, but new ones go in a DLC folder (create it if
needed). A new file must be imported in `styles/sprites.css`. Add only classes
a record uses.

## 3. Data

Placement inside a file does not matter: the chart sorts by the game's order.

- `data/weapons.ts`: base weapons in the DLC's record (`baseWeapons`,
  `otcWeapons`...; the record decides the DLC), evolved weapons in
  `_evolvedWeapons` (no DLC there; the recipe carries it). Record key:
  camelCase of the name. `image`: the icon class without the dot. The wiki
  link is inferred from the name; add to `data/wikiPaths.ts` only when the
  wiki page name differs.
- `data/passives.ts`: same shape, `dlc` set on the record.
- `data/ids.ts`: give every new weapon and passive record key the next free
  number at the end of `WEAPON_IDS` / `PASSIVE_IDS`. **Append-only**: the click
  tracker stores these numbers; never change or reuse one, even for a removed
  item.
- `data/evolutions.ts`: add the recipe to the DLC's list (`baseEvolutions`,
  `otcEvolutions`...). `id`: the highest existing id + 1 (ids are also wire ids:
  never reuse). Elements: `{ item: items.x }` with `"+"` between ingredients
  and `"="` before the result; `tags: ["max"]` on an item that must be at max
  level; `"⇒"` for a chain or a no-passive evolution.

Re-run the extractor: it writes `data/vs-game-order.json` (the build fails on
an item with no place in it), `vs-tags.json` (damage tags), `vs-stages.json`
(items on each stage's map), `vs-arcanas.json` and `styles/arcanas.css`.
Review the diff of those files: it is the update's effect on the filters.

## A new DLC

Everything above, plus registering the DLC. The last DLC added is Ante Chamber
(`ante`, codename `Lemon`); mirror every place it appears:

```bash
grep -rnE '\bante\b|Lemon' --include='*.ts' --include='*.py' --include='*.css' --include='*.html' \
  data lib client scripts styles site | grep -vE '^site/(data|static/assets)/'
```

That is: `data/constants.ts`, `TDlc` in `data/types.ts`, `VS_DLCS` in
`data/game-order.ts` (toggle order), labels and button/card classes in
`lib/dlc.ts`, its color palette in `styles/site.css` (Ante also has card
styles in `styles/ante/display.css`), `styles/<dlc>/` icon files +
`styles/sprites.css`, the DLC list in `lib/game-order.test.ts`, the DLC's records in `data/weapons.ts` /
`passives.ts` and its evolution list in `data/evolutions.ts` (both merged at
the bottom of the file), `DLC_IDS` in `data/ids.ts`, `CODENAME_DLC` in
`extract-vs-data.py` (the table suffix → DLC key), and `STAGE_MAPS` there for
each new stage (which map bundle is a stage's is decided in game code; match by
name, see the comment there).

Then in `client/store.ts`: bump `STORE_VERSION` and add a `MIGRATIONS` entry
`addDlc(state, "<key>")`, so returning visitors get the new DLC switched on
(their saved DLC selection predates it).

## Verify

- The report says `game evolutions not on the chart: 0` (or only entries left out on purpose)
- `tsc`, `vitest` and the build pass; the build fails on items with no game order
- In the browser (`scripts/preview.ts`, default port 4173; pick another if it's
  taken): the new recipes appear under their DLC, icons are sharp and the same
  size as their neighbors, the Weapons/Passives panels list the new items, the
  damage-tag and arcana filters include them where the game says so
- `site/static/llms.txt` and the sitemap are regenerated by the build; nothing to do

## After shipping

- Update the memory notes if a decision was made (what was left out and why)
- Popularity sort and stats need nothing: new items start at 0 clicks
