#!/usr/bin/env python3
"""
Save named sprites from a Unity game install as PNG files, for new chart icons.

  uv run --no-project --with UnityPy==1.25.4 --with Pillow \\
    scripts/engineering/export-sprites.py "<game dir>" <out dir> <sprite>[=<file name>] ...

<sprite> is the entry's `frameName` without .png (the VS extractor's "not on
the chart" report prints it). <file name> becomes the icon's CSS class once the
folder goes through convert-to-webp.sh (which also trims empty borders) and
gen-icons-webp.sh: ex_cannon1=Garneton gives Garneton.png -> .icon-Garneton.

Searches resources.assets, sharedassets*.assets and every non-audio
Addressables bundle (DLC icons live in bundles). Sprite names are matched
ignoring case; when several atlases hold one, the first found wins and the
others are printed. Works for Vampire Survivors and Warhammer Survivors.
"""

import sys
from pathlib import Path

import UnityPy


def main(game_dir: str, out_dir: str, wanted: list[str]) -> None:
    game = Path(game_dir)
    data_dir = next(game.glob("*_Data"), None)
    if data_dir is None:
        sys.exit(f"no *_Data folder under {game}")
    names = dict(w.split("=", 1) if "=" in w else (w, w) for w in wanted)
    lower = {k.lower(): k for k in names}
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    files = [data_dir / "resources.assets", *sorted(data_dir.glob("sharedassets*.assets"))]
    for platform in sorted((data_dir / "StreamingAssets" / "aa").glob("Standalone*")):
        files += [b for b in sorted(platform.glob("*.bundle")) if "audio" not in b.name]
        break  # Linux and Windows copies are identical
    found: dict[str, str] = {}
    for path in files:
        try:
            env = UnityPy.load(str(path))
        except Exception:
            continue
        for obj in env.objects:
            if obj.type.name != "Sprite":
                continue
            key = lower.get((obj.peek_name() or "").lower())
            if not key:
                continue
            sprite = obj.read()
            try:
                atlas = sprite.m_RD.texture.read().m_Name
            except Exception:
                atlas = "?"
            where = f"{atlas} in {path.name}"
            if key in found:
                print(f"  {key}: also in {where}, kept {found[key]}")
                continue
            target = out / f"{names[key]}.png"
            sprite.image.save(target)
            found[key] = where
            print(f"{key} -> {target} ({sprite.image.width}x{sprite.image.height}, {where})")
    missing = [k for k in names if k not in found]
    if missing:
        sys.exit(f"not found: {', '.join(missing)}")


if __name__ == "__main__":
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2], sys.argv[3:])
