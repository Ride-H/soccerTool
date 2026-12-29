// #265 ライブで試合中の PK を決めたら、得点板・試合の結果・仮定・心理・助言が、同じ数え方で 1 点とする。
// 確かめの中身は pkgoal-checks.mjs。選手と球の動きが変わらないことは、live222.test.mjs と golden.test.mjs が見る。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SRC_ORDER } from "./load.mjs";
import { freshMaker } from "./live222.mjs";
import { CHECKS } from "./pkgoal-checks.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const make = freshMaker(join(root, "src"), SRC_ORDER);
for (const [title, check] of Object.values(CHECKS)) test(`#265 ${title}`, () => check(make));

// 「goal」の字の行。数を決めておき、足しても減らしても落とす（訳は右）。足すときは、E.isGoal で済まないかを先に見る
const GOAL_LINES = {
  "src/duel.mjs": [1, "得点のあと 50 秒のファウルを数えない（喜びと再開）"],
  "src/engine.mjs": [6, "E.isGoal の中 1・選手と球の動き 5"],
  "src/generic.mjs": [2, "自動で作る得点（PK は作らない）"],
  "src/inputs.mjs": [1, "入口の種類の一覧"],
  "src/live.mjs": [3, "ライブの世界を作る所（PK は自分の枝）"],
  "src/sim.mjs": [3, "仮定で消す・足す得点（PK の得点は、仮定でも消さない）"],
  "src/uq.mjs": [1, "収録した試合での当たりの検証"],
  "app/ui.mjs": [7, "ボタン 2・時間軸の印 2・前後の出来事の一覧 1・知らせの文 1・得点の見直し 1"],
};
// 種類の名前で表を引く行。「goal」の字が無くても、PK が漏れる
const TYPE_TABLE = { "src/psy.mjs": [2, "勢いと覚醒の重み（どちらも E.isGoal を先に見る）"] };
test("#265 得点の数え方は E.isGoal の 1 つだけ（別の数え方を足すと落ちる）", () => {
  const files = [...readdirSync(join(root, "src")).filter((f) => f.endsWith(".mjs") && !f.startsWith("data_match")).map((f) => `src/${f}`), "app/ui.mjs"].sort();
  const count = (re) => Object.fromEntries(files.map((f) => [f, readFileSync(join(root, f), "utf8").split("\n").filter((x) => re.test(x)).length]).filter(([, n]) => n));
  const want = (table) => Object.fromEntries(Object.keys(table).sort().map((f) => [f, table[f][0]]));
  assert.deepEqual(count(/["'`]goal["'`]/), want(GOAL_LINES), "「goal」の字の行");
  assert.deepEqual(count(/\[(?:ev|e)\.type\]/), want(TYPE_TABLE), "種類の名前で表を引く行");
});
