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

const shown = new Map();   // id -> { axes, buttons } as last PRINTED (a slow sweep is many tiny steps: compare to this)
const count = new Map();   // id -> reports in the current second
const t0 = Date.now();
let nextRate = 1;
const timer = setInterval(() => {
  const t = (Date.now() - t0) / 1000;
  ctl.poll(t, (id, s) => {
    count.set(id, (count.get(id) || 0) + 1);
    const prev = shown.get(id);
    const axes = prev ? { ...prev.axes } : {};
    const parts = [];
    for (const [a, v] of Object.entries(s.axes)) {
      if (!prev || Math.abs(prev.axes[a] - v) >= 0.05) { parts.push(`${AXIS_LABEL[a]} ${v.toFixed(2)}`); axes[a] = v; }
    }
    const down = [...s.buttons].sort((a, b) => a - b).join(" ");
    if (!prev || down !== prev.buttons) parts.push(`buttons [${down}]`);
    if (parts.length) console.log(`${t.toFixed(1).padStart(5)} s  ${id}: ${parts.join(", ")}`);
    shown.set(id, { axes, buttons: down });
  });
  if (t >= nextRate) {   // reports per second, per device that sent any
    const busy = [...count].filter(([, n]) => n).map(([id, n]) => `${id} ${n}/s`);
    if (busy.length) console.log(`${t.toFixed(1).padStart(5)} s  reports: ${busy.join(", ")}`);
    count.clear();
    nextRate += 1;
  }
  if (t >= seconds) {
    clearInterval(timer);
    ctl.close();
  }
}, 20);
