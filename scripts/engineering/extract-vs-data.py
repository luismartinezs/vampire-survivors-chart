#!/usr/bin/env python3
"""
Write the Vampire Survivors chart's game data, read from a Steam install:

  data/vs-game-order.json  where each chart item sits in the game's weapon
                           tables, so the chart lists weapons, passives and
                           evolutions in the game's order
  data/vs-tags.json        each chart item's damage tags (FIRE, BLOOD, HELL)
  data/vs-stages.json      the chart items placed on each stage's map
  data/vs-arcanas.json     the chart items each arcana and darkana lists
  styles/arcanas.css       their card icons (needs cwebp on PATH)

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
ARCANAS_OUT = ROOT / "data" / "vs-arcanas.json"
ARCANA_CSS = ROOT / "styles" / "arcanas.css"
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
# item lists (2026-12-16): Mad Forest, Dairy Plant, Whiteout, The Coop, Space 54,
# Westwoods, Astral Stair, Tiny Bridge, Lake Foscari, Mt.Moonspell, Red Moon
# Manor, Ode to Castlevania (Mazerella: the map holds more chance spots than the
# wiki lists). Bat Country, Laborratory and Ante Chamber have no map items but
# get code-spawned ones from CODE_PLACED. Left out, no chart items anywhere per
# the wiki: Eudaimonia M., Carlo Cart, Treasury, Room 1665, Hectic Highway, Holy
# Forbidden. 02GreenAcres and the other ADV_* maps belong to
# Adventures, not to the Green Acres stage.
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

# Stages drawn from one tiled background, with no map prefab: the game places
# the four Yellow Sign items in code (wiki, 2026-12-16), and nothing else.
YELLOW_SIGN_ONLY = ["MOLISE", "GREENACRES", "BONEZONE"]
YELLOW_SIGN_IDS = ["SILVER", "RIGHT", "GOLD", "LEFT"]

# Chart items the game spawns in code (levers, shops, bosses, coffins), so no
# map holds them. Hand-kept from the wiki's stage pages (2026-12-16):
# stage -> {items: [(chart key, count, guaranteed, how)], yellowSign: bool}.
# Laborratory's levers also drop Arma Dio, which is not on the chart.
_LEVER = "from levers in the rooms"
_SHOP = "sold in the Shopping District"
CODE_PLACED = {
    "BATCOUNTRY": {"items": [("goldRing", 9, 9, "after both of the stage's relics are collected")]},
    "LABORRATORY": {"items": [
        *[(key, 1, 0, _LEVER) for key in ["cross", "king_bible", "santa_water", "santa_javelin"]],
        *[(key, 1, 0, _LEVER) for key in ["clover", "attractorb", "spellbinder"]],
        *[(key, 1, 0, f"{_LEVER}, no Yellow Sign needed")
          for key in ["silver_ring", "metaglio_right", "goldRing", "metaglio_left"]],
    ]},
    "LEM_CHAMBER": {"items": [("outerSaboteur", 1, 1, "")], "yellowSign": True},
    "EX_LYCAEUM": {"items": [("emptyTome", 1, 1, "dropped by the crab bosses")], "yellowSign": True},
    "EX_SCUTUM": {"items": [
        ("clover", 1, 1, _SHOP),
        ("armor", 1, 1, _SHOP),
        ("spinach", 1, 1, f"{_SHOP} after buying the Biggus Discus Map"),
        ("wings", 1, 1, f"{_SHOP} after buying the MP Shout"),
    ], "yellowSign": True},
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


def report_new(tables: list, names: dict[str, str], items: dict) -> None:
    """Print the game's evolutions that the chart lacks: the to-do list of an update.

    An evolution is a visible entry with `evoInto`. It is new when its weapon,
    its result or a required item has no chart record. Read-only: some entries
    may be left out on purpose (check the guide), so this never fails the run.
    """
    on_chart = {e[0] for e in items.values()}
    first: dict[str, tuple] = {}
    for t, (table, data) in enumerate(tables):
        for gid, levels in data.items():
            entry = levels[0] if isinstance(levels, list) and levels else {}
            first.setdefault(gid, (table, entry))

    def label(gid: str) -> str:
        entry = first.get(gid, ("", {}))[1]
        name = names.get(f"weaponLang/{{{gid}}}name") or entry.get("name") or gid
        frame = entry.get("frameName", "?").removesuffix(".png")
        return f"{name} [{gid}, sprite {frame} in {entry.get('texture', '?')}]"

    rows = []
    for gid, (table, entry) in first.items():
        result = entry.get("evoInto")
        if not result or entry.get("alwaysHidden") or entry.get("isSpecialOnly"):
            continue
        needs = list(entry.get("evoSynergy") or [])
        missing = [g for g in [gid, *needs, result] if g not in on_chart]
        if missing:
            maxed = set(first.get(result, ("", {}))[1].get("requiresMax") or [])
            parts = " + ".join(("max " if g in maxed else "") + label(g) for g in [gid, *needs])
            rows.append(f"  {table}: {parts} = {label(result)}; not on the chart: {', '.join(missing)}")
    print(f"game evolutions not on the chart: {len(rows)}")
    for row in rows:
        print(row)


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
            if key not in STAGE_MAPS and key not in YELLOW_SIGN_ONLY and key not in CODE_PLACED:
                continue
            first = levels[0]
            name = terms.get(f"stageLang/{{{key}}}stageName") or first.get("stageName") or key
            stages.append((dlc_order.index(dlc), first.get("order", 0), key, name, dlc))
    missing = {*STAGE_MAPS, *YELLOW_SIGN_ONLY, *CODE_PLACED} - {s[2] for s in stages}
    if missing:
        sys.exit(f"stages in STAGE_MAPS but not in the stage tables: {sorted(missing)}")

    rows = []
    for _, _, key, name, dlc in sorted(stages):
        if key in YELLOW_SIGN_ONLY:
            yellow = [item_by_id[gid] for gid in YELLOW_SIGN_IDS]
            rows.append({"key": key, "name": name, "dlc": dlc, "items": [], "yellowSign": yellow})
            print(f"  {name}: Yellow Sign items only")
            continue
        items: dict[str, dict] = {}
        yellow: list[str] = []
        skipped = set()
        pickups = []
        if key in STAGE_MAPS:
            bundle = platform / f"{STAGE_MAPS[key]}.bundle"
            if not bundle.exists():
                sys.exit(f"{key}: no {bundle.name}")
            pickups = stage_pickups(bundle)
        for pickup in pickups:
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
        extra = CODE_PLACED.get(key, {})
        known = set(item_by_id.values())
        for record, count, guaranteed, how in extra.get("items", []):
            if record not in known:
                sys.exit(f"CODE_PLACED {key}: unknown chart key {record}")
            if record in items:
                sys.exit(f"CODE_PLACED {key}: {record} is already on the map")
            items[record] = {"key": record, "count": count, "guaranteed": guaranteed, **({"how": how} if how else {})}
        if extra.get("yellowSign"):
            yellow += [item_by_id[gid] for gid in YELLOW_SIGN_IDS if item_by_id[gid] not in yellow]
        if not items:
            sys.exit(f"{key} ({name}): no chart items on its map")
        note = f" (not on the chart: {', '.join(sorted(skipped))})" if skipped else ""
        print(f"  {name}: {len(items)} items{note}")
        rows.append({"key": key, "name": name, "dlc": dlc, "items": list(items.values()), "yellowSign": yellow})
    return rows


def arcana_rows(env, terms: dict, item_by_id: dict) -> list[dict]:
    """Arcanas (0-21) and darkanas (contentGroup EXTRA) with the chart items they list.

    ARCANA_DATA's `weapons` names the weapons and passives an arcana affects
    (its in-game card lists the same); `items` holds pickups and is ignored.
    Arcanas listing no chart item are left out, so no filter empties the chart.
    """
    tables: list = []
    text_tables(env, r"ARCANA_DATA", tables)
    rows = []
    for key, levels in tables[0][1].items():
        first = levels[0] if isinstance(levels, list) else levels
        if not key.isdigit() or int(key) > 99:
            continue  # 101+ are character and enemy cards
        items = list(dict.fromkeys(item_by_id[g] for g in first.get("weapons") or [] if g in item_by_id))
        name = terms.get(f"arcanaLang/{{{key}}}name") or first.get("name") or key
        if not items:
            print(f"  arcana {key} {name}: no chart items, left out")
            continue
        rows.append({
            "id": int(key),
            "name": name,
            "description": terms.get(f"arcanaLang/{{{key}}}description", ""),
            "dark": first.get("contentGroup") == "EXTRA",
            "frame": first["frameName"].removesuffix(".png"),
            "items": items,
        })
    return sorted(rows, key=lambda r: r["id"])


def arcana_icons(env, rows: list[dict]) -> None:
    """styles/arcanas.css: each listed arcana's card (56x80) from the randomazzo atlas.

    Lossy WebP: the cards are painted art where lossless costs twice the bytes,
    and the page shows them at half size.
    """
    import base64
    import tempfile

    wanted = {r["frame"]: r["id"] for r in rows}
    found = {}
    for obj in env.objects:
        if obj.type.name == "Sprite" and obj.peek_name() in wanted:
            sprite = obj.read()
            if sprite.m_RD.texture.read().m_Name == "randomazzo":
                found[wanted[sprite.m_Name]] = sprite.image
    missing = set(wanted.values()) - set(found)
    if missing:
        sys.exit(f"arcana cards not in the randomazzo atlas: {sorted(missing)}")
    css = ["/* Generated by scripts/engineering/extract-vs-data.py: arcana cards, 56x80. */"]
    with tempfile.TemporaryDirectory() as tmp:
        for arcana_id in sorted(found):
            png, webp = Path(tmp, f"{arcana_id}.png"), Path(tmp, f"{arcana_id}.webp")
            found[arcana_id].save(png)
            subprocess.run(["cwebp", "-quiet", "-q", "82", "-m", "6", str(png), "-o", str(webp)], check=True)
            data = base64.b64encode(webp.read_bytes()).decode()
            css.append(f".icon-arcana-{arcana_id} {{ background-image: url('data:image/webp;base64,{data}'); }}")
    ARCANA_CSS.write_text("\n".join(css) + "\n")
    print(f"wrote {ARCANA_CSS.relative_to(ROOT)}: {len(found)} cards, {ARCANA_CSS.stat().st_size // 1024} KB")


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
    report_new(tables, terms, items)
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
    arcanas = arcana_rows(env, terms, item_by_id)
    write_json(
        ARCANAS_OUT,
        {"about": f"{about} Arcanas and darkanas (dark) with the chart items they list.",
         "build": build},
        "arcanas",
        arcanas,
    )
    arcana_icons(env, arcanas)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
