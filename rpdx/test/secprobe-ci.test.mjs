// SEC-01・SEC-02: ブラウザーの表示の試験（rpdx/tools/sec-probe.mjs）を CI が走らせていることを確かめる。
// この試験は Chrome を固定したあとでしか走れないので、node --test ではなく CI の手順で回す。
// 手順が消えたり、失敗を握りつぶす形になったりしたら、ここで落とす。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CMD = "node rpdx/tools/sec-probe.mjs";

// test-build ジョブの手順を、上から順に { name, run, text } で取り出す（依存なしの行読み）
const stepsOf = (yml, job) => {
  const lines = yml.split(/\r?\n/);
  const start = lines.findIndex((l) => l === `  ${job}:`);
  assert.ok(start >= 0, `${job} ジョブが無い`);
  let end = lines.findIndex((l, i) => i > start && /^ {2}\S/.test(l));
  if (end < 0) end = lines.length;
  const body = lines.slice(start + 1, end);
  const steps = [];
  for (const l of body) {
    if (/^ {6}- /.test(l)) steps.push([l]);
    else if (steps.length && (/^ {8}/.test(l) || l.trim() === "")) steps.at(-1).push(l);
    else if (steps.length && /^ {6}#/.test(l)) continue;
  }
  return steps.map((ls) => {
    const text = ls.join("\n");
    const name = (text.match(/^\s*-?\s*name:\s*(.+)$/m) || [])[1] || "";
    const runOne = text.match(/^\s*-?\s*run:[ \t]+([^|\s].*)$/m);
    const runBlock = text.match(/^\s*-?\s*run:[ \t]*\|[ \t]*\n((?: {10,}.*\n?)*)/m);
    const run = runOne ? runOne[1].trim() : runBlock ? runBlock[1].split("\n").map((s) => s.trim()).filter(Boolean).join("\n") : "";
    return { name: name.trim(), run, text };
  });
};

const yml = readFileSync(join(repo, ".github", "workflows", "ci.yml"), "utf8");
const steps = stepsOf(yml, "test-build");
const at = (pred) => steps.findIndex(pred);

test("SEC: 表示の試験の道具がある", () => {
  assert.ok(existsSync(join(repo, "rpdx", "tools", "sec-probe.mjs")));
});

test("SEC: CI の test-build が表示の試験を 1 回だけ、そのままのコマンドで走らせる", () => {
  const hits = steps.filter((s) => s.run.includes("sec-probe"));
  assert.equal(hits.length, 1, "表示の試験の手順は 1 つ");
  assert.equal(hits[0].run, CMD, "コマンドに何も足さない（|| true などで失敗を消さない）");
});

test("SEC: 表示の試験の失敗を握りつぶさない（続行・条件・環境変数での切り替えが無い）", () => {
  const s = steps[at((x) => x.run === CMD)];
  assert.ok(s);
  assert.doesNotMatch(s.text, /continue-on-error/);
  assert.doesNotMatch(s.text, /^\s*if:/m, "条件で飛ばさない");
  assert.doesNotMatch(s.text, /^\s*env:/m, "手元向けの切り替えを CI で使わない");
  assert.doesNotMatch(yml, /SEC_PROBE_/, "手元向けの切り替え（明細・一部だけ・別の組み立て）を CI で使わない");
});

test("SEC: 表示の試験は Chrome を固定したあと、視覚スモークの前に走る", () => {
  const probe = at((x) => x.run === CMD);
  const build = at((x) => x.run === "node rpdx/build.mjs");
  const pin = at((x) => /CHROME_BIN=/.test(x.run));
  const smoke = at((x) => x.run === "node rpdx/test/visual/smoke.mjs");
  assert.ok(build >= 0 && pin >= 0 && smoke >= 0, "組み立て・Chrome の固定・視覚スモークの手順がある");
  assert.ok(build < probe, "組み立てのあと");
  assert.ok(pin < probe, "Chrome を固定したあと（見つからなければ失敗にする）");
  assert.ok(probe < smoke, "視覚スモークの前");
});

// CI に出すのは、構成ごとの件数と合否だけ（失敗したときも、構成・件数・手元で回し直すコマンドだけ）
const probeSrc = readFileSync(join(repo, "rpdx", "tools", "sec-probe.mjs"), "utf8");

test("SEC: 表示の試験の出力は 1 か所だけで、ほかの出力をしない", () => {
  assert.equal((probeSrc.match(/process\.stdout\.write\(/g) || []).length, 1, "出力は 1 か所");
  assert.doesNotMatch(probeSrc, /console\.(log|error|info|debug|table|dir|trace)\s*\(/, "console に出さない");
  assert.doesNotMatch(probeSrc, /process\.stderr/, "標準エラーに出さない");
});

test("SEC: 合否の行の名前は固定の文字だけ（欄や入口の名前を足さない）", () => {
  const calls = probeSrc.match(/\breport\(/g) || [];
  const fixed = probeSrc.match(/\breport\(\s*"[^"`$\n]+"\s*,/g) || [];
  assert.ok(calls.length >= 5);
  assert.equal(fixed.length, calls.length, "report の 1 つ目は固定の文字");
});

test("SEC: 合否の行と失敗のときの案内の形", async () => {
  const P = await import("../tools/sec-probe.mjs");
  assert.equal(P.line("A", 20, 20), "sec-probe: A 20/20 合格");
  assert.equal(P.line("A", 19, 20), "sec-probe: A 19/20 不合格");
  assert.deepEqual(P.tail("12", false), ["sec-probe: 所要 12 秒"]);
  assert.deepEqual(P.tail("12", true), ["sec-probe: 所要 12 秒", `sec-probe: 不合格。手元で回し直す: ${CMD}`]);
  assert.equal(P.localOnlyUsed({ CI: "true", SEC_PROBE_OUT: "x" }), true, "CI では手元向けの指定を使えない");
  assert.equal(P.localOnlyUsed({ CI: "true" }), false);
  assert.equal(P.localOnlyUsed({ SEC_PROBE_OUT: "x" }), false);
});

test("SEC: 表示の試験は、経路に別名があっても直接起動を見分ける（何もせずに 0 で終わらない）", async () => {
  const P = await import("../tools/sec-probe.mjs");
  const self = join(repo, "rpdx", "tools", "sec-probe.mjs");
  assert.equal(P.isMain(self, self), true);
  assert.equal(P.isMain(join(repo, "rpdx", "tools", "..", "tools", "sec-probe.mjs"), self), true);
  assert.equal(P.isMain(join(repo, "rpdx", "build.mjs"), self), false);
  assert.equal(P.isMain(undefined, self), false);
});

test("SEC: 構成ごとに期待するページ数を固定している（違えば不合格の行を出す）", async () => {
  const P = await import("../tools/sec-probe.mjs");
  const { WRITE_SITES, COVERAGE_EXCEPTIONS } = await import("./secsites.mjs");
  assert.deepEqual({ ...P.EXPECT }, { build: 1, A: 20, A2: 12, ctl: 1, names: 4, worker: 1, cov: 48 });
  assert.equal(P.EXPECT.cov, Object.keys(WRITE_SITES).length - Object.keys(COVERAGE_EXCEPTIONS).length, "実行率の分母は一覧から例外を除いた数");
  assert.match(probeSrc, /report\("ページ数", /);
  assert.equal(P.SLACK >= 1, true);
  const ents = P.entries(P.buildSamples());
  assert.deepEqual(ents.map((e) => e.key), [...P.ENTRY_KEYS], "入口は 10 つ");
  const full = { ...P.EXPECT };
  assert.equal(P.countOk(full, ents), true);
  assert.equal(P.countOk({ ...full, A: 18 }, ents), false, "ページが減れば不合格");
  assert.equal(P.countOk(full, ents.slice(1)), false, "入口が減れば不合格");
  for (const e of ents) assert.equal(typeof e.seen, "number", `${e.key} に見えた印の下限がある`);
});

test("SEC: 名前の構成の合否は、手順の失敗を数え、確かめた項目がすべて真のときだけ合格", async () => {
  const P = await import("../tools/sec-probe.mjs");
  assert.deepEqual(P.judgeNames({ n1: { a: true, miss: [] }, n2: { a: true, b: true, miss: [] } }), [true, true]);
  assert.deepEqual(P.judgeNames({ n1: { a: true, miss: ["押せない"] } }), [false], "手順の失敗が 1 つでもあれば不合格");
  assert.deepEqual(P.judgeNames({ n1: { a: true } }), [false], "手順の失敗の記録が無ければ不合格");
  assert.deepEqual(P.judgeNames({ n1: { a: true, b: false, miss: [] } }), [false]);
  // 名前の確かめは、断ったあと控えを消し直す 3 つの経路（取り込み・起動時・ライブの再開）と、押しが届くことの対照を持つ
  for (const k of ["lateNg", "lateUsed", "bootLate", "bootUsed", "liveLate", "liveUsed", "innerReach", "innerKept"]) assert.match(probeSrc, new RegExp(`r\\.${k} = `), k);
});

test("SEC: 名前の構成は、画面を回る手順の中で失敗した段も手順の失敗として数える", async () => {
  const P = await import("../tools/sec-probe.mjs");
  assert.deepEqual(P.tourMiss([]), []);
  assert.deepEqual(P.tourMiss(["close"]), ["tour:close"]);
  assert.deepEqual(P.tourMiss(null), ["tour"], "一覧が返らなければ全体の失敗");
  assert.match(probeSrc, /p\.miss\.push\(\.\.\.tourMiss\(await p\.eval\(TOUR\b/, "名前の画面を回る手順の戻り値を、手順の失敗に積む");
  assert.deepEqual(P.judgeNames({ n1: { a: true, miss: P.tourMiss(["close"]) } }), [false]);
});

test("SEC: 計算役の構成は、2 つの画面の仮定が同じかを、結果（outcome）の中のほかで決め、違った項目の名前を残す（#243）", async () => {
  const P = await import("../tools/sec-probe.mjs");
  const scen = () => ({
    label: "a", attrOverrides: { JPN: { 2: { pac: 20, sta: 20 } } }, editAnchors: [{ t: 1500, team: "BRA", no: 7, x: 1, y: 2 }],
    outcome: { sig: 1, score: { BRA: 2, JPN: 1 }, teamDelta: { JPN: { lambda: 0.1, deltaPct: "(-0)" } } },
  });
  const see = (edit) => { const s = scen(); edit(s); const d = P.scenDiff(JSON.stringify(scen()), JSON.stringify(s)); return [d, P.scenSame([[], d, []])]; };
  assert.deepEqual(see(() => {}), [[], true], "同じ物は、違い 0");
  // 結果の中の違いは、名前を残して合格
  assert.deepEqual(see((s) => { s.outcome.teamDelta.JPN.lambda = 0.2; }), [["outcome.teamDelta.JPN.lambda"], true]);
  assert.deepEqual(see((s) => { s.outcome.teamDelta.JPN.deltaPct = 0; }), [["outcome.teamDelta.JPN.deltaPct"], true]);
  assert.deepEqual(see((s) => { s.outcome.score.JPN = 2; }), [["outcome.score.JPN"], true]);
  // 編集した中身の違いと、結果が片方に無いのは不合格
  assert.deepEqual(see((s) => { s.attrOverrides.JPN[2].sta = 21; }), [["attrOverrides.JPN.2.sta"], false]);
  assert.deepEqual(see((s) => { s.editAnchors[0].y += 1e-9; }), [["editAnchors.0.y"], false]);
  assert.deepEqual(see((s) => { delete s.outcome; }), [["（項目の並び）", "outcome"], false]);
  assert.deepEqual(see((s) => { s.outcome = null; }), [["outcome"], false]);
  assert.deepEqual(see((s) => { delete s.outcome.score; }), [["outcome（項目の並び）", "outcome.score"], false]);
  assert.deepEqual(see((s) => { s.editAnchors = { 0: s.editAnchors[0] }; }), [["editAnchors（項目の並び）"], false]);
});

test("SEC: 計算役の構成は、条件が 1 つでも欠けたら不合格にする（#243）", async () => { const P = await import("../tools/sec-probe.mjs"); const good = { started: true, made: 1, ok: 9, err: 0, warn: 0, wsrc: 0, same: true, miss: [], scen: true, moved: true }; assert.equal(P.judgeWorker(good).ok, true); for (const bad of [{ started: false }, { made: 0 }, { ok: 0 }, { err: 1 }, { warn: 1 }, { wsrc: 1 }, { same: false }, { miss: ["http attr: wait"] }, { scen: false }, { moved: false }]) assert.equal(P.judgeWorker({ ...good, ...bad }).ok, false, Object.keys(bad)[0]); });

test("SEC: 手元の明細の先頭に、木・組み立て結果・道具の指紋を書く", async () => {
  const P = await import("../tools/sec-probe.mjs");
  const h = P.detailHead({ dist: "abc", chrome: "x", env: { SEC_PROBE_TREE: "t" } });
  assert.deepEqual(Object.keys(h), ["tree", "dist", "tool", "chrome", "node", "at"]);
  assert.equal(h.tree, "t");
  assert.equal(h.dist, P.sha256("abc"));
  assert.equal(h.tool, P.sha256(readFileSync(join(repo, "rpdx", "tools", "sec-probe.mjs"))));
  assert.equal(P.detailHead({ dist: "abc", env: {} }).tree, null);
  assert.match(probeSrc, /JSON\.stringify\(\{ head, lines, details \}/, "明細は head を先頭に書く");
});
