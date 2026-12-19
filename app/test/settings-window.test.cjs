"use strict";
// The settings window's left menu, pages and search (settings-nav.js), checked in a real but hidden Electron window
// by settings-window-run.cjs: every setting is drawn on its page, search finds it from any page, and Save sends
// every setting unchanged whichever page is open. No engine, no HID, no game, no settings.json of the player's.
const test = require("node:test");
const assert = require("node:assert");
const { spawnSync } = require("node:child_process");
const path = require("node:path");

test("settings window: left menu, pages and search", () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(require("electron"), [path.join(__dirname, "settings-window-run.cjs")], { env, encoding: "utf8", timeout: 60000 });
  const results = (run.stdout || "").split(/\r?\n/).filter((l) => l.startsWith("RESULT ")).map((l) => JSON.parse(l.slice(7)));
  assert.ok(results.length > 30, `the window test ran (${results.length} checks; exit ${run.status}; ${run.stderr || ""})`);
  const failed = results.filter((r) => !r.pass);
  assert.deepStrictEqual(failed, [], failed.map((r) => `${r.name}: ${r.detail}`).join("\n"));
});
