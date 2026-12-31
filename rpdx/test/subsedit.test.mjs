// シナリオの不変編集（追加した要素を取り消す側）の契約。
// 追加系はテストがあるが取り消し系は手薄で、空になったキーの後始末を間違えると
// 「消したはずの得点/退場が残る」「空配列が残って検証が通らない」に化ける。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { RPDX, MATCH, MATCHES } from "./load.mjs";

const { engine: E, subs: S, scenlib: SCN, opponent: OPP } = RPDX;
const KS = E.teamKeys(MATCH);

const base = () => S.fromActual(MATCH, "編集テスト");

test("ショック得点: 追加してから取り消すと元のシナリオへ戻る", () => {
  const t = E.playedRange(MATCH).t0 + 1800;
  const added = S.withShockGoal(MATCH, base(), { t, team: KS[0], kind: "add" });
  assert.equal(added.scenario.shockGoals.length, 1);
  const removed = S.withoutShockGoal(MATCH, added.scenario, 0);
  assert.equal(removed.scenario.shockGoals, undefined, "最後の 1 件を消したらキーごと消す");
  assert.ok(removed.validation.ok, removed.validation.errors?.join());
  // 2 件のうち 1 件だけ消す
  const two = S.withShockGoal(MATCH, S.withShockGoal(MATCH, base(), { t, team: KS[0], kind: "add" }).scenario,
    { t: t + 600, team: KS[1], kind: "add" }).scenario;
  assert.equal(two.shockGoals.length, 2);
  const one = S.withoutShockGoal(MATCH, two, 0).scenario;
  assert.equal(one.shockGoals.length, 1);
  assert.equal(one.shockGoals[0].team, KS[1]);
  // そもそも無い状態で取り消しても壊れない
  assert.ok(S.withoutShockGoal(MATCH, base(), 0).validation.ok);
});

test("得点の取消: 追加してから取り消すと元へ戻る（時刻順に保たれる）", () => {
  const goals = MATCH.events.filter((e) => e.type === "goal");
  if (!goals.length) return;
  const g = goals[0];
  const added = S.withRemoveGoal(MATCH, base(), { team: g.team, t: g.t });
  assert.equal(added.scenario.removeGoals.length, 1);
  const two = S.withRemoveGoal(MATCH, added.scenario, { team: g.team, t: g.t + 1 }).scenario;
  assert.ok(two.removeGoals[0].t <= two.removeGoals[1].t, "時刻順");
  const back = S.withoutRemoveGoal(MATCH, two, 1).scenario;
  assert.equal(back.removeGoals.length, 1);
  assert.equal(S.withoutRemoveGoal(MATCH, back, 0).scenario.removeGoals, undefined);
  assert.ok(S.withoutRemoveGoal(MATCH, base(), 0).validation.ok, "無い状態で取り消しても壊れない");
});

test("退場・負傷離脱: チーム単位で追加/取り消し、空になったら親キーも消える", () => {
  const t = E.playedRange(MATCH).t0 + 2400;
  const no = MATCH.teams[KS[0]].squad[4].no;
  const added = S.withOutage(MATCH, base(), KS[0], { t, no, kind: "red" });
  assert.equal(added.scenario.outages[KS[0]].length, 1);
  const both = S.withOutage(MATCH, added.scenario, KS[1], { t: t + 300, no: MATCH.teams[KS[1]].squad[4].no, kind: "injury" }).scenario;
  assert.equal(Object.keys(both.outages).length, 2);
  const one = S.withoutOutage(MATCH, both, KS[0], 0).scenario;
  assert.equal(one.outages[KS[0]], undefined, "そのチームが空になればチームのキーを消す");
  assert.ok(one.outages[KS[1]]);
  const none = S.withoutOutage(MATCH, one, KS[1], 0).scenario;
  assert.equal(none.outages, undefined, "全部消えたら outages 自体を消す");
  assert.ok(S.withoutOutage(MATCH, base(), KS[0], 0).validation.ok, "無い状態でも壊れない");
});

test("交代: 追加した交代を取り消せる（元の交代数へ戻る）", () => {
  const sc = base();
  const before = sc.subs[KS[0]].length;
  const t = E.playedRange(MATCH).t0 + 3000;
  const squad = MATCH.teams[KS[0]].squad;
  const out = squad[2].no, inn = squad[squad.length - 1].no;
  const added = S.withSub(MATCH, sc, KS[0], { t, out, in: inn });
  assert.equal(added.scenario.subs[KS[0]].length, before + 1);
  const removed = S.withoutSub(MATCH, added.scenario, KS[0], added.scenario.subs[KS[0]].findIndex((s) => s.t === t));
  assert.equal(removed.scenario.subs[KS[0]].length, before);
  assert.ok(Array.isArray(removed.validation.errors));
});

test("フェーズ: 追加した陣形フェーズを削除できる（開始フェーズは消えない）", () => {
  const min = 60;
  const shape = Object.keys(RPDX.formations.SHAPES).find((k) => RPDX.formations.SHAPES[k].length === 11);
  const added = S.withFormation(MATCH, base(), KS[0], min, shape);
  assert.ok(added.scenario.lineup, added.validation.errors?.join());
  const lu = added.scenario.lineup[KS[0]];
  const added2 = lu.phases.find((ph) => ph.from > 0);
  assert.ok(added2, "ユーザーフェーズが増える");
  const removed = S.withoutPhase(MATCH, added.scenario, KS[0], added2.from).scenario;
  assert.ok(!removed.lineup[KS[0]].phases.some((ph) => ph.from === added2.from), "指定フェーズが消える");
  assert.ok(removed.lineup[KS[0]].phases.some((ph) => ph.from === 0), "開始フェーズは残る");
  // 未知の陣形・10 人シェイプは拒否し、シナリオを変えない
  const sc0 = base();
  const bad = S.withFormation(MATCH, sc0, KS[0], min, "そんな陣形はない");
  assert.equal(bad.validation.ok, false);
  assert.equal(bad.scenario, sc0);
  const ten = Object.keys(RPDX.formations.SHAPES).find((k) => RPDX.formations.SHAPES[k].length !== 11);
  if (ten) assert.equal(S.withFormation(MATCH, sc0, KS[0], min, ten).validation.ok, false);
});

test("スロット入替: 不正なスロットを指定したらシナリオを変えずにエラーを返す", () => {
  const shape = Object.keys(RPDX.formations.SHAPES).find((k) => RPDX.formations.SHAPES[k].length === 11);
  const sc = S.withFormation(MATCH, base(), KS[0], 0, shape).scenario;
  const t = E.playedRange(MATCH).t0 + 10;
  const lu = sc.lineup[KS[0]];
  const [A, B] = RPDX.formations.SHAPES[shape].filter((s) => s.role !== "GK").map((s) => s.id);
  const was = lu.phases[0].assign, ok = S.withSlotSwap(MATCH, sc, KS[0], t, A, B);
  assert.ok(ok.validation.ok, ok.validation.errors.join());
  const now = ok.scenario.lineup[KS[0]].phases[0].assign;
  assert.deepEqual([now[A], now[B]], [was[B], was[A]], "2 人の場所が入れ替わる");
  const bad = S.withSlotSwap(MATCH, sc, KS[0], t, A, "存在しないスロット");
  assert.equal(bad.validation.ok, false);
  assert.deepEqual(bad.validation.errors, ["スロットが不正"]);
  assert.equal(bad.scenario, sc, "失敗時は元のシナリオをそのまま返す");
});

test("時刻表記: 分↔秒↔ラベルが往復する（延長・ロスタイム表記を含む）", () => {
  const range = E.playedRange(MATCH);
  for (const min of [0, 15, 45, 46, 60, 90]) {
    const t = S.minuteToT(MATCH, min);
    assert.ok(Number.isFinite(t), `min=${min}`);
    assert.ok(Number.isFinite(S.tToMinute(MATCH, t)));
    assert.equal(typeof S.tToLabel(MATCH, t), "string");
  }
  assert.equal(typeof S.tToLabel(MATCH, range.t1), "string");
  assert.equal(typeof S.tToLabel(MATCH, range.ht), "string");
});

// #246: 取り消した交代の選手が段の名前に残っている所では、画面に出ている並び（直した並び）を入れ替える。
// 段の古い名前どうしを入れ替えると、押しても画面が変わらない。
const at66 = S.minuteToT(MATCH, 66);
const cancelBra = (sc, out, inn) => S.withoutSub(MATCH, sc, "BRA", sc.subs.BRA.findIndex((s) => s.out === out && s.in === inn)).scenario;
const placesAt = (sc, t) => ({ ...E.rosterAt(MATCH, sc, "BRA", t).assign });
const swapsAndBack = (sc, t, a, b) => {
  const before = placesAt(sc, t), want = { ...before, [a]: before[b], [b]: before[a] };
  assert.ok(before[a] != null && before[b] != null && before[a] !== before[b]);
  const once = S.withSlotSwap(MATCH, sc, "BRA", t, a, b);
  assert.ok(once.validation.ok, once.validation.errors.join());
  assert.deepEqual(placesAt(once.scenario, t), want, "2 つの枠の番号が逆になる");
  const read = SCN.parse(MATCH, SCN.serialize(once.scenario));
  assert.ok(read.validation.ok, read.validation.errors.join());
  assert.deepEqual(placesAt(read.scenario, t), want, "書き出して読み直しても、顔ぶれと枠が同じ");
  assert.deepEqual(placesAt(S.withSlotSwap(MATCH, once.scenario, "BRA", t, a, b).scenario, t), before, "もう 1 度で戻る");
};

test("配置の入れ替え: 直した枠どうし（46 分と 66 分の交代を両方取り消した、66 分の段の LW と ST）", () => {
  swapsAndBack(cancelBra(cancelBra(base(), 20, 19), 9, 22), at66 + 60, "LW", "ST");
});

test("配置の入れ替え: 直した枠と、直していない枠", () => {
  swapsAndBack(cancelBra(base(), 9, 22), at66 + 60, "LW", "RW");
});

test("配置の入れ替え: 退場の取り消しで戻った人の枠と、別の枠", () => {
  const t = S.minuteToT(MATCH, 60);
  let sc = S.withOutage(MATCH, base(), "BRA", { t: S.minuteToT(MATCH, 50), no: 26 }).scenario;
  sc = S.withFormation(MATCH, sc, "BRA", 60, "442").scenario;
  assert.equal(Object.keys(placesAt(sc, t + 60)).length, 10);
  sc = S.withoutOutage(MATCH, sc, "BRA", 0).scenario;
  const now = placesAt(sc, t + 60), slot = Object.keys(now).find((s) => now[s] === 26);
  assert.equal(Object.keys(now).length, 11, "退場を取り消すと 11 人に戻る");
  swapsAndBack(sc, t + 60, slot, slot === "RB" ? "LB" : "RB");
  // 同じ分に、もう 1 度同じ陣形を当てても、11 人のままで、顔ぶれが同じ（どの枠に立つかは決めない）
  const again = S.withFormation(MATCH, sc, "BRA", 60, "442");
  assert.ok(again.validation.ok);
  const nos = (a) => Object.values(a).sort((x, y) => x - y);
  assert.deepEqual(nos(placesAt(again.scenario, t + 60)), nos(now));
});

test("配置の入れ替え: 食い違いの無い段は、段に書いてある名前を入れ替えるだけ（中身は前と 1 字も同じ）", () => {
  for (const m of Object.values(MATCHES)) for (const k of E.teamKeys(m)) m.teams[k].phases.forEach((p, i) => {
    const sc = S.withSlotSwap(m, S.fromActual(m, "入れ替え"), k, p.from + 1, "GK", "LCB").scenario;
    const want = m.teams[k].phases.map((q) => ({ from: q.from, shape: q.shape, assign: { ...q.assign } })), a = want[i].assign;
    [a.GK, a.LCB] = [a.LCB, a.GK];
    assert.equal(JSON.stringify(sc.lineup[k].phases), JSON.stringify(want), `${m.meta.id} ${k} ${i + 1} つ目の段`);
  });
});

test("相手への対策案: 返す仮定の中身が、前と同じ", () => {
  // 印は、#246 を直す前の作りで 1 回だけ出した物（id は作るたびに変わるので除く）
  const mark = (x) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
  const got = {};
  for (const m of Object.values(MATCHES)) for (const k of E.teamKeys(m))
    got[`${m.meta.id} ${k}`] = mark(OPP.counterPlans(m, k).map((p) => [p.id, { ...p.scenario, id: null }]));
  assert.deepEqual(got, {
    "wc2026-r32-bra-jpn JPN": "0843bca8ebf47d61", "wc2026-r32-bra-jpn BRA": "ada21076cfedff45",
    "wc2026-r16-arg-egy ARG": "4217c7edcbfd0226", "wc2026-r16-arg-egy EGY": "03db584561b7d8c3",
    "wc2026-final-esp-arg ESP": "9db954a4f9f601a9", "wc2026-final-esp-arg ARG": "171d217bd44421b7",
    "wc2026-sf-fra-esp FRA": "c658239a0563ad8e", "wc2026-sf-fra-esp ESP": "ea6711d90dd64826",
  });
});

/* ---- #314 陣形の数は、始めの陣形を含めて 1 チーム 200 個まで ---- */
const TPL = RPDX.generic.templateMatch(), at80 = S.minuteToT(TPL, 80);
// 見本は、数を字で書いて自分で並べる（withFormation で作らない）。いちばん後ろの陣形は 80 分
const crowded = (n) => {
  const p = TPL.teams.TMA.phases[0], sc = S.fromActual(TPL, "陣形の数");
  sc.lineup = { TMA: { phases: Array.from({ length: n }, (_, i) => ({ from: (at80 * i) / (n - 1), shape: p.shape, assign: { ...p.assign } })) } };
  return sc;
};
const countOf = (r) => r.scenario.lineup.TMA.phases.length;
const FULL = (n) => `これ以上、陣形を足せません（1 チーム ${n} 個まで）。作戦盤の下の一覧で、要らない陣形を ✕ で消してください`;

test("陣形を足す: 200 個の仮定の後ろに足すと、数の入った訳で断り、もらった仮定をそのまま返す。足したあとに 200 個までなら通る", () => {
  const add = (sc, min) => S.withFormation(TPL, sc, "TMA", min, "442");
  const full = crowded(200), before = JSON.stringify(full), no = add(full, 85);
  assert.equal(no.validation.ok, false, "201 個目を断る");
  assert.deepEqual(no.validation.errors, [FULL(200)]);
  assert.equal(no.scenario, full, "同じ物体を返す");
  assert.equal(JSON.stringify(full), before, "中身も変えない");
  const last = add(crowded(199), 85);
  assert.ok(last.validation.ok, `199 個に足す: ${last.validation.errors}`);
  assert.equal(countOf(last), 200);
  // 足したあとに残る数で見る: 前の時刻は後ろが消える・0 分は 1 つになる・いちばん後ろと同じ時刻は置き替わる
  for (const [min, want] of [[40, (n) => n < 200], [0, (n) => n === 1], [80, (n) => n === 200]]) {
    const r = add(full, min);
    assert.ok(r.validation.ok, `${min} 分: ${r.validation.errors}`);
    assert.ok(want(countOf(r)), `${min} 分: ${countOf(r)} 個`);
  }
  // できた 200 個は、書き出して開ける
  const back = SCN.parseBundle(TPL, SCN.serializeBundle(TPL, last.scenario, null));
  assert.ok(!back.error && back.validation.ok, back.error);
  assert.equal(JSON.stringify(back.scenario.lineup), JSON.stringify(last.scenario.lineup));
  assert.equal(countOf({ scenario: SCN.parse(TPL, SCN.serialize(last.scenario)).scenario }), 200);
  // 数は、入口の確認と同じ 1 つの値を、呼ぶ時に読む
  const real = RPDX.inputs, five = crowded(5);
  RPDX.inputs = { ...real, LIMITS: { ...real.LIMITS, phases: 5 } };
  try {
    const r = add(five, 85);
    assert.equal(r.validation.ok, false, "小さくした数で断る");
    assert.deepEqual(r.validation.errors, [FULL(5)]);
    assert.ok(add(crowded(4), 85).validation.ok);
  } finally { RPDX.inputs = real; }
  assert.ok(add(five, 85).validation.ok, "戻すと通る");
});

test("陣形の数の上限は、画面と、追加時間を全部 30 分にした試合で作れるいちばん多い数より大きい（その場で数え直す）", () => {
  const G = RPDX.generic, made = (o) => G.createMatch({ ...G.template(), ...o });
  const LONG = made({ extra: true, added1: 30, added2: 30, added3: 30, added4: 30 });
  // 分の欄に入る数を早い順に入れたときに、置ける違う時刻の数（始めの陣形を足す）
  const timesOf = (m) => { const at = new Map(); for (let min = 1; min <= 400; min++) { const t = S.minuteToT(m, min); if (t > 1 && !at.has(t)) at.set(t, min); } return [...at.values()]; };
  const list = [...Object.values(MATCHES), made({}), made({ extra: true }), made({ added1: 30, added2: 30 }), made({ extra: true, added1: 30, added2: 30 }), LONG];
  const most = list.map((m) => 1 + timesOf(m).length), long = most.at(-1);
  assert.equal(Math.max(...most), long, "いちばん多いのは、追加時間を全部 30 分にした試合");
  assert.ok(long < 200 && long < RPDX.inputs.LIMITS.phases, `作れる数 ${most}`);
  // その 1 つだけは、本当に足して確かめる
  let sc = S.fromActual(LONG, "数え直し");
  timesOf(LONG).forEach((min, i) => {
    const r = S.withFormation(LONG, sc, "TMA", min, i % 2 ? "442" : "433");
    assert.ok(r.validation.ok, `${min} 分: ${r.validation.errors}`);
    sc = r.scenario;
  });
  assert.equal(sc.lineup.TMA.phases.length, long, "数え上げた数と同じ");
});

test("陣形の並びを書く所は、決まった 8 か所だけ（増える所が増えたら、上限を通すかを見る）", () => {
  const root = new URL("../", import.meta.url), got = [];
  for (const dir of ["src", "app"]) for (const f of readdirSync(new URL(`${dir}/`, root)).filter((x) => x.endsWith(".mjs") && !x.startsWith("data_match")).sort())
    for (const line of readFileSync(new URL(`${dir}/${f}`, root), "utf8").split("\n"))
      if (/\.phases\s*(?:\?\?|\|\|)?=(?!=)|\bphases["']?\s*:(?!\s*PHASES_MAX\b)|\bphases\.(?:push|unshift|splice)\(|\bphases\.length\s*=(?!=)/.test(line.replace(/\/\/.*$/, ""))) got.push(`${dir}/${f} ${line.trim()}`);
  assert.deepEqual(got.map((x) => x.replace(/^(\S+ ).*?((?:team\.|lu\.)?phases)(\s*[:=]\s*|\.\w+\().*$/, "$1$2$3").trim()), [
    "src/generic.mjs phases:", "src/generic.mjs team.phases =",
    "src/subs.mjs phases:", "src/subs.mjs phases:", "src/subs.mjs lu.phases =", "src/subs.mjs lu.phases =", "src/subs.mjs lu.phases.push(", "src/subs.mjs lu.phases =",
  ], got.join("\n"));
});
