#!/usr/bin/env python3
"""
Write data/vs-game-order.json: where each Vampire Survivors chart item sits in
the game's own weapon tables, so the chart can list weapons, passives and
evolutions in the game's order.

The game keeps weapons and passives in JSON TextAssets: WEAPON_DATA in
resources.assets, plus one weaponData_<codename> per DLC in
StreamingAssets/aa/<platform>/<codename>_persistent_assets_all.bundle. Entry
order in those tables is the order the game lists them (each base weapon is
followed by its evolution). weaponData_Emeralds_STORE is skipped: it repeats
the Emerald Diorama ids with placeholder "WIP" names.

Display names come from the I2Languages localization (English is the first
language), keyed weaponLang/{<ID>}name; the table's own `name` is the fallback.
Chart items are matched to game ids by normalized name. A name that matches
no game entry, or several with no way to pick one, stops the script; settle it
in OVERRIDES.

Usage (UnityPy is not a project dependency, so let uv provide it):

  uv run --no-project --with UnityPy==1.25.4 \\
    scripts/engineering/extract-vs-order.py \\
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
OUT = ROOT / "data" / "vs-game-order.json"

# Chart record key -> game id, where the name alone does not decide it.
OVERRIDES: dict[str, str] = {}

SKIP_TABLES = {"weaponData_Emeralds_STORE"}


def load_lenient_json(text: str):
    """The game's JSON allows // comments and trailing commas."""
    text = re.sub(r'("(?:\\.|[^"\\])*")|//[^\n]*', lambda m: m.group(1) or "", text)
    text = re.sub(r",(\s*[}\]])", r"\1", text)
    return json.loads(text)


def norm(name: str) -> str:
    ascii_name = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", ascii_name.lower())


def weapon_tables(env, tables: list) -> None:
    for obj in env.objects:
        if obj.type.name != "TextAsset":
            continue
        name = obj.peek_name()
        if name in SKIP_TABLES or not re.fullmatch(r"WEAPON_DATA|weaponData_\w+", name or ""):
            continue
        script = obj.read().m_Script
        if isinstance(script, bytes):
            script = script.decode("utf-8-sig")
        tables.append((name, load_lenient_json(script.lstrip("\ufeff"))))


def english_names(env) -> dict[str, str]:
    """weaponLang/{ID}name -> English, parsed from the I2Languages MonoBehaviour.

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
        names = {}
        for _ in range(i32()):
            term = string()
            i32()
            translations = [string() for _ in range(i32())]
            flags = i32()
            pos = (pos + flags + 3) & ~3
            for _ in range(i32()):
                string()
            m = re.fullmatch(r"weaponLang/\{(.+)\}name", term)
            if m and translations and translations[0].strip():
                names[m.group(1)] = translations[0].strip()
        return names
    sys.exit("I2Languages not found")


def build_id(game_dir: Path) -> str | None:
    manifest = game_dir.parent.parent / "appmanifest_1794680.acf"
    if manifest.exists():
        m = re.search(r'"buildid"\s+"(\d+)"', manifest.read_text())
        return m.group(1) if m else None
    return None


def main(game_dir: str) -> None:
    game = Path(game_dir)
    data_dir = next(game.glob("*_Data"), None)
    if data_dir is None:
        sys.exit(f"no *_Data folder under {game}")
    env = UnityPy.load(str(data_dir / "resources.assets"))
    tables: list = []
    weapon_tables(env, tables)
    names = english_names(env)
    # One platform folder: Steam installs Linux and Windows copies with identical tables.
    platforms = sorted(p for p in (data_dir / "StreamingAssets" / "aa").glob("Standalone*") if p.is_dir())
    if not platforms:
        sys.exit(f"no StreamingAssets/aa/Standalone* folder under {data_dir}")
    for bundle in sorted(platforms[0].glob("*_persistent_assets_all.bundle")):
        weapon_tables(UnityPy.load(str(bundle)), tables)
    # Base game first, then the DLC tables by name (the chart groups by DLC anyway).
    tables.sort(key=lambda t: (t[0] != "WEAPON_DATA", t[0]))
    print("tables: " + ", ".join(f"{n} ({len(d)})" for n, d in tables))

    # Every game entry under its normalized English name.
    entries: dict[str, list] = {}
    by_id: dict[str, tuple] = {}
    for t, (table, data) in enumerate(tables):
        for pos, (gid, levels) in enumerate(data.items()):
            first = levels[0] if isinstance(levels, list) and levels else {}
            name = names.get(gid) or first.get("name") or gid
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
            gid, t, pos, _, _ = found[0]
            items[key] = [gid, t, pos]

    if problems:
        sys.exit("unmatched chart items (add to OVERRIDES):\n  " + "\n  ".join(problems))
    taken: dict[str, str] = {}
    for key, (gid, _, _) in items.items():
        if gid in taken:
            sys.exit(f"{key} and {taken[gid]} both match game id {gid}")
        taken[gid] = key

    # One item per line, so a game update shows up as a readable diff.
    head = {
        "about": "Generated by scripts/engineering/extract-vs-order.py. Chart record key -> "
        "[game id, table index, position in table].",
        "build": build_id(game),
        "tables": [name for name, _ in tables],
    }
    lines = [f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in items.items()]
    body = ",\n".join(f"  {json.dumps(k)}: {json.dumps(v)}" for k, v in head.items())
    OUT.write_text("{\n" + body + ',\n  "items": {\n' + ",\n".join("  " + l for l in lines) + "\n  }\n}\n")
    print(f"wrote {OUT.relative_to(ROOT)}: {len(items)} items")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
