// 画面の試験の台。ui.mjs をそのまま、本物のひな形から組み立てた小さい偽の画面の上で動かす。横向きのスマホでは、ライブの帯の並び・押した所に在る物・帯の送りも、計算で答える（下の lay）。
// 本物と違う所（横向き）: 同点の案内は、本物より低く並ぶ（上の余白と、見出しの在る段の高さを写していない）。PK 戦の全画面でも、チームのボタンは消していない。
// 読み込んだ試験では、Date.now が、ずっと偽の時計（wall）になる。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { RPDX, evalFile } from "./load.mjs";

export const here = dirname(fileURLToPath(import.meta.url)), appDir = join(here, "..", "app");
evalFile(join(appDir, "markup.mjs"));
export const { live: L, generic: G, engine: E, subs: S, scenlib: SCN } = RPDX;
export const UI = readFileSync(join(appDir, "ui.mjs"), "utf8");
export const HTML = readFileSync(join(appDir, "index.template.html"), "utf8").replace(/^[\s\S]*<body>/, "").replace(/<script[\s\S]*$/, "");

/* ------------------------------ 偽の画面 ------------------------------ */
const VOID = new Set(["input", "br", "img", "hr", "meta", "link"]);
const unesc = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const camel = (s) => s.replace(/-(\w)/g, (_, c) => c.toUpperCase());
// 横向きのスマホの、ライブの帯の並び。app.css の終わりのまとまりのうち、高さと順に関わる決まりだけを写す（字の幅は、およその値）。
// 返す値 = 帯の中の物の場所（送った分を引き、貼り付く物は上の端に留めた形）。送れる限りを超えた送りは、ここで詰める
const lay = (doc) => {
  // 答えは控えない（毎回、いまの中身から並べ直す）。帯の中の id だけを、始めに 1 回で集める
  const ids = new Map(), pick1 = (e) => { if (e.attrs.has("id") && !ids.has(e.id)) ids.set(e.id, e); for (const k of e.kids) if (k.tag) pick1(k); }; pick1(doc.bar);
  const { W, H } = doc.land, $ = (s) => ids.get(s.slice(1)), bar = doc.bar, has = (c) => doc.body.classList.contains(c);
  const side = Math.min(420, W / 2), x0 = W + 5 - side, w = side - 26, y0 = 9, view = H - 18, pk = has("pk-open"), un = has("live-unsaved");
  const pad = un ? 0 : pk ? 4 : 10, gap = pk ? 4 : 8, at = new Map(), blocks = [], shown = (el) => el.children.filter((x) => x.seen);
  const wide = (s, px) => [...s].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? px : px * 0.55), 0), lines = (s, max) => Math.max(1, Math.ceil(wide(s, 12) / max));
  const btn = (el) => Math.max(44, wide(el.textContent, 13) + 30), num = (el) => Math.max(44, wide(el.textContent, 14) + 18);
  // 左から並べ、入らなければ次の段へ。返す値 = 高さ
  const flow = (els, size, g, y, { x = 0, wrap = true } = {}) => {
    let cx = x, cy = 0;
    for (const el of els) { const k = size(el); if (wrap && cx > x && cx + k > w + 0.01) { cx = x; cy += 44 + g; } at.set(el, { left: x0 + cx, top: y + cy, width: k, height: 44 }); cx += k + g; }
    return els.length ? cy + 44 : 0;
  };
  const block = (sel, size, stick = null) => { const el = $(sel); if (el.seen) blocks.push({ el, size, stick }); };
  if (un) block("#liveWarn", () => (pk ? 22 : 31), 0);
  block("#liveHead", (y, el) => flow(shown(el), (x) => (x.tag === "button" ? btn(x) : x.id === "liveDot" ? 10 : wide(x.textContent, x.tag === "b" ? 20 : 12)), 8, y, { wrap: !pk }));
  block("#liveHold", (y, el) => flow(el.querySelectorAll("button"), btn, 6, y));
  if ($("#liveLog").textContent) block("#liveLog", (y, el) => 18 * Math.min(4, lines(el.textContent, w)), pk ? null : un ? 31 : 0);
  const teams = () => block("#liveTeams", (y, el) => flow(el.children, () => (w - 8) / 2, 8, y)), panel = () => block("#pkPanel", (y, el) => {
    // いつも見える物（コースと結果）を先に。残りは、欄の中を送って見る
    const first = el.querySelectorAll("#pkGrid .cell, .pk-res"), h = flow([...first, ...el.querySelectorAll("button").filter((x) => x.seen && !first.includes(x))], () => (w - 24) / 4, 6, y);
    return pk ? 144 : h;
  });
  const pick = () => block("#liveSubPick", (y, el) => {
    const g = el.style.display === "block" ? 0 : 6; let h = 0;
    for (const [i, x] of el.children.entries()) {
      if (i) h += g;
      const hint = x.classList.contains("hint"), nums = x.classList.contains("live-nums"); if (hint) h += 7;
      const k = hint ? 19.8 * lines(x.textContent, w) : nums ? flow(x.children, num, 6, y + h) : 44;
      at.set(x, { left: x0, top: y + h, width: w, height: k }); h += k;
    }
    return h;
  });
  if (!pk) block("#liveSetup", (y, el) => { flow(el.querySelectorAll("button"), btn, 6, y + 81); return 125; });
  teams();
  if (pk) { pick(); panel(); } else { block("#liveEvents", (y, el) => flow(el.children, () => (w - 8) / 2, 8, y)); pick(); panel(); }
  block("#liveEnd", (y, el) => { const [label, ...rest] = el.children, h = Math.max(44, 18 * lines(label.textContent, 74)); at.set(label, { left: x0, top: y, width: 74, height: h }); return Math.max(h, flow(rest, btn, 6, y, { x: 80 })); });
  let y = y0 + pad;
  for (const b of blocks) { const h = b.size(y, b.el); at.set(b.el, { left: x0, top: y, width: w, height: h }); y += h + gap; }
  const max = Math.max(0, y - gap + (pk ? 4 : 10) - y0 - view), sent = Math.min(doc.sentBar, max); doc.sentBar = sent;
  for (const r of at.values()) r.top -= sent;
  const stuck = blocks.filter((b) => b.stick != null).map((b) => { const r = at.get(b.el); r.top = Math.max(r.top, y0 + pad + b.stick); return b.el; });
  at.set(bar, { left: x0 - 13, top: 8, width: side, height: H - 16 });
  for (const r of at.values()) { r.right = r.left + r.width; r.bottom = r.top + r.height; }
  return { at, stuck, pad, y0, view, un, pk };
};
// 選択子の字の読み方は、字だけで決まるので、1 度読んだ物を使い回す（画面の中身は控えない）
const PARTS = new Map(), WORDS = new Map(), once = (map, k, make) => { let v = map.get(k); if (!v) map.set(k, v = make()); return v; };
export const makeDom = () => {
  const doc = { active: null, phone: false, sent: [], glWidth: 300, logText: 18,
    land: null, sentBar: 0, writes: 0, pressed: null, under: null };   // land = 横向きのスマホの画面の大きさ（在れば、ライブの帯の中は lay の場所で答える）・sentBar = 帯の送り・writes = 送りを書いた回数・pressed = いちばん後に押した物・under = 押した所に在る物の答えを決める関数
  // sent = 見える所へ送った部品と、そのときの文・glWidth = 絵の場所の幅・logText = 帯の知らせの、中身の高さ
  // 選択子: タグ・#id・.class・[属性]・[属性=値] と、その組み合わせ・子孫・コンマ
  const parts = (sel) => once(PARTS, sel, () => sel.split(",").map((x) => x.trim().match(/(?:\[[^\]]*\]|[^\s[])+/g).map((c) => {
    const t = /^[a-z][\w-]*/i.exec(c), out = { tag: t && t[0].toLowerCase(), cls: [], attr: [] };
    for (const m of c.replace(/\[[^\]]*\]/g, "").matchAll(/([#.])((?:\\.|[\w-])+)/g)) m[1] === "#" ? out.attr.push(["id", m[2]]) : out.cls.push(m[2]);
    for (const m of c.matchAll(/\[([\w-]+)(?:=(?:"([^"]*)"|([^\]"]*)))?\]/g)) out.attr.push([m[1], m[2] ?? m[3]]);
    return out;
  })));
  const fits = (el, c) => (!c.tag || c.tag === el.tag) && c.cls.every((k) => el.classList.contains(k)) && c.attr.every(([k, v]) => el.attrs.has(k) && (v === undefined || el.attrs.get(k) === v));
  const matches = (el, chain) => {
    if (!fits(el, chain.at(-1))) return false;
    let i = chain.length - 2;
    for (let p = el.parent; p && i >= 0; p = p.parent) if (p.tag && fits(p, chain[i])) i--;
    return i < 0;
  };
  const noopCtx = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === "measureText" ? () => ({ width: 10 }) : () => noopCtx), set: (o, k, v) => { o[k] = v; return true; } });
  class El {
    constructor(tag) {
      this.tag = tag; this.tagName = tag.toUpperCase(); this.attrs = new Map(); this.kids = []; this.parent = null; this.on = {}; this.early = new Set();
      this.style = { setProperty(k, v) { this[camel(k)] = v; } };
      const set = (fn) => { const c = new Set((this.attrs.get("class") || "").split(/\s+/).filter(Boolean)); fn(c); this.attrs.set("class", [...c].join(" ")); };
      this.classList = { contains: (c) => { const v = this.attrs.get("class") || ""; return once(WORDS, v, () => new Set(v.split(/\s+/))).has(c); }, add: (...a) => set((c) => a.forEach((x) => c.add(x))), remove: (...a) => set((c) => a.forEach((x) => c.delete(x))),
        toggle: (k, on = !this.classList.contains(k)) => { set((c) => (on ? c.add(k) : c.delete(k))); return on; } };
      const key = (k) => "data-" + String(k).replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());
      this.dataset = new Proxy({}, { get: (_, k) => this.attrs.get(key(k)), set: (_, k, v) => { this.attrs.set(key(k), String(v)); return true; }, deleteProperty: (_, k) => { this.attrs.delete(key(k)); return true; }, has: (_, k) => this.attrs.has(key(k)) });
    }
    get id() { return this.attrs.get("id") ?? ""; } set id(v) { this.attrs.set("id", v); }
    get className() { return this.attrs.get("class") ?? ""; } set className(v) { this.attrs.set("class", v); }
    get disabled() { return this.attrs.has("disabled"); } set disabled(v) { v ? this.attrs.set("disabled", "") : this.attrs.delete("disabled"); }
    setAttribute(k, v) { this.attrs.set(k, String(v)); if (k === "style") for (const d of String(v).split(";")) { const i = d.indexOf(":"); if (i > 0) this.style[camel(d.slice(0, i).trim())] = d.slice(i + 1).trim(); } }
    getAttribute(k) { return this.attrs.get(k) ?? null; } removeAttribute(k) { this.attrs.delete(k); }
    get children() { return this.kids.filter((k) => k instanceof El); } get firstChild() { return this.kids[0] ?? null; } hasChildNodes() { return this.kids.length > 0; }
    get textContent() { return this.kids.map((k) => (k instanceof El ? k.textContent : k)).join(""); }
    set textContent(s) { this.replaceChildren(); if (String(s ?? "") !== "") this.kids = [String(s)]; }
    replaceChildren(...c) { for (const k of this.kids) if (k instanceof El) k.parent = null; this.kids = []; this.append(...c); }
    append(...c) { for (const k of c) { if (k instanceof El) { k.remove(); k.parent = this; } this.kids.push(k); } }
    appendChild(c) { this.append(c); return c; }
    remove() { if (this.parent) { this.parent.kids = this.parent.kids.filter((k) => k !== this); this.parent = null; } }
    contains(x) { for (; x; x = x.parent) if (x === this) return true; return false; }
    set innerHTML(html) {
      this.replaceChildren(); this._v = undefined;
      let at = this;
      for (const m of html.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[^\s=>/]+(?:="[^"]*")?|\s+)*)\s*\/?>|([^<]+)/g)) {
        if (m[1]) { let p = at; while (p !== this && p.tag !== m[1].toLowerCase()) p = p.parent; if (p !== this) at = p.parent; continue; }
        if (m[4] !== undefined) { if (m[4].trim()) at.kids.push(unesc(m[4])); continue; }
        const el = new El(m[2].toLowerCase());
        for (const a of m[3].matchAll(/([^\s=]+)(?:="([^"]*)")?/g)) el.setAttribute(a[1], unesc(a[2] ?? ""));
        at.append(el);
        if (!VOID.has(el.tag)) at = el;
      }
    }
    get outer() { return `<${this.tag}${[...this.attrs].filter(([, v]) => v !== "").map(([k, v]) => ` ${k}="${v}"`).join("")}>${this.kids.map((k) => (k instanceof El ? k.outer : k)).join("")}</${this.tag}>`; }
    get value() {
      if (this._v !== undefined) return this._v;
      if (this.tag !== "select") return this.attrs.get("value") ?? (this.tag === "textarea" ? this.textContent : "");
      const o = this.querySelectorAll("option"), s = o.find((x) => x.attrs.has("selected")) ?? o[0];
      return s ? s.attrs.get("value") ?? s.textContent : "";
    }
    // 選ぶ欄に、一覧に無い値を入れると、本物と同じに空になる
    set value(v) { this._v = this.tag !== "select" || this.querySelectorAll("option").some((x) => (x.attrs.get("value") ?? x.textContent) === String(v)) ? String(v) : ""; }
    querySelectorAll(sel) { const list = parts(sel), out = []; const walk = (e) => { for (const k of e.children) { if (list.some((c) => matches(k, c))) out.push(k); walk(k); } }; walk(this); return out; }
    querySelector(sel) { const list = parts(sel), walk = (e) => { for (const k of e.kids) if (k instanceof El) { if (list.some((c) => matches(k, c))) return k; const r = walk(k); if (r) return r; } return null; }; return walk(this); }   // 始めの 1 つで止まる
    closest(sel) { const list = parts(sel); for (let e = this; e && e.tag; e = e.parent) if (list.some((c) => matches(e, c))) return e; return null; }
    addEventListener(k, f, early = false) { (this.on[k] ||= []).push(f); if (early) this.early.add(f); }   // early = 先祖が、押した物より先に受ける
    // 見えているか（本物の CSS のうち、この試験に要る決まりだけ）
    get seen() {
      if (!doc.root.contains(this)) return false;
      const phone = doc.phone, live = doc.body.classList.contains("live-on");
      for (let e = this; e && e.tag; e = e.parent) {
        if (e.style.display === "none" || e.inert) return false;
        if (e.id === "timelineWrap" && phone && !e.classList.contains("open")) return false;
        if (e.id === "tlToggle" && (!phone || live || doc.root.querySelector("#inspector").classList.contains("open"))) return false;
        if (["toggleL", "toggleR"].includes(e.id) && !phone) return false;
        if (["inspector", "editBar"].includes(e.id) && !e.classList.contains("open")) return false;
        if (doc.land && ["liveSubPick", "liveEvents", "liveSetup"].includes(e.id) && doc.body.classList.contains("pk-mode")) return false;
        if (e.classList.contains("modal-back") && !e.classList.contains("open")) return false;
      }
      return true;
    }
    getBoundingClientRect() { if (doc.land && doc.bar.contains(this)) return (this.seen && lay(doc).at.get(this)) || { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }; const off = doc.phone && this.closest("#dockL") && !this.closest("#dockL").classList.contains("shown"); return this.seen ? { left: off ? -500 : 0, top: 0, right: off ? -400 : 100, width: 100, height: 44, bottom: 44 } : { left: 0, top: 0, right: 0, width: 0, height: 0, bottom: 0 }; }
    get offsetHeight() { return this.getBoundingClientRect().height; } get clientTop() { return doc.land && this.id === "liveBar" ? 1 : 0; }
    // 送れる限りを超えて書いた分と、中身が縮んで余った分は、読むときに詰める
    get scrollTop() { if (this.id !== "liveBar") return 0; if (doc.land) lay(doc); return doc.sentBar; } set scrollTop(v) { if (this.id === "liveBar") { doc.writes++; doc.sentBar = Math.max(0, v); } }
    focus() { if (this.seen && !this.disabled && (this.tabIndex != null || ["button", "input", "select", "textarea"].includes(this.tag))) { doc.active = this; if (doc.land && doc.bar.contains(this)) this.reach(); } }
    // 帯の中で、見えていなければ、見える所まで送る（フォーカスを移したときと、指で送ったとき）
    reach() { const { y0, view } = lay(doc), r = this.getBoundingClientRect(); if (r.height && r.bottom > y0 + view) doc.sentBar += r.bottom - y0 - view; else if (r.height && r.top < y0) doc.sentBar = Math.max(0, doc.sentBar + r.top - y0); }
    // 本物と同じ順: 先祖の「先に受ける」→ 自分 → 先祖の「あとに受ける」。道は、押したときに決まる。止められたら、そこで終わる
    click(o = {}) {
      if (this.disabled) return; doc.pressed = this;
      let stop = false; const up = [], e = { target: this, timeStamp: wall, detail: 0, clientX: 0, clientY: 0, ...o, stopPropagation() { stop = true; }, preventDefault() {} };
      for (let p = this.parent; p; p = p.parent) up.push(p);
      const hear = (list, early) => { for (const p of list) for (const f of p.on.click || []) if (!stop && p.early.has(f) === early) f(e); };
      hear([...up].reverse(), true); if (stop) return;
      if (this.onclick) this.onclick(e); for (const f of this.on.click || []) f(e);
      hear(up, false);
    }
    scrollIntoView(o) { doc.sent.push([this.id, o, this.textContent, doc.root.querySelector("#matchSel").value]); }
    getContext() { return noopCtx; } setPointerCapture() {} get clientWidth() { return this.id === "gl" ? doc.glWidth : 300; }
    get clientHeight() { return doc.land && this.id === "liveBar" ? doc.land.H - 18 : this.id === "liveLog" ? 18 : 200; } get scrollHeight() { return this.id === "liveLog" ? doc.logText : 200; }
  }
  // 画面のその点に在る物。何も決めていなければ、「押した物がそこに残っている」と答える（作り直されていれば、同じ名前の新しいボタン）
  const nameOf = (x) => x.getAttribute("aria-label") || x.textContent;
  doc.fromPoint = (x, y, now = null) => {
    if (doc.under) return doc.under(x, y);
    if (!doc.land) { const p = doc.pressed; return !p ? null : p.seen ? p : doc.bar.querySelectorAll("button").find((q) => q.seen && nameOf(q) === nameOf(p)) ?? null; }
    const { at, stuck, y0, view } = now ?? lay(doc), on = (r) => r && x >= r.left && x < r.right && y >= r.top && y < r.bottom;
    if (y < y0 || y >= y0 + view) return doc.body;
    return stuck.find((el) => on(at.get(el))) ?? [...at].filter(([el, r]) => !stuck.includes(el) && on(r)).map(([el]) => el).sort((p, q) => (p.contains(q) ? 1 : -1))[0] ?? doc.body;
  };
  // 効く値（送ったあとも上に残る物の数え方に要る 3 つだけ）
  doc.styleOf = (el) => {
    const s = { position: "static", top: "auto", paddingTop: "0px" };
    if (!doc.land || doc.body.classList.contains("pk-mode")) return s;
    const { un, pk, pad } = lay(doc);   // 試合中の PK の間は、知らせは貼り付かない（top の値だけは残る）
    if (el.id === "liveBar") s.paddingTop = `${pad}px`;
    if (el.id === "liveWarn" && un) Object.assign(s, { position: "sticky", top: "0px" });
    if (el.id === "liveLog") Object.assign(s, { position: pk ? "static" : "sticky", top: un ? "31px" : "0px" });
    return s;
  };
  doc.root = new El("html"); doc.body = new El("body"); doc.root.append(doc.body); doc.body.innerHTML = HTML; doc.El = El; doc.bar = doc.root.querySelector("#liveBar");   // ライブの帯そのものは、作り直されない（中身だけが替わる）
  return doc;
};

/* ------------------------------ 動かす台 ------------------------------ */
export let wall = 1_800_000_000_000;
Date.now = () => wall;   // 保存に付く時刻も、同じ偽の時計で読む
export const tick = (ms) => (wall += ms);   // 読み込んだ側から偽の時計を進める（値を返す）
export const LIVE_LS = "rpdx.live.autosave.v1", SCEN_LS = "rpdx.scenario.v1";
export const PROBE = `
  globalThis.probe = { liveState, pkState, holds, curveStore, liveRebuild, liveTick, liveSave, refreshScenario, selectPlayer, updateInspector, setEditMode, nudgeSel, undoEdit, pkFieldOf, setMatch,
    get pkTeam() { return pkTeam; }, get pkRefresh() { return pkRefresh; },
    get rosterEdit() { return rosterEdit; }, set rosterEdit(v) { rosterEdit = v; }, set lastInspect(v) { lastInspect = v; } };
})();`;
export const boot = (src, { search = "?play=0", store = new Map(), phone = false } = {}) => {
  const dom = makeDom(), cams = [], timers = [], win = {}, b = { dom, cams, store, fail: "", breakBuild: 0, frames: 0, fits: 0, plans: 0, land: " 0", watch: [] };   // land = 効く値の --land（頭に空白が付いて返るブラウザーに合わせる）・watch = 大きさの見張り
  let drawn = null;
  dom.phone = phone;
  const $ = (s) => dom.root.querySelector(s);
  const document = { body: dom.body, documentElement: dom.root, readyState: "complete", title: "", querySelector: $, querySelectorAll: (s) => dom.root.querySelectorAll(s), getElementById: (id) => $("#" + id),
    createElement: (t) => new dom.El(t), addEventListener() {}, elementFromPoint: (x, y) => dom.fromPoint(x, y), get activeElement() { if (dom.active && !dom.active.seen) dom.active = null; return dom.active ?? dom.body; } };
  const renderer = { editMode: false, dpr: 1, resize() { b.fits++; const cv = $("#gl"); cv.width = cv.clientWidth; cv.height = cv.clientHeight; }, setPreset: (n) => cams.push(n), replayCam: () => cams.push("replay"), pick: () => ({ moved: 0 }), groundAt: () => null,
    // 本物と同じに、いまの試合のチームから、出ている選手の服の色を読む（別の試合の選手が混ざると、ここで止まる）
    frame: (_now, _dt, { state }) => { for (const q of state.players) void drawn.teams[q.team].kit.shirt; b.frames++; },
    setMatch: (m) => { drawn = m; if (b.breakBuild > 0) { b.breakBuild--; throw new Error("作り直しが止まった"); } } };
  const zero = (m) => Object.fromEntries(m.teamOrder.map((k) => [k, { total: 0, status: "OK", mods: Object.fromEntries(RPDX.danger.MODULES.map((x) => [x, 0])), contrib: [] }]));
  const R = { ...RPDX, render3d: { create: (_canvas, m) => { drawn = m; return renderer; } },
    // b.curves = [] を置くと、曲線の答えを待たせる（label・pre = どの仮定の、結果が付く前の曲線か・say = 途中の知らせ）
    danger: { ...RPDX.danger, curveAsync: (m, sc, o, p, done) => { const end = () => done([{ t: 0, v: {} }, { t: 8, v: {} }]); b.curves ? b.curves.push(Object.assign(end, { label: sc.actual ? "実試合" : sc.label, pre: !sc.outcome, say: p })) : end(); }, indexSmooth: zero, fieldAt: () => null, zoneField: () => null, seqAccumAt: () => null },
    psy: { ...RPDX.psy, teamAt: (m) => Object.fromEntries(m.teamOrder.map((k) => [k, { momentum: 0, cn: 0, ar: 0, mf: 0, hrv: 0 }])), playerAt: () => null, decisionAt: () => null, momentumCurve: (m) => [0, 600].map((t) => ({ t, v: Object.fromEntries(m.teamOrder.map((k) => [k, 0])) })) },
    // b.analyse = 「方向的解析」の計算・b.judge = 警報の評価の代わり（本物は重い）
    physio: { ...RPDX.physio, summaryAsync() {} }, tactics: { ...RPDX.tactics, frameAnalysis: (...a) => (b.analyse ? b.analyse(...a) : { suggestions: [] }), phaseStrip: () => [] },
    uq: { ...RPDX.uq, evaluate: (ms) => (b.judge ?? RPDX.uq.evaluate)(ms) },
    opponent: { ...RPDX.opponent, htSaturation: () => ({ meanSat: 0, backlog: 0, shareEff: 0 }) },
    // 本物の巻き返し案は重い。ここでは、計算した回数（b.plans）だけを数え、案を 1 つ返す
    scenlib: { ...RPDX.scenlib, recoveryPlans: (m, sc) => { b.plans++; return { trailer: m.teamOrder[0], plans: [{ label: "案", score: { ...m.meta.score }, objective: 0, atkGainPct: 0, riskPct: 0, scenario: sc }] }; } },
    sim: { ...RPDX.sim, attach: (m, sc) => (sc.outcome = { sig: 0, score: { ...m.meta.score }, actualScore: { ...m.meta.score }, added: [], removed: [], teamDelta: Object.fromEntries(m.teamOrder.map((k) => [k, { deltaPct: 0 }])) }) } };
  const localStorage = { getItem: (k) => { if (b.fail === "all") throw new Error("読めない"); return store.get(k) ?? null; }, setItem: (k, v) => { if (b.fail) throw new Error("書けない"); store.set(k, v); }, removeItem: (k) => { store.delete(k); } };
  class FileReader { readAsText(f) { const end = () => { this.result = f.text; this.onload(); }; b.reads ? b.reads.push(end) : end(); } }   // b.reads = [] を置くと、読み終わりを待たせる
  const env = { globalThis: { RPDX: R }, document, localStorage, FileReader, location: { search, protocol: "file:" }, performance: { now: () => wall }, CSS: { escape: String }, console: { ...console, warn() {} },
    window: Object.assign(win, { devicePixelRatio: 1, innerWidth: phone ? 390 : 1280, matchMedia: () => ({ matches: false }), addEventListener: (k, f) => { if (k === "keydown") b.key = (code) => f({ code, key: "", target: dom.body, preventDefault() {} }); } }), MutationObserver: class { observe() {} },
    getComputedStyle: (el) => ({ ...dom.styleOf(el), getPropertyValue: (k) => (el === dom.root && k === "--land" ? b.land : "") }), ResizeObserver: class { constructor(f) { this.f = f; } observe(el) { b.watch.push({ el, ring: () => this.f([], this) }); } },
    setTimeout: (f) => timers.push(f), clearTimeout: () => {}, requestAnimationFrame: (f) => { b.next = f; } };
  const at = src.lastIndexOf("})();");
  assert.ok(at > 0 && at > src.length - 10, "ui.mjs の終わりの形");
  new Function(...Object.keys(env), src.slice(0, at) + PROBE)(...Object.values(env));
  const p = env.globalThis.probe, App = R.app;
  return Object.assign(b, { $, App, p, renderer, document,
    all: (s) => dom.root.querySelectorAll(s),
    text: (s) => $(s).textContent,
    shown: (s) => $(s).seen,
    // 出ている知らせを読んで、消す
    toasts: () => { const list = $("#toasts").children.map((x) => x.textContent); b.kinds = $("#toasts").children.map((x) => x.children[0].className.replace("tdot k-", "")); while (timers.length) timers.shift()(); return list; },
    press: (s) => { const el = typeof s === "string" ? $(s) : s; assert.ok(el, `押す物がある: ${s}`); assert.ok(el.seen && !el.disabled, `見えていて押せる: ${typeof s === "string" ? s : el.id || el.textContent}`); el.focus(); el.click(); return b.log(); },
    // 1 コマ進めて描く。止まったら、その文を返す（画面では、赤い帯に出る物）
    step: () => { const n = b.frames; try { b.next(wall += 200); } catch (e) { return e.message; } return b.frames === n + 1 ? "描けた" : "描いていない"; },
    log: () => $("#liveLog").textContent,
    // 横向きのスマホにする（W・H = 画面の大きさ）・それぞれが見えて押せるか（上から 2px・真ん中・下から 2px が自分に当たり、全部が帯の枠の中。端の許し 0.5px）・指で押す（見えて押せる所に在る物だけ）
    turn: (W, H) => { dom.land = { W, H }; b.land = " 1"; return b; },
    sees: (els) => { const now = lay(dom), { at, y0, view } = now; return els.map((el) => { const r = el.seen && at.get(el); if (!r) return false; const x = r.left + r.width / 2; return r.top >= y0 - 0.5 && r.bottom <= y0 + view + 0.5 && [r.top + 2, r.top + r.height / 2, r.bottom - 2].every((y) => el.contains(dom.fromPoint(x, y, now))); }); },
    tap: (el, o = {}) => { const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; assert.ok(!el.disabled && el.contains(dom.fromPoint(x, y)), `指で押せる所に在る: ${el.id || el.textContent}`); el.click({ detail: 1, clientX: x, clientY: y, ...o }); return b.log(); },
    chip: (label, x) => { const c = b.all("#scenarioChips .chip").find((e) => e.textContent.startsWith(label)); assert.ok(c, `札「${label}」`); b.press(x ? c.children[0] : c); },
    list: (id) => { const s = $("#matchSel"); s.focus(); s.value = id; s.onchange(); },
    file: (text, id = "#bundleFile") => $(id).onchange({ target: { files: [{ text, name: "x.json" }], value: "" } }),
    // ライブ
    wait: (sec) => { wall += sec * 1000; p.liveTick(); },
    now: () => L.tAt(p.liveState.session, wall),
    to: (t) => b.wait(t - b.now()),
    event: (i, label) => { b.press($("#liveTeams").children[i]); return b.press(b.all("#liveEvents button").find((x) => x.textContent === label)); },
    goal: (i = 0) => b.event(i, "⚽ 得点"),
    saved: () => store.get(LIVE_LS),
  });
};
// 値を足して比べる
export const col = () => { const bad = []; const j = (x) => JSON.stringify(x) ?? "undefined"; return { bad, eq: (got, want, what) => { if (j(got) !== j(want)) bad.push(`${what}: ${j(got).slice(0, 300)} ≠ ${j(want).slice(0, 300)}`); }, ok: (v, what) => { if (!v) bad.push(what); } }; };

export const BRA = "wc2026-r32-bra-jpn", ARG = "wc2026-r16-arg-egy", FIN = "wc2026-final-esp-arg";
export const customCfg = (home = {}, away = {}) => { const c = G.template(); Object.assign(c.home, home); Object.assign(c.away, away); return c; };
// 自作の試合を、「この試合を読み込む」から開く
export const custom = (b, cfg) => { b.$("#customJson").value = JSON.stringify(cfg); b.press("#btnCustom"); b.press("#customLoad"); b.toasts(); return b; };
export const recorded = (src, o = {}) => boot(src, { ...o, search: `?play=0&match=${o.id ?? BRA}` });
// 試合中の PK（#265）。10 分で欄を開き、「試合中のPK」を選んだ形
export const inPk = (src, team = null) => { const b = recorded(src); b.press("#btnLive"); b.press("#liveStart"); b.to(600); if (team != null) pickTeam(b, team); b.press("#livePk"); b.press('#pkKind [data-pkkind="match"]'); return b; };
export const pickTeam = (b, i) => b.press(b.$("#liveTeams").children[i]);
export const kick = (b, ok = true) => { b.press(b.all("#pkGrid .cell")[4]); return b.press(ok ? "#pkOk" : "#pkNg"); };
export const choose = (b, kicker, gk) => { b.$("#pkKicker").value = kicker; b.$("#pkKicker").onchange(); if (gk != null) b.$("#pkGk").value = gk; };
export const who = (b) => [b.$("#pkKicker").value, b.$("#pkGk").value];
