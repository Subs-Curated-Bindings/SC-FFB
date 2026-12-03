"use strict";
// Compares two --fake bridge logs of the same replay, the way tests/README.md describes:
//   1. the event lines, in order, must match exactly;
//   2. the count of FB commands per effect number must agree within a few percent.
// usage: node app/tools/compare-logs.cjs <before.log> <after.log> [tolerance=0.05]
// Exit code 0 = both pass. Refreshed lines (G load, thrusters, push) vary in timing from run to run, so they are
// not compared.
const fs = require("fs");

const EVENTS = ["IMPACT", "DESTROYED", "MISSILE", "launched", "ship:", "FLIGHT READY", "dodged", "touchdown",
  "landing gear", "warning", "LOW FUEL", "boost ran dry", "QUANTUM"];

function read(file) {
  const lines = fs.readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((l) => l.slice(9));
  const events = lines.filter((l) => !l.startsWith("FB ") && EVENTS.some((e) => l.includes(e)));
  const fb = {};
  for (const l of lines) {
    const m = l.startsWith("FB ") && l.match(/#(\d+)/);
    if (m) fb[m[1]] = (fb[m[1]] || 0) + 1;
  }
  return { events, fb };
}

const [a, b] = [read(process.argv[2]), read(process.argv[3])];
const tol = Number(process.argv[4] || 0.05);

let ok = true;
const n = Math.max(a.events.length, b.events.length);
let firstDiff = -1;
for (let i = 0; i < n; i++) if (a.events[i] !== b.events[i]) { firstDiff = i; break; }
console.log(`event lines: ${a.events.length} vs ${b.events.length}, ${firstDiff < 0 ? "IDENTICAL, in order" : `first difference at #${firstDiff + 1}`}`);
if (firstDiff >= 0) {
  ok = false;
  for (let i = Math.max(0, firstDiff - 2); i < Math.min(n, firstDiff + 5); i++) {
    console.log(`  ${i + 1}: ${a.events[i] || "(none)"}  |  ${b.events[i] || "(none)"}`);
  }
}

console.log("FB commands per effect:  effect  before  after  diff");
const ids = [...new Set([...Object.keys(a.fb), ...Object.keys(b.fb)])].sort((x, y) => x - y);
let ta = 0, tb = 0;
for (const id of ids) {
  const x = a.fb[id] || 0, y = b.fb[id] || 0;
  ta += x; tb += y;
  const d = x ? (y - x) / x : y ? 1 : 0;
  const bad = Math.abs(d) > tol;
  if (bad) ok = false;
  console.log(`  #${String(id).padEnd(4)} ${String(x).padStart(7)} ${String(y).padStart(6)}  ${(d * 100).toFixed(1).padStart(6)}%${bad ? "  OVER" : ""}`);
}
console.log(`  total ${String(ta).padStart(7)} ${String(tb).padStart(6)}  ${(((tb - ta) / (ta || 1)) * 100).toFixed(1).padStart(6)}%`);
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
