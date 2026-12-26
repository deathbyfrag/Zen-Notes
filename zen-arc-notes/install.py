#!/usr/bin/env python3
"""Copy Zen Arc Notes into a Zen profile that already has Sine.

Usage: python3 install.py "/path/to/zen/profile"   (close Zen first)
"""
import json, shutil, sys
from pathlib import Path

if len(sys.argv) != 2:
    sys.exit(__doc__)
here = Path(__file__).resolve().parent
mods = Path(sys.argv[1]).expanduser() / "chrome" / "sine-mods"
if not mods.is_dir():
    sys.exit(f"{mods} not found. Check the profile path and that Sine is installed.")

manifest = json.loads((here / "theme.json").read_text(encoding="utf-8"))
target = mods / manifest["id"]
shutil.copytree(here, target, dirs_exist_ok=True,
                ignore=shutil.ignore_patterns("src", "node_modules", "install.py"))

index = mods / "mods.json"
data = json.loads(index.read_text(encoding="utf-8")) if index.exists() else {}
if index.exists():
    shutil.copy(index, mods / "mods.json.bak")
data[manifest["id"]] = {**manifest, "enabled": True, "no-updates": True}
index.write_text(json.dumps(data, indent=2), encoding="utf-8")
print(f"Installed to {target}. Turn on unsafe JavaScript in Sine's settings, then restart Zen.")
