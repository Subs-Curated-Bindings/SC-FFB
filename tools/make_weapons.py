"""Build weapons.json (ship gun -> fire rate, fire type, damage per shot, energy or ballistic) from a scunpacked
items.json. Re-run after a patch.

usage: .venv/Scripts/python make_weapons.py <path to scunpacked-data/items.json>
"""
import json
import os
import sys

items = json.load(open(sys.argv[1], encoding="utf-8"))
out = {}
for it in items:
    if it.get("type") != "WeaponGun" or it.get("subType") != "Gun":
        continue
    w = (it.get("stdItem") or {}).get("Weapon") or {}
    modes = w.get("Modes") or []
    if not modes:
        continue
    m = modes[0]
    out[it["className"].lower()] = {
        "name": it.get("name", ""),
        "size": it.get("size", 0),
        "rpm": m.get("RoundsPerMinute") or w.get("RateOfFire") or 0,
        "fire": m.get("FireType", ""),          # rapid | sequence | single | charged | beam
        "alpha": round(m.get("Alpha") or 0, 1),  # damage per shot
        "energy": "Capacitor" in w,             # energy guns draw from a capacitor, ballistic from ammo
    }
dst = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "weapons.json")
json.dump(out, open(dst, "w", encoding="utf-8"), indent=1, sort_keys=True)
print(f"{len(out)} guns -> {dst}")
