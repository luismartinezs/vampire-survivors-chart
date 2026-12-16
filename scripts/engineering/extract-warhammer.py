#!/usr/bin/env python3
"""
Extract Warhammer Survivors evolution data and item icons from a Steam install.

The game (Unity, IL2CPP) keeps its weapon table as a JSON TextAsset named
WEAPON_DATA inside resources.assets (content updates add weaponData_<codename>), in the same shape Vampire Survivors uses
(evoInto / evoSynergy / requires / silos), and its item sprites in the
40K_Items, AOS_Items and WS_Items atlases of the same file. This script reads
both, keeps only the items that take part in an evolution, and writes:

  data/warhammer.json            items + evolutions, read by data/warhammer.ts; also
                                 each weapon's damage types and status effects, the
                                 Tarot / Celestial Arcana cards that list chart items,
                                 and the chart items placed on each stage's map
  styles/warhammer/items.css     .icon-ws-* classes, lossless WebP data URIs at
                                 native pixel size (same format as gen-icons-webp.sh),
                                 plus .icon-ws-status-* (the game's status icons) and
                                 .icon-ws-damage-* (a frame of each damage type's hit effect)
  styles/warhammer/arcanas.css   .icon-ws-arcana-<id>: the cards, lossy WebP at 56x80
  site/static/logos/<key>.webp   each universe's emblem (white on transparent; the
                                 header tints it with the page theme through a mask)

Usage (UnityPy is not a project dependency, so let uv provide it):

  uv run --no-project --with UnityPy==1.25.4 --with Pillow \\
    scripts/engineering/extract-warhammer.py \\
    "$HOME/.local/share/Steam/steamapps/common/Warhammer Survivors"

Display names of stages, arcanas, damage types and status effects come from
the I2Languages localization (English first). Stage maps are Addressables
prefabs (levels_assets_*.bundle) laid out like Vampire Survivors' maps: chart
items sit under the map's Scripts layer; STAGE_MAPS says which bundle is whose.

Needs cwebp on PATH. Re-run it after a game update and rebuild; review the
printed recipe list against the game before shipping.
"""

import base64
import json
import re
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

import UnityPy
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
DATA_OUT = ROOT / "data" / "warhammer.json"
CSS_OUT = ROOT / "styles" / "warhammer" / "items.css"
ARCANA_CSS = ROOT / "styles" / "warhammer" / "arcanas.css"
LOGO_DIR = ROOT / "site" / "static" / "logos"

# Universes ("silos") as the game names them -> chart keys.
SILOS = {"WH_40K": "w40k", "WH_AOS": "aos"}

# Header emblems: chart key -> (sprite, atlas). The UI decal each universe's
# menus use; both are white silhouettes of the same size.
LOGOS = {
    "w40k": ("Element_Decal_1_Trimmed", "40K_UI_New"),
    "aos": ("Element_Decal_1_Trimmed", "AOS_UI_New"),
}

# Entries the game leaves unnamed (the name comes from elsewhere at runtime).
# War-Iron: WEAPON_DATA says "Runic War Iron", the game shows "War-Iron".
NAME_OVERRIDES = {
    "WS_40K_ASTRA_MILITARUM_FRAG_GRENADE": "Frag Grenade",
    "WS_AOS_WAR_IRON": "War-Iron",
}

# ITEM_DATA entries (relics, pickups) whose icons the chart legend shows. They
# are in no recipe. Amberbone: the relic behind Long-Fusil's morph evolution.
LEGEND_ICONS = ["WS_AOS_RELIC_AMBERBONE"]

# Damage types left out of the chart's damage filter (context/engineering/warhammer-survivors-game-data.md):
# DEFAULT is plain damage, nearly every weapon's, so it would filter nothing;
# HEALING is the healing weapons' damageType; the Healing status effect
# covers two of the three (not Vivispectrum), and a second "Healing" badge
# only confused (Luis's call, 2026-12-16).
UNLISTED_DAMAGE = {"DEFAULT", "HEALING"}

# Stage key -> the Addressables bundle (StreamingAssets/aa/<platform>/<name>.bundle)
# holding its map. Matched by name: the game picks the prefab in code. Stages
# without chart items on their map (Perils of the Warp) are left out of the picker.
STAGE_MAPS = {
    "WS_40K_IMPERIAL_BASTION": "levels_assets_imperialbastion_a",
    "WS_40K_GALLOWDARK": "levels_assets_gallowdark_a",
    "WS_40K_ORK_STRONGHOLD": "levels_assets_orkstronghold_a",
    "WS_40K_IMPERIAL_SHIPYARD": "levels_assets_imperialshipyard_a",
    "WS_40K_DEATH_WORLD": "levels_assets_deathworld_a",
    "WS_40K_DESERT_WASTELAND": "levels_assets_desertwasteland_01",
    # Both Hobby Tables: _a holds 40K characters and relics, _b AoS ones.
    "WS_40K_HOBBY_TABLE": "levels_assets_hobbytable_a",
    "WS_40K_THE_WARP": "levels_assets_thewarp_a",
    "WS_AOS_GREAT_PARCH": "levels_assets_greatparch_a1",
    "WS_AOS_SKRAPPA_SPILL": "levels_assets_skrappaspill_a",
    "WS_AOS_BLOODWIND_SPOIL": "levels_assets_bloodwindspoil_a",
    "WS_AOS_UNDER_EMPIRE": "levels_assets_underempire_a",
    "WS_AOS_HAMMERHAL": "levels_assets_hammerhal_a",
    "WS_AOS_GNARLWOOD": "levels_assets_gnarlwood_a",
    "WS_AOS_HOBBY_TABLE": "levels_assets_hobbytable_b",
    "WS_AOS_CITADEL_OF_SKULLS": "levels_assets_citadelofskulls_a",
}

# Arcana card atlases, per universe: Emperor's Tarot (40K) and Celestial Arcana (AoS).
ARCANA_ATLASES = {"Arcana_Emperors_Tarot", "Arcana_Celestial"}


def load_lenient_json(text: str):
    """The game's JSON allows // comments (whole-line and after a value) and trailing commas."""
    # Drop strings' contents from the match so "//" inside a string survives.
    text = re.sub(r'("(?:\\.|[^"\\])*")|//[^\n]*', lambda m: m.group(1) or "", text)
    text = re.sub(r",(\s*[}\]])", r"\1", text)
    return json.loads(text)


def english_terms(env) -> dict[str, str]:
    """Localization term -> English, parsed from the I2Languages MonoBehaviour.

    No type tree ships with the game, so the serialized LanguageSourceData is
    read by hand (the same layout as Vampire Survivors'): a term count, then per
    term its key (string), type (int), translations (string[], English first),
    flags (byte[]) and touch dates (string[]). Strings are int32 length + UTF-8
    bytes, padded to 4 bytes. The list starts at the first term, an achievement.
    """
    for obj in env.objects:
        if obj.type.name != "MonoBehaviour":
            continue
        raw = obj.get_raw_data()
        if b"I2Languages" not in raw[:200]:
            continue
        pos = raw.index(b"achievementLang/") - 8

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
    """Weapons and passives under the map's Scripts layer: {id, props}.

    Each is a GameObject whose first MonoBehaviour holds ("Weapon", <game id>)
    and whose second holds its properties as name, type, value triples.
    """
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
        if kind != "Weapon":
            continue
        props = {}
        if len(behaviours) > 1:
            strings = behaviours[1]
            for i in range(0, len(strings) - 2, 3):
                props[strings[i]] = strings[i + 2]
        found.append({"id": gid, "props": props})
    return found


def stage_rows(stage_data: dict, platform: Path, terms: dict, used: list[str]) -> list[dict]:
    """Stages with chart items on their map, in the game's order: {key, name, silo, items}.

    An item's `chance` is its spawn probability, as in Vampire Survivors: unset
    or 1 always spawns (`guaranteed`), 0.5 may spawn. Chance 0 (four items on
    Imperial Bastion) never spawns, so those are left out and printed.
    `requiresUnlockedToSpawn` -> `collection` (spawns once unlocked).
    """
    missing = set(STAGE_MAPS) - set(stage_data)
    if missing:
        sys.exit(f"stages in STAGE_MAPS but not in STAGE_DATA: {sorted(missing)}")
    rows = []
    stages = sorted(STAGE_MAPS, key=lambda k: (stage_data[k][0].get("silos", [""])[0], stage_data[k][0].get("order", 0)))
    for key in stages:
        first = stage_data[key][0]
        silos = [SILOS[s] for s in first.get("silos") or [] if s in SILOS]
        if len(silos) != 1:
            sys.exit(f"{key}: expected one universe, got {first.get('silos')}")
        name = terms.get(f"stageLang/{{{key}}}stageName") or first.get("stageName") or key
        bundle = platform / f"{STAGE_MAPS[key]}.bundle"
        if not bundle.exists():
            sys.exit(f"{key}: no {bundle.name}")
        items: dict[str, dict] = {}
        skipped, never = set(), []
        for pickup in stage_pickups(bundle):
            gid = pickup["id"]
            if gid not in used:
                skipped.add(gid)
                continue
            chance = float(pickup["props"].get("chance", 1))
            if chance <= 0:
                never.append(gid)
                continue
            item = items.setdefault(gid, {"key": gid, "count": 0, "guaranteed": 0})
            item["count"] += 1
            if chance >= 1:
                item["guaranteed"] += 1
            if pickup["props"].get("requiresUnlockedToSpawn") == "true":
                item["collection"] = True
        note = f" (not on the chart: {', '.join(sorted(skipped))})" if skipped else ""
        if never:
            note += f" (chance 0, left out: {', '.join(never)})"
        if not items:
            print(f"  stage {name}: no chart items, left out{note}")
            continue
        print(f"  stage {name}: {len(items)} items{note}")
        rows.append({"key": key, "name": name, "silo": silos[0], "items": list(items.values())})
    return rows


def smart_text(text: str, terms: dict) -> str:
    """The game's {[STAT]} tokens -> their names (lang/smart/<STAT>: {[SAVE]} -> Save)."""
    def name(m: re.Match) -> str:
        found = terms.get(f"lang/smart/{m.group(1)}")
        if not found:
            sys.exit(f"no name for {{[{m.group(1)}]}}")
        return found
    return re.sub(r"\{\[(\w+)\]\}", name, text).strip()


# Stat token in a card's text -> the passive that raises the stat, where the
# passive's id is not WS_<token>: Glue (WS_SAVES) "reduces incoming damage", the Save stat.
STAT_PASSIVE = {"SAVE": "WS_SAVES"}


def arcana_rows(arcana_data: dict, terms: dict, used: list[str], weapon_ids: set[str]) -> list[dict]:
    """Tarot / Celestial Arcana cards with the chart items they concern: {id, name, description, silo, frame, items}.

    ARCANA_DATA's `weapons` is partly stale: its passives follow the cards'
    original texts (the raw `description`, Vampire Survivors wording), not the
    localized texts the game shows (IX - Daemon lists Golden Demon, its card
    talks about Corruption, Reload, Skill and Move). So a card's items are the
    passives behind the stats its in-game text names ({[STAT]} tokens), plus
    the weapons its `weapons` lists (X - Astartes's melee weapons). Its `items`
    holds pickups and is ignored. Cards with no chart item are left out.
    """
    rows = []
    for key, entry in arcana_data.items():
        first = entry[0] if isinstance(entry, list) else entry
        name = terms.get(f"arcanaLang/{{{key}}}name") or first.get("name") or key
        text = terms.get(f"arcanaLang/{{{key}}}description") or ""
        stats = [STAT_PASSIVE.get(t, f"WS_{t}") for t in re.findall(r"\{\[(\w+)\]\}", text)]
        weapons = [g for g in first.get("weapons") or [] if g in weapon_ids]
        listed = [g for g in dict.fromkeys(stats + weapons) if g in used]
        stale = [g for g in first.get("weapons") or [] if g not in weapon_ids and g not in stats]
        if stale:
            print(f"  arcana {name}: `weapons` also lists {', '.join(stale)}, not in its text; left out")
        silos = [SILOS[s] for s in first.get("silos") or [] if s in SILOS]
        if not listed:
            print(f"  arcana {name}: no chart items, left out")
            continue
        if len(silos) != 1:
            sys.exit(f"arcana {key}: expected one universe, got {first.get('silos')}")
        rows.append({
            "id": int(key),
            "name": name,
            "description": smart_text(terms.get(f"arcanaLang/{{{key}}}description") or first.get("description") or "", terms),
            "silo": silos[0],
            "frame": first["frameName"].removesuffix(".png"),
            "items": listed,
        })
    return sorted(rows, key=lambda r: (r["silo"], roman(r["name"].split()[0])))


def roman(numeral: str) -> int:
    """The card's number: "XIV" -> 14, "0" -> 0. Cards sort in deck order."""
    values = {"I": 1, "V": 5, "X": 10, "L": 50}
    total = 0
    for i, ch in enumerate(numeral):
        if ch not in values:
            return 0
        v = values[ch]
        total += -v if i + 1 < len(numeral) and values.get(numeral[i + 1], 0) > v else v
    return total


def icon_class(game_id: str) -> str:
    return "icon-" + game_id.lower().replace("_", "-")


def to_webp(image, out: Path, tmp: str) -> None:
    png = Path(tmp) / f"{out.stem}.png"
    image.save(png)
    subprocess.run(["cwebp", "-quiet", "-lossless", "-z", "9", str(png), "-o", str(out)], check=True)


def pick_sprite(candidates: list, atlas: str):
    """The sprite packed into `atlas` (names repeat across atlases), else the first."""
    for obj in candidates:
        sprite = obj.read()
        tex = sprite.m_RD.texture
        if tex and tex.read().m_Name.lower() == atlas.lower():
            return sprite
    return candidates[0].read()


def main(game_dir: str) -> None:
    assets = next(Path(game_dir).glob("*_Data/resources.assets"), None)
    if assets is None:
        sys.exit(f"no */resources.assets under {game_dir}")
    # Content updates pack their item atlases as Addressables bundles
    # (StreamingAssets/aa/<platform>/ws_broncos_persistent_assets_40k_items_broncos.bundle).
    # Loaded on their own: one environment with both breaks resources.assets.resS lookup.
    bundles = sorted(assets.parent.glob("StreamingAssets/aa/*/*_items_*.bundle"))
    env = UnityPy.load(str(assets))
    bundle_env = UnityPy.load(*map(str, bundles)) if bundles else None

    # Content updates ship their own tables next to the base ones, named after the
    # update's codename: weaponData_WS_BRONCOS (Free Update 1) extends WEAPON_DATA,
    # itemData_WS_BRONCOS extends ITEM_DATA. Base tables load first, then updates.
    tables: dict[str, dict] = {"WEAPON_DATA": {}, "ITEM_DATA": {}, "ARCANA_DATA": {}, "STAGE_DATA": {}}
    loaded: list[str] = []
    texts = []
    sprites: dict[str, list] = {}
    for obj in env.objects:
        if obj.type.name == "TextAsset":
            name = obj.peek_name()
            table = next((t for t in tables if name == t or name.lower().startswith(t.split("_")[0].lower() + "data_")), None)
            if table:
                texts.append((name != table, name, table, obj))
        elif obj.type.name == "Sprite":
            sprites.setdefault(obj.peek_name(), []).append(obj)
    for obj in bundle_env.objects if bundle_env else []:
        if obj.type.name == "Sprite":
            sprites.setdefault(obj.peek_name(), []).append(obj)
    for _, name, table, obj in sorted(texts, key=lambda t: (t[0], t[1])):
        script = obj.read().m_Script
        if isinstance(script, bytes):
            script = script.decode("utf-8-sig")
        tables[table].update(load_lenient_json(script.lstrip("\ufeff")))
        loaded.append(name)
    if "WEAPON_DATA" not in loaded:
        sys.exit("WEAPON_DATA not found")
    print("tables: " + ", ".join(loaded))

    # Level 1 carries the item's identity; later levels are stat deltas.
    entries = {gid: levels[0] for gid, levels in tables["WEAPON_DATA"].items()}
    # Relics and pickups (one entry each, not levelled), for legend icons only.
    for gid in LEGEND_ICONS:
        entry = tables.get("ITEM_DATA", {}).get(gid)
        if entry is None:
            sys.exit(f"{gid} not found in ITEM_DATA")
        entries[gid] = {**entry, "isPickup": True}

    evolutions = []
    used: list[str] = []

    def use(gid: str) -> None:
        if gid not in used:
            used.append(gid)

    for gid, e in entries.items():
        # `addEvolvedWeapon` (Archeotech, Exotic Weaponry) is left out: a weapon
        # picker that can turn into its evolved picker when an evolution chest
        # opens, not a base weapon and its evolution.
        result = e.get("evoInto")
        if not result:
            continue
        if result not in entries:
            print(f"skip {gid}: evolves into unknown {result}", file=sys.stderr)
            continue
        r = entries[result]
        # `requiresMax`: the passive must be at max level. Bladed Vortex spells it `Requires`.
        maxed = r.get("requiresMax") or []
        requires = (r.get("requires") or r.get("Requires") or []) + maxed
        if not requires:
            requires = e.get("evoSynergy") or []
        # Recipes with no passive have a trigger the chart explains in its legend:
        # "special" for a condition kept in game code (`hasUniqueRequirements`:
        # Long-Fusil, a character morph).
        trigger = "special" if r.get("hasUniqueRequirements") else None
        if not requires and trigger is None:
            sys.exit(f"{gid} -> {result}: no requirement in the data")
        evolutions.append(
            {
                "weapon": gid,
                "passives": list(dict.fromkeys(requires)),
                "max": [p for p in dict.fromkeys(requires) if p in maxed],
                "result": result,
                "trigger": trigger,
                # Gift: the base weapon is a character's starting weapon.
                "gift": bool(entries[result].get("isGiftEvo")),
            }
        )
        use(gid)
        for p in requires:
            use(p)
        use(result)
    for gid in LEGEND_ICONS:
        use(gid)

    terms = english_terms(env)

    # A weapon's damage types and status effects: every level's `damageType`
    # and `statusEffects` (a level can add one), in first-seen order.
    def levels_field(gid: str, field: str) -> list[str]:
        out: list[str] = []
        for level in tables["WEAPON_DATA"].get(gid, []):
            value = level.get(field)
            for v in value if isinstance(value, list) else [value] if value else []:
                if v not in out:
                    out.append(v)
        return out

    items = {}
    damage_types: dict[str, dict] = {}

    # A damage type's icon: a frame of the hit effect the game draws when a hit
    # of that type lands (WS_VFX atlas, VFX_Hit_Fire_1...), the one with the
    # most total opacity: frame 1 for most, a later one for Holy, whose glow
    # starts faint. The game has no other art per damage type; Instant Kill and
    # Healing have no hit effect.
    def damage_frame(d: str) -> str | None:
        pattern = re.compile("VFX_Hit_" + "".join(w.capitalize() for w in d.split("_")) + r"_\d+")
        frames = [n for n in sprites if pattern.fullmatch(n)]
        opacity = lambda n: sum(pick_sprite(sprites[n], "WS_VFX").image.convert("RGBA").getchannel("A").getdata())
        return max(frames, key=opacity) if frames else None
    status_effects: dict[str, dict] = {}
    for gid in used:
        e = entries[gid]
        silos = [SILOS[s] for s in e.get("silos") or [] if s in SILOS]
        kind = (
            "misc"
            if e.get("isPickup")
            else "passive"
            if e.get("frameName", "").startswith("Passive_")
            else "weapon"
        )
        item = {
            "name": NAME_OVERRIDES.get(gid) or e.get("name") or gid,
            "image": icon_class(gid),
            "type": kind,
            "evolved": bool(e.get("isEvolution")),
            "silos": silos,
        }
        if kind == "weapon":
            damage = [] if e.get("hideDamageType") else [
                d for d in levels_field(gid, "damageType") if d not in UNLISTED_DAMAGE
            ]
            status = levels_field(gid, "statusEffects")
            for d in damage:
                label = terms.get(f"damageLang/{{{d}}}name")
                if not label:
                    sys.exit(f"{gid}: damage type {d} has no English name")
                frame = damage_frame(d)
                damage_types[d] = {"label": label, "frame": frame}
            for st in status:
                # One term is spelled statusLAng.
                label = terms.get(f"statusLang/{{{st}}}name") or terms.get(f"statusLAng/{{{st}}}name")
                if not label:
                    sys.exit(f"{gid}: status effect {st} has no English name")
                status_effects[st] = {"label": label, "image": icon_class(f"WS_STATUS_{st}")}
            if damage:
                item["damage"] = damage
            if status:
                item["status"] = status
        items[gid] = item

    print("stages:")
    platform = next(assets.parent.glob("StreamingAssets/aa/Standalone*"))
    stages = stage_rows(tables["STAGE_DATA"], platform, terms, used)
    print("arcanas:")
    arcanas = arcana_rows(
        tables["ARCANA_DATA"], terms, used, {g for g in used if items[g]["type"] == "weapon"}
    )

    DATA_OUT.write_text(
        json.dumps(
            {
                "items": items,
                "evolutions": evolutions,
                "damageTypes": {
                    d: {"label": t["label"], **({"image": icon_class(f"WS_DAMAGE_{d}")} if t["frame"] else {})}
                    for d, t in damage_types.items()
                },
                "statusEffects": status_effects,
                "arcanas": [{k: v for k, v in a.items() if k != "frame"} for a in arcanas],
                "stages": stages,
            },
            indent=2,
        )
        + "\n"
    )

    css = []
    with tempfile.TemporaryDirectory() as tmp:
        for gid in used:
            e = entries[gid]
            frame = e["frameName"].removesuffix(".png")
            # The game matches frame names case-insensitively (W_BraceOfPistols -> W_BraceofPistols).
            candidates = sprites.get(frame) or next(
                (objs for n, objs in sprites.items() if n.lower() == frame.lower()), None
            )
            if not candidates:
                sys.exit(f"{gid}: sprite {frame} not found")
            sprite = pick_sprite(candidates, e.get("texture", ""))
            webp = Path(tmp) / f"{gid}.webp"
            to_webp(sprite.image, webp, tmp)
            data = base64.b64encode(webp.read_bytes()).decode()
            css.append(f".{icon_class(gid)} {{ background-image: url('data:image/webp;base64,{data}'); }}")

        # Damage type icons: a frame of each type's hit effect (damage_frame).
        for d, t in damage_types.items():
            print(f"damage type {t['label']}: icon {t['frame'] or 'none, no hit effect'}")
            if not t["frame"]:
                continue
            webp = Path(tmp) / f"{t['frame']}.webp"
            to_webp(pick_sprite(sprites[t["frame"]], "WS_VFX").image, webp, tmp)
            data = base64.b64encode(webp.read_bytes()).decode()
            css.append(f".{icon_class(f'WS_DAMAGE_{d}')} {{ background-image: url('data:image/webp;base64,{data}'); }}")

        # Status effect icons, from the game's WS_StatusIcons atlas.
        for st, effect in status_effects.items():
            frame = "Status_" + "_".join(w.capitalize() for w in st.split("_"))
            if frame not in sprites:
                sys.exit(f"status icon {frame} not found")
            webp = Path(tmp) / f"{frame}.webp"
            to_webp(pick_sprite(sprites[frame], "WS_StatusIcons").image, webp, tmp)
            data = base64.b64encode(webp.read_bytes()).decode()
            css.append(f".{effect['image']} {{ background-image: url('data:image/webp;base64,{data}'); }}")

        # Arcana cards (420x600), scaled to 56x80 like Vampire Survivors' cards.
        # Lossy: painted art where lossless costs several times the bytes.
        arcana_css = ["/* Generated by scripts/engineering/extract-warhammer.py: Tarot and Celestial Arcana cards, 56x80. */"]
        for a in arcanas:
            candidates = [o for o in sprites.get(a["frame"], []) if o.read().m_RD.texture.read().m_Name in ARCANA_ATLASES]
            if not candidates:
                sys.exit(f"arcana card {a['frame']} not found")
            png, webp = Path(tmp) / f"a{a['id']}.png", Path(tmp) / f"a{a['id']}.webp"
            candidates[0].read().image.resize((56, 80), Image.LANCZOS).save(png)
            subprocess.run(["cwebp", "-quiet", "-q", "82", "-m", "6", str(png), "-o", str(webp)], check=True)
            data = base64.b64encode(webp.read_bytes()).decode()
            arcana_css.append(f".icon-ws-arcana-{a['id']} {{ background-image: url('data:image/webp;base64,{data}'); }}")
        ARCANA_CSS.write_text("\n".join(arcana_css) + "\n")

        LOGO_DIR.mkdir(parents=True, exist_ok=True)
        for key, (frame, atlas) in LOGOS.items():
            if frame not in sprites:
                sys.exit(f"logo sprite {frame} not found")
            to_webp(pick_sprite(sprites[frame], atlas).image, LOGO_DIR / f"{key}.webp", tmp)

    CSS_OUT.parent.mkdir(parents=True, exist_ok=True)
    CSS_OUT.write_text("\n".join(css) + "\n")

    name = lambda gid: items[gid]["name"]
    for evo in evolutions:
        silos = "/".join(items[evo["weapon"]]["silos"])
        arrow = f"-> ({evo['trigger']})" if evo["trigger"] else "=> (gift)" if evo["gift"] else "="
        passives = " + ".join(name(p) + (" (max)" if p in evo["max"] else "") for p in evo["passives"])
        plus = f" + {passives}" if passives else ""
        print(f"[{silos}] {name(evo['weapon'])}{plus} {arrow} {name(evo['result'])}")
    for silo in SILOS.values():
        print(f"[{silo}] damage types:", ", ".join(sorted({damage_types[d]["label"] for i in items.values() if silo in i["silos"] for d in i.get("damage", [])})))
        print(f"[{silo}] status effects:", ", ".join(sorted({status_effects[st]["label"] for i in items.values() if silo in i["silos"] for st in i.get("status", [])})))
        for a in arcanas:
            if a["silo"] == silo:
                print(f"[{silo}] {a['name']}: {', '.join(name(g) for g in a['items'])}")
    print(
        f"wrote {DATA_OUT.relative_to(ROOT)}, {ARCANA_CSS.relative_to(ROOT)} ({len(arcanas)} cards), {CSS_OUT.relative_to(ROOT)} ({len(css)} icons)"
        f" and {len(LOGOS)} logos in {LOGO_DIR.relative_to(ROOT)}"
    )


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
