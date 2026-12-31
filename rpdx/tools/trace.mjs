// 要件トレーサビリティの検査 — 「約束」と「検証手段」の対応が切れていないかを見る。
//   実行: node rpdx/tools/trace.mjs          （NG が在れば 1 で終わる）
//         node rpdx/tools/trace.mjs --md     （docs/REQUIREMENTS.md 用の表を出力）
//
// 検出するもの:
//   1. 検証手段が 1 つも無い要件（＝チェック漏れ）
//   2. 実在しないテスト名/ファイル/シナリオ/ツールを指している要件（改名・削除で腐った紐付け）。
//      未充足の要件の checks（いま見ている物）と plan（満たしたときに見る物）も、1 つずつ見る
//   3. status と中身の不整合（held なのに checks が空・まだ無い試験を指す・gap か plan が残っている /
//      open なのに gap・plan・issue が無い / waived に理由が無い）
//   4. 表の列が崩れる字（表に出る文・検証手段の中の | と改行）
// 検出しないもの:
//   テストが実際に通るかどうか（それは node --test の仕事）。ここは「見ている人が居るか」だけを見る。
import { readFileSync, existsSync, readdirSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { REQUIREMENTS } from "../spec/requirements.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const testDir = join(root, "rpdx", "test");
const ISSUES = "https://github.com/Ride-H/soccerTool/issues/";

// テストファイルごとの「test(...) の第1引数の生ソース」を集める（"..." も `...${id}...` も同じ扱い）
const testNames = new Map();
for (const f of readdirSync(testDir).filter((f) => f.endsWith(".test.mjs"))) {
  const src = readFileSync(join(testDir, f), "utf8");
  const names = [...src.matchAll(/\btest\(\s*(["'`])([\s\S]*?)\1/g)].map((m) => m[2]);
  testNames.set(f, names);
}
const smokeSrc = existsSync(join(testDir, "visual", "smoke.mjs")) ? readFileSync(join(testDir, "visual", "smoke.mjs"), "utf8") : "";

// issue と plan は、1 つでも並びでも書ける
const listOf = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const blank = (s) => typeof s !== "string" || !s.trim();

// 台帳の NG を並べて返す（空なら合格）。台帳は引数で受ける（試験が、わざと壊した台帳を渡せるように）
export const problemsOf = (reqs) => {
  const problems = [];
  const ng = (req, msg) => problems.push(`${req.id}: ${msg}`);

  const checkCols = (req, key, s) => {
    if (/[|\r\n]/.test(s)) ng(req, `${key} に | か改行が在る（表の列が崩れる）`);
  };
  const checkText = (req, key, s) => (blank(s) ? ng(req, `${key} が空`) : checkCols(req, key, s));

  const checkExists = (req, c) => {
    if (c.kind !== "todo") checkCols(req, "検証手段の字", kindOf(c));
    if (c.kind === "test") {
      const names = testNames.get(c.file);
      if (!names) return ng(req, `テストファイルが無い — ${c.file}`);
      if (c.name && !names.some((n) => n.includes(c.name))) return ng(req, `テストが見つからない — ${c.file} 「${c.name}」`);
      if (!c.name && names.length === 0) return ng(req, `テストが 1 本も無い — ${c.file}`);
    } else if (c.kind === "visual") {
      if (!smokeSrc.includes(c.scenario)) ng(req, `視覚シナリオが見つからない — ${c.scenario}`);
    } else if (c.kind === "tool") {
      // 検証手段はこのリポジトリの中で完結していること。外部（内部リポジトリや個人環境）を
      // 指すと、公開リポ単体の CI では必ず落ちる／黙って検証されなくなる。
      if (c.cmd.startsWith("/") || c.cmd.startsWith("..") || c.cmd.includes("character-lab"))
        return ng(req, `検証手段がリポジトリの外を指している — ${c.cmd}`);
      if (!existsSync(join(root, c.cmd))) ng(req, `ツールが見つからない — ${c.cmd}`);
    } else if (c.kind === "manual") {
      if (!c.why) ng(req, "manual には why（なぜ自動化できないか）が必要");
    } else if (c.kind === "todo") {
      checkText(req, "todo の what（何を見るか）", c.what);
    } else {
      ng(req, `未知の検証手段 — ${c.kind}`);
    }
  };

  const ids = new Set();
  for (const req of reqs) {
    if (ids.has(req.id)) ng(req, "ID が重複している");
    ids.add(req.id);
    if (!req.text || !req.source) ng(req, "text と source は必須");
    checkCols(req, "text", req.text);
    checkCols(req, "why", req.why);
    if (req.limit !== undefined) checkText(req, "limit", req.limit);
    const checks = listOf(req.checks);
    if (req.status === "held") {
      if (!checks.length) ng(req, "検証手段が無い（held なら 1 つ以上必要）");
      // 表は held の gap と plan を出さない。残っていれば、破れている所が、担保の字の裏に隠れる
      const left = ["gap", "plan"].filter((k) => req[k] !== undefined);
      if (left.length) ng(req, `held に ${left.join("・")} が残っている（直ったのなら消す。破れているなら open）`);
      checks.forEach((c) => (c.kind === "todo" ? ng(req, "held の checks に todo（まだ無い試験）は使えない") : checkExists(req, c)));
    } else if (req.status === "open") {
      checkText(req, "open なら gap（いま破れている所）が必要 — gap", req.gap);
      if (checks.some((c) => c.kind === "todo")) ng(req, "checks（いま見ている物）に todo は使えない。plan に書く");
      checks.filter((c) => c.kind !== "todo").forEach((c) => checkExists(req, c));
      const plan = listOf(req.plan);
      if (!plan.length) ng(req, "open なら plan（満たしたとき何で検証するか）が必要");
      plan.forEach((c) => checkExists(req, c));
      const issues = listOf(req.issue);
      if (!issues.length || !issues.every((n) => Number.isInteger(n) && n > 0)) ng(req, "open なら対応 Issue 番号が 1 つ以上必要（正の整数か、その並び）");
    } else if (req.status === "waived") {
      if (!req.why) ng(req, "waived なら why（なぜ検証しないか）が必要");
    } else {
      ng(req, `未知の status — ${req.status}`);
    }
  }
  return problems;
};

const kindOf = (c) => (c.kind === "test" ? `${c.file}${c.name ? ` 「${c.name}」` : ""}`
  : c.kind === "visual" ? `視覚 ${c.scenario}` : c.kind === "tool" ? `ツール ${c.cmd}`
  : c.kind === "todo" ? `${c.what}（この試験は、まだ無い）` : `目視（${c.why}）`);

// docs/REQUIREMENTS.md の表（終わりの改行は付けない）
export const mdOf = (reqs) => {
  const rows = ["| ID | 区分 | 約束 | 状態 | 検証手段・いま破れている所 |", "|---|---|---|---|---|"];
  for (const r of reqs) {
    const checks = listOf(r.checks).map(kindOf), plan = listOf(r.plan).map(kindOf);
    const issues = listOf(r.issue).map((n) => `[#${n}](${ISSUES}${n})`).join("・");
    const st = r.status === "held" ? "担保" : r.status === "open" ? `未充足（${issues}）` : "対象外";
    const text = r.limit ? `${r.text}<br>確かめ方の注意: ${r.limit}` : r.text;
    const cs = r.status === "open"
      ? [`**いま破れている所**: ${r.gap}`, ...(checks.length ? [`いま見ている物: ${checks.join("<br>")}`] : []), `満たしたときに見る物: ${plan.join("<br>")}`]
      : checks.length ? checks : [r.why ?? ""];
    rows.push(`| ${r.id} | ${r.area} | ${text} | ${st} | ${cs.join("<br>")} |`);
  }
  return rows.join("\n");
};

const main = () => {
  if (process.argv.includes("--md")) {
    console.log(mdOf(REQUIREMENTS));
    process.exit(0);
  }
  const problems = problemsOf(REQUIREMENTS);
  const by = (s) => REQUIREMENTS.filter((r) => r.status === s).length;
  console.log(`要件 ${REQUIREMENTS.length} 件（担保 ${by("held")} / 未充足 ${by("open")} / 対象外 ${by("waived")}）`);
  const held = REQUIREMENTS.filter((r) => r.status === "held").flatMap((r) => listOf(r.checks));
  const nOf = (k) => held.filter((c) => c.kind === k).length;
  console.log(`担保している要件の検証手段: ${held.length} 件（テスト ${nOf("test")} / 視覚 ${nOf("visual")} / ツール ${nOf("tool")}）`);
  for (const r of REQUIREMENTS.filter((r) => r.status === "open"))
    console.log(`  未充足: ${r.id} ${listOf(r.issue).map((n) => `#${n}`).join("・")} — ${r.text}`);
  if (problems.length) {
    console.log(`\n★ トレーサビリティ NG ${problems.length} 件`);
    for (const p of problems) console.log(`  ✖ ${p}`);
  } else {
    console.log("\nトレーサビリティ OK（すべての要件に検証手段があり、紐付けも生きている）");
  }
  process.exit(problems.length ? 1 : 0);   // 件数にすると、256 件で 0（合格）に戻る
};

// 直接動かしたときだけ、出して終わる（試験は、読み込んで上の 2 つの関数を使う）
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) main();
