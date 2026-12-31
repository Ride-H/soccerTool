// #222 延長の中の選手の速さ（0.5 秒刻み。上限は 9.9 m/s）。決まった 6 試合で見る。
// 試合の作り方と見る範囲は live222.mjs の speedCase・speedScan
// （入退場の途中・キックオフの 13 秒前〜14 秒後・得点の 1.5〜40 秒後の GK のほかの全員は数えない）。
// 種を変えた大きい組（100 試合と、数えない所を直す前と並べる比べ）は、毎回は回さない（回した記録は、開発の証拠に残す）。
// ここの 6 試合は、下の 2 つの戻し方のどちらかで 9.9 m/s を超える試合（この試験に、見る力があること）。
// 戻す形の 2 つは、超えた所で走査を止める。いまの形の 6 試合は、終わりまで見る。
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SRC_ORDER } from "./load.mjs";
import { freshMaker, speedCheck, MUT } from "./live222.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fresh = freshMaker(join(here, "..", "src"), SRC_ORDER);
const PULL = [192, 130, 171], SLOW = [109, 157, 181];

test("#222 延長の中で、選手の速さが 9.9 m/s を超えない（決まった 6 試合）・得点の瞬間の流れの値が 0.9 以上", () => {
  let seen = 0;
  for (const n of [...PULL, ...SLOW]) {
    const r = speedCheck(fresh, n);
    assert.ok(r.to === r.end, `種 ${n}: 延長の終わり（${r.end} 秒）まで見ていない（${r.to} 秒で止まった）`);
    assert.equal(r.nan, 0, `種 ${n}: 数でない値`);
    assert.ok(r.v <= 9.9, `種 ${n}: ${r.v.toFixed(3)} m/s（${r.who}・${r.t} 秒）`);
    // 影響の始まりから得点までの秒が「値の差 × 12 秒」以上の組だけ（ほかは、着くのを遅らせるので届かないことがある）
    for (const g of r.flows) if (g.ok) { seen++; assert.ok(g.v >= 0.9, `種 ${n}: 得点（${g.t} 秒）の瞬間の流れの値 ${g.v.toFixed(3)}`); }
  }
  assert.ok(seen >= 5, `流れの値を見た得点が少ない（${seen}）`);
});
for (const [name, seeds] of [["寄せる点の手前の幅を 4 秒にして、下限も外す", PULL], ["着くのを遅らせない", SLOW]]) {
  test(`#222 戻すと落ちる: ${name}`, () => {
    const mk = () => fresh(MUT[name]);
    mk();                                   // 差し替える文が見つからなければ、ここで例外になる
    for (const n of seeds) { const r = speedCheck(mk, n, 9.9); assert.ok(r.v > 9.9, `種 ${n}: 戻しても ${r.v.toFixed(3)} m/s`); }
  });
}
