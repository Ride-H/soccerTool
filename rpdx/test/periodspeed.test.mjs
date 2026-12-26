// #226 陣地の入れ替え（後半と延長後半の始まり）を、表示の速さと走行距離に数えない。
// 選手の位置は、始まりの瞬間に反対の陣地へ移る。2 点の差から出す速さと距離が、これを動きと数えていた。
// 比べる値は、ここで位置（stateFrozenPos）から別に計算する。前の値の控えは持たない（機械が違っても落ちない）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { SRC_ORDER } from "./load.mjs";
import { freshMaker } from "./live222.mjs";

const makeWorld = freshMaker(join(dirname(fileURLToPath(import.meta.url)), "..", "src"), SRC_ORDER);
const PERIODS = ["h1", "h2", "h3", "h4"], SWAPS = ["h2", "h4"];   // 陣地が替わるのは SWAPS の始まりだけ（延長前半は後半と同じ陣地）
const LIMIT = 9.9 * 3.6;
// 始まりからの秒。0.01 秒前の位置を読む作りなので、始まりのすぐあとを細かく見る
const AFTER = [0, 0.005, 0.01, 0.015, 0.02, 0.505, 0.52, ...Array.from({ length: 20 }, (_, i) => (i + 1) / 20)].sort((a, b) => a - b);

const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
// 1 つも無いこと。在れば、始めの 6 つと数を出す
const none = (list) => assert.equal(list.length, 0, `${list.length} 件: ${list.slice(0, 6).join("／")}`);
const everyone =(E, m) => E.teamKeys(m).flatMap((k) => m.teams[k].squad.map((q) => [k, q.no]));

// 直す前の式（在場の条件も同じ）
const oldSpeed = (E, m, sc, k, no, t) => {
  const pr = E.presenceOf(m, sc, k, no);
  if (!pr || t < pr.from + 0.6 || t > pr.to) return 0;
  return (dist(E.stateFrozenPos(m, sc, k, no, t - 0.5), E.stateFrozenPos(m, sc, k, no, t)) / 0.5) * 3.6;
};

// ピリオドの始まりの 1 秒を、出ている全員で見る。
// over = 上限を超えた／wrong = 入れ替えのあとの位置だけから出した速さと違う／changed = 前の値のままのはずが違う
const scan = (R, name, m, periods = PERIODS) => {
  const E = R.engine, sc = E.actualScenario(m), out = { over: [], wrong: [], changed: [], few: [], leavers: [] };
  E.clearCaches();
  for (const h of periods) {
    if (!m.time[h]) continue;
    const s = m.time[h].start, s0 = s + 0.02, swap = SWAPS.includes(h);
    let compared = 0, kept = 0;
    const moving = new Set();
    for (const [k, no] of everyone(E, m)) {
      const pr = E.presenceOf(m, sc, k, no);
      if (!pr || pr.from > s + 0.4 || pr.to < s) continue;
      if (pr.to === s) out.leavers.push(`${name} ${k}${no}`);
      const stays = pr.from < s - 0.6 && pr.to > s + 0.6;
      for (const d of AFTER) {
        const t = s + d, who = `${name} ${h} ${k}${no} 始まり+${d}秒`;
        const v = E.speedKmh(m, sc, k, no, t);
        if (!(v >= 0 && v <= LIMIT)) out.over.push(`${who}: ${v.toFixed(1)}km/h`);
        if (!swap || d < 0.01 || d >= 0.52) {
          kept++;
          const w = oldSpeed(E, m, sc, k, no, t);
          if (v !== w) out.changed.push(`${who}: ${v} / 前の式 ${w}`);
        } else if (stays && d > 0.01) {
          const b = Math.max(t, s0 + 0.1);
          const w = (dist(E.stateFrozenPos(m, sc, k, no, s0), E.stateFrozenPos(m, sc, k, no, b)) / (b - s0)) * 3.6;
          compared++;
          if (w > 0) moving.add(k + no);
          if (!(Math.abs(v - w) <= 1e-9)) out.wrong.push(`${who}: ${v} / 位置から ${w}`);
        }
      }
    }
    if (kept < 40) out.few.push(`${name} ${h}: 前の式と比べた数 ${kept}`);
    if (swap && compared < 200) out.few.push(`${name} ${h}: 位置から出した速さと比べた数 ${compared}`);
    if (swap && moving.size < 1) out.few.push(`${name} ${h}: 動いている選手が居ない`);
  }
  return out;
};

// 前半・後半・延長を 1〜2 分に縮めた自作の試合。frac = 前半の長さの、秒の端数
const shortMatch = (R, frac, extra = false) => R.generic.createMatch({
  ...R.generic.template(), seed: `short${frac}${extra}`, events: [], extra,
  added1: -44 + frac / 60, added2: -43, added3: -14, added4: -14,
});

// 走行距離の 1 歩（1 秒刻み）ごとの増えた量を、入れ替え（h = 後半か延長後半の始まり）の前後で位置と比べる
const stepProblems = (R, frac, h = "h2") => {
  const E = R.engine, m = shortMatch(R, frac, h === "h4"), sc = E.actualScenario(m), s = m.time[h].start, first = Math.floor(s) - 3;
  const out = [];
  assert.ok(Math.abs(s % 60 - frac) < 1e-6, `${h} の始まりの端数`);
  E.clearCaches();
  let seen = 0;
  for (const [k, no] of everyone(E, m)) {
    if (!E.presenceOf(m, sc, k, no)) continue;
    const at = (t) => E.stateFrozenPos(m, sc, k, no, t), D = (t) => E.distanceCovered(m, sc, k, no, t);
    const gk = m.teams[k].phases[0].assign.GK, side = (t) => Math.sign(E.stateFrozenPos(m, sc, k, gk, t).x);
    D(first + 10);              // いちばん新しい時刻では最後の 1 秒を返さないので、先まで 1 度呼ぶ
    let swaps = 0;
    for (let u = first; u < first + 7; u++) {
      const swap = side(u) !== side(u + 1);      // 入れ替えは、キーパーの居る側で見分ける（直した式を使わない）
      if (swap) swaps++;
      const want = Math.min(dist(at(swap ? s + 0.02 : u), at(u + 1)), 9.8), got = D(u + 1) - D(u);
      if (!(Math.abs(got - want) <= 0.01)) out.push(`${h} 端数 ${frac} ${k}${no} ${u}→${u + 1}: ${got.toFixed(2)}m / 位置から ${want.toFixed(2)}m`);
    }
    if (swaps !== 1) out.push(`${h} 端数 ${frac} ${k}${no}: 入れ替えをまたぐ 1 歩が ${swaps} 個`);
    seen++;
  }
  if (seen !== 22) out.push(`${h} 端数 ${frac}: 見た人数 ${seen}`);
  return out;
};

const R0 = makeWorld();      // 別に読み込んだ 1 つの世界を、下の試験で使い回す
let results = null;
const scans = () => (results ??= (() => {
  const G = R0.generic, L = R0.live, cfg = () => ({ ...G.template(), extra: true });
  const custom = G.createMatch(cfg());
  const live = L.matchOf(L.withEvent(L.create(cfg()), { t: custom.time.h3.start + 500, type: "shot", team: custom.teamOrder[0] }));
  const worlds = [...Object.values(R0.data.MATCHES).map((m) => [m.meta.id, m]), ["自作（延長つき）", custom], ["ライブ（延長つき）", live]];
  assert.equal(worlds.length, 6);
  assert.equal(worlds.filter(([, m]) => m.time.h4).length, 3, "延長後半の在る試合が 3 つ");
  const all = worlds.map(([name, m]) => scan(R0, name, m));
  return Object.fromEntries(Object.keys(all[0]).map((key) => [key, all.flatMap((r) => r[key])]));
})());

test("#226 表示の速さ: どのピリオドの始まりでも、出ている全員が 9.9m/s 以下（収録 4 試合・延長つきの自作とライブ）", () => {
  const r = scans();
  none(r.over);
  // 始まりちょうどに退く選手も見ている
  for (const who of ["wc2026-r16-arg-egy EGY8", "wc2026-r32-bra-jpn BRA20"]) assert.ok(r.leavers.includes(who), `${who} を見ていない（${r.leavers.join("・")}）`);
});

test("#226 表示の速さ: 陣地が替わるピリオドの始まりの 0.5 秒は、入れ替えのあとの動きだけから出す（0 で隠さない）", () => {
  const r = scans();
  none(r.few);
  none(r.wrong);
});

test("#226 表示の速さ: 陣地の入れ替えをまたがない時刻は、前の式と 1 ビットも違わない", () => {
  none(scans().changed);
});

test("#226 走行距離: 陣地の入れ替えをまたぐ 1 歩は、入れ替えのあとの動きだけを足す（始まりの秒に端数が在っても同じ）", () => {
  for (const h of SWAPS) for (const frac of [0, 0.5, 0.985, 0.995]) none(stepProblems(R0, frac, h));
});

test("#226 表示の速さ: 後半の始まりの 0.05 秒あとに退く選手は、退くまで 0", () => {
  const E = R0.engine, m = shortMatch(R0, 0), s = m.time.h2.start, k = m.teamOrder[0];
  const xi = Object.values(m.teams[k].phases[0].assign), no = m.teams[k].phases[0].assign[Object.keys(m.teams[k].phases[0].assign).find((x) => x !== "GK")];
  const sub = m.teams[k].squad.find((q) => !xi.includes(q.no) && q.pos !== "GK");
  const sc = E.actualScenario(m);
  sc.id = "leave"; sc.actual = false;
  sc.subs[k] = [{ t: s + 0.05, out: no, in: sub.no }];
  assert.equal(E.presenceOf(m, sc, k, no).to, s + 0.05);
  for (const d of [0.02, 0.03, 0.04, 0.05]) {
    assert.ok(oldSpeed(E, m, sc, k, no, s + d) > LIMIT, "前の式なら、入れ替えを速さに数える所を見ている");
    assert.equal(E.speedKmh(m, sc, k, no, s + d), 0, `始まり+${d}秒`);
  }
});

/* ---- 上の確かめが働いている: 直しをわざと壊すと落ちる ---- */
const SPEED_IF = "if (E.halfOf(match, t - dt - 0.01) !== E.halfOf(match, t - 0.01)) {";
const DIST_IF = "if (prev && E.halfOf(match, prevU - 0.01) !== E.halfOf(match, u - 0.01)) {";
const SPEED_S0 = 'const s0 = match.time["h" + E.periodOf(match, t)].start + 0.02;';
const DIST_S0 = 'const s0 = match.time["h" + E.periodOf(match, u)].start + 0.02;';
const across = (a, b) => `const x0 = match.time["h" + E.periodOf(match, ${b})].start + 0.02; if (${a} < x0 && x0 <= ${b}) {`;
const speedOf = (R) => scan(R, "短い試合", shortMatch(R, 0), ["h2"]);
const BROKEN = [
  ["速さ: 直しを戻す", SPEED_IF, "if (false) {", (R) => speedOf(R).over],
  ["速さ: 0.5 秒の間 0 を返す", "if (pr.to < s0 + 0.1) return 0;", "return 0;", (R) => speedOf(R).wrong],
  ["速さ: 基準を始まりちょうどにする", SPEED_S0, SPEED_S0.replace(" + 0.02", ""), (R) => speedOf(R).over],
  ["速さ: 始まりをまたぐかで見分ける", SPEED_IF, across("t - dt", "t"), (R) => speedOf(R).over],
  ["距離: 直しを戻す", DIST_IF, "if (false) {", (R) => stepProblems(R, 0)],
  ["距離: 基準を始まりちょうどにする", DIST_S0, DIST_S0.replace(" + 0.02", ""), (R) => stepProblems(R, 0)],
  ["距離: 始まりをまたぐかで見分ける", DIST_IF, across("prevU", "u").replace("if (", "if (prev && "), (R) => stepProblems(R, 0.985)],
];
test("#226 上の確かめが働いている: 直しをわざと壊した 7 通りは、どれも落ちる", () => {
  none(Object.entries(speedOf(R0)).flatMap(([key, list]) => (key === "leavers" ? [] : list)));   // 壊さなければ通る
  for (const [name, from, to, problems] of BROKEN)
    assert.ok(problems(makeWorld({ "engine.mjs": [[from, to]] })).length > 0, `${name}: 落ちなかった`);
});
