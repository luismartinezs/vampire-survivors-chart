# Warhammer Survivors: what the filter data is, and where it comes from

Reference for the Warhammer charts' filter rows (damage type, status effect,
Emperor's Tarot / Celestial Arcana) and stage picker. The procedure for a new
game build is in `guides/warhammer-survivors-update.md`; this file explains
what the data means so nobody has to re-derive it.

**Source of truth: the game files.** Every name, icon and item list here is
read from the Steam install by `scripts/engineering/extract-warhammer.py`.
Fan sites (atma.gg, wikis) can be used to find things to look for, never as a
source: Luis asked for game files only, and atma.gg already disagreed with the
files in several places (below). When the files and a site disagree, the files
win; when the files disagree with themselves, the rule we chose is written here.

All tables are TextAssets in `WarhammerSurvivors_Data/resources.assets` unless
noted. English names come from the I2Languages localization in the same file
(see "Names" below).

## The four things, side by side

| | Where in the game data | What it means | Chart filter |
|---|---|---|---|
| Damage type | weapon level field `damageType` (one value per level, can change between levels) | The kind of damage a hit deals. Enemies resist some (`ENEMY_DATA` `damageTypeResistances`, e.g. bosses vs `INSTANT_KILL`) | "Damage type" row, `selectedTags`, keys are the game keys (`FIRE`) |
| Status effect | weapon level field `statusEffects` (a list) | A lasting effect a weapon applies: on enemies (Burning, Stunned) or the player (Healing, Hastened, Blessed) | "Status effect" row, `selectedStatuses`, keys prefixed `status-` (`status-BURNING`) |
| Arcana card | `ARCANA_DATA` (ids 5001+ are 40K's Emperor's Tarot, 6001+ AoS's Celestial Arcana) | A run modifier picked at set times | Deck row, `selectedArcanas`, keys `a<id>` |
| Stage item | map prefabs `StreamingAssets/aa/StandaloneWindows64/levels_assets_*.bundle`, listed in `STAGE_DATA` | Items lying on the stage's map | Stage picker |

A recipe matches a filter button when one of its items has that value at any
level (`levels_field` in the extractor merges all levels). Buttons in one row
OR together; rows AND together (`lib/filter.ts`).

## Damage types

The game defines 12 (`damageLang/{KEY}name`): Default, Fire, Poison, Shock,
Gravity, Frost, Warp, Null, Instant Kill, Holy, Sonic, Healing.

The chart lists only those some chart weapon deals, minus `UNLISTED_DAMAGE`:

- **DEFAULT**: plain damage, nearly every weapon's. A filter would filter nothing.
- **HEALING**: the healing weapons (Narthecium, Vivispectrum, Banner of
  Apotheosis) have `damageType: HEALING`. Left out on Luis's call (2026-12-16):
  a "Healing" damage badge next to the "Healing" status badge confused, and
  "healing damage" reads as a contradiction. Cost: Vivispectrum, which has the
  damage type but not the status, is under no Healing filter.
- **GRAVITY**: defined, but no weapon uses it. It would appear on its own if one did.
- Weapons with `hideDamageType` on level 1 contribute no damage type.

Per universe (2026-12-16): 40K Fire, Shock, Warp, Instant Kill, Null; AoS
Shock, Holy, Null, Poison, Frost, Sonic.

**Icons.** The game has no damage-type icon in its UI. Each type has a hit
effect instead: the flash drawn on an enemy when a hit of that type lands,
sprites `VFX_Hit_<Type>_<frame>` in the `WS_VFX` atlas (`<Type>` is the key
in CamelCase: `INSTANT_KILL` → `InstantKill`). The extractor takes the most
opaque frame of each (frame 1 for most; Holy's and Sonic's first frames are
nearly invisible, so it picks 8 and 3) → `.icon-ws-damage-<key>`.
Instant Kill and Healing have no hit effect, so Instant Kill shows its name
only. atma.gg's Instant Kill icon is `VFX_Hitmarker_IncreasedDamage`, a generic
"increased damage" marker the game does not tie to Instant Kill; we don't use it.

A search for damage-type art that skips sprite names starting `VFX_` or
ending in a number misses these. Search names case-insensitively and in full.

## Status effects

The game defines 18 (`statusLang/{KEY}name`; one term is misspelled
`statusLAng/{FRENZIED}name`, the extractor tries both). atma.gg lists the same 18.

The chart lists only those some chart weapon applies through `statusEffects`:
13 across both universes (40K 8, AoS 13). The other 5 are applied by no weapon,
so as filters they would empty the chart:

- Berserk, Frenzied, Warded: come from characters' abilities (Gotrek redeploys
  Berserk, Vigilant gains Warded on level up), cards (VIII - The God-Emperor:
  Frenzied) and pickups (Frenzon: Frenzied), per their in-game texts
- Cursed: from cards (II - The Twin-Tailed Comet) and items' texts; Tagged
  appears in no in-game text at all

**Icons.** The game's own: sprite `Status_<Key>` (CamelCase words joined by
`_`: `BATTLE_SHOCKED` → `Status_Battle_Shocked`) in the `WS_StatusIcons`
atlas, 12–16 px → `.icon-ws-status-<key>`. The extractor exits if one is missing.

**Healing is both a damage type and a status in the game.** They are separate
fields that happen to share a key: the damage type is what a hit does (all three
healing weapons), the status is a heal-over-time ("Restores Wounds every half
second": Narthecium and Banner of Apotheosis only). We list only the status.
Status keys are prefixed `status-` in `lib/charts.ts` anyway, because every
group button key shares one map; `lib/chart-view.ts` throws on a duplicate key
and `lib/warhammer-filters.test.ts` checks it.

## Arcana cards (Emperor's Tarot, Celestial Arcana)

`ARCANA_DATA`, keyed by id, with names and texts in `arcanaLang/{id}name` /
`description`. Deck titles: `lang/ws_arcanas_title_40k` ("Emperor's Tarot")
and `..._aos` ("Celestial Arcana"). Card art is the card sprite (420×600) from
the `Arcana_Emperors_Tarot` / `Arcana_Celestial` atlases, scaled to 56×80, lossy
WebP → `styles/warhammer/arcanas.css`. Cards are sorted by their numeral.

**Which items a card concerns: the in-game text decides, not `weapons`.**
Each entry has a `weapons` list, inherited from Vampire Survivors, but its
passives follow the cards' old texts. Example: IX - Daemon's `weapons` lists
Golden Demon, while the card the game shows talks about Corruption, Reload,
Skill and Move. Rule (in `arcana_rows`):

1. Passives: the stats the shown text names. The localized description writes
   stats as `{[STAT]}` tokens; the passive raising stat `X` is `WS_X`, except
   `SAVE` → `WS_SAVES` (Glue, "Reduces incoming damage"), kept in `STAT_PASSIVE`.
   Tokens with no item (Skip, Banish, Reroll) are dropped.
2. Weapons: the weapons in `weapons` (X - Astartes lists 13 melee weapons).
3. Passives in `weapons` that the text doesn't name are dropped; the extractor
   prints them (`arcana IX - Daemon: weapons also lists WS_TITHE...`).
4. Only items on that universe's chart count; a card with none is left out
   (IV, the XVs, XVI - Tree of Life). 2026-12-16: 7 Tarot, 9 Celestial cards.

The `{[STAT]}` tokens are turned into names for the tooltip with
`lang/smart/<STAT>` (`smart_text`; it exits on an unknown token).

## Stage items

`STAGE_DATA` lists the stages; the map is a prefab in a `levels_assets_*`
bundle, laid out like Vampire Survivors' maps: under the `Scripts` layer, each
pickup is an object whose MonoBehaviours hold a type ("Weapon", passives
included), a game id, and Tiled properties as name/type/value strings. Which
bundle is a stage's is decided in game code, so `STAGE_MAPS` in the extractor
maps them by hand (a new stage needs an entry; a stage with no chart items,
like Perils of the Warp, is left out).

Properties used:

- `chance`: spawn probability. Unset or 1: always spawns (`guaranteed`). 0.5:
  may spawn (tooltip "may spawn"). **0: never spawns, left out** (four
  Imperial Bastion items: Bugman's Tankard, Bandolier, Gauntlet, Tape Measure).
  Vampire Survivors never uses 0; reading it as "never" is our inference, not
  checked in game.
- `requiresUnlockedToSpawn: "true"` → `collection` (tooltip "only once unlocked").

Stage items are keyed by item name in `data/warhammer.ts` (like the Warhammer
charts' items); items not on that universe's chart are dropped there (Chaos
Sigil lies on Bloodwind Spoil but isn't on the AoS chart).

## Names

The I2Languages MonoBehaviour in `resources.assets` holds every English string.
`english_terms` finds the term list by the first `achievementLang/` key (the
Vampire Survivors anchor `lang/intro_start` doesn't exist here). Keys used:
`weaponLang/{ID}name`, `damageLang/{KEY}name`, `statusLang/{KEY}name`,
`arcanaLang/{ID}name|description`, `stageLang/{KEY}stageName`,
`lang/smart/<STAT>`, `lang/ws_arcanas_title_40k|aos`.

## Where it lands

- `data/warhammer.json`: `items[id].damage` / `.status` (lists of keys),
  `damageTypes {KEY: {label, image?}}`, `statusEffects {KEY: {label, image}}`,
  `arcanas [{id, name, description, silo, items}]`, `stages [{key, name, silo,
  items: [{key, count, guaranteed, collection?}]}]`
- `data/warhammer.ts`: one universe at a time, names instead of ids, only items
  on that chart
- `lib/charts.ts` `warhammerGroupFilters`: the three rows (look `badge` for
  damage and status: icon + name; `arcana` for cards)
- Settings switches: `showDamageTypes`, `showStatusEffects`, `showArcanas`
  (shared with the Vampire Survivors page's arcana row), stage picker

## When a value disappears

A new game build can drop a filter value (a card stops naming chart items, a
weapon loses a status), and dropping Healing did the same. Visitors' saved
selections (`chart-w40k`, `chart-aos` in localStorage) may still hold the old
key. That is harmless, checked 2026-12-16: unknown keys match no button, filter
nothing and press nothing (all recipes show). They stay in storage until the
visitor changes that filter or presses Reset; if the key ever comes back, it
comes back selected.
