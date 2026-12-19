"use strict";
// Detect's choosing logic and the engine's input reading, with fake game controllers (no HID, no hardware).
// Run: cd app && npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Inputs, InputLog, detect, config, describe, utcStamp } = require("../engine/inputs.cjs");

const centered = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, slider: -1, dial: -1 };
const st = (axes = {}, buttons = []) => ({ axes: { ...centered, ...axes }, buttons: new Set(buttons) });

/** Fake hid.cjs Controllers. devices[id] = (t) => state | null (null = nothing sent yet). Like vJoy, a device only
 *  reports when its state changes. Time moves 20 ms per sleep. */
function rig(devices, { reportAtStart = true } = {}) {
  let t = 0;
  const last = new Map(), seen = new Set();
  const ctl = {
    polls: 0,
    poll(now, onReport) {
      ctl.polls++;
      for (const [id, fn] of Object.entries(devices)) {
        const s = fn(t);
        if (!s) continue;
        const key = JSON.stringify([s.axes, [...s.buttons]]);
        if (last.get(id) === key && seen.has(id)) continue;
        if (!reportAtStart && !seen.has(id) && t === 0) continue;
        last.set(id, key); seen.add(id);
        ctl.states.set(id, s);
        if (onReport) onReport(id, s);
      }
    },
    states: new Map(),
    state: (id) => ctl.states.get(id) || null,
    ids: () => Object.keys(devices),
    has: (id) => id in devices,
    close() { ctl.closed = true; },
  };
  return { controllers: ctl, sleep: async (ms) => { t += ms / 1000; }, clock: () => t, now: () => t };
}

test("axis: picks the axis that moved most, on the right device, not a small wobble elsewhere", async () => {
  const r = rig({
    "vjoy-1": (t) => st({ x: t > 0.2 ? 0.1 : 0 }),                      // a little wobble
    "vjoy-2": (t) => st({ ry: t > 0.3 ? 0.95 : 0, x: 0.12 }),           // pulled back hard on Ry (winmm can't see Ry)
  });
  const got = await detect("axis", { ...r, seconds: 5 });
  assert.deepEqual(got, { device: "vjoy-2", axis: "ry", invert: false, name: "vJoy 2" });
  assert.ok(r.now() < 1.5, `answers early once the move is clear (took ${r.now()} s)`);
});

test("axis: moving the negative way when asked for + sets invert", async () => {
  // a throttle on a slider that rests full back (+1) and reads lower when pushed forward
  const r = rig({ "vjoy-3": (t) => st({ slider: t > 0.2 ? -0.9 : 1 }) });
  assert.deepEqual(await detect("axis", { ...r }), { device: "vjoy-3", axis: "slider", invert: true, name: "vJoy 3" });
});

test("axis: a device that had not reported before Detect: its first report is where it rests", async () => {
  const r = rig({ "vjoy-1": (t) => (t < 0.2 ? null : st({ z: t > 0.4 ? 0.9 : 0.1 })) });
  assert.deepEqual(await detect("axis", { ...r }), { device: "vjoy-1", axis: "z", invert: false, name: "vJoy 1" });
});

test("axis: nothing moved enough within the time -> error, after the full time", async () => {
  const r = rig({ "vjoy-1": (t) => st({ x: t > 1 ? 0.05 : 0 }) });
  const got = await detect("axis", { ...r, seconds: 5 });
  assert.ok(got.error);
  assert.ok(r.now() >= 5);
});

test("no game controllers at all", async () => {
  assert.deepEqual(await detect("axis", rig({})), { error: "No game controllers found." });
});

test("button: buttons above 32 count (Sub's boost: virtual joystick 1 button 62)", async () => {
  const r = rig({ "vjoy-1": (t) => st({}, t > 0.5 ? [62] : []) });
  assert.deepEqual(await detect("button", { ...r }), { device: "vjoy-1", button: 62, name: "vJoy 1" });
});

test("button: first newly pressed; one already held at the start does not count; two at once -> the lowest", async () => {
  const r = rig({
    "vjoy-1": () => st({}, [5]),                                       // held all along
    "vjoy-2": (t) => st({}, t > 0.5 ? [100, 12] : []),
  });
  assert.deepEqual(await detect("button", { ...r }), { device: "vjoy-2", button: 12, name: "vJoy 2" });
});

test("button: a device that had not reported yet: its first report is the press, mixed with held toggles (Sub's vJoy 1)", async () => {
  // measured 2026-12-18: vJoy 1 sent nothing until boost; then [31 49 62], then [31 49] on release (31, 49 = JG toggles)
  const r = rig({ "vjoy-1": (t) => (t < 0.4 ? null : st({}, t < 0.7 ? [31, 49, 62] : [31, 49])) });
  assert.deepEqual(await detect("button", { ...r }), { device: "vjoy-1", button: 62, name: "vJoy 1" });
});

test("button: real names come from the controllers (product string)", async () => {
  const r = rig({ "346e:1101": (t) => st({}, t > 0.2 ? [4] : []) });
  r.controllers.name = (id) => (id === "346e:1101" ? "MOZA AB6 Base" : id);
  assert.deepEqual(await detect("button", { ...r }), { device: "346e:1101", button: 4, name: "MOZA AB6 Base" });
});

test("button: held at the start, let go, pressed again -> counts", async () => {
  const r = rig({ "vjoy-1": (t) => st({}, t < 0.3 || t > 0.6 ? [3] : []) });
  assert.deepEqual(await detect("button", { ...r }), { device: "vjoy-1", button: 3, name: "vJoy 1" });
});

test("button: axes moving do not answer a button detect", async () => {
  const r = rig({ "vjoy-1": (t) => st({ y: t > 0.1 ? 1 : 0 }) });
  assert.ok((await detect("button", { ...r, seconds: 1 })).error);
});

test("config: empty device or a bad axis/button = not set up; old winmm settings are ignored", () => {
  assert.equal(config({ pitch_device: "", pitch_axis: "y" }, "pitch"), null);
  assert.equal(config({ pitch_device: "vjoy-1", pitch_axis: "u" }, "pitch"), null);
  assert.equal(config({ pitch_joy: 1, pitch_axis: "y" }, "pitch"), null);
  assert.equal(config({ brake_device: "vjoy-1", brake_button: 129 }, "brake"), null);
  assert.deepEqual(config({ pitch_device: "vjoy-1", pitch_axis: "rz", pitch_invert: true }, "pitch"), { device: "vjoy-1", axis: "rz", invert: true });
  assert.deepEqual(config({ boost_device: "vjoy-1", boost_button: 62 }, "boost"), { device: "vjoy-1", button: 62 });
  assert.equal(describe(config({ pitch_device: "vjoy-1", pitch_axis: "rz", pitch_invert: true }, "pitch")), "vJoy 1 axis Rz inverted");
});

test("Inputs: values, invert, buttons above 32, null until a report and when not set up", () => {
  let reported = false;
  const r = rig({ "vjoy-1": () => (reported ? st({ y: 1, slider: 1 }, [7, 62]) : null) });
  const inp = new Inputs({ pitch_device: "vjoy-1", pitch_axis: "y", thrust_device: "vjoy-1", thrust_axis: "slider", thrust_invert: true,
    brake_device: "vjoy-1", brake_button: 7, boost_device: "vjoy-1", boost_button: 62 }, r.controllers);
  inp.tick(1);
  assert.equal(inp.pitch, null);
  reported = true;
  inp.tick(2);
  assert.equal(inp.pitch, 1);
  assert.equal(inp.thrust, -1);
  assert.equal(inp.brake, true);
  assert.equal(inp.boost, true);
  inp.close();
  assert.ok(r.controllers.closed);
});

test("Inputs: nothing set up opens nothing", () => {
  const inp = new Inputs({}, { poll() { throw new Error("should not poll"); } });
  inp.tick(1);
  assert.equal(inp.pitch, null);
  assert.equal(inp.ctl, null);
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
