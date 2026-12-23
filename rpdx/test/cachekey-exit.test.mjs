// #216 の続き — 退場・負傷で退く間の名前と、結果を作る側の控え（policy）の「幾何のみモード」。
// 控えの鍵そのものの試験は cachekey.test.mjs にある。
import { test } from "node:test";
import assert from "node:assert/strict";
import { RPDX, MATCH, MATCHES } from "./load.mjs";

const { engine: E, danger: D, subs: S, sim: SIM, policy: POL } = RPDX;

/* ------------------------------ 退く間の名前 ------------------------------ */

const NAMES = [{ name: "First", ja: "一つ目", label: "一" }, { name: "Second", ja: "二つ目", label: "二" },
  { name: "Second", ja: "二つ目", label: "三" }, { name: "Third" }];

// 退く 5 秒前・5 秒後・退き終わる直前に、いまの仮定の name・ja・label が出る
const checkLeaving = (m, base, team, no, t) => {
  const orig = m.teams[team].squad.find((p) => p.no === no);
  const at = (sc, tt) => {
    const p = E.stateAt(m, sc, tt).players.find((q) => q.team === team && q.no === no);
    return [p.name, p.ja, p.label, p.onPitch, !!p.dismissed];
  };
  for (const o of NAMES) {
    const sc = S.fork(m, base), want = [o.name, o.ja || o.name, o.label || orig.label];
    sc.nameOverrides = { [team]: { [no]: o } };
    assert.deepEqual(at(sc, t - 5), [...want, true, false], "退く 5 秒前");
    assert.deepEqual(at(sc, t + 5), [...want, false, true], "退く 5 秒後");
    assert.deepEqual(at(sc, t + 29), [...want, false, true], "退き終わる直前");
  }
  assert.deepEqual(at(base, t + 5), [orig.name, orig.ja, orig.label, false, true], "上書きが無ければ名簿の名前");
  // 別の選手の名前を変えても、退く選手の名前は変わらない
  const other = S.fork(m, base);
  other.nameOverrides = { [team]: { [no + 100]: NAMES[0] }, [E.oppOf(m, team)]: { [no]: NAMES[0] } };
  assert.deepEqual(at(other, t + 5).slice(0, 3), [orig.name, orig.ja, orig.label], "別の選手の上書き");
};
const withOutage = (kind, team, no, t) => {
  const sc = S.fromActual(MATCH, "x");
  sc.outages = { [team]: [{ t, no, kind }] };
  return sc;
};

test("#216 名前の上書き: 仮定で入れた退場で退く間も、いまの名前が出る", () => {
  checkLeaving(MATCH, withOutage("red-card", "BRA", 5, 3000), "BRA", 5, 3000);
});

test("#216 名前の上書き: 仮定で入れた負傷（交代なし）で退く間も、いまの名前が出る", () => {
  checkLeaving(MATCH, withOutage("injury-no-sub", "JPN", 15, 3600), "JPN", 15, 3600);
});

test("#216 名前の上書き: 実際の試合の退場で退く間も、いまの名前が出る", () => {
  const m = MATCHES["wc2026-final-esp-arg"], found = Object.entries(m.outagesActual).flatMap(([k, l]) => l.map((o) => [k, o.no, o.t]));
  assert.ok(found.length > 0, "退場のある試合で見ている");
  for (const [team, no, t] of found) checkLeaving(m, S.fromActual(m, "x"), team, no, t);
});

/* ------------------------------ 結果を作る側の控え ------------------------------ */

// 結果を、モードで 3 点離れるものに差し替えて f を動かす。差し替えとモードは、必ず元へ戻す。
// policy の控えは消す関数が無いので、写した試合を使い、ほかの試験に差し替えの結果が残らないようにする
const withModes = (f) => {
  const real = SIM.outcome, m = structuredClone(MATCH);
  SIM.outcome = () => ({ sig: D.isGeomOnly() ? 2 : 1, score: { BRA: 0, JPN: D.isGeomOnly() ? 3 : 0 } });
  try { f(m, (geom, sc) => { D.setGeomOnly(geom); return POL.objective(m, sc, "JPN"); }); } finally { SIM.outcome = real; D.setGeomOnly(false); }
};
const checkModes = (value, next) => {
  const a = value(false, next()), b = value(true, next()), c = value(false, next());
  // 危険度の分は 0.01 倍なので、2 点以上動くのは、得失点差の分が新しくなったときだけ
  assert.ok(b - a > 2, `モードを替えたら、得失点差の分が新しい値になる（${a} → ${b}）`);
  assert.equal(c, a, "モードを戻したら、前の値に戻る");
};

test("#216 結果を作る側の控え: 同じ物体のまま幾何のみモードを替えても、前のモードの結果が出ない", () => {
  withModes((m, value) => { const sc = S.fromActual(m, "x"); checkModes(value, () => sc); });
});

test("#216 結果を作る側の控え: 中身が同じ別の物体で幾何のみモードを替えても、前のモードの結果が出ない", () => {
  withModes((m, value) => {
    checkModes(value, () => S.fromActual(m, "x"));
    // 探索（毎回、新しい物体を作る）でも同じ。点数の文字で見る
    const score = (geom) => { D.setGeomOnly(geom); return POL.gridSearch(m, "JPN", { formations: [], minutes: [46] })[0].score; };
    const s = [score(false), score(true), score(false)];
    assert.match(s[0], /JPN 0/);
    assert.match(s[1], /JPN 3/);
    assert.equal(s[2], s[0]);
  });
});
