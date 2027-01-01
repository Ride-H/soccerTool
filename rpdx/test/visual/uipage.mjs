// #262 画面の実測（rpdx/tools/ui-probe.mjs）の見本 — 作り物の画面と、その動かし方（依存ゼロ）
//
// 道具が「測れなかった画面」を合格に数えないかを、本物のブラウザー無しで確かめるための部品。合否は rpdx/test/uiprobe.test.mjs が見る。
//  - 動かし方: 道具を一時フォルダへ写し、写しの cdp.mjs の所に**このファイルを置いて**動かす。道具が画面へ送る式は、
//    本物の字のまま、小さい画面（要素の木）に当たる。道具の側には、試し用の口を作らない。待ち時間は、写しの文を書き替えて縮める。
//  - 道は 2 つ。別のプロセス = 道具を 1 本ずつ起動する（本当の終了の番号を見る） / まとめた子 = 1 つの子の中で probeAll を順に呼ぶ（--batch）。
//  - **知らない物に当たったら、空を返さない。** 選択子・要素や画面の名前・matchMedia の字のどれでも、例外にしたうえで覚えておき、
//    終わりに終了 70 と「どの見本で・何が」を出す（例外だけだと、道具が受けて「開けなかった」に化ける）。
//    道具に画面を足したら、ここにも足す。
import vm from "node:vm";
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

/* ============================ 小さい画面 ============================ */
const FG = "rgb(230, 236, 248)";
// 道具が使う条件の字。ここは、道具の字を読まずに、手で書く（道具の側だけが替わったら、気づけるように）
const PHONE_CSS = "(max-width: 860px), (max-height: 460px) and (pointer: coarse)";
const LIVE = "rpdx.live.autosave.v1", SCENARIO = "rpdx.scenario.v1", SHOOT = "rpdx.shootouts.v1";
// 試合の終わりの時刻と、そのときの時計の字（道具の計算を通さない）
const END = 5700, END_EXTRA = 7500, CLOCKS = { [END]: "90+5:00", [END_EXTRA]: "120+5:00" };

// 知っている名前だけを持つ物。ほかの名前を読むか書くと、知らない物に当たったと数える
const quiet = (k) => typeof k === "symbol" || k === "then" || k === "toJSON" || k in Object.prototype;
const known = (page, what, obj) => Object.setPrototypeOf(obj, new Proxy({}, {
  get: (_, k) => (quiet(k) ? Object.prototype[k] : page.unknown(`${what}の ${k}`)),
  set: (_, k) => page.unknown(`${what}の ${String(k)} への書き込み`),
}));

// 選択子の読み方: 「,」の並び・空白の親子・tag／#id／.class／[名前=値]／:not(…) だけ
const PART = /:not\(([^()]*)\)|\[([\w-]+)(?:=["']?([^"'\]]*)["']?)?\]|([#.]?)([\w-]+)/g;
const parts = (text) => {
  const found = [...text.matchAll(PART)];
  if (!found.length || found.map((m) => m[0]).join("") !== text) return null;
  return found.map(([, not, attr, value, mark, name]) =>
    not !== undefined ? { not: parts(not) } : attr ? { word: `[${attr}]`, attr, value } : { word: mark + name, mark, name });
};
const parse = (sel) => sel.split(",").map((one) => one.trim().split(/\s+/).map(parts));
const wordsOf = (list) => list.flatMap((p) => (p.not ? wordsOf(p.not) : [p.word]));
const fits = (el, list) => list.every((p) => (p.not ? !fits(el, p.not)
  : p.attr ? (p.value === undefined ? el._at(p.attr) !== null : el._at(p.attr) === p.value)
  : p.mark === "#" ? el._id === p.name : p.mark === "." ? el._cls.has(p.name) : el._tag === p.name));
const fitsChain = (el, chain) => {
  if (!fits(el, chain[chain.length - 1])) return false;
  let i = chain.length - 2;
  for (let e = el._up; e && i >= 0; e = e._up) if (fits(e, chain[i])) i--;
  return i < 0;
};

// 要素。頭が _ の名前は、この部品の中だけで使う
class El {
  _p = null; _tag = ""; _id = ""; _o = null; _kids = []; _up = null; _cls = null; _t = {}; _text = null; _sy = 0;
  constructor(page, tag, id, o = {}, kids = []) {
    this._p = page; this._tag = tag; this._id = id; this._o = o; this._cls = new Set((o.cls || "").split(" ").filter(Boolean));
    this._put(kids);
  }
  _put(kids) { this._kids = kids; for (const k of kids) k._up = this; }
  _at(name) { return (this._o.attr || {})[name] ?? null; }
  _style() {
    const o = this._o, flow = o.scroll ? "auto" : "visible";
    return { display: o.show && !o.show(this) ? "none" : "block", visibility: "visible", opacity: "1", overflowX: flow, overflowY: flow,
      backgroundColor: "rgba(0, 0, 0, 0)", color: FG, fontSize: "14px", ...this._t.style };
  }
  _box() {
    const b = this._o.box, r = typeof b === "function" ? b(this) : b || [0, 0, 0, 0];
    return this._t.box ? this._t.box(r, this._p) : r;
  }
  _max() { return this._o.max ? this._o.max(this) : 0; }
  _gone() { for (let e = this; e; e = e._up) if (e._style().display === "none") return true; return false; }
  get id() { return this._id; }
  get tagName() { return this._tag.toUpperCase(); }
  get className() { return [...this._cls].join(" "); }
  set className(v) { this._cls = new Set(String(v).split(" ").filter(Boolean)); }
  get classList() {
    const c = this._cls;
    return known(this._p, "classList ", { contains: (k) => c.has(k), add: (k) => { c.add(k); }, remove: (k) => { c.delete(k); } });
  }
  get textContent() {
    const own = this._text ?? this._o.text ?? "";
    return (typeof own === "function" ? own() : own) + this._kids.map((k) => k.textContent).join("");
  }
  set textContent(v) { this._text = String(v); this._put([]); }
  get placeholder() { return ""; }
  get children() { return [...this._kids]; }
  get parentElement() { return this._up; }
  get clientWidth() { return this._gone() ? 0 : this._box()[2]; }
  get scrollWidth() { return this.clientWidth; }
  get clientHeight() { return this._gone() ? 0 : this._box()[3]; }
  get scrollHeight() { return this.clientHeight + this._max(); }
  get scrollTop() { return this._sy; }
  set scrollTop(v) { this._sy = Math.min(Math.max(0, v), this._max()); }
  getAttribute(name) { return this._at(name); }
  getBoundingClientRect() {
    const [left, top, width, height] = this._gone() ? [0, 0, 0, 0] : this._box();
    return known(this._p, "四角", { left, top, width, height, right: left + width, bottom: top + height });
  }
  contains(el) { for (let e = el; e; e = e._up) if (e === this) return true; return false; }
  closest(sel) { const chains = this._p.read(sel); for (let e = this; e; e = e._up) if (chains.some((c) => fitsChain(e, c))) return e; return null; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  querySelectorAll(sel) { const chains = this._p.read(sel); return this._p.under(this).filter((e) => chains.some((c) => fitsChain(e, c))); }
  replaceChildren(...kids) { this._text = ""; this._put(kids); }
  scrollIntoView() { /* 選手の欄の中は、始めから全部見えている */ }
  // 押した先の処理の例外は、外へ出さない（ブラウザーと同じ）
  click() { if (this._t.mute || !this._o.on) return; try { this._o.on(this); } catch { /* 画面の誤りの箱に出る物 */ } }
}
Object.setPrototypeOf(El.prototype, new Proxy({}, {
  get: (_, k, el) => (quiet(k) || !Object.hasOwn(el, "_p") ? Object.prototype[k] : el._p.unknown(`要素の ${k}`)),
  set: (_, k, v, el) => el._p.unknown(`要素の ${String(k)} への書き込み`),
}));

// 1 枚のページ。run = いま動かしている見本の記録・store = 端末の保存（2 枚で共通）・nth = 何枚目か
class Page {
  constructor(run, store, { width, height, touch }, nth) {
    this.run = run; this.s = run.s; this.store = store; this.W = width; this.H = height;
    this.wide = !(width <= 860 || (height <= 460 && touch));
    this.boot = nth === 1 ? this.s.boot : this.s.boot2;
    this.app = { live: false, started: false, events: [], pick: "", hold: "", pk: false, kind: "shootout", active: null, looks: 0 };
    this.root = this.build();
    this.words = new Set(["#fatal", ".load-err", ".eyebrow", ".hint", ".live-nums", ".srow", "input", "select", "textarea", "td", "label", "b", "[type]"]);
    for (const e of [this.root, ...this.under(this.root)]) {
      this.words.add(e._tag); if (e._id) this.words.add("#" + e._id);
      for (const c of e._cls) this.words.add("." + c);
      for (const a of Object.keys(e._o.attr || {})) this.words.add(`[${a}]`);
    }
    if (this.s.forget) this.words.delete(this.s.forget);
    // 見本ごとの違い
    for (const [sel, t] of Object.entries(this.s.page || {})) {
      const all = this.under(this.root).filter((e) => parse(sel).some((c) => fitsChain(e, c)));
      if (!all.length) throw new Error(`見本の書き間違い: ${sel} が、作り物の画面に無い`);
      for (const e of t.first ? all.slice(0, 1) : t.last ? all.slice(-1) : all) { e._t = t; if (t.gone) e._up._put(e._up._kids.filter((k) => k !== e)); }
    }
    if (this.boot === "blank") this.root._put([]);
    if (["fatal", "fatal-gone"].includes(this.boot)) this.addFatal();
    if (this.boot === "load-err") this.find("loading")._put([new El(this, "div", "", { cls: "load-err", text: "描画を始められない\n2 行目は出さない", box: [0, 0, 100, 20] })]);
    this.context();
  }
  unknown(what) { if (!this.run.unknown.includes(what)) this.run.unknown.push(what); throw new Error(`代役が知らない: ${what}`); }
  under(el) { const out = []; const go = (e) => { for (const k of e._kids) { out.push(k); go(k); } }; go(el); return out; }
  find(id) { return this.under(this.root).find((e) => e._id === id) || null; }
  read(sel) {
    const chains = parse(sel);
    if (chains.some((c) => c.includes(null))) this.unknown(`選択子 ${sel}（読めない形）`);
    for (const w of chains.flatMap((c) => c.flatMap(wordsOf))) if (!this.words.has(w)) this.unknown(`選択子 ${w}`);
    return chains;
  }
  addFatal() { const body = this.root._kids.find((e) => e._tag === "body"); body._put([...body._kids, new El(this, "div", "fatal", { z: 99, text: "わざとの誤りで倒れた\n2 行目は出さない", box: [8, 8, 200, 20] })]); }
  loading() { return ["loading", "fatal", "load-err"].includes(this.boot); }

  /* ---- 押したときの動き ---- */
  on(id, name, yes = true) { const e = this.find(id); if (e) yes ? e._cls.add(name) : e._cls.delete(name); }
  bodyHas(name) { return this.root._kids.some((e) => e._tag === "body" && e._cls.has(name)); }
  body(name, yes) { for (const e of this.root._kids) if (e._tag === "body") yes ? e._cls.add(name) : e._cls.delete(name); }
  held(kind, id) { this.app.hold = kind; const box = this.find(id); this.app.active = box ? this.under(box).find((e) => e._tag === "button") : null; }
  save() { this.store.set(LIVE, JSON.stringify({ live: { events: this.app.events } })); }
  liveToggle() {
    const a = this.app;
    if (a.live) {
      if (a.started) this.save();   // 記録の在るライブは、閉じる時に、端末の保存へ書き直される
      Object.assign(a, { live: false, started: false, events: [], pick: "", hold: "" }); this.body("live-on", false); this.pkClose(); return;
    }
    a.live = true; this.body("live-on", true); this.on("editBar", "open", false);
    if (!this.wide) { this.on("dockL", "shown", false); this.on("dockR", "shown", false); }
    if (this.store.get(LIVE) === "{") this.held("live", "liveHold");
  }
  pkMode() { return this.bodyHas("pk-mode"); }
  pkEnter() { this.body("pk-mode", this.app.pk && this.app.kind === "shootout"); }
  pkClose() { this.app.pk = false; this.body("pk-open", false); this.pkEnter(); }
  pkToggle() {
    if (this.app.pk) { this.pkClose(); return; }
    this.app.pk = true; this.body("pk-open", true); this.pkEnter();
    if (this.store.get(SHOOT) === "{}") this.held("pk", "pkHold");
  }
  end() { return (this.s.pk || {}).extra ? END_EXTRA : END; }
  now() { const pk = this.s.pk || {}; return !this.pkMode() || pk.stay ? 0 : pk.nan ? NaN : this.end() + (pk.off || 0); }
  clock() { const pk = this.s.pk || {}; return !this.pkMode() || pk.stay || this.app.looks <= (pk.late || 0) ? "00:00" : pk.say || CLOCKS[this.end()]; }

  /* ---- 画面の並び（場所は、窓の左上からの px） ---- */
  build() {
    const { W, H, wide, app } = this, keep = (this.s.pk || {}).keep;
    const e = (tag, id, o, ...kids) => new El(this, tag, id, o, kids);
    const btn = (id, text, box, on, cls = "btn", attr) => e("button", id, { cls, text, box, on, attr });
    const row = (n, x, y, w, gap, make) => Array.from({ length: n }, (_, i) => make(i, [x + i * (w + gap), y, w, 44]));
    const isOpen = (el) => el._cls.has("open");
    const [px, py, pw, ph] = wide ? [320, 70, 640, 560] : [8, 70, W - 16, H - 74];   // 真ん中の欄（帯・選手の欄）の場所
    const dw = wide ? 300 : 360, dh = H - 74;
    const leftBox = (el) => [wide || el._cls.has("shown") ? 8 : -dw - 8, 70, dw, dh];
    const rightBox = (el) => [wide || el._cls.has("shown") ? W - dw - 8 : W + 8, 70, dw, dh];
    const inLeft = (dy, h) => () => { const d = this.find("dockL"), [x, y, w] = leftBox(d); return [x + 16, y + dy - d._sy, w - 32, h()]; };

    const tops = [["btnLive", "ライブ", () => this.liveToggle()], ["btnEdit", "編集", () => this.on("editBar", "open")],
      ["toggleL", "≡", () => this.on("dockL", "shown")], ["toggleR", "◫", () => this.on("dockR", "shown")],
      ["viewToggle", "表示", () => this.on("viewbar", "open")], ["tlToggle", "時間", () => this.on("timelineWrap", "open")],
      ["btnCustom", "カスタム", () => this.on("modalCustom", "open")]];
    const topbar = e("div", "topbar", { box: [0, 0, W, 48] }, ...tops.map(([id, text, on], i) => btn(id, text, [4 + i * 54, 2, 50, 44], on)));
    const status = e("div", "scoreboard", { box: [0, 48, W, 20] },
      e("span", "clock", { text: () => this.clock(), box: [4, 49, 80, 18] }),
      e("span", "estChip", { text: "推定", box: [100, 49, 60, 18] }), e("span", "calibChip", { text: "未較正", box: [170, 49, 60, 18] }));

    const rowsOf = (el) => el._kids.length, tall = (el) => rowsOf(el) > 8;
    const subList = e("div", "subList", { scroll: true, max: (el) => (tall(el) ? rowsOf(el) * 20 - 160 : 0),
      box: (el) => inLeft(1490, () => (tall(el) ? 160 : 20 + rowsOf(el) * 20))() });
    const dockL = e("div", "dockL", { cls: "dock", z: 25, scroll: true, max: () => 1630, box: leftBox, show: () => !this.pkMode() },
      e("div", "plist", { cls: "plist", box: inLeft(100, () => 1000) },
        ...[0, 1].map((i) => btn("", `${i + 1} 選手`, inLeft(100 + i * 50, () => 44), () => this.on("inspector", "open"), "prow"))), subList);
    const dockR = e("div", "dockR", { cls: "dock", z: 25, scroll: true, box: rightBox, show: () => !this.pkMode() || keep === "#dockR" },
      btn("", "危険度", () => { const [x, y] = rightBox(this.find("dockR")); return [x + 16, y + 10, 120, 44]; }));

    const barY = wide ? 640 : H - 60, barH = wide ? 150 : 56;
    const timeline = e("div", "timelineWrap", { cls: "panel", z: 10, box: [px, barY, pw, barH],
      show: (el) => (wide || isOpen(el)) && (!this.pkMode() || keep === "#timelineWrap") }, btn("btnPlay", "▶", [px + 8, barY + 6, 44, 44]));
    const camY = wide ? 570 : H - 60;
    const viewbar = e("div", "viewbar", { z: 11, scroll: true, box: [px, camY, pw, 56], show: isOpen },
      ...row(6, px + 4, camY + 6, 44, 6, (i, box) => btn("", `視点${i + 1}`, box, null, "btn cam")));
    const editBar = e("div", "editBar", { z: 21, box: [px, py, pw, 56], show: isOpen },
      btn("editSave", "保存", [px + 4, py + 6, 80, 44]), btn("editExit", "終了", [px + 90, py + 6, 80, 44], () => this.on("editBar", "open", false)));
    const inspector = e("div", "inspector", { z: 30, scroll: true, box: [px, py, pw, ph], show: isOpen },
      btn("inspClose", "×", [px + pw - 52, py + 4, 44, 44], () => this.on("inspector", "open", false)), btn("inspEditBtn", "選手を編集", [px + 10, py + 60, 120, 44]));

    /* ライブの帯 */
    const PICK = { out: ["退く選手", 11, "やめる"], in: ["入る選手", 7, "やめる"], sync: ["中継の経過時間", 7, "閉じる"], at: ["アディショナルタイム", 4, "閉じる"] };
    const pick = e("div", "liveSubPick", { box: [px, py + 114, pw, 200], show: () => Boolean(app.pick) },
      ...Object.entries(PICK).flatMap(([key, [head, n, last]]) => {
        const show = () => app.pick === key, count = key === "out" && this.s.nums ? this.s.nums : n;
        return [e("div", "", { cls: "hint", text: head, box: [px + 4, py + 114, 200, 18], show }),
          e("div", "", { cls: "live-nums", box: [px, py + 134, pw, 44], show },
            ...row(count, px + 4, py + 134, 44, 4, (i, box) => btn("", String(i + 1), box, () => { app.pick = key === "out" ? "in" : ""; }))),
          e("button", "", { cls: "btn", text: last, box: [px + 4, py + 182, 80, 44], show, on: () => { app.pick = ""; } })];
      }));
    // 出ている段だけが、欄の中に在る（本物は、段が替わるたびに作り直す）
    const stages = pick._kids;
    Object.defineProperty(pick, "_kids", { get: () => stages.filter((k) => k._style().display !== "none") });
    const ctrl = [["liveStart", "開始", () => { app.started = true; this.save(); }], ["liveUndo", "取消", () => { app.events.pop(); }], ["livePk", "PK", () => this.pkToggle()],
      ["liveSync", "時計", () => { app.pick = "sync"; }], ["liveAt", "追加", () => { app.pick = "at"; }], ["liveExit", "✕ 終了", () => { if (app.live) this.liveToggle(); }]];
    const liveBar = e("div", "liveBar", { z: 20, scroll: true, box: [px, py, pw, ph], show: () => app.live },
      e("div", "liveLog", { text: "記録はまだ無い", box: [px + 4, py + 2, pw - 8, 18] }),
      e("div", "liveTeams", { box: [px, py + 22, 132, 44] }, ...row(2, px + 4, py + 22, 60, 4, (i, box) => btn("", ["甲", "乙"][i], box, () => {}))),
      e("div", "liveEvents", { box: [px + 136, py + 22, 176, 44] },
        btn("liveGoal", "⚽ 得点", [px + 140, py + 22, 80, 44], () => { app.events.push({ type: "goal" }); this.save(); }), btn("liveSub", "交代", [px + 224, py + 22, 80, 44], () => { app.pick = "out"; })),
      ...ctrl.map(([id, text, on], i) => btn(id, text, [px + 4 + i * 60, py + 68, 56, 44], on)), pick);
    const kind = (key, text, i) => btn("", text, [px + 4 + i * 100, py + 114, 96, 44], () => { app.kind = key; this.pkEnter(); }, "btn", { "data-pkkind": key });
    const pkPanel = e("div", "pkPanel", { z: 22, box: [px, py + 114, pw, 200], show: () => app.pk },
      e("div", "pkKind", { box: [px, py + 114, pw, 44] }, kind("shootout", "PK 戦", 0), kind("match", "試合中", 1)),
      e("div", "pkGrid", { box: [px + 4, py + 160, pw - 8, 44] }, btn("", "左上", [px + 8, py + 160, 60, 44], null, "cell")),
      btn("pkOk", "○", [px + 4, py + 206, 80, 44]), btn("pkNg", "✕", [px + 90, py + 206, 80, 44]));

    /* 保存を断った選択の箱（文と、ボタン 2 つ） */
    const holdBox = (id, on, key, y, z) => e("div", id, { z, scroll: true, box: [px + 10, y, pw - 20, 150], show: () => app.hold === on },
      e("p", "", { text: "保存を読めない", box: [px + 14, y + 4, 200, 18], attr: { role: "alert" } }),
      btn("", "やめる", [px + 20, y + 40, 120, 44], () => { app.hold = ""; }),
      btn("", "破棄して続ける", [px + 150, y + 40, 120, 44], () => { app.hold = ""; this.store.delete(key); }, "btn danger"));
    const modal = e("div", "modalCustom", { z: 50, box: [0, 0, W, H], show: isOpen },
      btn("", "✕", [W - 52, 4, 44, 44], () => this.on("modalCustom", "open", false), "btn close"),
      btn("bundleRestore", "復元", [10, 60, 120, 44], () => { if (this.store.get(SCENARIO) === "{") this.held("bundle", "bundleHold"); }),
      holdBox("bundleHold", "bundle", SCENARIO, 130));
    const body = e("body", "", { box: [0, 0, W, H] }, topbar, status, dockL, dockR, timeline, viewbar, editBar, liveBar, pkPanel, inspector,
      holdBox("liveHold", "live", LIVE, py + 10, 40), holdBox("pkHold", "pk", SHOOT, py + 10, 40), modal,
      e("div", "cover", { z: 60, box: [100, 70, 180, H - 74], show: () => this.s.cover === true }),
      e("div", "loading", { z: 90, box: [0, 0, W, H], show: () => this.loading() }));
    return e("html", "", { box: [0, 0, W, H] }, body);
  }

  // いちばん手前の要素。重なりの順は、z（無ければ親と同じ）→ 木の中で後ろの物。送る箱の外に出た子は、当たらない
  hit(x, y) {
    if (x < 0 || y < 0 || x >= this.W || y >= this.H) return null;
    let best = null, top = -Infinity;
    const go = (el, z, hidden) => {
      const st = el._style(); if (st.display === "none") return;
      const mine = el._o.z ?? z, hid = hidden || st.visibility === "hidden", [l, t, w, h] = el._box();
      const inside = x >= l && x < l + w && y >= t && y < t + h;
      if (inside && !hid && mine >= top) { best = el; top = mine; }
      if (el._o.scroll && !inside) return;
      for (const k of el._kids) go(k, mine, hid);
    };
    go(this.root, 0, false);
    return best;
  }
  // 指で縦に送る。中で送れる一覧の上なら一覧が、ほかは引き出しが動く
  swipe({ x, y, dy }) {
    if (this.s.still) return;
    for (let e = this.hit(x, y); e; e = e._up) if (e._o.scroll && e._max() > 0) { e.scrollTop = e._sy - dy; return; }
  }

  // 道具の式を動かす場所。知らない名前を読んだら、わかるようにする
  context() {
    const page = this, { W, H, store, root } = this, body = () => root._kids.find((e) => e._tag === "body") || null;
    const box = {
      innerWidth: W, innerHeight: H,
      window: known(page, "window ", { innerWidth: W, innerHeight: H }),
      navigator: known(page, "navigator ", { userAgent: "Mozilla/5.0 (standin) Chrome/148.0.0.0 Safari/537.36" }),
      document: known(page, "document ", {
        querySelector: (sel) => root.querySelector(sel), querySelectorAll: (sel) => root.querySelectorAll(sel),
        elementFromPoint: (x, y) => page.hit(x, y),
        // 行は、交代の一覧に入れるために作る。場所は、入った順
        createElement: (tag) => new El(page, tag, "", { box: (el) => { const up = el._up, [x, y, w] = up._box(); return [x, y + up._kids.indexOf(el) * 20 - up._sy, w, 20]; } }),
        documentElement: root, get body() { return body(); }, get activeElement() { return page.app.active || body(); } }),
      getComputedStyle: (el) => { if (!(el instanceof El)) throw new TypeError("getComputedStyle: 要素でない"); return known(page, "見た目 ", el._style()); },
      matchMedia: (q) => { if (q !== PHONE_CSS) page.unknown(`matchMedia ${q}`); return known(page, "matchMedia ", { matches: !page.wide !== Boolean(page.s.flip) }); },
      localStorage: known(page, "localStorage ", {
        getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => { store.set(k, String(v)); }, removeItem: (k) => { store.delete(k); },
        clear: () => { store.clear(); }, get length() { return store.size; } }),
    };
    if (this.boot !== "blank") {
      const time = { h1: { start: 0, end: 2820 }, h2: { start: 2820, end: END }, ...((this.s.pk || {}).extra ? { h3: { start: END, end: 6600 }, h4: { start: 6600, end: END_EXTRA } } : {}) };
      const match = known(page, "試合 ", { teams: { AAA: { name: "甲" }, BBB: { name: "乙" } }, time });
      box.RPDX = known(page, "RPDX ", {
        app: known(page, "RPDX.app ", { match, get t() { return page.now(); } }),
        engine: known(page, "RPDX.engine ", { clockAt: (m, t) => (m === match && CLOCKS[t] ? { disp: CLOCKS[t] } : page.unknown(`clockAt の時刻 ${t}`)) }),
      });
    }
    this.ctx = vm.createContext(box);
    const g = vm.runInContext("globalThis", this.ctx);
    box.probeScope = new Proxy({}, { has: (_, k) => { if (typeof k === "string" && !(k in g)) page.run.unknown.push(`名前 ${k}`); return false; } });
  }
  eval(expr) {
    let v;
    try { v = vm.runInContext(`with (probeScope) { ${expr} }`, this.ctx); }
    catch (e) { throw new Error(`ページ内評価エラー: Uncaught ${JSON.stringify({ description: String((e && e.message) || e) })}`); }
    return v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  }
}

/* ============================ 代役のブラウザー ============================ */
// 記録に残す、命令の呼び名
const kindOf = (x) => (x.includes('"#viewbar", "#timelineWrap"') ? "RESET" : x.includes("const MUST = ") ? "測る"
  : x.includes(".load-err") || x === "!!(globalThis.RPDX && RPDX.app && RPDX.app.match)" ? "起動を聞く" : x.includes("clockAt(") ? "時刻を読む"
  : x.startsWith('(() => { const b = document.querySelector("#liveBar")') ? "ライブを閉じる" : x.includes('["rpdx.scenario.v1", "rpdx.live.autosave.v1"') ? "保存を消す"
  : x.replace(/\s+/g, " ").slice(0, 60));
const newRun = (name) => {
  if (!Object.hasOwn(SAMPLES, name)) throw new Error(`見本が無い: ${name}`);
  return { name, s: SAMPLES[name], log: [], snaps: [], unknown: [], over: false };
};
// 同じ命令が続くときは、1 つと回数だけにする（起動を聞く命令は、1 秒の間にとても多く届く）
const put = (run, what) => { const last = run.log[run.log.length - 1]; if (last && last[0] === what) last[1]++; else run.log.push([what, 1]); };
let current = null;   // 次に launch する見本。状態は、launch が返す物ごとに持つ

export const launch = async () => {
  const run = current, s = run && run.s;
  if (!run) throw new Error("代役: 見本が決まっていない");
  put(run, "launch");
  if (s.launch === "fail") throw new Error(`${"あ".repeat(300)}\n2 行目は出さない`);
  if (s.launch === "silent") return new Promise(() => {});   // 返事も例外も返さない。待つ物が無くなり、Node が自分から終わる
  if (s.launch === "outside") {   // 実行できない Chrome を起こした形。await の外で例外が起き、すぐあとに launch も失敗する
    queueMicrotask(() => { throw new Error("外で起きた例外\n2 行目は出さない"); });
    for (let i = 0; i < 5; i++) await null;
    throw new Error("起動の前に終わった");
  }
  const store = new Map();
  let nPage = 0, nScreen = 0, nSwipe = 0, last = null, broken = null;
  const snap = (at) => run.snaps.push({ at, live: Boolean(last && last.app.live), keys: [...store.keys()] });
  // 見切った見本の残りは、記録に入れず、全部例外にする。切れたか黙ったあとの命令は、記録したうえで例外にする
  const gate = (what) => { if (run.over) throw new Error("見切った見本の残り"); put(run, what); if (broken) throw broken; };
  const stopAt = (kind) => {
    const hit = [s.stop || []].flat().find((x) => x.on === kind && (!x.screen || x.screen === nScreen));
    if (!hit) return;
    if (hit.how === "fail") throw new Error("ページ内評価エラー: Uncaught わざと");
    broken = hit.how === "cut" ? new Error("ブラウザーとのつながりが切れた") : Object.assign(new Error("返事が 90 秒来ない: Runtime.evaluate"), { timedOut: true });
    throw broken;
  };
  return {
    async newPage(o) {
      gate(`newPage ${o.width}×${o.height}`);
      if (s.launch === "no-page") throw new Error("ページを作れない");
      const nth = ++nPage, scripts = [];
      if (nth === 2) snap("newPage");
      let page = null;
      return {
        async injectOnNewDocument(source) { gate("inject"); scripts.push(source); },
        async navigate(url) {
          gate("navigate");
          // 渡された場所が、この写しの画面かを見る（場所の作り方の間違いを見つける）
          const want = fileURLToPath(new URL("../../../dist/rpdx.html", import.meta.url)), got = fileURLToPath(new URL(url));
          if (!existsSync(got) || realpathSync(got) !== realpathSync(want)) throw new Error("開いた物が、この写しの dist/rpdx.html でない");
          page = last = new Page(run, store, o, nth);
          for (const x of scripts) page.eval(x);
        },
        async evaluate(x) {
          const kind = kindOf(x);
          gate(kind);
          if (kind === "RESET") { nScreen++; snap("RESET"); }
          stopAt(kind);
          if (kind === "時刻を読む") page.app.looks++;
          const v = page.eval(x);
          if (kind === "起動を聞く" && v === "ready" && page.boot === "fatal-late") page.addFatal();   // 印がそろった答えを 1 度返したあとに倒れる
          return v;
        },
        async swipe(o2) { gate("swipe"); if (s.swipeStop === ++nSwipe) throw new Error("CDP わざと (-32000)"); page.swipe(o2); },
        async dispose() { try { gate("dispose"); } catch { /* 本物も、失敗を無視する */ } },
      };
    },
    async close() { if (run.over) return false; put(run, "close"); snap("close"); return false; },
  };
};

/* ============================ 見本の一覧 ============================ */
// way: own = 別のプロセス / batch = まとめた子 / both = 両方 / guard = 代役の守り（まとめた子の道で、これ 1 本だけを動かす）。
// where: 写しのどの場所から起動するか。tool: 道具のファイルの名前。scene・size: 道具へ渡す物。
// page: 作り物の画面の、見本ごとの違い（gone = 部品ごと無い・style・box = 場所・mute = 押しても何も起きない。first／last = 当たった物の 1 つだけ）
const LAND = [844, 390], WIDE = [1280, 800], PK = "PK コース記録", BY_HAND = "を指で送る", HELD = "保存を断った", LEFT = "左の引き出し（名簿・配置";
const gone = { gone: true }, sized = (w, h) => ({ box: ([x, y]) => [x, y, w, h] }), none = { style: { display: "none" } };
const own = (o) => ({ way: "own", ...o }), sub = (o) => ({ way: "batch", ...o });
const paths = (name, o) => Object.fromEntries([["空白", "space"], ["日本語", "jp"], ["リンク", "link"]].map(([k, where]) => [`${name}・${k}`, own({ ...o, where })]));
const inLeftDock = (box) => sub({ scene: LEFT, page: { "#dockL": { box } } });
// 引き出しは、開く前の場所のまま（形は同じで、左か右の外）
const OUT_L = { box: ([, y, w, h]) => [-w - 8, y, w, h] }, OUT_R = { box: ([, y, w, h], p) => [p.W + 8, y, w, h] };

export const SAMPLES = {
  /* ---- 別のプロセス ---- */
  "0 ふつう": { way: "both" },
  "7 指摘だけ": own({ page: { "#btnPlay": sized(30, 30) } }),
  "12 操作部が無く、指摘も在る": { way: "both", scene: "ライブ実況バー", page: { "#liveUndo": gone, "#liveStart": sized(30, 44) } },
  "16 画面を 1 つ黙って飛ばす": own({ tool: "ui-probe-skip.mjs" }),
  "1 開くボタンが無い": own({ page: { "#viewToggle": gone } }),
  "2 合う画面が無い": own({ scene: "在りません" }),
  "4a 操作部が無い": own({ page: { "#viewbar .cam": gone } }),
  "4b 操作部が隠れている・display": own({ page: { "#liveUndo": none } }),
  "6L 左の引き出しが出てこない": own({ page: { "#dockL": OUT_L } }),
  "6R 右の引き出しが出てこない": own({ page: { "#dockR": OUT_R } }),
  ...paths("3 合う画面が無い", { scene: "在りません" }),
  ...paths("3' ふつう", {}),
  "9 形状の道具・ふつう": own({ tool: "shape-probe.mjs" }),
  ...paths("9 形状の道具", { tool: "shape-probe.mjs" }),
  "15 読み込むだけ・画面": own({ load: "ui-probe.mjs" }),
  "15 読み込むだけ・形状": own({ load: "shape-probe.mjs" }),
  "5a 何も無い画面": own({ boot: "blank" }),
  "5b 読み込み中のまま": own({ boot: "loading" }),
  "5c 誤りの箱が在る": own({ boot: "fatal" }),
  "13a ブラウザーが起きない": own({ launch: "fail" }),
  "13b ページを作れない": own({ launch: "no-page" }),
  "13c await の外の例外": own({ launch: "outside" }),
  "13d 4 つ目でつながりが切れる": own({ stop: { on: "測る", screen: 4, how: "cut" } }),
  "13e 4 つ目で返事が来ない": own({ stop: { on: "測る", screen: 4, how: "mute" } }),
  "13i 結果も例外も出ないまま終わる": own({ launch: "silent" }),
  "PK ㋐ 危険度の欄が残る": own({ scene: PK, size: WIDE, pk: { keep: "#dockR" } }),
  "PK ㋑ 時間軸が残る": own({ scene: PK, size: WIDE, pk: { keep: "#timelineWrap" } }),
  "PK ㋒ 時刻が始めのまま": own({ scene: PK, size: WIDE, pk: { stay: true } }),
  "代役の守り": { way: "guard", scene: LEFT, forget: "#toggleL" },

  /* ---- まとめた子 ---- */
  "4b 操作部が隠れている・visibility": sub({ scene: "ライブ実況バー", page: { "#liveUndo": { style: { visibility: "hidden" } } } }),
  "4b 操作部が隠れている・幅 0": sub({ scene: "ライブ実況バー", page: { "#liveUndo": sized(0, 44) } }),
  "4c 1 つ目だけ隠れている": sub({ scene: "表示切替バー", page: { "#viewbar .cam": { ...none, first: true } } }),
  "4d 帯の中で送られている": sub({ scene: "ライブ実況バー", page: { "#liveBar": { box: ([x, y, w]) => [x, y, w, 500] }, "#liveUndo": { box: ([x, , w, h]) => [x, 700, w, h] } } }),
  "4e 1 つ目だけ送られている": sub({ scene: "表示切替バー", page: { "#viewbar .cam": { box: ([x, y, w, h]) => [x, y - 100, w, h], first: true } } }),
  "6a 上が切れる": inLeftDock(([x, , w, h]) => [x, -1, w, h]),
  "6b 下が切れる": inLeftDock(([x, y, w], p) => [x, y, w, p.H + 2 - y]),
  "6c 見えない指定": sub({ scene: LEFT, page: { "#dockL": { style: { visibility: "hidden" } } } }),
  "6d 幅 0": inLeftDock(([x, y, , h]) => [x, y, 0, h]),
  "6e 高さ 0": inLeftDock(([x, y, w]) => [x, y, w, 0]),
  "6f 箱ごと無い": sub({ scene: LEFT, page: { "#dockL": gone } }),
  // 外 → 3 回目の見直しで中。見るたびに 1 つ進める
  "6g 3 回目の見直しで出てくる": inLeftDock((r, p) => (p.dockLooks > 3 ? r : OUT_L.box(r))),
  "10 測る範囲が無い": sub({ page: { "#bundleHold": gone } }),
  "11 操作部が画面の下": sub({ scene: PK, page: { "#pkOk": { box: ([x, , w, h], p) => [x, p.H + 10, w, h] } } }),
  "14a 押す物が見えない": sub({ scene: "分析画面", page: { "#topbar": { style: { visibility: "hidden" } } } }),
  "14b 箱のボタンが送る領域の外": sub({ scene: HELD, page: { "#bundleHold .btn": { box: ([x, , w, h]) => [x, 400, w, h] } } }),
  "5d 描画が使えない": sub({ boot: "load-err" }),
  "5e 倒れたあとに印がそろう": sub({ boot: "fatal-gone" }),
  "5f 印のあとに倒れる": sub({ boot: "fatal-late" }),
  "13f 4 つ目の測る式だけ失敗": sub({ stop: { on: "測る", screen: 4, how: "fail" } }),
  "13g 選択の箱の測る式だけ失敗": sub({ stop: { on: "測る", screen: 10, how: "fail" } }),
  "13h 復元のボタンが無い": sub({ page: { "#bundleRestore": gone } }),
  "7 と 1 測れなかった画面と指摘": sub({ page: { "#btnPlay": sized(30, 30), "#viewToggle": gone } }),
  "8 1 画面だけ": sub({ scene: LEFT }),
  "17a 縦では測らない画面": sub({ scene: "試合中の PK" }),
  "17b 広い幅で指の送り": sub({ scene: BY_HAND, size: WIDE }),
  "17c 条件の字を読めない": sub({ tool: "ui-probe-css.mjs" }),
  "17d 844×390 の数": sub({ size: LAND, launch: "fail" }),
  "17e 932×430 の数": sub({ size: [932, 430], launch: "fail" }),
  "17f 1280×800 の数": sub({ size: WIDE, launch: "fail" }),
  "18a 見出しが出ない": sub({ scene: "交代の欄（退く選手）", size: LAND, page: { "#liveSub": { mute: true } } }),
  "18b 時計のボタンが無い": sub({ scene: "時計合わせの欄", size: LAND, page: { "#liveSync": gone } }),
  "18c 2 つ目の手ができない": sub({ scene: "交代の欄（入る選手）", size: LAND, nums: 1 }),
  "19a close が途中で止まる": sub({ scene: "PK", size: LAND, page: { "#pkKind [data-pkkind=shootout]": gone, "#liveTeams .btn": { gone: true, last: true } } }),
  "19b 破棄が効かない": sub({ scene: HELD, stop: { on: "測る", how: "fail" }, page: { ".btn.danger": { mute: true } } }),
  "19c 測る式も close も失敗": sub({ scene: "PK", size: LAND, stop: { on: "測る", screen: 2, how: "fail" }, page: { "#pkKind [data-pkkind=shootout]": gone } }),
  "19d 片付けで返事が来ない": sub({ scene: "PK", size: LAND, stop: [{ on: "測る", screen: 2, how: "fail" }, { on: "ライブを閉じる", how: "mute" }] }),
  "20a 画面はスマホの並びでない": sub({ scene: BY_HAND, flip: true }),
  "20b 画面はスマホの並び": sub({ scene: "左の引き出し", size: WIDE, flip: true }),
  "20c 3 回目の送りで例外": sub({ scene: BY_HAND, swipeStop: 3 }),
  "20d 2 枚目が倒れる": sub({ scene: BY_HAND, boot2: "fatal" }),
  "20e 上に載った物に当たる": sub({ scene: BY_HAND, cover: true }),
  "20f 送っても動かない": sub({ scene: BY_HAND, still: true }),
  "16' 送る回数が足りない": sub({ scene: BY_HAND, tool: "ui-probe-short.mjs" }),
  "PK ㋓ 入る前に危険度の欄が無い": sub({ scene: PK, size: WIDE, page: { "#dockR": none } }),
  "PK ㋓' 入る前に時間軸が無い": sub({ scene: PK, size: WIDE, page: { "#timelineWrap": none } }),
  "PK ㋖ 時計が遅れて合う": sub({ scene: PK, size: WIDE, pk: { late: 3, extra: true } }),
  "PK ㋗ アプリの時刻だけ違う": sub({ scene: PK, size: WIDE, pk: { off: 12.3 } }),
  "PK ㋗' アプリの時刻が数でない": sub({ scene: PK, size: WIDE, pk: { nan: true } }),
  "PK ㋘ 時計の字だけ違う": sub({ scene: PK, size: WIDE, pk: { say: "90+4:59" } }),
  "PK ㋙ 時計が無い": sub({ scene: PK, size: WIDE, page: { "#clock": gone } }),
  "PK ㋙' 時計が隠れている": sub({ scene: PK, size: WIDE, page: { "#clock": none } }),
  "PK ㋔ ふつう・390×844": sub({ scene: PK }),
  "PK ㋔' ふつう・932×430": sub({ scene: PK, size: [932, 430] }),
  "PK ㋕ 時刻が始めのまま・390×844": sub({ scene: PK, pk: { stay: true } }),
};
// 引き出しの箱を見る式が届いた回数（6g）。箱の場所は 1 回の式の中で何度も読まれるので、式の数で数える
Object.defineProperty(Page.prototype, "dockLooks", { get() { return this.run.log.reduce((sum, [what, n]) => sum + (what.startsWith('probeSee.boxIn("#dockL")') ? n : 0), 0); } });

/* ============================ 写しの中で動く側 ============================ */
const tell = (run) => run.unknown.map((what) => `代役が知らない物に当たった — 見本「${run.name}」: ${what}\n`).join("");

// 別のプロセス: 環境の値で受けた見本を 1 つ動かす。終わりに記録をファイルへ書き、知らない物に当たっていたら終了 70 にする
if (process.env.RPDX_UIPAGE) {
  const run = current = newRun(process.env.RPDX_UIPAGE);
  process.on("exit", () => {
    writeFileSync(process.env.RPDX_UIPAGE_LOG, JSON.stringify({ log: run.log, snaps: run.snaps, unknown: run.unknown }));
    if (run.unknown.length) { writeSync(2, tell(run)); process.exitCode = 70; }
  });
}

// まとめた子: 見本を順に動かし、1 本ごとに 1 行の JSON をその場で出す。落ちた 1 本・止まった 1 本も、そう出して次へ。
// 0 と 12（両方の道）は、いちばん終わり（前の見本の残りが次に効けば、ここで別のプロセスの答えと違ってくる）
const ONE_LIMIT_MS = 5000;
const batch = async ({ only, reverse }) => {
  const names = only ? [only] : Object.keys(SAMPLES).filter((k) => SAMPLES[k].way === "batch").concat(Object.keys(SAMPLES).filter((k) => SAMPLES[k].way === "both"));
  if (reverse) names.reverse();
  let bad = "";
  for (const name of names) {
    const run = newRun(name), { scene = "", size: [width, height] = [390, 844], tool = "ui-probe.mjs" } = run.s, t0 = Date.now();
    const { probeAll } = await import(new URL(`../../tools/${tool}`, import.meta.url).href);
    current = run;
    let timer;
    const late = new Promise((r) => { timer = setTimeout(() => r({ stopped: true }), ONE_LIMIT_MS); });
    const got = await Promise.race([probeAll({ width, height, scene }).catch((e) => ({ failed: String((e && e.stack) || e) })), late]);
    clearTimeout(timer);
    run.over = true;
    const line = JSON.stringify({ name, ...got, log: run.log, snaps: run.snaps, unknown: run.unknown, ms: Date.now() - t0 }) + "\n";
    await new Promise((r) => process.stdout.write(line, r));
    bad += tell(run);
  }
  if (bad) process.stderr.write(bad, () => process.exit(70)); else process.exit(0);
};
// 道具とこのファイルは、互いを読む。ここで道具の読み込みを待つ（一番外の await）と進まないので、呼んだら受けるだけにする
const flag = process.argv.find((a) => a === "--batch" || a.startsWith("--batch="));
if (flag) batch({ only: flag.slice("--batch=".length), reverse: process.argv.includes("--reverse") }).catch((e) => { console.error(e); process.exit(1); });

/* ============================ 写しを作って、動かす側 ============================ */
// 書き替える所が、決めた数（いつもは 1 か所）でなければ、落とす
const swap = (src, [from, to, n = 1]) => {
  const cut = src.split(from);
  if (cut.length !== n + 1) throw new Error(`写しの書き換えが ${n} か所に決まらない: 「${from.trim()}」（${cut.length - 1} か所）`);
  return cut.join(to);
};
const FAST = ["const sleep = (ms) => new Promise((r) => setTimeout(r, ms));", "const sleep = () => new Promise((r) => setImmediate(r));"];
const READY = ["const READY_LIMIT_MS = 40000;", "const READY_LIMIT_MS = 1000;"];
// 道具を 1 か所だけ壊した形。フォルダを分けず、ふつうの写しに別の名前で置く（分けると、読む代役が別の物になる）
const VARIANTS = {
  "ui-probe-skip.mjs": ["for (const sc of plan.scenes) {", 'for (const sc of plan.scenes) { if (sc.name === "表示切替バー") continue;'],
  "ui-probe-css.mjs": ['const PHONE_CSS = "(max-width: 860px), ', 'const PHONE_CSS = "(width <= 860px), '],
  "ui-probe-short.mjs": ['    await both("ライブ中の名簿", "#plist");\n', ""],
};
const PLACES = { plain: "plain", space: "空 白#1", jp: "日本語", link: "link" };   // link は、plain へのリンク

// probe: 道具のファイル（いつもは、このリポジトリの物）/ swaps: 待ちを縮める書き替え
export const openCopies = ({ probe = join(here, "..", "..", "tools", "ui-probe.mjs"), swaps = [FAST, READY], variants = VARIANTS } = {}) => {
  // 一時フォルダは、リンクのパスのことが在る。実体のパスに直してから使う（直さないと、起動の見分けの試験が、別の訳で通ってしまう）
  const dir = mkdtempSync(join(realpathSync(tmpdir()), "rpdx-uip-"));
  const clean = () => { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); return !existsSync(dir); };
  try {
    const tools = join(here, "..", "..", "tools"), src = swaps.reduce((text, change) => swap(text, change), readFileSync(probe, "utf8"));
    for (const place of [PLACES.plain, PLACES.space, PLACES.jp]) {
      const at = join(dir, place);
      for (const d of ["rpdx/tools", "rpdx/test/visual", "dist"]) mkdirSync(join(at, d), { recursive: true });
      writeFileSync(join(at, "rpdx/tools/ui-probe.mjs"), src);
      for (const f of ["shape-probe.mjs", "ismain.mjs"]) if (existsSync(join(tools, f))) copyFileSync(join(tools, f), join(at, "rpdx/tools", f));
      copyFileSync(fileURLToPath(import.meta.url), join(at, "rpdx/test/visual/cdp.mjs"));
      writeFileSync(join(at, "rpdx/test/load.mjs"), "export const RPDX = { engine: {} }, MATCHES = {};\n");   // 形状の道具が読む、空の試合
      writeFileSync(join(at, "dist/rpdx.html"), "<!doctype html>\n");
    }
    for (const [name, change] of Object.entries(variants)) writeFileSync(join(dir, PLACES.plain, "rpdx/tools", name), swap(src, change));
    symlinkSync(join(dir, PLACES.plain), join(dir, PLACES.link));
    mkdirSync(join(dir, "tmp"));
  } catch (e) { clean(); throw e; }
  return { dir, clean, at: (where = "plain") => join(dir, PLACES[where]) };
};

const CHILD_LIMIT_MS = 30000;
let nLog = 0;
const runChild = async (copies, args, more = {}) => {
  const env = { ...process.env, TMPDIR: join(copies.dir, "tmp"), ...more };
  delete env.NODE_V8_COVERAGE;   // 在ると、写しがカバレッジの計測に混ざる
  const t0 = Date.now(), child = spawn(process.execPath, args, { cwd: copies.dir, env, stdio: ["ignore", "pipe", "pipe"] });
  let out = "", err = "", timedOut = false;
  child.stdout.setEncoding("utf8").on("data", (d) => { out += d; });
  child.stderr.setEncoding("utf8").on("data", (d) => { err += d; });
  const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, CHILD_LIMIT_MS);
  try {
    const code = await new Promise((resolve, reject) => { child.on("error", reject); child.on("close", resolve); });
    return { code, out, err, timedOut, ms: Date.now() - t0 };
  } finally { clearTimeout(timer); }
};

// 別のプロセスで、見本を 1 つ動かす
export const runOwn = async (copies, name) => {
  const { scene, size, where, tool = "ui-probe.mjs", load } = SAMPLES[name], tools = join(copies.at(where), "rpdx", "tools");
  const file = join(copies.dir, "tmp", `log-${++nLog}.json`);
  const args = load ? ["--input-type=module", "-e", `await import(${JSON.stringify(pathToFileURL(join(tools, load)).href)});`]
    : [join(tools, tool), ...(scene ? [`--scene=${scene}`] : []), ...(size ? [`--w=${size[0]}`, `--h=${size[1]}`] : [])];
  const r = await runChild(copies, args, { RPDX_UIPAGE: name, RPDX_UIPAGE_LOG: file });
  const kept = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : { log: [], snaps: [], unknown: [] };
  return { name, ...r, text: r.out, ...kept };
};

// まとめた子を動かす。返す値 = { code, err, timedOut, lines: 見本ごとの答え }
export const runBatch = async (copies, { only = "", reverse = false } = {}) => {
  const args = [join(copies.at(), "rpdx/test/visual/cdp.mjs"), only ? `--batch=${only}` : "--batch", ...(reverse ? ["--reverse"] : [])];
  const r = await runChild(copies, args), lines = [];
  for (const l of r.out.split("\n").filter(Boolean)) { try { lines.push(JSON.parse(l)); } catch { lines.push({ name: "（読めない行）", failed: l.slice(0, 200) }); } }
  return { ...r, lines };
};
