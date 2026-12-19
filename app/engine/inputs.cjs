"use strict";
// The pilot's own inputs, learned in Settings > Flight inputs: stick pitch, forward/back thrust, space brake, boost.
// The feed gives the size of a G pull but not its direction (no orientation), so a retro-thrust stop (eyeballs out,
// red-out) looks the same as a flip-and-burn (eyeballs in, blackout), and a pull-up the same as a push-over. These
// inputs say which way the pilot is pulling. Today they are only read and logged (--input-log); no force uses them yet.
//
// Every input is a Windows joystick id (0-15) read through winmm joyGetPosEx, like the fire buttons (guns.cjs
// Trigger). Behind Joystick Gremlin + HidHide those are the vJoy devices, which is what the game sees too.
//
// Settings (settings.json or flags), -1 joystick = not set up:
//   pitch-joy, pitch-axis (x y z r u v), pitch-invert      -1..1, + = stick pulled back
//   thrust-joy, thrust-axis, thrust-invert                  -1..1, + = forward thrust
//   brake-joy, brake-button (1-32)                          true while held
//   boost-joy, boost-button                                 true while held
const fs = require("fs");
const { log } = require("./common.cjs");

const AXES = ["x", "y", "z", "r", "u", "v"];   // winmm's names, in JOYINFOEX order
const INPUTS = {
  pitch: { kind: "axis", ask: "Pull the stick all the way back (toward you) and hold it." },
  thrust: { kind: "axis", ask: "Push your forward-thrust axis (throttle or strafe forward) all the way forward and hold it." },
  brake: { kind: "button", ask: "Press your space brake button." },
  boost: { kind: "button", ask: "Press your boost button." },
};

/** winmm axis reading 0..65535 -> -1..1, the same scale as guns.cjs Trigger's stick x/y. */
const norm = (raw) => Math.max(-1, Math.min(1, (raw - 32768) / 32768));

/** -> (id) => { x, y, z, r, u, v, buttons } | null. Lazy, so tests can run without winmm. */
function joyReader() {
  const { winmm } = require("./guns.cjs");
  const { joyGetPosEx } = winmm();
  return (id) => {
    const info = { dwSize: 52, dwFlags: 0xff, x: 0, y: 0, z: 0, r: 0, u: 0, v: 0, dwButtons: 0, dwButtonNumber: 0, dwPOV: 0, r1: 0, r2: 0 };
    if (joyGetPosEx(id, info) !== 0) return null;
    return { x: info.x, y: info.y, z: info.z, r: info.r, u: info.u, v: info.v, buttons: info.dwButtons >>> 0 };
  };
}

/** One input's setup from args (dest names, e.g. args.pitch_joy) -> { joy, axis, invert } / { joy, button } / null. */
function config(args, name) {
  const joy = args[`${name}_joy`];
  if (joy === undefined || joy === null || joy < 0) return null;
  if (INPUTS[name].kind === "axis") {
    const axis = AXES.includes(args[`${name}_axis`]) ? args[`${name}_axis`] : null;
    return axis ? { joy, axis, invert: !!args[`${name}_invert`] } : null;
  }
  const button = args[`${name}_button`];
  return button >= 1 && button <= 32 ? { joy, button } : null;
}

/** An input's value from its joystick's reading: -1..1 for an axis, true/false for a button, null if unread. */
function value(cfg, reading) {
  if (!cfg || !reading) return null;
  if ("axis" in cfg) {
    const v = norm(reading[cfg.axis]);
    return cfg.invert ? -v : v;
  }
  return !!((reading.buttons >>> (cfg.button - 1)) & 1);
}

const describe = (cfg) => (!cfg ? "not set" : "axis" in cfg
  ? `joystick ${cfg.joy} axis ${cfg.axis.toUpperCase()}${cfg.invert ? " inverted" : ""}` : `joystick ${cfg.joy} button ${cfg.button}`);

/** Reads every set-up input once a tick. pitch/thrust -1..1, brake/boost true/false, null when not set up or not
 *  readable. A joystick that does not answer is tried again every 3 s, not every tick. */
class Inputs {
  constructor(args, read = null) {
    this.cfg = {};
    for (const name of Object.keys(INPUTS)) this.cfg[name] = config(args, name);
    this.any = Object.values(this.cfg).some(Boolean);
    this.read = this.any ? read || joyReader() : null;
    this.pitch = this.thrust = this.brake = this.boost = null;
    this.retry = new Map();   // joy -> time to try again
    log(`inputs: ${Object.keys(INPUTS).map((n) => `${n} ${describe(this.cfg[n])}`).join(", ")}`);
  }

  tick(now) {
    if (!this.any) return;
    const readings = new Map();
    for (const [name, cfg] of Object.entries(this.cfg)) {
      if (!cfg) continue;
      if (!readings.has(cfg.joy)) {
        let r = null;
        if (!(this.retry.get(cfg.joy) > now)) {
          r = this.read(cfg.joy);
          if (r === null) {
            if (!this.retry.has(cfg.joy)) log(`inputs: joystick ${cfg.joy} NOT FOUND (trying every 3 s)`);
            this.retry.set(cfg.joy, now + 3.0);
          } else if (this.retry.has(cfg.joy)) {
            log(`inputs: joystick ${cfg.joy} found`);
            this.retry.delete(cfg.joy);
          }
        }
        readings.set(cfg.joy, r);
      }
      this[name] = value(cfg, readings.get(cfg.joy));
    }
  }
}

// ---- Detect (Settings): which joystick, axis or button the pilot just moved -------------------------------------

const MIN_MOVE = 0.3;    // -1..1 units (15% of travel): less than this is not an answer
const GOOD_MOVE = 0.6;   // once the leader has moved this far, keep watching SETTLE s more (it may still grow), then answer
const SETTLE = 0.5;

/** Feed it every joystick's reading; it keeps, per joystick and axis, the biggest move from where it rested. */
class AxisDetector {
  constructor(rest) {          // rest: Map joy -> reading, taken before the pilot moves
    this.rest = rest;
    this.best = null;          // { joy, axis, moved, sign }
    this.goodAt = null;
  }

  feed(t, joy, reading) {
    const rest = this.rest.get(joy);
    if (!rest || !reading) return;
    for (const axis of AXES) {
      const d = norm(reading[axis]) - norm(rest[axis]);
      if (!this.best || Math.abs(d) > this.best.moved) this.best = { joy, axis, moved: Math.abs(d), sign: Math.sign(d) };
    }
    if (this.goodAt === null && this.best && this.best.moved >= GOOD_MOVE) this.goodAt = t;
  }

  done(t) { return this.goodAt !== null && t - this.goodAt >= SETTLE; }

  /** -> { joy, axis, invert } (invert: it moved negative when asked for the + direction), or null. */
  result() {
    const b = this.best;
    return b && b.moved >= MIN_MOVE ? { joy: b.joy, axis: b.axis, invert: b.sign < 0 } : null;
  }
}

/** The first button pressed that was not already down when Detect started. */
class ButtonDetector {
  constructor(rest) {          // rest: Map joy -> reading
    this.down = new Map();
    for (const [joy, r] of rest) this.down.set(joy, r.buttons >>> 0);
    this.found = null;
  }

  feed(_t, joy, reading) {
    if (this.found || !reading || !this.down.has(joy)) return;
    const b = reading.buttons >>> 0;
    const fresh = (b & ~this.down.get(joy)) >>> 0;
    if (fresh) {
      let button = 1;
      while (!((fresh >>> (button - 1)) & 1)) button++;
      this.found = { joy, button };
    }
    this.down.set(joy, (this.down.get(joy) & b) >>> 0);   // a button held at the start counts once it is let go and pressed
  }

  done() { return this.found !== null; }

  result() { return this.found; }
}

/** Watches joysticks 0-15 for up to `seconds` and returns what moved: { joy, axis, invert } or { joy, button }, or
 *  { error }. sleep and clock are swappable for tests. */
async function detect(kind, { read = joyReader(), seconds = 5, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), clock = () => Date.now() / 1000 } = {}) {
  const rest = new Map();
  for (let id = 0; id < 16; id++) { const r = read(id); if (r) rest.set(id, r); }
  if (!rest.size) return { error: "No joysticks found." };
  const det = kind === "axis" ? new AxisDetector(rest) : new ButtonDetector(rest);
  const end = clock() + seconds;
  while (clock() < end) {
    await sleep(20);
    const t = clock();
    for (const id of rest.keys()) det.feed(t, id, read(id));
    if (det.done(t)) break;
  }
  return det.result() || { error: kind === "axis" ? `No axis moved within ${seconds} seconds.` : `No button pressed within ${seconds} seconds.` };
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

module.exports = { AXES, INPUTS, Inputs, InputLog, AxisDetector, ButtonDetector, detect, config, value, describe, joyReader, utcStamp, norm };
