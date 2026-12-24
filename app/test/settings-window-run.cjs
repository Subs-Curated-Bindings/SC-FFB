"use strict";
// Electron side of settings-window.test.cjs: opens the real electron/settings.html in a hidden window (its own temp
// userData, a stub window.ffb from settings-window-preload.cjs, no engine, no HID, no game) and checks the left menu,
// the pages and the search. Every check about WHERE a setting is drawn; the save checks prove none of it changes
// WHAT is saved. Prints one line per check: RESULT {"name", "pass", "detail"}.
// usage: electron test/settings-window-run.cjs
const { app, BrowserWindow } = require("electron");
const fs = require("fs"), os = require("os"), path = require("path");
const { STRENGTHS } = require("../engine/bridge.cjs");

app.setPath("userData", fs.mkdtempSync(path.join(os.tmpdir(), "scffb-window-test-")));
app.on("window-all-closed", () => {});   // the remembered-page checks close one window before opening the next

// Every key the window saves, each set away from its default, so a value that is not loaded or not saved shows.
const VALUES = {
  master: 0.65, "stick-x": "yaw", "fire-joy": 3, "fire-group-button": 7, "fire-all-button": 9,
  "game-dir": "D:\\Games\\StarCitizen\\LIVE", passphrase: "test-phrase-not-real", overlay: true, "overlay-port": 3001,
  "pitch-device": "vjoy-2", "pitch-device-name": "vJoy 2", "pitch-axis": "y", "pitch-invert": true,
  "thrust-device": "346e:1002", "thrust-device-name": "MOZA AB6", "thrust-axis": "rx", "thrust-invert": false,
  "brake-device": "vjoy-1", "brake-device-name": "vJoy 1", "brake-button": 33,
  "boost-device": "", "boost-device-name": "", "boost-button": 1,
};
STRENGTHS.forEach(([name], i) => { if (name !== "master") VALUES[name] = Math.round((0.11 + 0.031 * i) * 100) / 100; });

const PAGES = ["general", "stick", "inputs", "forces", "overlay", "bases", "about"];
// Where each setting is drawn (the page Sub approved for it).
const HOME = { master: "general", passphrase: "general", "game-dir": "general", "stick-x": "stick", "fire-joy": "stick",
  "fire-group-button": "stick", "fire-all-button": "stick", "flight-inputs": "inputs", "pitch-invert": "inputs",
  controllers: "inputs", spring: "forces", "g-strain": "forces", overlay: "overlay", "overlay-port": "overlay" };

const results = [];
const ok = (name, pass, detail = "") => results.push({ name, pass: !!pass, detail: String(detail) });

async function open(values, auth) {
  const arg = Buffer.from(JSON.stringify({ values, auth })).toString("base64");
  const win = new BrowserWindow({ show: false, width: 860, height: 820,
    webPreferences: { preload: path.join(__dirname, "settings-window-preload.cjs"), contextIsolation: false, sandbox: false,
      additionalArguments: [`--ffb-test=${arg}`] } });
  await win.loadFile(path.join(__dirname, "..", "electron", "settings.html"));
  // a block per call: each call's consts stay its own (every call shares the page's global scope)
  const js = (code) => win.webContents.executeJavaScript(`{ ${code}\n}`);
  for (let i = 0; i < 100 && !(await js("document.querySelectorAll('#strengths .row').length > 0 && !!document.getElementById('pitch-invert')")); i++) {
    await new Promise((r) => setTimeout(r, 30));
  }
  await new Promise((r) => setTimeout(r, 50));
  return { win, js };
}

async function main() {
  // ---- a first window: everything set up, no passphrase trouble -------------------------------------------------
  let { win, js } = await open(VALUES, "");
  // helpers for the checks below, defined once on the page (each executeJavaScript shares its global scope)
  await js("window.shown = (el) => !!el && getComputedStyle(el).display !== 'none' && !el.closest('.tab-off, .q-off'); window.own = (g) => g.dataset.tab || 'general'; 0");
  const shown = "", ownJs = "";
  ok("a first open (nothing remembered) shows General", (await js("ffbNav.current()")) === "general");
  const menu = await js("[...document.querySelectorAll('#tabs button[data-tab]')].map((b) => b.dataset.tab)");
  ok("the menu lists the seven pages in order", menu.join() === PAGES.join(), menu.join());
  const orphans = await js(`${ownJs} [...document.querySelectorAll('#pages > .group')].map(own).filter((t) => !${JSON.stringify(PAGES)}.includes(t))`);
  ok("every group belongs to a page the menu can open", orphans.length === 0, orphans.join());

  for (const p of PAGES) {
    const r = await js(`${shown} ${ownJs} ffbNav.show(${JSON.stringify(p)});
      const g = [...document.querySelectorAll('#pages > .group')];
      ({ wrong: g.filter((x) => shown(x) !== (own(x) === ${JSON.stringify(p)})).map((x) => own(x) + ':' + x.querySelector('h2').textContent),
         mine: g.filter((x) => own(x) === ${JSON.stringify(p)} && shown(x)).length,
         selected: [...document.querySelectorAll('#tabs [aria-selected=true]')].map((b) => b.dataset.tab).join() })`);
    ok(`page ${p} shows exactly its own groups, and its menu button is the selected one`,
      r.wrong.length === 0 && r.mine > 0 && r.selected === p, `${r.mine} shown; wrong: ${r.wrong.join(" | ")}; selected ${r.selected}`);
  }

  for (const [id, page] of Object.entries(HOME)) {
    const r = await js(`${ownJs} const g = document.getElementById(${JSON.stringify(id)})?.closest('.group');
      ({ n: document.querySelectorAll('#' + CSS.escape(${JSON.stringify(id)})).length, at: g ? own(g) : '(none)' })`);
    ok(`${id} is drawn once, on the ${page} page`, r.n === 1 && r.at === page, `${r.n} copies, on ${r.at}`);
  }
  ok("the support links are on About", (await js("document.querySelector('.support').closest('.group').dataset.tab")) === "about");
  ok("the Fan Kit notice shows under every page", await js(`${shown} ffbNav.show('forces'); shown(document.querySelector('.fankit'))`));

  // ---- loading and saving: the same values back, whatever is hidden ----------------------------------------------
  const roundTrip = (got) => {
    const bad = Object.keys(got).filter((k) => JSON.stringify(got[k]) !== JSON.stringify(VALUES[k]));
    const missing = Object.keys(VALUES).filter((k) => !(k in got) && !(k === "boost-button" && VALUES["boost-device"] === ""));
    return { pass: bad.length === 0 && missing.length === 0, detail: `wrong: ${bad.map((k) => `${k}=${JSON.stringify(got[k])}`).join(", ") || "none"}; missing: ${missing.join(", ") || "none"}` };
  };
  await js("ffbNav.show('general')");
  let rt = roundTrip(await js("collect()"));
  ok("every loaded setting reads back unchanged (the save payload equals settings.json)", rt.pass, rt.detail);
  for (const p of PAGES) {
    const got = await js(`ffbNav.show(${JSON.stringify(p)}); ffbNav.search('zzqx-nothing'); document.getElementById('save').click();
      new Promise((r) => setTimeout(() => r(window.__saved[window.__saved.length - 1]), 20))`);
    rt = roundTrip(got);
    ok(`Save on the ${p} page during a search with no hits sends every setting unchanged`, rt.pass, rt.detail);
  }
  // A changed field on a hidden page is saved: master (General) and a strength (Forces) edited while About is open.
  const edited = await js(`ffbNav.show('about'); ffbNav.search('github');
    document.getElementById('master').value = 0.35; document.getElementById('spring').value = 0.77;
    document.getElementById('stick-x').value = 'roll'; document.getElementById('pitch-invert').checked = false;
    document.getElementById('save').click();
    new Promise((r) => setTimeout(() => r(window.__saved[window.__saved.length - 1]), 20))`);
  ok("Save sends fields edited on hidden pages (master, a strength, stick left/right, an invert)",
    edited.master === 0.35 && edited.spring === 0.77 && edited["stick-x"] === "roll" && edited["pitch-invert"] === false,
    `master ${edited.master}, spring ${edited.spring}, stick-x ${edited["stick-x"]}, pitch-invert ${edited["pitch-invert"]}`);

  // The Curated Bindings MOZA preset fills all four inputs and yaw; Save sends exactly the pack's vJoy layout.
  const moza = await js(`ffbNav.show('inputs'); ffbNav.search(''); document.getElementById('moza-preset').click();
    document.getElementById('save').click();
    new Promise((r) => setTimeout(() => r({ saved: window.__saved[window.__saved.length - 1],
      found: ['pitch', 'thrust', 'brake', 'boost'].map((n) => document.getElementById(n + '-found').textContent) }), 20))`);
  const want = { "stick-x": "yaw", "pitch-device": "vjoy-2", "pitch-axis": "y", "pitch-invert": false,
    "thrust-device": "vjoy-1", "thrust-axis": "ry", "thrust-invert": true, "brake-device": "vjoy-1", "brake-button": 50,
    "boost-device": "vjoy-1", "boost-button": 62, "boost-device-name": "vJoy 1" };
  const off = Object.keys(want).filter((k) => moza.saved[k] !== want[k]);
  ok("the Curated Bindings MOZA preset saves the pack's layout (vJoy 2 Y pitch, vJoy 1 Ry thrust, buttons 50 and 62, yaw)",
    off.length === 0 && moza.saved.master === 0.35, `wrong: ${off.map((k) => `${k}=${moza.saved[k]}`).join(", ") || "none"}; shown: ${moza.found.join(" | ")}`);

  // ---- search ------------------------------------------------------------------------------------------------------
  let r = await js(`${shown} ${ownJs} ffbNav.show('forces'); ffbNav.search('passphrase');
    const g = [...document.querySelectorAll('#pages > .group')].filter(shown);
    ({ pages: [...new Set(g.map(own))], where: g.map((x) => x.dataset.where), searching: document.documentElement.classList.contains('searching'),
       count: document.querySelector('#tabs [data-tab=general] .qn')?.textContent || '' })`);
  ok("search finds a setting on another page than the open one", r.pages.includes("general"), r.pages.join());
  ok("while searching, each hit carries its page's name", r.searching && r.where.length > 0 && r.where.every(Boolean), r.where.join());
  ok("the menu counts the hits on each page", Number(r.count) > 0, `General: ${r.count}`);
  r = await js(`${shown} ffbNav.search('space brake');
    ({ brake: shown(document.getElementById('brake-found')), pitch: shown(document.getElementById('pitch-found')) })`);
  ok("a row inside the generated flight-input list shows alone", r.brake && !r.pitch, `brake ${r.brake}, pitch ${r.pitch}`);
  r = await js(`${shown} ffbNav.search('insane'); shown(document.getElementById('stick-x'))`);
  ok("search reads a dropdown's choices (insane finds stick left/right)", r);
  r = await js(`${shown} ffbNav.search('Telemetry Passphrase copied'); shown(document.getElementById('passphrase'))`);
  ok("search reads placeholders too", r);
  r = await js(`${shown} ffbNav.search('zzqx-nothing');
    ({ empty: !document.getElementById('q-empty').hidden, text: document.getElementById('q-empty').textContent,
       groups: [...document.querySelectorAll('#pages > .group')].filter(shown).length })`);
  ok("a search with no hits says so and shows no group", r.empty && r.groups === 0, `${r.text} / ${r.groups}`);
  r = await js(`${shown} ${ownJs} ffbNav.show('overlay'); ffbNav.search('spring'); ffbNav.search('');
    ({ searching: document.documentElement.classList.contains('searching'),
       pages: [...new Set([...document.querySelectorAll('#pages > .group')].filter(shown).map(own))] })`);
  ok("clearing the search returns to the open page", !r.searching && r.pages.join() === "overlay", r.pages.join());

  // ---- the remembered page, and General when the game wants a passphrase ------------------------------------------
  await js("ffbNav.show('forces')");
  win.destroy();
  ({ win, js } = await open(VALUES, ""));
  ok("the last page opened is remembered", (await js("ffbNav.current()")) === "forces", await js("ffbNav.current()"));
  win.destroy();
  ({ win, js } = await open(VALUES, "missing"));
  ok("General opens when the game asks for a passphrase", (await js("ffbNav.current()")) === "general", await js("ffbNav.current()"));
  await js("ffbNav.show('forces')");
  win.destroy();
  ({ win, js } = await open(VALUES, "wrong"));
  ok("General opens when the game refused the passphrase", (await js("ffbNav.current()")) === "general", await js("ffbNav.current()"));
  await js("ffbNav.show('forces')");
  win.destroy();
  ({ win, js } = await open({ ...VALUES, passphrase: "" }, ""));
  ok("General opens when no passphrase is saved", (await js("ffbNav.current()")) === "general", await js("ffbNav.current()"));
  win.destroy();
}

app.whenReady().then(main).catch((e) => ok("the window test ran", false, e.stack)).finally(() => {
  for (const r of results) console.log(`RESULT ${JSON.stringify(r)}`);
  app.exit(0);
});
