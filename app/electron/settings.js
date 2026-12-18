"use strict";
// Settings window: edits settings.json (same keys as settings.example.json) through the preload's window.ffb.
const $ = (id) => document.getElementById(id);
const pct = (v) => `${Math.round(v * 100)}%`;
let strengthNames = [], lanAddress = "127.0.0.1";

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
  const { values, strengths, auth, lan } = await window.ffb.get();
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
  return v;
}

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
