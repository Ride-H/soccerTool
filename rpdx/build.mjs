// 単一ファイルビルド: src + app → dist/rpdx.html（依存ゼロ・オフライン動作）
// 組み立て（assemble）と、読み込みの制限（withCsp: SEC-02）を分けてある。試験は assemble の
// override で一部の部品を差し替えた版を作り、withCsp で指紋を計算し直せる（製品に切り替えは無い）。
import { readFileSync, writeFileSync, mkdirSync, readdirSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";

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

const prelude = `
/* 実行時エラーの可視化（ヘッドレス検証用） */
window.addEventListener("error", (e) => {
  document.title = "RPDX-ERROR";
  let d = document.getElementById("fatal");
  if (!d) {
    d = document.createElement("div");
    d.id = "fatal";
    d.style.cssText = "position:fixed;z-index:9999;left:8px;top:8px;right:8px;background:#3a0d10;color:#ffb4ac;font:11px monospace;padding:10px;border-radius:8px;white-space:pre-wrap";
    document.body && document.body.appendChild(d);
  }
  d.textContent += (e.message || e.error) + " @ " + (e.filename || "") + ":" + e.lineno + "\\n";
});
`;

// 組み立て（読み込みの制限は付けない）。override: { "src/inputs.mjs": "…" } のように中身を差し替える
export function assemble({ override = {} } = {}) {
  const src = (p) => (Object.hasOwn(override, p) ? override[p] : read(p));
  const coreJs = CORE.map((f) => `\n/* ===== ${f} ===== */\n` + src(f)).join("\n");
  const appJs = prelude + APP.map((f) => `\n/* ===== ${f} ===== */\n` + src(f)).join("\n");
  let html = src("app/index.template.html");
  html = html.replace("/*__CSS__*/", () => src("app/app.css"));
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

export const build = (opts = {}) => withCsp(assemble(opts), opts);

// 直接起動のときだけ書き出す。経路の別名（/var と /private/var など）があっても同じ実体なら起動とみなす
const isMain = (() => {
  try { return !!process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
})();
if (isMain) {
  const html = build();
  mkdirSync(join(root, "..", "dist"), { recursive: true });
  const out = join(root, "..", "dist", "rpdx.html");
  writeFileSync(out, html);
  console.log("built:", out, (html.length / 1024).toFixed(1) + "KB");
}
