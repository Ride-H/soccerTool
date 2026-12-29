// #265 試合中の PK を決めたら、得点として数える（確かめの中身。pkgoal.test.mjs が呼ぶ）。
// どの確かめも、make(patches) で作ったまっさらな世界だけを使う（patches = { "psy.mjs": [[前の文, あとの文]] }）。
// 直した行を 1 つずつ戻しても落ちることを、同じ確かめで見られるようにするため。
import assert from "node:assert/strict";

const T0 = 600;                                         // 前半 10 分
const KICKER = 10;                                      // ひな形のチームA の先発（9 番はベンチなので、選手の値が無い）
const cfgOf = (R, extra) => ({ ...R.generic.template(), ...(extra ? { extra: true } : {}) });
const pen = (R, cfg, t, team, scored, kicker = KICKER) => R.live.withPenalty(R.live.create(cfg), { t, team, kicker, cell: 4, scored });
const goal = (R, cfg, t, team, no = KICKER) => R.live.withEvent(R.live.create(cfg), { t, type: "goal", team, no });
const endOf = (R, m) => R.engine.playedRange(m).t1;
const scoreEnd = (R, m, sc) => R.engine.scoreAt(m, endOf(R, m), sc);
const pkOf = (m) => m.events.find((e) => e.type === "penalty");

/* ---------------- 数える決まりそのもの ---------------- */
const rule = (make) => {
  const { engine: E } = make();
  assert.equal(E.isGoal({ type: "goal" }), true, "得点");
  assert.equal(E.isGoal({ type: "penalty", scored: true }), true, "決まった PK");
  assert.equal(E.isGoal({ type: "penalty", scored: 1 }), true, "手で書いた保存の 1 も「決まった」と読む");
  for (const ev of [{ type: "penalty", scored: false }, { type: "penalty" }, { type: "shot", scored: true }, { type: "save" }])
    assert.equal(E.isGoal(ev), false, JSON.stringify(ev));
  assert.equal(E.scorerOf({ type: "goal", no: 7 }), 7, "得点した人");
  assert.equal(E.scorerOf({ type: "penalty", kicker: 7 }), 7, "PK は蹴った人");
  assert.equal(E.scorerOf({ type: "penalty", kicker: null }), null, "選んでいない PK");
  assert.equal(E.scorerOf({ type: "goal" }), null, "番号の無い得点");
};

/* ---------------- 得点板 ---------------- */
const board = (make) => {
  const R = make(), { live: L } = R;
  for (const extra of [false, true]) {
    const cfg = cfgOf(R, extra), base = R.generic.createMatch(cfg), [A, B] = base.teamOrder, T = base.time;
    const times = [["前半", T0], ["後半", T.h2.start + T0], ...(extra ? [["延長前半", T.h3.start + 300], ["延長後半", T.h4.start + 300]] : [])];
    assert.equal(!!(T.h3 && T.h4), extra, "見本の延長の有無");
    for (const [when, t] of times) for (const [team, other] of [[A, B], [B, A]]) {
      for (const [what, s, want] of [["PK ○", pen(R, cfg, t, team, true), 1], ["PK ✕", pen(R, cfg, t, team, false), 0], ["得点", goal(R, cfg, t, team), 1]]) {
        const m = L.matchOf(s), name = `${extra ? "延長あり" : "延長なし"}・${when}・${team}・${what}`;
        const expect = { [team]: want, [other]: 0 };
        assert.deepEqual({ ...scoreEnd(R, m) }, expect, `${name}: 得点板`);
        assert.deepEqual({ ...m.meta.score }, expect, `${name}: 試合の結果`);
        assert.deepEqual({ ...L.matchEnd(s, m, 0).score }, expect, `${name}: 終わりの案内`);
        assert.deepEqual({ ...R.engine.scoreAt(m, t - 1) }, { [team]: 0, [other]: 0 }, `${name}: 1 秒前は 0-0`);
        assert.deepEqual({ ...R.engine.scoreAt(m, t) }, expect, `${name}: その時刻から入る`);
      }
    }
  }
};

const shootoutKept = (make) => {
  const R = make(), { live: L } = R, cfg = cfgOf(R, false), [A, B] = R.generic.createMatch(cfg).teamOrder;
  let s = pen(R, cfg, T0, A, true);
  for (const team of [A, B, A]) s = L.withPk(s, { team, kicker: 1, gk: 1, cell: 0, scored: true });
  const m = L.matchOf(s);
  assert.equal(s.pk.length, 3);
  assert.deepEqual({ ...scoreEnd(R, m) }, { [A]: 1, [B]: 0 }, "PK 戦の 3 本は、試合の点に入らない");
  assert.deepEqual({ ...m.meta.score }, { [A]: 1, [B]: 0 });
};

// 「続きから」と同じ道: 書き出した文書の live の欄を、読み戻す
const resumed = (make) => {
  const R = make(), { live: L, scenlib: SCN } = R;
  for (const extra of [false, true]) {
    const cfg = cfgOf(R, extra), base = R.generic.createMatch(cfg), [A, B] = base.teamOrder;
    const s = pen(R, cfg, extra ? base.time.h4.start + 300 : T0, A, true), m = L.matchOf(s);
    const text = SCN.serializeBundle(m, R.engine.actualScenario(m), null, { live: s });
    const back = SCN.parseBundle(m, JSON.parse(text));
    assert.ok(back.live, back.error || "ライブの記録が戻る");
    const m2 = L.matchOf(back.live);
    assert.deepEqual({ ...scoreEnd(R, m2) }, { [A]: 1, [B]: 0 }, "戻した記録の得点板");
    assert.equal(R.engine.scorerOf(pkOf(m2)), KICKER, "蹴った人も戻る");
  }
};

/* ---------------- 仮定 ---------------- */
// 先発の番号 no を、ベンチの選手と替えた仮定
const without = (R, m, team, no) => {
  const assign = m.teams[team].phases[0].assign, xi = Object.values(assign);
  const slot = Object.keys(assign).find((k) => assign[k] === no);
  const bench = m.teams[team].squad.find((p) => !xi.includes(p.no) && p.pos !== "GK").no;
  const r = R.subs.withStarter(m, R.subs.fromActual(m, "蹴った人が居ない"), team, slot, bench);
  assert.ok(r.validation.ok, r.validation.errors.join());
  return r.scenario;
};

const whatIfKeeps = (make) => {
  const R = make(), { live: L, sim: SIM } = R, cfg = cfgOf(R, false), [A, B] = R.generic.createMatch(cfg).teamOrder;
  const m = L.matchOf(pen(R, cfg, 1800, A, true)), sc = without(R, m, A, KICKER), oc = SIM.attach(m, sc);
  assert.equal(R.engine.presenceOf(m, sc, A, KICKER), null, "蹴った人は、仮定に居ない");
  assert.equal(oc.removed.length, 0, "PK の得点は消えない");
  assert.ok(oc.events.includes(pkOf(m)));
  const plus = (k) => oc.added.filter((e) => e.team === k).length;
  assert.deepEqual({ ...oc.score }, { [A]: 1 + plus(A), [B]: plus(B) }, "仮定の点数");
  assert.deepEqual({ ...oc.actualScore }, { [A]: 1, [B]: 0 }, "実際の点数");
  assert.deepEqual({ ...scoreEnd(R, m, sc) }, { ...oc.score }, "仮定の得点板も同じ点");
  // 比べる相手: 同じ人の得点は、その人が居なければ消える（この見本に、見る力があること）
  const g = L.matchOf(goal(R, cfg, 1800, A));
  assert.equal(SIM.outcome(g, without(R, g, A, KICKER)).removed.length, 1);
};

const removable = (make) => {
  const R = make(), { live: L, sim: SIM, subs: S } = R, cfg = cfgOf(R, false), [A, B] = R.generic.createMatch(cfg).teamOrder;
  const m = L.matchOf(pen(R, cfg, 1800, A, true));
  const r = S.withRemoveGoal(m, S.fromActual(m, "減点"), { team: A, t: 1800 });
  assert.ok(r.validation.ok, `検証が通る: ${r.validation.errors.join()}`);
  const oc = SIM.attach(m, r.scenario);
  assert.deepEqual(oc.removed.map((x) => [x.t, x.team, x.no]), [[1800, A, KICKER]], "消した行に、蹴った人の番号が在る");
  assert.deepEqual({ ...oc.score }, { [A]: 0, [B]: 0 }, "消したあとの点");
  assert.deepEqual({ ...oc.actualScore }, { [A]: 1, [B]: 0 }, "実際の点は変わらない");
  assert.deepEqual({ ...scoreEnd(R, m, r.scenario) }, { [A]: 0, [B]: 0 });
  // 外れた PK は、消せる得点ではない
  const miss = L.matchOf(pen(R, cfg, 1800, A, false));
  assert.equal(S.withRemoveGoal(miss, S.fromActual(miss, "減点"), { team: A, t: 1800 }).validation.ok, false);
  // 検証（subs）と計算（sim）が、同じ得点を指す。1750 秒も 1850 秒も、±60 秒で始めに見つかるのは 1800 秒の PK
  const two = L.matchOf(L.withEvent(pen(R, cfg, 1800, A, true), { t: 1905, type: "goal", team: A, no: 11 }));
  let sc = S.fromActual(two, "減点 2 つ");
  for (const t of [1750, 1850]) sc = S.withRemoveGoal(two, sc, { team: A, t }).scenario;
  const errs = S.validateScenario(two, sc).errors;
  assert.equal(errs.length, 1, errs.join());
  assert.match(errs[0], /重複/, "2 つとも同じ PK を指すので、検証は重複と言う");
  assert.deepEqual(SIM.outcome(two, sc).removed.map((x) => x.t), [1800], "計算が消すのも、その PK の 1 つだけ");
};

// この見本は、PK を数えないと、足す得点が PK の 48 秒前（4152 秒）に入る
const spacing = (make) => {
  const R = make(), { live: L, subs: S } = R, cfg = cfgOf(R, false), [A] = R.generic.createMatch(cfg).teamOrder;
  const m = L.matchOf(pen(R, cfg, 4200, A, true)), r = S.withFormation(m, S.fromActual(m, "形を替える"), A, 2, "352");
  assert.ok(r.validation.ok, r.validation.errors.join());
  const ts = R.sim.outcome(m, r.scenario).added.map((e) => e.t);
  assert.ok(ts.length > 0, "足す得点が在る見本");
  assert.deepEqual(ts.filter((t) => Math.abs(t - 4200) < 90), [], "PK の前後 90 秒に置いた得点");
};

const comparisons = (make) => {
  const R = make(), { live: L, scenlib: SCN, policy: P } = R, cfg = cfgOf(R, false), [A, B] = R.generic.createMatch(cfg).teamOrder;
  const m = L.matchOf(pen(R, cfg, 1800, B, true)), actual = R.engine.actualScenario(m);
  assert.equal(SCN.batch(m, [{ name: "実際", scenario: actual }])[0].score, `${A} 0 - ${B} 1`, "比べの表の点");
  // 同じ世界で、○ だけを ✕ に書き替えた物と比べる（危険度の項は同じなので、差は得失点の 1 だけ）
  const miss = { ...m, meta: { ...m.meta, id: m.meta.id + "-miss" }, events: m.events.map((e) => (e.type === "penalty" ? { ...e, scored: false } : e)) };
  const d = P.objective(m, actual, B) - P.objective(miss, R.engine.actualScenario(miss), B);
  assert.ok(Math.abs(d - 1) < 1e-9, `行動の目的値の差 ${d}`);
  // 巻き返しの案: 負け始めた時刻は、PK の時刻
  const rec = SCN.recoveryPlans(m, null);
  assert.equal(rec.trailer, A);
  assert.deepEqual([rec.trigger, rec.minute], [1800, R.subs.tToMinute(m, 1800) + 1], "負けている時間の始まり");
};

const renumber = (make) => {
  const R = make(), { live: L, generic: G } = R, cfg = cfgOf(R, false), [A, B] = G.createMatch(cfg).teamOrder;
  // 両チームの 9 番に PK を付けて、チームA の 9 番だけを 19 番にする
  const s = L.withPenalty(L.withEvent(pen(R, cfg, 1800, A, true, 9), { t: 2400, type: "goal", team: A, no: 9 }), { t: 3000, team: B, kicker: 9, cell: 1, scored: true });
  const m = L.matchOf(s), r = G.editEntry(m, A, 9, { no: 19 });
  assert.ok(r.ok, r.error);
  assert.deepEqual(m.events.filter(R.engine.isGoal).map((e) => [e.t, e.team, R.engine.scorerOf(e)]), [[1800, A, 19], [2400, A, 19], [3000, B, 9]]);
};

/* ---------------- 心理・助言 ---------------- */
// 危険度の 2 つを 0 にする。PK と得点では球の道が違うので、そのままだと、正しく数えても値が合わない
const FLAT = { "psy.mjs": [
  ["const dangerNow = (match, scenario, t) => {", "const dangerNow = (match, scenario, t) => { return {};"],
  ["const strainAt = (match, scenario, team, t) => {", "const strainAt = (match, scenario, team, t) => { return 0;"],
] };
const psyOf = (R, m, t) => Object.fromEntries(R.engine.teamKeys(m).flatMap((k) => Object.values(m.teams[k].phases[0].assign)
  .map((no) => { const p = R.psy.playerAt(m, null, k, no, t); return [`${k}#${no}`, p && [p.mf, p.ar, p.cn, p.hrv]]; })));
const near = (a, b, name) => {
  assert.deepEqual(Object.keys(a), Object.keys(b));
  for (const k of Object.keys(a)) a[k].forEach((v, i) => assert.ok(Math.abs(v - b[k][i]) < 1e-9, `${name}: ${k} の ${["精神疲労", "覚醒", "集中", "自律神経"][i]} ${v} と ${b[k][i]}`));
};

const psyche = (make) => {
  const R = make(FLAT), { live: L, psy: PSY } = R, cfg = cfgOf(R, false), [A, B] = R.generic.createMatch(cfg).teamOrder;
  const none = L.matchOf(L.create(cfg));
  for (const t of [T0, 5000]) for (const [team, who] of [[A, KICKER], [B, 9]]) {      // どちらも先発
    const pk = L.matchOf(pen(R, cfg, t, team, true, who)), g = L.matchOf(goal(R, cfg, t, team, who)), miss = L.matchOf(pen(R, cfg, t, team, false, who));
    const pkNo = L.matchOf(pen(R, cfg, t, team, true, null)), gNo = L.matchOf(goal(R, cfg, t, team, null));
    for (const dt of [0, 10, 300]) {
      const name = `${team}・${t} 秒の ${dt} 秒あと`;
      near(psyOf(R, pk, t + dt), psyOf(R, g, t + dt), `${name}・PK ○ と得点`);
      near(psyOf(R, pkNo, t + dt), psyOf(R, gNo, t + dt), `${name}・だれも選ばない PK ○ と得点`);
      near(psyOf(R, miss, t + dt), psyOf(R, none, t + dt), `${name}・PK ✕ と出来事なし`);
      const w = [pk, g, miss].map((m) => PSY.momentumAt(m, null, t + dt));
      for (const k of [A, B]) {
        assert.ok(Math.abs(w[0][k] - w[1][k]) < 1e-12 && w[0][k] !== 0, `${name}: ${k} の勢い ${w[0][k]} と ${w[1][k]}`);
        assert.equal(w[2][k], 0, `${name}: 外れた PK の勢い`);
      }
    }
    // 決めた人の重みは、蹴った人だけに付く
    const ar = (m, no) => PSY.playerAt(m, null, team, no, t + 10).ar;
    const xi = Object.values(pk.teams[team].phases[0].assign);
    const up = xi.filter((no) => ar(pk, no) > ar(pkNo, no) + 1);
    assert.deepEqual(up, [who], "選んだときだけ上がる人");
  }
};

const advice = (make) => {
  const R = make(), { live: L, subs: S } = R, cfg = cfgOf(R, false), [A, B] = R.generic.createMatch(cfg).teamOrder;
  for (const [scored, want] of [[true, 1], [false, 0]]) {
    const m = L.matchOf(pen(R, cfg, 1800, A, scored)), sc = R.engine.actualScenario(m);
    assert.equal(S.advise(m, sc, 3000, A).context.diff, want, `蹴った側の点差（${scored ? "○" : "✕"}）`);
    assert.equal(S.advise(m, sc, 3000, B).context.diff, 0 - want, `相手の側の点差（${scored ? "○" : "✕"}）`);
  }
};

// [名前, 確かめ]
export const CHECKS = {
  rule: ["得点に数えるのは、得点と決まった PK だけ。決めた人は、PK では蹴った人", rule],
  board: ["決まった PK は 1-0・外れた PK は 0-0（得点板・試合の結果・終わりの案内が同じ。延長も）", board],
  shootoutKept: ["PK 戦の記録は、試合の点に入らない", shootoutKept],
  resumed: ["保存した記録を「続きから」と同じ道で戻しても、決まった PK は 1 点", resumed],
  whatIfKeeps: ["蹴った人が居ない仮定でも、PK の点は残る", whatIfKeeps],
  removable: ["「−減点」で PK の得点を消せて、検証と計算が同じ物を指す", removable],
  spacing: ["仮定で足す得点を、決まった PK の前後 90 秒に置かない", spacing],
  comparisons: ["比べの表・行動の目的値・巻き返しの案が、決まった PK を数える", comparisons],
  renumber: ["背番号を直すと、PK の決めた人も替わる（相手の同じ番号は替わらない）", renumber],
  psyche: ["決まった PK のあとの心理と勢いが、同じ時刻の得点と同じ。外れた PK では動かない", psyche],
  advice: ["交代の助言の点差に、決まった PK が入る", advice],
};
