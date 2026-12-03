"""Reads the telemetry feed's schema out of the player's own StarCitizen.exe, so the repo never ships CIG's files.

The game embeds its protobuf FileDescriptorProtos. Each starts with field 1 (the file name), i.e.
0x0A <len> "sc/game/telemetry/v1/<x>.proto". From there, walk FileDescriptorProto fields until the first byte that
cannot be one: that is the descriptor's end. Read-only on the exe. Port of sc-data-mirror's extract-schema.js.
The result is cached per game build in schema/, so the 100+ MB exe is only read once per patch.
"""
import json
import os
import re

from google.protobuf import descriptor_pb2

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, "schema")
DEFAULT_GAME = r"C:\Program Files\Roberts Space Industries\StarCitizen\LIVE"
FIELDS = {1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 2, 10: 0, 11: 0, 12: 2, 14: 0}   # field -> wire type


def _varint(b, i):
    v = shift = 0
    while True:
        if i >= len(b):
            return None
        byte = b[i]
        i += 1
        v |= (byte & 0x7F) << shift
        shift += 7
        if not byte & 0x80 or shift >= 64:
            return v, i


def _end(b, start):
    """Where the FileDescriptorProto starting at `start` ends."""
    i, seen_name = start, False
    while i < len(b):
        t = _varint(b, i)
        if not t:
            break
        tag, j = t
        fno, wt = tag >> 3, tag & 7
        if FIELDS.get(fno) != wt:
            break
        if fno == 1:
            if seen_name:
                break
            seen_name = True
        if wt == 2:
            ln = _varint(b, j)
            if not ln or ln[1] + ln[0] > len(b) or ln[0] > 5_000_000:
                break
            i = ln[1] + ln[0]
        else:
            v = _varint(b, j)
            if not v:
                break
            i = v[1]
    return i


def extract(exe):
    """-> FileDescriptorSet bytes with every sc/game/telemetry .proto embedded in the exe, dependencies first."""
    b = open(exe, "rb").read()
    names = sorted(set(m.group().decode() for m in re.finditer(rb"sc/game/telemetry/v\d+/[a-z_0-9/]+\.proto", b)))
    files = {}
    for name in names:
        at = b.find(bytes([0x0A, len(name)]) + name.encode())
        if at >= 0:                       # the name also appears as plain text; only the 0x0A copy is a descriptor
            files[name] = descriptor_pb2.FileDescriptorProto.FromString(b[at:_end(b, at)])
    if not files:
        raise RuntimeError(f"no telemetry schema in {exe}: has CIG removed or renamed the feed?")
    ordered, done = [], set()

    def add(n):
        if n in done or n not in files:
            return
        for dep in files[n].dependency:
            add(dep)
        done.add(n)
        ordered.append(files[n])
    for n in files:
        add(n)
    return descriptor_pb2.FileDescriptorSet(file=ordered).SerializeToString()


def _version(game_dir):
    try:
        man = json.load(open(os.path.join(game_dir, "build_manifest.id"), encoding="utf-8"))
        return (man.get("Data") or man).get("Version", "unknown")
    except (OSError, ValueError, AttributeError):
        return "unknown"


def load(game_dir=None, log=print):
    """-> FileDescriptorSet bytes for the installed game, from the cache or read out of the exe."""
    game_dir = game_dir or DEFAULT_GAME
    exe = os.path.join(game_dir, "Bin64", "StarCitizen.exe")
    version = _version(game_dir)
    cached = os.path.join(CACHE, f"descriptors-{version}.bin")
    if version != "unknown" and os.path.exists(cached):
        return open(cached, "rb").read()
    if not os.path.exists(exe):
        raise RuntimeError(f"Star Citizen not found at {game_dir}: set game_dir in settings.json")
    log(f"schema: reading the telemetry schema from {exe} (game {version}), once per patch")
    data = extract(exe)
    os.makedirs(CACHE, exist_ok=True)
    open(cached, "wb").write(data)
    return data


if __name__ == "__main__":
    import sys
    fds = descriptor_pb2.FileDescriptorSet.FromString(load(sys.argv[1] if len(sys.argv) > 1 else None))
    for f in fds.file:
        print(f.name, len(f.message_type), "messages", len(f.enum_type), "enums")
