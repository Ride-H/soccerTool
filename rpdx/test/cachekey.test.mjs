// #216 キャッシュの鍵 — what-if の結果が付いたあと、名前や設定を変えたあとに、古い世界が返らない。
// 守る約束は 2 つ: 違う中身には違うキー（古い値を返さない）／同じ中身には同じキー（保存して読み戻せる）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { RPDX, MATCHES } from "./load.mjs";

const { engine: E, subs: S, sim: SIM, generic: G, scenlib: SCN, danger: D } = RPDX;
const M = MATCHES["wc2026-r32-bra-jpn"];
const posAt = (m, sc, t) => { const st = E.stateAt(m, sc, t);
  return JSON.stringify([st.players.map((p) => [p.team, p.no, p.x, p.y]), st.ball.x, st.ball.y]); };
const clone = (v) => JSON.parse(JSON.stringify(v));

test("#216 結果を付けた直後の位置が、作り直した世界と一致する", () => {
  let changed = 0;
  for (const m of Object.values(MATCHES)) for (const k of E.teamKeys(m)) for (let i = 0; i < m.subsActual[k].length; i += 2) {
    const sc = S.withoutSub(m, S.fromActual(m, "g"), k, i).scenario;
    const from = m.subsActual[k][i].t, ts = [from + 60, from + 400, from + 900].filter((t) => t < E.playedRange(m).t1);
    delete sc.outcome;
    E.clearCaches();
    const before = ts.map((t) => posAt(m, sc, t));          // 画面と同じ順: 結果が出る前に見る
    SIM.attach(m, sc);
    const after = ts.map((t) => posAt(m, sc, t));
    E.clearCaches();
    const fresh = ts.map((t) => posAt(m, sc, t));
    assert.deepEqual(after, fresh, `${m.meta.id} ${k} 交代${i}: 結果が出る前の位置が残っている`);
    if (before.some((v, j) => v !== fresh[j])) changed++;
  }
  assert.ok(changed > 0, "結果で位置が変わる what-if が 1 つも無い（この検査が何も見ていない）");
});

test("#216 キーは中身だけで決まる（並び順・空の項目・表示用の分・画面の印は数えない）", () => {
  const a = { id: "x", label: "A", actual: false, subs: { BRA: [{ t: 100, out: 7, in: 9, min: "2'" }], JPN: [] }, lineup: null, tweaks: null };
  const b = { tweaks: {}, subs: { BRA: [{ in: 9, out: 7, t: 100 }] }, label: "B", id: "y", __notified: true };
  assert.equal(E.scenarioKey(a), E.scenarioKey(b));
  // 呼び順や端末に依らない（値を固定する）
  assert.equal(E.scenarioKey({ subs: { A: [{ t: 1, out: 2, in: 3 }] } }), "scjqyw.xgqq39.13|0");
});

test("#216 中身が違えばキーが違う（チームの取り違え・あとから足した項目も）", () => {
  const base = { subs: { BRA: [{ t: 100, out: 7, in: 9 }], JPN: [] } };
  const others = [
    { subs: { BRA: [], JPN: [{ t: 100, out: 7, in: 9 }] } },            // 世界シードは両チームを区別しない
    { ...base, nameOverrides: { BRA: { 10: { label: "A" } } } },
    { ...base, nameOverrides: { BRA: { 10: { label: "B" } } } },
    { ...base, opponentHt: { team: "BRA", staff: 1, toolShare: 0.2 } },
    { ...base, opponentHt: { team: "BRA", staff: 1, toolShare: 0.8 } },
    { ...base, opponentHt: { team: "BRA", staff: 1, toolShare: 0.8, fieldShare: 0.5 } },
    { ...base, あとから足した項目: [1] },
    { ...base, outcome: { sig: 5 } },
  ];
  assert.equal(new Set([base, ...others].map(E.scenarioKey)).size, others.length + 1);
  assert.equal(E.scenarioHash(base), E.scenarioHash(others[0]), "世界シードは据え置き（変えると収録試合の世界が動く）");
});

test("#216 名前を変え直すと、新しい名前が出る", () => {
  const sc = S.fromActual(M, "n");
  const no = E.stateAt(M, sc, 600).players.find((p) => p.team === "BRA").no;
  for (const label of ["一回目", "二回目"]) { sc.nameOverrides = { BRA: { [no]: { label } } };
    assert.equal(E.stateAt(M, sc, 600).players.find((p) => p.team === "BRA" && p.no === no).label, label); }
});

test("#216 走行距離は、背番号とチーム名が同じ別の試合と混ざらない", () => {
  const c1 = G.template(), c2 = clone(c1); c2.seed = "別の試合";
  const m1 = G.createMatch(c1), m2 = G.createMatch(c2);
  assert.notEqual(m1.meta.id, m2.meta.id, "前提: 別の試合として扱われる");
  const k = E.teamKeys(m1)[0], no = m1.teams[k].squad[5].no, dist = (m) => E.distanceCovered(m, E.actualScenario(m), k, no, 600);
  E.clearCaches(); const fresh = dist(m2);
  E.clearCaches(); const d1 = dist(m1);
  assert.notEqual(d1, fresh, "前提: 2 試合の走行距離は違う");
  assert.equal(dist(m2), fresh, "先に見た試合の走行距離が返った");
});

test("#216 保存して読み戻しても同じキー（ボールだけの編集・空の名札）", () => {
  const back = (sc) => SCN.parseBundle(M, SCN.serializeBundle(M, sc, null)).scenario;
  const f = E.editFrameAt(M, null, 1500); f.ball.x += 6; f.ball.y += 3;
  const ball = SCN.scenarioFromFrame(M, f).scenario;
  assert.ok(ball.editBall.length === 1 && !(ball.editAnchors || []).length, "前提: ボールだけの編集");
  const named = S.fromActual(M, "n"); named.nameOverrides = { BRA: { 10: { name: "X", ja: "X", label: "" } } };
  for (const sc of [ball, named]) {
    assert.equal(E.scenarioKey(back(sc)), E.scenarioKey(sc));
    assert.equal(E.scenarioKey(S.fork(M, sc)), E.scenarioKey(sc));
  }
});

test("#216 チーム記号が min や _ で始まっていても、交代の前後を取り違えない", () => {
  for (const code of ["_HM", "min"]) {
    const c = G.template(); c.home.code = code; c.seed = `記号 ${code}`;
    const m = G.createMatch(c), a = S.fromActual(m, "a"), b = S.withSub(m, a, code, { t: 3000, out: 9, in: 14 }).scenario;
    const on = (sc) => E.stateAt(m, sc, 4000).players.some((p) => p.team === code && p.onPitch && p.no === 14);
    assert.equal(on(a), false); assert.equal(on(b), true, `${code}: 交代の前の名簿が返った`);
  }
});

test("#216 世界シードの値を固定する（変えると収録試合の世界がすべて動く）", () => {
  const a = { subs: { A: [{ t: 100, out: 7, in: 9 }] }, tweaks: { A: { CB1: { dx: 0.01, dy: 0.02 } } }, outages: { A: [{ t: 900, no: 4, kind: "red-card" }] } };
  assert.deepEqual([E.scenarioHash(null), E.scenarioHash({ subs: {} }), E.scenarioHash(a)], [0,7,1053653929]);
});

test("#216 曲線の計算中に結果が付いても、前の世界と混ざらない", async () => {
  const run = (sc) => new Promise((ok) => D.curveAsync(M, sc, { step: 60, includeGK: false }, null, ok));
  const mk = () => { const sc = S.withoutSub(M, S.fromActual(M, "c"), "BRA", 1).scenario; delete sc.outcome; return sc; };
  D.clearCaches(); E.clearCaches();
  const want = JSON.stringify(D.curve(M, mk(), { step: 60, includeGK: false }));
  D.clearCaches(); E.clearCaches();
  const sc = mk(), p = run(sc);
  SIM.attach(M, sc);                                        // 計算の途中で結果が付く
  assert.ok(sc.outcome && sc.outcome.sig, "前提: 結果が変わる what-if");
  assert.equal(JSON.stringify(await p), want, "始めた時点の世界の曲線になっていない");
});
