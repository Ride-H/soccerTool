// #222 延長の出来事をあとから足しても、それより 60 秒以上前の世界が変わらない（選手と球の位置を 0.001m で見る）。
// 組は 160 通り: 最後に足す種類 5（得点・シュート・コーナー・PK の成功と失敗）× 前の種類 8（無しを含む）×
// 場所 4（延長前半・延長後半・2 つの境目）。作り方と見る時刻は live222.mjs の pastCase・pastTimes。
// 足す前の世界と、足したあとの世界は、1 組ごとに、別に読み込んだ世界で作る。
// 種を変えた大きい組（3,000 組）は、毎回は回さない（回した記録は、開発の証拠に残す）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SRC_ORDER } from "./load.mjs";
import { freshMaker, pastCheck, MUT } from "./live222.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fresh = freshMaker(join(here, "..", "src"), SRC_ORDER);
const failing = (mk, seeds) => seeds.map((n) => pastCheck(mk, n)).filter((r) => !(r.worst <= 0.001))
  .map((r) => `種 ${r.n}（${r.label}）: ${r.worst === Infinity ? "人が合わないか、数でない値" : r.worst.toFixed(4) + " m"}・足した出来事の ${r.before == null ? "-" : r.before.toFixed(1)} 秒前`);
const range = (a, b) => Array.from({ length: b - a }, (_, i) => a + i);

for (const [name, a, b] of [["延長前半", 0, 40], ["延長後半", 40, 80], ["後半→延長前半の境目", 80, 120], ["延長前半→延長後半の境目", 120, 160]]) {
  test(`#222 あとから足しても、60 秒より前は変わらない: ${name}（40 組）`, () => {
    assert.deepEqual(failing(fresh, range(a, b)), []);
  });
}

// 3,000 組（種 0〜2,999）を回したとき、寄せる点の手前の幅を元のまま（9 秒までにしない）にすると落ちた 11 組。
// 160 組だけでは、この戻し方が見えない（1 つも落ちない）ので、落ちた種を固定して毎回見る。
// いまの形では 11 組とも毎回見る。戻した形では、1 組落ちるまで見る。
const ANCHOR_SEEDS = [362, 966, 1038, 1141, 1188, 2093, 2133, 2732, 2773, 2884, 2946];
test("#222 あとから足しても、60 秒より前は変わらない: 寄せる点の手前の幅で見える 11 組", () => {
  assert.deepEqual(failing(fresh, ANCHOR_SEEDS), []);
});

// 直した行を戻すと、必ず落ちる（この試験に、見る力があること）
// 3 つ目の数 = 落ちなければならない組の数（無ければ全部）。落ちた組がその数に届いたら、そこで止める
for (const [name, seeds, least] of [
  ["流れの点を、決まった時刻に打たない", [0, 1, 2]],
  ["延長の球の点に、離れる秒数を入れない", [47, 50, 52]],
  ["影響の始まりを 90 秒前にする", [0, 1, 2]],
  ["寄せる点に、手前の幅を付けない", ANCHOR_SEEDS, 1],
]) {
  test(`#222 戻すと落ちる: ${name}`, () => {
    const mk = () => fresh(MUT[name]);
    mk();                                   // 差し替える文が見つからなければ、ここで例外になる
    let fell = 0;
    for (const n of seeds) { fell += failing(mk, [n]).length; if (least && fell >= least) break; }
    assert.ok(fell >= (least ?? seeds.length), `戻しても落ちない組がある（${seeds.length} 組のうち ${fell} 組が落ちた）`);
  });
}
