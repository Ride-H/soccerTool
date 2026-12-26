// 単一ファイルビルド: src + app → dist/rpdx.html（依存ゼロ・オフライン動作）
// 組み立て（assemble）と、読み込みの制限（withCsp: SEC-02）を分けてある。試験は assemble の
// override で一部の部品を差し替えた版を作り、withCsp で指紋を計算し直せる（製品に切り替えは無い）。
import { readFileSync, writeFileSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import vm from "node:vm";

const root = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(join(root, p), "utf8");

// マッチパック（src/data_match*.mjs）は置くだけで全て同梱される
const dataPacks = readdirSync(join(root, "src"))
  .filter((f) => /^data_match.*\.mjs$/.test(f))
  .sort()
  .map((f) => "src/" + f);

// core = 純粋計算層（DOM非依存 — Web Worker (#38) がこのタグのテキストを再評価する）
export const CORE = [
  "src/version.mjs", "src/noise.mjs", "src/inputs.mjs", "src/formations.mjs", ...dataPacks,
  "src/engine.mjs", "src/danger.mjs", "src/subs.mjs", "src/sim.mjs", "src/psy.mjs",
  "src/duel.mjs", "src/physio.mjs", "src/filter.mjs", "src/uq.mjs", "src/tactics.mjs", "src/opponent.mjs", "src/scenlib.mjs", "src/policy.mjs", "src/layers.mjs", "src/generic.mjs", "src/live.mjs",
];
export const APP = ["app/markup.mjs", "app/quality.mjs", "app/character.mjs", "app/render3d.mjs", "app/ui.mjs"];

// 誤りを画面に出す見張り。計算と画面のどちらのタグが壊れても動くように、独立したタグにして、計算のタグの前に置く。
// 帯には場所を出さない（埋め込みの処理では、開いた URL の全部になるため）。版と、行と桁で足りる
export const prelude = `
/* 実行時エラーの可視化（起動の失敗も出す。古い書き方だけで書く） */
window.addEventListener("error", (e) => {
  document.title = "RPDX-ERROR";
  let d = document.getElementById("fatal");
  if (!d) {
    d = document.createElement("div");
    d.id = "fatal";
    d.style.cssText = "position:fixed;z-index:9999;left:8px;top:8px;right:8px;background:#3a0d10;color:#ffb4ac;font:11px monospace;padding:10px;border-radius:8px;white-space:pre-wrap";
    document.body && document.body.appendChild(d);
  }
  d.textContent += (e.message || e.error) + " @ v" + ((window.RPDX && window.RPDX.VERSION) || "?") + " " + e.lineno + ":" + e.colno + "\\n";
  const m = document.getElementById("loadMsg");
  if (m) {
    m.style.cssText = "max-width:330px;padding:0 22px;text-align:center;letter-spacing:0;color:#e6ecf8;font:14px/1.75 system-ui,-apple-system,sans-serif";
    m.setAttribute("role", "alert");
    m.textContent = "起動できませんでした。ブラウザーを新しくするか、ページを開き直してください。直らないときは、上に出ている文を開発者に知らせてください";
  }
});
`;

const sourceOf = (override) => (p) => (Object.hasOwn(override, p) ? override[p] : read(p));

// 埋め込みに入れる文字。組み立てと検査で同じ物を使う。
// ファイルの境目には ; をはさむ（最後の ; が抜けたファイルが、次のファイルの ( と 1 つの式につながるのを防ぐ）
const scriptsOf = (src) => ({
  coreJs: CORE.map((f) => `\n/* ===== ${f} ===== */\n` + src(f)).join("\n;\n"),
  appJs: APP.map((f) => `\n/* ===== ${f} ===== */\n` + src(f)).join("\n;\n"),
});

// 組み立て（読み込みの制限は付けない）。override: { "src/inputs.mjs": "…" } のように中身を差し替える
export function assemble({ override = {} } = {}) {
  const src = sourceOf(override);
  const { coreJs, appJs } = scriptsOf(src);
  let html = src("app/index.template.html");
  html = html.replace("/*__CSS__*/", () => src("app/app.css"));
  html = html.replace("/*__PRELUDE__*/", () => prelude);
  html = html.replace("/*__CORE__*/", () => coreJs);
  html = html.replace("/*__APP__*/", () => appJs);
  return normalizeNewlines(html);
}

// ブラウザーは \r\n と単独の \r を LF として読む。指紋をブラウザーの見る中身と合わせるため、先にそろえる
export const normalizeNewlines = (s) => s.replace(/\r\n?/g, "\n");

const digest = (s) => "'sha256-" + createHash("sha256").update(s, "utf8").digest("base64") + "'";

// 埋め込みの <script> / <style> の中身を、ブラウザーと同じく最初の閉じタグまでで切り出す
export function inlineBlocks(html, tag) {
  const re = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "gi");
  const out = [];
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  return out;
}

// 違反を数えるだけの小さな処理。画面は止めない（拡張機能の差し込みで利用者の画面を止めないため）
export const COUNTER = `window.__rpdxCsp=0;document.addEventListener("securitypolicyviolation",function(e){window.__rpdxCsp++;try{console.warn("CSP",e.violatedDirective,e.blockedURI)}catch(_){}});`;

const PLACEHOLDER = "<!--__CSP__-->";

// 読み込みの制限（SEC-02）。extra は試験だけが使う（例: Trusted Types の強制）
export function cspFor(html, { extra = "" } = {}) {
  const scripts = inlineBlocks(html, "script").map(digest);
  const styles = inlineBlocks(html, "style").map(digest);
  return [
    "default-src 'none'",
    `script-src ${scripts.join(" ")}`,
    "style-src 'unsafe-inline'",
    `style-src-elem ${styles.join(" ")}`,
    "style-src-attr 'unsafe-inline'",
    "worker-src blob:",
    "child-src blob:",
    "img-src 'none'",
    "font-src 'none'",
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "manifest-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ") + (extra ? "; " + extra : "");
}

export function withCsp(html, opts = {}) {
  html = normalizeNewlines(html);
  const charset = '<meta charset="utf-8">';
  const at = html.indexOf(charset);
  if (at < 0) throw new Error("build: charset の meta が見つからない");
  const head = html.slice(0, at + charset.length);
  const rest = html.slice(at + charset.length);
  if (/<(script|style)\b/i.test(head)) throw new Error("build: charset より前に script / style がある");
  html = head + "\n" + PLACEHOLDER + "\n<script>" + COUNTER + "</script>" + rest;
  const policy = cspFor(html, opts);
  return html.replace(PLACEHOLDER, () => `<meta http-equiv="Content-Security-Policy" content="${policy}">`);
}

// 構文だけを見る（中の処理は動かさない）。誤りが無ければ null。行が取れない形の文なら line は null。
// 名前は相対の場所にする（絶対パスにすると、文に出るうえ、カバレッジが本物のファイルと重なる）
function syntaxError(text, name) {
  try {
    new vm.Script(text, { filename: name });
    return null;
  } catch (e) {
    const first = String(e.stack).split("\n", 1)[0];
    const m = /:(\d+)$/.exec(first);
    return { line: m && first === name + m[0] ? Number(m[1]) : null, message: e.message };
  }
}

// これが在ると、埋め込みの切れ方か中身が、ブラウザーと食い違う（文字や注釈の中でも同じ）。
// \0（U+0000）は、ここでは正しい文字でも、ブラウザーは別の字に替えて読むので、読み込みの制限の指紋が合わなくなる
const BANNED_JS = /<\/script|<script|<!--|\0/i;
const BANNED_CSS = /<\/style|\0/i;

// 束ねた文字の 1 行ごとに、もとの場所を付ける。見出しより上（見張りや数える処理）は、タグの番号だけ
const placesOf = (block, i) => {
  let place = `${i + 1} 番目のタグ`;
  return block.split("\n").map((line) => {
    const m = /^\/\* ===== ((?:src|app)\/\S+) ===== \*\/$/.exec(line);
    if (m) place = "rpdx/" + m[1];
    return place;
  });
};

// 組み立ての検査。読むだけで、出来る物は変えない。1 つでも合わなければ例外にして、書き出させない
function check(html, { override = {} } = {}) {
  const src = sourceOf(override);
  const files = [...CORE, ...APP];
  const stop = (stage, place, why) => { throw new Error(`build: ${stage} ${place} — ${why}`); };
  // 1. ソースを 1 つずつ
  for (const f of files) {
    const bad = syntaxError(src(f), "rpdx/" + f);
    if (bad) stop("構文の誤り", `rpdx/${f}` + (bad.line === null ? "" : `:${bad.line}`), bad.message);
  }
  // 2. 書いてはいけない字
  for (const f of [...files, "app/app.css"]) {
    const text = src(f);
    const m = (f === "app/app.css" ? BANNED_CSS : BANNED_JS).exec(text);
    if (m) stop("書いてはいけない字", `rpdx/${f}:${normalizeNewlines(text.slice(0, m.index)).split("\n").length}`, m[0] === "\0"
      ? "U+0000 が在る（ブラウザーが別の字に替えて読む。消すか、文字の中なら \\0 と書く）"
      : `「${m[0]}」が在る（文字や注釈の中でも、分けて書く）`);
  }
  // 3. 束ねた物の切れ方。入れた文字と、数も中身も同じこと（ひな形は、計算と画面を入れる所の前後で改行する）
  const { coreJs, appJs } = scriptsOf(src);
  const put = [COUNTER, prelude, `\n${coreJs}\n`, `\n${appJs}\n`].map(normalizeNewlines);
  const blocks = inlineBlocks(html, "script");
  if (blocks.length !== put.length) stop("束ねた物の切れ方", "タグの数", `${blocks.length} 個（入れたのは ${put.length} 個）`);
  blocks.forEach((b, i) => { if (b !== put[i]) stop("束ねた物の切れ方", `${i + 1} 番目のタグ`, "中身が、入れた文字と違う"); });
  // 4. タグごと（先頭の "use strict" が効く形）と、全部をつないだ物（別のタグどうしの名前の重なり）
  blocks.forEach((b, i) => {
    const bad = syntaxError(b, `rpdx/tag-${i + 1}`);
    if (bad) stop("タグごとの検査", placesOf(b, i)[bad.line - 1] ?? `${i + 1} 番目のタグ`, bad.message);
  });
  const bad = syntaxError(blocks.join("\n;\n"), "rpdx/tags");
  if (bad) stop("つないだ検査", blocks.flatMap((b, i) => placesOf(b + "\n;", i))[bad.line - 1] ?? "場所は分からない", bad.message);
}

// 組み立てて検査まで通した物。わざと壊した物を作りたい試験は、検査の無い withCsp(assemble(…)) を使う
export function build(opts = {}) {
  const html = withCsp(assemble(opts), opts);
  check(html, opts);
  return html;
}

// 直接起動のときだけ書き出す。経路の別名（/var と /private/var など）があっても同じ実体なら起動とみなす
const isMain = (() => {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();
if (isMain) {
  let html = null;
  // 受けるのは組み立てと検査の失敗だけ。書き出しの失敗は、途中まで書いたかもしれないので、受けずにそのまま落とす
  try { html = build(); } catch (e) {
    console.error(`${e.message}\ndist/rpdx.html は書き替えていません（前の物のまま）`);
    process.exitCode = 1;
  }
  if (html !== null) {
    mkdirSync(join(root, "..", "dist"), { recursive: true });
    const out = join(root, "..", "dist", "rpdx.html");
    writeFileSync(out, html);
    console.log("built:", out, (html.length / 1024).toFixed(1) + "KB");
  }
}
