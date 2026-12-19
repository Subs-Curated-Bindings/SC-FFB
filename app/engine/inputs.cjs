"use strict";
// The pilot's own inputs, learned in Settings > Flight inputs: stick pitch, forward/back thrust, space brake, boost.
// The feed gives the size of a G pull but not its direction (no orientation), so a retro-thrust stop (eyeballs out,
// red-out) looks the same as a flip-and-burn (eyeballs in, blackout), and a pull-up the same as a push-over. These
// inputs say which way the pilot is pulling. Today they are only read and logged (--input-log); no force uses them yet.
//
// Inputs are read from the HID API (hid.cjs): every button (vJoy: 128) and axis (X Y Z Rx Ry Rz Slider Dial). winmm,
// which the fire buttons still use, stops at 32 buttons and 6 axes, and Joystick Gremlin profiles put grip buttons
// higher (Sub: boost = virtual joystick 1 button 62). Behind Joystick Gremlin + HidHide the devices are vJoy's,
// named the way JG names them: vjoy-1 = "virtual joystick 1".
//
// Settings (settings.json or flags), device "" = not set up:
//   pitch-device, pitch-axis (x y z rx ry rz slider dial), pitch-invert   -1..1, + = stick pulled back
//   thrust-device, thrust-axis, thrust-invert                             -1..1, + = forward thrust
//   brake-device, brake-button (1-128)                                    true while held
//   boost-device, boost-button                                            true while held
// A value is null until its device has sent a report: vJoy only reports when Joystick Gremlin changes something.
const fs = require("fs");
const { log } = require("./common.cjs");
const { AXES, AXIS_LABEL, deviceLabel } = require("./hid.cjs");

const INPUTS = {
  pitch: { kind: "axis", ask: "Pull the stick all the way back (toward you) and hold it." },
  thrust: { kind: "axis", ask: "Push your forward-thrust axis (throttle or strafe forward) all the way forward and hold it." },
  brake: { kind: "button", ask: "Press your space brake button and let go." },
  boost: { kind: "button", ask: "Press your boost button and let go." },
};

const newControllers = (wanted, opts) => new (require("./hid.cjs").Controllers)(wanted, opts);

/** One input's setup from args (dest names, e.g. args.pitch_device) -> { device, axis, invert } / { device, button } / null. */
function config(args, name) {
  const device = args[`${name}_device`];
  if (typeof device !== "string" || !device) return null;
  if (INPUTS[name].kind === "axis") {
    const axis = AXES.includes(args[`${name}_axis`]) ? args[`${name}_axis`] : null;
    return axis ? { device, axis, invert: !!args[`${name}_invert`] } : null;
  }
  const button = args[`${name}_button`];
  return Number.isInteger(button) && button >= 1 && button <= 128 ? { device, button } : null;
}

/** An input's value from its device's state ({ axes, buttons }): -1..1 for an axis, true/false for a button, null if
 *  the device has not reported (or has no such axis). */
function value(cfg, state) {
  if (!cfg || !state) return null;
  if ("axis" in cfg) {
    const v = state.axes[cfg.axis];
    if (v === undefined) return null;
    return cfg.invert ? -v : v;
  }
  return state.buttons.has(cfg.button);
}

const describe = (cfg) => (!cfg ? "not set" : "axis" in cfg
  ? `${deviceLabel(cfg.device)} axis ${AXIS_LABEL[cfg.axis]}${cfg.invert ? " inverted" : ""}` : `${deviceLabel(cfg.device)} button ${cfg.button}`);

/** Reads every set-up input once a tick. pitch/thrust -1..1, brake/boost true/false, null when not set up, not found
 *  or not reported yet. A missing device is looked for again every 3 s. */
class Inputs {
  constructor(args, controllers = null) {
    this.cfg = {};
    for (const name of Object.keys(INPUTS)) this.cfg[name] = config(args, name);
    const wanted = new Set(Object.values(this.cfg).filter(Boolean).map((c) => c.device));
    this.ctl = wanted.size ? controllers || newControllers(wanted, { log }) : null;
    this.wanted = wanted;
    this.pitch = this.thrust = this.brake = this.boost = null;
    this.missing = new Set();
    log(`inputs: ${Object.keys(INPUTS).map((n) => `${n} ${describe(this.cfg[n])}`).join(", ")}`);
  }

  tick(now) {
    if (!this.ctl) return;
    this.ctl.poll(now);
    for (const id of this.wanted) {
      const here = this.ctl.has(id);
      if (!here && !this.missing.has(id)) { this.missing.add(id); log(`inputs: ${deviceLabel(id)} NOT FOUND (looking every 3 s)`); }
      if (here) this.missing.delete(id);
    }
    for (const [name, cfg] of Object.entries(this.cfg)) if (cfg) this[name] = value(cfg, this.ctl.state(cfg.device));
  }

  close() { if (this.ctl) this.ctl.close(); }
}

// ---- Detect (Settings): which device, axis or button the pilot just moved ----------------------------------------

const MIN_MOVE = 0.3;    // -1..1 units (15% of travel): less than this is not an answer
const GOOD_MOVE = 0.6;   // once the leader has moved this far, keep watching SETTLE s more (it may still grow), then answer
const SETTLE = 0.5;

/** Feed it every report; it keeps, per device and axis, the biggest move from where it rested. A device's rest is its
 *  state when Detect started, or its first report if it had not reported before. */
class AxisDetector {
  constructor(rest = new Map()) {   // rest: Map device -> state
    this.rest = new Map([...rest].map(([id, s]) => [id, { ...s.axes }]));
    this.best = null;               // { device, axis, moved, sign }
    this.goodAt = null;
  }

  feed(t, device, state) {
    if (!state) return;
    const rest = this.rest.get(device);
    if (!rest) { this.rest.set(device, { ...state.axes }); return; }
    for (const [axis, v] of Object.entries(state.axes)) {
      if (rest[axis] === undefined) continue;
      const d = v - rest[axis];
      if (!this.best || Math.abs(d) > this.best.moved) this.best = { device, axis, moved: Math.abs(d), sign: Math.sign(d) };
    }
    if (this.goodAt === null && this.best && this.best.moved >= GOOD_MOVE) this.goodAt = t;
  }

  done(t) { return this.goodAt !== null && t - this.goodAt >= SETTLE; }

  /** -> { device, axis, invert } (invert: it moved negative when asked for the + direction), or null. */
  result() {
    const b = this.best;
    return b && b.moved >= MIN_MOVE ? { device: b.device, axis: b.axis, invert: b.sign < 0 } : null;
  }
}

/** The first button pressed that was not already down when Detect started.
 *
 *  vJoy sends nothing until something on it changes (Sub 2026-12-18: vJoy 1's first report came 50 s after opening,
 *  with toggle buttons 31 and 49 held all along). So a device's FIRST report during Detect is often the press itself,
 *  mixed with held toggles, and cannot tell them apart. Those buttons are only "maybe": the one let go first is the
 *  answer (toggles stay held). A button that appears in a later report is the answer at once. */
class ButtonDetector {
  constructor(rest = new Map()) {
    this.down = new Map([...rest].map(([id, s]) => [id, new Set(s.buttons)]));
    this.maybe = new Map();   // device -> buttons in its first report during Detect
    this.found = null;
  }

  feed(_t, device, state) {
    if (this.found || !state) return;
    const down = this.down.get(device);
    if (!down) {
      this.down.set(device, new Set(state.buttons));
      this.maybe.set(device, new Set(state.buttons));
      return;
    }
    const fresh = [...state.buttons].filter((b) => !down.has(b));
    if (fresh.length) {
      this.found = { device, button: Math.min(...fresh) };
      return;
    }
    const maybe = this.maybe.get(device);
    const released = maybe ? [...maybe].filter((b) => !state.buttons.has(b)) : [];
    if (released.length) {
      this.found = { device, button: Math.min(...released) };
      return;
    }
    for (const b of down) if (!state.buttons.has(b)) down.delete(b);   // let go: pressing it again counts
  }

  done() { return this.found !== null; }

  result() { return this.found; }
}

/** Watches every game controller for up to `seconds` and returns what moved: { device, axis, invert } or
 *  { device, button }, or { error }. controllers (hid.cjs Controllers, or a fake), sleep and clock are swappable. */
async function detect(kind, { controllers = null, seconds = 5, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), clock = () => Date.now() / 1000 } = {}) {
  const ctl = controllers || newControllers(null);
  try {
    ctl.poll(clock());
    if (!ctl.ids().length) return { error: "No game controllers found." };
    const rest = new Map();
    for (const id of ctl.ids()) { const s = ctl.state(id); if (s) rest.set(id, s); }
    const det = kind === "axis" ? new AxisDetector(rest) : new ButtonDetector(rest);
    const end = clock() + seconds;
    while (clock() < end) {
      await sleep(20);
      const t = clock();
      ctl.poll(t, (id, s) => det.feed(t, id, s));
      if (det.done(t)) break;
    }
    const r = det.result();
    if (r) return { ...r, name: ctl.name ? ctl.name(r.device) : deviceLabel(r.device) };
    return { error: kind === "axis" ? `No axis moved within ${seconds} seconds.` : `No button pressed and let go within ${seconds} seconds.` };
  } finally {
    if (!controllers) ctl.close();
  }
}

// ---- --input-log: the inputs at ~20 Hz, for lining up with the game's telemetry and screen recordings --------------

const pad = (n, w = 2) => String(n).padStart(w, "0");
/** UTC HH:MM:SS.mmm */
function utcStamp(sec) {
  const d = new Date(Math.round(sec * 1000));
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(d.getUTCMilliseconds(), 3)}`;
}

const cell = (v) => (v === null || v === undefined ? "" : typeof v === "boolean" ? (v ? "1" : "0") : v.toFixed(3).replace(/^-(0\.0+)$/, "$1"));

class InputLog {
  constructor(file, period = 0.05) {
    this.fd = fs.openSync(file, "a");
    if (fs.fstatSync(this.fd).size === 0) fs.writeSync(this.fd, "utc,pitch,thrust,brake,boost,stick_x,stick_y\n");
    this.period = period;
    this.next = 0.0;
    log(`input log: ${file} (UTC, every ${Math.round(period * 1000)} ms)`);
  }

  tick(now, inputs, trigger) {
    if (this.fd === null || now < this.next) return;
    this.next = Math.max(this.next + this.period, now);
    const stick = trigger && trigger.ok;
    fs.writeSync(this.fd, [utcStamp(now), cell(inputs.pitch), cell(inputs.thrust), cell(inputs.brake), cell(inputs.boost),
      cell(stick ? trigger.x : null), cell(stick ? trigger.y : null)].join(",") + "\n");
  }

  close() {
    if (this.fd !== null) fs.closeSync(this.fd);
    this.fd = null;
  }
}

module.exports = { AXES, AXIS_LABEL, INPUTS, Inputs, InputLog, AxisDetector, ButtonDetector, detect, config, value, describe, deviceLabel, utcStamp };
