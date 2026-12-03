# Replay tests

Plays recorded Star Citizen telemetry to a bridge, so a change can be checked without the game or the base.

- `replay.py <port> [frames.ndjson]` serves one gRPC stream at the original pace, then exits. Between segments it
  sends nothing for 2 s, so every segment starts cold.
- `bridge.py --fake` logs every command it would send to the base (`fakebase.py`) instead of sending it.
- `replay-frames.ndjson`: 6 segments from 2026-12-02. C2 crash, missile mode switch, missile strike, boost straight,
  flares + chaff, Gladius crash + death.
- `replay-systems.ndjson`, built by `make_systems_frames.py` from the recorder's file: touchdown, gear cycle, boost
  running dry, thruster damage, plus ONE SYNTHETIC segment (decoupled, low fuel, cooling warning, doors, quantum
  speed) that only proves the code runs.

## Compare two versions

```
.venv/Scripts/python tests/replay.py 2950 &
timeout 140 .venv/Scripts/python -u bridge.py --fake --port 2950 --fire-joy 15 --stick-x yaw --log tests/after.log
```

Do the same with the old version into `tests/before.log`. Then compare:

1. The event lines in order: IMPACT, DESTROYED, MISSILE, launched, ship, FLIGHT READY. These must match exactly.
2. The count of `FB` commands per effect number. These match within a few percent.

`node app/tools/compare-logs.cjs tests/before.log tests/after.log` does both checks. The JavaScript engine takes the
same flags (`node app/engine/bridge.cjs --fake --port 2950 ...`), so a Python log and a JS log compare the same way.
Start the bridges before the replay when comparing the two languages: then both see the same cold start.

Lines such as G load, thrusters and push are refreshed every 0.25 s, so their exact timing varies from run to run.
Do not expect an exact diff of the whole log.

**Use a fresh log file per run, and run one bridge per log.** On 2026-12-03 a dry-run bridge that was still running
wrote into the same baseline log and doubled its events. Use `--fire-joy 15` (no such joystick), so the stick reads
centred and no gun fires.
