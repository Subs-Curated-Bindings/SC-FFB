"use strict";
// Stream overlay (opt-in, --overlay): "show chat what I'm feeling" (Sub, 2026-12-18). Serves a page for an OBS
// browser source plus a live feed of where the stick is and what SC FFB is pushing into it.
//
// - Tap wraps the base object (FlightBase or FakeBase) and remembers every effect it is sent, so the feed shows the
//   forces exactly as the base gets them: pushes and jolts (constant), spring and damper stiffness (condition),
//   rumble (periodic). Every call still goes to the base unchanged.
// - The stick position is the joystick the game sees (Trigger in guns.cjs: Joystick Gremlin's vJoy for Sub), so it
//   is after JG's curves. Sub chose that over the raw base, which HidHide hides from every app but JG.
// - The feed is Server-Sent Events, about 30 frames a second. Read-only: the server answers GET / and GET /feed
//   and nothing else. It listens on every interface, because OBS runs on another PC (Sub streams dual-PC).
// - What the feed carries is built field by field below: never the raw telemetry, never raw log lines, so no
//   passphrase, player name, location, contract or shard can reach it. The ticker uses fixed labels only.
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const moza = require("./moza.cjs");
const { log } = require("./common.cjs");
const { S } = require("./telemetry.cjs");

const FRAME_MS = 33;
const JOLT_MS = 400; // a constant force this short is a knock (hits, kicks, impacts); longer is a held push

/** Wraps a base: same methods, every call forwarded, plus a record of what each effect is doing. */
class Tap {
  constructor(fb, fx, effects, master) {
    this.fb = fb;
    this.ceiling = master;
    const kindOf = Object.fromEntries(effects.map(([name, kind]) => [name, kind]));
    this.kind = {};
    for (const [name, id] of Object.entries(fx)) if (!(id in this.kind)) this.kind[id] = kindOf[name];
    this.fx = {};       // effect id -> { mag, axis, dur, start, on }
    this.pulses = [];   // knocks since the last frame: { axis, sign, st }
  }

  _set(index, v) {
    const e = this.fx[index] || (this.fx[index] = { start: 0, on: false });
    Object.assign(e, v);
  }

  ffb_enabled() { return this.fb.ffb_enabled(); }

  control(code, sync) {
    const r = this.fb.control(code, sync);
    if (code === moza.CTRL_STOP_ALL || code === moza.CTRL_RESET) this.fx = {};
    return r;
  }

  new_effect(kind, index) { return this.fb.new_effect(kind, index); }

  periodic(index, magnitude, opts) {
    const r = this.fb.periodic(index, magnitude, opts);
    this._set(index, { mag: Math.abs(magnitude) / 10000, axis: opts.angle === moza.ANGLE_ROLL ? "x" : "y", dur: opts.duration });
    return r;
  }

  constant(index, magnitude, opts = {}) {
    const r = this.fb.constant(index, magnitude, opts);
    this._set(index, { mag: magnitude / 10000, axis: opts.axis || "y", dur: opts.duration });
    return r;
  }

  condition(index, coefficient, opts = {}) {
    const r = this.fb.condition(index, coefficient, opts);
    this._set(index, { mag: Math.abs(coefficient) / 10000, axis: opts.angle === moza.ANGLE_ROLL ? "x" : "y", dur: opts.duration });
    return r;
  }

  effect_op(index, op) {
    const r = this.fb.effect_op(index, op);
    const e = this.fx[index];
    if (e && op === moza.OP_START) {
      e.start = performance.now();
      e.on = true;
      if (this.kind[index] === moza.FX_CONSTANT && e.dur !== undefined && e.dur <= JOLT_MS) {
        this.pulses.push({ axis: e.axis, sign: Math.sign(e.mag), st: this.cap(Math.abs(e.mag)) });
      }
    } else if (e && op === moza.OP_STOP) {
      e.on = false;
    }
    return r;
  }

  close() {
    this.fx = {};
    return this.fb.close();
  }

  /** The base caps every force at the master ceiling (moza.cjs cap()); show what it really gets. */
  cap(v) { return Math.min(v, this.ceiling); }

  /** What the stick is being given right now. Constant + = FORWARD on the AB6 (flight.cjs); + on x is taken
   *  as right (not measured: hits pick a random side anyway). */
  forces() {
    const now = performance.now();
    const f = { push: { x: 0, y: 0 }, spring: { x: 0, y: 0 }, damper: { x: 0, y: 0 }, rumble: { x: 0, y: 0 } };
    for (const [id, e] of Object.entries(this.fx)) {
      const hold = e.dur === undefined || e.dur === moza.HOLD;
      if (!e.on || (!hold && now > e.start + e.dur)) continue;
      const kind = this.kind[id];
      if (kind === moza.FX_CONSTANT) f.push[e.axis] += e.mag;
      else if (kind === moza.FX_SPRING) f.spring[e.axis] = Math.max(f.spring[e.axis], e.mag);
      else if (kind === moza.FX_DAMPER) f.damper[e.axis] = Math.max(f.damper[e.axis], e.mag);
      else f.rumble[e.axis] += e.mag;
    }
    for (const k of Object.keys(f)) {
      for (const a of ["x", "y"]) f[k][a] = Math.sign(f[k][a]) * this.cap(Math.min(1, Math.abs(f[k][a])));
    }
    const pulses = this.pulses;
    this.pulses = [];
    return { ...f, pulses };
  }
}

// Ticker: log lines the engine already writes -> short fixed labels. Anything not listed never reaches the feed.
const EVENTS = [
  [/^FLIGHT READY/, () => "FLIGHT READY"],
  [/^power down/, () => "POWER DOWN"],
  [/^taking fire/, () => "TAKING FIRE"],
  [/^shields taking damage(?: \((\w+)\))?/, (m) => (m[1] ? `SHIELD HIT ${m[1].toUpperCase()}` : "SHIELD HIT")],
  [/^HULL taking damage/, () => "HULL HIT"],
  [/^MISSILE STRIKE/, () => "MISSILE STRIKE"],
  [/^missile dodged/, () => "MISSILE DODGED"],
  [/^IMPACT: (\d+) G/, (m) => `IMPACT ${m[1]} G`],
  [/^DESTROYED/, () => "DESTROYED"],
  [/^G STRAIN: heartbeat/, () => "G STRAIN"],
  [/^G-LOC: blacked out/, () => "BLACKED OUT"],
  [/^missile mode/, () => "MISSILE MODE"],
  [/^gun mode/, () => "GUN MODE"],
  [/^missile away/, () => "MISSILE AWAY"],
  [/^firing \(ALL\)/, () => "FIRE ALL"],
  [/^firing \(group\)/, () => "FIRING"],
  [/^flare/, () => "FLARES"],
  [/^chaff/, () => "CHAFF"],
  [/^boost on/, () => "BOOST"],
  [/^boost ran dry/, () => "BOOST DRY"],
  [/^buffet on/, () => "ATMO BUFFET"],
  [/^touchdown/, () => "TOUCHDOWN"],
  [/^landing gear (\w+)/, (m) => `GEAR ${m[1].toUpperCase()}`],
  [/^(NAV|SCM) mode ready/, (m) => `${m[1]} MODE`],
  [/^quantum drive warning/, () => "QUANTUM"],
];

/** This PC's LAN address, for the log line and the settings window (the first private IPv4). */
function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family === "IPv4" && !a.internal && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) return a.address;
    }
  }
  return "127.0.0.1";
}

/**
 * Starts the overlay server. state() -> { out, trigger, flight, systems, args } at call time. Returns { close() }.
 * A port already in use is logged and the bridge keeps running without the overlay.
 */
function serve(port, state) {
  const page = fs.readFileSync(path.join(__dirname, "overlay.html"));
  const clients = new Set();
  let events = [];
  log.listen((line) => {
    const msg = line.slice(9); // after "HH:MM:SS "
    for (const [re, label] of EVENTS) {
      const m = msg.match(re);
      if (m) { events.push(label(m)); break; }
    }
  });

  const server = http.createServer((req, res) => {
    const url = (req.url || "").split("?")[0];
    if (req.method !== "GET") { res.writeHead(405).end(); return; }
    if (url === "/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(page);
    } else if (url === "/feed") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "keep-alive" });
      res.write("retry: 1000\n\n");
      clients.add(res);
      req.on("close", () => clients.delete(res));
    } else {
      res.writeHead(404).end();
    }
  });
  server.on("error", (e) => log(`stream overlay: cannot listen on port ${port} (${e.code}): overlay off`));
  server.listen(port, "0.0.0.0", () => log(`stream overlay: http://${lanAddress()}:${port}/ (OBS browser source)`));

  const timer = setInterval(() => {
    const { out, trigger, flight, systems, args } = state();
    const h = systems && systems.heart; // the G-strain heartbeat (systems.cjs), when this engine has it
    const tap = out && out.fb instanceof Tap ? out.fb : null;
    const frame = {
      stick: trigger && trigger.ok ? { x: round3(trigger.x), y: round3(trigger.y) } : null,
      force: tap ? tap.forces() : null,
      g: round3(S.g_impact),
      g_top: S.g_max > 3 ? S.g_max : 15.0,
      flying: !!(flight && flight.ready),
      heart: h ? { strain: round3(h.strain), bpm: h.bpm == null ? null : Math.round(h.bpm), out: !!h.out, beats: h.beats | 0 } : null,
      base: args && args.fake ? "fake" : out && out.fb ? "connected" : "none",
      events,
    };
    events = [];
    if (!clients.size) return;
    const data = `data: ${JSON.stringify(frame)}\n\n`;
    for (const c of clients) c.write(data);
  }, FRAME_MS);

  return {
    close() {
      clearInterval(timer);
      for (const c of clients) c.end();
      clients.clear();
      server.close();
    },
  };
}

const round3 = (v) => Math.round((v || 0) * 1000) / 1000;

module.exports = { Tap, serve, lanAddress, EVENTS };
