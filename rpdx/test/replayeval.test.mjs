// リプレイ評価（rpdx/tools/replay-eval.mjs）の合否が、新しい違反を「既知」として通さないことを確かめる（#247）。
// 収録 4 試合を通した 1 回は、ここでは回さない（CI の手順が 1 回だけ回す）。ここでは、
//   1. 合否の決め方（replay-judge.mjs）を、そのまま呼ぶ
//   2. 使い捨ての小さい木に本物の台本を写し、60 秒の偽の試合で動かして、終了の番号と出た字を見る
//   3. CI の手順が消えたり、失敗を消す形になったりしていないことを見る
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { MATCHES } from "./load.mjs";
import { headOf, keysOf, stepsOf } from "./ci-steps.mjs";
import { KNOWN, KNOWN_DT } from "../spec/replay-known.mjs";
import { atOf, diffNos, dtOf, exitOf, judge, rowsToWrite, show, wantNos } from "../tools/replay-judge.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/* ---------------- 使い捨ての小さい木 ---------------- */
// 偽の試合: 60 秒（前半 0〜30・後半 30〜60）・A と B が 11 人ずつ（1 番が GK）・全員止まっている。違反は CASE で 1 つずつ足す
const FAKE_LOAD = `
const C = JSON.parse(process.env.REPLAY_CASE);
const LINE = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const assign = (nos) => Object.fromEntries(nos.map((n, i) => [i ? "S" + i : "GK", n]));
const shown = (team) => {
  let nos = LINE;
  if (C.drop?.[0] === team) nos = nos.filter((n) => n !== C.drop[1]);
  if (C.swap?.[0] === team) nos = nos.map((n) => (n === C.swap[1] ? C.swap[2] : n));
  if (C.dup?.[0] === team) nos = [...nos, C.dup[1]];
  return nos;
};
const xOf = (team, no, t) => (C.jumps || []).filter((j) => j.team === team && j.no === no && j.t <= t).reduce((x, j, i) => x + (i % 2 ? -j.d : j.d), 0);
const half = (t) => (t < 30 ? 1 : C.flip ? 1 + Math.round(t * 4) % 2 : 2);
// この道具にしか無い見張りの違反（C.bad の名前で 1 つ）。場外は始めから終わりまで（途中で動かすと、速さの違反も出るため）、ほかは 10 秒の 1 点だけ
const bend = (st) => {
  const [gk, mf, , p] = st.players;   // A の 1・2・4 番
  if (C.bad === "out-x") p.x = -60;
  if (C.bad === "out-y") p.y = 40;
  if (st.t !== 10) return st;
  if (C.bad === "nan-x") p.x = NaN;
  if (C.bad === "nan-y") p.y = NaN;
  if (C.bad?.startsWith("ball-")) st.ball[C.bad.at(-1)] = NaN;
  if (C.bad === "gk-0") gk.role = "MF";
  if (C.bad === "gk-2") mf.role = "GK";
  return st;
};
const GOOD = [{ exploits: "a", severity: 1, text: "a" }, { exploits: "b", severity: 1, text: "b" }];
const ADVICE = { none: [], severity: [{ ...GOOD[0], severity: NaN }, GOOD[1]], text: [{ ...GOOD[0], text: "" }, GOOD[1]] };
const match = { time: { h1: { start: 0, end: 30 }, h2: { start: 30, end: 60 } }, subsActual: { A: [], B: [] }, events: C.goal ? [{ type: "goal", team: "A", t: C.goal, min: "1'" }] : [],
  teams: { A: { phases: [{ from: 0, assign: assign(LINE) }] }, B: { phases: [{ from: 0, assign: assign(LINE) }] } } };
export const RPDX = {
  engine: {
    actualScenario: () => ({ subs: { A: [], B: [] } }), playedRange: () => ({ t0: C.range?.[0] ?? 0, t1: C.range?.[1] ?? 60 }), teamKeys: () => ["A", "B"],
    periodOf: (m, t) => (t < 30 ? 1 : 2), rosterAt: (m, sc, team) => ({ assign: assign(shown(team)) }),
    stateAt: (m, sc, t) => bend({ t, half: half(t), ball: { x: 0, y: 0, z: 0 }, carrier: null,
      players: ["A", "B"].flatMap((team) => shown(team).map((no) => ({ team, no, role: no === 1 ? "GK" : "MF", onPitch: true,
        entering: C.entering ? 0.5 : 0, x: xOf(team, no, t), y: no * 2 + (team === "A" ? 0 : -30) }))) }),
  },
  // C.index = [時刻, A の値]。値の null は NaN（JSON に NaN は書けない）
  danger: { CRIT_AT: 75, indexAt: (m, sc, t) => ({ A: { total: C.index?.[0] === t ? C.index[1] ?? NaN : 10 }, B: { total: 10 } }) },
  tactics: { frameAnalysis: (m, st, o) => ({ suggestions: C.advice && o.team === "A" && st.t === 12 ? ADVICE[C.advice] : GOOD }) },
};
export const MATCHES = C.none ? {} : { fake: match };
`;
const FAKE_KNOWN = "export const KNOWN_DT = 0.25;\nexport const KNOWN = JSON.parse(process.env.REPLAY_CASE).known || {};\n";
const FAKE_SHAPE = `
const C = JSON.parse(process.env.REPLAY_CASE);
export const fmt = () => "60";
export const shapeVerdicts = () => {
  if (C.shape === "throw") throw new Error("わざと");
  return C.shape === "out" ? ["out", "unmeasured"].map((verdict) => ({ team: "A", key: verdict, label: "帯", issue: 1, n: 1, values: [60], verdict, detail: "標本" })) : [];
};
`;
const FAKE_REQS = 'export const REQUIREMENTS = Array.from({ length: Number(process.env.BROKEN) }, (_, i) => ({ id: "X-" + i, area: "x", status: "held", text: "約束", source: "s", checks: [] }));\n';

const tree = mkdtempSync(join(tmpdir(), "rpdx-replay-"));
after(() => rmSync(tree, { recursive: true, force: true }));
for (const d of ["tools", "spec", "test"]) mkdirSync(join(tree, "rpdx", d), { recursive: true });
for (const f of ["replay-eval.mjs", "replay-judge.mjs", "trace.mjs"]) copyFileSync(join(repo, "rpdx", "tools", f), join(tree, "rpdx", "tools", f));
for (const [f, text] of [["test/load.mjs", FAKE_LOAD], ["spec/replay-known.mjs", FAKE_KNOWN], ["tools/shape-probe.mjs", FAKE_SHAPE], ["spec/requirements.mjs", FAKE_REQS]])
  writeFileSync(join(tree, "rpdx", f), text);
const child = (tool, args, vars) => {
  const env = { ...process.env, ...vars };
  delete env.NODE_V8_COVERAGE;   // 写しの台本を、カバレッジに混ぜない
  // 終わらない形は、20 秒で切れて code が null になる
  const r = spawnSync(process.execPath, [join(tree, "rpdx", "tools", tool), ...args], { env, encoding: "utf8", timeout: 20000 });
  return { code: r.status, out: r.stdout + r.stderr };
};
const run = (c = {}, args = ["--dt=0.25"]) => child("replay-eval.mjs", args, { REPLAY_CASE: JSON.stringify(c) });
const trace = (broken) => child("trace.mjs", [], { BROKEN: String(broken) });
const is = (r, code, ...words) => {
  assert.equal(r.code, code, r.out);
  assert.ok(r.out.includes(code ? "\n不合格 — " : "\n合格 — "), r.out);
  for (const w of words) assert.ok(w instanceof RegExp ? w.test(r.out) : r.out.includes(w), `「${w}」が出る:\n${r.out}`);
};
// 0.25 秒刻みで、ちょうど v [m/s] になる飛び
const jump = (team, no, t, v) => ({ team, no, t, d: v * 0.25 });
const row = (at, v) => ({ at, v, issue: 178, reason: "分かっている" });

/* ---------------- 合否の決め方 ---------------- */
const speed = (team, no, t, v) => ({ kind: "speed", msg: `t=${t} ${team}#${no}`, team, no, t, v });
const names = (list) => list.map((g) => g.at ?? (g.team ? atOf(g) : g.msg));
const split = (ng, rows, use = true) => {
  const j = judge(ng, rows, use);
  assert.deepEqual(j.bad, [...j.fresh, ...j.worse, ...j.gone], "不合格の元は、新しい・高くなった・直ったのに残る、の 3 つ");
  return [names(j.fresh), names(j.known), names(j.worse), names(j.gone), names(j.lower)];
};

test("リプレイ評価の判定: 既知 10 件のあとの新しい 3 件を見つける（#247）", () => {
  const ts = Array.from({ length: 10 }, (_, i) => 5 + i), late = [20, 21, 22];
  const known = ts.map((t) => row(`A#2@${t}`, 10.64));
  const ng = [...ts.map((t) => speed("A", 2, t, 10.64)), ...late.map((t) => speed("B", 9, t, 10.02))];
  const j = split(ng, known);
  assert.deepEqual(j[0], ["B#9@20", "B#9@21", "B#9@22"]);
  assert.equal(j[1].length, 10);
  // 本物の台本でも
  const jumps = [...ts.map((t) => jump("A", 2, t, 10.64)), ...late.map((t) => jump("B", 9, t, 10.02))];
  is(run({ jumps, known: { fake: known } }), 1, "新規 3／高くなった 0／直ったのに残る 0", "既知 10／", "t=22 B#9 が 10.02m/s（上限 9.9）", '{ at: "B#9@22", v: 10.02 }');
  is(run({ jumps: jumps.slice(0, 10), known: { fake: known } }), 0, "新規 0／高くなった 0／直ったのに残る 0", "既知 10／", "・既知 #178: t=5 A#2");
});

test("リプレイ評価の判定: 名指しに無い組は、速さに関わらず新しい違反（選手・時刻・試合が 1 つでも違えば既知でない）（#247）", () => {
  const rows = [row("EGY#12@916.75", 10.64)], hit = speed("EGY", 12, 916.75, 10.643);
  assert.deepEqual(split([hit], rows), [[], ["EGY#12@916.75"], [], [], []]);
  for (const g of [speed("BRA", 9, 900, 10.02), speed("EGY", 12, 917, 10.643), speed("EGY", 12, 916.5, 10.643), speed("ARG", 12, 916.75, 10.643), speed("EGY", 1, 916.75, 10.643)])
    assert.deepEqual(split([hit, g], rows), [[atOf(g)], ["EGY#12@916.75"], [], [], []], atOf(g));
  // 速度でない違反は、名指しと同じ選手・時刻でも既知にならない
  assert.deepEqual(judge([hit, { ...hit, kind: "nan" }], rows, true).fresh.map((g) => g.kind), ["nan"]);
  assert.deepEqual(split([hit, { kind: "roster", msg: "t=1 A に #9 が居ない" }], rows)[0], ["t=1 A に #9 が居ない"]);
  // 一覧を使わない回は、全部が新しい。残りも見ない
  assert.deepEqual(split([hit], [...rows, row("ESP#7@7145", 11.04)], false), [["EGY#12@916.75"], [], [], [], []]);
  // 別の試合の一覧に在る組は、既知でない（その試合の一覧だけを見る）
  is(run({ jumps: [jump("A", 2, 10, 10.64)], known: { fake: [], other: [row("A#2@10", 10.64)] } }), 1, "新規 1／");
});

test("リプレイ評価の判定: 新しい・高くなった・直ったのに残る、は 1 つずつで不合格（#247）", () => {
  const rows = [row("A#2@10", 10.64)];
  const known = { fake: rows }, at = (v) => ({ jumps: [jump("A", 2, 10, v)], known });
  // 境: 既知 ＋ 0.04 は合格・＋ 0.06 は不合格
  assert.deepEqual(split([speed("A", 2, 10, 10.68)], rows), [[], ["A#2@10"], [], [], []]);
  assert.deepEqual(split([speed("A", 2, 10, 10.70)], rows), [[], [], ["A#2@10"], [], []]);
  assert.deepEqual(split([speed("A", 2, 10, 10.64)], [{ at: "A#2@10" }])[2], ["A#2@10"], "`v` を書き忘れた行は、既知にしない");
  assert.deepEqual(split([], rows), [[], [], [], ["A#2@10"], []]);
  assert.deepEqual(split([speed("A", 2, 10, 10.58)], rows), [[], ["A#2@10"], [], [], ["A#2@10"]], "下がったのは知らせるだけ");
  assert.deepEqual(split([speed("A", 2, 10, 10.60)], rows)[4], [], "0.05 までは知らせない");
  is(run(at(10.68)), 0, "既知 1／");
  is(run({ jumps: [jump("B", 3, 12, 10.02), jump("A", 2, 10, 10.64)], known }), 1, "新規 1／高くなった 0／直ったのに残る 0", "✖ t=12 B#3 が 10.02m/s",
    "まず直す。直せないと決まった物だけ、`issue` と `reason` を書いて足す（rpdx/spec/replay-known.mjs）", '{ at: "B#3@12", v: 10.02 }');
  is(run(at(10.70)), 1, "新規 0／高くなった 1／直ったのに残る 0", "✖ 既知の値より高い: t=10 A#2 が 10.70m/s（上限 9.9）・一覧の値 10.64", '{ at: "A#2@10", v: 10.7 }');
  is(run({ known }), 1, "新規 0／高くなった 0／直ったのに残る 1", "✖ 直ったのに一覧に残る: A#2@10", "一覧から消す行（rpdx/spec/replay-known.mjs）", '{ at: "A#2@10", v: 10.64 }');
  is(run(at(10.5)), 0, "`v` を 10.50 に下げてよい", "既知 1／");
  // 一覧に書く行は、速度の違反だけ
  assert.deepEqual(rowsToWrite(judge([speed("A", 2, 10, 10.7), speed("B", 3, 12, 10.02), { kind: "roster", msg: "x" }], rows, true)),
    ['{ at: "B#3@12", v: 10.02 }', '{ at: "A#2@10", v: 10.7 }']);
});

test("リプレイ評価と trace: 終了の番号は 0 か 1。違反が 256 件でも 0 に戻らない（#247）", () => {
  assert.deepEqual([exitOf([0, 0]), exitOf([0, 1]), exitOf([256]), exitOf([]), exitOf([NaN])], [0, 1, 1, 1, 1]);
  const jumps = Array.from({ length: 256 }, (_, i) => jump(i % 2 ? "A" : "B", 2 + (i >> 1) % 10, 1 + Math.floor(i / 20) * 0.5, 20));
  is(run({ jumps }), 1, "新規 256／", "ほか 248 件");
  const t = trace(256);
  assert.equal(t.code, 1, t.out.slice(0, 400));
  assert.ok(t.out.includes("トレーサビリティ NG 256 件"), t.out.slice(0, 400));
  assert.equal(trace(1).code, 1);
  assert.equal(trace(0).code, 0);
});

test("リプレイ評価: 出すときだけ 8 件で切り、切った数を書く（#247）", () => {
  const n = (k) => Array.from({ length: k }, (_, i) => `v${i}`);
  assert.deepEqual(show(n(8)), n(8));
  assert.deepEqual(show(n(9)), [...n(8), "ほか 1 件"]);
  const r = run({ jumps: Array.from({ length: 9 }, (_, i) => jump("A", 2, 5 + i, 12)) });
  is(r, 1, "新規 9／");
  assert.equal(r.out.split("ほか 1 件").length - 1, 2, `違反と、一覧に書く行の 2 つ:\n${r.out}`);
});

/* ---------------- 居るはずの番号 ---------------- */
// 先発・交代・出た人の数・人数の変わり方。数は、記録から手で数えた物
const PEOPLE = {
  "wc2026-r32-bra-jpn": { BRA: [11, 4, 15, [11]], JPN: [11, 5, 16, [11]] },
  "wc2026-r16-arg-egy": { ARG: [11, 5, 16, [11]], EGY: [11, 4, 15, [11]] },
  "wc2026-sf-fra-esp": { FRA: [11, 5, 16, [11]], ESP: [11, 5, 16, [11]] },
  "wc2026-final-esp-arg": { ESP: [11, 6, 17, [11]], ARG: [11, 6, 17, [11, 10]] },
};

test("リプレイ評価: 収録 4 試合の居るはずの番号を、先発・交代・退場から数える（#247）", () => {
  assert.deepEqual(Object.keys(MATCHES).sort(), Object.keys(PEOPLE).sort());
  for (const [id, m] of Object.entries(MATCHES)) for (const [team, want] of Object.entries(PEOPLE[id])) {
    const subs = m.subsActual[team], ends = Object.values(m.time).at(-1).end;
    const marks = [...new Set([0, ...subs.map((s) => s.t), ...(m.outagesActual?.[team] || []).map((o) => o.t), ends])].sort((a, b) => a - b);
    const at = marks.map((t) => wantNos(m, team, t));
    for (const nos of at) assert.deepEqual(nos, [...new Set(nos)].sort((a, b) => a - b), `${id} ${team}: 小さい順・重なり無し`);
    const sizes = at.map((nos) => nos.length).filter((n, i, a) => n !== a[i - 1]);
    assert.deepEqual([wantNos(m, team, 0).length, subs.length, new Set(at.flat()).size, sizes], want, `${id} ${team}`);
  }
  // 時刻の境: 退場（後半の始め ＋ 48 分 2 秒）と交代（後半の始め ＋ 21 分）は、ちょうどの時刻から効く
  const fin = MATCHES["wc2026-final-esp-arg"], red = fin.time.h2.start + 48 * 60 + 2;
  assert.deepEqual([red - 0.25, red].map((t) => wantNos(fin, "ARG", t)).map((nos) => [nos.length, nos.includes(24)]), [[11, true], [10, false]]);
  const bra = MATCHES["wc2026-r32-bra-jpn"], sub = bra.time.h2.start + 21 * 60;
  assert.deepEqual([sub - 0.25, sub].map((t) => wantNos(bra, "JPN", t)).map((nos) => [nos.includes(10), nos.includes(2), nos.length]), [[true, false, 11], [false, true, 11]]);
});

test("リプレイ評価: 退場の記録（outagesActual）は、出来事の red の行と、チーム・番号・時刻が同じ（#247）", () => {
  let seen = 0;
  for (const [id, m] of Object.entries(MATCHES)) {
    const reds = m.events.filter((e) => e.type === "red").map((e) => `${e.team}#${e.no}@${e.t}`);
    const outs = Object.entries(m.outagesActual || {}).flatMap(([team, list]) => list.map((o) => `${team}#${o.no}@${o.t}`));
    assert.deepEqual(outs.sort(), reds.sort(), id);
    seen += reds.length;
  }
  assert.equal(seen, 1, "収録した退場は 1 つ");
});

test("リプレイ評価: 画面に居る番号が 1 つでも違えば不合格（エンジンの名簿とは比べない）（#247）", () => {
  const nos = [1, 7, 9];
  assert.equal(diffNos([9, 1, 7], nos), "");
  assert.equal(diffNos([1, 7, 7, 20], nos), "#9 が居ない・#20 が余分・#7 が 2 人");
  assert.equal(diffNos([1, 7, 7, 9], nos), "#7 が 2 人");
  // 名簿と画面が同じ形で 1 人減る・出ていない人に替わる・11 人がそろったうえで 1 人がもう 1 つ居る
  is(run({ drop: ["A", 5] }), 1, "✖ t=0 A に #5 が居ない");
  is(run({ swap: ["A", 5, 15] }), 1, "✖ t=0 A に #5 が居ない・#15 が余分");
  is(run({ dup: ["A", 7] }), 1, "✖ t=0 A に #7 が 2 人");
  is(run(), 0, "既知 0／");
});

/* ---------------- この道具にしか無い見張り ---------------- */
test("リプレイ評価: 座標の欠け・場外・GK・危険度・助言・得点の前は、どれも違反 1 つで不合格（#247）", () => {
  // 違反が「新規 1」だけ = ほかの種類に助けられずに落ちている（場外は、始めから終わりまでの 241 点）
  const one = (c, word, n = 1) => is(run(c), 1, `新規 ${n}／高くなった 0／直ったのに残る 0`, `✖ ${word}`);
  for (const bad of ["nan-x", "nan-y"]) one({ bad }, "t=10 A#4 の座標が NaN");
  for (const bad of ["ball-x", "ball-y", "ball-z"]) one({ bad }, "t=10 ボール座標が NaN");
  one({ bad: "out-x" }, "t=0 A#4 が場外 (-60.0,8.0)", 241);
  one({ bad: "out-y" }, "t=0 A#4 が場外 (0.0,40.0)", 241);
  for (const bad of ["gk-0", "gk-2"]) one({ bad }, "t=10 A の GK が 1 人でない");
  one({ index: [12, null] }, "t=12 危険度が NaN（A）");
  one({ index: [12, 101] }, "t=12 危険度が範囲外 101.0（A）");
  one({ index: [12, -1] }, "t=12 危険度が範囲外 -1.0（A）");
  one({ advice: "none" }, "助言が空の標本が 1/22 件");
  one({ advice: "severity" }, "t=12 助言の severity が NaN（A）");
  one({ advice: "text" }, "t=12 助言の本文が空（A）");
  // 得点は 20 秒。窓は 6〜21 秒の 1 秒ごと。13 秒は、6 秒ごとの走査が当たらない時刻
  one({ goal: 20 }, "1' のゴール直前に CRITICAL へ達していない（peak 10.0 < 75）");
  one({ goal: 20, index: [13, null] }, "1' のゴール直前の危険度に NaN が在る");
  is(run({ goal: 20, index: [13, 80] }), 0, "新規 0／");
});

test("リプレイ評価: 速さの線は、上限 9.9 に余り 0.05 を足した所（#247）", () => {
  is(run({ jumps: [jump("A", 2, 10, 9.94)] }), 0, "新規 0／");
  is(run({ jumps: [jump("A", 2, 10, 9.96)] }), 1, "新規 1／", "t=10 A#2 が 9.96m/s（上限 9.9）");
});

/* ---------------- 見ていないのに合格しない ---------------- */
test("リプレイ評価: 見ていないのに合格にならない（試合の名前・刻み・比べ忘れ・形の道具）（#247）", () => {
  const stops = (r, ...words) => { assert.equal(r.code, 1, r.out); for (const w of words) assert.ok(r.out.includes(w), r.out); };
  stops(run({}, ["--match=nope"]), "「nope」という試合は無い（在るのは fake）");
  is(run({}, ["--match=fake"]), 0, "見た試合 1");
  is(run({ none: true }), 1, "見た試合 0");
  for (const dt of ["abc", "0", "-1", "1.5", ""]) stops(run({}, [`--dt=${dt}`]), `刻み（--dt）は、0 より大きく 1 以下の数で書く: 「${dt}」`);
  assert.deepEqual([dtOf("0.25"), dtOf("1"), dtOf("60", "dtSlow", 60)], [{ dt: 0.25 }, { dt: 1 }, { dt: 60 }]);
  for (const dt of ["abc", "0", "61", ""]) stops(run({}, [`--dtSlow=${dt}`]), `刻み（--dtSlow）は、0 より大きく 60 以下の数で書く: 「${dt}」`);
  // 走査が、試合の始めから終わりまでに足りない
  is(run({ range: [0, 50] }), 1, "新規 1／", "見た時刻が 0〜50 秒（試合は 0〜60 秒）");
  is(run({ range: [10, 60] }), 1, "新規 1／", "見た時刻が 10〜60 秒（試合は 0〜60 秒）");
  is(run({}, ["--dt=0.7"]), 0, "見た試合 1");
  // 時刻は比べるが、全員が入る途中で、比べた組が 0
  is(run({ entering: true }), 1, "新規 1／", "速さを 1 組も比べていない");
  // 後半だけ比べない（前半は比べているので、組の数だけでは見つからない）
  is(run({ flip: true }), 1, "新規 1／", /前の点と比べなかった時刻が \d+ 個（ピリオドの数 2 と同じはず）/);
  is(run({ known: { typo: [] } }), 1, "無い試合の名前 1", "✖ 一覧に、収録していない試合の名前が在る: typo");
  is(run({ shape: "throw" }), 1, "新規 1／", "形状プローブを実行できない: わざと");
  is(run({ shape: "out" }), 0, "未充足の帯 2", "△ A 帯 60（#1）", "△ A の帯が測れていない（標本）");
});

test("リプレイ評価: 一覧は同じ刻みのときだけ使う。既定の刻みは一覧と同じ（#247）", () => {
  // 0.5 秒刻みでも、一覧の値とちょうど同じ速さに見える飛び。一覧を使えば合格になってしまう形
  const c = { jumps: [{ team: "A", no: 2, t: 10, d: 5.32 }], known: { fake: [row("A#2@10", 10.64)] } };
  const r = run(c, ["--dt=0.5"]);
  is(r, 1, "新規 1／高くなった 0／直ったのに残る 0", "この刻みの一覧は無い", "刻み 0.5 秒", "約 5.0m より小さい飛びは見えない");
  assert.ok(!r.out.includes("{ at:"), "別の刻みでは、一覧に書く行を出さない");
  is(run({ known: c.known }, ["--dt=0.5"]), 0, "直ったのに残る 0");
  is(run({ jumps: [jump("A", 2, 10, 10.64)], known: c.known }, []), 0, "刻み 0.25 秒", "\n止まっている選手なら、約 2.5m より小さい飛びは見えない\n");
});

test("リプレイ評価の既知の一覧: 2 行だけで、どの行にも Issue と原因が在る（#247）", () => {
  assert.equal(KNOWN_DT, 0.25);
  const rows = Object.entries(KNOWN).flatMap(([id, list]) => list.map((r) => ({ id, ...r })));
  assert.deepEqual(rows.map((r) => `${r.id} ${r.at}`), ["wc2026-r16-arg-egy EGY#12@916.75", "wc2026-final-esp-arg ESP#7@7145"]);
  for (const r of rows) {
    assert.ok(MATCHES[r.id], `${r.id}: 収録した試合`);
    assert.ok(Number.isFinite(r.v) && r.v > 9.95, `${r.at}: v`);
    assert.ok(Number.isInteger(r.issue) && r.issue > 0, `${r.at}: issue`);
    assert.ok(typeof r.reason === "string" && r.reason.trim().length >= 10, `${r.at}: reason は 10 字以上`);
  }
});

/* ---------------- CI ---------------- */
test("CI がリプレイ評価を 1 回だけ、そのままのコマンドで動かす（#247）", () => {
  const yml = readFileSync(join(repo, ".github", "workflows", "ci.yml"), "utf8");
  const CMD = "node rpdx/tools/replay-eval.mjs --dt=0.25";
  assert.equal(yml.split("replay-eval").length - 1, 1, "呼ぶ所は、CI の全部で 1 つ");
  const steps = stepsOf(yml, "unit"), at = (pred) => steps.findIndex(pred), i = at((s) => s.run === CMD);
  assert.ok(i >= 0, "単体の試験のジョブに在り、コマンドに何も足さない（|| true や --match= を足さない）");
  assert.deepEqual(keysOf(steps[i]), ["name", "timeout-minutes", "run"], "条件・環境変数・失敗を消す指定が無い");
  assert.match(steps[i].text, /^ {8}timeout-minutes: 10$/m);
  const build = at((s) => s.run === "node rpdx/build.mjs"), digest = at((s) => s.name === "Record dist digest");
  assert.ok(build >= 0 && build < i && i < digest, "組み立てのあと・指紋の前");
  // ジョブごと飛ばす形・失敗を消す形（まとめのジョブと名前は ci-jobs.test.mjs が見る）
  const head = headOf(yml, "unit");
  for (const k of ["if", "continue-on-error"]) assert.ok(!(k in head), `unit の頭に ${k} が無い`);
});
