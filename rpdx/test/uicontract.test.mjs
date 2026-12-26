// 画面層の契約 — 「追加するたびに人が気をつける」ことをやめるための機械的な検査。
//
// 2026-08-01 の作業で分かったこと:
//   1. prompt()/confirm()/alert() は、スマホで試合を見ながら使えないうえ、
//      ヘッドレス検証で画面が止まる（自動確認ができなくなる）。
//   2. 保存の仕組みは既にあるのに、新機能ごとに別の保存を足すと重複が生まれる。
//      端末に書くキーを 1 か所へ登録させ、勝手に増えたら落とす。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";
import { RPDX } from "./load.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appDir = join(root, "app");
const appFiles = readdirSync(appDir).filter((f) => f.endsWith(".mjs"));
const srcOf = (f) => readFileSync(join(appDir, f), "utf8");

// 端末内に書いてよいキーの一覧。増やすときはここへ登録する（＝既存の仕組みで足りないかを一度考える）。
const ALLOWED_STORAGE_KEYS = [
  "rpdx.scenario.v1",       // シナリオのバンドル（手動保存・#91）
  "rpdx.live.autosave.v1",  // ライブの自動保存（同じバンドル形式・#181）
  "rpdx_opts_v1",           // 表示オプション（#134）
  "rpdx_tier_v1",           // 品質ティアの手動指定（#152）
  // #199: PK 戦の記録の蓄積。ライブの自動保存は「いまの 1 試合」しか持てないので、
  // 複数の PK 戦をまたいで選手ごとに数えるには別の箱が要る。
  // 中身は #198 の PK 戦の文書そのもの（新しい形式は作らない）。
  "rpdx.shootouts.v1",
];

test("画面層: prompt/confirm/alert を使わない（スマホで使えず、自動検証も止まる）", () => {
  for (const f of appFiles) {
    const src = srcOf(f);
    for (const fn of ["prompt", "confirm", "alert"]) {
      const re = new RegExp(`(^|[^.\\w])${fn}\\s*\\(`, "g");
      const hits = [...src.matchAll(re)];
      assert.equal(hits.length, 0,
        `app/${f} が ${fn}() を使っている。画面内の操作（44px 以上のボタン等）へ置き換えること`);
    }
  }
});

test("画面層: 端末内へ書くキーは登録済みのものだけ（保存機構の重複を防ぐ）", () => {
  const found = new Set();
  for (const f of appFiles) {
    const src = srcOf(f);
    // 直書きのキー
    for (const m of src.matchAll(/localStorage\.(?:get|set|remove)Item\(\s*["'`]([^"'`]+)["'`]/g)) found.add(m[1]);
    // 定数経由（const NAME = "key" → localStorage...(NAME)）
    for (const m of src.matchAll(/localStorage\.(?:get|set|remove)Item\(\s*([A-Z_][A-Z0-9_]*)\s*[,)]/g)) {
      const dec = src.match(new RegExp(`const\\s+${m[1]}\\s*=\\s*["'\`]([^"'\`]+)["'\`]`));
      if (dec) found.add(dec[1]);
      else assert.fail(`app/${f}: localStorage のキー ${m[1]} の定義が見つからない（定数で定義すること）`);
    }
  }
  const unknown = [...found].filter((k) => !ALLOWED_STORAGE_KEYS.includes(k));
  assert.deepEqual(unknown, [],
    `未登録の保存キー: ${unknown.join(", ")}。既存の仕組み（scenlib のバンドル）で足りないかを確認し、`
    + "必要ならこのテストの ALLOWED_STORAGE_KEYS へ理由つきで登録すること");
  assert.ok(found.size >= 3, `検出できたキーが少なすぎる（${found.size}）— 検査が壊れていないか確認`);
});

test("画面層: 操作要素には説明（aria-label か文字）がある", () => {
  const html = readFileSync(join(appDir, "index.template.html"), "utf8");
  const btns = [...html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
  assert.ok(btns.length > 20, `ボタンが少なすぎる（${btns.length}）— 検査が壊れていないか確認`);
  const bad = [];
  for (const [, attrs, inner] of btns) {
    const hasLabel = /aria-label\s*=/.test(attrs);
    const text = inner.replace(/<[^>]*>/g, "").trim();
    if (!hasLabel && !text) bad.push(attrs.slice(0, 60));
  }
  assert.deepEqual(bad, [], `説明の無いボタン: ${bad.join(" / ")}`);
});

/* ---------------------------------------------------------------------------
   #187 責任ある解析の規律を、文書と画面文言の両方で機械的に固定する。

   PK コース記録（#189/#190）は「これまでに記録された本数」であって、次に起きることの
   確率ではない。この区別は人の注意力ではなく検査で守る — 予測に踏み込む文言は、
   足した本人には自然に見えるため、レビューで見落とされる。
   --------------------------------------------------------------------------- */
const docsDir = join(root, "..", "docs");
const policySrc = readFileSync(join(docsDir, "RESPONSIBLE_ANALYSIS.md"), "utf8");
const readmeSrc = readFileSync(join(root, "..", "README.md"), "utf8");

test("#187 規律: 統治文書に PK コース記録の特則がある（黙って消えない）", () => {
  assert.ok(/##\s*\d+\.\s*PK コース記録の特則/.test(policySrc), "RESPONSIBLE_ANALYSIS に PK の節が無い");
  for (const clause of [
    "確率を表示しない",
    "次の 1 本に言及しない",
    "順位付けをしない",
    "他チームの練習の偵察",
    "データ取得の適法性",
  ]) assert.ok(policySrc.includes(clause), `RESPONSIBLE_ANALYSIS §PK に「${clause}」が無い`);
  for (const clause of [
    "起きたことを見て理解するための道具",
    "他チームの練習の偵察",
    "一切の責任を負いません",
  ]) assert.ok(readmeSrc.includes(clause), `README の位置づけに「${clause}」が無い`);
});

// 画面文言で「予測」「確率」を使うときは、必ず否定・断りとセットであること。
// 現状のコードはすべて否定形（「非予測」「予測ではありません」「予測値ではありません」）で、
// その状態を固定する。PK の集計文言が「確率」を素で使ったらここで落ちる。
test("#187 規律: 画面文言の「予測」「確率」は必ず否定とセット", () => {
  // 否定と分かる形。日本語の否定は「ません」だけでなく「〜ない」も取る
  //（実測: 「確率は出さない」という規律のコメント自体が引っかかった）。
  const NEG = [/非予測/, /ではなく/, /ではあり/, /ません/, /ない/];
  const bad = [];
  for (const f of [...appFiles, "index.template.html"]) {
    const src = readFileSync(join(appDir, f), "utf8");
    src.split("\n").forEach((line, i) => {
      if (!/予測|確率/.test(line)) return;
      if (NEG.some((n) => n.test(line))) return;
      bad.push(`${f}:${i + 1} ${line.trim().slice(0, 70)}`);
    });
  }
  assert.deepEqual(bad, [], `予測を断定する文言が入った ${bad.length} 件:\n  ${bad.join("\n  ")}`);
});

// PK の集計は実数と母数で示す（§6）。百分率だけを単独で出す文言を禁止する。
test("#187 規律: 「傾向がある」「次は」の断定を画面文言に入れない", () => {
  const bad = [];
  for (const f of [...appFiles, "index.template.html"]) {
    const src = readFileSync(join(appDir, f), "utf8");
    src.split("\n").forEach((line, i) => {
      if (!/傾向があ|次はここ|次に来る|来る可能性/.test(line)) return;
      bad.push(`${f}:${i + 1} ${line.trim().slice(0, 70)}`);
    });
  }
  assert.deepEqual(bad, [], `断定的な予測表現が入った ${bad.length} 件:\n  ${bad.join("\n  ")}`);
});

// #272: 公開サイトの URL に ?data= や ?scenario= を付けて開くと、その中身は、ページを開くときの要求に入ってサーバーへ届く。
// 「外部送信は一切ない」と言い切る文に戻らないことと、その URL を書いた段落に、届くことが書いてあることを見る。
test("#272 文書と画面: 「外部送信は一切ない」と言い切らず、URL に付けた中身がサーバーへ届くことを同じ段落に書く", () => {
  const tpl = readFileSync(join(appDir, "index.template.html"), "utf8");
  const reqs = readFileSync(join(root, "spec", "requirements.mjs"), "utf8");
  for (const [f, src, never] of [
    ["README.md", readmeSrc, /外部送信[^。\n]*一切ない/],
    ["rpdx/spec/requirements.mjs", reqs, /外部送信[^。\n]*一切ない/],
    ["rpdx/app/index.template.html", tpl, /送信・サーバ蓄積はありません/],
  ]) assert.ok(!never.test(src), `${f} が、外部送信は無いと言い切っている（URL に付けた中身は、サーバーへ届く）`);
  const REACH = /サーバーへ届(?:きます|く。)/, BY_URL = /\?data=|\?scenario=|URL (?:共有|でも渡)/;
  const bad = [];
  for (const [f, src, cut] of [                      // 段落 = 文書は空の行で、画面は <p> で区切る
    ["README.md", readmeSrc, /\n[ \t]*\n/],
    ["docs/RESPONSIBLE_ANALYSIS.md", policySrc, /\n[ \t]*\n/],
    ["rpdx/app/index.template.html", tpl, /<\/?p\b[^>]*>/],
  ]) for (const para of src.split(cut)) {
    if (BY_URL.test(para) && !REACH.test(para)) bad.push(`${f}: ${para.split("\n").find((l) => BY_URL.test(l)).trim().slice(0, 70)}`);
  }
  assert.deepEqual(bad, [], `この段落に、サーバーへ届くことを書く ${bad.length} 件:\n  ${bad.join("\n  ")}`);
  const pk = policySrc.split(/^## /m).find((s) => s.startsWith("6. ")) || "";
  assert.ok(REACH.test(pk), "RESPONSIBLE_ANALYSIS の §6 に、サーバーへ届くことを書く");
});

/* ---------------------------------------------------------------------------
   読み込みを断ったときの画面の動きを、ブラウザーを使わずに固定する（SEC-01）。
   ui.mjs は画面の中でしか動かないので、必要な定義だけを取り出して評価する。
   --------------------------------------------------------------------------- */
const UI_SRC = srcOf("ui.mjs");
// 画面層（ui.mjs の外側の関数の中・2 字下げ）の const 定義を、次の同じ深さの文の手前まで取り出す
const topDef = (name) => {
  const m = new RegExp(`\\n  const ${name} = `).exec(UI_SRC);
  assert.ok(m, `ui.mjs に ${name} の定義がある`);
  const rest = UI_SRC.slice(m.index + 1);
  const end = rest.slice(1).search(/\n  [^\s}\])]/);
  return end < 0 ? rest : rest.slice(0, end + 1);
};

test("画面層: 控えを消す関数は clearCaches を持つ部品をすべて回し、試合の差し替えと名簿の編集もそれを通る", () => {
  // 部品の控えは、試合の番号・ID・世界の番号で引く（E.cacheKey）。試合の差し替えと名簿の編集のたびに全部消す決まりなので、あとから足した部品も漏れずに回ることを見る
  const drop = new Function("R", `${topDef("dropEngineCaches")}\nreturn dropEngineCaches;`);
  const called = [];
  const R = {};
  for (const k of Object.keys(RPDX)) {
    const v = RPDX[k];
    R[k] = v && typeof v.clearCaches === "function" ? { clearCaches: () => called.push(k) } : v;
  }
  R.addedLater = { clearCaches: () => called.push("addedLater") };   // あとから足した部品も回る
  drop(R)();
  const want = Object.keys(R).filter((k) => R[k] && typeof R[k].clearCaches === "function").sort();
  assert.deepEqual([...called].sort(), want, "clearCaches を持つ部品を 1 回ずつ回す");
  for (const k of ["engine", "danger", "psy", "physio", "opponent", "duel", "tactics"]) assert.ok(want.includes(k), `${k} は控えを持つ部品`);
  for (const fn of ["setMatch", "commitRosterEdit"]) {
    const body = topDef(fn);
    assert.match(body, /\bdropEngineCaches\(\)/, `${fn} は控えを消す関数を通る`);
    assert.doesNotMatch(body, /\b[A-Z][A-Za-z]*\.clearCaches\(/, `${fn} は部品を 1 つずつ消さない`);
  }
});

test("画面層: 読み込めなかった保存の箱は、対になっていない文字があるときだけ、書き出すと置き換わることを足す", () => {
  const LOSS = "一部の文字は置き換わります";
  const code = `${topDef("wellFormed")}\n${topDef("holdText")}\n({ wellFormed, holdText })`;
  const ref = (s) => { try { encodeURIComponent(s); return true; } catch { return false; } };   // 対になっていない文字で例外になる
  const cases = ['{"a":"x"', "日本 & <b>", "\uD83D\uDE00", "a\uD800b", "\uDE00x", "x\uD83D", "\uDE00\uD83D", "\uD83D\uDE00\uDE00"];
  assert.ok(cases.some(ref) && !cases.every(ref), "見本に両方の形がある");
  // isWellFormed がある環境ではそれを使い、無い環境では自前の判定で同じ結果になる
  for (const api of [true, false]) {
    const ctx = vm.createContext({ ref, used: { n: 0 } });
    vm.runInContext(api ? "String.prototype.isWellFormed = function () { used.n++; return ref(String(this)); }" : "delete String.prototype.isWellFormed", ctx);
    const { wellFormed, holdText } = vm.runInContext(code, ctx);
    for (const raw of cases) {
      const ok = ref(raw);
      assert.equal(wellFormed(raw), ok, `${api ? "API" : "自前"}: ${JSON.stringify(raw)}`);
      const t = holdText("理由", "選んでください", raw);
      assert.equal(t.includes(LOSS), !ok, `${api ? "API" : "自前"}: ${JSON.stringify(raw)}`);
      if (ok) assert.equal(t, "理由。選んでください");
    }
    assert.equal(vm.runInContext("used.n", ctx) > 0, api, api ? "isWellFormed を使う" : "無いときは自前で判定する");
  }
  assert.match(topDef("showHold"), /putText\(msg, holdText\(why, note, raw\), "holdmsg"\)/, "箱の文はこの関数で作る");
});

test("画面層: 名前の 2 つの欄に長さの制限（maxlength）を付けない（長さは入口の確認だけが決める）", () => {
  const tpl = readFileSync(join(appDir, "index.template.html"), "utf8");
  for (const id of ["redName", "edName"]) {
    const tags = [UI_SRC, tpl].flatMap((src) => [...src.matchAll(new RegExp(`<input\\b[^>]*\\bid="${id}"[^>]*>`, "g"))].map((m) => m[0]));
    assert.equal(tags.length, 1, `#${id} の欄が 1 つある`);
    assert.doesNotMatch(tags[0], /maxlength/i, `#${id}`);
  }
  assert.doesNotMatch(UI_SRC, /maxLength/, "あとから長さの制限を付けない");
});

/* ---------------------------------------------------------------------------
   知らせ（toast）の決まりを、ブラウザーを使わずに固定する。
   定義を取り出し、要素と時計だけを持つ偽の document で動かす。
   --------------------------------------------------------------------------- */
const toastBench = () => {
  const timers = new Map();
  let seq = 0;
  const el = (tag) => {
    const e = { tag, className: "", hidden: false, textContent: "", style: {}, attrs: {}, children: [], parent: null, site: null };
    e.append = (...xs) => { for (const x of xs) { x.parent = e; e.children.push(x); } };
    e.appendChild = (x) => { e.append(x); return x; };
    e.remove = () => { if (e.parent) { e.parent.children.splice(e.parent.children.indexOf(e), 1); e.parent = null; } };
    e.setAttribute = (k, v) => { e.attrs[k] = String(v); };
    return e;
  };
  const box = el("div");
  const env = {
    document: { createElement: el },
    $: (s) => (s === "#toasts" ? box : null),
    putText: (e, s, site) => { e.textContent = s == null ? "" : String(s); e.site = site; },
    setTimeout: (f, ms) => { timers.set(++seq, { f, ms }); return seq; },
    clearTimeout: (id) => { timers.delete(id); },
  };
  const names = ["TOAST_KINDS", "TOAST_MAX", "toastsShown", "toastDrop", "toastArm", "toast"];
  const toast = new Function(...Object.keys(env), `${names.map(topDef).join("\n")}\nreturn toast;`)(...Object.values(env));
  // 見えている文（隠した要素は除く）
  const seen = (e) => (e.hidden ? "" : e.textContent + e.children.map(seen).join(""));
  const shown = () => box.children.map(seen);
  const parts = (d) => {
    const all = [];
    const walk = (e) => { all.push(e); e.children.forEach(walk); };
    walk(d);
    return { msg: all.find((e) => e.site === "toast"), count: all.find((e) => e.className === "tcount") };
  };
  const pending = () => [...timers.values()].map((t) => t.ms).sort((a, b) => a - b);
  return { toast, box, timers, shown, parts, pending };
};

test("画面層: 同じ文の知らせはまとめて時間を延ばし、回数を添えるのはエラーだけにする", () => {
  {
    const b = toastBench();
    for (let i = 0; i < 3; i++) b.toast("背番号が重複しています", "error");
    assert.equal(b.box.children.length, 1, "エラーは 1 件にまとまる");
    const { msg, count } = b.parts(b.box.children[0]);
    assert.equal(msg.textContent, "背番号が重複しています", "文は文字として書く");
    assert.ok(count.parent === msg.parent && msg.parent.className === "tbody", "回数の印は文と同じ流れに置く（狭い幅で文を押しつぶさない）");
    assert.equal(count.hidden, false);
    assert.equal(count.textContent, "（3 回目）", "エラーには回数を添える");
    assert.deepEqual(b.shown(), ["背番号が重複しています（3 回目）"]);
    assert.equal(b.box.children[0].attrs.role, "alert", "エラーは読み上げる");
    assert.deepEqual(b.pending(), [10000], "時計は 1 つだけで、延ばすたびに掛け直す");
  }
  // 試合の出来事の文は、同じ文を続けて通っても回数を付けない（「警告…2 回目」は退場、「GOAL…2 回目」は 2 点目と読めるため）
  for (const [text, kind] of [["警告 12' 佐野海舟", "amber"], ["GOAL 29' 佐野海舟 — 先制", "blue"], ["GOAL 10' 日本", "gold"], ["前半終了", "info"]]) {
    const b = toastBench();
    b.toast(text, kind);
    const first = [...b.timers.keys()];
    b.toast(text, kind);
    b.toast(text, kind);
    assert.equal(b.box.children.length, 1, `${text}: 1 件にまとまる`);
    const { count } = b.parts(b.box.children[0]);
    assert.ok(count.hidden && count.textContent === "", `${text}: 回数を付けない`);
    assert.deepEqual(b.shown(), [text], `${text}: 文はそのまま`);
    assert.equal(b.box.children[0].attrs.role, undefined, `${text}: 読み上げの印を付けない`);
    assert.ok(first.every((id) => !b.timers.has(id)), `${text}: 最初の時計は外す`);
    assert.deepEqual(b.pending(), [3800], `${text}: 時間を延ばす`);
  }
  // 文が同じでも種類が違えば別の知らせ
  const b = toastBench();
  b.toast("同じ文", "error");
  b.toast("同じ文", "info");
  assert.equal(b.box.children.length, 2);
});

test("画面層: 知らせは 3 件までで、超えたらエラーでない古いものから消す（全部エラーなら古いエラー）", () => {
  {
    const b = toastBench();
    b.toast("E1", "error"); b.toast("A", "info"); b.toast("B", "amber");
    b.toast("C", "blue");
    assert.deepEqual(b.shown(), ["E1", "B", "C"], "4 件目では、エラーでないいちばん古いものが消える");
    b.toast("D", "gold");
    assert.deepEqual(b.shown(), ["E1", "C", "D"], "エラーは、ふつうの知らせが続いても残る");
    assert.equal(b.pending().filter((ms) => ms === 10000).length, 1, "エラーの時計は残る");
  }
  {
    const b = toastBench();
    b.toast("A", "info"); b.toast("E1", "error"); b.toast("E2", "error");
    b.toast("E3", "error");
    assert.deepEqual(b.shown(), ["E1", "E2", "E3"], "エラーでないものが 1 つでもあれば、それを消す");
  }
  {
    const b = toastBench();
    for (const s of ["E1", "E2", "E3", "E4"]) b.toast(s, "error");
    assert.deepEqual(b.shown(), ["E2", "E3", "E4"], "全部エラーなら、いちばん古いエラーを消す");
    assert.deepEqual(b.pending(), [10000, 10000, 10000], "消した知らせの時計も外す");
  }
});

// ---- app.css の「どの大きさで、どの値が効くか」（ブラウザーを使わない計算） ----
// 規則を、出てくる順に並べる。@media は条件を付けて中へ入る（入れ子も）
const readCss = () => readFileSync(join(appDir, "app.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const cssRules = (css) => {
  const rules = [];
  const walk = (s, media) => {
    let i = 0;
    for (;;) {
      const open = s.indexOf("{", i);
      if (open < 0) break;
      let depth = 1, j = open + 1;
      for (; j < s.length && depth; j++) depth += s[j] === "{" ? 1 : s[j] === "}" ? -1 : 0;
      const head = s.slice(i, open).split(";").pop().trim();
      const inner = s.slice(open + 1, j - 1);
      if (head.startsWith("@media")) walk(inner, [...media, head]);
      else if (!head.startsWith("@")) rules.push({ media, sels: head.split(",").map((x) => x.trim()), body: inner });
      i = j;
    }
  };
  walk(css, []);
  return rules;
};
// 条件を読む。「,」= どれか、「and」= 全部。知らない条件は、当たることにせずに落とす
const fits = (q, { w, h, coarse = true }) => q.replace(/^@media\s*/, "").split(",").some((one) => one.trim().split(/\s+and\s+/).every((c) => {
  const m = /^\((max|min)-(width|height):\s*(\d+)px\)$/.exec(c);
  if (m) { const v = m[2] === "width" ? w : h; return m[1] === "max" ? v <= +m[3] : v >= +m[3]; }
  if (c === "(pointer: coarse)" || c === "(hover: none)") return coarse;
  if (c === "(prefers-reduced-motion: reduce)") return false;
  throw new Error(`読めない @media の条件: ${c}`);
}));
// 効く値。el = { id, cls }・body = body に付いた印・insp = 選手の欄が、edit = 編集の帯が開いているか。知らない印は、当たることにせずに落とす。
// 強さ（id・クラス・要素の数）→ 出てくる順、で決める
const cssValue = (rules, el, prop, env, { body = [], insp = false, edit = false } = {}) => {
  let best = null;
  for (const r of rules) {
    const vals = r.body.split(";").map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]).filter(([k]) => k === prop);
    if (!vals.length || !r.media.every((q) => fits(q, env))) continue;
    for (const sel of r.sels) {
      const parts = sel.split(/\s+/), last = parts.pop();
      if (parts.length > 1 || last.includes(":")) continue;
      if (parts.length) {
        const t = parts[0];
        if (!t.startsWith("body")) continue;
        const open = { "#inspector.open": insp, "#editBar.open": edit };
        const has = [...t.matchAll(/:has\(([^)]*)\)/g)].map((m) => m[1]), not = [...t.matchAll(/:not\(\.([\w-]+)\)/g)].map((m) => m[1]);
        const rest = t.replace(/:has\([^)]*\)/g, "").replace(/:not\(\.[\w-]+\)/g, "");
        if (rest.includes(":") || has.some((x) => !(x in open))) throw new Error(`読めない印: ${t}`);
        if (!has.every((x) => open[x]) || not.some((x) => body.includes(x))) continue;
        if (![...rest.matchAll(/\.([\w-]+)/g)].every((m) => body.includes(m[1]))) continue;
      }
      const ids = [...last.matchAll(/#([\w-]+)/g)].map((m) => m[1]), cls = [...last.matchAll(/\.([\w-]+)/g)].map((m) => m[1]);
      if (!ids.length && !cls.length) continue;
      if (!ids.every((x) => x === el.id) || !cls.every((x) => (el.cls || []).includes(x))) continue;
      const v = vals[vals.length - 1][1], n = (re) => (sel.match(re) || []).length;
      const power = [/!important/.test(v) ? 1 : 0, n(/#/g), n(/\./g), parts.length];
      const cmp = best ? power.map((x, i) => x - best.power[i]).find((d) => d) || 0 : 0;
      if (cmp >= 0) best = { power, v: v.replace(/\s*!important/, "") };
    }
  }
  return best && best.v;
};
const PHONE = "@media (max-width: 860px), (max-height: 460px) and (pointer: coarse)";
const LAND = "@media (min-width: 561px) and (max-height: 460px) and (pointer: coarse)";
const LAND_SIZES = [[667, 375], [844, 390], [874, 402], [932, 430], [956, 440], [844, 330], [667, 320]];

test("画面層: スマホの並びでは、知らせをインスペクタより前に出す", () => {
  const rules = cssRules(readCss());
  const zAt = (id, env) => { const v = cssValue(rules, { id }, "z-index", env); return v === null ? null : +v; };
  assert.ok(rules.some((r) => r.media.includes(PHONE) && r.sels.includes("#inspector")), "スマホの並びでインスペクタを下に広げる規則がある");
  for (const [w, h] of [[390, 844], [560, 800], [860, 800], ...LAND_SIZES]) {
    const t = zAt("toasts", { w, h }), ins = zAt("inspector", { w, h });
    assert.ok(Number.isInteger(t) && Number.isInteger(ins), `${w}×${h}: 両方に z-index がある`);
    assert.ok(t > ins, `${w}×${h}: 知らせ ${t} > インスペクタ ${ins}`);
  }
});

test("#297 横向き: 条件の字は 1 種類ずつで、横向きのまとまりは 1 つ・ファイルのいちばん後ろ・端の余白を読む", () => {
  const css = readCss();
  const heads = [...css.matchAll(/@media[^{]*/g)].map((m) => m[0].trim());
  assert.equal(heads.filter((q) => q === PHONE).length, 1, "スマホの並びの条件は 1 つ");
  assert.equal(heads.filter((q) => q === LAND).length, 1, "横向きのまとまりは 1 つ");
  assert.equal(heads[heads.length - 1], LAND, "横向きのまとまりがいちばん後ろの @media");
  const rules = cssRules(css);
  assert.deepEqual(rules[rules.length - 1].media, [LAND], "横向きのまとまりのあとに、ほかの規則が無い");
  const land = rules.filter((r) => r.media.includes(LAND)).map((r) => r.body).join(";");
  for (const [k, side] of [["L", "left"], ["R", "right"], ["B", "bottom"]]) {
    assert.equal(land.split(`--sa${k}: env(safe-area-inset-${side}, 0px)`).length - 1, 1, `--sa${k} は端の余白から取る`);
    assert.equal(css.split(`--sa${k}:`).length - 1, 2, `--sa${k} を決めるのは :root の 0px と、横向きの 2 か所だけ`);
    assert.ok(rules.some((r) => !r.media.length && r.sels.includes(":root") && r.body.includes(`--sa${k}: 0px`)), `--sa${k} は、ふだん 0px`);
  }
  assert.match(readFileSync(join(appDir, "index.template.html"), "utf8"), /<meta name="viewport" content="[^"]*viewport-fit=cover[^"]*">/);
});

test("#297 横向き: 縦の画面・パソコン・タブレットでは、足した決まりが 1 つも当たらない", () => {
  // 前の形 = 横向きのまとまりと、2 つの条件に足した「低い高さと指」を外した物。当たる規則の並びが同じなら、効く値も同じ
  const css = readCss();
  const add = ", (max-height: 460px) and (pointer: coarse)";
  assert.equal(css.split(add).length - 1, 2, "足した条件は 2 つ");
  const was = css.split(add).join("");
  const land = [...css.matchAll(/@media[^{]*/g)].pop()[0].trim();   // いちばん後ろのまとまり（字が違っていても外す）
  const hit = (src, env, skip = "") => cssRules(src).filter((r) => !r.media.includes(skip) && r.media.every((q) => fits(q, env))).map((r) => `${r.sels.join(",")}{${r.body}}`);
  for (const [w, h, coarse] of [[390, 844, true], [360, 800, true], [1280, 800, false], [1024, 768, true], [1280, 440, false], [560, 400, true], [932, 461, true], [861, 461, true], [901, 461, true]])
    assert.deepEqual(hit(css, { w, h, coarse }), hit(was, { w, h, coarse }, land), `${w}×${h}・${coarse ? "指" : "マウス"}: 直す前と同じ`);
  for (const [w, h] of [...LAND_SIZES, [561, 400], [860, 430], [861, 430], [900, 430], [901, 430], [861, 460]]) {
    assert.ok(fits(PHONE, { w, h }) && fits(LAND, { w, h }), `${w}×${h}: スマホの並びと横向きの両方が当たる`);
    assert.equal(cssValue(cssRules(css), { id: "statusband" }, "display", { w, h }), "none", `${w}×${h}: 状態の帯を出さない`);
    assert.equal(cssValue(cssRules(css), { id: "tlCanvas" }, "height", { w, h }), "60px", `${w}×${h}: 時間軸を低くする`);
  }
});

test("#297 横向き: ⚙ 📈・ライブの帯・PK 戦の画面の、効く値", () => {
  const rules = cssRules(readCss());
  const tall = { w: 390, h: 844 }, desk = { w: 1280, h: 800, coarse: false };
  for (const [w, h] of LAND_SIZES) {
    const env = { w, h }, v = (id, prop, st) => cssValue(rules, { id }, prop, env, st), at = `${w}×${h}`;
    for (const id of ["viewToggle", "tlToggle"]) {
      assert.equal(v(id, "display"), "flex", `${at} ${id}: ふだんは出る`);
      assert.equal(v(id, "display", { insp: true }), "none", `${at} ${id}: 選手の欄が開いている間は出ない`);
      assert.equal(v(id, "display", { body: ["live-on"] }), "flex", `${at} ${id}: ライブの間は出る`);
      assert.equal(v(id, "top", { body: ["live-on"] }), "60px", `${at} ${id}: ライブの間の上の端`);
      assert.equal(v(id, "top", { body: ["live-on"], insp: true }), "60px", `${at} ${id}: 両方が付いた形でも`);
      assert.equal(v(id, "bottom", { body: ["live-on"] }), "auto");
    }
    assert.equal(v("liveBar", "width"), "auto", `${at}: ライブの帯は左右いっぱい`);
    assert.match(v("liveBar", "max-height"), /^calc\(62vh - var\(--saB\)\)$/);
    assert.equal(v("speedGrp", "flex"), "0 0 auto", `${at}: 速さの 5 つを縮ませない（切れたボタンは、指で送れない）`);
    assert.equal(v("tlLegend", "flex"), "1 0 210px", `${at}: 凡例は残りの幅に置き、入らない分は横に送る`);
    assert.deepEqual([v("curveStatus", "order"), v("curveStatus", "flex")], ["1", "0 0 auto"], `${at}: 知らせの字は、凡例の後ろに 1 行で置く（細ると縦に並び、線が切れる）`);
    assert.deepEqual([v("tlLegend", "display"), v("tlLegend", "grid-auto-flow")], ["grid", "column"], `${at}: 凡例の左の列に 2 チームを並べる`);
    assert.equal(v("tlLegend", "grid-template-rows"), "auto auto", `${at}: 凡例は 2 段に固定する`);
    const pk = { body: ["pk-mode"] };
    assert.equal(v("pkScore", "font-size", pk), "11px", `${at}: PK 戦の点数の字（長いチーム名でも、頭の段を高くしない）`);
    for (const [prop, want] of [["width", "auto"], ["transform", "none"], ["top", "56px"], ["max-height", "none"]])
      assert.equal(v("liveBar", prop, pk), want, `${at} PK 戦の ${prop}`);
    assert.match(v("liveBar", "left", pk), /8px/); assert.match(v("liveBar", "right", pk), /8px/);
    assert.equal(v("liveTeams", "display", pk), "none", `${at}: PK 戦では、チームの段を出さない（格子の高さが足りなくなる）`);
    assert.equal(v("liveTeams", "display"), "flex", `${at}: ふだんは、チームの段が出る`);
    assert.deepEqual([v("liveState", "max-width", pk), v("liveState", "max-width"), cssValue(rules, { id: "liveState" }, "max-width", tall, pk), cssValue(rules, { id: "liveState" }, "max-width", desk, pk)], ["19em", null, null, null], `${at}: PK 戦の長い知らせは、横向きだけ「…」で切る`);
    const c = (cls, prop, st) => cssValue(rules, { cls: [cls] }, prop, env, st);
    assert.deepEqual(["pk-cols", "pk-pre", "pk-main"].map((x) => c(x, "display", pk)), ["grid", "block", "flex"], `${at}: PK 戦は列に並べる`);
    assert.deepEqual(["pk-cols", "pk-pre", "pk-main"].map((x) => c(x, "display")), ["contents", "contents", "contents"], `${at}: 試合中の PK は、いまの並び`);
  }
  for (const env of [tall, desk]) for (const st of [{}, { body: ["pk-mode"] }])
    for (const cls of ["pk-cols", "pk-pre", "pk-main"]) assert.equal(cssValue(rules, { cls: [cls] }, "display", env, st), "contents", `${env.w}: 入れ物は、無いのと同じ`);
  for (const env of [tall, desk]) assert.equal(cssValue(rules, { id: "liveTeams" }, "display", env, { body: ["pk-mode"] }), "flex", `${env.w}: PK 戦でも、チームの段はそのまま`);
  for (const env of [tall, desk]) for (const id of ["speedGrp", "tlLegend"]) assert.equal(cssValue(rules, { id }, "flex", env), null, `${env.w} ${id}: 横向きの決まりは当たらない`);
  for (const env of [tall, desk]) {
    const v = (el, prop) => cssValue(rules, el, prop, env), lg = { id: "tlLegend", cls: ["legend-line"] };
    assert.deepEqual([v({ id: "curveStatus" }, "order"), v({ id: "curveStatus" }, "flex"), v(lg, "display"), v(lg, "grid-auto-flow")], [null, null, "flex", null], `${env.w}: 知らせの字と凡例は、いまの並びのまま`);
  }
  for (const id of ["viewToggle", "tlToggle"]) {
    assert.equal(cssValue(rules, { id }, "top", tall, { body: ["live-on"] }), "96px", `縦 ${id}: 96px のまま`);
    assert.equal(cssValue(rules, { id }, "display", tall, { insp: true }), "flex", `縦 ${id}: 隠さない`);
  }
  assert.equal(cssValue(rules, { id: "liveBar" }, "width", desk, { body: ["pk-mode"] }), "min(560px, 92vw)");
  for (const env of [tall, desk, { w: 320, h: 568 }, ...LAND_SIZES.map(([w, h]) => ({ w, h }))]) for (const body of [[], ["live-on"], ["live-on", "pk-mode"]]) assert.deepEqual(["flex", "flex-shrink", "flex-basis"].map((p) => cssValue(rules, { id: "liveLog", cls: ["hint"] }, p, env, { body })), ["none", null, null], `${env.w}×${env.h} ${body}: 知らせを縮ませない（帯がいっぱいのとき、2 行目からが箱の外へ出て、見える所まで送れない）`);
});

test("#297 横向き: 編集の間だけ得点板を出さず、編集の帯は左右の ≡ ◫ を避ける", () => {
  const rules = cssRules(readCss());
  const board = (env, st) => cssValue(rules, { id: "scoreboard" }, "display", env, st);
  for (const [w, h] of LAND_SIZES) {
    const env = { w, h }, at = `${w}×${h}`;
    assert.equal(board(env, { edit: true }), "none", `${at}: 編集の間は出さない（ボタンに重なる）`);
    assert.equal(board(env), "flex", `${at}: ふだんは出る`);
    assert.equal(board(env, { edit: true, body: ["pk-mode"] }), "flex", `${at}: 編集のまま PK 戦を開いたら出る`);
    // 幅 667 以上ではボタンが真ん中に寄っていて、余白を外しても画面では落ちない。ここで値を見る
    assert.equal(cssValue(rules, { id: "editBar" }, "padding", env), "3px 60px", `${at}: 左右の ≡ ◫ の分を空ける`);
  }
  for (const env of [{ w: 390, h: 844 }, { w: 1280, h: 800, coarse: false }])
    assert.equal(board(env, { edit: true }), "flex", `${env.w}: 縦とパソコンでは、編集の間も出る`);
  assert.throws(() => cssValue(cssRules("body:has(#nai.open) #x { top: 0 }"), { id: "x" }, "top", { w: 390, h: 844 }), /読めない印/);
});

test("#297 横向き: 端に付く物は全部、余白の分だけ内へ入る", () => {
  const rules = cssRules(readCss());
  const sa = { L: 62, R: 62, B: 21 };
  const num = (v, env, on) => {
    assert.ok(typeof v === "string", "値がある");
    const s = v.replace(/var\(--sa([LRB])\)/g, (_, k) => (on ? sa[k] : 0)).replace(/(\d+(?:\.\d+)?)vh/g, (_, n) => (n * env.h) / 100).replace(/px|calc/g, "");
    assert.match(s, /^[\d\s.()+-]+$/, `数にできる: ${v}`);
    return new Function(`return ${s}`)();
  };
  const dock = { cls: ["dock"] };
  const EDGE = [
    [{ id: "toggleL" }, { left: 12 }], [{ id: "toggleR" }, { right: 12 }],
    [{ id: "tlToggle" }, { left: 8, bottom: 8 }], [{ id: "viewToggle" }, { right: 8, bottom: 8 }],
    [{ id: "dockL", ...dock }, { left: 8, bottom: 8 }], [{ id: "dockR", ...dock }, { right: 8, bottom: 8 }],
    [{ id: "timelineWrap" }, { left: 8, right: 8, bottom: 8 }], [{ id: "viewbar" }, { left: 8, right: 8, bottom: 56 }],
    [{ id: "inspector" }, { left: 8, right: 8, bottom: 8 }], [{ id: "liveBar" }, { left: 8, right: 8, bottom: 8 }],
    [{ id: "liveBar" }, { left: 8, right: 8, bottom: 8 }, { body: ["pk-mode"] }],
    [{ id: "editBar" }, { "margin-left": 0, "margin-right": 0 }],
    [{ cls: ["modal-back"] }, { "padding-left": 16, "padding-right": 16 }],
  ];
  for (const [w, h] of LAND_SIZES) for (const [el, sides, st] of EDGE) for (const [prop, base] of Object.entries(sides)) {
    const env = { w, h }, v = cssValue(rules, el, prop, env, st), name = `${w}×${h} ${el.id || el.cls} ${prop}`;
    assert.equal(num(v, env, false), base, `${name}: 余白が無ければ、いまと同じ場所`);
    assert.equal(num(v, env, true), base + sa[/left/.test(prop) ? "L" : /right/.test(prop) ? "R" : "B"], `${name}: 余白の分だけ内へ`);
  }
  const env = { w: 874, h: 402 };
  const pad = cssValue(rules, { cls: ["modal-back"] }, "padding-bottom", env);
  assert.ok(Math.abs(num(pad, env, true) - num(pad, env, false) - sa.B) < 1e-9, "窓の下の端");
  // 閉じた引き出しは、内へ入った分も外へ送る（送らないと、端が余白の所に見える）
  assert.equal(cssValue(rules, { id: "dockL", ...dock }, "transform", env), "translateX(calc(-100% - 12px - var(--saL)))");
  assert.equal(cssValue(rules, { id: "dockR", ...dock }, "transform", env), "translateX(calc(100% + 12px + var(--saR)))");
  // ライブの帯は、下の余白の分だけ低くして、上の端を動かさない
  const top = (on) => env.h - num(cssValue(rules, { id: "liveBar" }, "bottom", env), env, on) - num(cssValue(rules, { id: "liveBar" }, "max-height", env), env, on);
  assert.ok(Math.abs(top(true) - top(false)) < 1e-9, "ライブの帯の上の端は同じ");
});

test("画面層: 試合の出来事の知らせは、label の無い出来事でも種類と時刻で組み立てる（label があれば今までと同じ文）", () => {
  const E = RPDX.engine;
  const App = { match: null };
  const KINDS = new Function(`${topDef("TOAST_KINDS")}\nreturn TOAST_KINDS;`)();
  const { eventNote, teamKind } = new Function("App", "E",
    `${["teamOrder", "teamKind", "eventNote"].map(topDef).join("\n")}\nreturn { eventNote, teamKind };`)(App, E);
  // 前の組み立て（label が文字のときの文と種類）
  const before = (ev) => {
    if (ev.type === "goal") return { text: `GOAL ${ev.min || ""} ${ev.label.replace(/^GOAL(〔SIM〕)? /, "")}`, kind: ev.sim ? "gold" : teamKind(ev.team) };
    if (ev.type === "yellow") return { text: `警告 ${ev.min || ""} ${ev.label.replace("警告 ", "")}`, kind: "amber" };
    if (ev.type === "red") return { text: `退場 ${ev.min || ""} ${ev.label.replace(/^退場 /, "")}`, kind: "red" };
    if (ev.type === "save") return { text: ev.label, kind: "blue" };
    if (ev.type === "penalty") return { text: `PK ${ev.min || ""} ${ev.scored ? "成功" : "失敗"}${ev.label ? " " + ev.label : ""}`, kind: ev.scored ? teamKind(ev.team) : "blue" };
    if (ev.type === "halftime" || ev.type === "fulltime") return { text: ev.label, kind: "info" };
    return null;
  };
  const WORD = { goal: "GOAL", yellow: "警告", red: "退場", save: "セーブ", penalty: "PK", halftime: "区切り", fulltime: "試合終了" };
  const seenTypes = new Set();
  let withLabel = 0, without = 0;
  for (const m of Object.values(RPDX.data.MATCHES)) {
    App.match = m;
    const [kA, kB] = Object.keys(m.teams);
    const extra = [
      { t: 600, type: "goal", team: kA, sim: true, label: `GOAL〔SIM〕 ${m.teams[kA].name}`, min: "10'" },
      { t: 900, type: "penalty", team: kA, scored: true, label: "#9", min: "15'" },
      { t: 960, type: "penalty", team: kB, scored: false, min: "16'" },
      { t: 1200, type: "save", team: kB, label: "セーブ GK" },
    ];
    for (const ev of [...m.events, ...extra]) {
      const was = before(ev);
      const note = eventNote(ev);
      if (!was) { assert.equal(note, null, `${ev.type}: 知らせを出さない種類`); continue; }
      seenTypes.add(ev.type);
      if (typeof ev.label === "string" && ev.label !== "") {
        assert.deepEqual(note, was, `label がある: ${ev.type} ${ev.label}`);
        withLabel++;
      }
      // label を外す・文字でない値にする・時刻の欄を外す・知らないチームにする
      for (const label of [undefined, null, 5, ""]) for (const min of [ev.min, undefined]) for (const team of [ev.team, undefined, "ZZZ"]) {
        const e = { ...ev, min, team };
        if (label === undefined) delete e.label; else e.label = label;
        let n;
        assert.doesNotThrow(() => { n = eventNote(e); }, `${ev.type} label=${String(label)}`);
        const when = min || E.clockAt(m, ev.t).disp;
        const name = team && Object.hasOwn(m.teams, team) ? m.teams[team].name : "";
        assert.ok(n.text.startsWith(`${WORD[ev.type]} `), `${ev.type}: 種類が出る: ${n.text}`);
        assert.ok(n.text.includes(when), `${ev.type}: 時刻が出る: ${n.text}`);
        if (name) assert.ok(n.text.includes(name), `${ev.type}: チーム名が出る: ${n.text}`);
        assert.doesNotMatch(n.text, /undefined|null|NaN|\[object|ZZZ/, `${ev.type}: ${n.text}`);
        assert.ok(KINDS.includes(n.kind), `${ev.type}: 種類 ${n.kind}`);
        without++;
      }
    }
  }
  assert.deepEqual([...seenTypes].sort(), Object.keys(WORD).sort(), "7 つの種類（区切りは 2 つ）をすべて通る");
  assert.ok(withLabel > 30 && without > 300, `数: label あり ${withLabel}・なし ${without}`);
  // 再生中の組み立てはこの関数を通し、文は知らせ（文字として書く）で出す
  const body = topDef("checkCrossings");
  assert.match(body, /const note = eventNote\(ev\);\s*if \(note\) toast\(note\.text, note\.kind\);/);
  assert.doesNotMatch(body, /\.label\b/, "出来事の label を直に読まない");
  assert.doesNotMatch(topDef("eventNote"), /putMarkup|innerHTML|markup`/, "文は文字だけ");
});
