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

test("画面層: 幅 860px 以下では、知らせをインスペクタより前に出す", () => {
  const css = readFileSync(join(appDir, "app.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // 規則を出てくる順に並べる。@media は条件を付けて中へ入る（入れ子も）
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
  // 幅の条件だけを見る（高さ・指先などの条件は、当たるものとして数える）
  const fits = (q, w) => [...q.matchAll(/\((max|min)-width:\s*(\d+)px\)/g)].every(([, k, n]) => (k === "max" ? w <= +n : w >= +n));
  const zAt = (id, w) => {
    let z = null;
    for (const r of rules) {
      if (!r.sels.includes(id) || !r.media.every((q) => fits(q, w))) continue;
      const m = /(?:^|;)\s*z-index\s*:\s*(-?\d+)/.exec(r.body);
      if (m) z = +m[1];
    }
    return z;
  };
  assert.ok(rules.some((r) => r.media.some((q) => /\(max-width:\s*860px\)/.test(q)) && r.sels.includes("#inspector")), "860px 以下でインスペクタを下に広げる規則がある");
  for (const w of [390, 560, 860]) {
    const t = zAt("#toasts", w), ins = zAt("#inspector", w);
    assert.ok(Number.isInteger(t) && Number.isInteger(ins), `${w}px: 両方に z-index がある`);
    assert.ok(t > ins, `${w}px: 知らせ ${t} > インスペクタ ${ins}`);
  }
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
