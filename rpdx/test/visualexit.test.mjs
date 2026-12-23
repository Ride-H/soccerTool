// #250 視覚スモークの終わり方 — 最後の行まで進んだ回だけを合格にする
//
// 視覚スモーク（visual/smoke.mjs）は本物のブラウザーが要るので、ここでは代役（visual/standin.mjs）を使い、
// 決めた所で落とす・黙らせる・遅らせて、終了コードと最後の行を見る。ブラウザーの無い所でも回る。
// 見るもの: 終了コード・最後の行・理由の文・ねらった所で止まったか・起こしたブラウザーと一時の設定が残っていないか。
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { SAMPLES, runSample } from "./visual/standin.mjs";

// 本物の smoke.mjs を動かすので、組み込みの WebSocket（Node 22 以上）と sh が要る。CI では飛ばさない
const SKIP = (typeof WebSocket === "undefined" || process.platform === "win32") && !process.env.CI ? "Node 22 以上と sh が要る" : false;

// 同時に動かすのは 4 つまで（1 つで Node が 2 つ動く。同じときに回る時間の試験を遅らせないため）
const AT_ONCE = 4;
const runs = new Map(), settle = new Map(), waiting = SKIP ? [] : Object.keys(SAMPLES);
for (const name of waiting) runs.set(name, new Promise((r) => settle.set(name, r)));
const worker = async () => {
  for (let name = waiting.shift(); name; name = waiting.shift())
    settle.get(name)(await runSample(SAMPLES[name]).catch((e) => ({ failed: e })));
};
for (let i = 0; i < AT_ONCE; i++) worker();

/* ---------------- 出る文 ---------------- */
const PASS = "視覚スモーク: 全チェック合格", ONE_NG = "視覚スモーク: 1 件失敗（out/ に実画像あり）";
const CUT = "✖ 視覚スモーク実行エラー: ブラウザーとのつながりが切れた";
const NO_REPLY = (method) => `✖ 視覚スモーク実行エラー: 返事が 5 秒来ない: ${method}`;
const UNFINISHED = (n, ng, last) =>
  `✖ 視覚スモーク: 最後の行まで進まずに終わった — 合格にしない（済んだ判定 ${n} 件・うち不合格 ${ng} 件${last ? `・最後は「${last}」` : ""}）`;
const WAITED = "・ブラウザーを閉じる所で 5 秒返事が無かったので、止めて終えた（判定は全部済んでいる）";
const TITLE_EVAL = "Runtime.evaluate document.title";

/* ---------------- 判定 ----------------
   want.marks: 標準エラーに出る ✖ の行（順番も見る） / want.stop: 代役が止めた所 / want.waited: 閉じる所の 1 行が出るか */
const judge = async (name, want) => {
  const { code, closing = null, marks = [], stop = null, waited = false } = want;
  const r = await runs.get(name);
  if (r.failed) throw r.failed;
  const told = `\n--- 標準出力の終わり\n${r.out.slice(-600)}\n--- 標準エラーの終わり\n${r.err.slice(-600)}`;
  assert.equal(r.timedOut, false, "制限時間のうちに終わる" + told);
  assert.deepEqual({ code: r.code, closing: r.closing }, { code, closing }, "終了コードと最後の行" + told);
  assert.deepEqual(r.err.split("\n").filter((l) => l.startsWith("✖")), marks, "理由の行と、どこまで済んだかの行" + told);
  assert.equal(r.stop, stop, "ねらった所で止まった" + told);
  assert.equal(r.out.split("\n").includes(WAITED), waited, "閉じる所で待った回だけ、そのことを 1 行出す" + told);
  assert.deepEqual(r.log.filter((l) => l.kind === "broken" || l.kind === "life"), [], "代役が、自分の都合で終わっていない");
  assert.deepEqual([r.started, r.browserLeft], [true, false], "起こしたブラウザーが、終わったあとに残っていない");
  if (closing) assert.deepEqual(r.profiles, [], "一時の設定が残っていない");
  return r;
};

/* ---------------- 見本 ---------------- */
test("視覚スモーク: 最後の行まで進んだ回だけ、終了コードが 0 になる", { skip: SKIP }, async (t) => {
  const see = (name, want) => t.test(name, () => judge(name, want));
  const golden = "tactical_t1732: golden 差分（許容内）";          // 1 つめの画面の、最後の判定
  await see("最後まで進む", { code: 0, closing: PASS });
  await see("最後まで進む・不合格 1 件", { code: 1, closing: ONE_NG });
  await see("待つものが無くなる", { code: 1, marks: [UNFINISHED(7, 0, golden)] });
  await see("途中で終了コード 0 にして終わる", { code: 1, marks: [UNFINISHED(7, 1, golden)] });
});

test("視覚スモーク: 途中でブラウザーとのつながりが切れたら、不合格で終わる", { skip: SKIP }, async (t) => {
  const see = (name, want) => t.test(name, () => judge(name, want));
  await see("評価で切れる", { code: 1, stop: TITLE_EVAL, marks: [CUT, UNFINISHED(2, 0, "tactical_t1732: 実行時エラーなし")] });
  await see("撮影で切れる", { code: 1, stop: "Page.captureScreenshot", marks: [CUT, UNFINISHED(3, 0, "tactical_t1732: タイトル正常")] });
  await see("タブを作る所で切れる", { code: 1, stop: "Target.createTarget", marks: [CUT, UNFINISHED(0, 0)] });
  await see("読み込みの待ちで切れる", { code: 1, stop: "Page.navigate", marks: [CUT, UNFINISHED(0, 0)] });
  await see("画面を開く命令で切れる", { code: 1, stop: "Page.navigate", marks: [CUT, UNFINISHED(0, 0)] });
});

test("視覚スモーク: ブラウザーの返事が無いとき、上限で終わる", { skip: SKIP }, async (t) => {
  const see = (name, want) => t.test(name, () => judge(name, want));
  await see("評価で答えない", { code: 1, stop: TITLE_EVAL, marks: [NO_REPLY("Runtime.evaluate"), UNFINISHED(2, 0, "tactical_t1732: 実行時エラーなし")] });
  await see("撮影で答えない", { code: 1, stop: "Page.captureScreenshot", marks: [NO_REPLY("Page.captureScreenshot"), UNFINISHED(3, 0, "tactical_t1732: タイトル正常")] });
  await see("画面を開く命令に答えない", { code: 1, stop: "Page.navigate", marks: [NO_REPLY("Page.navigate"), UNFINISHED(0, 0)] });
  await see("画面を開いたあと答えない", { code: 1, stop: "Page.navigate",
    marks: ["✖ 視覚スモーク実行エラー: イベント待ちタイムアウト: Page.loadEventFired", UNFINISHED(0, 0)] });
  await see("つながる所で答えない", { code: 1, stop: "connect", marks: ["✖ 視覚スモーク実行エラー: ブラウザーに 5 秒つながらない", UNFINISHED(0, 0)] });
  await see("描き終わらない", { code: 1, stop: "Runtime.evaluate globalThis.__RPDX_SHOT_DONE || 0",
    marks: [`✖ 視覚スモーク: 全体の上限（${10 / 60} 分）を超えた`, UNFINISHED(0, 0)] });
});

test("視覚スモーク: ブラウザーを閉じる所で、待ち続けない", { skip: SKIP }, async (t) => {
  const see = (name, want) => t.test(name, () => judge(name, want));
  await see("閉じる所で切れる", { code: 0, closing: PASS, stop: "Browser.close" });
  await see("閉じる所で切れる・不合格 1 件", { code: 1, closing: ONE_NG, stop: "Browser.close" });
  await see("閉じる所で答えない", { code: 0, closing: PASS, stop: "Browser.close", waited: true });
  await see("閉じる所で答えない・不合格 1 件", { code: 1, closing: ONE_NG, stop: "Browser.close", waited: true });
  await t.test("閉じる所で遅れて答える", async () => {
    const r = await judge("閉じる所で遅れて答える", { code: 0, closing: PASS });
    assert.ok(r.logAtClosing.some((l) => l.kind === "closed"), "最後の行は、ブラウザーを閉じたあとに出る");
  });
});

test("視覚スモーク: 部品を読み込んだだけでは、何も動かない", async () => {
  const env = { ...process.env };
  delete env.NODE_V8_COVERAGE;
  const code = `await import(${JSON.stringify(new URL("./visual/cdp.mjs", import.meta.url).href)});`;
  // 終了コードが 0 でないとき・20 秒で終わらないときは、ここで失敗になる
  const { stdout, stderr } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", code], { env, timeout: 20000 });
  assert.deepEqual({ stdout, stderr }, { stdout: "", stderr: "" });
});
