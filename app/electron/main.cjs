"use strict";
// SC FFB app shell: a tray icon that runs the engine (../engine/bridge.cjs) in a utility process, plus a settings
// window. The engine keeps running with every window closed; only Quit (or Stop) ends it.
//
// Living next to SC Overlay on the same PC:
// - its own appId (gg.subliminal.sc-ffb), productName and userData folder (%APPDATA%\SC FFB), and its own
//   single-instance lock;
// - no local server by default: the engine is a utility process talking over Electron's message port. The one
//   exception is the opt-in stream overlay (Settings > Stream overlay, default off), a read-only page + feed on
//   the LAN for an OBS browser source (engine/overlay.cjs);
// - the game's telemetry is only READ, over the one gRPC connection the engine opens. This app never writes the
//   game's user.cfg or the GRPC_CLIENT_SERVER_ENABLED variable; the settings window only shows how to switch it on.
//   It never sends game actions, so the game's "Game Telemetry Actions" option can stay off. The 5.0 passphrase
//   is typed in by the player and kept in settings.json on this PC; it is never logged;
// - runs as the normal user (no admin), and registers no global hotkeys.
//
// Stopping: the engine is asked to stop (it sends stop-all to the base), and killed after 3 s if it has not. A
// killed engine still releases the stick within 0.6 s: every force has a 600 ms lifetime (see bridge.cjs).
const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, nativeImage, shell, utilityProcess } = require("electron");
const fs = require("fs");
const path = require("path");

const APP_ID = "gg.subliminal.sc-ffb";
const ENGINE = path.join(__dirname, "..", "engine", "bridge.cjs");
const ASSETS = path.join(__dirname, "..", "assets");

// Test switches, passed through to the engine: --fake (log base commands, never touch the base), --port <n>.
const argv = process.argv;
const FAKE = argv.includes("--fake");
const portAt = argv.indexOf("--port");
const PORT = portAt > 0 ? argv[portAt + 1] : null;

if (!app.requestSingleInstanceLock() || argv.includes("--quit")) {
  app.quit();
} else {
  app.setAppUserModelId(APP_ID);
  // starting it again opens the settings; starting it again with --quit stops the engine (stop-all) and quits
  app.on("second-instance", (_e, args) => (args.includes("--quit") ? app.quit() : openSettings()));
  app.whenReady().then(start);
}

const data = () => app.getPath("userData");
const settingsFile = () => path.join(data(), "settings.json");
const logFile = () => path.join(data(), "sc-ffb.log");

let tray = null, engine = null, status = null, settingsWin = null, quitting = false, lastExit = null;

function start() {
  fs.mkdirSync(data(), { recursive: true });
  tray = new Tray(nativeImage.createFromPath(path.join(ASSETS, "tray.png")));
  tray.setToolTip("SC FFB");
  tray.on("click", () => tray.popUpContextMenu());
  startEngine();
  refreshTray();
  if (!fs.existsSync(settingsFile())) openSettings();   // first run: pick stick-x and the fire buttons
  checkForUpdates();
}

// ---- engine -------------------------------------------------------------------------------------------------

function startEngine() {
  if (engine) return;
  const args = ["--data", data()];
  if (FAKE) args.push("--fake");
  if (PORT) args.push("--port", PORT);
  status = null;
  lastExit = null;
  const child = utilityProcess.fork(ENGINE, args, { serviceName: "SC FFB engine", stdio: "ignore" });
  engine = child;
  let askedForPassphrase = false;
  child.on("message", (m) => {
    if (m && m.type === "status") {
      status = m;
      refreshTray();
      // the game refused the passphrase (or wants one): open the settings once, where it is typed in
      if (m.auth && !askedForPassphrase) { askedForPassphrase = true; openSettings(); }
    }
  });
  child.on("exit", (code) => {
    if (engine === child) engine = null;
    lastExit = code;
    status = null;
    refreshTray();
  });
  refreshTray();
}

/** Asks the engine to stop (stop-all on the base); kills it after 3 s. Resolves once it has exited. */
function stopEngine() {
  const child = engine;
  if (!child) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => child.kill(), 3000);
    child.once("exit", () => { clearTimeout(timer); resolve(); });
    child.postMessage({ type: "stop" });
  });
}

async function restartEngine() {
  const wasRunning = !!engine;
  await stopEngine();
  if (wasRunning) startEngine();
}

// ---- tray ---------------------------------------------------------------------------------------------------

function statusText() {
  if (!engine) return lastExit && lastExit !== 0 ? "Stopped (the engine quit: see the log)" : "Stopped";
  if (!status) return "Starting";
  const fake = status.base === "fake" ? " (fake base)" : "";
  if (status.auth === "missing") return "Telemetry passphrase needed: open Settings";
  if (status.auth === "wrong") return "Game refused the passphrase: paste the new one in Settings";
  if (status.flying) return "Flying" + fake;
  if (!status.game) return "Waiting for game" + (status.base === "none" ? ", base not found" : "") + fake;
  if (status.base === "connected" || status.base === "fake") return "Base connected" + fake;
  return "Waiting for base";
}

function refreshTray() {
  if (!tray) return;
  const text = statusText();
  tray.setToolTip(`SC FFB: ${text}`);
  tray.setImage(nativeImage.createFromPath(path.join(ASSETS, status && status.flying ? "tray-active.png" : "tray.png")));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: text, enabled: false },
    { type: "separator" },
    { label: "Start", enabled: !engine, click: () => startEngine() },
    { label: "Stop", enabled: !!engine, click: () => stopEngine() },
    { type: "separator" },
    { label: "Settings", click: () => openSettings() },
    { label: "Open log", click: () => shell.openPath(logFile()) },
    {
      label: "Start with Windows", type: "checkbox", checked: app.getLoginItemSettings().openAtLogin,
      click: (item) => { app.setLoginItemSettings({ openAtLogin: item.checked }); refreshTray(); },
    },
    { type: "separator" },
    { label: "Quit", click: () => app.quit() },
  ]));
}

// ---- settings window ----------------------------------------------------------------------------------------

function openSettings() {
  if (settingsWin) {
    settingsWin.show();
    settingsWin.focus();
    return;
  }
  settingsWin = new BrowserWindow({
    width: 860, height: 820, title: "SC FFB settings", icon: path.join(ASSETS, "icon.png"),
    autoHideMenuBar: true, backgroundColor: "#0d0e0f",
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  // Links (GitHub, SubClub, projects) open in the user's browser; the settings window never navigates away.
  const external = (url) => { if (/^https:\/\//.test(url)) shell.openExternal(url); };
  settingsWin.webContents.setWindowOpenHandler(({ url }) => { external(url); return { action: "deny" }; });
  settingsWin.webContents.on("will-navigate", (e, url) => { e.preventDefault(); external(url); });
  settingsWin.loadFile(path.join(__dirname, "settings.html"));
  settingsWin.on("closed", () => { settingsWin = null; closeControllers(); });
}

/** Defaults and help text come from the engine's own flag table, so the window cannot drift from the engine. */
function readSettings() {
  const { STRENGTHS } = require("../engine/bridge.cjs");
  const defaults = { "stick-x": "roll", "fire-joy": 1, "fire-group-button": 1, "fire-all-button": 6, "game-dir": "", passphrase: "",
    overlay: false, "overlay-port": 2943,
    "pitch-device": "", "pitch-axis": "y", "pitch-invert": false, "thrust-device": "", "thrust-axis": "z", "thrust-invert": false,
    "brake-device": "", "brake-button": 1, "boost-device": "", "boost-button": 1 };
  for (const [name, def] of STRENGTHS) defaults[name] = def;
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(settingsFile(), "utf8")); } catch { /* first run: defaults */ }
  // the engine reads keys with - or _; the window uses the - spelling (missile_hit has only the _ one)
  const norm = {};
  for (const [k, v] of Object.entries(saved)) if (!k.startsWith("_")) norm[k in defaults ? k : k.replace(/_/g, "-")] = v;
  return {
    values: { ...defaults, ...norm },
    strengths: STRENGTHS.filter(([name]) => name !== "master").map(([name, def, help]) => ({ name, def, help })),
    file: settingsFile(),
    auth: status && status.auth ? status.auth : "",
    lan: require("../engine/overlay.cjs").lanAddress(),
    inputs: Object.entries(require("../engine/inputs.cjs").INPUTS).map(([name, { kind, ask }]) => ({ name, kind, ask })),
  };
}

ipcMain.handle("settings:get", () => readSettings());

ipcMain.handle("settings:save", async (_e, values) => {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(settingsFile(), "utf8")); } catch { /* new file */ }
  const out = { ...saved, ...values };
  // flight inputs were winmm joystick ids before they moved to HID (vjoy-1 etc.): drop the old keys
  for (const n of ["pitch", "thrust", "brake", "boost"]) delete out[`${n}-joy`];
  if (!out["game-dir"]) delete out["game-dir"];
  if (!out.passphrase) delete out.passphrase;
  fs.writeFileSync(settingsFile(), JSON.stringify(out, null, 2) + "\n");
  await restartEngine();   // the engine reads settings.json when it starts
  return true;
});

ipcMain.handle("settings:pick-game-dir", async () => {
  const r = await dialog.showOpenDialog(settingsWin, { title: "Star Citizen folder (the one with Bin64 in it, e.g. LIVE)", properties: ["openDirectory"] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle("settings:open-log", () => shell.openPath(logFile()));

/** "Press your trigger": watches every joystick Windows sees for up to 15 s and returns the button pressed LAST once it
 *  has been held for HOLD_MS. A two-stage trigger presses the group button on the way in to fire-all (Sub: 1, then 6),
 *  so the first press can't be the answer: pulling all the way and holding moves the answer to 6, while holding at the
 *  first stage keeps it at 1. Reads only (winmm joyGetPosEx, buttons 1-32), like tools/joybuttons.py. */
const HOLD_MS = 1000;
ipcMain.handle("settings:detect-button", async () => {
  const { winmm } = require("../engine/guns.cjs");
  const { joyGetPosEx } = winmm();
  const read = (id) => {
    const info = { dwSize: 52, dwFlags: 0xff, x: 0, y: 0, z: 0, r: 0, u: 0, v: 0, dwButtons: 0, dwButtonNumber: 0, dwPOV: 0, r1: 0, r2: 0 };
    return joyGetPosEx(id, info) === 0 ? info.dwButtons >>> 0 : null;
  };
  const before = new Map();
  for (let id = 0; id < 16; id++) { const b = read(id); if (b !== null) before.set(id, b); }
  if (!before.size) return { error: "No joysticks found." };
  const end = Date.now() + 15000;
  let latest = null;   // { joy, button, since }: the most recent new press that is still held
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 20));
    const now = Date.now();
    for (const [id, old] of before) {
      const b = read(id);
      if (b === null) continue;
      const down = (b & ~old) >>> 0;
      if (down) {
        let button = 32;
        while (!((down >>> (button - 1)) & 1)) button--;   // two at once in one read: take the higher (later stage)
        latest = { joy: id, button, since: now };
      }
      if (latest && latest.joy === id && !((b >>> (latest.button - 1)) & 1)) latest = null;   // let go too soon
      before.set(id, b);
    }
    if (latest && now - latest.since >= HOLD_MS) return { joy: latest.joy, button: latest.button };
  }
  return { error: "No button held for a second within 15 seconds." };
});

/** Flight inputs: one set of HID game controllers (engine/hid.cjs), open while the settings window is, read by the live
 *  readout and by Detect. Every button (vJoy: 128) and axis (X..Dial); devices by id, vjoy-1 = Joystick Gremlin's
 *  virtual joystick 1. Reads only. */
let controllers = null;
const flightControllers = () => {
  if (!controllers) controllers = new (require("../engine/hid.cjs").Controllers)(null);
  return controllers;
};
function closeControllers() {
  if (controllers) controllers.close();
  controllers = null;
}

/** Detect: watches every game controller for 5 s and returns the axis that moved most from where it rested
 *  ({ device, axis, invert }: invert when it moved the negative way for "pull back" / "forward"), or the first button
 *  newly pressed ({ device, button }). The choosing logic is engine/inputs.cjs, tested in test/. */
let detecting = false;
ipcMain.handle("settings:detect-input", async (_e, name) => {
  const { INPUTS, detect } = require("../engine/inputs.cjs");
  if (!Object.prototype.hasOwnProperty.call(INPUTS, name)) return { error: "Unknown input." };
  if (detecting) return { error: "Already detecting." };
  detecting = true;
  try {
    return await detect(INPUTS[name].kind, { controllers: flightControllers(), seconds: 5 });
  } catch (e) {   // every Detect ends with an answer the window can show
    return { error: `Detect failed: ${e.message}` };
  } finally {
    detecting = false;
  }
});

/** Flight inputs' live readout: each input's value as the engine reads it (-1..1, true/false, null = not readable). */
ipcMain.handle("settings:read-inputs", (_e, values) => {
  const { INPUTS, config, value } = require("../engine/inputs.cjs");
  const ctl = flightControllers();
  if (!detecting) ctl.poll(Date.now() / 1000);
  const args = {};
  for (const [k, v] of Object.entries(values || {})) args[k.replace(/-/g, "_")] = v;
  const out = {};
  for (const name of Object.keys(INPUTS)) out[name] = value(config(args, name), ctl.state((config(args, name) || {}).device));
  return out;
});

/** The game controllers SC FFB can see: [{ id, name }]. A device HidHide hides is not in it. */
ipcMain.handle("settings:list-controllers", () => {
  const ctl = flightControllers();
  if (!detecting) ctl.poll(Date.now() / 1000);
  return ctl.list();
});

// ---- updates ------------------------------------------------------------------------------------------------

/** GitHub releases of Subs-Curated-Bindings/SC-FFB (package.json build.publish). Only in the installed app, and
 *  never in a --fake test run. */
function checkForUpdates() {
  if (!app.isPackaged || FAKE) return;
  try {
    const { autoUpdater } = require("electron-updater");
    autoUpdater.checkForUpdatesAndNotify().catch(() => { /* offline, or no release yet */ });
  } catch { /* updater missing: run without it */ }
}

// ---- quitting -----------------------------------------------------------------------------------------------

app.on("window-all-closed", () => { /* stay in the tray: the engine keeps running */ });

app.on("before-quit", (e) => {
  if (quitting || !engine) return;
  e.preventDefault();
  quitting = true;
  stopEngine().then(() => app.quit());
});
