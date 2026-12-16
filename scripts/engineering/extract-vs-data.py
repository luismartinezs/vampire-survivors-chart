#!/usr/bin/env python3
"""
Write the Vampire Survivors chart's game data, read from a Steam install:

  data/vs-game-order.json  where each chart item sits in the game's weapon
                           tables, so the chart lists weapons, passives and
                           evolutions in the game's order
  data/vs-tags.json        each chart item's damage tags (FIRE, BLOOD, HELL)
  data/vs-stages.json      the chart items placed on each stage's map

Weapons and passives live in JSON TextAssets: WEAPON_DATA in resources.assets,
plus one weaponData_<codename> per DLC in
StreamingAssets/aa/<platform>/<codename>_persistent_assets_all.bundle. Entry
order in those tables is the order the game lists them (each base weapon is
followed by its evolution). weaponData_Emeralds_STORE is skipped: it repeats
the Emerald Diorama ids with placeholder "WIP" names. Stages are STAGE_DATA and
the DLCs' stageData_<codename>.

Display names come from the I2Languages localization (English is the first
language), keyed weaponLang/{<ID>}name and stageLang/{<ID>}stageName; the
table's own `name` is the fallback. Chart items are matched to game ids by
normalized name. A name that matches no game entry, or several with no way to
pick one, stops the script; settle it in OVERRIDES.

Stage maps are Addressables prefabs, one bundle each. Items sit under the map's
`Scripts` layer as objects whose first MonoBehaviour holds a type and a game id
("Weapon" "POWER"; passives are "Weapon" too, "Yellow" "SILVER" is a Yellow
Sign item) and whose second holds Tiled properties as name/type/value strings
(chance, requiresDLC, requiresCollection, requiresItem, guards; spawnQuantity
is the guards' count, not the item's). Other layers (ADV_*) belong
to Adventures and are skipped. Which bundle a stage loads is decided in game
code, so STAGE_MAPS lists it by hand; see the comment there.

Usage (UnityPy is not a project dependency, so let uv provide it):

  uv run --no-project --with UnityPy==1.25.4 \\
    scripts/engineering/extract-vs-data.py \\
    "$HOME/.local/share/Steam/steamapps/common/Vampire Survivors"

Re-run it after a game update or after adding items, then rebuild.
"""

import json
import re
import struct
import subprocess
import sys
import unicodedata
from pathlib import Path

import UnityPy

ROOT = Path(__file__).resolve().parents[2]
ORDER_OUT = ROOT / "data" / "vs-game-order.json"
TAGS_OUT = ROOT / "data" / "vs-tags.json"
STAGES_OUT = ROOT / "data" / "vs-stages.json"

# Chart record key -> game id, where the name alone does not decide it.
OVERRIDES: dict[str, str] = {}

SKIP_TABLES = {"weaponData_Emeralds_STORE"}

# Game codenames (table suffixes, requiresDLC values) -> chart DLC keys.
CODENAME_DLC = {
    "Moonspell": "lotm",
    "Bloodmoon": "lotbm",
    "Foscari": "todf",
    "Chalcedony": "em",
    "FirstBlood": "og",
    "ThosePeople": "otc",
    "Emeralds": "ed",
    "Lemon": "ante",
}

# Stage key -> the bundle (file name without .bundle) holding its map. Matched
# by name: the game picks the prefab in code. Checked against the wiki's stage
# item lists (2026-12-16): Mad Forest, Dairy Plant, Lake Foscari, Mt.Moonspell,
# Red Moon Manor, Ode to Castlevania. Left out: Green Acres (02GreenAcres is an
# Adventure map), stages whose maps place no items (Eudaimonia M., Carlo Cart,
# Laborratory, Haunted Treasury, Bat Country, Room 1665, Hectic Highway, Holy
# Forbidden, Ante Chamber) and stages without a map (Il Molise, The Bone Zone).
STAGE_MAPS = {
    "FOREST": "vs_local_assets_forest",
    "LIBRARY": "vs_local_assets_library",
    "WAREHOUSE": "vs_local_assets_plant2",
    "TOWER": "vs_local_assets_tower",
    "CHAPEL": "vs_local_assets_chapel",
    "SINKING": "vs_local_assets_water",
    "RASH": "vs_local_assets_rash",
    "WHITEOUT": "vs_local_assets_whiteout",
    "EX_LYCAEUM": "vs_local_assets_lycaeum",
    "COOP": "vs_local_assets_coop",
    "EX_SCUTUM": "vs_local_assets_biggusdiccus",
    "SPAZIE": "vs_local_assets_space",
    "EX_WESTWOODS": "vs_local_assets_westwoods",
    "ASTRALSTAIR": "vs_local_assets_astralstair",
    "EX_MAZERELLA": "vs_local_assets_mazerella",
    "TOWERBRIDGE": "vs_local_assets_towerbridge",
    "MOONSPELL": "moonspell_dynamic_assets_moonspell",
    "BMN_BLOODMOON": "bloodmoon_dynamic_assets_bloodmoonmanor",
    "FOSCARI": "foscari_dynamic_assets_foscari",
    "FOSCARI2": "foscari_dynamic_assets_foscari2",
    "POLUS": "chalcedony_dynamic_assets_polus",
    "FB_GALUGA": "firstblood_dynamic_assets_fb_galuga",
    "TP_CASTLE": "thosepeople_dynamic_assets_tp_castledraculanew",
    "EMERALD": "emeralds_dynamic_assets_emeralds0011",
}


def load_lenient_json(text: str):
    """The game's JSON allows // comments and trailing commas."""
    text = re.sub(r'("(?:\\.|[^"\\])*")|//[^\n]*', lambda m: m.group(1) or "", text)
    text = re.sub(r",(\s*[}\]])", r"\1", text)
    return json.loads(text)


def norm(name: str) -> str:
    ascii_name = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", ascii_name.lower())


def text_tables(env, pattern: str, tables: list) -> None:
    """Append (name, parsed JSON) for every TextAsset whose name matches."""
    for obj in env.objects:
        if obj.type.name != "TextAsset":
            continue
        name = obj.peek_name()
        if name in SKIP_TABLES or not re.fullmatch(pattern, name or ""):
            continue
        script = obj.read().m_Script
        if isinstance(script, bytes):
            script = script.decode("utf-8-sig")
        tables.append((name, load_lenient_json(script.lstrip("\ufeff"))))


def english_terms(env) -> dict[str, str]:
    """Localization term -> English, parsed from the I2Languages MonoBehaviour.

    No type tree ships with the game, so the serialized LanguageSourceData is
    read by hand: a term count, then per term its key (string), type (int),
    translations (string[], English first), flags (byte[]) and touch dates
    (string[]). Strings are int32 length + UTF-8 bytes, padded to 4 bytes.
    """
    for obj in env.objects:
        if obj.type.name != "MonoBehaviour":
            continue
        raw = obj.get_raw_data()
        if b"I2Languages" not in raw[:200]:
            continue
        pos = 0

        def i32() -> int:
            nonlocal pos
            (value,) = struct.unpack_from("<i", raw, pos)
            pos += 4
            return value

        def string() -> str:
            nonlocal pos
            n = i32()
            if not 0 <= n < 1_000_000:
                raise ValueError(f"I2Languages: bad string length {n} at {pos}")
            value = raw[pos : pos + n].decode("utf-8", "replace")
            pos = (pos + n + 3) & ~3
            return value

        # The term list follows the source's name and a few header fields; it
        # starts at the first term, the title screen's prompt.
        pos = raw.index(b"\x10\x00\x00\x00lang/intro_start") - 4
        terms = {}
        for _ in range(i32()):
            term = string()
            i32()
            translations = [string() for _ in range(i32())]
            flags = i32()
            pos = (pos + flags + 3) & ~3
            for _ in range(i32()):
                string()
            if translations and translations[0].strip():
                terms[term] = translations[0].strip()
        return terms
    sys.exit("I2Languages not found")


def build_id(game_dir: Path) -> str | None:
    manifest = game_dir.parent.parent / "appmanifest_1794680.acf"
    if manifest.exists():
        m = re.search(r'"buildid"\s+"(\d+)"', manifest.read_text())
        return m.group(1) if m else None
    return None


def write_json(path: Path, head: dict, key: str, rows: list[tuple[str, object]] | list) -> None:
    """Head fields, then one row per line, so a game update shows up as a readable diff."""
    body = ",\n".join(f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in head.items())
    if isinstance(rows, list) and rows and isinstance(rows[0], tuple):
        inner = ",\n".join(f"    {json.dumps(k)}: {json.dumps(v)}" for k, v in rows)
        tail = f',\n  "{key}": {{\n{inner}\n  }}\n}}\n'
    else:
        inner = ",\n".join(f"    {json.dumps(v, ensure_ascii=False)}" for v in rows)
        tail = f',\n  "{key}": [\n{inner}\n  ]\n}}\n'
    path.write_text("{\n" + body + tail)
    print(f"wrote {path.relative_to(ROOT)}: {len(rows)} {key}")


def match_items(tables: list, names: dict[str, str]) -> tuple[dict, dict]:
    """Chart record key -> (game id, table index, position), and game id -> level-1 entry."""
    entries: dict[str, list] = {}
    by_id: dict[str, tuple] = {}
    for t, (_, data) in enumerate(tables):
        for pos, (gid, levels) in enumerate(data.items()):
            first = levels[0] if isinstance(levels, list) and levels else {}
            name = names.get(f"weaponLang/{{{gid}}}name") or first.get("name") or gid
            entry = (gid, t, pos, name, first)
            by_id.setdefault(gid, entry)
            entries.setdefault(norm(name), []).append(entry)

    chart = json.loads(
        subprocess.run(
            ["bun", "scripts/engineering/vs-chart-items.ts"],
            cwd=ROOT, check=True, capture_output=True, text=True,
        ).stdout
    )

    def visible(entry) -> bool:
        first = entry[4]
        return not (first.get("alwaysHidden") or first.get("isSpecialOnly"))

    items, problems = {}, []
    for kind in ("weapons", "passives"):
        for key, name, _dlc in chart[kind]:
            if key in OVERRIDES:
                found = [by_id[OVERRIDES[key]]]
            else:
                found = entries.get(norm(name), [])
                # Same name twice: a hidden copy (a counter, a character's
                # version) loses to the entry players pick.
                if len(found) > 1:
                    picked = [e for e in found if visible(e)] or found
                    if len(picked) < len(found):
                        dropped = ", ".join(e[0] for e in found if e not in picked)
                        print(f"  {key}: {', '.join(e[0] for e in picked)} over hidden {dropped}")
                    found = picked
                # Still tied: the same id in two tables (a DLC re-listing a
                # base entry) is one item; keep the earlier table.
                if len({e[0] for e in found}) == 1:
                    found = found[:1]
            if len(found) != 1:
                got = ", ".join(f"{e[0]} in {tables[e[1]][0]}" for e in found) or "no game entry"
                problems.append(f"{kind[:-1]} {key} ({name!r}): {got}")
                continue
            items[key] = found[0]

    if problems:
        sys.exit("unmatched chart items (add to OVERRIDES):\n  " + "\n  ".join(problems))
    taken: dict[str, str] = {}
    for key, entry in items.items():
        if entry[0] in taken:
            sys.exit(f"{key} and {taken[entry[0]]} both match game id {entry[0]}")
        taken[entry[0]] = key
    return items, {gid: e[4] for gid, e in by_id.items()}


def map_strings(raw: bytes) -> list[str]:
    """The printable strings of a MonoBehaviour, in order (past its 32-byte header)."""
    out, pos = [], 32
    while pos + 4 <= len(raw):
        (n,) = struct.unpack_from("<i", raw, pos)
        chunk = raw[pos + 4 : pos + 4 + n]
        if 1 <= n < 80 and len(chunk) == n and all(32 <= c < 127 for c in chunk):
            out.append(chunk.decode())
            pos = (pos + 4 + n + 3) & ~3
        else:
            pos += 4
    return out


def stage_pickups(bundle: Path) -> list[dict]:
    """Items under the map's Scripts layer: {type, id, props}."""
    env = UnityPy.load(str(bundle))
    objects = {o.path_id: o.read() for o in env.objects if o.type.name == "GameObject"}
    found = []
    for go in objects.values():
        parent, behaviours = None, []
        for component in go.m_Components:
            obj = component.deref()
            if obj.type.name == "Transform":
                father = obj.read().m_Father
                if father and father.path_id:
                    parent = objects[father.read().m_GameObject.path_id].m_Name
            elif obj.type.name == "MonoBehaviour":
                behaviours.append(map_strings(obj.get_raw_data()))
        if parent != "Scripts" or not behaviours or len(behaviours[0]) < 2:
            continue
        kind, gid = behaviours[0][:2]
        if kind not in ("Weapon", "Yellow"):
            continue
        props = {}
        if len(behaviours) > 1:
            strings = behaviours[1]
            for i in range(0, len(strings) - 2, 3):
                props[strings[i]] = strings[i + 2]
        found.append({"type": kind, "id": gid, "props": props})
    return found


def stage_rows(data_dir: Path, platform: Path, terms: dict, item_by_id: dict) -> list[dict]:
    stage_tables: list = []
    text_tables(UnityPy.load(str(data_dir / "resources.assets")), r"STAGE_DATA", stage_tables)
    for bundle in sorted(platform.glob("*_persistent_assets_all.bundle")):
        text_tables(UnityPy.load(str(bundle)), r"stageData_\w+", stage_tables)
    dlc_order = ["base", *CODENAME_DLC.values()]
    stages = []
    for table, data in stage_tables:
        dlc = "base" if table == "STAGE_DATA" else CODENAME_DLC[table.removeprefix("stageData_")]
        for key, levels in data.items():
            if key not in STAGE_MAPS:
                continue
            first = levels[0]
            name = terms.get(f"stageLang/{{{key}}}stageName") or first.get("stageName") or key
            stages.append((dlc_order.index(dlc), first.get("order", 0), key, name, dlc))
    missing = set(STAGE_MAPS) - {s[2] for s in stages}
    if missing:
        sys.exit(f"stages in STAGE_MAPS but not in the stage tables: {sorted(missing)}")

    rows = []
    for _, _, key, name, dlc in sorted(stages):
        bundle = platform / f"{STAGE_MAPS[key]}.bundle"
        if not bundle.exists():
            sys.exit(f"{key}: no {bundle.name}")
        items: dict[str, dict] = {}
        yellow: list[str] = []
        skipped = set()
        for pickup in stage_pickups(bundle):
            record = item_by_id.get(pickup["id"])
            if record is None:
                skipped.add(pickup["id"])
                continue
            if pickup["type"] == "Yellow":
                if record not in yellow:
                    yellow.append(record)
                continue
            props = pickup["props"]
            item = items.setdefault(record, {"key": record, "count": 0, "guaranteed": 0})
            item["count"] += 1
            if float(props.get("chance", 1)) >= 1:
                item["guaranteed"] += 1
            if "requiresDLC" in props:
                item["dlc"] = CODENAME_DLC[props["requiresDLC"]]
            if props.get("requiresCollection") == "true":
                item["collection"] = True
            if "requiresItem" in props:
                relic = props["requiresItem"]
                item["relic"] = terms.get(f"itemLang/{{{relic}}}name", relic)
        if not items:
            sys.exit(f"{key} ({name}): no chart items on its map")
        note = f" (not on the chart: {', '.join(sorted(skipped))})" if skipped else ""
        print(f"  {name}: {len(items)} items{note}")
        rows.append({"key": key, "name": name, "dlc": dlc, "items": list(items.values()), "yellowSign": yellow})
    return rows


def main(game_dir: str) -> None:
    game = Path(game_dir)
    data_dir = next(game.glob("*_Data"), None)
    if data_dir is None:
        sys.exit(f"no *_Data folder under {game}")
    env = UnityPy.load(str(data_dir / "resources.assets"))
    tables: list = []
    text_tables(env, r"WEAPON_DATA|weaponData_\w+", tables)
    terms = english_terms(env)
    # One platform folder: Steam installs Linux and Windows copies with identical tables.
    platforms = sorted(p for p in (data_dir / "StreamingAssets" / "aa").glob("Standalone*") if p.is_dir())
    if not platforms:
        sys.exit(f"no StreamingAssets/aa/Standalone* folder under {data_dir}")
    platform = platforms[0]
    for bundle in sorted(platform.glob("*_persistent_assets_all.bundle")):
        text_tables(UnityPy.load(str(bundle)), r"weaponData_\w+", tables)
    # Base game first, then the DLC tables by name (the chart groups by DLC anyway).
    tables.sort(key=lambda t: (t[0] != "WEAPON_DATA", t[0]))
    print("tables: " + ", ".join(f"{n} ({len(d)})" for n, d in tables))

    items, _ = match_items(tables, terms)
    # In game order, so the files only change when the game does.
    items = dict(sorted(items.items(), key=lambda kv: (kv[1][1], kv[1][2])))
    build = build_id(game)
    about = "Generated by scripts/engineering/extract-vs-data.py."

    write_json(
        ORDER_OUT,
        {"about": f"{about} Chart record key -> [game id, table index, position in table].",
         "build": build, "tables": [name for name, _ in tables]},
        "items",
        [(key, [e[0], e[1], e[2]]) for key, e in items.items()],
    )
    write_json(
        TAGS_OUT,
        {"about": f"{about} Chart record key -> the game's damage tags (level 1 `tags`).", "build": build},
        "items",
        [(key, e[4]["tags"]) for key, e in items.items() if e[4].get("tags")],
    )
    item_by_id = {e[0]: key for key, e in items.items()}
    write_json(
        STAGES_OUT,
        {"about": f"{about} Chart items placed on each stage's map; see STAGE_MAPS there.",
         "build": build},
        "stages",
        stage_rows(data_dir, platform, terms, item_by_id),
    )


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
