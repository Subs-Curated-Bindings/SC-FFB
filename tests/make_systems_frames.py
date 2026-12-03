"""Builds tests/replay-systems.ndjson: recorded moments for the ship-systems effects (systems.py), plus one
SYNTHETIC segment for the fields that never changed in a recording (decoupled, low fuel, cooling warning). The
synthetic one only proves the code paths run; it says nothing about what the game sends.

usage: .venv/Scripts/python tests/make_systems_frames.py <recorder frames.ndjson> [more recordings...]
The 2026-12-02 recordings: .recycle/2026-12-02/sc-telemetry-spike (the Galaxy quantum jump, 15:11-17:44) and
.recycle/2026-12-02/sc-telemetry-ab6 (everything else, 18:46-00:33).
"""
import base64
import datetime
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import schema  # noqa: E402
import telemetry  # noqa: E402
telemetry.load_schema(schema.load())

DAY = (2026, 12, 2)
SEGMENTS = [("15:45:20", "15:45:36", "Galaxy quantum spool + entry"),
            ("15:48:12", "15:48:26", "Galaxy quantum exit"),
            ("22:04:30", "22:04:52", "Avenger touchdown, sinking 5.4 m/s"),
            ("21:11:04", "21:11:22", "Avenger gear down then up"),
            ("19:49:18", "19:49:32", "Avenger boost runs dry"),
            ("22:19:18", "22:19:36", "Gladius thrusters damaged (thr MINOR_ON)"),
            ("22:20:00", "22:20:16", "SYNTHETIC: decoupled, low fuel, cooling")]


def ms(hms):
    h, m, s = map(int, hms.split(":"))
    return int(datetime.datetime(*DAY, h, m, s).timestamp() * 1000)


def synthetic(raw, dt):
    m = telemetry.Resp.FromString(raw)
    v = m.vehicle.state
    if 2 <= dt < 7:
        v.flight.settings.ifcs_coupled.active = False
    if 4 <= dt < 11:
        v.flight.instruments.hydrogen_fuel = 0.04
    if 7 <= dt < 13:
        v.annunciators.cool = 4                       # MINOR_ON
    return m.SerializeToString()


spans = [(ms(a), ms(b), i, note) for i, (a, b, note) in enumerate(SEGMENTS)]
out = []
last = None
for path in sys.argv[1:]:
    for line in open(path):
        d = json.loads(line)
        for t0, t1, i, note in spans:
            if t0 <= d["t"] < t1 and d["b"] != last:
                raw = base64.b64decode(d["b"])
                if note.startswith("SYNTHETIC"):
                    raw = synthetic(raw, (d["t"] - t0) / 1000)
                out.append({"t": d["t"], "seg": i, "b": base64.b64encode(raw).decode()})
        last = d["b"]
out.sort(key=lambda f: (f["seg"], f["t"]))
with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "replay-systems.ndjson"), "w") as f:
    for o in out:
        f.write(json.dumps(o) + "\n")
print(len(out), "frames;", ", ".join(f"{i}: {sum(o['seg'] == i for o in out)}" for i in range(len(SEGMENTS))))
