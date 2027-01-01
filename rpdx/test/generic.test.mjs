import { test } from "node:test";
import assert from "node:assert/strict";
import { RPDX } from "./load.mjs";

const G = RPDX.generic, E = RPDX.engine, D = RPDX.danger, S = RPDX.subs;

test("汎用試合: 選手情報のみから決定論生成・完全動作", () => {
  const m1 = G.createMatch(G.template());
  const m2 = G.createMatch(G.template());
  // 決定論: 同一シードなら同一試合
  assert.deepEqual(
    m1.events.map(e => [e.t, e.type, e.team, e.no]),
    m2.events.map(e => [e.t, e.type, e.team, e.no]));
  // XI 自動選抜: 11人・GK1人
  for (const k of Object.keys(m1.teams)) {
    const assign = m1.teams[k].phases[0].assign;
    assert.equal(Object.values(assign).length, 11);
    const gkNo = assign.GK;
    assert.equal(m1.teams[k].squad.find(p => p.no === gkNo).pos, "GK");
  }
  // スコア整合
  const goals = m1.events.filter(e => e.type === "goal");
  const sc = {};
  for (const k of Object.keys(m1.teams)) sc[k] = 0;
  for (const g of goals) sc[g.team]++;
  assert.deepEqual(m1.meta.score, sc);
});

test("汎用試合: エンジン/危険度/交代が実試合と同一APIで動く", () => {
  const m = G.createMatch(G.template());
  const range = E.playedRange(m);
  for (const t of [1, range.t1 * 0.3, range.t1 * 0.7, range.t1 - 1]) {
    const st = E.stateAt(m, null, t);
    for (const k of Object.keys(m.teams)) {
      assert.equal(st.players.filter(p => p.team === k && p.onPitch).length, 11, `t=${t}`);
    }
    const ix = D.indexAt(m, null, t, {});
    for (const k of Object.keys(m.teams)) {
      assert.ok(ix[k].total >= 0 && ix[k].total <= 100);
    }
  }
  // 交代シミュレーション
  const keys = Object.keys(m.teams);
  const sc = S.createScenario(m, "test");
  const team = keys[0];
  const xi = new Set(Object.values(m.teams[team].phases[0].assign));
  const bench = m.teams[team].squad.find(p => !xi.has(p.no) && p.pos !== "GK");
  const out = [...xi].map(no => m.teams[team].squad.find(p => p.no === no)).find(p => p.pos !== "GK");
  const r = S.withSub(m, sc, team, { t: 3000, out: out.no, in: bench.no });
  assert.ok(r.validation.ok, r.validation.errors.join("/"));
  const st = E.stateAt(m, r.scenario, 4000);
  assert.ok(st.players.find(p => p.team === team && p.no === bench.no && p.onPitch));
  // ゴールアンカーの正確性
  const g = m.events.find(e => e.type === "goal");
  if (g) {
    const b = E.ballAt(m, g.t);
    assert.ok(Math.abs(Math.abs(b.x) - 52.2) < 1.5, `goal ball x=${b.x.toFixed(1)}`);
  }
});

test("汎用試合: 能力値指定・XI指定・イベント持込みも可能", () => {
  const cfg = G.template();
  cfg.home.squad[10].attrs = { pac: 95, sta: 90, def: 40, att: 92, tec: 93, aer: 60 };
  const m = G.createMatch(cfg);
  const p = m.teams[cfg.home.code].squad.find(q => q.no === 11);
  assert.equal(p.attrs.pac, 95);
  assert.equal(p.attrs.att, 92);
});

/* ---------------- #270 出来事（events）を自分で書いた自作の試合 ---------------- */
const custom = (events, extra) => G.createMatch({ ...G.template(), ...(extra ? { extra: true } : {}), events });
const goalEv = (t, team, more) => ({ t, type: "goal", team, label: "得点", ...more });
const penEv = (t, team, scored) => ({ t, type: "penalty", team, scored, kicker: 10, cell: 4, label: "PK" });
const endBoard = (m, sc) => { const s = E.scoreAt(m, E.playedRange(m).t1, sc); return Object.fromEntries(m.teamOrder.map((k) => [k, s[k]])); };

test("#270 出来事を書いた自作の試合: 試合情報の点が、試合の終わりの得点板と同じ（得点・決まった PK・外れた PK・延長）", () => {
  const [A, B] = custom([]).teamOrder, end = E.playedRange(custom([])).t1, endX = E.playedRange(custom([], true)).t1;
  for (const [name, events, a, b, extra] of [
    ["何も書かない一覧", [], 0, 0],
    ["得点 1 つ", [goalEv(600, A)], 1, 0],
    ["決まった PK", [penEv(600, B, true)], 0, 1],
    ["外れた PK", [penEv(600, A, false)], 0, 0],
    ["取り混ぜ", [goalEv(600, A), penEv(1200, A, true), penEv(1500, B, false), goalEv(4000, B), { t: 4100, type: "shot", team: B }], 2, 1],
    ["終わりちょうどの得点", [goalEv(end, A)], 1, 0],
    ["終わりより後の得点", [goalEv(600, A), goalEv(end + 1, A)], 1, 0],
    ["延長の得点", [goalEv(end + 60, A), goalEv(endX, B), goalEv(endX + 1, B)], 1, 1, true],
    ["試合に居ないチームの得点", [goalEv(600, "XYZ"), goalEv(900, B)], 0, 1],
    ["ひな形の自動の出来事を、そのまま渡す・延長つき", G.templateMatch().events.map((e) => ({ ...e })), 1, 2, true],
  ]) {
    const m = custom(events, extra), want = { [A]: a, [B]: b };
    assert.deepEqual({ ...m.meta.score }, want, `${name}: 試合情報の点`);
    assert.deepEqual(endBoard(m, E.actualScenario(m)), want, `${name}: 終わりの得点板`);
  }
});

test("#270 出来事を書いた試合のファイルを開いても、試合情報の点と得点板が同じ", () => {
  const SCN = RPDX.scenlib, tpl = G.templateMatch(), [A, B] = tpl.teamOrder;
  const doc = JSON.parse(SCN.serializeBundle(tpl, E.actualScenario(tpl), null));
  doc.customMatch.events = [goalEv(600, A), penEv(1200, A, true), goalEv(4000, B)];
  const m = G.createMatch(doc.customMatch), r = SCN.parseBundle(m, JSON.stringify(doc));
  assert.ok(r.validation && r.validation.ok, r.error);
  assert.deepEqual({ ...m.meta.score }, { [A]: 2, [B]: 1 }, "試合情報の点");
  assert.deepEqual(endBoard(m, r.scenario), { [A]: 2, [B]: 1 }, "終わりの得点板");
});

test("#270 出来事を書かない自作の試合と、ライブの試合の点は変わらない", () => {
  // 右の数は、直す前の版で取った値
  for (const [seed, want] of Object.entries({ s0: "0-1", s1: "0-1", s2: "0-1", s3: "0-1", s4: "1-3", s5: "0-2" })) for (const extra of [false, true]) {
    const m = G.createMatch({ ...G.template(), seed, ...(extra ? { extra: true } : {}) });
    assert.equal(Object.values(m.meta.score).join("-"), want, `${seed}${extra ? "・延長" : ""}`);
  }
  const L = RPDX.live, s = L.create({ ...G.template(), events: [goalEv(600, "TMA"), goalEv(700, "TMA")] });
  assert.deepEqual({ ...L.matchOf(s).meta.score }, { TMA: 0, TMB: 0 }, "ライブは、試合定義の出来事を数えない");
  assert.deepEqual({ ...L.matchOf(L.withEvent(s, goalEv(900, "TMB"))).meta.score }, { TMA: 0, TMB: 1 }, "ライブで入れた得点だけ");
});

test("#270 背番号を直しても、アシストの付いた得点が、仮定で消えない", () => {
  const [A, B] = G.templateMatch().teamOrder;
  const made = (assist) => custom([goalEv(600, A, { no: 11, assist }), goalEv(4000, B, { no: 9, assist: 7 })]);
  const whatIf = (m) => RPDX.sim.outcome(m, S.fork(m, S.fromActual(m, "何も替えない仮定")));
  const m = made(10);
  assert.ok(G.editEntry(m, A, 10, { no: 30 }).ok);
  assert.ok(G.editEntry(m, A, 7, { no: 37 }).ok);
  assert.deepEqual(m.events.map((e) => [e.team, e.no, e.assist]), [[A, 11, 30], [B, 9, 7]], "アシストの番号も替わる。相手の同じ番号は替わらない");
  const oc = whatIf(m);
  assert.deepEqual(oc.removed.map((x) => x.reason), [], "消えた得点");
  assert.deepEqual({ ...oc.actualScore }, { [A]: 1, [B]: 1 });
  // 比べる相手: ピッチに居ない人のアシストなら消える（この見本に、見る力が在ること）
  const xi = Object.values(m.teams[A].phases[0].assign), bench = m.teams[A].squad.find((p) => !xi.includes(p.no) && p.pos !== "GK").no;
  assert.equal(whatIf(made(bench)).removed.length, 1, "控えの人のアシスト");
});
