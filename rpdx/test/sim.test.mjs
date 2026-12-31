import { test } from "node:test";
import assert from "node:assert/strict";
import { RPDX, MATCH } from "./load.mjs";

const S = RPDX.subs, E = RPDX.engine, D = RPDX.danger, SIM = RPDX.sim, F = RPDX.formations;

test("結果再構成: 得点者が不在ならそのゴールは消滅・スコアに反映", () => {
  // マルティネッリ(#22)投入を取消 → 90+5の決勝点は消える
  let sc = S.fromActual(MATCH, "マルティネッリ投入なし");
  sc.subs.BRA = sc.subs.BRA.filter(s => s.in !== 22);
  const oc = SIM.attach(MATCH, sc);
  assert.ok(oc.removed.some(r => r.no === 22), "マルティネッリのゴールが消滅リストにある");
  assert.equal(oc.score.BRA, 1, "ブラジル得点が1に減る");
  assert.equal(oc.actualScore.BRA, 2, "実試合は2");
  // 世界再構成: エンジンの最終スコアも1-1
  const st = E.stateAt(MATCH, sc, 6119);
  assert.equal(st.score.BRA, 1);
  assert.equal(st.score.JPN, 1);
  // タイムラインからも該当ゴールイベントが消える
  const evs = E.eventsOf(MATCH, sc);
  assert.ok(!evs.some(e => e.type === "goal" && e.team === "BRA" && e.no === 22 && !e.sim));
});

// README「交代・布陣が『試合結果』を変える」の 1 つ目の例（取り消すと 1-1）を、この試験が留めている
// #246: 得点は 1-1 でも、取り消したはずの 22 番が 66 分から終わりまでピッチに居て、9 番が居なかった
test("結果再構成: マルティネッリ投入を取り消すと、22 番は居らず 9 番が居て、1-1", () => {
  const sc = S.fromActual(MATCH, "マルティネッリ投入なし");
  const r = S.withoutSub(MATCH, sc, "BRA", sc.subs.BRA.findIndex((s) => s.in === 22));
  assert.ok(r.validation.ok, r.validation.errors.join("/"));
  assert.deepEqual(SIM.attach(MATCH, r.scenario).score, { JPN: 1, BRA: 1 });
  for (const t of [S.minuteToT(MATCH, 66) + 0.5, S.minuteToT(MATCH, 70), 6119]) {
    const on = E.stateAt(MATCH, r.scenario, t).players.filter((p) => p.team === "BRA" && p.onPitch).map((p) => p.no);
    assert.equal(on.length, 11, `t=${t}`);
    assert.ok(on.includes(9) && !on.includes(22), `t=${t}: ${on}`);
  }
});

test("結果再構成: 決定論 — 同一シナリオは常に同一結末", () => {
  const build = () => {
    let sc = S.fromActual(MATCH, "x");
    sc.subs.BRA = sc.subs.BRA.filter(s => s.in !== 22);
    return SIM.outcome(MATCH, sc);
  };
  const a = build(), b = build();
  assert.equal(a.sig, b.sig);
  assert.deepEqual(a.score, b.score);
  assert.deepEqual(a.added.map(g => [g.t, g.team, g.no]), b.added.map(g => [g.t, g.team, g.no]));
});

test("結果再構成: 攻撃強化シナリオは追加ゴールを生みうる（決定論ポアソン）", () => {
  // 日本を4-4-2化（開始から） → 機会増でJPNに追加ゴール
  let sc = S.fromActual(MATCH, "日本442");
  const r = S.withFormation(MATCH, sc, "JPN", 0, "442");
  assert.ok(r.validation.ok, r.validation.errors.join("/"));
  const oc = SIM.attach(MATCH, r.scenario);
  assert.ok(oc.teamDelta.JPN.deltaPct > oc.teamDelta.BRA.deltaPct, "日本の機会創出Δが相対的に増える");
  // README の 2 つ目の例の点。後半の始めに替えると、点は変わらない（#239）
  assert.deepEqual(oc.score, { JPN: 3, BRA: 2 }, "README の例: 始めから 4-4-2");
  const late = S.withFormation(MATCH, S.fromActual(MATCH, "日本442後半"), "JPN", 2880, "442");
  assert.ok(late.validation.ok, late.validation.errors.join("/"));
  assert.deepEqual(SIM.attach(MATCH, late.scenario).score, { JPN: 1, BRA: 2 }, "README の例: 後半の始めから 4-4-2");
  // 追加ゴールがあれば得点者はピッチ上のGK以外
  for (const g of oc.added) {
    const pr = E.presenceOf(MATCH, r.scenario, g.team, g.no);
    assert.ok(pr && g.t >= pr.from && g.t <= pr.to, `${g.no} は得点時刻にピッチ上`);
    const p = MATCH.teams[g.team].squad.find(q => q.no === g.no);
    assert.notEqual(p.pos, "GK", "GKは得点者にならない");
  }
});

test("結果再構成: 実試合と同一構成のシナリオは結果不変（sig=0近傍でも無変化）", () => {
  // 実試合の交代をそのまま持つシナリオ → 消滅も追加もなし
  const sc = S.fromActual(MATCH, "実試合コピー");
  const oc = SIM.outcome(MATCH, sc);
  assert.equal(oc.removed.length, 0, "消滅ゴールなし");
  assert.equal(oc.score.BRA, oc.actualScore.BRA);
  assert.equal(oc.score.JPN, oc.actualScore.JPN);
});

test("結果再構成: outcome適用後もスクラブ完全一致（決定論・純関数）", () => {
  let sc = S.fromActual(MATCH, "det");
  sc.subs.BRA = sc.subs.BRA.filter(s => s.in !== 22);
  SIM.attach(MATCH, sc);
  for (const t of [1000, 3600, 5800, 6100]) {
    const a = E.stateAt(MATCH, sc, t);
    const b = E.stateAt(MATCH, sc, t);
    assert.deepEqual(a.players.map(p => [p.no, p.x, p.y]), b.players.map(p => [p.no, p.x, p.y]), `t=${t}`);
  }
});
