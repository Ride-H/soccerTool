// CI の検査を 3 つのジョブに分けて同時に回し、まとめの「Test & build」が 3 つとも合格のときだけ緑になることを確かめる。
// 1 つでも落ちた・取り消した・飛ばした・つなぎ忘れたときに緑になる形へ変わったら、ここで落とす。
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { stepsOf, jobsOf, headOf, keysOf, topOf, plainOf } from "./ci-steps.mjs";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const yml = readFileSync(join(repo, ".github", "workflows", "ci.yml"), "utf8");

const GATE = "test-build", AFTER = ["flag-dev-failure", "deploy"], CHECKS = ["unit", "screen", "smoke"];
const BUILD = "Build single-file HTML", DIGEST = "Record dist digest", CFT = "148.0.7778.97", PIN = `Pin Chrome for visual gate (CfT ${CFT})`, NODE = "- uses: actions/setup-node@v4";
const TESTS = "Run tests (node --test)", SCREEN = "Browser display check", SMOKE = "Visual regression smoke (#153)", KEEP = "Upload visual smoke output";
const PAGES = ["Assemble Pages site (index.html + dist)", "Upload Pages artifact"], ON_MAIN = "github.event_name == 'push' && github.ref == 'refs/heads/main'";
const bare = (s) => String(s ?? "").replace(/\s+#.*$/, "").replace(/^(["'])(.*)\1$/, "$2"); // 後ろの注釈と、引用符を外す
const label = (s) => s.name || s.text.split("\n")[0].trim();                 // 名前の無い手順（uses だけ）は、その字
const order = (job) => stepsOf(yml, job).map(label);
const step = (job, name) => { const hit = stepsOf(yml, job).filter((s) => s.name === name); assert.equal(hit.length, 1, `${job} に「${name}」が 1 つ`); return hit[0]; };
const line = (s, key) => (s.text.match(new RegExp(`^ {8}${key}:\\s*(.*)$`, "m")) || [])[1];
const needsOf = (job) => (/^\[(.*)\]$/.exec(headOf(yml, job).needs ?? "")?.[1] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const gate = () => { const s = stepsOf(yml, GATE); assert.equal(s.length, 1, "まとめの手順は 1 つだけ"); return s[0]; };

test("CI: 「Test & build」はまとめのジョブ 1 つだけで、検査の 3 つは決めた名前のまま", () => {
  const names = Object.fromEntries(jobsOf(yml).map((j) => [j, bare(headOf(yml, j).name)]));
  assert.deepEqual(Object.keys(names).filter((j) => names[j] === "Test & build"), [GATE]);
  assert.deepEqual(CHECKS.map((j) => names[j]), ["Part 1/3 - unit tests", "Part 2/3 - browser display", "Part 3/3 - visual smoke"]);
});

test("CI: まとめは、前のジョブがどう終わっても必ず動き、失敗を消す指定がどこにも無い", () => {
  assert.equal(headOf(yml, GATE).if, "always()");
  assert.doesNotMatch(yml, /continue-on-error/);
});

test("CI: 検査の 3 つは、飛ばされず、互いに待たない", () => {
  for (const j of CHECKS) { const h = headOf(yml, j); assert.ok(!("if" in h), `${j} に if が無い`); assert.ok(!("needs" in h), `${j} に needs が無い`); }
});

test("CI: 検査のジョブは全部まとめにつながり、結果と指紋を自分の番号から受け取る", () => {
  const needs = needsOf(GATE);
  assert.deepEqual([...needs].sort(), jobsOf(yml).filter((j) => j !== GATE && !AFTER.includes(j)).sort());
  const env = (/^ {8}env:\n((?: {10}.*\n?)*)/m.exec(gate().text)?.[1] ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  assert.deepEqual(env, [...needs.map((n) => `${n.toUpperCase()}: \${{ needs.${n}.result }}`), ...needs.map((n, i) => `D${i + 1}: \${{ needs.${n}.outputs.dist }}`)]);
});

test("CI: まとめの処理を本当に動かすと、全部合格で組み立てた物も同じときだけ通る", () => {
  const needs = needsOf(GATE), run = gate().run, sha = "a".repeat(64), other = "b".repeat(64);
  assert.ok(needs.length >= 3 && run);
  // 使う値のほかは PATH だけを渡す。どの組も、結果と指紋を番号ごとに上書きして作る
  const go = (res = {}, dist = {}) => {
    const env = { PATH: process.env.PATH };
    needs.forEach((n, i) => { env[n.toUpperCase()] = res[n] ?? "success"; env[`D${i + 1}`] = dist[n] ?? sha; });
    const r = spawnSync("bash", ["-e", "-c", run], { env, encoding: "utf8" });
    assert.equal(r.error, undefined);
    return { code: r.status, out: r.stdout };
  };
  assert.equal(go().code, 0, "全部合格・指紋が同じ");
  const red = (what, r, ...words) => { assert.equal(r.code, 1, what); assert.ok(r.out.includes("::error::"), `${what}: 赤の文`); for (const w of words) assert.ok(r.out.includes(w), `${what}: ${w}`); };
  for (const n of needs) {
    for (const v of ["failure", "cancelled", "skipped", ""]) red(`${n} が「${v}」`, go({ [n]: v }), `${n}=${v}`);
    red(`${n} の指紋だけ違う`, go({}, { [n]: other }), `${n}=${"b".repeat(12)}`);
    red(`${n} の指紋だけ空`, go({}, { [n]: "" }));
  }
  red("2 つ同時に悪い", go({ unit: "failure", smoke: "skipped" }), "unit=failure", "smoke=skipped");
  red("指紋が全部空", go({}, Object.fromEntries(needs.map((n) => [n, ""]))));
});

test("CI: 検査の 3 つの命令が、決めたジョブに 1 回ずつ、字のまま在る", () => {
  const cmds = [["unit", TESTS, "node --test rpdx/test/*.test.mjs"], ["screen", SCREEN, "node rpdx/tools/sec-probe.mjs"], ["smoke", SMOKE, "node rpdx/test/visual/smoke.mjs"]];
  const runs = jobsOf(yml).flatMap((j) => stepsOf(yml, j).map((s) => [j, s.run]));
  for (const [job, name, cmd] of cmds) {
    assert.equal(step(job, name).run, cmd);
    assert.deepEqual(runs.filter(([, r]) => r.includes(cmd.split(" ").at(-1))), [[job, cmd]], `${name} は 1 回だけ`);
  }
  assert.equal(line(step("screen", SCREEN), "timeout-minutes"), "45");
  for (const [job, name] of [["screen", SCREEN], ["smoke", SMOKE]]) { const o = order(job); assert.ok(o.indexOf(BUILD) >= 0 && o.indexOf(BUILD) < o.indexOf(PIN) && o.indexOf(PIN) < o.indexOf(name), `${job}: 組み立て → Chrome → 検査`); }
  // 絵は、落ちた回でも残す
  assert.equal(step("smoke", KEEP).text.trimEnd(), [`      - name: ${KEEP}`, "        if: always()", "        uses: actions/upload-artifact@v4", "        with:",
    "          name: visual-smoke-out", "          path: rpdx/test/visual/out", "          if-no-files-found: ignore"].join("\n"));
  assert.equal(order("smoke").indexOf(KEEP), order("smoke").indexOf(SMOKE) + 1);
  assert.equal((yml.match(/visual-smoke-out/g) || []).length, 1);
});

test("CI: 公開と失敗の知らせは、まとめのあとで、決めた条件のときだけ動く", () => {
  const of = (j) => { const h = headOf(yml, j); return [h.needs, h.if]; };
  assert.deepEqual(of("deploy"), [GATE, ON_MAIN]);
  assert.deepEqual(of("flag-dev-failure"), [GATE, "always() && !cancelled() && failure() && github.event_name == 'push' && github.ref == 'refs/heads/dev'"]);
});

test("CI: 3 つのジョブは同じ物を組み立てて測り、検査した物をそのまま公開の材料にする", () => {
  for (const j of CHECKS) {
    assert.equal(step(j, BUILD).run, "node rpdx/build.mjs");
    assert.equal(step(j, DIGEST).run, `echo "sha=$(sha256sum dist/rpdx.html | cut -d' ' -f1)" >> "$GITHUB_OUTPUT"`);
    assert.equal(line(step(j, DIGEST), "id"), "dist");
    assert.equal(headOf(yml, j).outputs, '{ dist: "${{ steps.dist.outputs.sha }}" }');
    assert.ok(order(j).indexOf(BUILD) < order(j).indexOf(DIGEST), `${j}: 組み立てのあとに測る`);
  }
  for (const [j, name] of [["screen", SCREEN], ["smoke", SMOKE]]) assert.ok(order(j).indexOf(DIGEST) < order(j).indexOf(name), `${j}: 検査の前に測る`);
  assert.equal(order("unit").indexOf(PAGES[0]), order("unit").indexOf(DIGEST) + 1, "測った直後に、公開の材料を作る");
  for (const p of PAGES) assert.equal(line(step("unit", p), "if"), ON_MAIN);
  assert.equal(step("screen", PIN).text.trimEnd(), step("smoke", PIN).text.trimEnd(), "Chrome を固定する手順は 2 つとも同じ");
  // 道具の版も、決めた字のまま（3 つそろって別の版に替える形も落とす）
  assert.equal(step("smoke", PIN).run, [`curl -sSfL -o /tmp/cft.zip https://storage.googleapis.com/chrome-for-testing-public/${CFT}/linux64/chrome-linux64.zip`,
    "unzip -q /tmp/cft.zip -d /tmp/cft", 'echo "CHROME_BIN=/tmp/cft/chrome-linux64/chrome" >> "$GITHUB_ENV"'].join("\n"));
  for (const j of CHECKS) {
    const nodes = stepsOf(yml, j).filter((s) => label(s) === NODE).map((s) => s.text.split("\n").map((l) => l.replace(/\s+#.*$/, "")).filter(Boolean));
    assert.deepEqual(nodes, [[`      ${NODE}`, "        with:", '          node-version: "22"']], `${j}: Node の版`);
  }
});

test("CI: 決めた項目と手順のほかは、書けない（増やすときは、ここも一緒に直す）", () => {
  // ここで見るのは名前と並びだけ。中身（右側の字）は、上の試験が見る物だけを見ている（on・permissions・runs-on の中身は見ていない）
  assert.deepEqual(plainOf(yml), [], "値は 1 行に書く・steps: より後ろに項目を書かない（この試験の読み方では見えないため）");
  assert.deepEqual(topOf(yml), ["name", "on", "permissions", "concurrency", "jobs"]);
  for (const j of CHECKS) assert.deepEqual(Object.keys(headOf(yml, j)), ["name", "runs-on", "outputs"], j);
  assert.deepEqual(Object.keys(headOf(yml, GATE)), ["name", "needs", "if", "runs-on", "timeout-minutes"]);
  assert.deepEqual(keysOf(gate()), ["name", "env", "run"]);
  // 手順の並びと、手順ごとの項目。if が在ってよいのは、公開の材料の 2 つと、絵を残す 1 つだけ
  const run = ["name", "run"], start = [["- uses: actions/checkout@v4", ["uses"]], [NODE, ["uses", "with"]]];
  const built = [[BUILD, run], [DIGEST, ["name", "id", "run"]]];
  const want = {
    // リプレイ評価（#247）は、組み立てと指紋の間。中身は replayeval.test.mjs が見る
    unit: [...start, [TESTS, run], built[0], ["Replay evaluation (4 matches, 0.25s)", ["name", "timeout-minutes", "run"]], built[1], [PAGES[0], ["name", "if", "run"]], [PAGES[1], ["name", "if", "uses", "with"]]],
    screen: [...start, ...built, [PIN, run], [SCREEN, ["name", "timeout-minutes", "run"]]],
    smoke: [...start, ...built, [PIN, run], [SMOKE, run], [KEEP, ["name", "if", "uses", "with"]]],
  };
  for (const j of CHECKS) assert.deepEqual(stepsOf(yml, j).map((s) => [label(s), keysOf(s)]), want[j], j);
});
