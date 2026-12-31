// 要件トレーサビリティを node --test からも回す。
// 「約束を足したのに検証手段を足していない」「テストを改名したのに紐付けを直していない」を
// 通常のテスト実行で落とす（人が別コマンドを打たないと気づけない仕組みにはしない）。
// 「破れていると分かっているのに『担保』と出ている」も落とす（#239）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { REQUIREMENTS } from "../spec/requirements.mjs";
import { problemsOf, mdOf } from "../tools/trace.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const byId = (id) => REQUIREMENTS.find((r) => r.id === id);
// 1 行だけを替えた台帳
const withReq = (id, change) => {
  assert.ok(byId(id), `${id} が台帳に無い`);
  return REQUIREMENTS.map((r) => (r.id === id ? { ...r, ...change } : r));
};

test("要件トレーサビリティ: すべての要件に生きた検証手段がある", () => {
  let out = "";
  try {
    out = execFileSync("node", [join(root, "rpdx", "tools", "trace.mjs")], { encoding: "utf8", cwd: root });
  } catch (e) {
    assert.fail(`トレーサビリティ NG:\n${e.stdout || e.message}`);
  }
  assert.match(out, /トレーサビリティ OK/);
});

test("要件レジストリ: 未充足の要件は、破れている所・Issue・検証計画を持つ", () => {
  for (const r of REQUIREMENTS.filter((r) => r.status === "open")) {
    assert.ok(r.gap && r.gap.trim(), `${r.id} に gap（いま破れている所）が無い`);
    assert.ok([].concat(r.issue ?? []).length, `${r.id} に Issue が無い`);
    assert.ok([].concat(r.plan ?? []).length, `${r.id} に検証計画が無い`);
  }
  assert.ok(REQUIREMENTS.filter((r) => r.status === "held").length >= 25, "担保している要件が減っていない");
});

// 担保の文か note に「守れないことが在る」と書いてあれば、担保ではない。見ている範囲の断りは limit に書く
const BROKEN = /守れ(?:ない|ていない)|満た(?:さない|せない|していない)|破れ|こと(?:が|も)(?:ある|在る|ありうる)|追加予定|(?:未|まだ)(?:対応|充足|残)|まだ .{0,6}残/;
const brokenHeld = (reqs) => reqs.filter((r) => r.status === "held" && (BROKEN.test(r.text) || BROKEN.test(r.note ?? ""))).map((r) => r.id);

test("要件レジストリ: 担保の約束の文と note に、守れていないと読める字が無い（#239）", () => {
  assert.deepEqual(brokenHeld(REQUIREMENTS), []);
  // この見方が働いている: 語を 1 つずつ入れると当たる
  const words = ["守れない", "守れていない", "満たさない", "満たせない", "満たしていない", "破れ", "超えることがある", "超えることが在る",
    "超えることもある", "超えることがありうる", "追加予定", "未対応", "未充足", "未残", "まだ対応", "まだ充足", "まだ残る", "まだ 2 件残る"];
  for (const w of words) {
    assert.deepEqual(brokenHeld(withReq("DET-02", { text: `約束の文（${w}）` })), ["DET-02"], `文の「${w}」`);
    assert.deepEqual(brokenHeld(withReq("DET-02", { note: `説明（${w}）` })), ["DET-02"], `note の「${w}」`);
  }
  assert.deepEqual(brokenHeld(withReq("DET-02", { limit: "見ていない所では、超えることがある" })), [], "limit は見ない");
});

test("要件の表: docs/REQUIREMENTS.md の表が、道具の出力と 1 字も違わない（#239）", () => {
  const doc = readFileSync(join(root, "docs", "REQUIREMENTS.md"), "utf8");
  const at = doc.indexOf("| ID |");
  assert.ok(at > 0, "表の始まりが無い");
  const same = (d, reqs) => d.slice(d.indexOf("| ID |")) === `${mdOf(reqs)}\n`;
  assert.ok(same(doc, REQUIREMENTS), "表が古い。node rpdx/tools/trace.mjs --md の出力に替える");
  // この見方が働いている: 古い行が 1 つ残っても、1 行足りなくても落ちる
  assert.ok(!same(`${doc}| OLD-01 | engine | 前の約束 | 担保 | 前の試験 |\n`, REQUIREMENTS), "古い行の残り");
  assert.ok(!same(doc, REQUIREMENTS.slice(1)), "行の過不足");
});

test("要件の表: 未充足の行に、番号の全部・破れている所・いま見ている物・満たしたときに見る物が出る（#239）", () => {
  const md = mdOf([
    { id: "A-1", area: "x", status: "open", issue: [218, 178], text: "約束 A", source: "s", gap: "ここが違う",
      checks: [{ kind: "test", file: "a.test.mjs", name: "見る" }], plan: [{ kind: "todo", what: "細かく見る" }, { kind: "tool", cmd: "t.mjs" }] },
    { id: "A-2", area: "x", status: "open", issue: 7, text: "約束 B", source: "s", gap: "そこが違う", plan: { kind: "todo", what: "見る" } },
    { id: "A-3", area: "x", status: "held", text: "約束 C", source: "s", limit: "1 試合だけ", checks: [{ kind: "visual", scenario: "v" }] },
    { id: "A-4", area: "x", status: "waived", text: "約束 D", source: "s", why: "主観" },
  ]).split("\n");
  const link = (n) => `[#${n}](https://github.com/Ride-H/soccerTool/issues/${n})`;
  assert.deepEqual(md, [
    "| ID | 区分 | 約束 | 状態 | 検証手段・いま破れている所 |",
    "|---|---|---|---|---|",
    `| A-1 | x | 約束 A | 未充足（${link(218)}・${link(178)}） | **いま破れている所**: ここが違う<br>いま見ている物: a.test.mjs 「見る」<br>満たしたときに見る物: 細かく見る（この試験は、まだ無い）<br>ツール t.mjs |`,
    `| A-2 | x | 約束 B | 未充足（${link(7)}） | **いま破れている所**: そこが違う<br>満たしたときに見る物: 見る（この試験は、まだ無い） |`,
    "| A-3 | x | 約束 C<br>確かめ方の注意: 1 試合だけ | 担保 | 視覚 v |",
    "| A-4 | x | 約束 D | 対象外 | 主観 |",
  ]);
});

test("要件トレーサビリティ: 台帳を 1 か所ずつ壊すと、その行の NG が 1 つだけ出る（#239）", () => {
  assert.deepEqual(problemsOf(REQUIREMENTS), []);
  const todo = { kind: "todo", what: "見る" }, gone = { kind: "test", file: "engine.test.mjs", name: "この名前の試験は無い" };
  const live = byId("DET-02").checks;
  const forms = [
    ["gap が無い", "PHY-01", { gap: undefined }, /gap が空/],
    ["gap が空白だけ", "PHY-01", { gap: " " }, /gap が空/],
    ["gap に |", "PHY-01", { gap: "a|b" }, /gap に \| か改行/],
    ["gap に改行", "PHY-01", { gap: "a\nb" }, /gap に \| か改行/],
    ["limit が空", "DET-02", { limit: "" }, /limit が空/],
    ["limit に |", "DET-02", { limit: "a|b" }, /limit に \| か改行/],
    ["held に todo", "DET-02", { checks: [...live, todo] }, /held の checks に todo/],
    ["held の checks が空", "DET-02", { checks: [] }, /検証手段が無い/],
    ["held の 2 つ目だけが無い試験", "DET-02", { checks: [live[0], gone] }, /テストが見つからない/],
    ["open の checks に todo", "PHY-01", { checks: [todo] }, /checks（いま見ている物）に todo/],
    ["open の checks に無い試験", "PHY-01", { checks: [gone] }, /テストが見つからない/],
    ["open の checks の 2 つ目だけが無い試験", "PHY-01", { checks: [live[0], gone] }, /テストが見つからない/],
    ["plan が無い", "PHY-01", { plan: undefined }, /open なら plan/],
    ["plan が []", "PHY-01", { plan: [] }, /open なら plan/],
    ["plan が無い試験", "PHY-01", { plan: gone }, /テストが見つからない/],
    ["plan の 2 つ目だけが無い試験", "PHY-01", { plan: [todo, gone] }, /テストが見つからない/],
    ["plan の 2 つ目だけ what が空", "PHY-01", { plan: [todo, { kind: "todo", what: "" }] }, /what（何を見るか） が空/],
    ["what に改行", "PHY-01", { plan: { kind: "todo", what: "a\nb" } }, /what（何を見るか） に \| か改行/],
    ["issue が無い", "PHY-01", { issue: undefined }, /Issue 番号/],
    ["issue が []", "PHY-01", { issue: [] }, /Issue 番号/],
    ["issue が 0", "PHY-01", { issue: 0 }, /Issue 番号/],
    ["issue の 2 つ目だけが文字", "PHY-01", { issue: [178, "218"] }, /Issue 番号/],
    ["held に gap", "DET-02", { gap: "ここが違う" }, /held に gap が残っている/],
    ["held に plan", "DET-02", { plan: todo }, /held に plan が残っている/],
    ["text に |", "DET-02", { text: "a|b" }, /text に \| か改行/],
    ["検証手段の字に |", "DET-02", { checks: [{ kind: "manual", why: "a|b" }] }, /検証手段の字 に \| か改行/],
    ["why に改行", "UX-02", { why: "a\nb" }, /why に \| か改行/],
    // 前から在る決まり
    ["ID が 2 つ", "DET-02", { id: "DET-01" }, /ID が重複/],
    ["source が無い", "DET-02", { source: "" }, /text と source は必須/],
    ["知らない status", "DET-02", { status: "x" }, /未知の status/],
    ["waived に why が無い", "UX-02", { why: "" }, /waived なら why/],
    ["無いファイル", "DET-02", { checks: [{ kind: "test", file: "none.test.mjs" }] }, /テストファイルが無い/],
    ["外の道具", "DET-02", { checks: [{ kind: "tool", cmd: "../x.mjs" }] }, /リポジトリの外/],
    ["無い道具", "DET-02", { checks: [{ kind: "tool", cmd: "rpdx/tools/none.mjs" }] }, /ツールが見つからない/],
    ["無い視覚シナリオ", "DET-02", { checks: [{ kind: "visual", scenario: "この名前は無い" }] }, /視覚シナリオが見つからない/],
    ["目視に why が無い", "DET-02", { checks: [{ kind: "manual" }] }, /manual には why/],
    ["知らない検証手段", "DET-02", { checks: [{ kind: "x" }] }, /未知の検証手段/],
  ];
  for (const [name, id, change, want] of forms) {
    const p = problemsOf(withReq(id, change));
    assert.equal(p.length, 1, `${name}: ${p.join(" / ") || "NG が出ない"}`);
    assert.ok(p[0].startsWith(`${change.id ?? id}: `) && want.test(p[0]), `${name}: ${p[0]}`);
  }
  // 未充足のどの行も、状態だけを held に替えると落ちる（破れている所が、表から消えるため）
  for (const { id } of REQUIREMENTS.filter((r) => r.status === "open"))
    assert.ok(problemsOf(withReq(id, { status: "held" })).includes(`${id}: held に gap・plan が残っている（直ったのなら消す。破れているなら open）`), `${id} を状態だけ held に`);
});
