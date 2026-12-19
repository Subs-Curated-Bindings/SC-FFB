"use strict";
// Detect's choosing logic and the engine's input reading, with fake joysticks (no winmm, no hardware).
// Run: cd app && node --test test/
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Inputs, InputLog, detect, config, utcStamp } = require("../engine/inputs.cjs");

const MID = 32768;
const rest = (over = {}) => ({ x: MID, y: MID, z: MID, r: MID, u: 0, v: 0, buttons: 0, ...over });

/** A fake set of joysticks: sticks[id] = (t) => reading | null; ids not listed are absent. Time moves 20 ms per sleep. */
function rig(sticks) {
  let t = 0;
  return {
    read: (id) => (sticks[id] ? sticks[id](t) : null),
    sleep: async (ms) => { t += ms / 1000; },
    clock: () => t,
    now: () => t,
  };
}

test("axis: picks the axis that moved most, on the right joystick, not a small wobble elsewhere", async () => {
  const r = rig({
    0: (t) => rest({ x: MID + (t > 0.2 ? 3000 : 0) }),                 // a little wobble on joystick 0
    2: (t) => rest({ y: t > 0.3 ? 64000 : MID, x: MID + 4000 }),        // joystick 2 pulled back hard on Y
  });
  const got = await detect("axis", { ...r, seconds: 5 });
  assert.deepEqual(got, { joy: 2, axis: "y", invert: false });
  assert.ok(r.now() < 1.5, `answers early once the move is clear (took ${r.now()} s)`);
});

test("axis: moving the negative way when asked for + sets invert", async () => {
  // a throttle that rests full back (z high) and reads LOWER when pushed forward
  const r = rig({ 1: (t) => rest({ z: t > 0.2 ? 2000 : 65535 }) });
  assert.deepEqual(await detect("axis", { ...r }), { joy: 1, axis: "z", invert: true });
});

test("axis: measured from where it rested, so an axis parked at one end is not the answer", async () => {
  const r = rig({ 0: (t) => rest({ u: 65535, r: t > 0.1 ? MID + 20000 : MID }) });
  assert.deepEqual(await detect("axis", { ...r }), { joy: 0, axis: "r", invert: false });
});

test("axis: nothing moved enough within the time -> error, after the full time", async () => {
  const r = rig({ 0: () => rest({ x: MID + 2000 }) });
  const got = await detect("axis", { ...r, seconds: 5 });
  assert.ok(got.error);
  assert.ok(r.now() >= 5);
});

test("axis: no joysticks at all", async () => {
  assert.deepEqual(await detect("axis", rig({})), { error: "No joysticks found." });
});

test("button: first newly pressed button; one already held at the start does not count", async () => {
  const r = rig({
    1: () => rest({ buttons: 1 << 4 }),                                 // button 5 held all along
    3: (t) => rest({ buttons: t > 0.5 ? (1 << 11) | (1 << 13) : 0 }),   // 12 and 14 pressed together: lowest wins
  });
  assert.deepEqual(await detect("button", { ...r }), { joy: 3, button: 12 });
});

test("button: held at the start, let go, pressed again -> counts", async () => {
  const r = rig({ 0: (t) => rest({ buttons: t < 0.3 || t > 0.6 ? 1 << 2 : 0 }) });
  assert.deepEqual(await detect("button", { ...r }), { joy: 0, button: 3 });
});

test("button: axes moving do not answer a button detect", async () => {
  const r = rig({ 0: (t) => rest({ y: t > 0.1 ? 65535 : MID }) });
  assert.ok((await detect("button", { ...r, seconds: 1 })).error);
});

test("config: -1 joystick or a bad axis = not set up", () => {
  assert.equal(config({ pitch_joy: -1, pitch_axis: "y" }, "pitch"), null);
  assert.equal(config({ pitch_joy: 1, pitch_axis: "q" }, "pitch"), null);
  assert.deepEqual(config({ pitch_joy: 1, pitch_axis: "y", pitch_invert: true }, "pitch"), { joy: 1, axis: "y", invert: true });
  assert.deepEqual(config({ brake_joy: 2, brake_button: 7 }, "brake"), { joy: 2, button: 7 });
});

test("Inputs: normalized values, invert, buttons, null when not set up; one read per joystick per tick", () => {
  let reads = 0;
  const read = (id) => {
    reads++;
    return id === 1 ? rest({ y: 65535, z: 0, buttons: 1 << 6 }) : null;
  };
  const inp = new Inputs({ pitch_joy: 1, pitch_axis: "y", thrust_joy: 1, thrust_axis: "z", thrust_invert: true,
    brake_joy: 1, brake_button: 7, boost_joy: -1, boost_button: 1 }, read);
  inp.tick(100);
  assert.equal(reads, 1);
  assert.ok(Math.abs(inp.pitch - 1) < 0.001);
  assert.equal(inp.thrust, 1);
  assert.equal(inp.brake, true);
  assert.equal(inp.boost, null);
});

test("Inputs: a missing joystick reads null and is retried every 3 s, not every tick", () => {
  let reads = 0;
  const inp = new Inputs({ pitch_joy: 9, pitch_axis: "y" }, () => { reads++; return null; });
  for (let t = 0; t < 2.9; t += 0.02) inp.tick(t);
  assert.equal(reads, 1);
  assert.equal(inp.pitch, null);
  inp.tick(3.01);
  assert.equal(reads, 2);
});

test("Inputs: nothing set up reads nothing", () => {
  const inp = new Inputs({}, () => { throw new Error("should not read"); });
  inp.tick(1);
  assert.equal(inp.pitch, null);
});

test("InputLog: header once, ~20 Hz rows, UTC HH:MM:SS.mmm, blanks for unset", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "scffb-")), "inputs.csv");
  const t0 = Date.UTC(2026, 11, 18, 23, 5, 9, 120) / 1000;
  const inputs = { pitch: 0.5, thrust: null, brake: true, boost: false };
  const trigger = { ok: true, x: -0.25, y: 0.125 };
  let lg = new InputLog(file);
  for (let i = 0; i < 50; i++) lg.tick(t0 + i * 0.02, inputs, trigger);   // 1 s of 50 Hz ticks
  lg.close();
  lg = new InputLog(file);   // appending: no second header
  lg.close();
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.equal(lines[0], "utc,pitch,thrust,brake,boost,stick_x,stick_y");
  assert.equal(lines.filter((l) => l.startsWith("utc")).length, 1);
  assert.ok(lines.length - 1 >= 19 && lines.length - 1 <= 21, `${lines.length - 1} rows in 1 s`);
  assert.equal(lines[1], "23:05:09.120,0.500,,1,0,-0.250,0.125");
  assert.equal(utcStamp(t0), "23:05:09.120");
  const z = path.join(path.dirname(file), "zero.csv");
  lg = new InputLog(z);
  lg.tick(t0, { pitch: -0.0001, thrust: -0, brake: null, boost: null }, null);
  lg.close();
  assert.equal(fs.readFileSync(z, "utf8").trim().split("\n")[1], "23:05:09.120,0.000,0.000,,,,");
});
