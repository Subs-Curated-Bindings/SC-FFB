"use strict";
// Settings window: the left menu, its pages and the search box, the same as SC Overlay's settings (Sub, 2026-12-18).
// Pure display. A .group with data-tab="<page>" shows only on that page; one with no data-tab is General. Hidden
// groups and rows stay in the DOM, so settings.js reads and saves every input whichever page is open and whatever
// the search box says. The open page is remembered in localStorage (a view preference, not a setting).
// Search looks across EVERY page: a group whose heading matches shows whole, otherwise only its matching rows show
// (a row is a .row, a note or a support link; tooltips and placeholders count), each labeled with its page.
(function () {
  const KEY = "ffbSettingsTab";
  const nav = document.getElementById("tabs");
  const pages = document.getElementById("pages");
  const box = document.getElementById("set-search");
  const empty = document.getElementById("q-empty");
  const root = document.documentElement;
  const buttons = [...nav.querySelectorAll("button[data-tab]")];
  const known = buttons.map((b) => b.dataset.tab);
  const names = Object.fromEntries(buttons.map((b) => [b.dataset.tab, b.textContent.trim()]));
  const ROW = ".row, p.note, .support";
  let current = "general";
  const groups = () => pages.querySelectorAll(":scope > .group");
  const own = (el) => el.dataset.tab || "general";
  for (const g of groups()) g.dataset.where = names[own(g)] || names.general;

  function setCount(b, n) {
    let span = b.querySelector(".qn");
    if (n === null) { if (span) span.remove(); b.classList.remove("q-none"); return; }
    if (!span) { span = document.createElement("span"); span.className = "qn"; b.append(span); }
    span.textContent = n ? String(n) : "";
    b.classList.toggle("q-none", !n);
  }

  function filter() {
    const raw = box.value.trim();
    for (const el of pages.querySelectorAll(".q-off")) el.classList.remove("q-off");
    if (!raw) {
      root.classList.remove("searching");
      empty.hidden = true;
      for (const b of buttons) setCount(b, null);
      for (const g of groups()) g.classList.toggle("tab-off", own(g) !== current);
      return;
    }
    root.classList.add("searching");
    const terms = raw.toLowerCase().split(/\s+/);
    const textOf = (el) => {
      let t = el.textContent || "";
      for (const n of el.querySelectorAll("[title], [placeholder]")) t += ` ${n.getAttribute("title") || ""} ${n.getAttribute("placeholder") || ""}`;
      return t.toLowerCase();
    };
    const match = (el) => { const t = textOf(el); return terms.every((w) => t.includes(w)); };
    const counts = {};
    let total = 0;
    for (const g of groups()) {
      g.classList.remove("tab-off");
      let hits = 0;
      const head = g.querySelector(":scope > h2");
      if (head && match(head)) {
        hits = 1;
      } else {
        const rows = [...g.querySelectorAll(ROW)].filter((r) => !(r.parentElement && r.parentElement.closest(ROW)));
        const hit = rows.filter(match);
        if (hit.length) {
          hits = hit.length;
          for (const r of rows) if (!hit.includes(r)) r.classList.add("q-off");
          for (const c of g.children) {
            if (c === head) continue;
            if (!hit.some((h) => c === h || c.contains(h))) c.classList.add("q-off");
          }
        } else if (match(g)) {
          hits = 1;
        }
      }
      if (!hits) { g.classList.add("q-off"); continue; }
      counts[own(g)] = (counts[own(g)] || 0) + hits;
      total += hits;
    }
    for (const b of buttons) setCount(b, counts[b.dataset.tab] || 0);
    empty.hidden = total > 0;
    empty.textContent = `No settings match \u201c${raw}\u201d.`;
    window.scrollTo(0, 0);
  }

  function show(tab) {
    if (!known.includes(tab)) tab = "general";
    current = tab;
    box.value = "";
    for (const b of buttons) b.setAttribute("aria-selected", b.dataset.tab === tab ? "true" : "false");
    try { localStorage.setItem(KEY, tab); } catch { /* storage blocked: the page just is not remembered */ }
    filter();
    window.scrollTo(0, 0);
  }

  nav.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-tab]");
    if (b) show(b.dataset.tab);
  });
  box.addEventListener("input", filter);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && box.value) { e.preventDefault(); box.value = ""; filter(); }
  });
  let start = "general";
  try { start = localStorage.getItem(KEY) || "general"; } catch { /* default */ }
  show(start);
  // settings.js opens General when the game wants a passphrase (why this window opened on its own); the window test
  // drives the pages and the search through these too.
  window.ffbNav = { show, search: (q) => { box.value = q || ""; filter(); }, current: () => current };
})();
