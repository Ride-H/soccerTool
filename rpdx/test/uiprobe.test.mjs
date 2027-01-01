// #262 画面の実測（rpdx/tools/ui-probe.mjs）— 測れなかった画面を、合格に数えない
//
// 本物のブラウザーは使わない。作り物の画面（visual/uipage.mjs）に、道具の本物の式を当てて、出た字と終了の番号を見る。
// 番号だけでは「別の訳で落ちた」と区別できないので、どの見本も、画面の名前と訳の字まで見る。
// 見る所は、終わりの行「実測: 測るはず …」より下の 1 行（名前と訳が並ぶ）と、画面ごとのまとまり。
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { openCopies, runBatch, runOwn } from "./visual/uipage.mjs";

/* ---------------- 見本の名前 ----------------
   部品の一覧から作らずに、ここに字で持つ。見本が黙って抜けたら、終わりの試験が落ちる */
const OWN = [
  "0 ふつう", "7 指摘だけ", "12 操作部が無く、指摘も在る", "16 画面を 1 つ黙って飛ばす",
  "1 開くボタンが無い", "2 合う画面が無い", "4a 操作部が無い", "4b 操作部が隠れている・display", "6L 左の引き出しが出てこない", "6R 右の引き出しが出てこない",
  "3 合う画面が無い・空白", "3 合う画面が無い・日本語", "3 合う画面が無い・リンク", "3' ふつう・空白", "3' ふつう・日本語", "3' ふつう・リンク",
  "9 形状の道具・ふつう", "9 形状の道具・空白", "9 形状の道具・日本語", "9 形状の道具・リンク",
  "15 読み込むだけ・画面", "15 読み込むだけ・形状",
  "5a 何も無い画面", "5b 読み込み中のまま", "5c 誤りの箱が在る",
  "13a ブラウザーが起きない", "13b ページを作れない", "13c await の外の例外", "13d 4 つ目でつながりが切れる", "13e 4 つ目で返事が来ない", "13i 結果も例外も出ないまま終わる",
  "PK ㋐ 危険度の欄が残る", "PK ㋑ 時間軸が残る", "PK ㋒ 時刻が始めのまま", "代役の守り",
];
const BATCH = [
  "4b 操作部が隠れている・visibility", "4b 操作部が隠れている・幅 0", "4c 1 つ目だけ隠れている", "4d 帯の中で送られている", "4e 1 つ目だけ送られている",
  "6a 上が切れる", "6b 下が切れる", "6c 見えない指定", "6d 幅 0", "6e 高さ 0", "6f 箱ごと無い", "6g 3 回目の見直しで出てくる",
  "10 測る範囲が無い", "11 操作部が画面の下", "14a 押す物が見えない", "14b 箱のボタンが送る領域の外",
  "5d 描画が使えない", "5e 倒れたあとに印がそろう", "5f 印のあとに倒れる",
  "13f 4 つ目の測る式だけ失敗", "13g 選択の箱の測る式だけ失敗", "13h 復元のボタンが無い", "7 と 1 測れなかった画面と指摘", "8 1 画面だけ",
  "17a 縦では測らない画面", "17b 広い幅で指の送り", "17c 条件の字を読めない", "17d 844×390 の数", "17e 932×430 の数", "17f 1280×800 の数",
  "18a 見出しが出ない", "18b 時計のボタンが無い", "18c 2 つ目の手ができない",
  "19a close が途中で止まる", "19b 破棄が効かない", "19c 測る式も close も失敗", "19d 片付けで返事が来ない",
  "20a 画面はスマホの並びでない", "20b 画面はスマホの並び", "20c 3 回目の送りで例外", "20d 2 枚目が倒れる", "20e 上に載った物に当たる", "20f 送っても動かない", "16' 送る回数が足りない",
  "PK ㋓ 入る前に危険度の欄が無い", "PK ㋓' 入る前に時間軸が無い", "PK ㋖ 時計が遅れて合う", "PK ㋗ アプリの時刻だけ違う", "PK ㋗' アプリの時刻が数でない",
  "PK ㋘ 時計の字だけ違う", "PK ㋙ 時計が無い", "PK ㋙' 時計が隠れている",
  "PK ㋔ ふつう・390×844", "PK ㋔' ふつう・932×430", "PK ㋕ 時刻が始めのまま・390×844",
];
const BOTH = ["0 ふつう", "12 操作部が無く、指摘も在る"];   // 2 つの道で動かす。まとめた子では、いちばん終わりに動く
const GUARD = "代役の守り";

/* ---------------- 動かす ----------------
   同時に動かすのは 4 つまで。まとめた子は始めに起こし、4 つの枠の 1 つに入れる */
const AT_ONCE = 4, WHOLE = "（まとめた子）";
const runs = new Map(), settle = new Map(), names = [WHOLE, ...OWN];
for (const name of names) runs.set(name, new Promise((r) => settle.set(name, r)));
let copies = null, broken = null;
try { copies = openCopies(); } catch (e) { broken = e; }
const start = async (name) => {
  if (broken) throw broken;
  return name === WHOLE ? runBatch(copies) : name === GUARD ? runBatch(copies, { only: GUARD }) : runOwn(copies, name);
};
const waiting = [...names];
const worker = async () => { for (let name = waiting.shift(); name; name = waiting.shift()) settle.get(name)(await start(name).catch((e) => ({ broke: e }))); };
for (let i = 0; i < AT_ONCE; i++) worker();
const allDone = Promise.all(runs.values());
after(async () => { await allDone; if (copies) copies.clean(); });

const finished = async (name) => {
  const r = await runs.get(name);
  if (r.broke) throw r.broke;
  assert.equal(r.timedOut, false, `${name}: 制限時間のうちに終わる\n${r.err.slice(-600)}`);
  return r;
};
const judged = { own: new Set(), batch: new Set() };
const ownOf = async (name) => {
  assert.ok(OWN.includes(name), `${name}: 別のプロセスの一覧に在る`);
  judged.own.add(name);
  return finished(name);
};
const batchOf = async (name) => {
  const { lines, err } = await finished(WHOLE), mine = lines.filter((l) => l.name === name);
  assert.equal(mine.length, 1, `${name}: まとめた子の答えが 1 つ在る\n${err.slice(-600)}`);
  judged.batch.add(name);
  assert.ok(!mine[0].stopped && !mine[0].failed, `${name}: ${mine[0].stopped ? "5 秒で終わらなかった" : mine[0].failed}`);
  return { ...mine[0], err: "" };
};

/* ---------------- 出る字 ---------------- */
const FIRST = "分析画面（初期表示）", LEFT = "左の引き出し（名簿・配置・交代）", RIGHT = "右の引き出し（危険度・算定）", VIEW = "表示切替バー", TIME = "危険度タイムライン",
  INSP = "選手インスペクタ", BAR = "ライブ実況バー", EDIT = "編集を開いてからライブを開く", PK = "PK コース記録", INPLAY = "試合中の PK",
  HOLD1 = "保存を断った選択（シナリオの保存枠）", HOLD2 = "保存を断った選択（ライブの帯）", HOLD3 = "保存を断った選択（PK の記録）", SWIPE = "左の引き出し（名簿・交代）を指で送る";
const TALL = [FIRST, LEFT, RIGHT, VIEW, TIME, INSP, BAR, EDIT, PK, HOLD1, HOLD2, HOLD3, SWIPE];   // 390×844 の 13 画面（出る順）
const CHROME = "次: Chrome（`CHROME_BIN`）が起きるかを見て、もう 1 度";
const NULL_CLICK = "Cannot read properties of null (reading 'click')";
const MADE = "ページ内評価エラー: Uncaught わざと", MUTE = "返事が 90 秒来ない: Runtime.evaluate";
const NOT_PASS = "  合格ではない（終了 2）。次: 画面の作りを変えたなら、この道具の SCENES の操作と指定を合わせる。変えていなければ、その画面が開くかをブラウザーで見る。「途中で測れなくなった」「前の画面で止まった」なら、混んでいないときにもう 1 度";
// n = 測るはず / ok = 測れた / ng = 測れなかった / total = 指摘 / inNg = うち測れなかった画面の分 / good = 基準内
const END = ({ n, ok = n, ng = 0, total = 0, inNg = 0, good = ok }) =>
  `実測: 測るはず ${n} 画面・測れた ${ok}・測れなかった ${ng} ／ 指摘 ${total} 件${inNg ? `（うち、測れなかった画面で ${inNg} 件）` : ""}・測れた ${ok} 画面のうち ${good} が基準内`;
const ODD = (n, ok, ng) => `実測: 数が合わない（測るはず ${n}・測れた ${ok}・測れなかった ${ng}）— 合格ではない（終了 2）。次: この道具を直す`;
const NOT_CLOCK = (said, more = "") => `PK 戦の試合時刻が、試合の終わりでない: 「${said}」（終わりは「90+5:00」）${more}`;
const RED = "危険度の欄（#dockR）", LINE = "時間軸（#timelineWrap）";

const linesOf = (text) => text.split("\n");
// 1 つの画面のまとまり（見出しから、次の見出しか終わりの行まで）。無ければ null
const blockOf = (text, name) => {
  const all = linesOf(text), from = all.findIndex((l) => l === `## ${name}` || ["標的", "Chrome", "版が分からない"].some((s) => l.startsWith(`## ${name}（${s}`)));
  if (from < 0) return null;
  const to = all.findIndex((l, i) => i > from && (l.startsWith("## ") || l.startsWith("実測:")));
  return all.slice(from, to);
};
const has = (r, line, why) => assert.ok(linesOf(r.text).includes(line), `${why}: 「${line}」の 1 行が出る\n${r.text}`);

/* want.code = 終了の番号 / want.end = 終わりの行 / want.lost = [画面の名前, 訳] の並び（訳の終わりが … なら、そこまでの字で比べる）
   want.finds = 指摘の字（1 件に 1 行） / want.odd = 「数が合わない」の行 / want.only = 1 画面も測らずに終えたときの、始めの行（同じく …） */
const same = (got, want) => (want.endsWith("…") ? got.startsWith(want.slice(0, -1)) : got === want);
const check = (name, r, want) => {
  const told = `\n--- 出た字\n${r.text.slice(0, 6000)}\n--- 標準エラー\n${r.err.slice(-600)}`;
  assert.deepEqual(r.unknown, [], `${name}: 代役が知らない物に当たっていない${told}`);
  assert.equal(r.err, "", `${name}: 標準エラーに何も出ない${told}`);
  assert.equal(r.code, want.code, `${name}: 終了の番号${told}`);
  const all = linesOf(r.text);
  if (want.only) {
    assert.ok(same(all[0], want.only), `${name}: 始めの行が「${want.only}」${told}`);
    assert.equal(all.filter((l) => l.startsWith("実測:")).length, 1, `${name}: 「実測:」の行は 1 つだけ${told}`);
    return r;
  }
  const at = all.findIndex((l) => l.startsWith("実測: 測るはず"));
  assert.equal(all[at], END(want.end), `${name}: 終わりの行${told}`);
  assert.equal(all[at + 1].startsWith("実測: 数が合わない"), Boolean(want.odd), `${name}: 「数が合わない」の行は、合わないときだけ${told}`);
  if (want.odd) assert.equal(all[at + 1], want.odd, `${name}: 終わりの行のすぐ下${told}`);
  const lost = want.lost || [], under = all.slice(at + 1).filter((l) => l.startsWith("  測れなかった: "));
  assert.ok(under.length === lost.length && lost.every(([screen, why], i) => same(under[i], `  測れなかった: ${screen} — ${why}`)), `${name}: 終わりの行の下に、画面の名前と訳が並ぶ（要るのは ${JSON.stringify(lost)}）${told}`);
  assert.equal(all.includes(NOT_PASS), want.code === 2, `${name}: 「合格ではない」の行は、終了 2 のときだけ${told}`);
  for (const [screen, why] of lost) {
    const block = blockOf(r.text, screen);
    assert.ok(block && block.some((l) => same(l, `  ? 測れなかった: ${why}`)), `${name}: 「${screen}」の所にも、訳が出る${told}`);
    assert.ok(!block.some((l) => l.includes("✓")), `${name}: 測れなかった画面に「✓ 指摘なし」が出ない${told}`);
  }
  for (const f of want.finds || []) has(r, `      ${f}`, name);
  return r;
};
const seeOwn = async (name, want) => check(name, await ownOf(name), want);
const seeBatch = async (name, want) => check(name, await batchOf(name), want);
const count = (r, what) => r.log.reduce((sum, [k, n]) => sum + (k === what ? n : 0), 0);

/* ---------------- 試験 ---------------- */
test("#262 画面の実測: ふつうの画面は終了 0、指摘だけなら終了 1、測れなかった画面が 1 つでも在れば終了 2", async () => {
  const r = await seeOwn("0 ふつう", { code: 0, end: { n: 13 } });
  assert.equal(linesOf(r.text)[0], "# 画面の実測（390×844・タッチ端末・13 画面・甲 × 乙）");
  has(r, "編集の帯は見ていない（#274 で外す）", "0");
  assert.equal(linesOf(r.text).filter((l) => l.startsWith("## ")).length, 13, "13 画面のまとまりが出る");
  for (const name of TALL) {
    const head = (blockOf(r.text, name) || [""])[0], n = name === SWIPE ? /送った回数 9\/9/.test(head) : Number((/標的 (\d+) 個/.exec(head) || [])[1]) >= 1;
    assert.ok(n, `「${name}」で、押す物を 1 つ以上測ったか、9 回送った — ${head}`);
  }
  assert.deepEqual([count(r, "RESET"), count(r, "launch"), count(r, "close")], [12, 1, 1], "12 画面を回り、ブラウザーは 1 回起こして 1 回閉じる");
  await seeOwn("7 指摘だけ", { code: 1, end: { n: 13, total: 1, good: 12 }, finds: ["標的が小さい: 「▶」 30×30px（基準 44）"] });
  await seeOwn("12 操作部が無く、指摘も在る", { code: 2, end: { n: 1, ok: 0, ng: 1, total: 1, inNg: 1 },
    lost: [[BAR, "必ず見えるはずの操作部が無い: #liveUndo"]], finds: ["標的が小さい: 「開始」 30×44px（基準 44）"] });
  await seeBatch("7 と 1 測れなかった画面と指摘", { code: 2, end: { n: 13, ok: 12, ng: 1, total: 1, good: 11 },
    lost: [[VIEW, `開けなかった: ${NULL_CLICK}（操作: document.querySelector("#viewToggle").click(), "ok"）`]], finds: ["標的が小さい: 「▶」 30×30px（基準 44）"] });
});

test("#262 測れなかった形: 6 つとも終了 2 で、画面の名前と訳が終わりの行の下に出る", async () => {
  const one = { n: 13, ok: 12, ng: 1 };
  const r = await seeOwn("1 開くボタンが無い", { code: 2, end: one, lost: [[VIEW, `開けなかった: ${NULL_CLICK}（操作: document.querySelector("#viewToggle").click(), "ok"）`]] });
  assert.equal(blockOf(r.text, VIEW)[0], `## ${VIEW}`, "開けなかった画面の見出しは、名前だけ");
  const none = await seeOwn("2 合う画面が無い", { code: 2, only: "実測: 「在りません」に合う画面が無い — 1 画面も測っていない" });
  for (const name of TALL) has(none, `  ・ ${name}`, "2: 在る画面の名前の一覧");
  assert.deepEqual(none.log, [], "ブラウザーを起こす前に終える");
  await seeOwn("4a 操作部が無い", { code: 2, end: one, lost: [[VIEW, "必ず見えるはずの操作部が無い: #viewbar .cam"]] });
  const hidden = "必ず見えるはずの操作部が隠れている: #liveUndo";
  await seeOwn("4b 操作部が隠れている・display", { code: 2, end: { n: 13, ok: 11, ng: 2 }, lost: [[BAR, hidden], [EDIT, hidden]] });
  const blank = await seeOwn("5a 何も無い画面", { code: 2, only: "実測: アプリの起動が 1 秒で終わらなかった — 1 画面も測っていない（測るはず 13 画面・開いた物 …" });
  assert.ok(blank.text.includes("）。次: その画面をブラウザーで開いて見る。開くなら、混んでいないときにもう 1 度"), "次にすることが出る");
  assert.deepEqual([count(blank, "RESET"), count(blank, "close")], [0, 1], "1 画面も開かずに、ブラウザーを閉じる");
  // 左の引き出しが出てこなければ、その上で送る「指の送り」も測れない
  await seeOwn("6L 左の引き出しが出てこない", { code: 2, end: { n: 13, ok: 11, ng: 2 }, lost: [[LEFT, "開く操作をしても、画面の中に出てこない: #dockL"],
    [SWIPE, "途中で測れなくなった: 引き出しが窓の中に無い（指の送り・引き出しを開く）"]] });
  await seeOwn("6R 右の引き出しが出てこない", { code: 2, end: one, lost: [[RIGHT, "開く操作をしても、画面の中に出てこない: #dockR"]] });
});

test("#262 別名のパス: リンク・空白・日本語の場所から起動しても、2 つの道具がふつうの場所と同じ字を出す", async () => {
  for (const [base, key] of [["2 合う画面が無い", "3 合う画面が無い"], ["0 ふつう", "3' ふつう"], ["9 形状の道具・ふつう", "9 形状の道具"]]) {
    const want = await ownOf(base);
    assert.ok(want.out.trim(), `${base}: 字が空でない`);
    for (const where of ["空白", "日本語", "リンク"]) {
      const got = await ownOf(`${key}・${where}`);
      assert.deepEqual({ code: got.code, out: got.out, err: got.err }, { code: want.code, out: want.out, err: "" }, `${key}・${where}: ふつうの場所と 1 字も同じ`);
    }
  }
  const shape = await ownOf("9 形状の道具・ふつう");
  assert.ok(shape.code === 0 && shape.out.startsWith("# 形状プローブ") && shape.out.includes("判定: 帯の中 0"), `形状の道具が、終わりの行まで出す\n${shape.out}\n${shape.err}`);
  for (const which of ["画面", "形状"]) {
    const { code, out, err } = await ownOf(`15 読み込むだけ・${which}`);
    assert.deepEqual({ code, out, err }, { code: 0, out: "", err: "" }, `読み込んだだけでは、何も動かない（${which}）`);
  }
});

test("#262 操作部と引き出し: 無い・隠れている・画面の外・帯の中で送られている、を見分ける", async () => {
  const pass = { code: 0, end: { n: 1 } }, lostOne = (screen, why, more = {}) => ({ code: 2, end: { n: 1, ok: 0, ng: 1, ...more }, lost: [[screen, why]] });
  for (const how of ["visibility", "幅 0"]) await seeBatch(`4b 操作部が隠れている・${how}`, lostOne(BAR, "必ず見えるはずの操作部が隠れている: #liveUndo"));
  await seeBatch("4c 1 つ目だけ隠れている", pass);
  await seeBatch("4d 帯の中で送られている", { code: 1, end: { n: 1, total: 1, good: 0 },
    finds: ["開いても画面に出ていない: 「取消」（#liveUndo・上700 下744 / 画面 844・帯の中で送られている）"] });
  await seeBatch("4e 1 つ目だけ送られている", pass);
  for (const name of ["6a 上が切れる", "6b 下が切れる", "6c 見えない指定", "6d 幅 0", "6e 高さ 0", "6f 箱ごと無い"]) {
    // 上が切れた形だけは、箱が上の段に重なるので、「覆われて押せない」の指摘も出る（数は見ない）
    const r = await batchOf(name);
    assert.equal(r.code, 2, `${name}\n${r.text}`);
    has(r, `  測れなかった: ${LEFT} — 開く操作をしても、画面の中に出てこない: #dockL`, name);
    assert.ok(linesOf(r.text).some((l) => l.startsWith("実測: 測るはず 1 画面・測れた 0・測れなかった 1 ／")), `${name}: 終わりの行\n${r.text}`);
    assert.ok(!r.text.includes("✓"), `${name}: 「✓ 指摘なし」が出ない\n${r.text}`);
    assert.deepEqual(r.unknown, [], `${name}: 代役が知らない物に当たっていない`);
  }
  await seeBatch("6g 3 回目の見直しで出てくる", pass);
  await seeBatch("10 測る範囲が無い", { code: 2, end: { n: 13, ok: 12, ng: 1, total: 1, inNg: 1 }, lost: [[HOLD1, "測る範囲が画面に無い: #bundleHold"]],
    finds: ["選択の箱: 選択の箱が出ていない: #bundleHold"] });
  await seeBatch("11 操作部が画面の下", { code: 1, end: { n: 1, total: 1, good: 0 }, finds: ["開いても画面に出ていない: 「○」（#pkOk・上854 下898 / 画面 844）"] });
  await seeBatch("14a 押す物が見えない", lostOne(FIRST, "押す物が 1 つも見えない（標的 0 個）"));
  await seeBatch("14b 箱のボタンが送る領域の外", { code: 2, end: { n: 3, ok: 2, ng: 1, total: 2, inNg: 2 }, lost: [[HOLD1, "押す物が 1 つも見えない（標的 0 個）"]],
    finds: ["開いても画面に出ていない: 「やめる」（#bundleHold .btn:not(.danger)・上400 下444 / 画面 844・帯の中で送られている）"] });
});

test("#262 起動: 終わらないときも途中で倒れたときも、1 画面も測らずに終える", async () => {
  const never = "実測: アプリの起動が 1 秒で終わらなかった — 1 画面も測っていない（測るはず 13 画面・開いた物 …";
  const fell = (said) => `実測: アプリの起動が途中で止まった: ${said} — 1 画面も測っていない（測るはず 13 画面・開いた物 …`;
  const FATAL = "わざとの誤りで倒れた";
  const all = [await seeOwn("5b 読み込み中のまま", { code: 2, only: never }), await seeOwn("5c 誤りの箱が在る", { code: 2, only: fell(FATAL) }),
    await seeBatch("5d 描画が使えない", { code: 2, only: fell("描画を始められない") }), await seeBatch("5e 倒れたあとに印がそろう", { code: 2, only: fell(FATAL) }),
    await seeBatch("5f 印のあとに倒れる", { code: 2, only: fell(FATAL) })];
  for (const r of all) assert.deepEqual([count(r, "RESET"), count(r, "close")], [0, 1], `${r.name}: 1 画面も開かずに、ブラウザーを閉じる`);
  for (const r of all.slice(1)) assert.ok(r.text.includes("。次: その画面をブラウザーで開いて、同じ字が出るかを見る。"), `${r.name}: 次にすることが出る`);
});

test("#262 途中の例外: 測れた画面の結果を残し、次の画面へ何も持ち越さない", async () => {
  // ブラウザーが起きない・ページを作れない・await の外の例外
  await seeOwn("13a ブラウザーが起きない", { code: 2, only: `実測: ${"あ".repeat(200)} — 1 画面も測っていない（測るはず 13 画面）。${CHROME}` });
  const page = await seeOwn("13b ページを作れない", { code: 2, only: `実測: ページを作れない — 1 画面も測っていない（測るはず 13 画面）。${CHROME}` });
  assert.equal(count(page, "close"), 1, "起こしたブラウザーを閉じる");
  await seeOwn("13c await の外の例外", { code: 2, only: `実測: 外で起きた例外 — 途中で止まった（測るはず 13 画面。どの画面も合格に数えない）。${CHROME}` });
  // 結果も例外も出ないまま終わった回は、字が 1 つも出ず、終了の番号だけで分かる
  const SILENT = "13i 結果も例外も出ないまま終わる", silent = await ownOf(SILENT);
  assert.equal(silent.code, 2, `${SILENT}: 終了の番号`);
  assert.equal(silent.out, "", `${SILENT}: 標準出力に何も出ない`);
  assert.equal(silent.err, "", `${SILENT}: 標準エラーに何も出ない`);
  assert.deepEqual(silent.log, [["launch", 1]], `${SILENT}: launch まで進み、そのあとは何も届いていない`);
  assert.deepEqual(silent.unknown, [], `${SILENT}: 代役が知らない物に当たっていない`);
  // 4 つ目の画面で止まる
  const rest = TALL.slice(4, 12), end = { n: 13, ok: 3, ng: 10 }, CUT = "途中で測れなくなった: ブラウザーとのつながりが切れた";
  const cut = await seeOwn("13d 4 つ目でつながりが切れる", { code: 2, end, lost: [...[VIEW, ...rest].map((name) => [name, CUT]), [SWIPE, `${CUT}（指の送り・並びを聞く）`]] });
  assert.equal(count(cut, "close"), 1, "閉じるのは 1 回");
  const mute = await seeOwn("13e 4 つ目で返事が来ない", { code: 2, end, lost: [[VIEW, `途中で測れなくなった: ${MUTE}`], ...[...rest, SWIPE].map((name) => [name, `前の画面で止まったので、測っていない: ${MUTE}`])] });
  assert.deepEqual(mute.log.slice(-2), [["測る", 1], ["close", 1]], "返事が来なくなったあとは、片付けも、残りの画面の命令も送らない");
  for (const r of [cut, mute]) for (const name of TALL.slice(0, 3)) assert.ok(blockOf(r.text, name).includes("  ✓ 指摘なし（既知を除く）"), `${r.name}: 測れた「${name}」の結果が残る`);
  // 1 画面だけの失敗。閉じ損ねると、あとの 2 画面に「覆われて押せない」が、まちがって出る
  const one = { n: 13, ok: 12, ng: 1 };
  await seeBatch("13f 4 つ目の測る式だけ失敗", { code: 2, end: one, lost: [[VIEW, `途中で測れなくなった: ${MADE}`]] });
  await seeBatch("13g 選択の箱の測る式だけ失敗", { code: 2, end: one, lost: [[HOLD1, `途中で測れなくなった: ${MADE}`]] });
  await seeBatch("13h 復元のボタンが無い", { code: 2, end: one, lost: [[HOLD1, `開けなかった: ${NULL_CLICK}（操作: (localStorage.setItem("rpdx.scenario.v1", "{"), …`]] });
  // 片付け: 次の画面を始める時と、ブラウザーを閉じる時に、ライブも端末の保存も残っていない
  const clear = (r, i, what) => assert.deepEqual({ live: r.snaps[i].live, keys: r.snaps[i].keys }, { live: false, keys: [] }, `${r.name}: ${what}に、ライブも保存も残っていない（${JSON.stringify(r.snaps)}）`);
  const a = await seeBatch("19a close が途中で止まる", { code: 2, end: { n: 3, ok: 2, ng: 1, total: 1, inNg: 1 },
    lost: [[INPLAY, `途中で測れなくなった: ページ内評価エラー: Uncaught {"description":"${NULL_CLICK}"}`]], finds: ["試合中の PK: #liveTeams .btn の数: 1"] });
  clear(a, 2, "次の画面を始める時");
  const b = await seeBatch("19b 破棄が効かない", { code: 2, end: { n: 3, ok: 0, ng: 3 }, lost: [HOLD1, HOLD2, HOLD3].map((name) => [name, `途中で測れなくなった: ${MADE}`]) });
  assert.deepEqual(b.snaps.map((s) => s.at), ["RESET", "RESET", "RESET", "close"]);
  clear(b, 1, "2 つ目を始める時"); clear(b, 2, "3 つ目を始める時"); clear(b, 3, "ブラウザーを閉じる時");
  const c = await seeBatch("19c 測る式も close も失敗", { code: 2, end: { n: 3, ok: 2, ng: 1 }, lost: [[INPLAY, `途中で測れなくなった: ${MADE}`]] });
  clear(c, 2, "次の画面を始める時");
  const d = await seeBatch("19d 片付けで返事が来ない", { code: 2, end: { n: 3, ok: 1, ng: 2 },
    lost: [[INPLAY, `途中で測れなくなった: ${MADE}`], [HOLD3, `前の画面で止まったので、測っていない: ${MUTE}`]] });
  assert.deepEqual(d.log.slice(-2), [["ライブを閉じる", 1], ["close", 1]], "片付けの途中で返事が来なくなったら、そのあとの命令は 1 つも送らない");
});

test("#262 測るはずの数: 名前と大きさで決め、合わなければ合格にしない", async () => {
  await seeBatch("8 1 画面だけ", { code: 0, end: { n: 1 } });
  const skip = await seeOwn("16 画面を 1 つ黙って飛ばす", { code: 2, end: { n: 13, ok: 12 }, odd: ODD(13, 12, 0) });
  assert.equal(blockOf(skip.text, VIEW), null, "飛ばした画面は、どこにも出ていない");
  const small = (scene, size) => `実測: 「${scene}」に合う画面は在るが、この大きさ（${size}）では測らない — 1 画面も測っていない。次: --w=844 --h=390 を付けて、もう 1 度`;
  const a = await seeBatch("17a 縦では測らない画面", { code: 2, only: small("試合中の PK", "390×844") });
  has(a, "  ・ 試合中の PK", "17a: 合った画面の名前");
  const b = await seeBatch("17b 広い幅で指の送り", { code: 2, only: small("を指で送る", "1280×800") });
  has(b, `  ・ ${SWIPE}`, "17b: 合った画面の名前");
  const c = await seeBatch("17c 条件の字を読めない", { code: 2, only: "実測: スマホの並びの条件（PHONE_CSS）から、幅と高さを読めない — 1 画面も測っていない。次: この道具の PHONE_CSS を…" });
  for (const r of [a, b, c]) assert.deepEqual(r.log, [], `${r.name}: ブラウザーを起こす前に終える`);
  for (const [name, n] of [["17d 844×390 の数", 20], ["17e 932×430 の数", 20], ["17f 1280×800 の数", 13]])
    await seeBatch(name, { code: 2, only: `実測: ${"あ".repeat(200)} — 1 画面も測っていない（測るはず ${n} 画面）。${CHROME}` });
});

test("#262 指の送り: できなかった・見ていない、は終了 2、動かない、は終了 1", async () => {
  const end = { n: 1, ok: 0, ng: 1 }, other = (size, should) => `指の送りを見ていない: 渡した大きさ（${size}）では${should}のはずなのに、画面の答えが違う`;
  const few = (r) => assert.ok(!r.text.includes("送った回数が足りない"), `${r.name}: ほかの訳が在るので、回数の訳は足さない\n${r.text}`);
  await seeBatch("16' 送る回数が足りない", { code: 2, end, lost: [[SWIPE, "送った回数が足りない: 7/9 回"]] });
  await seeBatch("20a 画面はスマホの並びでない", { code: 2, end, lost: [[SWIPE, other("390×844", "スマホの並び")]] });
  await seeBatch("20b 画面はスマホの並び", { code: 2, end: { n: 1, ok: 1, ng: 1 }, odd: ODD(1, 1, 1), lost: [[SWIPE, other("1280×800", "広い幅")]] });
  const c = await seeBatch("20c 3 回目の送りで例外", { code: 2, end, lost: [[SWIPE, "途中で測れなくなった: CDP わざと (-32000)（指の送り・名簿から上へ）"]] });
  few(c);
  for (const way of ["上へ", "下へ"]) has(c, `  ・ 左の余白（合図が効くかの対照）から${way}: 引き出し 150px`, "20c: 止まる前の結果が残る");
  await seeBatch("20d 2 枚目が倒れる", { code: 2, end, lost: [[SWIPE, "途中で測れなくなった: アプリの起動が途中で止まった: わざとの誤りで倒れた（指の送り・ページを開く）"]] });
  const covered = ["名簿から上へ", "名簿から下へ", "短い交代の一覧（2 行）から上へ", "短い交代の一覧（2 行）から下へ", "長い交代の一覧（24 行）から下へ", "ライブ中の名簿から上へ", "ライブ中の名簿から下へ"];
  few(await seeBatch("20e 上に載った物に当たる", { code: 2, end, lost: covered.map((way) => [SWIPE, `送る前の形が合わない: ${way}（狙った点 188,…`]) }));
  await seeBatch("20f 送っても動かない", { code: 1, end: { n: 1, total: 9, good: 0 },
    finds: ["指で送れない: 名簿から上へ（150px 送って、引き出し 0px・一覧の中 0px。引き出しが動くはず）", "指で送れない: 長い交代の一覧（24 行）から下へ（150px 送って、引き出し 0px・一覧の中 0px。一覧の中だけが動くはず）"] });
});

test("#262 ライブの選ぶ欄: 開く手と 2 つ目の手ができなければ、測れなかったに数える", async () => {
  await seeBatch("18a 見出しが出ない", { code: 2, end: { n: 1, ok: 0, ng: 1, total: 1, inNg: 1 },
    lost: [["交代の欄（退く選手）", "押す物が 1 つも見えない（標的 0 個）"]], finds: ["交代の欄（退く選手）: 見出し「退く選手」が出ていない"] });
  const end = { n: 1, ok: 0, ng: 1 };
  await seeBatch("18b 時計のボタンが無い", { code: 2, end, lost: [["時計合わせの欄", `開けなかった: ${NULL_CLICK}（操作: (() => { document.querySelector("#btnLive").click(); …`]] });
  await seeBatch("18c 2 つ目の手ができない", { code: 2, end,
    lost: [["交代の欄（入る選手）", `開けなかった: Cannot read properties of undefined (reading 'click')（操作: document.querySelectorAll("#liveSubPick .live-nums button")[1].click()）`]] });
});

test("#262 PK 戦: 危険度の欄と時間軸が残るか、試合時刻が終わりでなければ、指摘に出る", async () => {
  const found = (f) => ({ code: 1, end: { n: 1, total: 1, good: 0 }, finds: [f] }), lost = (why) => ({ code: 2, end: { n: 1, ok: 0, ng: 1 }, lost: [[PK, why]] }), pass = { code: 0, end: { n: 1 } };
  const without = (r, s) => assert.ok(!r.text.includes(s), `${r.name}: 「${s}」は出ない\n${r.text}`);
  // 広い幅: 入る前に見えていた欄が、消えたか
  without(await seeOwn("PK ㋐ 危険度の欄が残る", found(`PK 戦に入っても残っている: ${RED}`)), LINE);
  without(await seeOwn("PK ㋑ 時間軸が残る", found(`PK 戦に入っても残っている: ${LINE}`)), RED);
  without(await seeBatch("PK ㋓ 入る前に危険度の欄が無い", lost(`PK 戦に入る前に見えていない: ${RED}`)), LINE);
  without(await seeBatch("PK ㋓' 入る前に時間軸が無い", lost(`PK 戦に入る前に見えていない: ${LINE}`)), RED);
  // 時刻: 画面の時計の字と、アプリが持つ時刻の両方。指摘の 1 行は、終わりまで同じ字（足した 1 句の在る・無しも、これで見る）
  await seeOwn("PK ㋒ 時刻が始めのまま", found(NOT_CLOCK("00:00")));
  const late = await seeBatch("PK ㋖ 時計が遅れて合う", pass);
  assert.equal(count(late, "時刻を読む"), 4, "3 回目の見直しで合う");
  has(late, "  — 指の送りは見ていない（ほかの画面を選んだ）", "㋖");
  await seeBatch("PK ㋗ アプリの時刻だけ違う", found(NOT_CLOCK("90+5:00", "・画面の中の時刻は、終わりと 12.3 秒ちがう")));
  await seeBatch("PK ㋗' アプリの時刻が数でない", found(NOT_CLOCK("90+5:00", "・画面の中の時刻か、試合の終わりが、数でない")));
  await seeBatch("PK ㋘ 時計の字だけ違う", found(NOT_CLOCK("90+4:59")));
  for (const name of ["PK ㋙ 時計が無い", "PK ㋙' 時計が隠れている"]) await seeBatch(name, lost("PK 戦の試合時刻を読めない: #clock が無いか、隠れている"));
  // スマホの並び: 2 つの欄は始めから閉じている。見ていないと出すが、測れなかったには数えない
  const shut = `  ・ PK 戦に入る前から閉じているので、消えることは見ていない: ${RED}・${LINE}`;
  has(await seeBatch("PK ㋔ ふつう・390×844", pass), shut, "㋔");
  has(await seeBatch("PK ㋔' ふつう・932×430", pass), shut, "㋔'");
  await seeBatch("PK ㋕ 時刻が始めのまま・390×844", found(NOT_CLOCK("00:00")));
});

test("#262 見本の動かし方: 2 つの道が同じ答えを出し、代役が知らない物に当たらず、写しが残らない", async (t) => {
  // 代役の守り: 知らない選択子に当たったら、道具が例外を受けても、終了 70 と、見本の名前・当たった物が出る
  const guard = await ownOf(GUARD);
  assert.equal(guard.code, 70, `知らない物に当たった子は、終了 70\n${guard.out}\n${guard.err}`);
  assert.ok(guard.err.includes(`見本「${GUARD}」: 選択子 #toggleL`), `どの見本で・何が、が出る\n${guard.err}`);
  // 2 つの道
  for (const name of BOTH) {
    const [a, b] = [await ownOf(name), await batchOf(name)];
    assert.deepEqual({ text: b.text, code: b.code }, { text: a.text, code: a.code }, `${name}: 別のプロセスと、まとめた子で、1 字も同じ`);
  }
  // 1 本も黙って抜けない: 一覧・結果の在る名前・判定した名前の 3 つが同じ
  const whole = await finished(WHOLE), sorted = (list) => [...list].sort();
  assert.deepEqual({ code: whole.code, err: whole.err }, { code: 0, err: "" }, "まとめた子は、終わりまで進む");
  const want = sorted([...BATCH, ...BOTH]);
  assert.deepEqual(sorted(whole.lines.map((l) => l.name)), want, "まとめた子の答えに、足りない名前も、余る名前も、2 度出た名前も無い");
  assert.deepEqual(sorted(judged.batch), want, "まとめた子の見本を、全部判定した");
  assert.deepEqual(sorted(judged.own), sorted(OWN), "別のプロセスの見本を、全部判定した");
  assert.deepEqual([OWN.length, BATCH.length], [35, 55], "見本の数");
  const done = await allDone;
  t.diagnostic(`見本のミリ秒（まとめた子・別のプロセスの順）: ${done.map((r) => r.ms).join(" ")}`);
  // 写し
  assert.ok(copies.clean() && !existsSync(copies.dir), "この回に作ったフォルダが残っていない");
});
