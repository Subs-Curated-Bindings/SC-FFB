"use strict";
// Settings window: edits settings.json (same keys as settings.example.json) through the preload's window.ffb.
const $ = (id) => document.getElementById(id);
const pct = (v) => `${Math.round(v * 100)}%`;
let strengthNames = [], lanAddress = "127.0.0.1";
let flightInputs = [];   // [{ name, kind, ask }] from the engine (inputs.cjs INPUTS)
const learned = {};      // name -> { device, axis } | { device, button } | null
const AXIS_LABEL = { x: "X", y: "Y", z: "Z", rx: "Rx", ry: "Ry", rz: "Rz", slider: "Slider", dial: "Dial" };
/** vjoy-1 -> "vJoy 1" (Joystick Gremlin's virtual joystick 1); other devices by their id. */
const deviceLabel = (id) => (/^vjoy-\d+$/.test(id) ? `vJoy ${id.slice(5)}` : id);
const INPUT_LABEL = { pitch: "Stick pitch", thrust: "Forward thrust", brake: "Space brake", boost: "Boost (optional)" };

function overlayUrl() {
  $("overlay-url").textContent = `http://${lanAddress}:${parseInt($("overlay-port").value, 10) || 2943}/`;
}

function slider(id) {
  const input = $(id), out = $(`${id}-val`);
  const show = () => { out.textContent = pct(Number(input.value)); };
  input.addEventListener("input", show);
  show();
}

async function load() {
  const { values, strengths, auth, lan, inputs } = await window.ffb.get();
  flightInputs = inputs;
  buildInputs(values);
  lanAddress = lan;
  strengthNames = strengths.map((s) => s.name);
  const box = $("strengths");
  box.textContent = "";
  for (const { name, help } of strengths) {
    const row = document.createElement("div");
    row.className = "row";
    const label = document.createElement("label");
    label.htmlFor = name;
    label.textContent = name;
    const input = document.createElement("input");
    Object.assign(input, { type: "range", id: name, min: 0, max: 1, step: 0.01 });
    const val = document.createElement("span");
    val.className = "val";
    val.id = `${name}-val`;
    const small = document.createElement("small");
    small.textContent = help.replace(/ 0\.\.1 \(default .*\)$/, "");
    row.append(label, input, val, small);
    box.append(row);
  }
  for (const name of [...strengthNames, "master"]) {
    $(name).value = values[name];
    slider(name);
  }
  $("stick-x").value = values["stick-x"];
  for (const k of ["fire-joy", "fire-group-button", "fire-all-button"]) $(k).value = values[k];
  $("game-dir").value = values["game-dir"] || "";
  $("passphrase").value = values.passphrase || "";
  $("overlay").checked = !!values.overlay;
  $("overlay-port").value = values["overlay-port"];
  overlayUrl();
  $("auth-msg").textContent = auth === "missing" ? "Star Citizen asked for a passphrase: paste it here and Save."
    : auth === "wrong" ? "Star Citizen refused this passphrase. Copy it again from the game (did you click Regenerate?) and Save." : "";
  // no passphrase, or the game refused it: that is why this window opened on its own, and it is typed in on General
  if (auth || !values.passphrase) window.ffbNav.show("general");
}

function collect() {
  const v = {};
  for (const name of [...strengthNames, "master"]) v[name] = Number($(name).value);
  v["stick-x"] = $("stick-x").value;
  for (const k of ["fire-joy", "fire-group-button", "fire-all-button"]) v[k] = parseInt($(k).value, 10);
  v["game-dir"] = $("game-dir").value.trim();
  v.passphrase = $("passphrase").value.trim();
  v.overlay = $("overlay").checked;
  v["overlay-port"] = parseInt($("overlay-port").value, 10) || 2943;
  Object.assign(v, inputValues());
  return v;
}

// ---- flight inputs ------------------------------------------------------------------------------------------

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}

function buildInputs(values) {
  const box = $("flight-inputs");
  box.textContent = "";
  for (const { name, kind } of flightInputs) {
    const device = values[`${name}-device`];
    const axis = values[`${name}-axis`];
    const dname = values[`${name}-device-name`] || "";
    learned[name] = !device ? null : kind === "axis" ? (axis in AXIS_LABEL ? { device, name: dname, axis } : null) : { device, name: dname, button: values[`${name}-button`] };
    const detectBtn = el("button", { textContent: "Detect" });
    detectBtn.dataset.input = name;
    detectBtn.addEventListener("click", () => detectInput(name));
    const clearBtn = el("button", { textContent: "Clear" });
    clearBtn.addEventListener("click", () => { learned[name] = null; showFound(name); });
    const line = el("div", { className: "inline" }, el("span", { className: "found", id: `${name}-found` }), detectBtn);
    if (kind === "axis") {
      const inv = el("input", { type: "checkbox", id: `${name}-invert`, checked: !!values[`${name}-invert`] });
      line.append(el("label", {}, inv, " Invert"));
    }
    line.append(clearBtn);
    const live = kind === "axis"
      ? el("div", { className: "inline", style: "margin-top:4px" }, el("div", { className: "meter" }, el("div", { className: "bar", id: `${name}-bar` })), el("span", { className: "now", id: `${name}-now` }))
      : el("div", { className: "inline", style: "margin-top:4px" }, el("span", { className: "lamp", id: `${name}-lamp` }), el("span", { className: "now", id: `${name}-now` }));
    box.append(el("div", { className: "row wide" }, el("label", { textContent: INPUT_LABEL[name] || name }), el("div", {}, line, live)));
    showFound(name);
  }
}

function showFound(name) {
  const l = learned[name];
  const dev = l && (l.name || deviceLabel(l.device));
  $(`${name}-found`).textContent = !l ? "not set" : "axis" in l ? `${dev}, axis ${AXIS_LABEL[l.axis]}` : `${dev}, button ${l.button}`;
}

/** The settings.json keys for every flight input (device "" = not set up). */
function inputValues() {
  const v = {};
  for (const { name, kind } of flightInputs) {
    const l = learned[name];
    v[`${name}-device`] = l ? l.device : "";
    v[`${name}-device-name`] = l ? l.name || "" : "";
    if (kind === "axis") {
      if (l) v[`${name}-axis`] = l.axis;
      v[`${name}-invert`] = $(`${name}-invert`).checked;
    } else if (l) {
      v[`${name}-button`] = l.button;
    }
  }
  return v;
}

let detecting = false;
async function detectInput(name) {
  if (detecting) return;
  detecting = true;
  for (const b of document.querySelectorAll("[data-input]")) b.disabled = true;
  const { kind, ask } = flightInputs.find((i) => i.name === name);
  $("input-msg").textContent = `${ask} (5 seconds)`;
  try {
    let r;
    try {
      r = await window.ffb.detectInput(name);
    } catch (e) {
      r = { error: `Detect failed: ${e.message}` };
    }
    if (r.error) {
      $("input-msg").textContent = r.error;
      return;
    }
    if (kind === "axis") {
      learned[name] = { device: r.device, name: r.name, axis: r.axis };
      $(`${name}-invert`).checked = r.invert;
    } else {
      learned[name] = { device: r.device, name: r.name, button: r.button };
    }
    showFound(name);
    $("input-msg").textContent = `${INPUT_LABEL[name]}: ${$(`${name}-found`).textContent}${r.invert ? " (inverted)" : ""}. Save to use it.`;
  } finally {
    detecting = false;
    for (const b of document.querySelectorAll("[data-input]")) b.disabled = false;
  }
}

/** Live readout, 10 times a second, of what the engine would read with the settings on screen. */
async function readInputs() {
  if (!flightInputs.length || document.hidden) return;
  const now = await window.ffb.readInputs(inputValues());
  for (const { name, kind } of flightInputs) {
    const v = now[name];
    if (kind === "axis") {
      const bar = $(`${name}-bar`);
      const w = v === null ? 0 : Math.abs(v) * 50;
      bar.style.width = `${w}%`;
      bar.style.left = v !== null && v < 0 ? `${50 - w}%` : "50%";
      $(`${name}-now`).textContent = v === null ? "" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}`;
    } else {
      $(`${name}-lamp`).classList.toggle("on", v === true);
      $(`${name}-now`).textContent = v === null ? "" : v ? "pressed" : "";
    }
  }
}
setInterval(() => { readInputs().catch(() => {}); }, 100);

/** Which game controllers SC FFB can see, every 3 s: a stick hidden by HidHide is simply not there. */
async function showControllers() {
  if (!flightInputs.length || document.hidden) return;
  const list = await window.ffb.listControllers();
  $("controllers").textContent = list.length ? list.map((c) => c.name).join(", ") : "none";
}
setInterval(() => { showControllers().catch(() => {}); }, 3000);
setTimeout(() => { showControllers().catch(() => {}); }, 300);

$("save").addEventListener("click", async () => {
  $("saved").textContent = "Saving...";
  await window.ffb.save(collect());
  $("saved").textContent = "Saved. The engine restarted with these settings.";
});

$("overlay-port").addEventListener("input", overlayUrl);

$("log").addEventListener("click", () => window.ffb.openLog());

$("show-pass").addEventListener("click", () => {
  const p = $("passphrase");
  p.type = p.type === "password" ? "text" : "password";
  $("show-pass").textContent = p.type === "password" ? "Show" : "Hide";
});

$("browse").addEventListener("click", async () => {
  const dir = await window.ffb.pickGameDir();
  if (dir) $("game-dir").value = dir;
});

// What the Curated Bindings MOZA MTQ + MHG pack's Joystick Gremlin profile sends to vJoy (read from the pack,
// 2026-12-24): grip on vJoy 2 (stick X = yaw, Y = pitch), throttle on vJoy 1 (Ry = forward thrust, button 50 = T-BRK
// forward = space brake, button 62 = mini-stick press = boost). Thrust invert is a guess from Sub's own lever.
const MOZA_PRESET = {
  pitch: { device: "vjoy-2", name: "vJoy 2", axis: "y", invert: false },
  thrust: { device: "vjoy-1", name: "vJoy 1", axis: "ry", invert: true },
  brake: { device: "vjoy-1", name: "vJoy 1", button: 50 },
  boost: { device: "vjoy-1", name: "vJoy 1", button: 62 },
};
$("moza-preset").addEventListener("click", () => {
  for (const [name, p] of Object.entries(MOZA_PRESET)) {
    if (!(name in learned)) continue;
    const { invert, ...l } = p;
    learned[name] = l;
    if (invert !== undefined) $(`${name}-invert`).checked = invert;
    showFound(name);
  }
  $("stick-x").value = "yaw";
  $("input-msg").textContent = "Curated Bindings MOZA layout filled in. Check the throttle bar, then Save.";
});

for (const btn of document.querySelectorAll("[data-detect]")) {
  btn.addEventListener("click", async () => {
    const target = btn.dataset.detect;
    $("detect-msg").textContent = "Pull the trigger and hold it for a second (all the way in for fire all)...";
    const r = await window.ffb.detectButton();
    if (r.error) {
      $("detect-msg").textContent = r.error;
      return;
    }
    $("fire-joy").value = r.joy;
    $(target).value = r.button;
    $("detect-msg").textContent = `Joystick ${r.joy}, button ${r.button}. Save to use it.`;
  });
}

load();
