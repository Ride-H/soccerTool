// #117 守備構造解析 v1 — 守備側帰属ビュー(v1a)＋守備ブロック読み出し(v1b)・読み取り専用
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { RPDX, MATCH, MATCHES, SRC_ORDER } from "./load.mjs";
import { freshMaker } from "./live222.mjs";

const E = RPDX.engine, T = RPDX.tactics, S = RPDX.subs;
const ESPFRA = MATCHES["wc2026-sf-fra-esp"];

test("#117 v1a: 帰属ビュー — 守備の物語が数値化される（ESPは被CPR/被TRVが小さい）", () => {
  const prof = T.defenseProfile(ESPFRA, null);
  const c = prof.conceded;
  assert.ok(prof.samples > 30);
  assert.ok(c.ESP.CPR < c.FRA.CPR, `被CPR: ESP ${c.ESP.CPR} < FRA ${c.FRA.CPR}`);
  assert.ok(c.ESP.TRV < c.FRA.TRV * 0.75, `被TRV(カウンター抑止): ESP ${c.ESP.TRV} << FRA ${c.FRA.TRV}`);
  for (const k of E.teamKeys(ESPFRA))
    for (const v of Object.values(c[k])) assert.ok(v >= 0 && isFinite(v));
});

test("#117 v1b: ブロック — 非保持時のみ・GK除外・低ブロックの判別（JPN vs BRA）", () => {
  const bJ = T.defenseBlock(MATCH, null, "JPN");
  const bB = T.defenseBlock(MATCH, null, "BRA");
  assert.ok(bJ && bB);
  assert.ok(bJ.lineHeight < bB.lineHeight - 5, `JPN低ブロック line ${bJ.lineHeight} << BRA ${bB.lineHeight}`);
  assert.ok(bJ.depth < bB.depth - 10, `JPNコンパクト depth ${bJ.depth} << BRA ${bB.depth}`);
  // 値域
  for (const b of [bJ, bB]) {
    assert.ok(b.lineHeight > 0 && b.lineHeight < 52.5);
    assert.ok(b.width > 0 && b.width < 68 && b.depth > 0 && b.depth < 105);
    assert.ok(b.centralClosure >= 0 && b.centralClosure <= 1);
  }
});

test("#117 v1b: 保持中は null（非保持時のみの読み出し）", () => {
  const range = E.playedRange(MATCH);
  let nulls = 0, vals = 0;
  for (let t = range.t0 + 60; t < range.t1; t += 97) {
    const c = E.carrierAt(MATCH, null, t);
    if (!c || c.mode !== "hold") continue;
    const b = T.defenseBlockAt(MATCH, null, c.team, t);
    if (b === null) nulls++; else vals++;
  }
  assert.ok(nulls > 20 && vals === 0, `保持側は常にnull (null=${nulls}, val=${vals})`);
});

test("#117 #106接続: def 上書きで中央閉鎖度が上がる（dwDefがレーン遮断に効く）", () => {
  const act = E.actualScenario(MATCH);
  const plain = S.createScenario(MATCH, "p", act);
  const wall = S.createScenario(MATCH, "w", act);
  wall.attrOverrides = { JPN: { 22: { def: 99 }, 3: { def: 99 }, 21: { def: 99 }, 24: { def: 99 }, 15: { def: 99 } } };
  const c0 = T.defenseBlock(MATCH, plain, "JPN").centralClosure;
  const c1 = T.defenseBlock(MATCH, wall, "JPN").centralClosure;
  assert.ok(c1 > c0, `中央閉鎖 ${c0}→${c1}`);
});

test("#117 読み取り専用・決定論: 呼び出し前後で世界不変・同一入力=同一出力", () => {
  const act = E.actualScenario(MATCH);
  const sig = () => E.stateAt(MATCH, act, 3000).players.map(p => [p.team, p.no, +p.x.toFixed(6)]);
  const before = sig();
  const p1 = T.defenseProfile(MATCH, null);
  const b1 = T.defenseBlock(MATCH, null, "JPN");
  assert.deepEqual(sig(), before, "世界状態は不変（読み取り専用）");
  assert.deepEqual(T.defenseProfile(MATCH, null), p1, "決定論(profile)");
  assert.deepEqual(T.defenseBlock(MATCH, null, "JPN"), b1, "決定論(block)");
});

test("#117 全パック横断: profile/block が全収録試合で健全に算出", () => {
  for (const m of Object.values(MATCHES)) {
    const prof = T.defenseProfile(m, null);
    assert.ok(prof.samples > 20, m.meta.id);
    for (const k of E.teamKeys(m)) {
      const b = T.defenseBlock(m, null, k);
      assert.ok(b && b.samples > 5, `${m.meta.id} ${k}`);
    }
  }
});

/* ---- #214 守備ブロックの向き: どのピリオドでも、自ゴールの側から測る ---- */

// 前の試験の控えに左右されないように、別に読み込んだ世界で見る
const makeWorld = freshMaker(join(dirname(fileURLToPath(import.meta.url)), "..", "src"), SRC_ORDER);
const FINAL_ID = "wc2026-final-esp-arg";
const FIX = 'const half = E.halfOf(match, t) === 1 ? "h1" : "h2";';
const OLD = 'const half = t < match.time.h2.start ? "h1" : "h2";';
const PERIODS = ["h1", "h2", "h3", "h4"];
const MIN_COMPARED = 5;

// 高さを、向きの表（match.dir）を使わずに計算する: キーパーの居る側を自ゴールとし、近い 4 人の距離の平均
const heightFromKeeper = (st, team) => {
  const mine = st.players.filter((p) => p.onPitch && p.team === team);
  const gk = mine.find((p) => p.role === "GK");
  if (!gk) return NaN;
  const goalX = Math.sign(gk.x) * 52.5;
  const d = mine.filter((p) => p.role !== "GK").map((p) => Math.abs(p.x - goalX)).sort((a, b) => a - b).slice(0, 4);
  return d.reduce((a, b) => a + b, 0) / d.length;
};

// ピリオド × チームごとに 2 つの高さを比べ、合わない所と、比べた数の足りない所を返す
const heightProblems = (R, name, m, { step = 15, periods = PERIODS } = {}) => {
  const out = [], sc = R.engine.actualScenario(m);
  for (const h of periods) {
    if (!m.time[h]) continue;
    for (const k of R.engine.teamKeys(m)) {
      let n = 0, worst = 0;
      for (let t = m.time[h].start + 5; t < m.time[h].end; t += step) {
        const b = R.tactics.defenseBlockAt(m, sc, k, t);
        if (!b) continue;
        const d = Math.abs(b.lineHeight - heightFromKeeper(R.engine.stateAt(m, sc, t), k));
        if (!Number.isFinite(d)) { out.push(`${name} ${h} ${k}: ${t} 秒が測れていない`); continue; }
        n++; worst = Math.max(worst, d);
      }
      if (n < MIN_COMPARED) out.push(`${name} ${h} ${k}: 比べた数が足りない（${n}）`);
      if (worst > 0.1) out.push(`${name} ${h} ${k}: 高さが合わない（最大 ${worst.toFixed(1)}m）`);
    }
  }
  return out;
};

const finalValues = (R) => {
  const m = R.data.MATCHES[FINAL_ID], sc = R.engine.actualScenario(m), T2 = R.tactics;
  const all = Object.fromEntries(["ARG", "ESP"].map((k) => {
    const b = T2.defenseBlock(m, sc, k);
    return [k, [b.lineHeight, b.centralClosure]];
  }));
  return { ...all, argH4: T2.defenseBlock(m, sc, "ARG", { t0: m.time.h4.start + 30, t1: m.time.h4.end, step: 5 }).lineHeight };
};
// 選手の動きを変えた直しで落ちたら、先に『守備ブロックの高さ』と『向きの約束』が通ることを見る。通っていれば、前と後の値を
// 記録に書いて取り直す。どちらかが落ちていれば、向きの誤りなので、値を合わせない
const HOW_TO_REPIN = "選手の動きを変えた直しで落ちたら、先に『守備ブロックの高さ』と『向きの約束』が通ることを見る。"
  + "通っていれば、前と後の値を記録に書いて取り直す。どちらかが落ちていれば、向きの誤りなので、値を合わせない";
const FINAL_VALUES = { ARG: [13.21, 0.66], ESP: [33.06, 0.7], argH4: 13.34 };
const fresh = makeWorld();   // 下の 2 つの試験で使い回す（同じ計算を 2 度しない）

test("#214 守備ブロックの値: 決勝は延長後半も自ゴールから・延長の無い 3 試合は前と同じ", () => {
  const R = fresh;
  assert.deepEqual(finalValues(R), FINAL_VALUES, `決勝: ${HOW_TO_REPIN}`);
  const row = (samples, lineHeight, width, depth, slideGap, centralClosure) => ({ samples, lineHeight, width, depth, slideGap, centralClosure });
  const SAME = {
    "wc2026-r32-bra-jpn": { JPN: row(81, 14.85, 49.67, 36.14, 5.55, 0.71), BRA: row(34, 30.52, 42.11, 60.5, 4.54, 0.79) },
    "wc2026-r16-arg-egy": { ARG: row(44, 25.95, 40.14, 55.65, 4.14, 0.76), EGY: row(75, 14.83, 38.87, 50.45, 4.5, 0.7) },
    "wc2026-sf-fra-esp": { FRA: row(55, 23.59, 41.64, 57.73, 4.43, 0.61), ESP: row(56, 21.8, 40.7, 57.58, 4.95, 0.69) },
  };
  for (const [id, teams] of Object.entries(SAME)) {
    const m = R.data.MATCHES[id];
    assert.equal(m.time.h3, undefined, `${id} に延長は無い`);
    for (const [k, want] of Object.entries(teams)) assert.deepEqual(R.tactics.defenseBlock(m, null, k), want, `${id} ${k}: ${HOW_TO_REPIN}`);
  }
});

test("#214 守備ブロックの高さ: どのピリオドでも、キーパーの居る側から測った高さと同じ（収録 4 試合・延長つきの自作とライブ）", () => {
  const R = fresh, G = R.generic, L = R.live;
  const cfg = () => ({ ...G.template(), extra: true });
  const custom = G.createMatch(cfg());
  const live = L.matchOf(L.withEvent(L.create(cfg()), { t: custom.time.h3.start + 500, type: "shot", team: custom.teamOrder[0] }));
  const worlds = [...Object.values(R.data.MATCHES).map((m) => [m.meta.id, m]), ["自作（延長つき）", custom], ["ライブ（延長つき）", live]];
  assert.equal(worlds.length, 6);
  assert.equal(worlds.filter(([, m]) => m.time.h4).length, 3, "延長後半の在る試合が 3 つ");
  assert.deepEqual(worlds.flatMap(([name, m]) => heightProblems(R, name, m)), []);
});

test("#214 向きの約束: 決勝の 106 分の得点の球は、守る側のキーパーの居る側に在る", () => {
  const m = MATCHES[FINAL_ID], goal = m.events.find((e) => e.type === "goal");
  assert.deepEqual([goal.team, goal.min], ["ESP", "106'"]);
  const ball = m.ballAnchors.find((a) => a.t === goal.t);   // 手で書いた記録の場所
  assert.ok(ball && Math.abs(ball.x) > 50, "得点の時刻の球の記録が、ゴールの前に在る");
  // キーパーは得点の 30 秒前で見る（得点の時刻は、向きに関係なく、記録の球のそばに居るため）
  const gk = E.stateAt(m, null, goal.t - 30).players.find((p) => p.onPitch && p.team === "ARG" && p.role === "GK");
  assert.ok(gk && Math.abs(gk.x) > 20, "守る側のキーパーが、自陣に居る");
  assert.equal(Math.sign(gk.x), Math.sign(ball.x));
});

test("#214 上の確かめが働いている: 向きの直しを戻すと落ち、比べた数が足りないときも落ちる", () => {
  const broken = makeWorld({ "tactics.mjs": [[FIX, OLD]] }), m = broken.data.MATCHES[FINAL_ID];
  const bad = heightProblems(broken, "決勝", m);
  assert.deepEqual(bad.map((s) => s.split(":")[0]).sort(), ["決勝 h4 ARG", "決勝 h4 ESP"], "落ちるのは延長後半の 2 チームだけ");
  assert.ok(bad.every((s) => s.includes("高さが合わない")));
  const v = finalValues(broken);
  for (const k of Object.keys(FINAL_VALUES)) assert.notDeepEqual(v[k], FINAL_VALUES[k], `決勝の値 ${k}`);
  const few = heightProblems(RPDX, "決勝", MATCHES[FINAL_ID], { step: 400, periods: ["h3"] });
  assert.ok(few.length === 2 && few.every((s) => s.includes("比べた数が足りない")), few.join(" / "));
});
