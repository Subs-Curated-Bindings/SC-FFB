"use strict";
// Lists the game controllers SC FFB's flight inputs can see (HID), then prints what changes on them for a while.
// Read-only: it never sends anything to a device. Safe to run next to the engine and the game.
// usage: node tools/hid-inputs.cjs [seconds, default 20]
//        node tools/hid-inputs.cjs --detect button|axis [seconds, default 10]: the settings window's Detect, same code
const { Controllers, AXIS_LABEL } = require("../engine/hid.cjs");

const detectKind = process.argv[2] === "--detect" ? process.argv[3] : null;
const seconds = Number(process.argv[detectKind ? 4 : 2] || (detectKind ? 10 : 20));
const ctl = new Controllers(null);
ctl.poll(0);
for (const c of ctl.open.values()) {
  console.log(`${c.id}  ${c.name}: axes ${Object.keys(c.axes).map((a) => AXIS_LABEL[a]).join(" ")}, ${c.buttons} buttons`);
}
if (!ctl.open.size) console.log("no game controllers found");
if (detectKind) {
  console.log(detectKind === "axis" ? `Detect: pull the stick back or push the throttle forward and hold (${seconds} s)...`
    : `Detect: press a button and let go (${seconds} s)...`);
  require("../engine/inputs.cjs").detect(detectKind, { controllers: ctl, seconds })
    .then((r) => console.log(JSON.stringify(r)))
    .finally(() => ctl.close());
  return;
}
console.log(`move or press something (${seconds} s)...`);

const last = new Map();   // id -> { axes, buttons }
const t0 = Date.now();
const timer = setInterval(() => {
  ctl.poll((Date.now() - t0) / 1000, (id, s) => {
    const prev = last.get(id);
    const parts = [];
    for (const [a, v] of Object.entries(s.axes)) if (!prev || Math.abs(prev.axes[a] - v) >= 0.05) parts.push(`${AXIS_LABEL[a]} ${v.toFixed(2)}`);
    const down = [...s.buttons].sort((a, b) => a - b).join(" ");
    if (!prev || down !== [...prev.buttons].sort((a, b) => a - b).join(" ")) parts.push(`buttons [${down}]`);
    if (parts.length) console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)} s  ${id}: ${parts.join(", ")}`);
    last.set(id, s);
  });
  if (Date.now() - t0 >= seconds * 1000) {
    clearInterval(timer);
    ctl.close();
  }
}, 20);
