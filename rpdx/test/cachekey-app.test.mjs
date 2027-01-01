// #216 画面の側の控えと、使っているシナリオの書き換え。
// 画面の部品はブラウザーの中でしか動かないので、2 通りで見る:
//   (1) 文字として調べる — 直接書く行・控えの鍵が、決めた形から増えたら落ちる
//   (2) 必要な定義だけを取り出し、偽の画面・偽の時計・偽の曲線計算で動かす
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";
import { RPDX, MATCH, MATCHES, SRC_ORDER } from "./load.mjs";

const { engine: E, danger: D, subs: S, generic: G } = RPDX;
const appDir = join(dirname(fileURLToPath(import.meta.url)), "..", "app"), srcDir = join(appDir, "..", "src");
// 何も計算していない、まっさらな世界（cachekey.test.mjs と同じ形）。画面の道を通さずに「正しい値」を作る
const scripts = SRC_ORDER.map((f) => new vm.Script(readFileSync(join(srcDir, f), "utf8"), { filename: join(srcDir, f) }));
const freshWorld = () => {
  const keep = globalThis.RPDX;
  try {
    delete globalThis.RPDX;
    for (const s of scripts) s.runInThisContext();
    assert.notEqual(globalThis.RPDX, keep);
    return globalThis.RPDX;
  } finally { globalThis.RPDX = keep; }
};
const APP = Object.fromEntries(readdirSync(appDir).filter((f) => f.endsWith(".mjs")).map((f) => [f, readFileSync(join(appDir, f), "utf8")]));
const UI = APP["ui.mjs"], R3D = APP["render3d.mjs"];

// 注釈を除いた行（行頭か空白のあとの // から後ろと、/* */ の中を見ない）
const codeLines = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map((l) => l.replace(/(^|\s)\/\/.*$/, "").trim()).filter(Boolean);
const linesOf = (re) => Object.entries(APP).flatMap(([f, s]) => codeLines(s).filter((l) => re.test(l)).map((l) => `${f}: ${l}`));

// 決めた深さの const 定義を、次の同じ深さの文の手前まで取り出す（無ければ null）
const defOf = (src, name, indent = 2) => {
  const pad = " ".repeat(indent), m = new RegExp(`\\n${pad}const ${name} = `).exec(src);
  if (!m) return null;
  const rest = src.slice(m.index + 1), end = rest.slice(1).search(new RegExp(`\\n {0,${indent}}[^\\s}\\])]`));
  return end < 0 ? rest : rest.slice(0, end + 1);
};
const need = (src, name, indent) => { const d = defOf(src, name, indent); assert.ok(d, `${name} の定義がある`); return d; };

/* ------------------------------ 文字として調べる ------------------------------ */

test("#216 画面層: シナリオの中身へ直接書くのは、S.fork で写した next だけ", () => {
  const FIELD = "(?:subs|lineup|tweaks|outages|shockGoals|removeGoals|editAnchors|editFrom|editBall|attrOverrides|nameOverrides|opponentHt|outcome|label|actual)";
  const set = String.raw`(?:=(?![=>])|\?\?=|\|\|=|&&=|[-+*/|&^]=|\+\+|--)`;
  const step = String.raw`(?:\??\.?\[[^\]\n]*\]|\??\.[A-Za-z_$][\w$]*)`;
  const writes = [
    new RegExp(`\\.${FIELD}\\b\\)?${step}*\\s*${set}`),                                                 // x.subs = … ／ x.attrOverrides[team][no] = …
    new RegExp(`\\.${FIELD}\\b\\)?${step}*\\.(?:push|pop|shift|unshift|splice|sort|reverse|fill)\\(`),   // x.subs[k].push(…)
    new RegExp(`[\\w$)\\]](?:\\??\\.?\\[[^\\]\\n]*\\]){2,}\\s*${set}`),                                  // o[team][no] = …
    /\.(?:out|in)\s*=(?![=>])/,                                                                         // 交代の 1 件へ書く
    /\bdelete\s/,
    /\bObject\.assign\((?!\s*\{)/,                                                                      // できている物へまとめて書く（新しい {…} へなら、書き込みではない）
  ];
  // この試験が見るのは、上の形で直接書く行だけ。取り出した入れ物へも書かず、S.fork で写してから書く
  const isWrite = (l) => writes.some((re) => re.test(l));
  // 写した物へ書く行（const next = S.fork(…) の next から始まる代入・削除・Object.assign）と、知らせ済みの印は許す
  const onCopy = (l) => l.split(/;\s*/).filter(isWrite).every((s) => /(?:^|[\s({]|delete )\(?next(?:\.|\?\.|\[)|\bObject\.assign\(\s*next\b/.test(s) && !/\bObject\.assign\((?!\s*(?:\{|next\b))/.test(s) && !/(?:^|[\s({])(?!next\b)[A-Za-z_$][\w$]*(?:\.|\?\.|\[)[^=]*[^=!<>?]=(?![=>])/.test(s));
  const found = codeLines(UI).filter((l) => isWrite(l) && !onCopy(l));
  assert.deepEqual(found, [
    "const dropOutcome = (sc) => { sc.outcome = null; };",    // 使えなくなった結果を外す（直下の項目の置き換えなので、控えの鍵が気づく・#303）
    "sc.subs.JPN = sc.subs.JPN.filter(s => s.out !== 15);",   // 検証用の見本: 作ったばかりで、まだ使っていない
    "pl.scenario.label = pl.label;",                          // 巻き返し案: 選ぶ前の案の題（題は控えの鍵に入らない）
  ], "使っているシナリオへ直接書くと、控えが書き込みに気づけない。const next = S.fork(…) で写してから書き、refreshScenario で置き換える");
  assert.equal(linesOf(/\bconst next = S\.fork\(App\.match, /).length, 4, "写してから書く所（能力値と名前の適用・リセット・左の名簿・微調整の解除）");
  // next へ書く行の手前で、いちばん近い next は、写しである
  const all = codeLines(UI);
  const onOther = all.filter((l, i) => isWrite(l) && onCopy(l) && !/const next = S\.fork\(App\.match, /.test(all.slice(0, i + 1).findLast((x) => /\bnext = /.test(x)) || ""));
  assert.deepEqual(onOther, [], "S.fork で写していない next へ書いている");
  for (const l of ["sc.attrOverrides[t][n] = ov;", "(sc.nameOverrides ??= {})[t] ??= {};", "o[team][newNo] = o[team][oldNo];", "if (s.out === a) s.out = b;", "delete sc.attrOverrides[t][n];", "App.scenario.subs.JPN.push(x);", "sc.tweaks = {};",
    "Object.assign(sc, { attrOverrides: ov });", "Object.assign(sc.attrOverrides, next.attrOverrides);"])
    assert.ok(isWrite(l) && !onCopy(l), `見つけられる: ${l}`);
  for (const l of ["(next.attrOverrides ??= {})[t] ??= {}; next.attrOverrides[t][n] = ov;", "delete next.tweaks[k];", "Object.assign(next, { tweaks: tw });"]) assert.ok(isWrite(l) && onCopy(l), `許す: ${l}`);
  for (const l of ["const subs = sc.subs[k];", "if (sc.outages === x) f();", "App.scenario = next;", "const o = Object.assign({}, sc.subs);"]) assert.ok(!isWrite(l), `書き込みではない: ${l}`);
  // ほかの部品は、シナリオを受け取らない
  assert.deepEqual(linesOf(/\bscenario\b/i).filter((l) => !l.startsWith("ui.mjs")), []);
});

test("#216 画面層: 控えは E.cacheKey か D.curveKeyOf で引く（scenarioKey・物体で引く控えが増えたら落ちる）", () => {
  assert.deepEqual(linesOf(/scenarioKey/), [], "scenarioKey は往復の確認のための短い印。控えには使わない");
  assert.deepEqual(linesOf(/E\.cacheKey\(|curveKeyOf = |D\.curveKeyOf\(/), [
    "ui.mjs: const curveKeyOf = (sc, opts) => D.curveKeyOf(App.match, sc, 8, opts);",
    "ui.mjs: const metKey = () => App.selected && `${E.cacheKey(App.match, isSim() ? App.scenario : null)}|${App.selected.team}|${App.selected.no}`;",
    "ui.mjs: const sig = `${App.t.toFixed(2)}|${E.cacheKey(App.match, sc0)}|` +",
    "ui.mjs: const sk = E.cacheKey(App.match, sc);",
  ], "曲線・選手の欄の代謝・時間軸の印・軌跡の 4 つ");
  assert.deepEqual(linesOf(/new WeakMap/), ["ui.mjs: shownScore: new WeakMap(),", "ui.mjs: outcomeGeom: new WeakMap(),"], "物体で引くのは、前に知らせた点数と、結果に付いた計算のしかたの印だけ（どちらも、計算の控えではない）");
  assert.deepEqual(linesOf(/\.(?:get|set|has)\(\s*(?:sc\d?|scenario|next(?:Sc)?|activeScenario\(\)|App\.scenario|E\.actualScenario\([^)]*\))\s*[,)]/).filter((l) => !/\bApp\.(?:shownScore|outcomeGeom)\./.test(l)), []);
  // 軌跡は、試合の差し替えと名簿の編集でも消す
  for (const fn of ["setMatch", "commitRosterEdit"]) assert.match(need(UI, fn), /\btrailCache\.clear\(\)/, fn);
});

test("#216 画面層: 曲線の計算は、切り替えのときに試合とシナリオを読み直さない", () => {
  const body = codeLines(need(UI, "ensureCurveFor")).join("\n");
  assert.equal((body.match(/App\.match/g) || []).length, 1, "試合を読むのは、始めの 1 回だけ");
  assert.doesNotMatch(body, /App\.scenario|activeScenario\(/);
  const [, param] = /^const ensureCurveFor = \((\w+), opts, cb\) => \{/.exec(body) || [];
  assert.ok(param, "引数の並び");
  const after = body.slice(body.indexOf("const finish ="));
  assert.ok(after.length < body.length && after.includes("setTimeout("), "計算を始める所から後ろ");
  assert.doesNotMatch(after, new RegExp(`\\b${param}\\b`), "渡されたシナリオは、写したあとは使わない");
});

test("#303 画面層: 結果を計算し直すかは outcomeReady だけが決め、仮定を選ぶ所は決めた 6 行だけ", () => {
  assert.deepEqual(linesOf(/\.outcome\b/), [
    "ui.mjs: const outcomeReady = (sc) => !!sc.outcome && App.outcomeGeom.get(sc) === D.isGeomOnly();",
    "ui.mjs: const dropOutcome = (sc) => { sc.outcome = null; };",
    "ui.mjs: const oc = App.scenario.outcome;",                                                             // 結果の欄に出す
    'ui.mjs: if (sc.outcome) for (const r of sc.outcome.removed) pins.push({ t: r.t, kind: "ghost" });',   // 時間軸の印
  ], "結果の有無だけを見て、計算するかを決めない（前の計算のしかたの結果を、使えると思ってしまう）");
  // 仮定を選ぶ所が増えたら、その道が結果を頼むか（「…」で止まらないか）を見て、この一覧も同じコミットで直す
  assert.deepEqual(linesOf(/\bApp\.scenario = /), [
    "ui.mjs: App.scenario = nextSc;",
    "ui.mjs: App.scenario = null; App.editorSel = null;",
    "ui.mjs: if (App.scenario === sc) App.scenario = null;",
    "ui.mjs: App.scenario = null;",
    "ui.mjs: App.scenario = sc;",
    "ui.mjs: App.scenario = restore ? restore.scenario : null; App.scenarios = restore ? restore.scenarios : [];",
  ]);
});

/* ------------------------------ 取り出して動かす ------------------------------ */

const NAMES = ["App", "teamOrder", "activeScenario", "isSim", "forkIfActual", "replaceScenario", "refreshScenario", "outcomeReady", "dropOutcome", "computeOutcome", "resumeOutcome",
  "curveStore", "curveKeyOf", "ensureCurveFor", "activeCurve", "trailCache", "errText", "ATTR_KEYS", "closeInspEdit", "inspEditSame", "canDismissAt", "dismissLabel", "autoShapeLabel", "buildInspEdit", "commitRosterEdit"];
// 偽の画面。曲線の計算は待ち行列に入れ、flush で 1 つずつ終わらせる。結果の点数は score で決める
const bench = (match, { worker = false } = {}) => {
  const els = new Map(), log = [], jobs = [], timers = [], toasts = [], attached = [], sent = [];   // sent = 計算役へ渡した頼み（done で答える）
  const ranges = ["pac", "sta", "def", "att", "tec", "aer"].map((k) => ({ dataset: { attr: k }, value: "70" }));
  const $ = (id) => {
    if (!els.has(id)) els.set(id, { id, value: "", textContent: "", style: {}, classList: { add() {}, remove() {}, toggle() {} }, contains: () => false, replaceChildren() {},
      querySelectorAll: () => (id === "#inspEditForm" ? ranges : []), querySelector: () => null });
    return els.get(id);
  };
  const real = MATCHES[match.meta.id] === match ? match.meta.score : Object.fromEntries(Object.keys(match.teams).map((k) => [k, 0]));
  const st = { score: { ...real } };
  const mark = (name) => (arg) => { log.push({ name, arg, scenario: app.App.scenario }); };
  const env = {
    R: { ...RPDX, data: { ...RPDX.data, MATCH: match } }, E, S, G, F: RPDX.formations, SCN: RPDX.scenlib,
    D: { ...D, curveAsync: (m, sc, o, progress, done) => jobs.push({ m, sc, o, done, geom: o.geomOnly ?? D.isGeomOnly() }) },   // geom = 効く計算のしかた（本物と同じ読み方）
    SIM: { attach: (m, sc) => {
      attached.push(sc);
      const changed = Object.keys(real).some((k) => st.score[k] !== real[k]);
      return (sc.outcome = { sig: changed ? 5 : 0, score: { ...st.score }, actualScore: { ...real }, added: changed ? [{}] : [], removed: [] });
    } },
    $, CSS: { escape: String }, EMPTY: "", markup: () => "", putMarkup: () => {}, document: { activeElement: null },
    toast: (text, kind) => toasts.push(text), workerCurve: (m, sc, o, done) => { if (worker) sent.push(done); return worker; }, liveState: { session: null },
    setTimeout: (f, ms) => { timers.push({ f, ms }); },
    dropEngineCaches: mark("drop"), renderOutcome: (busy) => log.push({ name: busy ? "compute" : "render", scenario: app.App.scenario }),
    ...Object.fromEntries(["buildScenarioChips", "buildSubList", "buildRoster", "drawEditor", "buildStatic", "updateSubSlots", "selectPlayer"].map((k) => [k, mark(k)])),
  };
  const defs = NAMES.filter((n) => defOf(UI, n));
  const app = new Function(...Object.keys(env), `let rosterEdit = null, inspEdit = null;\n${defs.map((n) => defOf(UI, n)).join("\n")}\nreturn { ${defs.join(", ")} };`)(...Object.values(env));
  const step = () => jobs.shift().done([{ t: 0, v: {} }]);
  return { ...app, $, log, jobs, timers, toasts, attached, sent, st, ranges, step, flush: () => { while (jobs.length) step(); }, count: (name) => log.filter((x) => x.name === name).length };
};
// 結果が変わる仮定を 3 つ並べ、真ん中を選んだ状態にして、計算まで終える
const three = (b, match, edit = (x) => x) => {
  const list = ["甲", "乙", "丙"].map((l) => S.fromActual(match, l));
  edit(list[1]);
  b.App.scenarios = list.slice(); b.App.scenario = list[1];
  b.computeOutcome(list[1]); b.flush();
  b.log.length = 0; b.toasts.length = 0; b.attached.length = 0;
  return list;
};
const textOf = (x) => JSON.stringify(x);

test("#216 画面層: 能力値と名前の「適用」「リセット」は、使っている物体へ書かず、写しに置き換えて 1 回だけ計算する", () => {
  const b = bench(MATCH), team = "BRA", no = 7;
  const list = three(b, MATCH), old = list[1], before = textOf(old);
  b.App.selected = { team, no };
  const same = (what) => {
    assert.equal(b.App.scenarios.length, 3, what);
    assert.ok(b.App.scenarios[0] === list[0] && b.App.scenarios[2] === list[2] && b.App.scenarios[1] === b.App.scenario, `${what}: 並びと選択は変わらない`);
    assert.equal(b.App.scenario.label, "乙", `${what}: 題は変わらない`);
    assert.equal(b.count("compute"), 1, `${what}: 計算は 1 回`);
    b.log.length = 0;
  };
  b.buildInspEdit();
  b.$("#edName").value = "甲野";
  b.$("#edApply").onclick();
  b.flush();
  assert.equal(textOf(old), before, "適用: 前の物体は 1 字も変わらない");
  const one = b.App.scenario, oneText = textOf(one);
  assert.notEqual(one, old);
  assert.deepEqual(one.attrOverrides[team][no], { pac: 70, sta: 70, def: 70, att: 70, tec: 70, aer: 70 });
  assert.equal(one.nameOverrides[team][no].ja, "甲野");
  same("適用");
  b.buildInspEdit();   // 「適用」で欄は閉じる。続けるには、開き直す
  b.ranges[1].value = "45"; b.$("#edName").value = "乙野";
  b.$("#edApply").onclick();
  b.flush();
  assert.equal(textOf(one), oneText, "続けて適用: 前の物体は 1 字も変わらない");
  const two = b.App.scenario, twoText = textOf(two);
  assert.deepEqual([two.attrOverrides[team][no].sta, two.nameOverrides[team][no].ja], [45, "乙野"]);
  assert.notEqual(E.cacheKey(MATCH, one), E.cacheKey(MATCH, two), "控えの鍵が分かれる");
  same("続けて適用");
  b.buildInspEdit();
  b.$("#edReset").onclick();
  b.flush();
  assert.equal(textOf(two), twoText, "リセット: 前の物体は 1 字も変わらない");
  assert.equal(b.App.scenario.attrOverrides[team][no], undefined);
  assert.equal(b.App.scenario.nameOverrides[team][no], undefined);
  same("リセット");
  assert.ok(b.attached.every((sc) => sc !== old), "前の物体には結果を付け直さない");
  // 実試合から始めたとき: 仮定が 1 つでき、それが選ばれる。実試合を選んでいるときのリセットは何もしない
  const c = bench(MATCH);
  c.App.selected = { team, no };
  c.buildInspEdit(); c.$("#edReset").onclick();
  assert.deepEqual([c.App.scenario, c.App.scenarios.length, c.count("compute")], [null, 0, 0]);
  c.buildInspEdit();
  c.$("#edApply").onclick(); c.flush();
  assert.ok(c.App.scenarios.length === 1 && c.App.scenarios[0] === c.App.scenario && c.App.scenario.label === "シナリオ 1" && c.count("compute") === 1);
});

test("#216 画面層: 左の名簿の編集は「写す → 書く → 置き換える → 控えを消す → 計算を 1 回」の順", () => {
  const m = G.templateMatch(), team = "TMA", b = bench(m);
  const no = Object.values(m.teams[team].phases[0].assign)[5], inn = m.teams[team].squad.find((p) => !Object.values(m.teams[team].phases[0].assign).includes(p.no)).no;
  const list = three(b, m, (sc) => {
    sc.subs[team] = [{ t: 3000, out: no, in: inn }];
    sc.attrOverrides = { [team]: { [no]: { pac: 60, sta: 60, def: 60, att: 60, tec: 60, aer: 60 } } };
    sc.nameOverrides = { [team]: { [no]: { ja: "甲野", name: "甲野", label: "甲野" } } };
  });
  const old = list[1], before = textOf(old);
  const commit = (from, to, name) => {
    b.log.length = 0; b.attached.length = 0;
    b.$("#redNum").value = String(to); b.$("#redName").value = name; b.$("#redPos").value = m.teams[team].squad.find((p) => p.no === from).pos;
    b.commitRosterEdit(team, from);
  };
  b.curveStore.set("前の鍵", []); b.trailCache.set("前の鍵", {});
  b.App.selected = { team, no };
  commit(no, 77, "乙野");
  const now = b.App.scenario;
  assert.equal(textOf(old), before, "前の物体は 1 字も変わらない");
  assert.ok(now !== old && b.App.scenarios[1] === now && b.App.scenarios[0] === list[0] && b.App.scenarios[2] === list[2], "同じ位置に置き換わる");
  assert.deepEqual([Object.keys(now.attrOverrides[team]), Object.keys(now.nameOverrides[team]), now.subs[team]], [["77"], ["77"], [{ t: 3000, out: 77, in: inn }]], "新しい番号へ付け替わる");
  assert.equal(now.label, "乙");
  assert.equal(b.App.selected.no, 77);
  assert.equal(b.log.find((x) => x.name === "drop").scenario, now, "控えを消すのは、置き換えたあと");
  assert.ok(!b.curveStore.has("前の鍵") && !b.trailCache.has("前の鍵"), "曲線と軌跡の控えも消す");
  assert.equal(b.count("compute"), 0, "先に実試合の曲線を計算する");
  b.flush();
  assert.equal(b.count("compute"), 1, "仮定の計算は 1 回だけ");
  assert.deepEqual(b.attached, [now]);
  // 計算の途中で名簿を直したら、前の計算の結果は捨てる（名前だけの編集でも同じ）
  const mid = S.fork(m, now);
  mid.attrOverrides[team][77].pac = 61;
  b.refreshScenario(mid);
  assert.equal(b.jobs.length, 1, "計算の途中");
  commit(77, 77, "丙野");
  b.flush();
  assert.notEqual(b.App.scenario, mid);
  assert.deepEqual(b.attached, [b.App.scenario], "結果が付くのは、最後の編集だけ");
  // 実試合を選んでいるときは、仮定を作らない
  b.App.scenario = null;
  commit(77, 78, "丁野"); b.flush();
  assert.deepEqual([b.App.scenario, b.App.scenarios.length, b.attached.length], [null, 3, 0]);
});

test("#216 画面層: 「結果が変化」の知らせは、前に計算が終わったときの、その仮定の点数と違うときだけ出す", () => {
  const b = bench(MATCH), real = MATCH.meta.score, keys = Object.keys(real);
  let n = 0;
  const edit = (score, finish = true) => {
    b.st.score = { ...real, ...score };
    b.toasts.length = 0;
    const next = b.App.scenario ? S.fork(MATCH, b.App.scenario) : S.fromActual(MATCH, "甲");
    next.nameOverrides = { JPN: { 9: { ja: `名${++n}` } } };       // 毎回ちがう編集（中身が同じだと、計算が走らない）
    b.refreshScenario(next);
    assert.equal(b.jobs.length > 0, true, "計算の途中");
    if (finish) b.flush();
    return b.toasts.length;
  };
  const up = { [keys[0]]: real[keys[0]] + 1 }, up2 = { [keys[0]]: real[keys[0]] + 2 };
  assert.equal(edit({}), 0, "初めて・実試合と同じ点数");
  assert.equal(edit(up), 1, "点数が変わった");
  assert.match(b.toasts[0], /^結果が変化 — /);
  assert.equal(edit(up), 0, "名前だけの編集のように、点数が同じなら出ない");
  assert.equal(edit(up), 0, "続けて編集しても出ない（前の点数を引き継ぐ）");
  assert.equal(edit(up2), 1, "また変わった");
  assert.equal(edit({}), 1, "実試合の点数へ戻ったときも、前と違う");
  // 計算の途中で次の編集が来たら、覚えている点数は変えない
  assert.equal(edit(up), 1);
  edit(up2, false);
  const dropped = b.App.scenario;
  assert.equal(edit(up), 0, "見せていない点数とは比べない");
  assert.equal(dropped.outcome, null, "途中で捨てた計算の結果は付かない");
  // 初めてで、もう点数が違う仮定
  b.App.scenario = null;
  assert.equal(edit(up), 1);
  assert.equal(b.App.scenarios.length, 2);
  // 点数はシナリオの側に持たせない（持たせると、控えの鍵が変わる）
  assert.deepEqual(Object.keys(b.App.scenario).filter((k) => !Object.keys(S.fork(MATCH, b.App.scenario)).includes(k)), []);
});

test("#216 画面層: 計算役が答えないときの切り替えも、始めの試合と写しで計算し、始めの鍵で控える", () => {
  const b = bench(MATCH, { worker: true }), other = MATCHES["wc2026-final-esp-arg"];
  const sc = S.withoutSub(MATCH, S.fromActual(MATCH, "甲"), "JPN", 1).scenario;
  const key = b.curveKeyOf(sc, { includeGK: false });
  let done = 0;
  b.App.scenario = sc;
  b.ensureCurveFor(sc, { includeGK: false }, () => done++);
  assert.deepEqual([b.jobs.length, b.timers.length, b.timers[0].ms], [0, 1, 2500], "計算役の答えを待つ");
  sc.outcome = { sig: 9, events: [], score: {}, removed: [], added: [] };   // 待つ間に結果が付き、
  b.App.match = other; b.App.scenario = null;                                // 試合も差し替わる
  b.timers[0].f();
  assert.equal(b.jobs.length, 1);
  assert.equal(b.jobs[0].m, MATCH, "始めの試合");
  assert.equal(b.jobs[0].sc.outcome, null, "結果が付く前の写し");
  assert.deepEqual(b.jobs[0].sc.subs, sc.subs);
  const pts = [{ t: 0, v: { JPN: 1, BRA: 2 } }];
  b.jobs[0].done(pts);
  assert.equal(b.curveStore.get(key), pts, "始めの鍵で控える");
  assert.deepEqual([b.curveStore.size, done], [1, 1], "待っている所へ 1 回だけ返す");
  b.App.match = MATCH;
  assert.equal(b.curveStore.get(b.curveKeyOf(sc, { includeGK: false })), undefined, "結果が付いたあとの世界の曲線としては使わない");
});

test("#304 画面層: 計算役が答えない・誤りを返す・倒れるのどれでも、代わりの計算は、頼んだときの計算のしかたで行い、その鍵にだけ入る", () => {
  const opts = { includeGK: false }, sc = S.withoutSub(MATCH, S.fromActual(MATCH, "甲"), "JPN", 1).scenario, ptsOf = (geom) => [{ t: 0, v: { JPN: geom ? 1 : 2 } }];
  const fell = (ways) => {
    for (const from of [false, true]) for (const [how, fail] of ways) {
      const b = bench(MATCH, { worker: true }), what = `${how}・${from ? "幾何のみ → pace反映" : "pace反映 → 幾何のみ"}`, keys = {}, both = how === "倒れる";
      D.setGeomOnly(from);
      const ask = () => { keys[D.isGeomOnly()] = b.curveKeyOf(sc, opts); b.ensureCurveFor(sc, opts, null); };
      ask(); D.setGeomOnly(!from); if (both) ask(); else keys[!from] = b.curveKeyOf(sc, opts);
      assert.equal(b.jobs.length, 0, `${what}: まだ計算役を待っている`);
      fail(b);
      const want = both ? [from, !from] : [from];
      assert.deepEqual([b.jobs.map((j) => j.o.geomOnly), b.jobs.map((j) => j.geom)], [want, want], `${what}: 代わりの計算に渡る計算のしかたと、効く計算のしかた`);
      for (const j of b.jobs) j.done(ptsOf(j.geom));
      assert.deepEqual(b.curveStore.get(keys[from]), ptsOf(from), `${what}: 頼んだときの計算のしかたの鍵`);
      assert.deepEqual(b.curveStore.get(keys[!from]), both ? ptsOf(!from) : undefined, `${what}: もう片方の鍵`);
    }
  };
  try { fell([["答えない", (b) => b.timers[0].f()], ["誤りを返す", (b) => b.sent[0](null)], ["倒れる", (b) => b.sent.forEach((f) => f(null))]]); } finally { D.setGeomOnly(false); }
});

test("#216 画面層: 短い印が同じになる別の編集でも、曲線が混ざらない（試合の物体・幾何のみモードも分ける）", () => {
  const b = bench(MATCH), opts = { includeGK: false };
  const make = (t, out, inn) => { const sc = S.fromActual(MATCH, "x"); sc.subs.JPN = [{ t, out, in: inn }]; return sc; };
  const one = make(S.minuteToT(MATCH, 50), 18, 16), two = make(S.minuteToT(MATCH, 70), 21, 7);
  assert.equal(E.scenarioKey(one), E.scenarioKey(two), "短い印は同じ値になる例");
  b.App.scenario = one;
  b.ensureCurveFor(one, opts, null); b.flush();
  assert.ok(b.activeCurve(), "計算した仮定の曲線は出る");
  for (const part of Object.values(RPDX)) if (part && typeof part.clearCaches === "function") part.clearCaches();
  assert.ok(b.activeCurve(), "取り込みを断ったあと（計算の控えを全部消したあと）も、曲線は出たまま");
  b.App.scenario = two;
  assert.equal(b.activeCurve(), undefined, "別の仮定の曲線は出ない");
  b.App.scenario = S.fork(MATCH, one);
  assert.ok(b.activeCurve(), "中身が同じ写しなら、そのまま使える");
  D.setGeomOnly(true);
  try { assert.equal(b.activeCurve(), undefined, "モードを替えたら、前のモードの曲線は出ない"); } finally { D.setGeomOnly(false); }
  assert.ok(b.activeCurve(), "戻せば使える");
  b.App.match = structuredClone(MATCH);
  assert.equal(b.activeCurve(), undefined, "ID が同じでも、別の試合の物体なら出ない");
});

test("#216 画面層: 3D の名札は、名前が変わったら前の絵を捨てて描き直し、長い名前は幅に収める", () => {
  const gone = [], texts = [];
  let made = 0;
  const canvas = () => { const c = { texts: [] }; const g = new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === "measureText" ? (s) => ({ width: 26 * [...s].length }) : (...a) => { if (k === "fillText") { c.texts.push(a); texts.push(a); } }), set: (o, k, v) => { o[k] = v; return true; } }); c.getContext = () => g; return c; };
  const names = [["makeLabelCanvas", 2], ["textCache", 4], ["textTex", 4], ["nameTagTex", 4], ["speedTagTex", 4], ["labelCache", 4], ["labelTex", 4]];
  const kit = { shirt: "#111111", number: "#222222", gk: "#333333", gkNumber: "#444444" };
  const env = { document: { createElement: canvas }, gl: { deleteTexture: (tx) => gone.push(tx) }, canvasTex: (gl, cv) => ({ n: ++made, cv }), match: { teams: { AAA: { kit }, BBB: { kit } } } };
  const r = new Function(...Object.keys(env), `${names.map(([n, i]) => need(R3D, n, i)).join("\n")}\nreturn { nameTagTex, speedTagTex, labelTex };`)(...Object.values(env));
  // 背番号の名札
  const p = { no: 10, label: "前の名", role: "FW" }, tag = (over, team = "AAA", captain = false) => r.labelTex(team, { ...p, ...over }, captain);
  const a = tag({}), mate = tag({ no: 9 }), rival = tag({}, "BBB");
  assert.equal(tag({}), a, "同じ名前なら使い回す");
  const b = tag({ label: "新しい名" });
  assert.notEqual(b, a);
  assert.ok(b.cv.texts.some(([s]) => s === "新しい名"), "新しい名前を描く");
  assert.deepEqual(gone, [a], "捨てるのは、その選手の前の絵だけ");
  assert.ok(tag({ no: 9 }) === mate && tag({}, "BBB") === rival, "ほかの選手の絵はそのまま");
  assert.ok(tag({}).cv.texts.some(([s]) => s === "前の名"), "元の名前に戻しても、正しい名前");
  assert.equal(gone.length, 2);
  const long = tag({ label: "とても長い名前の選手の表示です" }).cv.texts.find(([s]) => s.length > 10);
  assert.equal(long[3], 218, "名前の板の内側（240 − 余白 22）に収める");
  // 速度の名札
  gone.length = 0;
  const s1 = r.nameTagTex("AAA", 10, "Taro Yamada"), k1 = r.speedTagTex(24, "#111111");
  assert.equal(r.nameTagTex("AAA", 10, "Taro Yamada"), s1);
  const s2 = r.nameTagTex("AAA", 10, "新しい名");
  assert.notEqual(s2, s1);
  assert.equal(texts.at(-1)[0], "10 | 新しい名", "渡された名前を描く");
  assert.deepEqual(gone, [s1.tx], "前の絵を捨てる");
  assert.equal(r.speedTagTex(24, "#111111"), k1, "速さの数字の絵は、名前が変わっても使い回す");
  assert.deepEqual(codeLines(R3D).filter((l) => /\bnameTagTex\(/.test(l) && !/const nameTagTex/.test(l)), ["const tag = nameTagTex(L.team, L.no, L.name);"], "画面の部品から渡された名前を使う（名簿から引き直さない）");
});

/* ---------------- 選手の欄の「代謝平均」と「SPRINT / HSR」 ---------------- */

const PANEL_NAMES = [...NAMES, "tickInspEdit", "closeInspector", "updateInspector", "selectPlayer", "buildScenarioChips", "setCore"];
const lineOf = (re) => (re.exec(UI) || [""])[0];
const BUSY = ["…", "…"], NONE = ["—", "—"];
// 選手の欄・チップ・支配核の切り替えを、本物の定義で動かす台。
//   曲線の計算は step で、代謝の答えは reply で、1 つずつ着かせる。tick は、0.5 秒より長く時計を進めてから欄を 1 度回す。
//   代謝の値は、頼んだときの世界の中身（結果の点数も入る）ごとに違う。一度答えた世界は、本物と同じくその場で答える。
//   instant: true なら、はじめからその場で答える。
//   modes は、結果を付けた瞬間の計算のしかた（results と同じ並び）。jobs の sc・geom・gk は、どの頼みかを名指しで選ぶための印。
//   real = 題 なら、その仮定の結果だけは本物の SIM.attach で付ける（曲線の頼みは、待たせずにその場で終える）
const panel = (match, { instant = false, real: realOf = null } = {}) => {
  const els = new Map(), jobs = [], waits = [], asked = [], results = [], modes = [], toasts = [], known = new Set(), nos = new Map();
  const ranges = ["pac", "sta", "def", "att", "tec", "aer"].map((k) => ({ dataset: { attr: k }, value: "70" }));
  const el = (id) => {
    const cls = new Set(), kids = [];
    return { id, value: "", textContent: "", style: {}, kids, contains: () => false, replaceChildren: () => { kids.length = 0; }, appendChild: (x) => kids.push(x),
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), toggle: (c, on) => (on ? cls.add(c) : cls.delete(c)), contains: (c) => cls.has(c) },
      querySelectorAll: () => (id === "#inspEditForm" ? ranges : []), querySelector: () => null };
  };
  const $ = (id) => { if (!els.has(id)) els.set(id, el(id)); return els.get(id); };
  const real = match.meta.score, up = (n) => ({ ...real, [Object.keys(real)[0]]: real[Object.keys(real)[0]] + n });
  const keyOf = (sc, team, no) => JSON.stringify([sc.actual ? "実試合" : [sc.subs, sc.attrOverrides, sc.outages, sc.outcome && sc.outcome.score], team, no]);
  const valueOf = (key) => { if (!nos.has(key)) nos.set(key, nos.size + 1); const n = nos.get(key); return { avgP: n, loadKJ: 10 * n, sprints: n, hsr: 100 * n }; };
  const b = { $, jobs, waits, asked, results, modes, toasts, score: up(1), up, moved: 0, busy: 0, clock: 1000 };
  const stubs = ["buildSubList", "buildRoster", "drawEditor", "buildStatic", "updateSubSlots", "dropEngineCaches", "putMarkup", "putStyle", "kitCss", "seriesCss", "cssNum", "fmtDist", "markup", "renderSuggestions", "resetUQ", "renderEditAnalysis"];
  const env = {
    R: { ...RPDX, data: { ...RPDX.data, MATCH: match } }, S, G, F: RPDX.formations, SCN: RPDX.scenlib, PSY: { clearCaches() {} },
    E: { ...E, distanceCovered: () => { b.moved++; return 0; }, fatigueOf: () => 0, eventsOf: () => [] },
    D: { ...D, curveAsync: (m, sc, o, progress, done) => (realOf ? done([{ t: 0, v: {} }]) : jobs.push(Object.assign(done, { sc, geom: o.geomOnly ?? D.isGeomOnly(), gk: o.includeGK }))) },
    SIM: { attach: (m, sc, o) => { results.push(sc); modes.push(D.isGeomOnly()); if (realOf && sc.label === realOf) return RPDX.sim.attach(m, sc, o); return (sc.outcome = { sig: 5, score: { ...b.score }, actualScore: { ...real }, added: [{}], removed: [] }); } },
    PHYS: { summaryAsync: (m, sc, team, no, cb) => {
      const key = keyOf(sc, team, no), s = E.presenceOf(m, sc, team, no) ? valueOf(key) : null;
      const give = () => { known.add(key); cb(s); };
      asked.push(key);
      if (!s || instant || known.has(key)) give(); else waits.push(give);
    } },
    $, CSS: { escape: String }, EMPTY: "", document: { createElement: () => el() }, performance: { now: () => b.clock },
    toast: (text) => toasts.push(text), workerCurve: () => false, setTimeout: () => {},
    renderOutcome: (busy) => { if (busy) b.busy++; }, rosterState: () => ({ label: "" }), psyReady: () => false,
    ...Object.fromEntries(stubs.map((k) => [k, () => ""])),
  };
  const defs = PANEL_NAMES.filter((n) => defOf(UI, n)), lets = ["rosterEdit", "inspEdit", "lastInspect", "metAsked"].map((n) => lineOf(new RegExp(`^  let ${n}\\b.*$`, "m")));
  const close = lineOf(/^  \$\("#inspClose"\)\.onclick = .*$/m);
  assert.ok(close, "× の処理がある");
  Object.assign(b, new Function(...Object.keys(env), `${lets.join("\n")}\n${defs.map((n) => defOf(UI, n)).join("\n")}\n${close}\nreturn { ${defs.join(", ")} };`)(...Object.values(env)));
  b.step = () => jobs.shift()([{ t: 0, v: {} }]);
  b.flush = () => { while (jobs.length) b.step(); };
  b.until = (ok) => { while (!ok()) { assert.ok(jobs.length, "そこまで進まない"); b.step(); } };
  b.tick = () => { b.clock += 600; b.updateInspector(); };
  b.reply = () => { while (waits.length) waits.shift()(); };
  b.settle = () => { b.flush(); b.tick(); b.reply(); b.tick(); };
  b.shown = () => [$("#inspMet").textContent, $("#inspSpr").textContent];
  b.right = (sc = b.App.scenario) => { const s = valueOf(keyOf(sc || { actual: true }, b.App.selected.team, b.App.selected.no)); return [`${s.avgP.toFixed(1)} W/kg · ${s.loadKJ} kJ/kg`, `${s.sprints}回 / ${s.hsr}m`]; };
  b.chip = (label) => { const c = $("#scenarioChips").kids.find((x) => x.textContent === label); assert.ok(c, `チップ「${label}」がある`); c.onclick(); };
  b.apply = (sta) => { ranges[1].value = String(sta); b.buildInspEdit(); b.$("#edApply").onclick(); };
  return b;
};
// 仮定を 3 つ並べる（どれも結果が付いて、点数が実試合と違う）。真ん中を選び、7 番の欄を開いて値を出したところから始める
const opened = (opts) => {
  const b = panel(MATCH, opts);
  ["甲", "乙", "丙"].forEach((label, i) => {
    const sc = b.App.scenario = S.fromActual(MATCH, label);
    sc.attrOverrides = { BRA: { 7: { pac: 60 + i, sta: 60, def: 60, att: 60, tec: 60, aer: 60 } } };
    b.App.scenarios.push(sc); b.computeOutcome(sc); b.flush();
  });
  b.buildScenarioChips(); b.chip("乙"); b.flush();
  b.selectPlayer("BRA", 7); b.settle();
  assert.deepEqual(b.shown(), b.right(), "欄を開くと、選んでいる仮定の値が出る");
  b.asked.length = b.results.length = b.modes.length = b.toasts.length = b.busy = 0;
  return b;
};
const SHAPES = [["代謝の答えがあとで着く", {}], ["代謝の答えがその場で返る", { instant: true }]];

test("#216 選手の欄: 能力値を変えて「適用」すると、代謝の欄は結果の計算が終わるまで「…」で、終わったあとに 1 回だけ計算して、結果が付いた世界の値になる", () => {
  for (const [how, opts] of SHAPES) {
    const b = opened(opts);
    b.apply(45);
    for (let i = 0; i < 3; i++) {
      assert.deepEqual([b.asked.length, b.shown()], [0, BUSY], `${how}: 結果の計算が終わる前に、代謝を計算している（結果が付く前の値が残る）`);
      b.tick();
    }
    b.settle();
    const sc = b.App.scenario;
    assert.notDeepEqual(b.right(sc), b.right({ ...sc, outcome: null }), "結果が付くと、値が変わる仮定で見ている");
    assert.deepEqual(b.shown(), b.right(), `${how}: 結果の計算が終わったら、結果が付いた世界の値`);
    b.tick(); b.tick();
    assert.equal(b.asked.length, 1, `${how}: 代謝の計算は 1 回`);
  }
});

test("#216 選手の欄: 危険度の曲線が控えにあって、結果の計算がその場で終わるときも、代謝の値が出る", () => {
  for (const [how, opts] of SHAPES) {
    const b = opened(opts);
    b.apply(45); b.settle();
    const first = b.shown();
    const again = (sta, what) => {
      const n = b.results.length;
      b.apply(sta);
      assert.deepEqual([b.jobs.length, b.results.length], [0, n + 1], `${what}: 結果の計算は、その場で終わる`);
      b.settle();
      assert.deepEqual(b.shown(), b.right(), `${how}・${what}: 代謝の値が出ない`);
    };
    again(45, "同じ値でもう一度「適用」");
    b.apply(50); b.settle();
    assert.notDeepEqual(b.shown(), first, `${how}: ちがう能力値なら、値も違う`);
    again(45, "前に使った値へ戻す「適用」");
    assert.deepEqual(b.shown(), first, `${how}: 能力値を戻したら、値も前と同じ`);
  }
});

test("#216 選手の欄: 結果の計算の途中で次の「適用」をしたら、前の計算が終わっても「…」のまま待ち、最後の「適用」の値だけが出る", () => {
  for (const [how, opts] of SHAPES) {
    const b = opened(opts);
    b.apply(45); b.apply(55);
    assert.equal(b.jobs.length, 2, "計算が 2 つ動いている");
    b.step();
    b.tick();
    assert.deepEqual([b.results.length, b.asked.length, b.shown()], [0, 0, BUSY], `${how}: 前の計算が終わったところで、結果の無い世界の代謝を計算している`);
    b.settle();
    assert.deepEqual([b.asked.length, b.shown()], [1, b.right()], `${how}: 最後の「適用」の値`);
    assert.equal(b.App.scenario.attrOverrides.BRA[7].sta, 55, "選んでいるのは、最後の「適用」の仮定");
  }
});

test("#216 選手の欄: 欄を開いたままチップを切り替えると、代謝の値も、いま選んでいる世界のものに変わる", () => {
  for (const [how, opts] of SHAPES) {
    const b = opened(opts);
    for (const label of ["丙", "実試合", "甲"]) {
      const before = b.shown();
      b.chip(label); b.settle();
      assert.notDeepEqual(b.shown(), before, `${how}・「${label}」へ: 前の世界の値が残っている`);
      assert.deepEqual(b.shown(), b.right(), `${how}・「${label}」へ: いま選んでいる世界の値`);
    }
  }
});

test("#216 選手の欄: 新しい値が出たあとに、前に頼んだ代謝の答えが着いても、上書きしない", () => {
  const b = opened();
  b.chip("丙"); b.tick();
  b.chip("甲"); b.tick();
  assert.equal(b.waits.length, 2, "答えを 2 つ待っている");
  b.waits.pop()();
  const now = b.shown();
  assert.deepEqual(now, b.right(), "あとから頼んだ答えが先に着く");
  b.waits.pop()(); b.tick();
  assert.deepEqual(b.shown(), now, "遅れて着いた前の答えで、値が変わった");
});

test("#216 選手の欄: 同じ世界・同じ選手なら、代謝の計算は 1 回だけ。同じ選手をもう一度押しても、値は出たまま", () => {
  const b = opened();
  b.chip("丙"); b.settle();
  assert.equal(b.asked.length, 1, "世界が変わったら計算する");
  b.moved = 0;
  for (let i = 0; i < 5; i++) b.tick();
  assert.deepEqual([b.asked.length, b.moved], [1, 5], "何度回しても代謝の計算は増えない（走行距離は、そのたびに計算する）");
  b.selectPlayer("BRA", 7);
  assert.deepEqual(b.shown(), b.right(), "同じ選手をもう一度押したら、値が消えた");
  b.settle();
  assert.deepEqual([b.asked.length, b.shown()], [1, b.right()], "もう一度押しても、計算し直さない");
  const before = b.shown();
  b.selectPlayer("BRA", 5); b.settle();
  assert.equal(b.asked.length, 2, "ほかの選手を押したら計算する");
  assert.notDeepEqual(b.shown(), before, "前の選手の値が残っている");
  assert.deepEqual(b.shown(), b.right(), "ほかの選手の値");
});

test("#216 選手の欄: 退場の「適用」で欄が閉じたら、結果の計算の途中も、終わったあとも、代謝を計算しない", () => {
  const b = opened();
  b.App.t = 1200;
  b.buildInspEdit(); b.$("#edDismiss").onclick();
  assert.deepEqual([b.App.scenario.outages.BRA.length, b.$("#inspector").classList.contains("open"), b.App.selected.no], [1, false, 7], "退場が付き、欄が閉じ、選手は選ばれたまま");
  b.tick(); b.tick();
  assert.equal(b.asked.length, 0, "計算の途中");
  b.flush();
  assert.deepEqual(b.results, [b.App.scenario], "結果の計算が終わった");
  b.tick(); b.tick();
  assert.equal(b.asked.length, 0, "欄が閉じているのに、代謝を計算している");
  b.selectPlayer("BRA", 7); b.settle();
  assert.deepEqual([b.asked.length, b.shown()], [1, b.right()], "開いたら、退場した世界の値が出る");
});

test("#216 選手の欄: 代謝の計算を頼む所は、画面の部品の中で 1 つだけ", () => {
  assert.equal(linesOf(/\bsummaryAsync\b/).length, 1, "頼む所が 2 つあると、片方が古い世界の値を書く");
  assert.match(need(UI, "updateInspector"), /\bPHYS\.summaryAsync\(/, "0.5 秒ごとに回る updateInspector の中にある");
});

test("#303 選手の欄: 「実試合」のまま断られた操作は、仮定を残さない。代謝の欄も「…」で止まらない", () => {
  const b = opened();
  b.chip("実試合"); b.App.t = 5000; b.selectPlayer("BRA", 9); b.settle();        // 9 番は、もう交代で退いている
  const n = b.App.scenarios.length;
  b.buildInspEdit(); b.$("#edDismiss").onclick();
  assert.deepEqual([b.toasts.length, b.App.scenario, b.App.scenarios.length, b.busy, b.jobs.length], [1, null, n, 0, 0], "退場は断られ、仮定は増えず、選ばれず、計算も始まっていない");
  b.settle();
  assert.deepEqual(b.shown(), b.right(), "代謝の欄は、実試合の値");
});

test("#216 選手の欄: 代謝の答えを待つ間に × で閉じても、同じ選手を押し直せば値が出る", () => {
  const b = opened();
  b.chip("丙"); b.tick();
  assert.deepEqual([b.waits.length, b.shown()], [1, BUSY], "答えを待っている");
  b.$("#inspClose").onclick();
  b.reply();
  b.selectPlayer("BRA", 7); b.settle();
  assert.deepEqual(b.shown(), b.right(), "閉じている間に着いた答えを捨てたまま、頼み直していない");
});

test("#216 選手の欄: 代謝の答えを待つ間にほかのチップへ移り、欄が回る前に元へ戻しても、値が出る", () => {
  const b = opened();
  b.chip("丙"); b.tick();
  assert.deepEqual([b.waits.length, b.shown()], [1, BUSY], "答えを待っている");
  b.chip("甲");
  b.reply();                                                                       // 「甲」にいる間に、「丙」の答えが着く
  b.chip("丙"); b.settle();
  assert.deepEqual(b.shown(), b.right(), "ほかのチップにいる間に着いた答えを捨てたまま、頼み直していない");
});

test("#216 選手の欄: 支配核を切り替えた計算の途中で実試合へ移り、計算が終わってから元の仮定へ戻しても、代謝の値が出る", () => {
  const b = opened();
  try {
    b.setCore(true);
    b.until(() => b.busy > 0);                                                     // 先に実試合の曲線、そのあとで仮定の計算が始まる
    b.tick();
    assert.deepEqual(b.shown(), BUSY, "計算の途中");
    b.chip("実試合"); b.settle();
    assert.deepEqual([b.results.length, b.shown()], [0, b.right()], "結果は付けずに終わる。欄は実試合の値");
    b.chip("乙"); b.settle();
    assert.deepEqual(b.shown(), b.right(), "もう終わった計算を、待ち続けている");
  } finally { D.setGeomOnly(false); }
});

test("#216 選手の欄: 支配核を続けて 2 回切り替えても、仮定の計算は 1 回だけ頼み、最後の結果の代謝の値になる", () => {
  const b = opened(), before = b.right();
  try {
    b.setCore(true); b.setCore(false);
    b.score = b.up(2);
    b.until(() => b.busy === 1);
    b.tick();
    assert.deepEqual([b.results.length, b.shown()], [0, BUSY], "計算の途中");
    b.settle();
    assert.deepEqual([b.busy, b.results.length], [1, 1], "頼むのも、結果を付けるのも 1 回（2 回目の切り替えは、もう頼んだ計算を使う）");
    assert.notDeepEqual(b.right(), before, "前の結果とは、値が違う");
    assert.deepEqual(b.shown(), b.right(), "最後の結果の値");
  } finally { D.setGeomOnly(false); }
});

test("#216 選手の欄: 計算し直した結果が前と同じ中身でも、「…」のまま残らず、代謝の値に戻る", () => {
  const b = opened(), before = b.shown(), score = textOf(b.App.scenario.outcome);
  try {
    b.setCore(true);
    b.until(() => b.busy > 0);
    b.tick();
    assert.deepEqual(b.shown(), BUSY, "計算の途中");
    b.settle();
    assert.deepEqual([b.results.length, textOf(b.App.scenario.outcome)], [1, score], "結果の中身は前と同じ");
    assert.deepEqual(b.shown(), before, "計算が終わったのに、代謝の値が戻らない");
  } finally { D.setGeomOnly(false); }
});

test("#216 選手の欄: 試合の中身が鍵の上限を超えても、実試合の代謝の計算は 1 回で、値が出る", () => {
  const b = opened(), keep = E.KEY_LIMITS.chars;
  try {
    E.KEY_LIMITS.chars = 50;
    assert.notEqual(E.cacheKey(MATCH, E.actualScenario(MATCH)), E.cacheKey(MATCH, E.actualScenario(MATCH)), "実試合の中身が上限を超えている（作るたびに鍵が変わる）");
    b.chip("実試合");
    for (let i = 0; i < 4; i++) b.tick();
    assert.equal(b.asked.length, 1, "欄が何度回っても、代謝の計算は 1 回");
    b.settle();
    assert.deepEqual([b.asked.length, b.shown()], [1, b.right()], "実試合の値が出る");
  } finally { E.KEY_LIMITS.chars = keep; }
});

test("#216 選手の欄: 仮定で途中から入れた選手の欄を開いたまま実試合へ戻すと、代謝の欄は「—」になる", () => {
  const b = opened(), inn = MATCH.teams.BRA.squad.find((p) => !E.presenceOf(MATCH, E.actualScenario(MATCH), "BRA", p.no)).no;
  const sc = b.App.scenario = S.fromActual(MATCH, "丁");
  sc.subs.BRA = [{ t: S.minuteToT(MATCH, 60), out: 7, in: inn }];
  b.App.scenarios.push(sc); b.buildScenarioChips(); b.computeOutcome(sc); b.flush();
  b.selectPlayer("BRA", inn); b.settle();
  assert.deepEqual(b.shown(), b.right(), "仮定では出場している");
  b.asked.length = 0;
  b.chip("実試合"); b.settle();
  assert.deepEqual(b.shown(), NONE, "実試合には出ていないのに、仮定の値が残っている");
  b.tick(); b.tick();
  assert.equal(b.asked.length, 1, "出ていない選手でも、頼むのは 1 回");
});

/* ---------------- 計算のしかた（pace反映／幾何のみ）を替えたあとの、仮定の結果（#303） ---------------- */
// 数え方: b.busy = 結果の計算を頼んだ回数・b.results と b.modes = 結果を付けた回数と、付けた瞬間の計算のしかた

const PTS = [{ t: 0, v: {} }];
const byLabel = (b, label) => b.App.scenarios.find((s) => s.label === label);
const modeOf = (b, label) => b.App.outcomeGeom?.get(byLabel(b, label));
// 待っている頼みを、名指しで 1 つ抜く（届けるときは PTS を渡す。渡さなければ、答えが来なかった形）
const take = (b, ok) => { const i = b.jobs.findIndex(ok); assert.ok(i >= 0, "その頼みが在る"); return b.jobs.splice(i, 1)[0]; };
const pre = (label, geom) => (j) => j.sc.label === label && !j.sc.outcome && !j.sc.actual && j.geom === geom;   // 仮定の、結果を決める曲線
const changed = (b) => b.toasts.filter((t) => t.startsWith("結果が変化")).length;
// ライブに入って閉じる道の、仮定の出入り（setMatch と同じ順: 仮定を戻す → 曲線の控えを空にする → 札 → 実試合の線 → 選んでいる仮定の計算）
const goLive = (b) => { const back = { scenario: b.App.scenario, scenarios: b.App.scenarios }; b.App.scenario = null; b.App.scenarios = []; b.curveStore.clear(); b.buildScenarioChips(); return back; };
const reopen = (b, back) => {
  b.App.scenario = back.scenario; b.App.scenarios = back.scenarios; b.curveStore.clear(); b.buildScenarioChips();
  b.ensureCurveFor(E.actualScenario(MATCH), { includeGK: false }, () => {});
  if (b.isSim()) b.computeOutcome(b.App.scenario);
};
const inModes = (fn) => () => { try { fn(); } finally { D.setGeomOnly(false); } };

test("#303 計算のしかたを替えたら、選んでいなかった仮定も、選んだときに 1 回だけ計算し直す。戻しても同じ。替えなければ計算しない", inModes(() => {
  const b = opened();
  for (const label of ["甲", "丙", "乙"]) b.chip(label);
  assert.equal(b.busy, 0, "替えていなければ、選び直しても計算しない");
  b.setCore(true); b.flush();
  assert.deepEqual([b.busy, modeOf(b, "乙")], [1, true], "選んでいた仮定");
  b.chip("甲"); assert.equal(b.busy, 2, "選んでいなかった札で、計算が 1 回走る"); b.flush();
  assert.deepEqual([b.busy, b.results.at(-1), b.modes.at(-1), modeOf(b, "甲")], [2, byLabel(b, "甲"), true, true], "いまの計算のしかたで付く");
  b.chip("乙"); b.chip("甲"); assert.equal(b.busy, 2, "もう計算し直した仮定は、選び直しても計算しない");
  // 元へ戻す。戻すとき「甲」は選んでいない
  b.chip("乙"); b.setCore(false); b.flush();
  b.chip("甲"); b.flush();
  assert.deepEqual([b.busy, b.results.at(-1), b.modes.at(-1), modeOf(b, "甲")], [4, byLabel(b, "甲"), false, false], "戻したあとも、選んだときに計算し直す");
}));

test("#303 選んでいなかった仮定の得点・機会創出Δ・選手の位置が、始めからその計算のしかたで作った値と同じ（戻したときも）", inModes(() => {
  // 日本を始めから 3-4-2-1 にした仮定。もう 1 つの仮定（乙）の結果は偽物でよい
  const make = (R) => { const m = R.data.MATCH, sc = R.subs.withFormation(m, R.subs.fromActual(m, "甲"), "JPN", 0, "3421").scenario; sc.label = "甲"; return [m, sc]; };
  const TIMES = [600, 680, 710, 2400, 4200, 5400];
  const see = (R, m, sc) => JSON.parse(JSON.stringify({ score: sc.outcome.score, delta: sc.outcome.teamDelta, at: TIMES.map((t) => R.engine.stateAt(m, sc, t).players.map((p) => [p.team, p.no, p.x, p.y])) }));
  // 比べる側は、画面の道を通さずに、別に読み込んだ世界で作る
  const right = (geom) => { const R = freshWorld(); R.danger.setGeomOnly(geom); const [m, sc] = make(R); R.sim.attach(m, sc, { includeGK: false }); return see(R, m, sc); };
  const want = { false: right(false), true: right(true) }, sums = (x) => JSON.stringify([x.score, x.delta]);
  assert.notEqual(sums(want.false), sums(want.true), "2 つの計算のしかたで、得点か機会創出Δ が違う見本");
  // 位置も違う時刻（pace反映 だけで足される 680 秒の得点のまわり）。同じ時刻だけを比べると、位置だけが前のまま残っても通る
  for (const i of [680, 710].map((t) => TIMES.indexOf(t))) assert.notDeepEqual(want.false.at[i], want.true.at[i], `${TIMES[i]} 秒: 2 つの計算のしかたで、選手の位置が違う見本`);
  const b = panel(MATCH, { real: "甲" }), sc = make(RPDX)[1], other = S.fromActual(MATCH, "乙");
  for (const s of [sc, other]) { b.App.scenario = s; b.App.scenarios.push(s); b.computeOutcome(s); }
  b.buildScenarioChips();
  assert.deepEqual(see(RPDX, MATCH, sc), want.false, "替える前");
  for (const geom of [true, false]) {
    assert.equal(b.App.scenario, other, "替えるとき、見る仮定を選んでいない");
    b.setCore(geom); b.chip("甲");
    assert.deepEqual(see(RPDX, MATCH, sc), want[geom], geom ? "幾何のみに替えたあと" : "pace反映 に戻したあと");
    b.chip("乙");
  }
}));

test("#303 計算の途中で替えたら、前の計算のしかたの答えでは結果を付けず、いまの計算のしかたで 1 回だけ頼み直す", inModes(() => {
  // 前の答えが、実試合の線より先に届く
  const b = opened();
  b.apply(45); b.setCore(true); b.score = b.up(2);
  take(b, pre("乙", false))(PTS);
  assert.deepEqual([b.results.length, changed(b), b.busy], [0, 0, 2], "前の答えでは付けない・知らせない・頼み直す");
  b.flush();
  assert.deepEqual([b.busy, b.results.length, b.modes[0], modeOf(b, "乙"), changed(b)], [2, 1, true, true, 1], "setCore の続きは、もう頼んだ計算を使う");
  // 前の答えが、あとから届く。代謝は、終わりまで「…」のまま
  const c = opened(); D.setGeomOnly(false);
  c.apply(45); c.setCore(true);
  take(c, (j) => j.sc.actual)(PTS); assert.equal(c.busy, 2, "いまの計算のしかたで頼んだ");
  take(c, pre("乙", false))(PTS); c.tick();
  assert.deepEqual([c.results.length, c.asked.length, c.shown()], [0, 0, BUSY], "古い答えだけが届いた時点");
  c.settle();
  assert.deepEqual([c.busy, c.results.length, c.modes[0], c.shown()], [2, 1, true, c.right()], "頼んだのは 2 回・付けたのは 1 回");
}));

test("#303 計算の途中で別の札へ移って戻っても、2 回替えて戻しても、いまの計算のしかたの結果が付く", inModes(() => {
  const b = opened();
  b.apply(45); b.setCore(true); b.chip("丙"); b.flush();
  assert.ok(b.results.length > 0 && b.results.every((sc) => sc.label === "丙"), "選んでいない仮定には、結果を付けない");
  b.chip("乙"); b.flush();
  assert.deepEqual([b.results.at(-1).label, b.modes.at(-1), modeOf(b, "乙")], ["乙", true, true], "移って戻った");
  b.setCore(false); b.flush(); b.apply(50);
  b.setCore(true); b.setCore(false); b.flush();
  assert.deepEqual([!!b.App.scenario.outcome, b.modes.at(-1), modeOf(b, "乙")], [true, false, false], "2 回替えて戻した");
}));

test("#303 替えた直後も、古い札を押した直後も、前の計算のしかたの結果は外れ、代謝は「…」で、結果の無い世界の代謝を計算しない", inModes(() => {
  const b = opened(), see = (what) => {
    b.tick(); b.tick();
    assert.deepEqual([b.App.scenario.outcome, b.asked.length, b.shown()], [null, 0, BUSY], what);
  };
  b.setCore(true); see("替えた直後");
  b.chip("甲"); see("古い札を押した直後");
  b.settle();
  assert.deepEqual([b.asked.length, b.shown()], [1, b.right()], "終わったら、結果の付いた世界の値");
}));

test("#303 計算し直した点数が前と同じなら知らせず、違えば 1 回だけ知らせる", inModes(() => {
  const b = opened();
  b.setCore(true); b.flush(); b.chip("甲"); b.flush();
  assert.equal(changed(b), 0, "点数が同じ");
  b.score = b.up(2); b.setCore(false); b.flush();
  assert.equal(changed(b), 1, "選んでいる仮定の点数が違う");
  b.chip("乙"); b.flush();
  assert.equal(changed(b), 2, "選んでいなかった仮定の点数が違う");
}));

test("#303 答えの来ない計算のあとは、札を押せば頼み直す。同じ答えが 2 つ来ても、結果を付けるのは 1 回", inModes(() => {
  const b = opened();
  b.apply(45); take(b, pre("乙", false));   // この答えは来ない
  b.chip("乙"); assert.equal(b.busy, 2, "同じ札で、もう 1 度頼む");
  b.chip("乙"); assert.equal(b.busy, 3, "途中でもう 1 度押しても、頼む");
  b.flush();
  assert.deepEqual([b.results.length, modeOf(b, "乙")], [1, false], "答えが 2 つ来ても、付けるのは 1 回");
  // 結果が在っても頼む道（ライブを閉じた）では、付け直して、表示の線を頼む続きまで進む
  const back = goLive(b); b.App.options.includeGK = true; b.results.length = 0;
  reopen(b, back); take(b, (j) => j.sc.label === "乙" && !j.gk)(PTS);
  assert.deepEqual([b.results.length, b.jobs.filter((j) => j.sc.label === "乙" && j.gk).length], [1, 1], "ライブを閉じた道");
}));

// 決めた種の乱数で操作を並べる。途中のどこでも違う計算のしかたの結果が付かず、終わりに札を 1 回押せば、必ず抜けられる
const RUNS = 2000, SEED = 303;
test("#303 操作と答えをどう並べても、違う計算のしかたの結果は付かず、札を 1 回押せば、いまの計算のしかたの結果になって「…」も残らない", inModes(() => {
  const b = opened(), team = b.App.selected.team, no = b.App.selected.no;
  let s = SEED; const rnd = (n) => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return Math.floor((s / 2 ** 32) * n); };
  const base = ["甲", "乙"].map((label) => { const sc = S.fromActual(MATCH, label); sc.subs.JPN = sc.subs.JPN.slice(0, label === "甲" ? 1 : 2); return sc; });
  const bad = { "途中": 0, "結果": 0, "印": 0 };
  for (let run = 0; run < RUNS; run++) {
    const list = base.map((sc) => S.fork(MATCH, sc)), made = new Map(), log = [];
    b.jobs.length = b.results.length = b.modes.length = b.waits.length = 0; b.curveStore.clear(); D.setGeomOnly(false);
    Object.assign(b.App, { scenario: list[1], scenarios: list, computing: null, computingGeom: null }); b.buildScenarioChips();
    let back = null, wrong = false;
    const look = () => { b.results.forEach((sc, i) => made.set(sc, b.modes[i])); b.results.length = b.modes.length = 0; for (const [sc, geom] of made) if (sc.outcome && b.App.outcomeGeom.get(sc) !== geom) wrong = true; };
    const deliver = () => { while (b.jobs.length) { b.jobs.splice(rnd(b.jobs.length), 1)[0](PTS); look(); } };
    const close = () => { reopen(b, back); back = null; };
    b.computeOutcome(list[1]);
    for (let i = 0; i < 14; i++) {
      const op = rnd(9);
      if (op < 2) b.setCore(!D.isGeomOnly());
      else if (op < 4) { if (b.App.scenarios.length) b.chip(["甲", "乙"][op - 2]); }
      else if (op === 4) b.chip("実試合");
      else if (op === 5) { if (back) close(); else back = goLive(b); }
      else if (op === 6) { if (b.jobs.length) b.jobs.splice(rnd(b.jobs.length), 1); }   // 答えが来ない（終わりにも届けない）
      else if (b.jobs.length) b.jobs.splice(rnd(b.jobs.length), 1)[0](PTS);
      look();
    }
    deliver();
    if (!b.App.scenarios.length) { if (back) close(); else { b.App.selected = { team, no }; b.apply(45); } look(); }
    b.chip(b.App.scenarios[rnd(b.App.scenarios.length)].label); look();
    deliver();
    const sc = b.App.scenario;
    if (wrong) bad["途中"]++;
    if (!sc.outcome || made.get(sc) !== D.isGeomOnly()) bad["結果"]++;
    if (b.App.computing === sc) bad["印"]++;
  }
  assert.deepEqual(bad, { "途中": 0, "結果": 0, "印": 0 }, `${RUNS} 通り・種 ${SEED}`);
}));

test("#303 計算が倒れて印だけが残っても、札を押せば、結果の付いた世界の代謝が出る。ほかの仮定の印は消さない", inModes(() => {
  const leave = (b, sc, what) => {
    assert.ok(sc.outcome && b.App.computing === sc && b.App.scenario === sc, `${what}: 結果が在るのに、計算中の印が残っている`);
    b.tick(); assert.deepEqual(b.shown(), BUSY, `${what}: 押す前は「…」`);
    const n = b.busy; b.chip("乙");
    assert.ok(b.App.computing !== sc, `${what}: 札を押すと、印が外れる`);
    assert.equal(b.busy, n, `${what}: 結果は計算し直さない`);
    b.tick(); b.reply(); b.tick();
    assert.deepEqual(b.shown(), b.right(), `${what}: 結果の付いた世界の値`);
  };
  // 順 ①: 結果の在る仮定で、替えずにライブを閉じる。その答えは来ない
  const one = opened(), sc = one.App.scenario;
  reopen(one, goLive(one)); take(one, (j) => j.sc.label === "乙");
  leave(one, sc, "順 ①");
  // 順 ②: 幾何のみで頼んだ答えが来ないまま戻し、始めの pace反映 の答えで結果が付く
  const two = opened(); two.apply(45); const next = two.App.scenario;
  two.setCore(true); two.chip("乙"); take(two, pre("乙", true));
  two.setCore(false); take(two, pre("乙", false))(PTS);
  for (const geom of [true, false]) take(two, (j) => j.sc.actual && j.geom === geom)(PTS);
  leave(two, next, "順 ②");
  // 順 ③: 乙の計算中に、結果の在る甲の札を押す
  const three = opened(); three.apply(45); three.chip("甲");
  assert.ok(three.App.computing === byLabel(three, "乙") && three.App.scenario.outcome, "順 ③: 乙の印は、残る");
}));
