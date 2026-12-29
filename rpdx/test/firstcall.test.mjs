// #223 どの公開関数を最初に呼んでも、ボール保持者の並びが同じ。
// 関数 1 つごとに、別に読み込んだ世界（控えが 1 つも無い）と、新しいシナリオの物体で呼ぶ。
// 控えを消して使い回すと、「控えで答えただけで、流れの生成に触れなかった」関数が合格してしまうため。
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { RPDX, MATCHES, SRC_ORDER } from "./load.mjs";
import { freshMaker } from "./live222.mjs";

const fresh = freshMaker(join(dirname(fileURLToPath(import.meta.url)), "..", "src"), SRC_ORDER);
const FINAL = "wc2026-final-esp-arg";
const { engine: E, tactics: T, duel: DUEL, subs: S } = RPDX;

/* ------------------------------ 呼び方の表 ------------------------------ */

// 総当たりにする名前空間
const TARGETS = ["engine", "tactics", "danger", "psy", "duel", "physio", "sim"];
// 総当たりにしない名前空間と、その訳
const BY_ENGINE = "ライン計算の旗は engine の中だけに在り、engine の公開関数を通してしか触れない";
const OUTSIDE = {
  VERSION: "版の文字（関数ではない）", data: "収録した試合のデータ", noise: "時刻と種だけの数の計算（試合を読まない）",
  formations: "布陣の定義", inputs: "外から来るデータの形の確認", filter: "渡された点の列の平滑化", generic: "試合の物体を作るだけ",
  subs: BY_ENGINE, live: BY_ENGINE, opponent: BY_ENGINE, policy: BY_ENGINE, uq: BY_ENGINE, scenlib: BY_ENGINE, layers: BY_ENGINE,
};

// 関数ごとの呼び方。公開の関数を足したら、ここへ 1 行足す（表に無い関数が在ると不合格）。
//   call  = 呼び方。w = { R: 世界, m: 試合, sc: シナリオ, k: チーム, no: 背番号, st: 別の世界で作った局面, at: 値の出る時刻 }
//   empty = 値が空でもよい訳（書いていない関数が空を返したら不合格）
//   whatIf = 実試合では何も計算しないので、仮定のシナリオのときだけ呼ぶ
const T0 = 1200;
const NOTHING = "値を返さない関数";
const later = (start) => new Promise((done) => start(done));
const CALLS = {
  engine: {
    playedRange: (w) => w.R.engine.playedRange(w.m),
    halfOf: (w) => w.R.engine.halfOf(w.m, T0),
    periodOf: (w) => w.R.engine.periodOf(w.m, T0),
    clockAt: (w) => w.R.engine.clockAt(w.m, T0),
    cutGain: (w) => w.R.engine.cutGain(w.m, T0, T0 + 1, true),
    trendAt: (w) => w.R.engine.trendAt(w.m, T0),
    teamKeys: (w) => w.R.engine.teamKeys(w.m),
    oppOf: (w) => w.R.engine.oppOf(w.m, w.k),
    attrsOf: (w) => w.R.engine.attrsOf(w.m, w.sc, w.k, w.no),
    nameOverrideOf: { call: (w) => w.R.engine.nameOverrideOf(w.m, w.sc, w.k, w.no), empty: "名前を上書きしていない" },
    attackSign: (w) => w.R.engine.attackSign(w.m, w.k),
    eventsOf: (w) => w.R.engine.eventsOf(w.m, w.sc),
    scoreAt: (w) => w.R.engine.scoreAt(w.m, T0, w.sc),
    isGoal: (w) => w.R.engine.isGoal({ type: "penalty", scored: true }),
    scorerOf: (w) => w.R.engine.scorerOf({ type: "penalty", kicker: w.no }),
    actualScenario: (w) => w.R.engine.actualScenario(w.m),
    scenarioHash: (w) => w.R.engine.scenarioHash(w.sc),
    scenarioKey: (w) => w.R.engine.scenarioKey(w.sc),
    renewMatchNo: { call: (w) => w.R.engine.renewMatchNo(w.m), empty: NOTHING },
    cacheKey: (w) => w.R.engine.cacheKey(w.m, w.sc),
    planCacheKey: (w) => w.R.engine.planCacheKey(w.m, w.sc),
    htCorrectionOf: (w) => w.R.engine.htCorrectionOf(w.m, { ...w.sc, opponentHt: { team: w.k, archetype: "mass" } }, w.k),
    phasesOf: (w) => w.R.engine.phasesOf(w.m, w.sc, w.k),
    tweakOf: { call: (w) => w.R.engine.tweakOf(w.sc, w.k, "GK"), empty: "配置を動かしていない" },
    outagesOf: { call: (w) => w.R.engine.outagesOf(w.m, w.sc, w.k), empty: "退場の無いチームで呼んでいる" },
    onPitchCount: (w) => w.R.engine.onPitchCount(w.m, w.sc, w.k, T0),
    rosterAt: (w) => w.R.engine.rosterAt(w.m, w.sc, w.k, T0),
    phaseRoster: (w) => w.R.engine.phaseRoster(w.m, w.sc, w.k, 0),
    presenceOf: (w) => w.R.engine.presenceOf(w.m, w.sc, w.k, w.no),
    possessionAt: (w) => w.R.engine.possessionAt(w.m, T0, w.sc),
    ballSlowAt: (w) => w.R.engine.ballSlowAt(w.m, T0),
    defensiveLineAt: (w) => w.R.engine.defensiveLineAt(w.m, w.sc, w.k, T0),
    offsideLineAt: (w) => w.R.engine.offsideLineAt(w.m, w.sc, w.k, T0),
    isOffsidePos: (w) => w.R.engine.isOffsidePos(w.m, w.sc, w.k, 30, T0),
    offsideAttackersAt: (w) => w.R.engine.offsideAttackersAt(w.m, w.sc, w.k, w.at.offside),
    chainCalmAt: (w) => w.R.engine.chainCalmAt(w.m, w.sc, T0),
    carrierAt: (w) => w.R.engine.carrierAt(w.m, w.sc, w.at.hold),
    chainStats: (w) => w.R.engine.chainStats(w.m, w.sc),
    possessionStats: (w) => w.R.engine.possessionStats(w.m, w.sc, T0),
    sequenceAt: (w) => w.R.engine.sequenceAt(w.m, w.sc, w.at.hold),
    passNetwork: (w) => w.R.engine.passNetwork(w.m, w.sc, T0),
    ballBounceHeight: (w) => w.R.engine.ballBounceHeight(0.3, 2, 0.5, 3),
    ballAt: (w) => w.R.engine.ballAt(w.m, w.sc, T0),
    fatigueOf: (w) => w.R.engine.fatigueOf(w.m, w.sc, w.k, w.no, T0),
    pressTriggerAt: (w) => w.R.engine.pressTriggerAt(w.m, w.sc, w.at.press),
    stateAt: (w) => w.R.engine.stateAt(w.m, w.sc, T0),
    editFrameAt: (w) => w.R.engine.editFrameAt(w.m, w.sc, T0),
    stateFrozenPos: (w) => w.R.engine.stateFrozenPos(w.m, w.sc, w.k, w.no, T0),
    distanceCovered: (w) => w.R.engine.distanceCovered(w.m, w.sc, w.k, w.no, 60),
    speedKmh: (w) => w.R.engine.speedKmh(w.m, w.sc, w.k, w.no, T0),
    clearCaches: { call: (w) => w.R.engine.clearCaches(), empty: NOTHING },
  },
  tactics: {
    phaseAt: (w) => w.R.tactics.phaseAt(w.m, w.sc, T0),
    clearCaches: { call: (w) => w.R.tactics.clearCaches(), empty: NOTHING },
    phaseShares: (w) => w.R.tactics.phaseShares(w.m, w.sc),
    shapeFromState: (w) => w.R.tactics.shapeFromState(w.m, w.st.hold, w.k),
    shapeMetrics: (w) => w.R.tactics.shapeMetrics(w.m, w.sc, w.k, T0),
    voronoiFromState: (w) => w.R.tactics.voronoiFromState(w.m, w.st.hold),
    voronoiShare: (w) => w.R.tactics.voronoiShare(w.m, w.sc, T0),
    frameOffside: (w) => w.R.tactics.frameOffside(w.m, w.st.hold, w.k),
    frameAnalysis: (w) => w.R.tactics.frameAnalysis(w.m, w.st.hold),
    defenseProfile: (w) => w.R.tactics.defenseProfile(w.m, w.sc, { step: 900 }),
    defenseBlockAt: (w) => w.R.tactics.defenseBlockAt(w.m, w.sc, w.k, w.at.block),
    defenseBlock: (w) => w.R.tactics.defenseBlock(w.m, w.sc, w.k, { step: 300 }),
    phaseStrip: (w) => w.R.tactics.phaseStrip(w.m, w.sc),
  },
  danger: {
    threatAt: (w) => w.R.danger.threatAt(40, 3, 1),
    setGeomOnly: { call: (w) => w.R.danger.setGeomOnly(true), empty: NOTHING },
    isGeomOnly: (w) => w.R.danger.isGeomOnly(),
    withGeom: (w) => w.R.danger.withGeom(true, () => w.R.danger.indexAt(w.m, w.sc, T0)),
    indexFor: (w) => w.R.danger.indexFor(w.m, w.st.hold, w.k),
    indexAt: (w) => w.R.danger.indexAt(w.m, w.sc, T0),
    indexSmooth: (w) => w.R.danger.indexSmooth(w.m, w.sc, T0),
    fieldAt: (w) => w.R.danger.fieldAt(w.m, w.st.hold),
    zoneField: (w) => w.R.danger.zoneField(w.m, w.st.hold),
    curve: (w) => w.R.danger.curve(w.m, w.sc, { step: 600 }),
    curveAsync: (w) => later((done) => w.R.danger.curveAsync(w.m, w.sc, { step: 600 }, null, done)),
    curveKeyOf: (w) => w.R.danger.curveKeyOf(w.m, w.sc, 600, {}),
    seqAccumAt: (w) => w.R.danger.seqAccumAt(w.m, w.sc, w.at.hold, { step: 600 }),
    clearCaches: { call: (w) => w.R.danger.clearCaches(), empty: NOTHING },
  },
  psy: {
    momentumAt: (w) => w.R.psy.momentumAt(w.m, w.sc, T0),
    playerAt: (w) => w.R.psy.playerAt(w.m, w.sc, w.k, w.no, T0),
    cnOf: (w) => w.R.psy.cnOf(50, 0.3, 0.3, 75),
    teamAt: (w) => w.R.psy.teamAt(w.m, w.sc, T0),
    decisionAt: (w) => w.R.psy.decisionAt(w.m, w.sc, w.at.hold),
    momentumCurve: (w) => w.R.psy.momentumCurve(w.m, w.sc, 600),
    clearCaches: { call: (w) => w.R.psy.clearCaches(), empty: NOTHING },
  },
  duel: {
    tackleAt: (w) => w.R.duel.tackleAt(w.m, w.sc, w.at.tackle),
    clearCaches: { call: (w) => w.R.duel.clearCaches(), empty: NOTHING },
    foulsOf: (w) => w.R.duel.foulsOf(w.m, w.sc),
    aerialAt: (w) => w.R.duel.aerialAt(w.st.aerial),
    shieldAt: (w) => w.R.duel.shieldAt(w.st.shield),
  },
  physio: {
    ecCost: (w) => w.R.physio.ecCost(0.1),
    clearCaches: { call: (w) => w.R.physio.clearCaches(), empty: NOTHING },
    summary: (w) => w.R.physio.summary(w.m, w.sc, w.k, w.no, { step: 600 }),
    summaryAsync: (w) => later((done) => w.R.physio.summaryAsync(w.m, w.sc, w.k, w.no, done, { step: 600 })),
  },
  sim: {
    outcome: { call: (w) => w.R.sim.outcome(w.m, w.sc), whatIf: true },
    // attach は渡した物体に結果を書き込む（別の世界になる）ので、写しを渡す
    attach: { call: (w) => w.R.sim.attach(w.m, { ...w.sc }), whatIf: true },
  },
};
const ALL = TARGETS.flatMap((ns) => Object.keys(CALLS[ns]).map((f) => `${ns}.${f}`));
const rowOf = (name) => {
  const [ns, f] = name.split("."), row = CALLS[ns][f];
  return typeof row === "function" ? { call: row } : row;
};

// ライン計算の旗を立てたまま、流れの生成に入りうる関数（直しを外すと、この 4 つが落ちる）
const LINE_FNS = ["engine.defensiveLineAt", "engine.offsideLineAt", "engine.isOffsidePos", "engine.offsideAttackersAt"];

/* ------------------------------ 測る部品 ------------------------------ */

// 試合の全部を 7 秒おきに見た、保持者の並び
const holdersOf = (R, m, sc) => {
  const g = R.engine.playedRange(m), out = [];
  for (let t = g.t0 + 5; t < g.t1; t += 7) {
    const c = R.engine.carrierAt(m, sc, t);
    out.push(c ? c.team + c.no : "-");
  }
  return out;
};
const isEmpty = (v) => v == null || Number.isNaN(v) || (typeof v === "object" && !ArrayBuffer.isView(v) && Object.keys(v).length === 0);

// 1 つの試合とシナリオの、呼ぶときに渡す物と、比べる相手（位置を先に見た世界の、保持者の並び）
const setup = (id, scenario) => {
  const m = MATCHES[id], g = E.playedRange(m), k = E.teamKeys(m)[0], sc = structuredClone(scenario);
  E.stateAt(m, sc, T0);
  // 値の出る時刻を探す（空の値しか見ないまま合格しないように）
  const find = (what, f) => {
    for (let t = g.t0 + 60; t < g.t1; t += 0.5) if (f(t)) return t;
    assert.fail(`${what}の時刻が、試合の中に無い`);
  };
  const state = (t) => E.stateAt(m, sc, t);
  const at = {
    hold: find("保持", (t) => { const c = E.carrierAt(m, sc, t); return c && c.mode === "hold" && !c.restart; }),
    press: find("プレス", (t) => E.pressTriggerAt(m, sc, t)),
    offside: find("オフサイドの位置の選手", (t) => E.offsideAttackersAt(m, sc, k, t).length),
    block: find("守備ブロック", (t) => T.defenseBlockAt(m, sc, k, t)),
    tackle: find("奪取", (t) => DUEL.tackleAt(m, sc, t)),
  };
  const st = {
    hold: state(at.hold),
    aerial: state(find("空中戦", (t) => { const c = E.carrierAt(m, sc, t); return c && c.restart === "corner" && DUEL.aerialAt(state(t)); })),
    shield: state(find("体を入れる場面", (t) => DUEL.shieldAt(state(t)))),
  };
  const R = fresh(), rm = R.data.MATCHES[id], rsc = structuredClone(scenario);
  R.engine.stateAt(rm, rsc, T0);
  const no = Object.values(E.rosterAt(m, sc, k, T0).assign)[1];    // キーパーでない選手
  return { id, scenario, k, no, at, st, right: holdersOf(R, rm, rsc), R, rm, rsc };
};
const worldOf = (s, patches) => {
  const R = fresh(patches);
  return { R, m: R.data.MATCHES[s.id], sc: structuredClone(s.scenario), k: s.k, no: s.no, at: s.at, st: s.st };
};
// names の関数を 1 つずつ、まっさらな世界で最初に呼ぶ。保持者が違った時刻の数を返す（0 なら載せない）。
// values を渡すと、最初に呼んだときに返った値を書き込む
const sweep = async (s, names, patches, values = {}) => {
  const off = {};
  for (const name of names) {
    const row = rowOf(name), w = worldOf(s, patches);
    const v = values[name] = await row.call(w);
    if (!row.empty) assert.ok(!isEmpty(v), `${name}: 値が空なので、計算したかどうかが分からない`);
    const got = holdersOf(w.R, w.m, w.sc);
    assert.equal(got.length, s.right.length);
    const n = got.filter((x, i) => x !== s.right[i]).length;
    if (n) off[name] = n;
  }
  return off;
};
const enough = (s, times) => {
  assert.ok(s.right.length >= times, `${s.id}: 比べた時刻が少なすぎる（${s.right.length}）`);
  const held = s.right.filter((x) => x !== "-").length;
  assert.ok(held >= s.right.length * 0.9, `${s.id}: 保持者の居る時刻が少なすぎる（${held}/${s.right.length}）`);
};

const memo = new Map();
const once = (key, make) => { if (!memo.has(key)) memo.set(key, make()); return memo.get(key); };
const actualOf = (id) => once(id, () => setup(id, E.actualScenario(MATCHES[id])));
const whatIfOf = () => once("仮定", () => {
  const m = MATCHES[FINAL], sc = S.withoutSub(m, S.fromActual(m, "x"), "ESP", 1).scenario;
  delete sc.outcome;
  return setup(FINAL, sc);
});

/* ------------------------------ 試験 ------------------------------ */

test("#223 呼び方の表に、公開の関数と名前空間が、過不足なく載っている", () => {
  assert.deepEqual(Object.keys(RPDX).sort(), [...TARGETS, ...Object.keys(OUTSIDE)].sort(), "名前空間（足したら、総当たりに入れるか、外す訳を書く）");
  for (const ns of TARGETS) {
    const fns = Object.keys(RPDX[ns]).filter((f) => typeof RPDX[ns][f] === "function");
    assert.deepEqual(Object.keys(CALLS[ns]).sort(), fns.sort(), `${ns} の公開の関数（足したら、呼び方の表へ 1 行足す）`);
  }
});

test("#223 保持者の並びが、最初に呼ぶ関数で変わらない（決勝・公開の関数の総当たり）", async () => {
  const s = actualOf(FINAL);
  enough(s, 1100);
  assert.deepEqual(await sweep(s, ALL.filter((n) => !rowOf(n).whatIf)), {}, "保持者が違った時刻の数");
});

// 仮定のほうは、時間を抑えるため、直しを外すと落ちる関数と、仮定でしか計算しない関数だけ
test("#223 保持者の並びが、最初に呼ぶ関数で変わらない（決勝の交代を 1 つ取り消した仮定）", async () => {
  const s = whatIfOf();
  enough(s, 1100);
  assert.notDeepEqual(s.right, actualOf(FINAL).right, "実試合とは別の流れを見ている");
  assert.deepEqual(await sweep(s, [...LINE_FNS, ...ALL.filter((n) => rowOf(n).whatIf)]), {}, "保持者が違った時刻の数");
});

test("#223 ラインの関数を最初に呼んでも、保持者の並びも、返る値も同じ（収録した全試合）", async () => {
  for (const id of Object.keys(MATCHES)) {
    const s = actualOf(id);
    enough(s, 800);
    const first = {};
    assert.deepEqual(await sweep(s, LINE_FNS, null, first), {}, `${id}: 保持者が違った時刻の数`);
    for (const name of LINE_FNS)
      assert.deepEqual(first[name], rowOf(name).call({ ...s, m: s.rm, sc: s.rsc }), `${id} ${name}: 位置を先に見たときと、返る値が同じ`);
  }
});

// 直しを外した版は、時間を抑えるため、ラインの 4 つだけを呼ぶ（ほかの関数が落ちないことは、ここでは見ない）
test("#223 直しを外すと、ラインの 4 つの関数が全部落ちる。旗を元の値に戻さないと、返る値が変わる", async () => {
  const s = actualOf(FINAL);
  // 旗を下ろさない（直す前と同じ動き）
  const noLower = { "engine.mjs": [["const lineWas = lineComputing;\n    lineComputing = false;", "const lineWas = lineComputing;"]] };
  const off = await sweep(s, LINE_FNS, noLower);
  assert.deepEqual(Object.keys(off).sort(), [...LINE_FNS].sort(), "4 つとも、保持者が違う");
  // 元の値でなく false に戻す: 流れは正しくできるが、呼んだ側のライン計算の残りが、旗の無いまま進む
  const toFalse = { "engine.mjs": [["lineComputing = lineWas;", "lineComputing = false;"]] };
  const line = rowOf("engine.defensiveLineAt").call;
  assert.notDeepEqual(line(worldOf(s, toFalse)), line(worldOf(s)), "合意したラインの値");
});
