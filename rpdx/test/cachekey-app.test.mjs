// #216 画面の側の控えと、使っているシナリオの書き換え。
// 画面の部品はブラウザーの中でしか動かないので、2 通りで見る:
//   (1) 文字として調べる — 直接書く行・控えの鍵が、決めた形から増えたら落ちる
//   (2) 必要な定義だけを取り出し、偽の画面・偽の時計・偽の曲線計算で動かす
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { RPDX, MATCH, MATCHES } from "./load.mjs";

const { engine: E, danger: D, subs: S, generic: G } = RPDX;
const appDir = join(dirname(fileURLToPath(import.meta.url)), "..", "app");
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
  assert.deepEqual(linesOf(/new WeakMap/), ["ui.mjs: shownScore: new WeakMap(),"], "物体で引くのは、前に知らせた点数だけ（計算の控えではない）");
  assert.deepEqual(linesOf(/\.(?:get|set|has)\(\s*(?:sc\d?|scenario|next(?:Sc)?|activeScenario\(\)|App\.scenario|E\.actualScenario\([^)]*\))\s*[,)]/).filter((l) => !/\bApp\.shownScore\./.test(l)), []);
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

/* ------------------------------ 取り出して動かす ------------------------------ */

const NAMES = ["App", "teamOrder", "activeScenario", "isSim", "forkIfActual", "replaceScenario", "refreshScenario", "computeOutcome",
  "curveStore", "curveKeyOf", "ensureCurveFor", "activeCurve", "trailCache", "errText", "ATTR_KEYS", "closeInspEdit", "inspEditSame", "canDismissAt", "dismissLabel", "autoShapeLabel", "buildInspEdit", "commitRosterEdit"];
// 偽の画面。曲線の計算は待ち行列に入れ、flush で 1 つずつ終わらせる。結果の点数は score で決める
const bench = (match, { worker = false } = {}) => {
  const els = new Map(), log = [], jobs = [], timers = [], toasts = [], attached = [];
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
    D: { ...D, curveAsync: (m, sc, o, progress, done) => jobs.push({ m, sc, o, done }) },
    SIM: { attach: (m, sc) => {
      attached.push(sc);
      const changed = Object.keys(real).some((k) => st.score[k] !== real[k]);
      return (sc.outcome = { sig: changed ? 5 : 0, score: { ...st.score }, actualScore: { ...real }, added: changed ? [{}] : [], removed: [] });
    } },
    $, CSS: { escape: String }, EMPTY: "", markup: () => "", putMarkup: () => {}, document: { activeElement: null },
    toast: (text, kind) => toasts.push(text), workerCurve: () => worker, liveState: { session: null },
    setTimeout: (f, ms) => { timers.push({ f, ms }); },
    dropEngineCaches: mark("drop"), renderOutcome: (busy) => log.push({ name: busy ? "compute" : "render", scenario: app.App.scenario }),
    ...Object.fromEntries(["buildScenarioChips", "buildSubList", "buildRoster", "drawEditor", "buildStatic", "updateSubSlots", "selectPlayer"].map((k) => [k, mark(k)])),
  };
  const defs = NAMES.filter((n) => defOf(UI, n));
  const app = new Function(...Object.keys(env), `let rosterEdit = null, inspEdit = null;\n${defs.map((n) => defOf(UI, n)).join("\n")}\nreturn { ${defs.join(", ")} };`)(...Object.values(env));
  const step = () => jobs.shift().done([{ t: 0, v: {} }]);
  return { ...app, $, log, jobs, timers, toasts, attached, st, ranges, step, flush: () => { while (jobs.length) step(); }, count: (name) => log.filter((x) => x.name === name).length };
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
//   instant: true なら、はじめからその場で答える
const panel = (match, { instant = false } = {}) => {
  const els = new Map(), jobs = [], waits = [], asked = [], results = [], toasts = [], known = new Set(), nos = new Map();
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
  const b = { $, jobs, waits, asked, results, toasts, score: up(1), up, moved: 0, busy: 0, clock: 1000 };
  const stubs = ["buildSubList", "buildRoster", "drawEditor", "buildStatic", "updateSubSlots", "dropEngineCaches", "putMarkup", "putStyle", "kitCss", "seriesCss", "cssNum", "fmtDist", "markup"];
  const env = {
    R: { ...RPDX, data: { ...RPDX.data, MATCH: match } }, S, G, F: RPDX.formations, SCN: RPDX.scenlib, PSY: { clearCaches() {} },
    E: { ...E, distanceCovered: () => { b.moved++; return 0; }, fatigueOf: () => 0, eventsOf: () => [] },
    D: { ...D, curveAsync: (m, sc, o, progress, done) => jobs.push(done) },
    SIM: { attach: (m, sc) => { results.push(sc); return (sc.outcome = { sig: 5, score: { ...b.score }, actualScore: { ...real }, added: [{}], removed: [] }); } },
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
  b.asked.length = b.results.length = b.toasts.length = b.busy = 0;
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

test("#216 選手の欄: 操作が断られて、結果の無い仮定が選ばれたままになっても、代謝の欄が「…」で止まらない", () => {
  const b = opened();
  b.chip("実試合"); b.App.t = 5000; b.selectPlayer("BRA", 9); b.settle();        // 9 番は、もう交代で退いている
  b.buildInspEdit(); b.$("#edDismiss").onclick();
  assert.deepEqual([b.toasts.length, b.App.scenario && b.App.scenario.outcome, b.jobs.length], [1, null, 0], "退場は断られ、結果の無い仮定が選ばれ、計算は始まっていない");
  b.settle();
  assert.deepEqual(b.shown(), b.right(), "結果の計算が始まっていないのに、待ち続けている");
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

test("#216 選手の欄: 同じ仮定の計算が 2 つ重なっても（支配核を続けて 2 回切り替える）、最後の結果の代謝の値になる", () => {
  const b = opened();
  try {
    b.setCore(true); b.setCore(false);
    b.score = b.up(2);
    b.until(() => b.busy === 2);
    b.tick();
    assert.deepEqual([b.results.length, b.shown()], [0, BUSY], "計算が 2 つ動いている");
    b.until(() => b.results.length === 1);
    assert.ok(b.jobs.length > 0, "1 つ目が終わり、2 つ目はまだ途中");
    b.tick(); b.reply(); b.tick();
    const first = b.right();
    b.score = b.up(3);
    b.settle();
    assert.equal(b.results.length, 2, "2 つとも終わった");
    assert.notDeepEqual(b.right(), first, "2 つの結果で、値が違う");
    assert.notDeepEqual(b.shown(), first, "1 つ目の結果の値が残っている");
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
