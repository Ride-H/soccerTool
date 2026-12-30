// SEC-01 入口の形の確認（rpdx/src/inputs.mjs）と、エンジンの 5 つの入口からの呼び出し。
// - 受け付ける形の表の規則を 1 つずつ確かめる。
// - アプリが書き出したもの（書く側の関数から作った、省いた形・空の形を含む）は 1 件も断らない。
// - 特殊な名前の記号でも、共通の入れ物（Object.prototype・試合の一覧・上書きの受け皿）が変わらない。
// - PK の蓄積は、表示からだけ除き、足すときは元の文字列を 1 バイトも変えない。
import { test } from "node:test";
import assert from "node:assert/strict";
import { RPDX, MATCHES, SRC_ORDER } from "./load.mjs";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const I = RPDX.inputs, G = RPDX.generic, SCN = RPDX.scenlib, L = RPDX.live, E = RPDX.engine, S = RPDX.subs;
const PREFIX = "入力の形が正しくありません: ";
const clone = (o) => JSON.parse(JSON.stringify(o));
const okCfg = (c) => I.matchCfg(c).ok;
const withCfg = (fn) => { const c = G.template(); fn(c); return c; };
const liveDoc = (fn) => { const o = L.toObj(L.create(G.template())); fn(o); return o; };
const shootDoc = (fn) => {
  const s = L.withPk(L.create(G.template()), { team: "TMA", kicker: 9, gk: 1, approach: "L", gkMove: "R", cell: 0, scored: true });
  const o = JSON.parse(SCN.serializeShootout(s, L.matchOf(s)));
  fn(o); return o;
};
// 入口の確認を一時的に素通しにする（受け皿と記号の引き方の守りだけを確かめるため）
const withoutInputCheck = (fn) => {
  const saved = { ...I };
  for (const k of ["matchCfg", "bundle", "scenario", "live", "shootout", "pkEntry"]) I[k] = () => ({ ok: true, errors: [] });
  try { return fn(); } finally { Object.assign(I, saved); }
};

/* ================= 受け付ける形の表 ================= */

test("色は # と 16 進 6 桁だけを通し、無しは既定値・大文字小文字はそのまま", () => {
  assert.ok(okCfg(withCfg((c) => { c.home.color = "#A1b2C3"; c.home.colorDeep = "#000000"; })));
  assert.ok(okCfg(withCfg((c) => { delete c.home.color; c.away.color = null; })), "無しは既定値");
  for (const bad of ["#abc", "red", "#GGGGGG", "#1234567", " #123456", "#123456 ", "", 0x123456, "rgb(1,2,3)"]) {
    assert.equal(okCfg(withCfg((c) => { c.home.color = bad; })), false, `color ${JSON.stringify(bad)}`);
    assert.equal(okCfg(withCfg((c) => { c.away.colorDeep = bad; })), false, `colorDeep ${JSON.stringify(bad)}`);
    assert.equal(okCfg(withCfg((c) => { c.home.kit = { shirt: "#111111", shorts: bad }; })), false, `kit ${JSON.stringify(bad)}`);
  }
  const m = G.createMatch(withCfg((c) => { c.home.color = "#a1B2c3"; }));
  assert.equal(m.teams.TMA.color, "#a1B2c3", "大文字小文字を変えない");
});

test("キットの色が一部だけのときは足りない色を既定値で埋め、試合 ID とスコアは変わらない", () => {
  const base = G.createMatch(G.template());
  const m = G.createMatch(withCfg((c) => { c.home.kit = { shirt: "#123456", gk: "#654321" }; }));
  assert.deepEqual(Object.keys(m.teams.TMA.kit).sort(), ["gk", "gkNumber", "number", "shirt", "shorts"]);
  assert.equal(m.teams.TMA.kit.shirt, "#123456");
  assert.equal(m.teams.TMA.kit.gk, "#654321");
  for (const v of Object.values(m.teams.TMA.kit)) assert.match(v, /^#[0-9A-Fa-f]{6}$/);
  assert.equal(m.meta.id, base.meta.id);
  assert.deepEqual(m.meta.score, base.meta.score, "種に入らない");
  const full = { shirt: "#010101", shorts: "#020202", number: "#030303", gk: "#040404", gkNumber: "#050505" };
  const cfg = withCfg((c) => { c.home.kit = full; });
  assert.equal(G.createMatch(cfg).teams.TMA.kit, cfg.home.kit, "全部あるときは元の入れ物のまま");
});

test("チームの記号は文字と数字の 1〜6 文字（日本語可・大文字にしない・両チームで別・BOTH は不可）", () => {
  for (const ok of ["TMA", "abc", "日本", "県立南", "123", "A1B2C3", "\u{20BB7}".repeat(6), "Ａ"]) {
    assert.ok(okCfg(withCfg((c) => { c.home.code = ok; })), `通す ${ok}`);
  }
  for (const bad of ["", "ABCDEFG", "\u{20BB7}".repeat(7), "A B", "A-B", "A_B", "A.B", "\u{1F600}", "BOTH", 12, null]) {
    assert.equal(okCfg(withCfg((c) => { c.home.code = bad; })), false, `断る ${JSON.stringify(bad)}`);
  }
  assert.equal(okCfg(withCfg((c) => { delete c.away.code; })), false, "無しは不可");
  assert.equal(okCfg(withCfg((c) => { c.away.code = c.home.code; })), false, "両チームで別");
  const m = G.createMatch(withCfg((c) => { c.home.code = "abc"; }));
  assert.deepEqual(E.teamKeys(m).sort(), ["TMB", "abc"], "大文字にしない");
});

test("出来事・交代・PK・順番のチームは記号の形だけを見る（区切りの出来事は無しでよい・いまのチームかは問わない）", () => {
  const ev = (e) => I.live(liveDoc((o) => { o.events = [e]; })).ok;
  assert.ok(ev({ t: 1, type: "halftime", label: "前半終了" }), "区切りはチーム無しでよい");
  assert.ok(ev({ t: 1, type: "fulltime" }));
  assert.ok(ev({ t: 1, type: "goal", team: "OLD" }), "名前を変えたライブの古い記号");
  assert.equal(ev({ t: 1, type: "goal" }), false, "区切り以外はチームが必要");
  assert.equal(ev({ t: 1, type: "goal", team: "" }), false);
  assert.equal(ev({ t: 1, type: "goal", team: "A B" }), false);
  assert.equal(I.live(liveDoc((o) => { o.subs = [{ t: 1, team: "A B", out: 1, in: 2 }]; })).ok, false);
  assert.equal(I.live(liveDoc((o) => { o.pk = [{ team: "A B", cell: 1, scored: true }]; })).ok, false);
  assert.equal(I.live(liveDoc((o) => { o.pkOrder = { "A B": [1] }; })).ok, false, "順番のキー");
  assert.equal(I.shootout(shootDoc((o) => { o.order = { "A B": [1] }; })).ok, false);
  assert.equal(I.scenario({ q: [[100, "A B", "deflection"]] }).ok, false);
});

test("背番号は 1〜99 の整数（空を許すのは出来事の no・assist と PK のキッカー・GK だけ）", () => {
  for (const bad of [0, 100, 1.5, "9", -1, null, NaN, Infinity]) {
    assert.equal(okCfg(withCfg((c) => { c.home.squad[0].no = bad; })), false, `squad.no ${String(bad)}`);
    assert.equal(I.live(liveDoc((o) => { o.subs = [{ t: 1, team: "TMA", out: bad, in: 14 }]; })).ok, false, `subs.out ${String(bad)}`);
    assert.equal(I.live(liveDoc((o) => { o.pkOrder = { TMA: [bad] }; })).ok, false, `pkOrder ${String(bad)}`);
  }
  for (const v of [1, 99]) assert.ok(okCfg(withCfg((c) => { c.home.squad[0].no = v; c.home.squad[0].pos = "GK"; })));
  for (const v of [null, undefined]) {
    assert.ok(I.live(liveDoc((o) => { o.events = [{ t: 1, type: "goal", team: "TMA", no: v, assist: v }]; })).ok, "出来事の no・assist");
    assert.ok(I.live(liveDoc((o) => { o.pk = [{ team: "TMA", kicker: v, gk: v, cell: 0, scored: true }]; })).ok, "PK のキッカー・GK");
  }
  assert.equal(I.live(liveDoc((o) => { o.events = [{ t: 1, type: "goal", team: "TMA", no: 100 }]; })).ok, false);
  assert.equal(okCfg(withCfg((c) => { c.home.xi = { GK: 1, ST: 0 }; })), false, "XI");
  assert.equal(okCfg(withCfg((c) => { c.home.captainOrder = [3, "4"]; })), false, "主将の順");
});

test("出来事の分は 20 文字までの自由文、統計は有限の数か自由文、能力値は有限の数", () => {
  const ev = (min) => I.live(liveDoc((o) => { o.events = [{ t: 1, type: "goal", team: "TMA", min }]; })).ok;
  assert.ok(ev("10'")); assert.ok(ev("x".repeat(20))); assert.ok(ev(undefined)); assert.ok(ev("\u{1F600}".repeat(20)));
  assert.equal(ev("x".repeat(21)), false); assert.equal(ev(10), false);
  const st = (v) => okCfg(withCfg((c) => { c.stats = [{ key: "支配率", TMA: v, TMB: "50%" }]; }));
  assert.ok(st(51)); assert.ok(st("51%")); assert.ok(st(undefined)); assert.ok(st(null));
  assert.equal(st(Infinity), false); assert.equal(st({ v: 1 }), false); assert.equal(st(["x"]), false);
  const at = (v) => okCfg(withCfg((c) => { c.home.squad[3].attrs = { pac: v }; }));
  assert.ok(at(70)); assert.ok(at(undefined)); assert.ok(at(null));
  assert.equal(at("70"), false); assert.equal(at(NaN), false); assert.equal(at(Infinity), false);
});

test("陣形・種類は決まった値だけ（一覧が自分で持っている名前か）", () => {
  assert.ok(okCfg(withCfg((c) => { c.home.formation = "4231"; })));
  assert.ok(okCfg(withCfg((c) => { delete c.home.formation; })), "無しは既定の陣形");
  for (const bad of ["", "999", "toString", "constructor", "__proto__", 442]) {
    assert.equal(okCfg(withCfg((c) => { c.home.formation = bad; })), false, `formation ${String(bad)}`);
  }
  const ev = (type) => I.live(liveDoc((o) => { o.events = [{ t: 1, type, team: "TMA" }]; })).ok;
  for (const t of ["goal", "shot", "corner", "yellow", "red", "save", "foul", "penalty", "kickoff"]) assert.ok(ev(t), t);
  for (const t of ["", "toString", "GOAL", undefined]) assert.equal(ev(t), false, `type ${String(t)}`);
  assert.equal(okCfg(withCfg((c) => { c.home.squad[2].pos = "XX"; })), false, "ポジション");
  const g = (kind, reshape) => I.scenario({ g: { TMA: [[100, 5, kind, reshape]] } }).ok;
  assert.ok(g("red-card", null)); assert.ok(g("injury-no-sub", "10_441")); assert.ok(g(null, null), "無しは既定");
  assert.equal(g("yellow", null), false); assert.equal(g("red-card", "valueOf"), false);
  const q = (kind) => I.scenario({ q: [[100, "TMA", kind]] }).ok;
  for (const k of S.SHOCK_KINDS) assert.ok(q(k), k);
  assert.equal(q("hasOwnProperty"), false); assert.equal(q(""), false);
});

// 試合情報の XI の表（app/ui.mjs の xiRows と同じ引き方）
const xiTable = (m) => m.teamOrder.map((k) => {
  const T = m.teams[k];
  return RPDX.formations.SHAPES[T.phases[0].shape].map((s) => T.squad.find((q) => q.no === T.phases[0].assign[s.id]).no);
});
const firstMinute = (m, sc) => { E.clearCaches(); for (let t = 0; t <= 60; t++) E.stateAt(m, sc, t); };
const writtenCfg = () => { const t = G.templateMatch(); return JSON.parse(SCN.serializeBundle(t, E.actualScenario(t), null)).customMatch; };
const renameKey = (o, from, to) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v]));

test("XI は陣形（無ければ 442）の枠をすべて持ち、背番号は名簿にいる選手（欠けると XI の表が落ちる形だけを断る）", () => {
  const cfgWith = (fn) => { const c = writtenCfg(); fn(c); return c; };
  assert.ok(okCfg(cfgWith(() => {})), "書き出したもの");
  assert.deepEqual(xiTable(G.createMatch(cfgWith(() => {}))).map((r) => r.length), [11, 11]);
  const slot = (c) => Object.keys(c.home.xi)[9];
  const cut = {
    "陣形を消す（433 の XI のまま既定の 442 になる）": (c) => { delete c.home.formation; },
    "別の陣形": (c) => { c.home.formation = "352"; },
    "枠を 1 つ消す": (c) => { delete c.home.xi[slot(c)]; },
    "枠の名前を知らない名前にする": (c) => { c.home.xi = renameKey(c.home.xi, slot(c), "Q1"); },
    "空の XI": (c) => { c.home.xi = {}; },
    "名簿にいない背番号": (c) => { c.home.xi[slot(c)] = 50; },
  };
  for (const [name, fn] of Object.entries(cut)) {
    const r = I.matchCfg(cfgWith(fn));
    assert.equal(r.ok, false, name);
    assert.match(r.errors.join(" "), /home\.xi\.\w+: (陣形の枠がありません|名簿にいない背番号です)/, name);
    assert.throws(() => withoutInputCheck(() => xiTable(G.createMatch(cfgWith(fn)))), TypeError, `確認が無いと落ちる: ${name}`);
  }
  // 以前から読めていた形は通す
  assert.ok(okCfg(cfgWith((c) => { c.home.xi.Q1 = 18; })), "知らない枠が増えるだけなら読み飛ばす");
  assert.ok(okCfg(cfgWith((c) => { const ks = Object.keys(c.home.xi); c.home.xi[ks[9]] = c.home.xi[ks[8]]; })), "同じ背番号が 2 回");
  assert.ok(okCfg(cfgWith((c) => { delete c.home.xi; })), "XI が無ければ自動で選ぶ");
  assert.ok(okCfg(withCfg((c) => { delete c.home.formation; })), "陣形も XI も無し");
  assert.ok(okCfg(cfgWith((c) => { delete c.away.formation; })), "away はもとから 442");
  // 陣形や名簿そのものが合わないときは、その欄の知らせで断る（例外にしない）
  for (const fn of [(c) => { c.home.formation = "999"; }, (c) => { c.home.formation = 433; }, (c) => { c.home.squad[0] = null; }])
    assert.equal(okCfg(cfgWith(fn)), false);
});

test("XI を書かない名簿は、陣形（無ければ 442）の枠を選びきれる人数がいる（GK と GK 以外）", () => {
  const ok = (fn) => okCfg(withCfg(fn));
  assert.ok(ok(() => {}), "テンプレート");
  assert.ok(ok((c) => { c.home.formation = "10_441"; c.home.squad = c.home.squad.filter((p) => p.pos === "GK").slice(0, 1).concat(c.home.squad.filter((p) => p.pos !== "GK").slice(0, 9)); }), "10 人の陣形なら 10 人");
  const cut = {
    "GK がいない（pos を省いた名簿）": (c) => { for (const p of c.home.squad) delete p.pos; },
    "GK 以外が足りない": (c) => { c.home.squad = c.home.squad.filter((p) => p.pos === "GK").concat(c.home.squad.filter((p) => p.pos !== "GK").slice(0, 9)); },
    "空の名簿": (c) => { c.away.squad = []; },
  };
  for (const [name, fn] of Object.entries(cut)) {
    const r = I.matchCfg(withCfg(fn));
    assert.equal(r.ok, false, name);
    assert.match(r.errors.join(" "), /squad: (GK（pos が GK）の選手|GK 以外の選手)/, name);
    assert.throws(() => withoutInputCheck(() => xiTable(G.createMatch(withCfg(fn)))), TypeError, `確認が無いと XI の表が落ちる: ${name}`);
  }
  // XI を書くときは、その XI で枠が埋まるので、pos が無くてもよい
  assert.ok(okCfg((() => { const c = writtenCfg(); for (const p of c.home.squad) delete p.pos; return c; })()), "XI を書いた名簿");
});

test("選手は name か ja のどちらかを持つ（表示名を作れない選手は試合の作成で落ちる）", () => {
  const ok = (fn) => okCfg(withCfg(fn));
  assert.ok(ok((c) => { delete c.home.squad[0].name; }), "ja だけ");
  assert.ok(ok((c) => { delete c.home.squad[0].ja; delete c.home.squad[0].label; }), "name だけ");
  assert.ok(ok((c) => { c.home.squad[0].ja = ""; c.home.squad[0].name = ""; }), "どちらも空文字（表示名は空）");
  const none = (c) => { delete c.home.squad[0].name; delete c.home.squad[0].ja; };
  assert.equal(ok(none), false);
  assert.equal(ok((c) => { none(c); c.home.squad[0].label = "x"; }), false, "label だけでは足りない");
  assert.equal(ok((c) => { c.home.squad[0].ja = ""; delete c.home.squad[0].name; }), false, "ja が空で name が無い");
  assert.throws(() => withoutInputCheck(() => G.createMatch(withCfg((c) => { none(c); delete c.home.squad[0].label; }))), TypeError, "確認が無いと試合の作成で落ちる");
});

test("HT 修正の数の欄（staff・stages・toolShare・fieldShare）は有限の数（無しを許す）", () => {
  const ht = (o) => I.scenario({ h: { team: "TMB", archetype: "mass", ...o } }).ok;
  assert.ok(ht({}));
  assert.ok(ht({ staff: 1, stages: 6, toolShare: 0.05, fieldShare: null }));
  for (const k of ["staff", "stages", "toolShare", "fieldShare"]) {
    for (const bad of ["x", {}, [1]]) assert.equal(ht({ [k]: bad }), false, `${k} ${JSON.stringify(bad)}`);
    assert.equal(I.bundle({ v: 1, kind: "rpdx-bundle", overrides: { opponentHt: { team: "TMB", [k]: "x" } } }).ok, false, `バンドルの ${k}`);
  }
  // 確認が無いと HT 修正の遅れが数でなくなる
  const tpl = G.templateMatch();
  const sc = withoutInputCheck(() => SCN.parse(tpl, JSON.stringify({ h: { team: "TMB", archetype: "mass", staff: "x" } })).scenario);
  E.clearCaches();
  assert.ok(Number.isNaN(E.htCorrectionOf(tpl, sc, "TMB").delaySec));
  E.clearCaches();
});

test("エンジンの控えを消すと、HT 修正の控えも消える（同じ試合 ID の候補の値を残さない）", () => {
  const tpl = G.templateMatch();
  const sc = { ...S.fromActual(tpl, "x"), opponentHt: { team: "TMB", archetype: "mass" } };
  const real = RPDX.opponent.profile;
  let calls = 0;
  RPDX.opponent.profile = (...a) => { calls++; return real(...a); };
  try {
    E.clearCaches();
    E.htCorrectionOf(tpl, sc, "TMB"); E.htCorrectionOf(tpl, sc, "TMB");
    assert.equal(calls, 1, "2 回目は控えから");
    E.clearCaches();
    E.htCorrectionOf(tpl, sc, "TMB");
    assert.equal(calls, 2, "消したあとは計算し直す");
  } finally { RPDX.opponent.profile = real; E.clearCaches(); }
});

test("Object.hasOwn が無い環境では、計算層の最初のファイルが同じ働きの関数を足し、確認と試合の作成が動く", () => {
  const path = (f) => fileURLToPath(new URL("../src/" + f, import.meta.url));
  const src = (f) => readFileSync(path(f), "utf8");
  const ctx = vm.createContext({ console, performance });   // structuredClone も渡さない（同じころの古いブラウザーには無い）
  assert.equal(vm.runInContext("typeof structuredClone", ctx), "undefined");
  vm.runInContext("delete Object.hasOwn", ctx);
  assert.equal(vm.runInContext("typeof Object.hasOwn", ctx), "undefined");
  for (const f of SRC_ORDER) vm.runInContext(src(f), ctx, { filename: path(f) });
  assert.equal(vm.runInContext("typeof Object.hasOwn", ctx), "function");
  assert.equal(vm.runInContext("Object.hasOwn({ a: 1 }, 'a') && !Object.hasOwn({}, 'toString') && !Object.hasOwn(Object.create({ a: 1 }), 'a') && Object.hasOwn([5], 0)", ctx), true);
  assert.equal(vm.runInContext("try { Object.hasOwn(null, 'a'); 'no' } catch (e) { e.name }", ctx), "TypeError");
  assert.equal(vm.runInContext("Object.keys(Object).includes('hasOwn')", ctx), false, "列挙されない");
  assert.equal(vm.runInContext("RPDX.inputs.matchCfg(RPDX.generic.template()).ok", ctx), true);
  assert.equal(vm.runInContext("RPDX.generic.createMatch(RPDX.generic.template()).meta.id", ctx), "custom-template-generic");
  // ライブも同じ環境で動く。例外は文にして返す（落ちた訳が、試験の出しで読める。#268）
  const say = (code) => vm.runInContext(`try { ${code} } catch (e) { String(e) }`, ctx);
  assert.equal(say("RPDX.live.matchOf(RPDX.live.create(RPDX.generic.template())).teams.TMA.squad.length"), 18, "ライブの試合を作る");
  assert.equal(say("const r = RPDX.live.editRoster(RPDX.live.create(RPDX.generic.template()), 'TMA', 9, { name: '山田' }); r.ok ? r.session.cfg.home.squad.find((p) => p.no === 9).name : r.error"), "山田", "✎ で名前を直す");
  // ある環境では置き換えない
  const ctx2 = vm.createContext({});
  const before = vm.runInContext("Object.hasOwn", ctx2);
  vm.runInContext(src("version.mjs"), ctx2);
  assert.equal(vm.runInContext("Object.hasOwn", ctx2), before);
});

test("出来事は種類によらず時刻の欄が要る（null は 0 として通す）", () => {
  const ev = (type, fn = () => {}) => { const e = { t: 600, type, team: "TMA", no: 9, ...(type === "penalty" ? { cell: 4, scored: true } : {}) }; fn(e); return e; };
  const liveOk = (list) => I.live(liveDoc((o) => { o.events = list; })).ok;
  for (const type of ["goal", "shot", "corner", "penalty"]) {
    assert.equal(liveOk([ev(type, (e) => delete e.t)]), false, `${type} の時刻なし`);
    assert.ok(liveOk([ev(type, (e) => { e.t = null; })]), `${type} の時刻 null`);
    assert.equal(okCfg(withCfg((c) => { c.events = [ev(type, (e) => delete e.t)]; })), false, `試合定義の ${type}`);
  }
  for (const type of ["yellow", "red", "sub", "foul", "save", "throwin", "goalkick", "kickoff"]) {
    assert.equal(liveOk([ev(type, (e) => delete e.t)]), false, `${type} の時刻なし`);
    assert.ok(liveOk([ev(type, (e) => { e.t = null; })]), `${type} の時刻 null`);
  }
  assert.equal(liveOk([{ type: "halftime" }]), false, "区切りも時刻が要る");
  assert.ok(liveOk([{ type: "halftime", t: 2700 }]), "区切り");
  // 確認が無いと、ほかの種類でも記録の時計が数でなくなる
  {
    const c = withCfg((x) => { x.events = [ev("yellow", (e) => delete e.t)]; });
    const clocks = withoutInputCheck(() => { const m = G.createMatch(c); return m.events.map((x) => E.clockAt(m, x.t)); });
    assert.ok(clocks.some((k) => !Number.isFinite(k.clock)), "時計が数でない");
  }
  // 確認が無いと、試合定義では得点の時刻なしで、ライブでは並びの途中のシュート・PK の時刻なしで世界の計算が落ちる
  const c = withCfg((x) => { x.events = [ev("goal", (e) => delete e.t)]; });
  assert.throws(() => withoutInputCheck(() => { const m = G.createMatch(c); firstMinute(m, E.actualScenario(m)); }), TypeError);
  for (const type of ["shot", "penalty"]) {
    const list = [ev("goal"), ev("shot", (e) => { e.t = 900; }), ev(type, (e) => delete e.t), ev("corner", (e) => { e.t = 1200; })];
    const o = L.toObj(L.withClock(L.create(writtenCfg()), "start", 1)); o.events = list;
    assert.equal(I.live(o).ok, false, type);
    assert.throws(() => withoutInputCheck(() => { const m = L.matchOf(L.fromObj(o, 5)); RPDX.danger.curve(m, E.actualScenario(m), { step: 30 }); }), TypeError, `確認が無いと落ちる: ${type}`);
  }
  E.clearCaches(); RPDX.danger.clearCaches();
});

test("配置の微調整はチームも枠もオブジェクトで dx と dy の欄が要り、シナリオの退場・負傷はチームごとに配列（null は値だけ通す）", () => {
  const tpl = G.templateMatch();
  const scn = (w) => ({ w });
  assert.ok(I.scenario(scn({ TMA: { LCB: { dx: 0.05, dy: -0.1 } } })).ok);
  assert.ok(I.scenario(scn({ TMA: { LCB: { dx: null, dy: null } } })).ok, "値の null は 0");
  assert.ok(I.scenario(scn(null)).ok, "微調整そのものが無し");
  assert.ok(I.scenario(scn({})).ok, "チームが無し");
  const cut = [{ TMA: { LCB: { dx: 0.05 } } }, { TMA: { LCB: { dy: 0 } } }, { TMA: { LCB: {} } }, { TMA: { LCB: null } }, { TMA: null }, { TMA: { LCB: [0.1, 0.1] } }];
  for (const w of cut) {
    const name = JSON.stringify(w);
    assert.equal(I.scenario(scn(w)).ok, false, name);
    assert.equal(I.bundle({ v: 1, kind: "rpdx-bundle", overrides: { tweaks: w } }).ok, false, `バンドル ${name}`);
    assert.throws(() => SCN.parse(tpl, JSON.stringify(scn(w))), /入力の形が正しくありません/);
  }
  for (const w of cut.slice(0, 5))
    assert.throws(() => withoutInputCheck(() => firstMinute(tpl, SCN.parse(tpl, JSON.stringify(scn(w))).scenario)), TypeError, `確認が無いと落ちる: ${JSON.stringify(w)}`);
  assert.equal(I.scenario(scn({ TMA: { LCB: { dx: "0.1", dy: 0 } } })).ok, false, "数でない");
  // 退場・負傷: シナリオの g は null で読み込みが落ちる。バンドルの outages と交代の null は読めていた
  assert.equal(I.scenario({ g: { TMB: null } }).ok, false);
  assert.throws(() => withoutInputCheck(() => SCN.parse(tpl, JSON.stringify({ g: { TMB: null } }))), TypeError);
  assert.ok(I.scenario({ g: { TMB: [] } }).ok);
  assert.ok(I.scenario({ s: { TMA: null } }).ok);
  assert.ok(I.bundle({ v: 1, kind: "rpdx-bundle", overrides: { outages: { TMB: null }, subs: { TMA: null } } }).ok);
  E.clearCaches();
});

const notFinite = (xs) => xs.some((v) => typeof v !== "number" || !Number.isFinite(v));
const positionsAt = (m, sc, ts) => ts.flatMap((t) => { const st = E.stateAt(m, sc, t); return [...st.players.flatMap((p) => [p.x, p.y]), st.ball.x, st.ball.y]; });

test("ライブの時計の区間は wall と t の欄が要り、PK の入力の時刻は有限の数（無しを許す）", () => {
  const clockOk = (c) => I.live(liveDoc((o) => { o.clock = [c]; })).ok;
  assert.ok(clockOk({ wall: 1, t: 0, rate: 1 }));
  assert.ok(clockOk({ wall: null, t: null }), "null は 0、rate は無しでよい");
  for (const c of [{}, { t: 0, rate: 1 }, { wall: 1, rate: 1 }, { wall: 1, t: "0" }, { wall: 1, t: 0, rate: "1" }]) assert.equal(clockOk(c), false, JSON.stringify(c));
  const s = withoutInputCheck(() => L.fromObj(liveDoc((o) => { o.clock = [{ wall: 1, rate: 1 }]; }), 5));
  assert.ok(notFinite([L.tAt({ ...s, clock: [{ wall: 1, rate: 1 }] }, 10)]), "確認が無いと試合時刻が数でない");
  const pkOk = (r) => I.live(liveDoc((o) => { o.pk = [{ team: "TMA", cell: 1, scored: true, ...r }]; })).ok;
  assert.ok(pkOk({ approachAt: 1.2, gkMoveAt: null, kickAt: 3 }));
  assert.ok(pkOk({}));
  for (const k of ["approachAt", "gkMoveAt", "kickAt"]) {
    assert.equal(pkOk({ [k]: "1" }), false, k);
    assert.equal(I.shootout(shootDoc((o) => { o.kicks[0][k] = "1"; })).ok, false, `PK 戦の文書の ${k}`);
  }
});

test("試合定義のマッチパックの欄（ボール・選手の目印、ポゼッションの波形）は、あれば数の形を確かめる", () => {
  const ok = (fn) => okCfg(withCfg(fn));
  assert.ok(ok((c) => { c.ballAnchors = [{ t: 0, x: 0, y: 0, hold: 6 }, { t: 600, x: null, y: 1 }]; c.possessionKP = [[0, 0.1]]; c.playerAnchors = [{ t: 900, team: "TMA", no: 9, x: 40, y: 2, sigma: 5 }]; }));
  assert.ok(ok((c) => { c.playerAnchors = [{ team: "TMA", no: 9 }]; }), "選手の目印は欠けても読めていた");
  const cut = {
    "ボールの目印が配列でない": (c) => { c.ballAnchors = {}; },
    "ボールの目印が null": (c) => { c.ballAnchors = [null]; },
    "ボールの目印の x が無い": (c) => { c.ballAnchors = [{ t: 0, y: 0 }]; },
    "ボールの目印の t が無い": (c) => { c.ballAnchors = [{ x: 0, y: 0 }]; },
    "ボールの目印の hold が文字": (c) => { c.ballAnchors = [{ t: 0, x: 0, y: 0, hold: "6" }]; },
    "選手の目印が null": (c) => { c.playerAnchors = [null]; },
    "選手の目印の x が文字": (c) => { c.playerAnchors = [{ t: 9, team: "TMA", no: 9, x: "1", y: 0 }]; },
    "選手の目印の sigma が文字": (c) => { c.playerAnchors = [{ t: 9, team: "TMA", no: 9, x: 1, y: 0, sigmaL: "5" }]; },
    "波形が空": (c) => { c.possessionKP = []; },
    "波形の点が配列でない": (c) => { c.possessionKP = [{ 0: 0, 1: 0.1 }]; },
    "波形の点の値が無い": (c) => { c.possessionKP = [[0]]; },
    "波形の点の時刻が文字": (c) => { c.possessionKP = [["0", 0.1]]; },
  };
  for (const [name, fn] of Object.entries(cut)) assert.equal(ok(fn), false, name);
  // 確認が無いと: ボールの目印の x が無いと位置が数でなく、波形が空だと位置の計算が落ちる
  const m1 = withoutInputCheck(() => G.createMatch(withCfg((c) => { c.ballAnchors = [{ t: 0, y: 0 }, { t: 30, x: 5, y: 0 }]; })));
  E.clearCaches();
  assert.ok(notFinite(positionsAt(m1, E.actualScenario(m1), [0, 2, 10])), "ボールの目印");
  const m2 = withoutInputCheck(() => G.createMatch(withCfg((c) => { c.possessionKP = []; })));
  E.clearCaches();
  assert.throws(() => positionsAt(m2, E.actualScenario(m2), [0, 10]), TypeError, "波形");
  E.clearCaches();
});

test("交代・退場・外的失点・減点・編集の時刻と位置は有限の数（欠けると数でなくなる欄は、欄も要る）", () => {
  const b = (ov) => I.bundle({ v: 1, kind: "rpdx-bundle", overrides: ov }).ok;
  const sc = (o) => I.scenario(o).ok;
  // 交代（配列とオブジェクト）・退場は時刻の欄が要る
  assert.ok(b({ subs: { TMA: [[600, 9, 14], { t: null, out: 10, in: 15 }] }, outages: { TMA: [{ t: 900, no: 5 }] } }));
  for (const ov of [{ subs: { TMA: [["600", 9, 14]] } }, { subs: { TMA: [{ out: 9, in: 14 }] } }, { subs: { TMA: [{ t: "600", out: 9, in: 14 }] } },
    { outages: { TMA: [{ no: 5 }] } }, { outages: { TMA: [{ t: "900", no: 5 }] } }]) assert.equal(b(ov), false, JSON.stringify(ov));
  // 外的失点・減点・編集の開始時刻は数の形だけ（欠けても読めていた）
  assert.ok(b({ shockGoals: [{ team: "TMA" }], removeGoals: [{ team: "TMA" }], editFrom: null }));
  for (const ov of [{ shockGoals: [{ t: "1", team: "TMA" }] }, { removeGoals: [{ t: "1", team: "TMA" }] }, { editFrom: "1" }]) assert.equal(b(ov), false, JSON.stringify(ov));
  // 編集の目印: チームのある目印は x・y の欄が要る。先頭は editFrom が無ければオブジェクト
  assert.ok(b({ editAnchors: [{ t: 9, team: "TMA", no: 9, x: 1, y: null, sigma: 4 }, {}, null], editFrom: 9 }));
  assert.ok(b({ editAnchors: [{ team: "TMA", no: 9, x: 1, y: 2 }] }), "時刻は欠けても読めていた");
  for (const ov of [{ editAnchors: [{ team: "TMA", no: 9, y: 2 }] }, { editAnchors: [{ team: "TMA", no: 9, x: "1", y: 2 }] },
    { editAnchors: [{ team: "TMA", no: 9, x: 1, y: 2, sigma: "4" }] }, { editAnchors: [{ t: "9", x: 1, y: 2 }] }, { editAnchors: [null] }])
    assert.equal(b(ov), false, JSON.stringify(ov));
  // ボールの編集: 項目はオブジェクトで x・y の欄が要る
  assert.ok(b({ editBall: [{ t: 9, x: 1, y: null }, { x: 0, y: 0 }] }));
  for (const ov of [{ editBall: [null] }, { editBall: [{}] }, { editBall: [{ t: 9, x: 1 }] }, { editBall: [{ t: "9", x: 1, y: 2 }] }]) assert.equal(b(ov), false, JSON.stringify(ov));
  // ?scenario= の組
  assert.ok(sc({ s: { TMA: [[600, 9, 14]] }, g: { TMA: [[900, 5]] }, q: [[1200, "TMA"]], eb: [[null, 1, 2]], rg: [["TMA"]] }));
  for (const o of [{ s: { TMA: [["600", 9, 14]] } }, { g: { TMA: [["900", 5]] } }, { q: [["1200", "TMA"]] }, { eb: [[1, 2]] }, { eb: [[1, "2", 3]] }, { rg: [["TMA", "1"]] }])
    assert.equal(sc(o), false, JSON.stringify(o));
  // 確認が無いと: 交代の時刻が文字だと位置が数でなくなり、ボールの編集の空の項目でも数でなくなる
  const tpl = G.templateMatch();
  const on = Object.values(tpl.teams.TMA.phases[0].assign), bench = tpl.teams.TMA.squad.map((p) => p.no).filter((n) => !on.includes(n));
  const withSub = S.withSub(tpl, S.fromActual(tpl, "x"), "TMA", { t: 1800, out: on[9], in: bench[0] });
  assert.ok(withSub.validation.ok);
  const bd = JSON.parse(SCN.serializeBundle(tpl, withSub.scenario, null));
  assert.ok(I.bundle(bd).ok, "書き出したものは通る");
  bd.overrides.subs.TMA[0][0] = "q1z";
  assert.equal(I.bundle(bd).ok, false);
  const sub = withoutInputCheck(() => SCN.parseBundle(tpl, bd));
  E.clearCaches();
  assert.ok(notFinite(positionsAt(tpl, sub.scenario, [0, 600])), "確認が無いと、交代の時刻が文字で位置が数でない");
  const eb = withoutInputCheck(() => SCN.parseBundle(tpl, { v: 1, kind: "rpdx-bundle", overrides: { editBall: [{}] } }));
  assert.ok(notFinite([eb.scenario.editBall[0].x]), "ボールの編集");
  E.clearCaches();
});

test("編集フレーム: 選手を指す項目は x・y の欄、ボールは有限の数 2 つ、審判は x・y の欄、時刻は有限の数（無しを許す）", () => {
  const f = (fr) => I.bundle({ v: 1, kind: "rpdx-bundle", frame: { v: 1, t: 1, p: [], b: null, r: [], ...fr } }).ok;
  assert.ok(f({ p: [["TMA", 9, 1, null], [], ["TMA"]], b: [0, 1], r: [[1, 2]] }), "選手の null は 0、選手を指さない項目は読み飛ばす");
  assert.ok(f({ t: null }));
  for (const fr of [{ t: "1" }, { p: [["TMA", 9, 1]] }, { p: [["TMA", 9, "1", 2]] }, { b: [] }, { b: [null, 1] }, { b: [0, "1"] }, { b: { x: 0, y: 0 } },
    { r: {} }, { r: [[1]] }, { r: [[1, "2"]] }, { r: [5] }]) assert.equal(f(fr), false, JSON.stringify(fr));
  // 確認が無いと: ボールの null は編集の反映で落ち、審判がオブジェクトだと読み込みで落ちる
  const tpl = G.templateMatch();
  const doc = (fr) => JSON.parse(SCN.serializeBundle(tpl, E.actualScenario(tpl), E.editFrameAt(tpl, E.actualScenario(tpl), 600)));
  const d1 = doc(); d1.frame.b = [null, 0];
  assert.throws(() => withoutInputCheck(() => { const r = SCN.parseBundle(tpl, d1); SCN.scenarioFromFrame(tpl, r.frame, r.scenario); }), TypeError, "ボールの null");
  const d2 = doc(); d2.frame.r = { 0: [1, 2] };
  assert.throws(() => withoutInputCheck(() => SCN.parseBundle(tpl, d2)), TypeError, "審判の形");
  E.clearCaches();
});

test("能力値・名前の上書きのチームの中身はオブジェクト、陣形の区切りは 1 つ以上（null や空の並びは読み込みで落ちる）", () => {
  const tpl = G.templateMatch();
  const bundle = (ov) => ({ v: 1, kind: "rpdx-bundle", overrides: ov });
  for (const k of ["attrOverrides", "nameOverrides"]) {
    assert.equal(I.bundle(bundle({ [k]: { TMA: null } })).ok, false, `${k} のチームが null`);
    assert.throws(() => withoutInputCheck(() => SCN.parseBundle(tpl, bundle({ [k]: { TMA: null } }))), TypeError, `確認が無いと落ちる: ${k}`);
    assert.ok(I.bundle(bundle({ [k]: { TMA: { 9: null } } })).ok, `${k} の背番号ごとの null は読めていた`);
  }
  const sc = S.withFormation(tpl, S.fromActual(tpl, "x"), "TMB", 30, "433").scenario;
  const o = JSON.parse(SCN.serialize(sc));
  assert.ok(I.scenario(o).ok);
  o.u.TMB.phases = [];
  assert.equal(I.scenario(o).ok, false, "シナリオの u");
  assert.equal(I.bundle(bundle({ lineup: { TMB: { phases: [] } } })).ok, false, "バンドルの lineup");
  assert.throws(() => withoutInputCheck(() => SCN.parse(tpl, JSON.stringify(o))), TypeError, "確認が無いと落ちる");
});

test("PK の助走・GK の動き・升目は決まった値だけ（空を許す所は空でよい）", () => {
  const pk = (r) => I.live(liveDoc((o) => { o.pk = [{ team: "TMA", scored: true, cell: 0, ...r }]; })).ok;
  const pen = (r) => I.live(liveDoc((o) => { o.events = [{ t: 9, type: "penalty", team: "TMA", scored: true, ...r }]; })).ok;
  for (const v of ["L", "C", "R", null, ""]) assert.ok(pk({ approach: v }), `approach ${v}`);
  for (const v of ["L", "C", "R", "S", null, ""]) assert.ok(pk({ gkMove: v }), `gkMove ${v}`);
  assert.equal(pk({ approach: "S" }), false); assert.equal(pk({ gkMove: "X" }), false);
  for (const c of [0, 8]) assert.ok(pk({ cell: c }));
  for (const c of [9, -1, 1.5, "1", null]) assert.equal(pk({ cell: c }), false, `PK 戦の cell ${String(c)}`);
  assert.ok(pen({ cell: null }), "試合中の PK の升目は空でよい");
  assert.ok(pen({}));
  assert.equal(pen({ cell: 9 }), false);
});

test("試合の種は文字列で、制御文字だけを断る（長さの上限は置かない）", () => {
  assert.ok(okCfg(withCfg((c) => { c.seed = "x".repeat(20000); })));
  assert.ok(okCfg(withCfg((c) => { delete c.seed; })));
  assert.equal(okCfg(withCfg((c) => { c.seed = "a\u0000b"; })), false);
  assert.equal(okCfg(withCfg((c) => { c.seed = 123; })), false);
});

test("名前と自由文: 制御文字と長さだけを断る（記号・絵文字・結合文字・孤立サロゲートは通す・コードポイントで数える）", () => {
  const nm = (v) => okCfg(withCfg((c) => { c.home.squad[4].name = v; }));
  for (const ok of ["O'Neil", "A&B", "He said \"x\"", "<b>", "日本語", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", "\u2764\uFE0F",
    "\u{1F1EF}\u{1F1F5}", "e\u0301", "\u0645\u062D\u0645\u062F", "  前後に空白  ", "\uD83D", "a\tb", "a\nb", "a\rb", ""]) {
    assert.ok(nm(ok), `通す ${JSON.stringify(ok)}`);
  }
  for (const cc of ["\u0000", "\u0008", "\u000B", "\u000C", "\u000E", "\u001F", "\u007F", "\u0080", "\u009F"]) {
    assert.equal(nm("a" + cc), false, `制御文字 U+${cc.codePointAt(0).toString(16)}`);
  }
  assert.ok(nm("\u{1F600}".repeat(100)), "上限ちょうど（絵文字 100 個 = UTF-16 で 200）");
  assert.equal(nm("\u{1F600}".repeat(101)), false, "上限 +1");
  assert.equal(nm(42), false, "文字列でない");
  const free = (v) => okCfg(withCfg((c) => { c.competition = v; }));
  assert.ok(free("あ".repeat(500))); assert.equal(free("あ".repeat(501)), false);
  // 書き換えない: 通した名前は、そのまま試合と書き出しに残る
  const odd = "  O'Neil & <b>\u{1F468}\u200D\u{1F469}\u200D\u{1F467}  ";
  const m = G.createMatch(withCfg((c) => { c.home.name = odd; c.home.squad[4].name = odd; c.home.squad[4].ja = odd; }));
  assert.equal(m.teams.TMA.name, odd);
  const back = JSON.parse(SCN.serializeBundle(m, E.actualScenario(m), null)).customMatch;
  assert.equal(back.home.name, odd);
  assert.equal(back.home.squad[4].ja, odd);
});

test("チームで引く入れ物は配列でない普通のオブジェクト・知らない項目は通す", () => {
  for (const bad of [[], "x", 3]) {
    assert.equal(I.bundle({ overrides: { subs: bad } }).ok, false, `subs ${JSON.stringify(bad)}`);
    assert.equal(I.bundle({ overrides: { nameOverrides: bad } }).ok, false);
    assert.equal(I.bundle({ roster: bad }).ok, false);
    assert.equal(I.live(liveDoc((o) => { o.pkOrder = bad; })).ok, false);
    assert.equal(I.shootout(shootDoc((o) => { o.teams = bad; })).ok, false);
    assert.equal(I.scenario({ g: bad }).ok, false);
  }
  assert.ok(I.bundle({ overrides: { subs: { TMA: [[100, 9, 14]] } }, somethingNew: { a: [1, "<b>"] } }).ok, "知らない項目");
  assert.ok(okCfg(withCfg((c) => { c.home.extra = { anything: true }; c.futureField = 1; })));
  assert.ok(I.bundle({ overrides: { attrOverrides: { BRA: { 9: { pac: 999, att: "x" } } } } }).ok,
    "能力値の上書きは読み込み側が無視・値域に収める（#91）");
});

test("どの階層にも特別な項目名は置けない", () => {
  assert.equal(I.bundle(JSON.parse('{"overrides":{"tweaks":{"TMA":{"__proto__":{"dx":1}}}}}')).ok, false);
  assert.equal(I.matchCfg(JSON.parse(JSON.stringify(G.template()).replace('"seed"', '"__proto__":{"x":1},"seed"'))).ok, false);
  assert.equal(I.live(JSON.parse('{"cfg":' + JSON.stringify(G.template()) + ',"events":[{"t":1,"type":"goal","team":"TMA","__proto__":{}}]}')).ok, false);
  assert.equal(I.shootout(JSON.parse('{"kind":"rpdx-shootout","kicks":[],"x":[{"__proto__":1}]}')).ok, false);
});

test("確かめられないものは通さない・例外を出さない・知らせは短い日本語", () => {
  for (const f of ["matchCfg", "bundle", "scenario", "live", "shootout", "pkEntry"]) {
    for (const v of [null, undefined, 0, true, [], "{ 壊れた", "[1,2]"]) {
      const r = I[f](v);
      assert.equal(r.ok, false, `${f} ${JSON.stringify(v)}`);
      assert.ok(r.errors.length >= 1 && r.errors.every((x) => typeof x === "string"));
    }
  }
  // 文字列は JSON として読まない（読むのは文字列を受け取る入口の側だけ）。正しい文書の JSON の文字列も断る
  const asText = { matchCfg: G.template(), bundle: { v: 1, kind: "rpdx-bundle" }, scenario: {}, live: liveDoc(() => {}), shootout: shootDoc(() => {}), pkEntry: shootDoc(() => {}) };
  for (const [f, d] of Object.entries(asText)) {
    assert.ok(I[f](d).ok, `${f} オブジェクト`);
    assert.equal(I[f](JSON.stringify(d)).ok, false, `${f} 文字列`);
  }
  const view = SCN.pkStoreView(JSON.stringify([asText.pkEntry, JSON.stringify(asText.pkEntry)]));
  assert.equal(view.entries.length, 1, "蓄積の中の文字列の要素は表示に使わない");
  assert.equal(view.rejected, 1);
  // 深い入れ子でも止まらない（深さの制限は別の Issue）
  const deep = "[".repeat(20000) + "]".repeat(20000);
  assert.ok(I.bundle(JSON.parse(`{"anything":${deep}}`)).ok);
  // 知らせは件数を絞る
  const many = withCfg((c) => { for (const q of c.home.squad) q.no = 0; });
  const r = I.matchCfg(many);
  assert.ok(r.errors.length <= 9 && /ほか \d+ 件/.test(r.errors.at(-1)), r.errors.join(" / "));
});

test("入れ物と並びの形: オブジェクトや配列であるべき所に別のものがあれば断る", () => {
  const no = (f, doc, why) => assert.equal(I[f](doc).ok, false, why);
  const yes = (f, doc, why) => assert.ok(I[f](doc).ok, why + " " + I[f](doc).errors.join(" / "));
  // 試合定義
  no("matchCfg", withCfg((c) => { c.events = { t: 1 }; }), "events が配列でない");
  no("matchCfg", withCfg((c) => { c.events = ["goal"]; }), "出来事がオブジェクトでない");
  no("matchCfg", withCfg((c) => { c.stats = ["x"]; }), "統計の行がオブジェクトでない");
  no("matchCfg", withCfg((c) => { delete c.home.squad; }), "選手の一覧が無い");
  no("matchCfg", withCfg((c) => { c.home.squad[1] = "x"; }), "選手がオブジェクトでない");
  no("matchCfg", withCfg((c) => { c.home.kit = "#111111"; }), "キットがオブジェクトでない");
  no("matchCfg", withCfg((c) => { delete c.away; }), "チームが無い");
  yes("matchCfg", withCfg((c) => { c.home.squad[1].attrs = "x"; }), "能力値の入れ物でないものは読み飛ばす");
  // ライブの記録
  no("live", liveDoc((o) => { o.clock = [1]; }), "時計の区間");
  no("live", liveDoc((o) => { o.clock = [{ wall: 1, t: 0, rate: 1, p: "h5" }]; }), "ピリオドの印");
  no("live", liveDoc((o) => { o.clock = [{ wall: "1", t: 0, rate: 1 }]; }), "壁時計が数でない");
  no("live", liveDoc((o) => { o.subs = [3]; }), "交代がオブジェクトでない");
  no("live", liveDoc((o) => { o.pk = [null]; }), "PK がオブジェクトでない");
  no("live", liveDoc((o) => { o.pk = [{ team: "TMA", cell: 1, scored: "yes" }]; }), "成否が真偽値でない");
  no("live", liveDoc((o) => { o.pkOrder = { TMA: 9 }; }), "順番が配列でない");
  no("live", liveDoc((o) => { delete o.cfg; }), "名簿が無い");
  yes("live", liveDoc((o) => { o.clock = [{ wall: 1, t: 0, rate: 1, p: "h2", h2: true }]; o.pk = [{ team: "TMA", cell: 1, scored: null }]; }), "ライブの PK の成否は空でよい");
  // バンドル
  no("bundle", { overrides: { subs: { TMA: [5] } } }, "交代の形");
  yes("bundle", { overrides: { subs: { TMA: [{ t: 100, out: 9, in: 14 }, [200, 10, 15]] } } }, "交代はオブジェクトでも配列でも");
  no("bundle", { overrides: { subs: { TMA: [{ t: 100, out: 9 }] } } }, "交代の in が無い");
  no("bundle", { overrides: [] }, "上書きが配列");
  no("bundle", { overrides: { lineup: { TMA: [] } } }, "布陣がオブジェクトでない");
  no("bundle", { overrides: { lineup: { TMA: { phases: ["x"] } } } }, "布陣の段がオブジェクトでない");
  no("bundle", { overrides: { lineup: { TMA: { phases: [{ from: 0, shape: "433" }] } } } }, "布陣の割り当てが無い");
  no("bundle", { overrides: { lineup: { TMA: { phases: [{ from: 0, shape: "433", assign: { GK: 0 } }] } } } }, "割り当ての背番号");
  no("bundle", { overrides: { lineup: { TMA: { phases: [{ from: 0, shape: "XYZ", assign: {} }] } } } }, "布陣の陣形");
  no("bundle", { overrides: { lineup: { TMA: {} } } }, "布陣の段が無い");
  no("bundle", { overrides: { tweaks: { TMA: { GK: 1 } } } }, "微調整の形");
  no("bundle", { overrides: { opponentHt: { team: "A B" } } }, "HT 修正のチーム");
  yes("bundle", { overrides: { opponentHt: { team: "JPN", archetype: "tech" } } }, "HT 修正");
  yes("bundle", { overrides: { nameOverrides: { TMA: { 9: "x" } } } }, "名前の上書きの形でないものは読み飛ばす");
  no("bundle", { overrides: { nameOverrides: { TMA: { 9: { ja: "あ".repeat(101) } } } } }, "名前の上書きの長さ");
  no("bundle", { overrides: { outages: { TMA: ["x"] } } }, "退場の形");
  no("bundle", { overrides: { outages: { TMA: [{ t: 1, no: 5, kind: "x" }] } } }, "退場の種類");
  yes("bundle", { overrides: { shockGoals: ["x", { t: 1, team: "TMA" }] } }, "外的失点の形でないものは読み込み側が読み飛ばす");
  no("bundle", { overrides: { shockGoals: [{ t: 1, team: "TMA", kind: "x" }] } }, "外的失点の種類");
  no("bundle", { overrides: { editBall: {} } }, "ボール編集が配列でない");
  no("bundle", { roster: { TMA: "x" } }, "名簿の形");
  yes("bundle", { roster: { TMA: { players: [null, { no: null }, { no: 9, name: "x" }] } } }, "名簿の空の行は読み飛ばす");
  no("bundle", { roster: { TMA: { players: [{ no: 0 }] } } }, "名簿の背番号");
  no("bundle", { frame: { p: [5] } }, "フレームの選手の形");
  yes("bundle", { frame: { v: 1, t: 1, p: [["TMA", 9, 1, 2], []], b: null, r: [] } }, "フレームの合わない選手は読み飛ばす");
  no("bundle", { match: 5 }, "試合 ID が文字列でない");
  no("bundle", { live: "x" }, "ライブの記録の形");
  // ?scenario=
  for (const k of ["s", "g"]) no("scenario", { [k]: { TMA: ["x"] } }, k);
  for (const k of ["q", "eb", "rg"]) no("scenario", { [k]: ["x"] }, k);
  no("scenario", { rg: [["A B", 1]] }, "減点のチーム");
  yes("scenario", { l: "x", s: { TMA: [[100, 9, 14]] }, eb: [[1, 2, 3]], rg: [["TMA", 100]], h: { team: "TMA" } }, "シナリオ");
  // PK 戦の文書
  no("shootout", shootDoc((o) => { o.kind = "rpdx-bundle"; }), "種類");
  no("shootout", shootDoc((o) => { o.teams.TMA = "x"; }), "チームの形");
  no("shootout", shootDoc((o) => { o.teams.TMA.squad = ["x"]; }), "選手の形");
  no("shootout", shootDoc((o) => { delete o.kicks[0].scored; }), "PK 戦の成否は必須");
  no("shootout", shootDoc((o) => { delete o.kicks; }), "kicks が無い");
  // 同じ入れ物を何度も指す文書（読み込みでは作れないが、呼び出し側が渡しうる）
  const shared = { name: "x" };
  yes("bundle", { overrides: { nameOverrides: { TMA: { 9: shared, 10: shared } } } }, "同じ入れ物");
  // 読むと例外になる値も、例外にせず断る
  const trap = G.template();
  Object.defineProperty(trap.home, "squad", { get() { throw new Error("x"); }, enumerable: true });
  assert.deepEqual(I.matchCfg(trap), { ok: false, errors: ["入力の形を確かめられませんでした"] });
  assert.equal(I.name(5).ok, false);
});

test("確認の部品が読み込まれていないときも、外から来たものは通さない", () => {
  const saved = RPDX.inputs;
  const m = G.templateMatch();
  const b = SCN.serializeBundle(m, E.actualScenario(m), null);
  const o = L.toObj(L.create(G.template()));
  const sh = JSON.stringify(shootDoc(() => {}));
  delete RPDX.inputs;
  try {
    assert.throws(() => G.createMatch(G.template()), (e) => e.message.startsWith(PREFIX));
    assert.ok(SCN.parseBundle(m, b).error.startsWith(PREFIX));
    assert.throws(() => SCN.parse(m, "{}"), (e) => e.message.startsWith(PREFIX));
    assert.equal(L.fromObj(o, 1), null);
    assert.ok(SCN.parseShootout(sh).error.startsWith(PREFIX));
    assert.equal(G.editEntry(m, "TMA", 3, { name: "x" }).ok, false);
  } finally { RPDX.inputs = saved; }
  assert.equal(G.editEntry(m, "TMA", 3, { name: "   " }).ok, true, "空白だけの名前は従来どおり変えない");
});

test("形の確認はエンジンを呼ばない", () => {
  const m = G.templateMatch();
  const s = L.withPk(L.withEvent(L.create(G.template()), { t: 5, type: "goal", team: "TMA" }), { team: "TMA", cell: 1, scored: true });
  const docs = {
    matchCfg: G.template(),
    bundle: JSON.parse(SCN.serializeBundle(m, E.actualScenario(m), E.editFrameAt(m, E.actualScenario(m), 600), { live: s })),
    scenario: JSON.parse(SCN.serialize(S.fromActual(m, "x"))),
    live: L.toObj(s),
    shootout: JSON.parse(SCN.serializeShootout(s, L.matchOf(s))),
  };
  const real = RPDX.engine;
  RPDX.engine = new Proxy({}, { get() { throw new Error("エンジンが呼ばれた"); } });
  try {
    for (const [k, d] of Object.entries(docs)) assert.ok(I[k](d).ok, k);
    assert.ok(I.pkEntry(docs.shootout).ok);
  } finally { RPDX.engine = real; }
});

/* ================= エンジンの 5 つの入口 ================= */

test("入口: 試合定義（createMatch）は形が合わなければ例外にする（URL の試合定義・貼り付け・端末内の保存）", () => {
  const bad = withCfg((c) => { c.home.color = "red"; });
  assert.throws(() => G.createMatch(bad), (e) => e.message.startsWith(PREFIX) && /home\.color/.test(e.message));
  assert.throws(() => G.createMatch(withCfg((c) => { c.away.code = "A B"; })), (e) => e.message.startsWith(PREFIX));
  assert.throws(() => G.createMatch(null), (e) => e.message.startsWith(PREFIX));
  assert.doesNotThrow(() => G.createMatch(G.template()));
  // ライブの試合も同じ入口を通る
  const s = L.withCfg(L.create(G.template()), bad);
  assert.throws(() => L.matchOf(s), (e) => e.message.startsWith(PREFIX));
});

test("入口: ?scenario= の文字列（scenlib.parse）は形が合わなければ例外、規則の検証は従来どおり validation", () => {
  const m = G.templateMatch();
  assert.throws(() => SCN.parse(m, JSON.stringify({ s: { TMA: [[100, 0, 14]] } })), (e) => e.message.startsWith(PREFIX));
  assert.throws(() => SCN.parse(m, { g: { TMA: [[100, 5, "yellow"]] } }), (e) => e.message.startsWith(PREFIX));
  assert.throws(() => SCN.parse(m, "{ 壊れた"), SyntaxError, "壊れた JSON は従来どおり");
  const r = SCN.parse(m, { s: { TMA: [[100, 2, 3]] } });                // 形は合うが規則に合わない
  assert.equal(r.validation.ok, false);
  const r2 = SCN.parse(m, { g: { ZZZ: [[100, 5]] } });                  // いまの試合にないチーム
  assert.equal(r2.validation.ok, false);
  assert.ok(r2.validation.errors.some((x) => x.includes("未知チーム")));
});

test("入口: バンドル（parseBundle）は形が合わなければ何も反映せずに { error } を返す", () => {
  const m = G.templateMatch();
  const before = JSON.stringify(m);
  const ok = JSON.parse(SCN.serializeBundle(m, E.actualScenario(m), null));
  for (const mut of [
    (o) => { o.customMatch.home.color = "red"; },
    (o) => { o.overrides.subs = { TMA: [[100, 9, 0]] }; },
    (o) => { o.live = { cfg: G.template(), pk: [{ team: "TMA", cell: 12, scored: true }] }; },
    (o) => { o.overrides.nameOverrides = { TMA: { 9: { name: "a\u0001" } } }; },
  ]) {
    const o = clone(ok); mut(o);
    const r = SCN.parseBundle(m, JSON.stringify(o));
    assert.ok(r.error && r.error.startsWith(PREFIX), r.error);
    assert.equal(r.scenario, undefined, "途中まで反映しない");
  }
  assert.equal(JSON.stringify(m), before, "試合は変わらない");
  assert.ok(!SCN.parseBundle(m, JSON.stringify(ok)).error);
});

test("入口: ライブの記録（fromObj）は形が合わなければ従来どおり null を返す", () => {
  const o = L.toObj(L.withEvent(L.create(G.template()), { t: 1, type: "goal", team: "TMA" }));
  assert.ok(L.fromObj(o, 1));
  const bad = clone(o); bad.events[0].type = "toString";
  assert.equal(L.fromObj(bad, 1), null);
  const bad2 = clone(o); bad2.cfg.home.code = "";
  assert.equal(L.fromObj(bad2, 1), null);
  assert.ok(I.live(bad).errors.some((x) => x.includes("events[0].type")), "理由は RPDX.inputs.live で分かる");
});

test("入口: PK 戦の文書（parseShootout）は従来の確認のあとで形を確かめ、{ error } を返す", () => {
  const doc = shootDoc(() => {});
  assert.ok(SCN.parseShootout(JSON.stringify(doc)).shootout);
  const bad = clone(doc); bad.kicks[0].approach = "S";
  assert.ok(SCN.parseShootout(bad).error.startsWith(PREFIX));
  const bad2 = clone(doc); bad2.teams.TMA.name = "x".repeat(101);
  assert.ok(SCN.parseShootout(bad2).error.startsWith(PREFIX));
  assert.match(SCN.parseShootout('{"kind":"rpdx-shootout"}').error, /kicks がありません/, "従来の知らせはそのまま");
});

test("入口は形の確認を先に行い、断った文書でエンジンの控えを作らない（同じ試合 ID のいまの試合に候補の値が返らない）", () => {
  const clearAll = () => { for (const k of Object.keys(RPDX)) if (RPDX[k] && typeof RPDX[k].clearCaches === "function") RPDX[k].clearCaches(); };
  const A = G.templateMatch();
  const cfgB = writtenCfg();
  cfgB.home.formation = "442"; delete cfgB.home.xi;
  cfgB.home.squad.forEach((p) => { p.attrs = { pac: 20, sta: 20, def: 20, att: 20, tec: 20, aer: 20 }; });
  const B = G.createMatch(cfgB);
  assert.equal(B.meta.id, A.meta.id, "テンプレートから作った試合は同じ試合 ID");
  const pos = (m) => JSON.stringify(E.stateAt(m, E.actualScenario(m), 1200).players.map((p) => [p.no, p.x, p.y]));
  clearAll();
  const ref = pos(A);
  const doc = JSON.parse(SCN.serializeBundle(B, E.actualScenario(B), E.editFrameAt(B, E.actualScenario(B), 1200)));
  doc.label = "a\u0001b";                                   // 形だけが合わない（フレームの読み込みはエンジンで位置を計算する）
  clearAll();
  assert.match(SCN.parseBundle(B, doc).error, /^入力の形が正しくありません/);
  assert.equal(pos(A), ref, "断ったあとも、いまの試合の値が候補の値にならない");
  // 断る文書では、どの入口もエンジンに触れない（文書は先に作っておく）
  const badCfg = withCfg((c) => { c.home.name = "a\u0001"; });
  const badLive = liveDoc((o) => { o.events = [{ t: 1, type: "goal", team: "TMA", label: "a\u0001" }]; });
  const badShoot = JSON.stringify(shootDoc((o) => { o.label = "a\u0001"; }));
  const real = RPDX.engine;
  RPDX.engine = new Proxy({}, { get() { throw new Error("エンジンが呼ばれた"); } });
  try {
    assert.match(SCN.parseBundle(B, doc).error, /^入力の形が正しくありません/);
    assert.throws(() => SCN.parse(A, JSON.stringify({ l: "a\u0001" })), /^Error: 入力の形が正しくありません/);
    assert.throws(() => G.createMatch(badCfg), /^Error: 入力の形が正しくありません/);
    assert.equal(L.fromObj(badLive, 5), null);
    assert.match(SCN.parseShootout(badShoot).error, /入力の形が正しくありません/);
  } finally { RPDX.engine = real; }
  clearAll();
});

test("名簿の編集も読み込みと同じ名前の規則で確かめる（書き出したものを断らないため）", () => {
  const m = G.templateMatch();
  const p = m.teams.TMA.squad[5];
  const before = JSON.stringify(p);
  assert.equal(G.editEntry(m, "TMA", p.no, { name: "あ".repeat(101) }).ok, false);
  assert.equal(G.editEntry(m, "TMA", p.no, { name: "a\u0007b" }).ok, false);
  assert.equal(JSON.stringify(p), before, "断ったときは何も変えない");
  assert.ok(G.editEntry(m, "TMA", p.no, { name: "O'Neil & <b>" }).ok);
  const b = SCN.serializeBundle(m, E.actualScenario(m), null);
  assert.ok(I.bundle(JSON.parse(b)).ok);
  assert.equal(G.editEntry(m, "constructor", 1, { name: "x" }).ok, false, "チームは試合が持つ記号だけ");
  assert.equal(I.name("x".repeat(100)).ok, true);
  assert.equal(I.name(null).ok, false);
});

/* ================= アプリが書き出したものを断らない ================= */

const writerOutputs = () => {
  const out = [];                       // [名前, 種類, 文書]
  const T0 = 1_000_000;
  const push = (n, kind, doc) => out.push([n, kind, typeof doc === "string" ? JSON.parse(doc) : doc]);
  const states = [];
  let s = L.create(G.template());
  states.push(["開始前", s]);
  s = L.withClock(s, "start", T0);
  states.push(["開始直後", s]);
  // withEvent: 省ける項目を省いた形・空の形
  s = L.withEvent(s, { t: 10, type: "halftime" });
  s = L.withEvent(s, { t: 20, type: "goal", team: "TMA" });
  s = L.withEvent(s, { t: 30, type: "goal", team: "TMA", no: null, assist: null, label: "", detail: "" });
  s = L.withEvent(s, { t: 40, type: "shot", team: "TMB", no: 9, assist: 10, label: "🎯 シュート", min: "" });
  for (const [type, label] of [["corner", "🚩 CK"], ["yellow", "🟨 警告"], ["red", "🟥 退場"], ["save", "セーブ"], ["foul", "ファウル"]])
    s = L.withEvent(s, { t: 50, type, team: "TMB", label });
  states.push(["出来事", s]);
  // withPenalty: 必須だけ・空をすべて・すべて
  s = L.withPenalty(s, { t: 60, team: "TMA", scored: true });
  s = L.withPenalty(s, { t: 61, team: "TMB", scored: false, kicker: null, gk: null, approach: null, gkMove: null, cell: null,
    approachAt: null, gkMoveAt: null, kickAt: null });
  s = L.withPenalty(s, { t: 62, team: "TMA", scored: true, kicker: 9, gk: 1, approach: "R", gkMove: "S", cell: 8,
    approachAt: 1, gkMoveAt: 2, kickAt: 3 });
  states.push(["試合中の PK", s]);
  // withSub
  s = L.withSub(s, { t: 70, team: "TMB", out: 7, in: 15 });
  states.push(["交代", s]);
  // withPk: 必須だけ・空をすべて（画面は GK を選ばないと null を入れる）・すべて
  s = L.withPk(s, { team: "TMA", cell: 0, scored: true });
  s = L.withPk(s, { team: "TMB", cell: 4, scored: false, kicker: null, gk: null, approach: null, gkMove: null,
    approachAt: null, gkMoveAt: null, kickAt: null });
  s = L.withPk(s, { team: "TMA", cell: 6, scored: true, kicker: 10, gk: 1, approach: "C", gkMove: "L", approachAt: 5, gkMoveAt: 6, kickAt: 7 });
  s = L.withPkOrder(s, "TMA", []);
  s = L.withPkOrder(s, "TMB", [9, 10]);
  states.push(["PK 戦と順番", s]);
  // 延長とピリオドの印
  const ext = G.template(); ext.extra = true;
  let x = L.withCfg(s, ext);
  const mx = L.matchOf(x);
  let wall = T0 + 10_000;
  for (const k of ["h1", "h2", "h3"]) {
    wall += 10_000;
    x = L.withClock(x, "sync", wall, mx.time[k].end - 1);
    x = L.startSecondHalf(L.atHalfBreak(x, mx, wall + 1500), mx, wall + 3000);
  }
  x = L.withClock(x, "pause", wall + 9000);
  states.push(["延長", x]);
  // 日本語の名前へ変えたライブ（画面の名前変更と同じ記号の作り方）
  const ren = clone(x.cfg);
  for (const [side, name] of [["home", "県立南高校"], ["away", "北高校"]]) {
    ren[side].name = name; ren[side].nameEn = name;
    ren[side].code = (name.replace(/[^A-Za-z0-9ぁ-んァ-ヶ一-龠]/g, "").slice(0, 3) || ren[side].code).toUpperCase();
  }
  states.push(["日本語名", L.withCfg(x, ren)]);
  for (const [n, st] of states) {
    const m = L.matchOf(st);
    push(`live.toObj ${n}`, "live", L.toObj(st));
    push(`ライブの自動保存 ${n}`, "bundle", SCN.serializeBundle(m, E.actualScenario(m), null, { live: st }));
    push(`PK 戦の文書 ${n}`, "shootout", SCN.serializeShootout(st, m));
    push(`PK 戦の文書（名前つき） ${n}`, "shootout", SCN.serializeShootout(st, m, "県大会 決勝"));
    push(`PK 戦の文書（名前が空） ${n}`, "shootout", SCN.serializeShootout(st, m, ""));
    push(`ライブの名簿 ${n}`, "matchCfg", st.cfg);
  }
  // scenlib の書き出し 3 種（収録試合とテンプレート、空のシナリオと上書きのあるシナリオ、フレームあり・なし）
  for (const m of [...Object.values(MATCHES), G.templateMatch()]) {
    const [a, b] = E.teamKeys(m);
    const empty = S.fromActual(m, "");
    let sc = S.fork(m, empty, "上書き");
    sc = S.withShockGoal(m, sc, { t: 2000, team: a, kind: "manual" }).scenario;
    sc = S.withTweak(m, sc, b, Object.keys(m.teams[b].phases[0].assign)[2], 0.02, 0.03).scenario;
    sc = S.withFormation(m, sc, a, 30, "4231").scenario;
    sc = S.withOutage(m, sc, b, { t: 3000, no: Object.values(m.teams[b].phases[0].assign)[4], reshape: "10_432" }).scenario;
    sc.attrOverrides = { [a]: { [m.teams[a].squad[3].no]: { pac: 77 } } };
    sc.nameOverrides = { [b]: { [m.teams[b].squad[2].no]: { name: "O'Neil", ja: "A&B", label: "" } } };
    const fr = E.editFrameAt(m, sc, 900);
    for (const [n, x2] of [["空", empty], ["実試合", E.actualScenario(m)], ["上書き", sc]]) {
      push(`serialize ${m.meta.id} ${n}`, "scenario", SCN.serialize(x2));
      push(`serializeBundle ${m.meta.id} ${n}`, "bundle", SCN.serializeBundle(m, x2, null));
      push(`serializeBundle ${m.meta.id} ${n} フレーム`, "bundle", SCN.serializeBundle(m, x2, fr));
    }
    const cm = JSON.parse(SCN.serializeBundle(m, empty, null)).customMatch;
    if (cm) push(`customMatch ${m.meta.id}`, "matchCfg", cm);
  }
  push("テンプレート", "matchCfg", G.template());
  // 名簿の編集を通した試合（名前の上限ちょうど・記号を含む名前）
  const me = G.templateMatch();
  G.editEntry(me, "TMA", 4, { name: "\u{1F600}".repeat(100) });
  G.editEntry(me, "TMB", 5, { name: "He said \"x\" <b> & 'y'" });
  push("名簿の編集のあと", "bundle", SCN.serializeBundle(me, E.actualScenario(me), null));
  return out;
};

test("アプリが書き出したもの（書く側の関数から作った、省いた形・空の形を含む）を 1 件も断らない", () => {
  const outs = writerOutputs();
  assert.ok(outs.length > 60, `見本 ${outs.length} 件`);
  const refused = [];
  for (const [n, kind, doc] of outs) {
    const r = I[kind](doc);
    if (!r.ok) refused.push(`${n}: ${r.errors.join(" / ")}`);
    if (kind === "shootout" && !I.pkEntry(doc).ok) refused.push(`${n}（蓄積の 1 件として）`);
  }
  assert.deepEqual(refused, []);
  // エンジンの入口も同じように通す
  const m = G.templateMatch();
  for (const [n, kind, doc] of outs) {
    const text = JSON.stringify(doc);
    if (kind === "matchCfg") assert.doesNotThrow(() => G.createMatch(clone(doc)), n);
    if (kind === "live") assert.ok(L.fromObj(clone(doc), 1), n);
    if (kind === "shootout") assert.ok(!SCN.parseShootout(text).error, n);
    if (kind === "bundle") {
      const target = doc.customMatch ? G.createMatch(doc.customMatch) : (MATCHES[doc.match] || m);
      assert.ok(!SCN.parseBundle(target, text).error, n);
    }
    if (kind === "scenario") assert.doesNotThrow(() => SCN.parse(m, text), n);
  }
});

/* ================= 共通の入れ物 ================= */

test("特殊な名前の記号でも共通の入れ物が変わらない", () => {
  const NAMES = ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf", "prototype"];
  const q = JSON.stringify;
  const protoNames = () => [Object.prototype, Array.prototype, Function.prototype].map((p) => Object.getOwnPropertyNames(p).sort().join()).join("|");
  const before = protoNames(), matchesBefore = Object.keys(MATCHES).join();
  const tpl = G.templateMatch();

  // 1) 入口の確認は、こうした名前を記号として通さない
  for (const k of NAMES) {
    assert.equal(okCfg(withCfg((c) => { c.home.code = k; })), false, k);
    assert.equal(I.bundle(JSON.parse(`{"overrides":{"outages":{${q(k)}:[]}}}`)).ok, false, k);
    assert.equal(I.scenario(JSON.parse(`{"u":{${q(k)}:{"phases":[]}}}`)).ok, false, k);
    assert.equal(I.live(JSON.parse(`{"cfg":${q(G.template())},"pkOrder":{${q(k)}:[1]}}`)).ok, false, k);
  }

  // 2) 入口の確認を外しても、受け皿と記号の引き方だけで守られる（守りを 1 つずつ確かめる）
  withoutInputCheck(() => {
    for (const k of NAMES) {
      const text = `{"overrides":{"subs":{${q(k)}:[[100,9,14]]},"lineup":{${q(k)}:{"phases":[]}},"tweaks":{${q(k)}:{"GK":{"dx":0.1}}},` +
        `"attrOverrides":{${q(k)}:{"1":{"pac":50}},"TMA":{"2":{"pac":61}}},"nameOverrides":{${q(k)}:{"1":{"name":"x"}},"TMB":{"3":{"name":"y"}}},` +
        `"outages":{${q(k)}:[{"t":100,"no":5}],"TMB":[{"t":3000,"no":5}]}}}`;
      const r = SCN.parseBundle(tpl, text);
      assert.ok(!r.error, k);
      for (const [label, box] of [["attrOverrides", r.scenario.attrOverrides], ["nameOverrides", r.scenario.nameOverrides], ["outages", r.scenario.outages]]) {
        assert.equal(Object.getPrototypeOf(box), null, `${label} の受け皿は原型を持たない（${k}）`);
        assert.deepEqual(Object.keys(box).filter((x) => !["TMA", "TMB"].includes(x)), [], `${label}（${k}）`);
      }
      for (const box of [r.scenario.lineup, r.scenario.tweaks, r.scenario.subs]) {
        if (!box) continue;
        assert.equal(Object.getPrototypeOf(box), Object.prototype, `原型が入れ替わらない（${k}）`);
        assert.deepEqual(Object.keys(box).filter((x) => !["TMA", "TMB"].includes(x)), [], k);
      }
      const p = SCN.parse(tpl, `{"g":{${q(k)}:[[100,5]]},"u":{${q(k)}:{"phases":[]}},"q":[[100,${q(k)},"manual"]],"rg":[[${q(k)},100]]}`);
      assert.equal(p.validation.ok, false, `いまの試合にない記号は検証で断る（${k}）`);
      assert.equal(Object.getPrototypeOf(p.scenario.outages), null);
      assert.deepEqual(Object.keys(p.scenario.outages), []);
      assert.equal(p.scenario.lineup && Object.keys(p.scenario.lineup).length, 0);
      assert.deepEqual(p.scenario.shockGoals, []);
    }
  });

  // 3) 書く側の関数はチームの記号を確かめないので、ライブの世界づくりと集計は記号を自分の持ち物だけで引く
  for (const k of NAMES) {
    let s = L.withClock(L.create(G.template()), "start", 1);
    s = L.withEvent(s, { t: 100, type: "goal", team: k });
    s = L.withEvent(s, { t: 200, type: "shot", team: k });
    s = L.withPenalty(s, { t: 300, team: k, scored: true, cell: 1 });
    s = L.withSub(s, { t: 400, team: k, out: 9, in: 14 });
    s = L.withPk(s, { team: k, cell: 2, scored: true });
    const m = L.matchOf(s);
    assert.deepEqual(Object.keys(m.meta.score), m.teamOrder, `スコアの入れ物（${k}）`);
    assert.deepEqual(Object.keys(m.subsActual), m.teamOrder, `交代の入れ物（${k}）`);
    assert.ok(m.ballAnchors.every((a) => Number.isFinite(a.x) && Number.isFinite(a.y)), `ボールの位置（${k}）`);
    const st = L.pkStanding(s, m.teamOrder);
    assert.equal(typeof st.taken[k], k === "__proto__" ? "object" : "number", `PK の本数（${k}）`);
    const res = L.pkResult(s, m.teamOrder);
    assert.ok(res.taken[k] === undefined || typeof res.taken[k] === "number" || k === "__proto__", k);
    const doc = { kind: "rpdx-shootout", teams: {}, kicks: [{ team: k, kicker: 9, cell: 2, scored: true }] };
    const rows = L.pkAccumulate([doc]);
    assert.equal(rows[0].team, k, `チーム名は記号のまま（${k}）`);
    assert.equal(L.pkPlanned({ pkOrder: {} }, k, 1), null, k);
  }
  withoutInputCheck(() => {
    for (const k of NAMES) {
      const c = G.template(); c.events = [{ t: 10, type: "goal", team: k }];
      assert.doesNotThrow(() => G.createMatch(c), k);
    }
    assert.equal(G.editEntry(G.templateMatch(), "toString", 1, { name: "x" }).ok, false);
  });

  assert.equal(protoNames(), before, "Object・Array・Function の原型に項目が増えていない");
  assert.equal(({}).constructor, Object);
  assert.equal(Object.keys(MATCHES).join(), matchesBefore, "試合の一覧が変わらない");
});

/* ================= PK の蓄積 ================= */

test("PK の蓄積: 合わない記録は表示からだけ除き、足すときは元の文字列を 1 バイトも変えない", () => {
  const good = shootDoc(() => {});
  const good2 = shootDoc((o) => { o.label = "2 回目"; });
  const odd = { kind: "rpdx-shootout", kicks: [{ team: "A B", cell: 0, scored: true }] };     // 記号の形でない
  const future = { kind: "rpdx-shootout-v2", rows: [1, 2] };                                // 将来の形
  // いまの版が書く形（JSON.stringify の詰めた形）と、手で整えた形の両方
  const compact = JSON.stringify([good, odd, future]);
  const spaced = "[\n  " + JSON.stringify(good, null, 1) + " ,\n  " + JSON.stringify(odd) + ",\n" + JSON.stringify(future) + "\n]\n";
  for (const raw of [compact, spaced]) {
    const v = SCN.pkStoreView(raw);
    assert.equal(v.entries.length, 1, "表示するのは合う記録だけ");
    assert.equal(v.rejected, 2, "除いた件数を知らせる");
    assert.equal(v.notArray, false); assert.equal(v.parseError, false);
    assert.deepEqual(v.entries[0], good);
    const next = SCN.pkStoreAppend(raw, good2);
    const end = raw.lastIndexOf("]");
    assert.equal(next.slice(0, end), raw.slice(0, end), "それまでのバイト列は 1 バイトも変えない");
    assert.equal(next.slice(next.length - (raw.length - end)), raw.slice(end), "閉じ括弧より後ろもそのまま");
    const back = JSON.parse(next);
    assert.equal(back.length, 4);
    assert.deepEqual(back[1], odd, "除いた記録も残る");
    assert.deepEqual(back[2], future);
    assert.deepEqual(back[3], good2);
    assert.equal(SCN.pkStoreView(next).entries.length, 2);
  }
  // いまの版が書いた蓄積に足すと、いまの版と同じ書き方になる
  assert.equal(SCN.pkStoreAppend(JSON.stringify([good]), good2), JSON.stringify([good, good2]));
  assert.equal(SCN.pkStoreAppend("[]", good), JSON.stringify([good]));
  // 空なら新しい配列を作る
  for (const empty of [null, ""]) {
    assert.equal(SCN.pkStoreAppend(empty, good), JSON.stringify([good]));
    assert.deepEqual(SCN.pkStoreView(empty), { entries: [], rejected: 0, notArray: false, parseError: false });
  }
  // 書き出しの文字列（整形つき）を渡しても、詰めた形で足す
  const sh = SCN.serializeShootout(L.withPk(L.create(G.template()), { team: "TMB", cell: 3, scored: false }), G.templateMatch());
  assert.equal(SCN.pkStoreAppend("[]", sh), "[" + JSON.stringify(JSON.parse(sh)) + "]");
  // 配列でない・読めないときは書き込みを断る（上書きしない）
  for (const raw of ['{"a":1}', "null", "42", '"x"', "[1,", "これは JSON ではない", 5]) {
    assert.equal(SCN.pkStoreAppend(raw, good), null, raw);
  }
  assert.deepEqual(SCN.pkStoreView('{"a":1}'), { entries: [], rejected: 0, notArray: true, parseError: false });
  assert.deepEqual(SCN.pkStoreView("[1,"), { entries: [], rejected: 0, notArray: false, parseError: true });
  assert.equal(SCN.pkStoreAppend("[]", undefined), null, "足すものが無ければ断る");
  assert.equal(SCN.pkStoreAppend("[]", "{ 壊れた"), null, "足すものが読めなければ断る");
  // 集計は表示に残した記録だけで行える
  const rows = L.pkAccumulate(SCN.pkStoreView(compact).entries);
  assert.equal(rows.reduce((a, r) => a + r.total, 0), good.kicks.length);
});

test("ライブの記録の保存時刻は有限の数（無しを許す）で、復元した時計の時刻が数になる", () => {
  const s0 = RPDX.live.withClock(RPDX.live.create(RPDX.generic.template()), "start", 1_700_000_000_000);
  const obj = RPDX.live.toObj(s0);
  obj.savedAt = 1_700_000_060_000;
  assert.equal(RPDX.inputs.live(obj).ok, true);
  const back = RPDX.live.fromObj(obj, 1_700_000_100_000);
  assert.ok(Number.isFinite(RPDX.live.tAt(back, 1_700_000_100_000)), "数の保存時刻なら時刻は数");
  delete obj.savedAt;
  assert.equal(RPDX.inputs.live(obj).ok, true, "無しは通す（いまの時刻を使う）");
  for (const bad of ["12:00", "", true, {}, []]) {
    const o = { ...obj, savedAt: bad };
    assert.equal(RPDX.inputs.live(o).ok, false, JSON.stringify(bad));
    assert.equal(RPDX.live.fromObj(o), null, "形が合わなければ戻さない");
  }
});

/* ================= #314 陣形の数（1 チーム 200 個まで） ================= */
// 見本は、数を字で書いて自分で並べる（上限の値も、陣形を足す関数も使わない。調べる物で見本を作らないため）
const rowsOf = (m, k, n) => {
  const p = m.teams[k].phases[0], last = E.playedRange(m).t1 - 60;
  return Array.from({ length: n }, (_, i) => ({ from: i ? (last * i) / n : 0, shape: p.shape, assign: { ...p.assign } }));
};
const withRows = (m, counts) => {
  const sc = S.fromActual(m, "陣形の数");
  sc.lineup = Object.fromEntries(Object.entries(counts).map(([k, n]) => [k, { phases: rowsOf(m, k, n) }]));
  return sc;
};
const FORMS = [
  ["まとめた形", "bundle", (m, sc) => JSON.parse(SCN.serializeBundle(m, sc, null)), (m, doc) => SCN.parseBundle(m, JSON.stringify(doc)), (doc) => doc.overrides.lineup, "overrides.lineup"],
  ["短い形", "scenario", (m, sc) => JSON.parse(SCN.serialize(sc)), (m, doc) => SCN.parse(m, JSON.stringify(doc)), (doc) => doc.u, "u"],
];
// 読んだ物の中身（id は作った順の番号なので除く）
const readBare = (r) => JSON.stringify({ error: r.error, scenario: r.scenario && { ...r.scenario, id: null }, validation: r.validation, frame: r.frame });

test("陣形の数は 1 チーム 200 個まで: 超える文書は、どちらの形・どちらのチームでも、数の入った訳 1 つで断る", () => {
  const m = G.templateMatch();
  for (const [name, kind, write, read, lineupOf, place] of FORMS) for (const k of ["TMA", "TMB"]) {
    const doc = write(m, withRows(m, { [k]: 201 })), why = (n) => `${place}.${k}.phases: 陣形の数が多すぎます（${n} 個。1 チーム 200 個まで）`;
    assert.equal(lineupOf(doc)[k].phases.length, 201, "見本の数");
    assert.deepEqual(I[kind](doc), { ok: false, errors: [why(201)] }, `${name} ${k}`);
    let got; try { got = read(m, doc).error; } catch (e) { got = e.message; }
    assert.equal(got, PREFIX + why(201), `${name} ${k}: 読み込みの入口`);
    // 中身が全部壊れていても、数の訳 1 つだけ
    lineupOf(doc)[k].phases = Array.from({ length: 350 }, () => 0);
    assert.deepEqual(I[kind](doc), { ok: false, errors: [why(350)] }, `${name} ${k}: 中身の壊れた物`);
  }
});

test("陣形の数がちょうど 200 個の文書は、確認を外したときと同じ仮定になり、書き出してもう 1 度開ける（両チームとも 200 個でも）", () => {
  const m = G.templateMatch(), t1 = E.playedRange(m).t1;
  for (const [name, , write, read] of FORMS) for (const counts of [{ TMA: 200 }, { TMA: 200, TMB: 200 }]) {
    const what = `${name} ${JSON.stringify(counts)}`, doc = write(m, withRows(m, counts));
    let r; assert.doesNotThrow(() => { r = read(m, doc); }, what);
    assert.ok(!r.error && r.validation.ok, `${what}: ${r.error}`);
    const free = withoutInputCheck(() => read(m, doc));
    assert.equal(readBare(r), readBare(free), `${what}: 仮定の中身`);
    for (const k of Object.keys(counts)) assert.equal(r.scenario.lineup[k].phases.length, 200, what);
    const places = (sc) => { E.clearCaches(); return JSON.stringify(Array.from({ length: 8 }, (_, i) => E.teamKeys(m).map((k) => E.rosterAt(m, sc, k, (t1 * (i + 0.5)) / 8)))); };
    assert.equal(places(r.scenario), places(free.scenario), `${what}: 8 つの時刻の並び`);
    const again = read(m, write(m, r.scenario));
    assert.ok(!again.error && again.validation.ok, `${what}: もう 1 度`);
    assert.equal(JSON.stringify(again.scenario.lineup), JSON.stringify(r.scenario.lineup), `${what}: もう 1 度の中身`);
  }
});

test("陣形の数の上限より少ない物は変わらない（収録した試合・ひな形・書き出しの見本・相手への案の読み戻しが、確認を外したときと同じ）", () => {
  const T = G.templateMatch(), seen = [];
  const both = (name, read) => { assert.equal(readBare(read()), readBare(withoutInputCheck(read)), name); seen.push(name); };
  for (const [name, kind, doc] of writerOutputs()) {
    const text = JSON.stringify(doc);
    if (kind === "scenario") { const m = Object.values(MATCHES).find((x) => name.includes(x.meta.id)) ?? T; both(name, () => SCN.parse(m, text)); }
    if (kind === "bundle") { const m = doc.customMatch ? G.createMatch(doc.customMatch) : MATCHES[doc.match] ?? T; both(name, () => SCN.parseBundle(m, text)); }
  }
  for (const m of [...Object.values(MATCHES), T]) for (const k of E.teamKeys(m)) for (const p of RPDX.opponent.counterPlans(m, k)) for (const [form, , write, read] of FORMS) {
    const doc = write(m, p.scenario); both(`相手への案 ${m.meta.id} ${k} ${p.id} ${form}`, () => read(m, doc));
  }
  assert.ok(seen.length > 60 && seen.some((x) => x.startsWith("相手への案")), `見本 ${seen.length} 件`);
});
