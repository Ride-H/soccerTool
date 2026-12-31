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

// #278: 画面の説明の字が、いまの動きと合わない古い言い方に戻らないことと、直した字が在ることを見る。
// 比べ方: 空白と改行を詰め、<b> の印を外す。試合ごとに替わる文は uimodes.test.mjs が、危険度の文の中身は danger.test.mjs が見る
test("#278 画面の説明: 古い言い方が無く、直した字が在る", () => {
  const pack = (s) => s.replace(/<\/?b>/g, "").replace(/\s+/g, "");
  const raw = { ui: srcOf("ui.mjs"), html: readFileSync(join(appDir, "index.template.html"), "utf8") };
  const src = { ui: pack(raw.ui), html: pack(raw.html) };
  const old = ["構成的に保証", "完全に同一", "常に同じ", "常時11人", "全通過", "実試合水準", "3.4本", "機械検証済み", "検証済み実データ", "照合済",
    "推定属性に非依存", "依存を排除", "3得点すべてが直前に", "決定機セーブも", "累積ボール支配率", "30秒前警報", "直前ピーク"];
  assert.deepEqual(old.filter((w) => src.ui.includes(w) || src.html.includes(w)), [], "古い言い方が戻っている");
  const now = [
    ["ui", "選手の速さは、9.9m/s を超えないように作っています。ただし、攻守の勢いが変わるとき・寄せる選手が入れ替わるとき・交代の前後などで、超えることが在ります。"],
    // 見る順で場面がずれること（#223）を直したら、この 1 行は、その直しの字に替える
    ["ui", "同じ試合・同じ仮定なら、ほぼ同じ場面になります。先に見た時刻によって、選手や球の場所がずれることが在ります。"],
    ["ui", "すべて乱数なし — 同じ版・同じ計算のしかた（pace反映／幾何のみ）なら、同じシナリオは同じ結末になります。"],
    ["ui", "同じ版・同じ計算のしかたなら、同じシナリオは同じ結果になります。判定は"],
    ["ui", "仮定で足す交代の決まり（5人・3窓。延長のある試合は 6人・4窓。HT非カウント・再入場禁止・GK同士）は、バリデータ層が確かめます。ライブで記録した交代は、確かめずにそのまま入ります。ピッチの人数は、1 チーム 11 人です。10 人になるのは、仮定で入れた退場、交代の枠を使い切ったあとの負傷、収録した決勝の退場のときです。ライブで記録した退場では、いまは減りません。"],
    ["ui", "支配率が高いチームほど、長く続けて保持しやすくなります。"],
    ["ui", "自動の試験で、背番号・先発・交代の決まり・時計・選手の速さ・同じ結果になることなどを見ています。見ているのは、決めた時刻と場面だけです。約束のうち、守れていないと分かっている物は、公開の文書「要件表」（docs/REQUIREMENTS.md）に書いています。"],
    ["ui", "支配核: 半径だけ全員同じ（ほかの計算は能力値のまま）"],
    ["ui", "「幾何のみ（等能力）」に替えると、この半径だけが全員同じ（σ=7.0）になり、能力値の「速度」が半径に効かなくなります。選手の疲れや、交代のおすすめなど、ほかの計算には能力値が残ります。切替は算定モジュールのパネルです。替えると、この半径を使う危険度と、そこから決まる PSY・シナリオの結果も計算し直します（選んでいないシナリオは、選んだときに）。"],
    ["ui", "「得点の30秒前から数秒あとまでに CRITICAL に届くか」を全収録試合で評価し"],
    ["ui", "得点の前後のピーク: "],
    ["html", '<span class="posslbl" data-i18n="モデルの支配率">モデルの支配率</span>'],
    ["html", '<div class="mhead">試合情報 — 記録とモデル推定<'],
    ["html", 'id="loadMsg">危険度曲線を事前計算中…</div>'],
    ["html", "空間支配核: 既定は、能力値の「速度」（モデル推定）で半径が変わる。幾何のみ = 半径だけを全員 7.0m にする（ほかの計算には能力値を使う）"],
  ];
  assert.deepEqual(now.filter(([f, w]) => !src[f].includes(pack(w))).map(([, w]) => w), [], "直した字が無い");
  // 得点板の説明は、棒と数字の行の 2 つに、同じ字で付く
  const titles = ["possbar", "possnum"].map((c) => raw.html.match(new RegExp(`<div class="${c}" title="([^"]*)"`))?.[1]);
  const want = "モデルが作ったパス回しから数えた支配率（試合の始めから、いままで）。試合の記録の値ではありません";
  assert.deepEqual(titles, [want, want], "得点板の、棒と数字の行の説明");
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

// #328: 能力値（モデル推定）の使い道は、方針の文書の §5 に並べてある。使い道が増えても文書が古いまま残ることと、
// 使い道や断りの字が黙って消えることを見つける。並びがコードと合うかは、ここでは分からないので、人が見る。
// 能力値の入れ物と、そこから作った値の名前が出てくる回数。[回数, §5 のどの使い道か]。数え方: // から行の終わりは見ない
const ATTR_READS = {
  "app/ui.mjs": [5, "選手の欄の表示・編集・疲労"],
  "app/ui.mjs の A": [8, "選手の欄の表示（能力値を A に入れ直して読む）"],
  "src/danger.mjs": [23, "空間支配核の半径・危険度の重み・GK"],
  "src/duel.mjs": [2, "コーナーの空中戦"],
  "src/engine.mjs": [30, "疲れ・位置・危険度の重み・枠への割り当て（写す所も含む）"],
  "src/formations.mjs": [4, "こなせる役割の見立て"],
  "src/generic.mjs": [20, "自作の試合（無い値を埋める所も含む）"],
  "src/inputs.mjs": [3, "使い道に数えない（形を確かめるだけ）"],
  "src/live.mjs": [3, "使い道に数えない（写すだけ）"],
  "src/psy.mjs": [5, "心理の推定"],
  "src/scenlib.mjs": [9, "使い道に数えない（写すだけ。1 つは説明の字）"],
  "src/sim.mjs": [1, "モデルが作る得点の得点者"],
  "src/subs.mjs": [25, "枠への割り当て・交代のおすすめ"],
  "src/tactics.mjs": [1, "守備構造の「中央閉鎖」"],
};
// §5 の行。[行の始まり, その同じ行に在る字]
const ATTR_POLICY = [
  ["- 能力値（", ["モデル推定", "使い道を増やすときは、先にここを直す"]],
  ["  - 危険度と、", ["ゾーン", "半径（速度）"]],
  ["  - 能力値を編集したとき", ["攻撃・技術・守備", "GK の守備・空中", "中央閉鎖"]],
  ["  - 選手の動き:", ["疲れの推定（持久）", "位置", "ボールの持ち手"]],
  ["  - つながり:", ["動きが変わると", "危険度が変わると", "得点が変わると"]],
  ["  - 選び方:", ["枠への割り当て", "交代のおすすめ", "得点者（攻撃）", "空中戦"]],
  ["  - 心理の推定（PSY）:", ["精神疲労（持久）", "覚醒", "HRV プロキシ", "目安", "集中力には技術も使う", "心理の断定にも", "個人比較のランキングにも使わない（§4）"]],
  ["  - 自作の試合:", ["先発の自動選び", "チーム強度（攻撃・技術・速度）", "支配率の偏り", "得点の数", "ライブでも"]],
  ["- 上の並びは、計算の説明。", ["優劣を示す物ではない"]],
  ["- 推定属性への依存を分離できる", ["「幾何のみモード」を常に維持する", "能力値を使わなくなるのは、空間支配核の半径だけ", "例外:", "ハーフタイムの修正の遅れ"]],
  ["- 実在選手の能力の序列として引用しない。", []],
];
test("#328 規律: 能力値の使い道が、方針の文書の §5 に書いたまま（読む所の数と、§5 の字）", () => {
  const NAMES = /\b(?:attrs|attrsOf|effA|fatigueOf|tagsOfPos|dwAtk|dwDef|gkF|influence)\b/g;
  const now = {};
  for (const dir of ["src", "app"]) for (const f of readdirSync(join(root, dir))) {
    if (!f.endsWith(".mjs") || f.startsWith("data_match")) continue;
    const code = readFileSync(join(root, dir, f), "utf8").split("\n").map((l) => l.replace(/\/\/.*$/, "")).join("\n");
    now[`${dir}/${f}`] = (code.match(NAMES) || []).length;
    if (f === "ui.mjs") now[`${dir}/${f} の A`] = (code.match(/\bA[.[]/g) || []).length;
  }
  const moved = [...new Set([...Object.keys(ATTR_READS), ...Object.keys(now)])].sort()
    .map((f) => [f, ATTR_READS[f]?.[0] ?? 0, now[f] ?? 0]).filter(([, was, is]) => was !== is)
    .map(([f, was, is]) => `${f} ${was} → ${is}`);

  // 見出しにも「モデル推定」が在るので、始めの 1 行を除いて見る
  const sec = (policySrc.split(/^## /m).find((s) => s.startsWith("5. ")) || "").split("\n").slice(1);
  const lost = [];
  for (const [head, words] of ATTR_POLICY) {
    const hit = sec.filter((l) => l.startsWith(head));
    if (hit.length !== 1) lost.push(`${head} — この始まりの行が ${hit.length} つ（1 つのはず）`);
    else for (const w of words) if (!hit[0].includes(w)) lost.push(`${head} — ${w}`);
  }
  if (sec.some((l) => l.includes("半径にのみ使用"))) lost.push("「半径にのみ使用」が戻っている（使い道は、半径だけではない）");

  const say = [];
  if (moved.length) say.push(`能力値を読む所の数が変わった:\n  ${moved.join("\n  ")}\n使い道が増えたか、替わったときは、先に docs/RESPONSIBLE_ANALYSIS.md の §5 を直し、そのあとで、この試験の表（ATTR_READS。§5 に行を足したら ATTR_POLICY にも）を直す。使い道が同じ書き直し（注の字は、/* */ の中だけ数に入る。// の注は入らない）なら、この試験の表の数だけを直す`);
  if (lost.length) say.push(`docs/RESPONSIBLE_ANALYSIS.md の §5 から、使い道か断りの字が消えた:\n  ${lost.join("\n  ")}\nわざと言い換えたときは、意味が弱まっていないことを見てから、この試験の表（ATTR_POLICY）を直す`);
  assert.ok(!say.length, say.join("\n\n"));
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
// ひな形の部品。{ tag, id, cls, attrs, up = 親（外から順） }。親を見る決まりを、本物の並びで読むため
const NODES = (() => {
  const html = readFileSync(join(appDir, "index.template.html"), "utf8").replace(/<!--[\s\S]*?-->/g, "").replace(/^[\s\S]*?(?=<body>)/, "").replace(/<script[\s\S]*$/, "");
  const VOID = new Set(["input", "br", "img", "hr"]), root = { tag: "html", id: "", cls: [], attrs: {}, up: [] }, all = [root], open = [root];
  for (const m of html.matchAll(/<\/([\w-]+)\s*>|<([\w-]+)((?:\s+[^\s=>/]+(?:="[^"]*")?|\s+)*)\s*\/?>/g)) {
    if (m[1]) { const i = open.map((x) => x.tag).lastIndexOf(m[1].toLowerCase()); if (i > 0) open.length = i; continue; }
    const attrs = Object.fromEntries([...m[3].matchAll(/([^\s=]+)(?:="([^"]*)")?/g)].map((a) => [a[1], a[2] ?? ""]));
    const el = { tag: m[2].toLowerCase(), id: attrs.id ?? "", cls: (attrs.class ?? "").split(/\s+/).filter(Boolean), attrs, up: [...open] };
    all.push(el);
    if (!VOID.has(el.tag)) open.push(el);
  }
  return all;
})();
const byId = (id) => NODES.find((x) => x.id === id);
const inside = (id, el) => ({ tag: "button", id: "", cls: [], attrs: {}, ...el, up: [...byId(id).up, byId(id)] });   // ui.mjs が後から入れる部品
// 1 つぶんの選び方を読む。読めない所は odd に残す
const compound = (s) => {
  const c = { tag: "", ids: [], cls: [], attrs: [], has: [], not: [], empty: false, busy: false, odd: "" };
  let r = s;
  const take = (re, f) => { r = r.replace(re, (...m) => { f(m); return ""; }); };
  take(/:has\(([^()]*)\)/g, (m) => c.has.push(m[1])); take(/:not\(([^()]*)\)/g, (m) => c.not.push(compound(m[1])));
  take(/::[\w-]+|:(?:hover|active|focus-visible|focus|disabled)(?![\w-])/g, () => { c.busy = true; });   // 触っている間・押せない間・飾りの部分は、ここでは見ない
  take(/:empty(?![\w-])/g, () => { c.empty = true; }); take(/^:root(?![\w-])/, () => { c.tag = "html"; });
  take(/\[([\w-]+)(?:="?([^"\]]*)"?)?\]/g, (m) => c.attrs.push([m[1], m[2]]));
  take(/#([\w-]+)/g, (m) => c.ids.push(m[1])); take(/\.([\w-]+)/g, (m) => c.cls.push(m[1])); take(/^(?:\*|[a-z][\w-]*)/i, (m) => { c.tag = m[0].toLowerCase(); });
  c.odd = r;
  return c;
};
// 強さ [id の数, クラスなどの数, 要素の数]。:has と :not は、中身の強さ
const strength = (c) => { const n = [c.ids.length, c.cls.length + c.attrs.length + (c.empty ? 1 : 0), c.tag && c.tag !== "*" ? 1 : 0]; for (const x of [...c.has.map(compound), ...c.not]) strength(x).forEach((v, i) => { n[i] += v; }); return n; };
// 効く値。el = { id, cls } か、NODES・inside の部品。body = body に付いた印・insp = 選手の欄が、edit = 編集の帯が開いているか・shown = 開いている引き出し・empty = 中身が空の部品。
// 当たりうるのに読めない形は、当たらないことにせずに落とす。強さ → 出てくる順、で決める
const cssValue = (rules, el, prop, env, { body = [], insp = false, edit = false, shown = [], empty = [] } = {}) => {
  const from = el.up ? el : el.id ? byId(el.id) : NODES.find((x) => (el.cls || []).every((k) => x.cls.includes(k)));
  const node = { tag: "", attrs: {}, up: [byId("gl").up[1]], ...from, ...el, cls: [...new Set([...(from?.cls || []), ...(el.cls || [])])] };
  const clsOf = (n) => [...n.cls, ...(n.tag === "body" ? body : []), ...(n.id === "inspector" && insp ? ["open"] : []), ...(n.id === "editBar" && edit ? ["open"] : []), ...(shown.includes(n.id) ? ["shown"] : [])];
  const hit = (c, n, sel) => {
    if ((c.tag && c.tag !== "*" && c.tag !== n.tag) || !c.ids.every((x) => x === n.id) || !c.cls.every((x) => clsOf(n).includes(x))) return false;
    if (!c.attrs.every(([k, v]) => k in n.attrs && (v === undefined || n.attrs[k] === v)) || c.busy) return false;
    if (c.odd) throw new Error(`読めない形: ${sel}`);
    if (c.empty && !empty.includes(n.id)) return false;
    if (c.not.some((x) => hit(x, n, sel))) return false;
    return c.has.every((x) => { const k = compound(x), t = k.ids.length === 1 && byId(k.ids[0]); if (!t || n.tag !== "body") throw new Error(`読めない印: ${sel}`); return hit(k, t, sel); });
  };
  let best = null;
  for (const r of rules) {
    const vals = r.body.split(";").map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]).filter(([k]) => k === prop);
    if (!vals.length || !r.media.every((q) => fits(q, env))) continue;
    for (const sel of r.sels) {
      const steps = sel.replace(/\s*>\s*/g, " >").split(/\s+/).map((x) => ({ child: x.startsWith(">"), c: compound(x.replace(/^>/, "")) }));
      const walk = (i, chain) => {   // steps[i] が chain の終わりに当たり、その前が親に当たるか
        if (!hit(steps[i].c, chain.at(-1), sel)) return false;
        if (!i) return true;
        for (let k = chain.length - 1; k > 0; k--) { if (walk(i - 1, chain.slice(0, k))) return true; if (steps[i].child) return false; }
        return false;
      };
      if (!walk(steps.length - 1, [...node.up, node])) continue;
      const v = vals[vals.length - 1][1];
      const power = [/!important/.test(v) ? 1 : 0, ...steps.map((x) => strength(x.c)).reduce((a, b) => a.map((x, i) => x + b[i]))];
      const cmp = best ? power.map((x, i) => x - best.power[i]).find((d) => d) || 0 : 0;
      if (cmp >= 0) best = { power, v: v.replace(/\s*!important/, "") };
    }
  }
  return best && best.v;
};
const HTML_EL = NODES[0], BODY = NODES.find((x) => x.tag === "body");
// 値を px の数にする。sa = 端の余白・pct = 「%」のもとになる長さ。auto は字のまま
const px = (rules, v, env, st = {}, { sa = { L: 0, R: 0, B: 0 }, pct = env.w } = {}) => {
  assert.ok(typeof v === "string", "値がある");
  if (v === "auto") return v;
  const side = () => cssValue(rules, BODY, "--side", env, st) ?? cssValue(rules, HTML_EL, "--side", env, st);
  const s = v.replace(/var\(--side\)/g, () => `(${side()})`).replace(/var\(--sa([LRB])\)/g, (_, k) => sa[k]).replace(/(\d+(?:\.\d+)?)(vw|vh|%|px)/g, (_, n, u) => `${n * { vw: env.w / 100, vh: env.h / 100, "%": pct / 100, px: 1 }[u]}`).replace(/\bcalc\(/g, "(").replace(/\bmin\(/g, "Math.min(");
  assert.match(s, /^(?:[\d\s.()+*/,-]|Math\.min)+$/, `数にできる: ${v}`);
  return new Function(`return ${s}`)();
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

test("#337 スマホの並びでは、名簿と交代の一覧の上からの送りを引き出しへ渡し、ほかの幅では一覧の中で止める", () => {
  const css = readCss(), rules = cssRules(css);
  // 画面の実測（ui-probe）は、この条件に当たる大きさでだけ指の送りを見る。字がずれると、1 度も送らずに合格しうる
  const tool = readFileSync(join(root, "tools", "ui-probe.mjs"), "utf8").match(/^const PHONE_CSS = "([^"\n]+)";$/m)?.[1];
  assert.equal([...css.matchAll(/@media[^{]*/g)].filter((m) => m[0].trim() === `@media ${tool}`).length, 1, `ui-probe の PHONE_CSS（${tool}）と同じ字の @media が、app.css に 1 つ在る。片方を変えるときは、もう片方も直す`);
  const at = (env) => ["plist", "subList", "dockL", "dockR"].map((id) => cssValue(rules, { id }, "overscroll-behavior", env)).concat(["plist", "subList"].map((id) => cssValue(rules, { id }, "max-height", env)));
  // 中で送れない一覧（名簿は高さの上限が無い・交代の一覧は行が少ない）に contain が残ると、指の送りがどこも動かさない
  for (const [w, h, coarse = true] of [[390, 844], [360, 800], [667, 375], [844, 390], [932, 430], [956, 440], [768, 1024], [860, 1100], [800, 700, false]])
    assert.deepEqual(at({ w, h, coarse }), ["auto", "auto", "contain", "contain", "none", "210px"], `${w}×${h}・${coarse ? "指" : "マウス"}: 一覧は渡し、引き出しが止める`);
  for (const [w, h, coarse = true] of [[1280, 800, false], [861, 700, false], [1024, 768], [861, 1100]])
    assert.deepEqual(at({ w, h, coarse }), ["contain", "contain", "contain", "contain", "268px", "210px"], `${w}×${h}・${coarse ? "指" : "マウス"}: 前のまま`);
  const kept = rules.filter((r) => /(?:^|[;\s])overscroll-behavior:\s*contain/.test(r.body)).map((r) => r.sels.join(", ")).sort();
  assert.deepEqual(kept, ["#subList", ".dock", ".plist", "body.pk-mode .pk-pre"],
    "overscroll-behavior: contain を書く決まりは 4 つ。足すときは、中で送れない形が無いかを見てから、ここを直す（#267 で 5 つになる見込み）");
  assert.equal((css.match(/overscroll-behavior-/g) || []).length, 0, "向きごとの書き方は使わない（上の計算が読めず、すり抜ける）");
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
    assert.equal(cssValue(cssRules(css), { id: "statusband" }, "display", { w, h }), "flex", `${w}×${h}: 状態の帯を出す（中身は「推定」の札だけ）`);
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
      assert.equal(v(id, "display", { insp: true }), "flex", `${at} ${id}: 選手の欄が開いている間も出る`);
      assert.equal(v(id, "display", { body: ["live-on"] }), "flex", `${at} ${id}: ライブの間は出る`);
      // ⚙ は左の縦並びの 3 つ目・📈 は左下。どの形でも、タッチ端末の「96px へ逃がす」に勝つ
      for (const st of [{ body: ["live-on"] }, { insp: true }, { body: ["live-on"], insp: true }])
        assert.deepEqual([v(id, "top", st), v(id, "bottom", st)], id === "viewToggle" ? ["112px", "auto"] : ["auto", "calc(8px + var(--saB))"], `${at} ${id}: 右の欄が在る間の場所 ${JSON.stringify(st)}`);
    }
    assert.deepEqual([v("liveBar", "width"), v("liveBar", "max-height"), v("liveBar", "top")], ["var(--side)", "none", "8px"], `${at}: ライブの帯は右の端に、上から下まで`);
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
  const num = (v, env, on, st) => px(rules, v, env, st, on ? { sa } : {});
  const dock = { cls: ["dock"] };
  const EDGE = [
    [{ id: "toggleL" }, { left: 12 }], [{ id: "toggleR" }, { right: 12 }],
    [{ id: "tlToggle" }, { left: 8, bottom: 8 }], [{ id: "viewToggle" }, { right: 8, bottom: 8 }],
    [{ id: "dockL", ...dock }, { left: 8, bottom: 8 }], [{ id: "dockR", ...dock }, { right: 8, bottom: 8 }],
    [{ id: "timelineWrap" }, { left: 8, right: 8, bottom: 8 }], [{ id: "viewbar" }, { left: 8, right: 8, bottom: 56 }],
    [{ id: "inspector" }, { left: "auto", right: 8, bottom: 8 }], [{ id: "liveBar" }, { left: "auto", right: 8, bottom: 8 }],
    [{ id: "liveBar" }, { left: 8, right: 8, bottom: 8 }, { body: ["pk-mode"] }],
    [{ id: "editBar" }, { "margin-left": 0, "margin-right": 0 }],
    [{ cls: ["modal-back"] }, { "padding-left": 16, "padding-right": 16 }],
  ];
  for (const [w, h] of LAND_SIZES) for (const [el, sides, st] of EDGE) for (const [prop, base] of Object.entries(sides)) {
    const env = { w, h }, v = cssValue(rules, el, prop, env, st), name = `${w}×${h} ${el.id || el.cls} ${prop}`;
    assert.equal(num(v, env, false), base, `${name}: 余白が無ければ、いまと同じ場所`);
    assert.equal(num(v, env, true), base === "auto" ? base : base + sa[/left/.test(prop) ? "L" : /right/.test(prop) ? "R" : "B"], `${name}: 余白の分だけ内へ`);
  }
  const env = { w: 874, h: 402 };
  const pad = cssValue(rules, { cls: ["modal-back"] }, "padding-bottom", env);
  assert.ok(Math.abs(num(pad, env, true) - num(pad, env, false) - sa.B) < 1e-9, "窓の下の端");
  // 閉じた引き出しは、内へ入った分も外へ送る（送らないと、端が余白の所に見える）
  assert.equal(cssValue(rules, { id: "dockL", ...dock }, "transform", env), "translateX(calc(-100% - 12px - var(--saL)))");
  assert.equal(cssValue(rules, { id: "dockR", ...dock }, "transform", env), "translateX(calc(100% + 12px + var(--saR)))");
  // 選手の欄とライブの帯の上の端は、余白が在っても動かさない
  for (const id of ["inspector", "liveBar"]) assert.equal(cssValue(rules, { id }, "top", env), "8px", `${id} の上の端`);
});

// 横向きの 9 つの形。印は、画面で付くとおりに書く（PK 戦では、pk-open も付いている）
const FORMS = { ふだん: {}, 選手の欄: { insp: true }, ライブ: { body: ["live-on"] }, 両方: { body: ["live-on"], insp: true },
  PK戦: { body: ["live-on", "pk-open", "pk-mode"] }, "PK戦＋選手の欄": { body: ["live-on", "pk-open", "pk-mode"], insp: true },
  編集: { body: ["edit-on"], edit: true }, "編集＋選手の欄": { body: ["edit-on"], edit: true, insp: true }, 試合中のPK: { body: ["live-on", "pk-open"] } };
const SIDE = { 選手の欄: "insp", 両方: "live", ライブ: "live", "編集＋選手の欄": "insp", 試合中のPK: "live" };

test("#297 横向き: 右の欄（選手の欄・ライブの操作）の幅と、残した幅に収める物の場所（7 つの大きさ × 9 つの形）", () => {
  const rules = cssRules(readCss());
  for (const [w, h] of LAND_SIZES) for (const [form, st] of Object.entries(FORMS)) for (const sa of [{ L: 0, R: 0, B: 0 }, { L: 62, R: 47, B: 21 }]) {
    const env = { w, h }, at = `${w}×${h}・${form}・余白 ${sa.L}`;
    const raw = (id, prop, more) => cssValue(rules, typeof id === "string" ? { id } : id, prop, env, { ...st, ...more });
    const v = (id, prop, more) => px(rules, raw(id, prop, more), env, st, { sa });
    const near = (got, want, what) => assert.ok(typeof got === typeof want && (got === want || Math.abs(got - want) < 1e-6), `${at}・${what}: ${got} ≠ ${want}`);
    const side = SIDE[form] === "live" ? Math.min(420, w / 2) : SIDE[form] === "insp" ? Math.min(360, 0.46 * w) : 0;
    near(px(rules, cssValue(rules, BODY, "--side", env, st) ?? cssValue(rules, HTML_EL, "--side", env, st), env, st), side, "--side");
    assert.equal(cssValue(rules, HTML_EL, "--land", env, st), "1", `${at}・--land`);
    const right = side ? 16 + side + sa.R : 8 + sa.R;   // 右の欄の手前まで
    near(v("gl", "width"), side ? w - side - 16 - sa.R : w, "絵の幅");
    if (!form.startsWith("PK戦")) for (const id of ["inspector", "liveBar"]) {
      near(v(id, "width"), side, `${id} の幅`); near(v(id, "left"), "auto", `${id} の左`); near(v(id, "right"), 8 + sa.R, `${id} の右`); near(v(id, "bottom"), 8 + sa.B, `${id} の下`);
      assert.equal(raw(id, "max-height"), "none", `${at}・${id}: 高さは上と下の端で決める`);
      near(v(id, "top"), id === "inspector" && form.startsWith("編集") ? 91 : 8, `${id} の上`);
    }
    // 上の真ん中に出る物
    const mid = side ? 22 + (w + sa.L - sa.R - side) / 2 : w / 2 + (sa.L - sa.R) / 2, room = w - side - 76 - sa.L - sa.R;
    for (const id of ["scoreboard", "statusband", "toasts", "replayBadge"]) {
      near(v(id, "left"), mid, `${id} の真ん中`);
      if (side) near(v(id, "max-width"), room, `${id} の幅の上限`);
    }
    if (side) assert.ok(mid - room / 2 >= 60 + sa.L - 1e-6 && mid + room / 2 <= w - side - 16 - sa.R + 1e-6, `${at}・≡ の列と右の欄の間に収まる`);
    else near(v("scoreboard", "max-width"), w - 120 - sa.L - sa.R, "得点板の幅の上限");
    near(v("toasts", "bottom"), side ? 64 + sa.B : 178, "知らせの下の端");
    // 時間軸・表示の帯・引き出し
    for (const id of ["timelineWrap", "viewbar"]) { near(v(id, "left"), 8 + sa.L, `${id} の左`); near(v(id, "right"), right, `${id} の右`); }
    near(v("dockR", "right"), right, "◫ の引き出しの右"); near(v("dockR", "width"), side ? Math.min(370, room) : Math.min(370, 0.94 * w), "◫ の引き出しの幅");
    near(v("dockL", "width"), side ? Math.min(370, w - side - 32 - sa.L - sa.R) : Math.min(370, 0.94 * w), "≡ の引き出しの幅");
    assert.equal(raw("dockR", "transform", { shown: ["dockR"] }), "none", `${at}・◫ の引き出しが開く`);
    const shift = v2(raw("dockR", "transform"));
    near(px(rules, shift, env, st, { sa, pct: 0 }), side ? 20 + side + sa.R : 12 + sa.R, "閉じた ◫ の引き出しを外へ送る幅"); assert.ok(shift.includes("100%"), `${at}・自分の幅の分も送る`);
    assert.ok(20 + side + sa.R > right || !side, `${at}・端が見えない`);
    // ≡ ◫ ⚙ 📈
    const spot = (id) => ["left", "right", "top", "bottom"].map((k) => { const x = raw(id, k); return x === null ? null : px(rules, x, env, st, { sa }); });
    if (side) {
      const col = 8 + sa.L;
      assert.deepEqual([spot("toggleL"), spot("toggleR"), spot("viewToggle"), spot("tlToggle")], [[col, null, 8, null], [col, "auto", 60, null], [col, "auto", 112, "auto"], [col, null, "auto", 8 + sa.B]], `${at}・左の縦並び`);
      assert.ok(156 < h - 8 - sa.B - 44, `${at}・⚙ と 📈 が重ならない`);
    } else if (!form.startsWith("PK戦")) assert.deepEqual([spot("toggleL"), spot("toggleR"), spot("viewToggle"), spot("tlToggle")], [[12 + sa.L, null, 14, null], [null, 12 + sa.R, 14, null], [null, 8 + sa.R, "auto", 8 + sa.B], [8 + sa.L, null, "auto", 8 + sa.B]], `${at}・4 つのすみ`);
    for (const id of ["toggleR", "viewToggle"]) assert.equal(raw(id, "display", { shown: ["dockL"] }), side || form.startsWith("PK戦") ? "none" : "flex", `${at}・≡ の引き出しの間の ${id}`);
    assert.equal(raw("toggleL", "display", { shown: ["dockL"] }), form.startsWith("PK戦") ? "none" : "flex", `${at}・≡ は残る（引き出しを閉じるため）`);
    // 得点板
    assert.equal(cssValue(rules, { id: "flagA" }, "display", env, st), side ? "none" : null, `${at}・旗`);
    assert.equal(raw("scoreboard", "width"), "max-content", `${at}・得点板は、中身の幅まで広がる`);
    for (const id of ["nameA", "nameB"]) assert.deepEqual(["white-space", "overflow", "text-overflow", "min-width"].map((k) => raw(id, k)), ["nowrap", "hidden", "ellipsis", "0"], `${at}・${id}: 長い名前は「…」`);
    assert.deepEqual([cssValue(rules, { cls: ["mid"] }, "flex", env, st), cssValue(rules, { cls: ["clock"] }, "white-space", env, st), cssValue(rules, { cls: ["team"] }, "min-width", env, st)], ["0 0 auto", "nowrap", "0"], `${at}・得点と時計は縮めない`);
    // 「推定」の札
    assert.equal(raw("statusband", "display"), form.startsWith("PK戦") || form.startsWith("編集") ? "none" : "flex", `${at}・札`);
    assert.deepEqual([raw("statusband", "top"), raw("sbText", "display"), raw("carrierChip", "display"), raw("estChip", "color"), raw("estChip", "font-size"), raw("calibChip", "font-size"), raw("estChip", "background"), raw("estChip", "white-space")],
      ["52px", "none", "none", "var(--muted)", "11px", "11px", "var(--panel-solid)", "nowrap"], `${at}・札の形`);
    // 前後: ライブの帯 60 < ライブ中の選手の欄 61 < 窓 62
    assert.deepEqual([cssValue(rules, { cls: ["modal-back"] }, "z-index", env, st), raw("inspector", "z-index")], ["62", st.body?.includes("live-on") ? "61" : "32"], `${at}・前後の順`);
    if (!form.startsWith("PK戦")) assert.equal(raw("liveBar", "z-index"), "60", `${at}・帯`);
    // 選手の欄の頭
    const head = byId("inspClose").up.at(-1);
    assert.deepEqual(["position", "top", "background", "padding"].map((k) => raw(head, k)), ["sticky", "0", "var(--panel-solid)", "13px 50px 13px 13px"], `${at}・選手の欄の頭は、送っても残る`);
  }
});
const v2 = (t) => /^translateX\((.*)\)$/.exec(t)[1];

test("#297 横向き: ライブの帯の中（知らせ・保存できていない 1 行・試合中の PK の並び）", () => {
  const rules = cssRules(readCss());
  for (const [w, h] of LAND_SIZES) {
    const env = { w, h }, at = `${w}×${h}`, get = (el, st, ...props) => props.map((k) => cssValue(rules, typeof el === "string" ? { id: el } : el, k, env, st));
    const live = { body: ["live-on"] }, both = { ...live, insp: true }, match = { body: ["live-on", "pk-open"] }, pk = { body: ["live-on", "pk-open", "pk-mode"] };
    const bad = (st) => ({ ...st, body: [...st.body, "live-unsaved"] });
    // 知らせ
    for (const st of [live, both, match]) assert.deepEqual(get("liveLog", st, "order", "margin", "max-height", "min-height", "overflow-y", "background", "display"), ["-2", "0", "72px", "18px", "auto", "rgb(11,15,22)", null], `${at}・知らせは頭のすぐ下・4 行まで・中を送る`);
    for (const st of [live, both]) assert.deepEqual(get("liveLog", st, "position", "top", "z-index", "flex"), ["sticky", "0", "1", "none"], `${at}・帯を送っても残る・縮まない`);
    assert.deepEqual(get("liveLog", match, "position", "flex"), ["static", "0 1 auto"], `${at}・試合中の PK では、高さが足りないときだけ縮む`);
    for (const st of [live, match]) assert.equal(get("liveLog", { ...st, empty: ["liveLog"] }, "display")[0], "none", `${at}・空の知らせは、高さも間も取らない`);
    assert.deepEqual(get("liveLog", pk, "order", "position", "max-height"), [null, null, null], `${at}・PK 戦の全画面は、いまの場所`);
    // 保存できていない 1 行
    const n = (id, st) => +(get(id, st, "order")[0] ?? 0);
    for (const st of [live, both, match]) {
      assert.deepEqual(get("liveWarn", bad(st), "display", "position", "top", "z-index", "flex", "color"), ["block", "sticky", "0", "2", "0 0 auto", "var(--crit-t)"], `${at}・保存できていない 1 行`);
      assert.ok(n("liveWarn", bad(st)) < n("liveHead", bad(st)) && n("liveHead", bad(st)) < n("liveLog", bad(st)), `${at}・1 行 → 頭 → 知らせ`);
      assert.equal(n("liveHold", st), n("liveHead", st), `${at}・断った保存の選択は、頭と知らせの間`);
      assert.deepEqual([get("inspector", bad(st), "top")[0], get("inspector", st, "top")[0], get("liveWarn", st, "display")[0]], ["40px", "8px", "none"], `${at}・選手の欄は、その 1 行の下から`);
    }
    // 1 行の下の端: ふだん 31px・選手の欄の上の端 40px は、帯の上 8 ＋ 枠 1 ＋ 31
    const rows = (v) => v.split(" ").map((x) => parseFloat(x));
    for (const [st, end] of [[bad(live), 31], [bad(match), 22]]) { const [pad, line] = get("liveWarn", st, "padding", "line-height"); assert.equal(rows(pad)[0] + rows(line)[0] + rows(pad)[2], end, `${at}・1 行の高さ`); 
      // 帯の側に上の余白が在ると、sticky の場所がその分だけ下がる（ブラウザーで見つけた。1 行が選手の欄に隠れる）
      assert.deepEqual([get("liveBar", st, "padding-top")[0], get("liveWarn", st, "margin")[0]], ["0", "0 -12px"], `${at}・帯の上の端に付ける`); }
    assert.equal(get("liveLog", bad(live), "top")[0], "31px", `${at}・知らせは、1 行のすぐ下に残る`);
    for (const st of [{ body: ["live-unsaved"] }, { body: ["live-unsaved"], insp: true }, bad(pk)]) assert.equal(get("liveWarn", st, "display")[0], "none", `${at}・ライブを閉じたあとと PK 戦では出ない`);
    assert.equal(get("inspector", { body: ["live-unsaved"], insp: true }, "top")[0], "8px", `${at}・ライブを閉じたあとの選手の欄`);
    // チームの段は 1 段
    const team = inside("liveTeams", { cls: ["btn"] });
    assert.deepEqual([...get("liveTeams", live, "flex-wrap"), ...get(team, live, "display", "flex", "min-width", "text-overflow", "white-space", "min-height")], ["nowrap", "block", "1 1 0", "0", "ellipsis", "nowrap", "44px"], `${at}・チームの段`);
    // 試合中の PK: 上から 頭 → 知らせ → チーム → （小さい欄）→ コースと ○ ✕ → そのほか
    assert.deepEqual(get("liveBar", match, "padding", "gap"), ["4px 12px", "4px"], `${at}・試合中の PK の余白`);
    assert.deepEqual([...get("liveHead", match, "flex", "flex-wrap", "overflow-x"), ...get("liveStart", match, "flex")], ["0 0 auto", "nowrap", "auto", "0 0 auto"], `${at}・頭は 1 段の横送り`);
    assert.deepEqual(["liveDot", "liveClock", "livePk", "liveUndo", "liveStart", "liveExit"].map((id) => n(id, match)), [-2, -2, -1, -1, 0, 0], `${at}・頭の順`);
    assert.deepEqual(["liveHead", "liveLog", "liveTeams", "liveSubPick", "pkPanel", "liveSetup", "liveEnd"].map((id) => n(id, match)), [-3, -2, -1, -1, -1, 0, 0], `${at}・試合中の PK の順`);
    assert.deepEqual(["liveTeams", "liveSubPick", "liveHold"].map((id) => get(id, match, "flex")[0]), ["0 0 auto", "0 0 auto", "0 0 auto"], `${at}・押す物は縮まない`);
    assert.deepEqual(get("pkPanel", match, "display", "flex-direction", "flex", "min-height", "overflow-y", "margin-top", "padding-top", "border-top"), ["flex", "column", "1 0 0", "144px", "auto", "0", "0", "0"], `${at}・PK の欄だけを送る`);
    const c = (k) => NODES.find((x) => x.cls.includes(k));
    assert.deepEqual([...get(c("pk-cols"), match, "display", "flex-direction", "flex", "order"), ...get(c("pk-pre"), match, "display"), ...get(c("pk-main"), match, "display", "order", "flex-direction")], ["flex", "column", "0 0 auto", "-1", "contents", "flex", "-1", null], `${at}・コースが先頭・○ ✕ はその右`);
    const cell = inside("pkGrid", { tag: "div", cls: ["cell"] }), res = byId("pkOk").up.at(-1);
    const [pad, gap, min] = [...get("pkGrid", match, "padding", "gap"), ...get(cell, match, "min-height")].map(parseFloat);
    assert.equal(3 * min + 2 * gap + 2 * pad + 2, 144, `${at}・コースの高さ = PK の欄のいちばん低い高さ`);
    assert.deepEqual([get(res, match, "flex-direction")[0], get("pkOk", match, "flex")[0]], ["column", "1 1 auto"], `${at}・○ ✕ は縦に`);
    assert.deepEqual([get("liveTeams", pk, "display")[0], get(c("pk-cols"), pk, "display")[0], get("liveBar", pk, "top")[0], get("liveBar", pk, "width")[0]], ["none", "grid", "56px", "auto"], `${at}・PK 戦の全画面は変わらない`);
  }
});

test("#297 縦・パソコン: 右の欄・保存できていない 1 行・試合中の PK の印が付いても、並びは替わらない", () => {
  const rules = cssRules(readCss());
  for (const env of [{ w: 390, h: 844 }, { w: 360, h: 800 }, { w: 1280, h: 800, coarse: false }, { w: 1024, h: 768 }, { w: 1280, h: 440, coarse: false }]) for (const [form, st] of Object.entries(FORMS)) {
    const at = `${env.w}×${env.h}・${form}`, all = { ...st, body: [...(st.body || []), "live-unsaved"] };
    assert.deepEqual([cssValue(rules, BODY, "--side", env, all), cssValue(rules, HTML_EL, "--side", env, all), cssValue(rules, HTML_EL, "--land", env, all)], [null, "0px", "0"], `${at}・--side と --land`);
    const v = (id, prop) => cssValue(rules, { id }, prop, env, all);
    assert.deepEqual([v("liveWarn", "display"), v("replayBadge", "left"), v("scoreboard", "left"), v("gl", "width"), v("liveLog", "order"), v("liveLog", "position"), v("liveLog", "max-height"), v("pkPanel", "display"), v("flagA", "display")],
      ["none", "50%", "50%", "100%", null, null, null, null, null], at);
    const coarse = env.coarse !== false, head = byId("inspClose").up.at(-1);
    assert.deepEqual([head.cls[0], head.up.at(-1).id, cssValue(rules, head, "position", env, all), cssValue(rules, head, "margin", env, all)], ["head", "inspector", null, "0"], `${at}・頭に position が無い（× は、欄の枠から測る）`);
    assert.deepEqual(["position", "top", "right", "width"].map((k) => v("inspClose", k)), coarse ? ["absolute", "2px", "2px", "44px"] : ["absolute", "9px", "9px", null], `${at}・× の場所`);
  }
});

test("#297 試験の部品: 当たりうるのに読めない形は、とばさずに落とす", () => {
  const env = { w: 844, h: 390 }, read = (sel, el = { id: "liveLog" }, st) => cssValue(cssRules(`${sel} { top: 1px }`), el, "top", env, st);
  assert.throws(() => read("#liveLog:last-child"), /読めない形/, "終わりの「:」");
  assert.throws(() => read(".panel:nth-child(2) .chip", { id: "estChip" }), /読めない形/, "親が body でない物");
  assert.throws(() => read("body:has(.nai) #liveBar .hint"), /読めない印/, "2 段");
  assert.deepEqual([read("#liveLog:hover"), read("#liveLog::before"), read("#liveBar > #liveLog"), read("body > #liveLog"), read("#liveTeams #liveLog"), read("#liveLog:empty"), read("#liveLog:empty", undefined, { empty: ["liveLog"] })], [null, null, "1px", null, null, null, "1px"]);
});

test("#297 描き直し: 絵の大きさは、前と同じなら書かない。見張りは印だけを付け、合わせるのは 1 か所", () => {
  const src = readFileSync(join(appDir, "render3d.mjs"), "utf8"), m = /api\.resize = (\(\) => \{[\s\S]*?\n    \});/.exec(src);
  assert.ok(m, "render3d の resize が読める");
  const wrote = []; let W = 300, H = 150;
  const canvas = { clientWidth: 400.4, clientHeight: 200, get width() { return W; }, set width(v) { wrote.push(v); W = v; }, get height() { return H; }, set height(v) { wrote.push(v); H = v; } };
  const views = [], resize = new Function("canvas", "api", "gl", `return ${m[1]}`)(canvas, { dpr: 2 }, { viewport: (...a) => views.push(a) });
  resize(); assert.deepEqual([wrote, views], [[801, 400], [[0, 0, 801, 400]]], "大きさが替われば、書く");
  resize(); canvas.clientWidth = 400.6; resize(); assert.deepEqual([wrote.length, views.length], [2, 1], "四捨五入のあとが同じなら、書かない（書くだけで絵が消える）");
  canvas.clientHeight = 201; resize(); assert.deepEqual(wrote.slice(2), [801, 402], "高さだけ替わっても、書く");
  const ui = readFileSync(join(appDir, "ui.mjs"), "utf8"), watch = /new ResizeObserver\(\(\) => \{([\s\S]*?)\}\)\.observe\(\$\("#gl"\)\)/.exec(ui);
  assert.ok(watch, "見張りが 1 つ在る"); assert.equal(ui.split("new ResizeObserver").length - 1, 1);
  assert.doesNotMatch(watch[1], /\bfit\(|\.resize\(/, "見張りの中で描き直さない");
  assert.match(ui, /^  const fit = \(\) => \{ renderer\.resize\(\); fitTimeline\(\); fitEditor\(\); fitPsy\(\); \};$/m, "合わせる物は 4 つ・boot の外");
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
