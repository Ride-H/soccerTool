// #222 延長つきのライブの記録: 時計・「分」・攻める向き・区切り・追加時間・前の版の記録・自作の試合。
// 確かめの中身は live222-checks.mjs。比べる値は、毎回、別に読み込んだ世界で作る。
//
// 固定してある値（live222-pins.json）は、この直しを入れる前の src で取った値。
//   延長の無いライブ・延長の無い自作の試合・自分で点を渡した自作の試合・収録した試合は、この直しで 1 つも変わらない。
//   custom の「延長つき・出来事を渡す」だけは、#270 で「試合情報」の点を直したときに取り直した（違うのは点だけ。選手と球の動きは同じ）。
//   UPDATE_LIVE222=1 で実行すると、いまの値を表示するだけで比べない。
//   jump だけは別: 後半の終わりの直前（0.001 秒前）に入れた同じ記録の、区切りの瞬間の跳び［m］（live222-order.test.mjs で並べる値）。
// 前の版が書き出した文書（live222-saved.json）は、公開した版（v1.4.1・v1.4.0）のコードが書き出したものを、そのまま置いてある
//   （既定のテンプレートの試合から作った。作り直さない）。「いまの版 見本」は、この版が書き出す形の控え。
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SRC_ORDER } from "./load.mjs";
import { freshMaker, loadCtx } from "./live222.mjs";
import { CHECKS } from "./live222-checks.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fresh = freshMaker(join(here, "..", "src"), SRC_ORDER);
const DUMP = process.env.UPDATE_LIVE222 === "1";
const ctx = { ...loadCtx(here, fresh()), ...(DUMP ? { dump: {} } : {}) };

const TITLES = {
  clockAndMinute: "入力した時計と、記録の時計・「分」が合う（時計が空・「開始」を順に押した時計・交代）",
  goalDirection: "延長の得点の瞬間に、球が攻めている側のゴールにある（入力した時刻で見る）",
  marksAndClock: "「試合終了」の印が最後のピリオドの終わりに・延長の開始の印がそれぞれの始まりにあり、L.stateAt の時刻が延長でも進む",
  orderAndUndo: "並ぶ順は「ピリオド、収めたあとの時刻」。取り消しで消えるのも、その順でいちばん後のもの",
  breakEntries: "区切りで止めている間・終わりの 3 秒前に入れた出来事は、前のピリオドに収まり、次のピリオドへ影響を出さない",
  breakDoubles: "区切りで 2 つ続けて入れても（同じ時刻）、数でない値が出ない",
  breakSync: "区切りの時計合わせ: 越えたら開始の印が付き、戻したら外れる（ボタンの印と、延長の記録がある印は残る）",
  addedTime: "アディショナルタイムを変えても、延長の記録の時計が変わらず、元に戻すと記録が 1 つも変わっていない",
  mismatch: "印と試合が合わないとき、落ちず、数でない値を出さない。入口の検査は、印の形だけを見る",
  breakSubs: "区切りの交代は、交代の回数に数えない（後半 3 回 ＋ 区切り 1 回・延長前半 1 回 ＋ 区切り 1 回）",
  selectAndDrop: "延長を選んで、記録が無いままやめると、試合の ID・「分」・時計の印が、選ぶ前に戻る",
  customMatch: "自作の試合: 延長つきは印と中央の球が入り、延長なし・自分で点を渡した試合は変わらない",
  plainLive: "延長の無いライブは、出来事の種類ごとの世界の値と試合の ID が、直す前と同じ",
  recordedMatches: "収録した試合の世界の値が変わらない",
  rosterKept: "延長つきの収録した試合・自作の試合では、同じ時刻の交代 2 つ（仮定）の割当が、直す前と同じ",
  selectKeepsPast: "延長を選ぶ前と後で、後半の終わりの 60 秒より前の世界が変わらない（終わりちょうど・過ぎた記録・並びが入れ替わる記録も）",
  savedByOlder: "前の版（v1.4.1・v1.4.0）が書き出した延長つきの記録を読み込むと、時計・「分」・交代の検証が合う",
  lateGoal: "終わりのちょうど 5 秒前の得点でも、得点の瞬間の球がゴールにある（中央へ戻す球を、終わりの近くに置かない）",
  flowShape: "流れの曲線: 出来事の時刻の値・影響の始まり・着くのを遅らせる・ピリオドの終わりで 0 に戻さない",
  forcedClip: "保持を決める幅は、ピリオドの終わりで切る（区切りの警告が、次のピリオドの保持を決めない）",
  startGoal: "延長の始まりの直後の出来事が、前のピリオドの球と勢いを変えない",
  breakCrowd: "区切りの直前のコーナーと警告が、次のピリオドに集まりと壁を作らない",
  flagWall: "延長のコーナーのすぐ前・すぐあとの警告で、旗の前に守る側の壁ができない",
};
for (const [name, fn] of Object.entries(CHECKS)) {
  test(`#222 ${TITLES[name] ?? name}`, () => {
    const bad = fn(fresh, ctx);
    if (!DUMP) assert.deepEqual(bad, []);
  });
}
test("#222 確かめのすべてに題が付いている・固定した値の顔ぶれ", () => {
  assert.deepEqual(Object.keys(CHECKS).filter((k) => !TITLES[k]), []);
  if (DUMP) { console.log(JSON.stringify(ctx.dump)); return; }
  assert.deepEqual(Object.keys(ctx.pins).sort(), ["custom", "jump", "plain", "recorded", "roster"]);
});
