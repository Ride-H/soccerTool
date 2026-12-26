// ピッチに居る選手は、先発・交代・退場だけで決まる（#246）。
// 陣形の段（時間帯ごとの並び）は選手を名指しで持つ。そのため、交代を取り消しても、段の名前から選手が戻っていた。
// 段が決めるのは形と立つ場所だけ、を固定する。
//
// 期待する側は、ここで試合データから数える（E.rosterAt・E.presenceOf を使わない）。
// 「直す前の作り」（段の名前に、交代と退場を当てるだけ）もここに書き、見本が本当に食い違う物かを数える
// — 食い違わない見本ばかりなら、試験は何も見ていないのに通ってしまう。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { RPDX, MATCHES } from "./load.mjs";

const { engine: E, subs: S, formations: F, scenlib: SCN, sim: SIM, generic: G } = RPDX;
const BRA = MATCHES["wc2026-r32-bra-jpn"], FINAL = MATCHES["wc2026-final-esp-arg"];
const packs = Object.values(MATCHES);
const minT = (m, min) => S.minuteToT(m, min);
const act = (m) => S.fromActual(m, "見本");

/* ------------------------------ 期待する側 ------------------------------ */
// 交代と退場を時刻の順に。同じ時刻は、交代が先・交代どうしは一覧の順
const eventsIn = (sc, k) => [
  ...(sc.subs[k] || []).map((s) => ({ t: s.t, out: s.out, in: s.in })),
  ...((sc.outages || {})[k] || []).map((o) => ({ t: o.t, out: o.no, in: null })),
].map((e, i) => ({ ...e, i })).sort((a, b) => a.t - b.t || a.i - b.i);
// 居るはずの選手 = 先発（始めの段の、陣形の枠の人）＋ 残っている交代 − 退場
const expected = (m, sc, k, t) => {
  const p0 = E.phasesOf(m, sc, k)[0], on = new Set();
  for (const s of F.SHAPES[p0.shape]) if (p0.assign[s.id] != null) on.add(p0.assign[s.id]);
  for (const e of eventsIn(sc, k)) if (e.t <= t && on.delete(e.out) && e.in != null) on.add(e.in);
  return on;
};
// 直す前の作り: i 番目の段の名前に、時刻 t までの交代と退場を当てるだけ（10 人の形への組み直しはしない）
const namesOnly = (m, sc, k, i, t) => {
  const a = { ...E.phasesOf(m, sc, k)[i].assign };
  for (const e of eventsIn(sc, k)) {
    const slot = e.t <= t && Object.keys(a).find((s) => a[s] === e.out);
    if (slot) { if (e.in == null) delete a[slot]; else a[slot] = e.in; }
  }
  return a;
};
const inShape = (shape, assign) => F.SHAPES[shape].map((s) => assign[s.id]).filter((n) => n != null);
const same = (list, on) => list.length === on.size && new Set(list).size === list.length && list.every((n) => on.has(n));
const phaseIndexAt = (m, sc, k, t) => { let i = 0; E.phasesOf(m, sc, k).forEach((p, j) => { if (p.from <= t) i = j; }); return i; };
// 見る時刻: 交代・退場・段の切り替わりの前後 0.5 秒と、その間の真ん中・0 秒・試合の終わり
const timesOf = (m, sc, k) => {
  const { t0, t1 } = E.playedRange(m);
  const marks = [...new Set([...eventsIn(sc, k).map((e) => e.t), ...E.phasesOf(m, sc, k).map((p) => p.from ?? 0)])]
    .filter((t) => t > t0 && t < t1).sort((a, b) => a - b);
  const all = [t0, ...marks, t1], out = [t0, t1];
  for (const x of marks) out.push(x - 0.5, x + 0.5);
  for (let i = 1; i < all.length; i++) out.push((all[i - 1] + all[i]) / 2);
  return [...new Set(out)].filter((t) => t >= t0 && t <= t1).sort((a, b) => a - b);
};
// 直す前の作りでは、顔ぶれが食い違うか（試合のどこかで・i 番目の段の始まりで）
const wasWrong = (m, sc, k) => timesOf(m, sc, k).some((t) => {
  const i = phaseIndexAt(m, sc, k, t);
  return !same(inShape(E.phasesOf(m, sc, k)[i].shape, namesOnly(m, sc, k, i, t)), expected(m, sc, k, t));
});
const wasWrongAt = (m, sc, k, i) => {
  const p = E.phasesOf(m, sc, k)[i];
  return !same(inShape(p.shape, namesOnly(m, sc, k, i, p.from)), expected(m, sc, k, p.from));
};
// 選手の一覧で「出場中」と出る人（画面と同じ数え方）
const listedOn = (m, sc, k, t) => m.teams[k].squad.filter((p) => {
  const pr = E.presenceOf(m, sc, k, p.no);
  return pr && t >= pr.from && !(t >= pr.to && pr.to < E.playedRange(m).t1);
}).map((p) => p.no);

/* -------------------------------- 仮定 -------------------------------- */
// steps を順に当てた仮定。ok = 最後の仮定が規則の検証を通ったか
const build = (m, k, ...steps) => {
  let r = { scenario: act(m), validation: { ok: true } };
  for (const f of steps) r = f(r.scenario);
  return { m, k, sc: r.scenario, ok: r.validation.ok };
};
const cancel = (m, k, out, inn) => (sc) => S.withoutSub(m, sc, k, sc.subs[k].findIndex((s) => s.out === out && s.in === inn));
const enter = (m, k, min, out, inn) => (sc) => S.withSub(m, sc, k, { t: minT(m, min), out, in: inn });
const formation = (m, k, min, shape) => (sc) => S.withFormation(m, sc, k, min, shape);
const starter = (m, k, slot, no) => (sc) => S.withStarter(m, sc, k, slot, no);
const swap = (m, k, t, a, b) => (sc) => S.withSlotSwap(m, sc, k, t, a, b);
const dismiss = (m, k, min, no, reshape) => (sc) => S.withOutage(m, sc, k, { t: minT(m, min), no, ...(reshape ? { reshape } : {}) });
const pardon = (m, k) => (sc) => S.withoutOutage(m, sc, k, 0);
const bra = (...steps) => build(BRA, "BRA", ...steps);
const C = (out, inn) => cancel(BRA, "BRA", out, inn);

const kinds = {};
const put = (name, h) => (kinds[name] ??= []).push(h);
for (const m of packs) for (const k of E.teamKeys(m)) {
  const T = m.teams[k], subs = m.subsActual[k], other = T.phases[0].shape === "442" ? "433" : "442";
  const field = (n) => T.squad.find((p) => p.no === n).pos !== "GK";
  put("編集なし", build(m, k));
  for (const s of subs) {
    put("交代の取り消し", build(m, k, cancel(m, k, s.out, s.in)));
    for (const min of [60, 75, 85]) put(`${min} 分に陣形を変えてから、交代を取り消す`, build(m, k, formation(m, k, min, other), cancel(m, k, s.out, s.in)));
  }
  if (!(m.outagesActual || {})[k]) for (const [a, b] of [[30, 40], [50, 60], [60, 75]]) for (const shape of ["442", "433", "532"]) {
    // 退場するのは、その時刻に居る野手の、並びの最後の人
    const sc = act(m), t = minT(m, a);
    const no = Object.values(namesOnly(m, sc, k, phaseIndexAt(m, sc, k, t), t)).filter(field).at(-1);
    put("退場のあとに陣形を変え、退場を取り消す", build(m, k, dismiss(m, k, a, no), formation(m, k, b, shape), pardon(m, k)));
  }
  if (k !== "BRA") {
    // 終わりまで出る先発の野手（陣形の並びで最初の人）を、最後の交代で入るはずだった選手に替える
    const last = subs.at(-1), gone = new Set([...subs.slice(0, -1).map((s) => s.out), ...((m.outagesActual || {})[k] || []).map((o) => o.no)]);
    const slot = F.SHAPES[T.phases[0].shape].find((s) => s.role !== "GK" && !gone.has(T.phases[0].assign[s.id])).id;
    put("60 分に陣形を変え、最後の交代を取り消し、入るはずだった選手を先発に", build(m, k,
      formation(m, k, 60, other), cancel(m, k, last.out, last.in), starter(m, k, slot, last.in)));
  }
}
for (const slot of ["RB", "RCB", "LCB", "LB", "RW", "LW"]) put("ブラジルの先発を、出場しない野手に", bra(starter(BRA, "BRA", slot, 2)));
put("ブラジルの先発の GK を替える", bra(starter(BRA, "BRA", "GK", 12)));
for (const min of [95, 100, 105]) put("決勝の実際の退場を、陣形を変えたあとに取り消す", build(FINAL, "ARG", formation(FINAL, "ARG", min, "433"), pardon(FINAL, "ARG")));
put("9 番の 60 分の退場", bra(dismiss(BRA, "BRA", 60, 9)));
put("20 番の 40 分の退場", bra(dismiss(BRA, "BRA", 40, 20)));
put("5 番の 60 分の退場と、66 分の取り消し", bra(dismiss(BRA, "BRA", 60, 5), C(9, 22)));
put("5 番の 60 分の退場と、22 番を 7 番と", bra(dismiss(BRA, "BRA", 60, 5), C(9, 22), enter(BRA, "BRA", 66, 7, 22)));
put("退場 → 陣形 → 前の交代を取り消す", bra(dismiss(BRA, "BRA", 50, 26), formation(BRA, "BRA", 60, "442"), C(20, 19)));
for (const min of [55, 70]) put("退場 → 陣形 → 退場を取り消し → 別の人を退場", bra(
  dismiss(BRA, "BRA", 50, 26), formation(BRA, "BRA", 60, "442"), pardon(BRA, "BRA"), dismiss(BRA, "BRA", min, 7)));
put("66 分の交代を 75 分へ移す", bra(C(9, 22), enter(BRA, "BRA", 75, 9, 22)));
put("66 分に、22 番を 7 番と", bra(C(9, 22), enter(BRA, "BRA", 66, 7, 22)));
put("66 分に、22 番を 26 番と", bra(C(9, 22), enter(BRA, "BRA", 66, 26, 22)));
put("66 分に、9 番を 10 番と", bra(C(9, 22), enter(BRA, "BRA", 66, 9, 10)));
put("46 分と 66 分を両方取り消す", bra(C(20, 19), C(9, 22)));
put("決勝の 70 分を取り消し、25 番を先発に", build(FINAL, "ARG", cancel(FINAL, "ARG", 13, 25), starter(FINAL, "ARG", "LB", 25)));
// GK が前線に立つ、利用者が選んだ並び。人数を優先し、GK の枠に野手が入る
const oddKeeper = "46 分の段で GK と ST を入れ替えてから";
put(oddKeeper, bra(swap(BRA, "BRA", 3000, "GK", "ST"), C(20, 19)));
put(oddKeeper, bra(swap(BRA, "BRA", 3000, "GK", "ST"), starter(BRA, "BRA", "GK", 12)));

// 種類ごとの [件数, 検証を通った数, 直す前の作りで食い違う数]
const COUNTS = {
  "編集なし": [8, 8, 0],
  "交代の取り消し": [40, 40, 2],
  "60 分に陣形を変えてから、交代を取り消す": [40, 40, 8],
  "75 分に陣形を変えてから、交代を取り消す": [40, 40, 24],
  "85 分に陣形を変えてから、交代を取り消す": [40, 40, 31],
  "退場のあとに陣形を変え、退場を取り消す": [63, 63, 63],
  "60 分に陣形を変え、最後の交代を取り消し、入るはずだった選手を先発に": [7, 7, 7],
  "ブラジルの先発を、出場しない野手に": [6, 6, 6],
  "ブラジルの先発の GK を替える": [1, 1, 1],
  "決勝の実際の退場を、陣形を変えたあとに取り消す": [3, 3, 3],
  "9 番の 60 分の退場": [1, 1, 1],
  "20 番の 40 分の退場": [1, 1, 1],
  "5 番の 60 分の退場と、66 分の取り消し": [1, 1, 1],
  "5 番の 60 分の退場と、22 番を 7 番と": [1, 1, 1],
  "退場 → 陣形 → 前の交代を取り消す": [1, 1, 1],
  "退場 → 陣形 → 退場を取り消し → 別の人を退場": [2, 2, 2],
  "66 分の交代を 75 分へ移す": [1, 1, 1],
  "66 分に、22 番を 7 番と": [1, 1, 1],
  "66 分に、22 番を 26 番と": [1, 1, 1],
  "66 分に、9 番を 10 番と": [1, 1, 1],
  "46 分と 66 分を両方取り消す": [1, 1, 1],
  "決勝の 70 分を取り消し、25 番を先発に": [1, 1, 1],
  [oddKeeper]: [2, 2, 2],
};
const everything = Object.entries(kinds).flatMap(([name, list]) => list.map((h, i) => ({ ...h, name: `${name}（${h.k} ${i + 1}）`, kind: name })));

test("見本: 種類ごとの件数・検証を通った数・直す前の作りで食い違う数", () => {
  const got = Object.fromEntries(Object.entries(kinds).map(([name, list]) =>
    [name, [list.length, list.filter((h) => h.ok).length, list.filter((h) => wasWrong(h.m, h.sc, h.k)).length]]));
  assert.deepEqual(got, COUNTS);
});

/* ------------------------------ 顔ぶれ ------------------------------ */
for (const kind of Object.keys(COUNTS)) test(`顔ぶれ: ${kind} — 先発 ＋ 残っている交代 − 退場 と同じ`, () => {
  for (const { m, k, sc, name } of everything.filter((h) => h.kind === kind)) {
    for (const t of timesOf(m, sc, k)) {
      const r = E.rosterAt(m, sc, k, t), on = inShape(r.shape, r.assign);
      const want = [...expected(m, sc, k, t)].sort((a, b) => a - b);
      assert.deepEqual([...on].sort((a, b) => a - b), want, `${name} t=${t}: ピッチの番号`);
      assert.deepEqual(listedOn(m, sc, k, t).sort((a, b) => a - b), want, `${name} t=${t}: 選手の一覧の「出場中」`);
      if (kind === oddKeeper) continue;
      for (const s of F.SHAPES[r.shape]) if (s.role === "GK")
        assert.equal(m.teams[k].squad.find((p) => p.no === r.assign[s.id]).pos, "GK", `${name} t=${t}: GK の枠`);
    }
  }
});

/* --------------------------- ほかを動かさない --------------------------- */
test("直すのは、食い違う段の、違う枠だけ（ほかの枠の番号と、欄の順は前のまま）", () => {
  let looked = 0;
  for (const { m, k, sc, name } of everything) E.phasesOf(m, sc, k).forEach((p, i) => {
    if (i === 0) return;
    const at = `${name} ${i + 1} つ目の段`;
    assert.equal(E.phaseRoster(m, sc, k, i).fixed, wasWrongAt(m, sc, k, i), `${at}: 直すのは、食い違うときだけ`);
    const r = E.rosterAt(m, sc, k, p.from);
    if (r.shape !== p.shape) return;                      // 退場で 10 人の形に組み直した段
    const before = namesOnly(m, sc, k, i, p.from), on = expected(m, sc, k, p.from), nos = Object.values(before);
    for (const s of F.SHAPES[p.shape]) {
      const n = before[s.id];
      if (n == null || !on.has(n)) continue;              // 空いていた枠・居てはいけない人の枠
      const twins = Object.keys(before).filter((id) => before[id] === n);
      if (twins.length === 1) assert.equal(r.assign[s.id], n, `${at} ${s.id}: 違わない枠`);
      else assert.equal(twins.filter((id) => r.assign[id] === n).length, 1, `${at} ${n} 番: 2 つの枠の、どちらか 1 つに残る`);
    }
    const ids = Object.keys(p.assign), now = Object.keys(r.assign);
    const added = now.length !== ids.length || ids.some((id) => !now.includes(id));
    assert.deepEqual(now, added ? F.SHAPES[p.shape].map((s) => s.id).filter((id) => now.includes(id)) : ids, `${at}: 欄の順`);
    if (!same(nos, on)) looked++;
  });
  assert.ok(looked > 100, `食い違う段を見た数 ${looked}`);
});

test("段より後の交代は、いまのまま: 出た人の枠だけが替わり、入った人の時刻が残る", () => {
  const { sc, ok } = bra(C(9, 22), enter(BRA, "BRA", 80, 9, 10));
  assert.ok(ok);
  const t = minT(BRA, 80), before = E.rosterAt(BRA, sc, "BRA", t - 0.5), after = E.rosterAt(BRA, sc, "BRA", t + 0.5);
  const moved = Object.keys(after.assign).filter((s) => after.assign[s] !== before.assign[s]);
  assert.deepEqual(moved.map((s) => [before.assign[s], after.assign[s]]), [[9, 10]]);
  assert.deepEqual(before.entered, {});
  assert.deepEqual(after.entered, { 10: t });
});

test("9 番の 60 分の退場: 66 分の段でも 10 人の形のままで、枠と番号が動かない", () => {
  const { sc } = kinds["9 番の 60 分の退場"][0], t = minT(BRA, 66);
  const a = E.rosterAt(BRA, sc, "BRA", t - 0.5), b = E.rosterAt(BRA, sc, "BRA", t + 0.5), c = E.rosterAt(BRA, sc, "BRA", minT(BRA, 67));
  assert.equal(F.SHAPES[b.shape].length, 10);
  assert.equal(c.shape, b.shape);
  assert.equal(b.shape, a.shape);
  assert.deepEqual({ ...b.assign }, { ...a.assign });
  assert.equal(b.outage.no, 9);
  assert.equal(b.phaseFrom, t);
});

test("退場のあとに組んだ段は、形が変わらない（枠を 1 つ空けたまま）", () => {
  const { sc } = kinds["退場 → 陣形 → 前の交代を取り消す"][0], r = E.rosterAt(BRA, sc, "BRA", minT(BRA, 60) + 0.5);
  assert.equal(r.shape, "442");
  assert.equal(inShape("442", r.assign).length, 10);
  assert.equal(r.outage, null);
});

/* ------------------------------- 組み方 ------------------------------- */
// [仮定, 段の番号, 枠ごとの番号]
const T46 = 1, T66 = 2;
const both = bra(C(20, 19), C(9, 22));
const mids = bra(C(5, 17), C(8, 18), starter(BRA, "BRA", "DM", 14), starter(BRA, "BRA", "RCM", 2));
const ten = bra(C(20, 19), C(9, 22), starter(BRA, "BRA", "ST", 10));
// 決勝の後半の段で DM と LCB を入れ替えて保存した仮定。段の名前を直に入れ替えて作る
// （S.withSlotSwap は、直した段なら並びを段に書き直すので、E.rosterAt の誤りを隠してしまう）
const halfSwap = (sc) => {
  const next = S.fork(FINAL, sc), phases = E.phasesOf(FINAL, sc, "ARG").map((p) => ({ ...p, assign: { ...p.assign } }));
  const a = phases[1].assign;
  [a.DM, a.LCB] = [a.LCB, a.DM];
  next.lineup = { ...(next.lineup || {}), ARG: { phases } };
  return { scenario: next, validation: S.validateScenario(FINAL, next) };
};
const PLACES = {
  "46 分と 66 分を両方取り消す": [both, { [T66]: { LW: 9, ST: 20 } }],
  "先発の RB を 14 番・RCB を 24 番に": [bra(starter(BRA, "BRA", "RB", 14), starter(BRA, "BRA", "RCB", 24)), { [T46]: { RB: 14, RCB: 24 }, [T66]: { RB: 14, RCB: 24 } }],
  "先発の RCB を 25 番・RW を 14 番に": [bra(starter(BRA, "BRA", "RCB", 25), starter(BRA, "BRA", "RW", 14)), { [T46]: { RCB: 25, RW: 14 }, [T66]: { RCB: 25, RW: 14 } }],
  "中盤の 2 人の交代を取り消し、先発の DM を 14 番・RCM を 2 番に": [mids, { [T46]: { RDM: 14, LDM: 2 }, [T66]: { RDM: 14, LDM: 2 } }],
  "先発の GK を 12 番・LCB を 14 番にして、2 つの枠を入れ替える": [bra(
    starter(BRA, "BRA", "GK", 12), starter(BRA, "BRA", "LCB", 14), swap(BRA, "BRA", 100, "GK", "LCB")), { [T46]: { GK: 12 } }],
  "先発の 9 番を 10 番にして、46 分と 66 分を取り消す": [ten, { [T46]: { AM: 20, ST: 10 }, [T66]: { AM: 7, LW: 20, ST: 10 } }],
  "5 番の 60 分の退場と、22 番を 7 番と（退場の前の並び）": [kinds["5 番の 60 分の退場と、22 番を 7 番と"][0], { [T66]: { RDM: 5, AM: 9, LW: 22, ST: 19 } }],
  "決勝の後半の段で、DM と LCB を入れ替える": [build(FINAL, "ARG", halfSwap), { 1: { DM: 19, LCB: 5 } }],
  "同じ入れ替えのあとに、70 分を取り消し、25 番を先発に": [build(FINAL, "ARG", halfSwap, cancel(FINAL, "ARG", 13, 25), starter(FINAL, "ARG", "LB", 25)), { 1: { DM: 19, LCB: 5, LB: 25 } }],
};
// 交代の一覧と、段の欄の順を逆にした、同じ中身の仮定
const reversed = ({ m, k, sc }) => {
  const next = S.fork(m, sc);
  next.subs[k] = [...next.subs[k]].reverse();
  next.lineup = { ...(next.lineup || {}), [k]: { phases: E.phasesOf(m, sc, k).map((p) => ({ ...p, assign: Object.fromEntries(Object.entries(p.assign).reverse()) })) } };
  return { m, k, sc: next };
};
for (const [name, [h, byPhase]] of Object.entries(PLACES)) test(`組み方: ${name}`, () => {
  assert.ok(h.ok, "規則の検証を通る");
  for (const { m, k, sc } of [h, reversed(h)]) for (const [i, slots] of Object.entries(byPhase)) {
    const pick = (a) => Object.fromEntries(Object.keys(slots).map((s) => [s, a[s]]));
    assert.deepEqual(pick(E.phaseRoster(m, sc, k, +i).assign), slots, `${+i + 1} つ目の段（退場の前の並び）`);
    if ((sc.outages || {})[k] && m !== FINAL) continue;
    assert.deepEqual(pick(E.rosterAt(m, sc, k, E.phasesOf(m, sc, k)[i].from + 0.5).assign), slots, `${+i + 1} つ目の段の 0.5 秒あと`);
  }
});

/* ------------------------------ 直す前と同じ ------------------------------ */
// 下の印は、直す前の作りで 1 回だけ出した物
const mark = (x) => createHash("sha256").update(JSON.stringify(x)).digest("hex").slice(0, 16);
const UNEDITED = {
  "wc2026-r32-bra-jpn JPN": "e0cbf48e09d5ce55", "wc2026-r32-bra-jpn BRA": "c770f9da1e8a9b36",
  "wc2026-r16-arg-egy ARG": "02d683988b061329", "wc2026-r16-arg-egy EGY": "c8eae73e9d4f5df8",
  "wc2026-final-esp-arg ESP": "0b60f4b73a60de7d", "wc2026-final-esp-arg ARG": "898982f55e5f1bad",
  "wc2026-sf-fra-esp FRA": "cf7acec9a635e020", "wc2026-sf-fra-esp ESP": "323bd227d35a16d0",
};
test("編集なしの 4 試合: 顔ぶれと並びの答えが、直す前と 1 字も同じ", () => {
  const got = {};
  for (const { m, k, sc } of kinds["編集なし"]) got[`${m.meta.id} ${k}`] = mark(timesOf(m, sc, k).map((t) => {
    const r = E.rosterAt(m, sc, k, t);
    return [t, r.shape, r.phaseFrom, Object.entries(r.assign), r.entered, r.outage];
  }));
  assert.deepEqual(got, UNEDITED);
});

test("同じ中身の仮定の印（scenarioHash）が、直す前と同じ", () => {
  const got = Object.fromEntries(packs.map((m) => [m.meta.id, E.scenarioHash(act(m))]));
  got["9→22 の取り消し"] = E.scenarioHash(bra(C(9, 22)).sc);
  got["20→19 の取り消し"] = E.scenarioHash(bra(C(20, 19)).sc);
  got["9 番の 60 分の退場"] = E.scenarioHash(bra(dismiss(BRA, "BRA", 60, 9)).sc);
  got["先発の RB を 2 番に"] = E.scenarioHash(bra(starter(BRA, "BRA", "RB", 2)).sc);
  got["日本の 60 分の 4-4-2"] = E.scenarioHash(build(BRA, "JPN", formation(BRA, "JPN", 60, "442")).sc);
  assert.deepEqual(got, {
    "wc2026-r32-bra-jpn": -1522396563, "wc2026-r16-arg-egy": 94188482, "wc2026-final-esp-arg": 1536550032, "wc2026-sf-fra-esp": -1533684084,
    "9→22 の取り消し": -691588062, "20→19 の取り消し": 1834766620, "9 番の 60 分の退場": -1409800643,
    "先発の RB を 2 番に": 1566947073, "日本の 60 分の 4-4-2": 1705924877,
  });
});

/* ------------------------ 壊れた文書と、直さない段 ------------------------ */
const FROM66 = minT(BRA, 66), END = E.playedRange(BRA).t1;
// ブラジルの段と交代を書き換えた文書。cut = 取り消しておく交代（[出た人, 入った人]）
const doc = (edit, { cut = [20, 19], more = [], out = [] } = {}) => {
  const phases = BRA.teams.BRA.phases.map((p) => ({ from: p.from, shape: p.shape, assign: { ...p.assign } }));
  const rows = (k) => BRA.subsActual[k].map((s) => [s.t, s.out, s.in]);
  const subs = { JPN: rows("JPN"), BRA: rows("BRA").filter((s) => !(cut && s[1] === cut[0] && s[2] === cut[1])).concat(more) };
  const lineup = { BRA: { phases: edit(phases) || phases } };
  return {
    text: JSON.stringify({ l: "壊れた文書", s: subs, u: lineup, ...(out.length ? { g: { BRA: out.map(([t, no]) => [t, no, "red-card", null]) } } : {}) }),
    bundle: JSON.stringify({ v: 1, kind: "rpdx-bundle", match: BRA.meta.id, overrides: {
      subs, lineup, ...(out.length ? { outages: { BRA: out.map(([t, no]) => ({ t, no, kind: "red-card" })) } } : {}) } }),
  };
};
const cut66 = { cut: [9, 22] };
const BROKEN = {
  // 直さない段。1 つの条件だけに当たる形で作ってある。wrong = 食い違う段の数、fixed = 段ごとに直したか、rows = 直す前の答え
  "10 人の陣形の段が、取り消した交代で入る人を名指しする": { wrong: 1, fixed: [false, false],
    ...doc((p) => { p[2].shape = "10_441"; p[2].assign = { GK: 1, RB: 13, RCB: 4, LCB: 3, LB: 16, RM: 26, RCM: 5, LCM: 8, LM: 22, ST: 19 }; }, cut66),
    rows: ["4231 GK1 RB13 RCB4 LCB3 LB16 RDM5 LDM8 RW26 AM9 LW7 ST19",
      "10_441 GK1 RB13 RCB4 LCB3 LB16 RM26 RCM5 LCM8 LM22 ST19", "10_441 GK1 RB13 RCB4 LCB3 LB16 RM26 RCM17 LCM18 LM22 ST19"] },
  "始めの段の、交代で替わらない枠に、同じ番号が 2 人": { wrong: 2, fixed: [false, false], ...doc((p) => { p[0].assign.LB = 3; }, cut66),
    rows: ["4231 GK1 RB13 RCB4 LCB3 LB16 RDM5 LDM8 RW26 AM9 LW7 ST19",
      "4231 GK1 RB13 RCB4 LCB3 LB16 RDM5 LDM8 RW26 AM7 LW22 ST19", "4231 GK1 RB13 RCB4 LCB3 LB16 RDM17 LDM18 RW26 AM7 LW22 ST19"] },
  "始めの段の、交代で替わらない枠に、名簿に無い番号": { wrong: 2, fixed: [false, false], ...doc((p) => { p[0].assign.LB = 99; }, cut66),
    rows: ["4231 GK1 RB13 RCB4 LCB3 LB16 RDM5 LDM8 RW26 AM9 LW7 ST19",
      "4231 GK1 RB13 RCB4 LCB3 LB16 RDM5 LDM8 RW26 AM7 LW22 ST19", "4231 GK1 RB13 RCB4 LCB3 LB16 RDM17 LDM18 RW26 AM7 LW22 ST19"] },
  "退場が 2 件": { wrong: 1, fixed: [false, false], ...doc(() => {}, { ...cut66, out: [[minT(BRA, 50), 13], [minT(BRA, 55), 4]] }),
    rows: ["4231 GK1 RB13 RCB4 LCB3 LB16 RDM5 LDM8 RW26 AM9 LW7 ST19",
      "10_441 GK1 RB5 RCB3 LCB16 LB8 RM7 RCM22 LCM19 LM26", "10_441 GK1 RB17 RCB3 LCB16 LB18 RM7 RCM22 LCM19 LM26"] },
  // 同じ 66 分に 9→22・22→10 と続けて替える（いまも、10 番が居て 22 番が居ない = 合っている）
  "同じ時刻につながった交代": { wrong: 0, fixed: [false, false], ...doc(() => {}, { cut: null, more: [[FROM66, 22, 10]] }),
    rows: ["4231 GK1 RB13 RCB4 LCB3 LB16 RDM5 LDM8 RW26 AM9 LW7 ST19",
      "4231 GK1 RB13 RCB4 LCB3 LB16 RDM5 LDM8 RW26 AM7 LW10 ST19", "4231 GK1 RB13 RCB4 LCB3 LB16 RDM17 LDM18 RW26 AM7 LW10 ST19"] },
  "始めの段の全部の枠が同じ番号": { wrong: 2, fixed: [false, false], ...doc((p) => { for (const s in p[0].assign) p[0].assign[s] = 5; }, cut66),
    rows: ["4231 GK1 RB13 RCB4 LCB3 LB16 RDM5 LDM8 RW26 AM9 LW7 ST19",
      "4231 GK1 RB13 RCB4 LCB3 LB16 RDM5 LDM8 RW26 AM7 LW22 ST19", "4231 GK1 RB13 RCB4 LCB3 LB16 RDM17 LDM18 RW26 AM7 LW22 ST19"] },
  // 直す段。46 分の 20→19 を取り消してあり、壊した段そのものが食い違う
  "始めの段に、陣形に無い名前の枠（12 人目）": { wrong: 2, fixed: [true, true], ...doc((p) => { p[0].assign.XX = 10; }) },
  "2 つ目の段が GK だけ": { wrong: 2, fixed: [true, true], ...doc((p) => { p[1].assign = { GK: 1 }; }) },
  "2 つ目の段に、陣形に無い名前の枠": { wrong: 2, fixed: [true, true], ...doc((p) => { p[1].assign.XX = 10; }) },
  "2 つ目の段の GK の枠に野手": { wrong: 2, fixed: [true, true], ...doc((p) => { p[1].assign.GK = 4; p[1].assign.RCB = 1; }) },
  "from が逆順": { wrong: 2, fixed: [true, true], ...doc((p) => [p[0], p[2], p[1]]) },
  "from が同じ": { wrong: 2, fixed: [true, true], ...doc((p) => { p[2].from = p[1].from; }) },
  "from が null": { wrong: 2, fixed: [true, true], ...doc((p) => { p[1].from = null; }) },
};
const row = (r) => r.shape + " " + Object.entries(r.assign).map(([s, n]) => s + n).join(" ");
for (const [name, d] of Object.entries(BROKEN)) test(`壊れた文書: ${name} — ${d.rows ? "直さず、直す前と同じ答え" : "直す"}・例外を出さない`, () => {
  const sc = SCN.parse(BRA, d.text).scenario, viaBundle = SCN.parseBundle(BRA, d.bundle);
  assert.equal(viaBundle.error, undefined);
  const phases = E.phasesOf(BRA, sc, "BRA"), later = phases.slice(1).map((_, i) => i + 1);
  assert.equal(later.filter((i) => wasWrongAt(BRA, sc, "BRA", i)).length, d.wrong, "直す前の作りで食い違う段の数");
  for (const x of [sc, viaBundle.scenario]) {
    assert.deepEqual(later.map((i) => E.phaseRoster(BRA, x, "BRA", i).fixed), d.fixed, "段ごとに、直したか");
    if (d.rows) assert.deepEqual([2880.5, FROM66 + 0.5, END].map((t) => row(E.rosterAt(BRA, x, "BRA", t))), d.rows);
    else for (const t of timesOf(BRA, x, "BRA")) {
      const r = E.rosterAt(BRA, x, "BRA", t), on = expected(BRA, x, "BRA", t);
      assert.ok(same(inShape(r.shape, r.assign), on), `t=${t} ${row(r)}`);
      if (phaseIndexAt(BRA, x, "BRA", t) > 0) assert.equal(Object.keys(r.assign).length, on.size, `t=${t}: 陣形に無い名前の枠は残さない`);
    }
  }
  for (const p of phases.slice(1)) for (const t of [p.from - 0.5, p.from + 0.5]) {
    for (const q of E.stateAt(BRA, sc, t).players) assert.ok(Number.isFinite(q.x) && Number.isFinite(q.y), `t=${t} ${q.no} 番の位置`);
    S.withSlotSwap(BRA, sc, "BRA", t, "RB", "LB");
  }
  for (const n of Object.values(SIM.outcome(BRA, sc).score)) assert.ok(Number.isInteger(n) && n >= 0);
});

test("表示されない段に名簿に無い番号が在り、退場と重なっても、例外を出さない", () => {
  // 2 つ目の段は、3 つ目と同じ時刻に始まるので、一度も使われない。前の段をたどるときにだけ読む
  const { text } = doc((p) => { p[1].from = p[2].from; p[1].assign.RCB = 99; }, { ...cut66, out: [[minT(BRA, 60), 13]] });
  const sc = SCN.parse(BRA, text).scenario;
  for (const t of timesOf(BRA, sc, "BRA")) {
    const r = E.rosterAt(BRA, sc, "BRA", t);
    assert.ok(same(inShape(r.shape, r.assign), expected(BRA, sc, "BRA", t)), `t=${t} ${row(r)}`);
  }
});

/* -------------------------------- 速さ -------------------------------- */
// 段の切り替わりで枠が変わった人が、9.9m/s を超えない。前後 3 秒は 0.05 秒刻み、その外の 60 秒までは 0.5 秒刻み。
// 外す時間（入った直後の 35 秒・出る前の 2 秒・ハーフの始まり）は、名簿変更の前後を見る試験（property）と同じ
const slotOf = (r, no) => Object.keys(r.assign).find((s) => r.assign[s] === no);
const phaseMarks = (m, sc, k) => {
  const { t0, t1 } = E.playedRange(m);
  return [...new Set(E.phasesOf(m, sc, k).map((p) => p.from))].filter((t) => t > t0 + 40 && t < t1 - 40
    && !Object.values(m.time).some((p) => p.start > 0 && Math.abs(t - p.start) < 12));
};
const topSpeed = (m, sc, k, no, mk) => {
  const pr = E.presenceOf(m, sc, k, no);
  let top = 0;
  for (const [a, b, step] of [[mk - 60, mk - 3, 0.5], [mk - 3, mk + 3, 0.05], [mk + 3, mk + 60, 0.5]]) {
    let prev = null;
    for (let i = 0, n = Math.round((b - a) / step); i <= n; i++) {
      const t = a + i * step;
      if (t < pr.from + 35 || t > pr.to - 2) { prev = null; continue; }
      const p = E.stateFrozenPos(m, sc, k, no, t);
      if (prev) top = Math.max(top, Math.hypot(p.x - prev.x, p.y - prev.y) / step);
      prev = p;
    }
  }
  return top;
};
// [仮定, 段で枠が変わった人の数]。9 番の退場は 0 人（枠が動かない）なので、そのチームの全員を見る
const RUNNERS = {
  "66 分の交代を取り消す": [bra(C(9, 22)), 2],
  "46 分と 66 分を両方取り消す": [both, 2],
  "66 分に、22 番を 26 番と": [kinds["66 分に、22 番を 26 番と"][0], 2],
  "9 番の 60 分の退場": [kinds["9 番の 60 分の退場"][0], 0],
  "退場のあとに陣形を変え、退場を取り消す": [bra(dismiss(BRA, "BRA", 50, 26), formation(BRA, "BRA", 60, "442"), pardon(BRA, "BRA")), 10],
  "75 分に陣形を変えてから、66 分の交代を取り消す": [bra(formation(BRA, "BRA", 75, "442"), C(9, 22)), 11],
};
// 陣形を変えた瞬間に選手が 1 刻みで跳ぶ不具合（#302）が残っている。ここに書いた人（番号@切り替えの時刻: m/s）だけを許す。
// 新しい人が出る・0.15 を超えて速くなる・直ったのに残っている、のどれでも落ちる。書いていない仮定は、0 人のまま
const KNOWN_RUNS = {
  "退場のあとに陣形を変え、退場を取り消す": { "4@3780": 12.8, "3@3780": 13.0, "13@3780": 13.0, "16@3780": 12.3 },
  "75 分に陣形を変えてから、66 分の交代を取り消す": { "4@4680": 18.0, "3@4680": 20.1, "13@4680": 20.2 },
};
for (const [name, [{ m, k, sc }, count]] of Object.entries(RUNNERS)) test(`速さ: ${name} — 段で枠が変わった人は${KNOWN_RUNS[name] ? "、既知の人のほかは" : ""} 9.9m/s 以下`, () => {
  let moved = 0;
  const fast = {}, known = KNOWN_RUNS[name] || {};
  for (const mk of phaseMarks(m, sc, k)) {
    const a = E.rosterAt(m, sc, k, mk - 0.5), b = E.rosterAt(m, sc, k, mk + 0.5);
    const stay = Object.values(b.assign).filter((no) => slotOf(a, no));
    const changed = stay.filter((no) => slotOf(a, no) !== slotOf(b, no));
    moved += changed.length;
    for (const no of count ? changed : stay) {
      const v = topSpeed(m, sc, k, no, mk);
      if (v > 9.9) fast[`${no}@${mk}`] = +v.toFixed(2);
    }
  }
  const only = (keep) => Object.fromEntries(Object.entries(fast).filter(keep));
  assert.deepEqual(only(([key]) => !(key in known)), {}, "新しく 9.9m/s を超えた人（番号@時刻: m/s）");
  assert.deepEqual(only(([key, v]) => v > known[key] + 0.15), {}, "既知の人が、前より速くなった");
  assert.deepEqual(Object.keys(known).filter((key) => !(key in fast)), [], "直った人は、KNOWN_RUNS から外す");
  assert.equal(moved, count, "段で枠が変わった人の数");
});

/* ----------------------- 自作の試合で、番号を替えたあと ----------------------- */
// 名簿 20 人。9 番は先発、15 番と 20 番は控え
const side = (code) => ({
  code, name: code, formation: "433",
  squad: ["GK", "DF", "DF", "DF", "DF", "MF", "MF", "MF", "FW", "FW", "FW", "GK", "DF", "DF", "FW", "MF", "MF", "FW", "DF", "FW"]
    .map((pos, i) => ({ no: i + 1, pos, name: `${code}${i + 1}` })),
  xi: { GK: 1, RB: 2, RCB: 3, LCB: 4, LB: 5, DM: 6, RCM: 7, LCM: 8, RW: 10, ST: 9, LW: 11 },
});
// 画面で背番号を替えたときと同じ: 名簿と、仮定の交代の番号だけを替える（段の名前は古い番号のまま）
const renumber = (m, sc, from, to) => {
  const r = G.editEntry(m, "AAA", from, { no: to });
  assert.ok(r.ok, r.error);
  const next = S.fork(m, sc), sw = (n) => (n === from ? to : n);
  next.subs.AAA = next.subs.AAA.map((s) => ({ ...s, out: sw(s.out), in: sw(s.in) }));
  return next;
};
const OLD60 = "442 GK1 RB5 RCB2 LCB3 LB4 RM15 RCM8 LCM6 LM11 RS10 LS7";
for (const [name, steps, fixed] of [
  ["9 番を 30 番に", [[9, 30]], false],
  ["9 番と控えの 20 番を付け替える", [[9, 30], [20, 9], [30, 20]], false],
  ["入った 15 番と、出続ける先発の 5 番を付け替える", [[15, 30], [5, 15], [30, 5]], false],
  ["入った 15 番と、控えの 20 番を付け替える", [[15, 30], [20, 15], [30, 20]], true],
]) test(`自作の試合で 9→15 の交代と陣形の変更のあとに番号を替える: ${name} — ${fixed ? "直す" : "いまの答えのまま"}`, () => {
  const m = G.createMatch({ seed: "roster-members", home: side("AAA"), away: side("BBB"), events: [] });
  let sc = S.withSub(m, act(m), "AAA", { t: minT(m, 50), out: 9, in: 15 }).scenario;
  sc = S.withFormation(m, sc, "AAA", 60, "442").scenario;
  assert.equal(row(E.rosterAt(m, sc, "AAA", minT(m, 60) + 0.5)), OLD60);
  for (const [from, to] of steps) sc = renumber(m, sc, from, to);
  assert.equal(E.phaseRoster(m, sc, "AAA", 1).fixed, fixed);
  for (const t of [minT(m, 60) + 0.5, E.playedRange(m).t1]) {
    const r = E.rosterAt(m, sc, "AAA", t);
    if (!fixed) { assert.equal(row(r), OLD60); continue; }
    assert.ok(same(inShape(r.shape, r.assign), expected(m, sc, "AAA", t)), row(r));
    assert.ok(Object.values(r.assign).includes(20) && !Object.values(r.assign).includes(15), row(r));
  }
});
