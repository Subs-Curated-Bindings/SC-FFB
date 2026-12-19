"use strict";
// Stands in for electron/preload.cjs in the settings-window test: window.ffb answers from the test's own values, and
// save() records what the window would have written instead of touching settings.json or restarting an engine.
const { STRENGTHS } = require("../engine/bridge.cjs");
const { INPUTS } = require("../engine/inputs.cjs");

const arg = process.argv.find((a) => a.startsWith("--ffb-test="));
const { values, auth } = JSON.parse(Buffer.from(arg.slice("--ffb-test=".length), "base64").toString("utf8"));

window.__saved = [];
window.ffb = {
  get: async () => ({
    values, auth, lan: "192.168.1.50", file: "settings.json",
    strengths: STRENGTHS.filter(([name]) => name !== "master").map(([name, def, help]) => ({ name, def, help })),
    inputs: Object.entries(INPUTS).map(([name, { kind, ask }]) => ({ name, kind, ask })),
  }),
  save: async (v) => { window.__saved.push(JSON.parse(JSON.stringify(v))); return true; },
  pickGameDir: async () => null,
  openLog: async () => {},
  detectButton: async () => ({ error: "test" }),
  detectInput: async () => ({ error: "test" }),
  readInputs: async () => ({ pitch: null, thrust: null, brake: null, boost: null }),
  listControllers: async () => [{ id: "vjoy-1", name: "vJoy 1" }],
};
