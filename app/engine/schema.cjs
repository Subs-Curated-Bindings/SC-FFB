"use strict";
// Reads the telemetry feed's schema out of the player's own StarCitizen.exe, so the repo never ships CIG's files.
//
// The game embeds its protobuf FileDescriptorProtos. Each starts with field 1 (the file name), i.e.
// 0x0A <len> "sc/game/telemetry/v1/<x>.proto". From there, walk FileDescriptorProto fields until the first byte that
// cannot be one: that is the descriptor's end. Read-only on the exe. Port of schema.py (itself a port of
// sc-data-mirror's extract-schema.js).
// The result is cached per game build in <data>/schema/, so the 100+ MB exe is only read once per patch. The cache
// file is the same FileDescriptorSet bytes schema.py writes, so the two versions can share one cache.
const fs = require("fs");
const path = require("path");
const descriptor = require("protobufjs/ext/descriptor");

const DEFAULT_GAME = "C:\\Program Files\\Roberts Space Industries\\StarCitizen\\LIVE";
// FileDescriptorProto field number -> wire type
const FIELDS = { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 2, 7: 2, 8: 2, 9: 2, 10: 0, 11: 0, 12: 2, 14: 0 };

function varint(b, i) {
  let v = 0, shift = 0;
  for (;;) {
    if (i >= b.length) return null;
    const byte = b[i++];
    v += (byte & 0x7f) * 2 ** shift;
    shift += 7;
    if (!(byte & 0x80) || shift >= 64) return [v, i];
  }
}

/** Where the FileDescriptorProto starting at `start` ends. */
function end(b, start) {
  let i = start, seenName = false;
  while (i < b.length) {
    const t = varint(b, i);
    if (!t) break;
    const [tag, j] = t;
    const fno = Math.floor(tag / 8), wt = tag % 8;
    if (FIELDS[fno] !== wt) break;
    if (fno === 1) {
      if (seenName) break;
      seenName = true;
    }
    if (wt === 2) {
      const ln = varint(b, j);
      if (!ln || ln[1] + ln[0] > b.length || ln[0] > 5000000) break;
      i = ln[1] + ln[0];
    } else {
      const v = varint(b, j);
      if (!v) break;
      i = v[1];
    }
  }
  return i;
}

function encodeVarint(n) {
  const out = [];
  while (n > 0x7f) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
  out.push(n);
  return Buffer.from(out);
}

/** -> FileDescriptorSet bytes with every sc/game/telemetry .proto embedded in the exe, dependencies first. */
function extract(exe) {
  const b = fs.readFileSync(exe);
  const names = [...new Set([...b.toString("latin1").matchAll(/sc\/game\/telemetry\/v\d+\/[a-z_0-9/]+\.proto/g)].map((m) => m[0]))].sort();
  const files = new Map(); // name -> { raw, deps }
  for (const name of names) {
    const at = b.indexOf(Buffer.concat([Buffer.from([0x0a, name.length]), Buffer.from(name, "latin1")]));
    if (at >= 0) { // the name also appears as plain text; only the 0x0A copy is a descriptor
      const raw = b.subarray(at, end(b, at));
      files.set(name, { raw, deps: descriptor.FileDescriptorProto.decode(raw).dependency || [] });
    }
  }
  if (!files.size) throw new Error(`no telemetry schema in ${exe}: has CIG removed or renamed the feed?`);
  const ordered = [], done = new Set();
  const add = (n) => {
    if (done.has(n) || !files.has(n)) return;
    for (const dep of files.get(n).deps) add(dep);
    done.add(n);
    ordered.push(files.get(n).raw);
  };
  for (const n of files.keys()) add(n);
  // FileDescriptorSet = repeated field 1 (FileDescriptorProto): each descriptor's bytes, as the game embeds them
  return Buffer.concat(ordered.flatMap((raw) => [Buffer.from([0x0a]), encodeVarint(raw.length), raw]));
}

function version(gameDir) {
  try {
    const man = JSON.parse(fs.readFileSync(path.join(gameDir, "build_manifest.id"), "utf8"));
    const v = (man && (man.Data || man)).Version;
    return v === undefined ? "unknown" : v;
  } catch {
    return "unknown";
  }
}

/** -> FileDescriptorSet bytes for the installed game, from the cache or read out of the exe. */
function load(gameDir, cacheDir, log = console.log) {
  gameDir = gameDir || DEFAULT_GAME;
  const exe = path.join(gameDir, "Bin64", "StarCitizen.exe");
  const ver = version(gameDir);
  const cached = path.join(cacheDir, `descriptors-${ver}.bin`);
  if (ver !== "unknown" && fs.existsSync(cached)) return fs.readFileSync(cached);
  if (!fs.existsSync(exe)) throw new Error(`Star Citizen not found at ${gameDir}: set game_dir in settings.json`);
  log(`schema: reading the telemetry schema from ${exe} (game ${ver}), once per patch`);
  const data = extract(exe);
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(cached, data);
  return data;
}

module.exports = { DEFAULT_GAME, extract, load, version };

if (require.main === module) {
  // node schema.cjs [game dir] [cache dir]: list what the schema holds
  const set = descriptor.FileDescriptorSet.decode(load(process.argv[2], process.argv[3] || path.join(__dirname, "..", "..", "schema")));
  for (const f of set.file) console.log(f.name, f.messageType.length, "messages", f.enumType.length, "enums");
}
