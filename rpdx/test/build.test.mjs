// #38 ビルド構造 — core（DOM非依存の計算層）と app（描画/UI）の2タグ分離を検証。
// core タグのテキストは Web Worker が Blob として再評価するため、この構造が契約になる。
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, execSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";
import { APP, CORE, assemble, build, inlineBlocks, prelude, withCsp } from "../build.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("#38 build: rpdx-core タグ = 計算層のみ（DOM非依存）・app 層は core の後", () => {
  execSync(`node ${join(root, "build.mjs")}`, { stdio: "pipe" });
  const html = readFileSync(join(root, "..", "dist", "rpdx.html"), "utf8");
  const coreStart = html.indexOf('<script id="rpdx-core">');
  assert.ok(coreStart > 0, "core タグが存在");
  const coreEnd = html.indexOf("</script>", coreStart);
  const core = html.slice(coreStart, coreEnd);
  // core は計算層を含む
  for (const marker of ["R.engine", "R.danger", "R.scenlib", "R.sim", "data_match"]) {
    assert.ok(core.includes(marker), `core に ${marker}`);
  }
  // core は DOM 層を含まない（Worker で評価可能）
  for (const bad of ["render3d.mjs", "ui.mjs", "document.getElementById"]) {
    assert.ok(!core.includes(bad), `core に ${bad} が無い`);
  }
  // app 層（描画）は core の後に存在
  const appIdx = html.indexOf("render3d.mjs", coreEnd);
  assert.ok(appIdx > coreEnd, "app 層は core の後");
});

/* ---- #212 組み立ての検査: 壊れた物を、出来上がりにしない ---- */
const rd = (p) => readFileSync(join(root, p), "utf8");
const template = "app/index.template.html";
const BAD = "これは構文エラー 123 abc";
const CLOSE = "</scr" + "ipt";
// ファイルの終わりに 1 行足した物と、その行の番号
const add = (p, line) => ({ [p]: rd(p) + "\n" + line + "\n" });
const lastLine = (p) => (rd(p) + "\n").split("\n").length;
// 字を替えた物（替える字が 1 か所だけ在ることを先に見る）
const swap = (p, ...pairs) => {
  let s = rd(p);
  for (const [from, to] of pairs) {
    assert.equal(s.split(from).length, 2, `${p} に「${from}」が 1 か所だけ在る`);
    s = s.replace(from, () => to);
  }
  return { [p]: s };
};
const count = (s, re) => (s.match(re) || []).length;

// 壊した形・見つける段・場所（行まで決まる物は、差し込んだ行から計算する）・文に在るはずの字
const BROKEN = [
  ["画面のファイルに構文の誤り", add("app/render3d.mjs", BAD), "構文の誤り", `rpdx/app/render3d.mjs:${lastLine("app/render3d.mjs")}`],
  ["計算のファイルに構文の誤り", add("src/engine.mjs", BAD), "構文の誤り", `rpdx/src/engine.mjs:${lastLine("src/engine.mjs")}`],
  ["計算の 2 つのファイルが同じ名前を const", { ...add("src/noise.mjs", "const ZZ212 = 1;"), ...add("src/danger.mjs", "const ZZ212 = 2;") }, "タグごとの検査", "rpdx/src/danger.mjs"],
  ["計算と画面の 2 つのタグが同じ名前を const", { ...add("src/noise.mjs", "const ZZ212 = 1;"), ...add("app/ui.mjs", "const ZZ212 = 2;") }, "つないだ検査", "rpdx/app/ui.mjs"],
  ["文字の中に閉じタグ", add("app/ui.mjs", `const ZZ212 = "${CLOSE}>";`), "書いてはいけない字", `rpdx/app/ui.mjs:${lastLine("app/ui.mjs")}`],
  ["import の文", { "app/ui.mjs": 'import "node:fs";\n' + rd("app/ui.mjs") }, "構文の誤り", "rpdx/app/ui.mjs:1"],
  ["行の注釈の中に閉じタグ", add("app/render3d.mjs", `// ${CLOSE}>`), "書いてはいけない字", `rpdx/app/render3d.mjs:${lastLine("app/render3d.mjs")}`],
  ["閉じタグの名前のあとに空白", add("app/ui.mjs", `const ZZ212 = "${CLOSE} >";`), "書いてはいけない字", `rpdx/app/ui.mjs:${lastLine("app/ui.mjs")}`],
  ["注釈の始まりとタグ", add("src/noise.mjs", 'const ZZ212 = "<!--<scr' + 'ipt>";'), "書いてはいけない字", `rpdx/src/noise.mjs:${lastLine("src/noise.mjs")}`],
  ["注釈の始まりだけ", add("src/noise.mjs", 'const ZZ212 = "<!--";'), "書いてはいけない字", `rpdx/src/noise.mjs:${lastLine("src/noise.mjs")}`],
  ["タグの始まりだけ", add("src/noise.mjs", 'const ZZ212 = "<scr' + 'ipt>";'), "書いてはいけない字", `rpdx/src/noise.mjs:${lastLine("src/noise.mjs")}`],
  ["ひな形にタグが 1 つ増えた", swap(template, ["</body>", `<script>var zz212 = 1;${CLOSE}>\n</body>`]), "束ねた物の切れ方", "タグの数"],
  ["ひな形の計算のタグの中に字が増えた", swap(template, ["/*__CORE__*/", "/*__CORE__*/\nvar zz212 = 1;"]), "束ねた物の切れ方", "3 番目のタグ"],
  ["見た目のファイルの注釈に閉じタグ", add("app/app.css", "/* </sty" + "le> */"), "書いてはいけない字", `rpdx/app/app.css:${lastLine("app/app.css")}`],
  ["文字の中に U+0000", add("app/ui.mjs", 'const ZZ212 = "a\0b";'), "書いてはいけない字", `rpdx/app/ui.mjs:${lastLine("app/ui.mjs")}`, "U+0000"],
  ["見た目のファイルの注釈に U+0000", add("app/app.css", "/* a\0b */"), "書いてはいけない字", `rpdx/app/app.css:${lastLine("app/app.css")}`, "U+0000"],
];

test("#212 build: 壊れたソースとひな形は、決めた段で、場所を出して止まる", async (t) => {
  for (const [name, override, stage, place, word = ""] of BROKEN) {
    await t.test(name, () => {
      let message = "止まらない";
      try { build({ override }); } catch (e) { message = e.message; }
      assert.equal(message.split(" — ")[0], `build: ${stage} ${place}`, message);
      assert.ok(message.includes(word), message);
    });
  }
});

test("#212 build: いまのソースは止まらず、検査は出来る物を変えない（ソースの改行が CRLF でも同じ物）", () => {
  const html = build();
  assert.ok(html === withCsp(assemble()), "検査の無い組み立てと 1 字も同じ");
  const files = [...CORE, ...APP];
  assert.equal(files.length, 29, "束ねるソースの数");
  const crlf = Object.fromEntries(files.map((p) => [p, rd(p).replace(/\r\n?/g, "\n").replace(/\n/g, "\r\n")]));
  assert.ok(build({ override: crlf }) === html, "CRLF のソースでも 1 字も同じ");
});

test("#212 build: ファイルの最後の ; が抜けても、次のファイルとつながらない", () => {
  const cut = rd("src/noise.mjs").replace(/;\s*$/, "\n");
  assert.notEqual(cut.trim(), rd("src/noise.mjs").trim(), "最後の ; を消した");
  const html = build({ override: { "src/noise.mjs": cut } });
  const core = /<script id="rpdx-core">([\s\S]*?)<\/script>/.exec(html)[1];
  // 名前に本物のファイルの場所を付けない（カバレッジが重なるため）
  const box = vm.createContext({ console, performance, structuredClone });
  vm.runInContext(core, box, { filename: "試験で組んだ計算のタグ" });
  assert.equal(typeof box.RPDX.noise, "object", "計算のタグが動く");
  // 画面の側は、最後の ; が抜けても文として通るので、境目そのものを見る
  const lines = html.split("\n").map((l) => l.trim());
  for (const f of APP.slice(1)) {
    let i = lines.indexOf(`/* ===== ${f} ===== */`) - 1;
    while (i >= 0 && lines[i] === "") i--;
    assert.equal(lines[i], ";", `${f} の見出しの前`);
  }
});

test("#212 build: 誤りを画面に出す見張りは、計算より前の独立したタグだけに在る", () => {
  const scripts = inlineBlocks(build(), "script");
  assert.deepEqual(scripts.flatMap((s, i) => (s.includes("RPDX-ERROR") ? [i + 1] : [])), [2], "見張りの在るタグの番号");
  assert.ok(scripts[1] === prelude, "見張りだけのタグ");
  const core = scripts.findIndex((s) => s.includes("/* ===== src/version.mjs ===== */"));
  assert.ok(core > 1, "計算のタグは、見張りのあと");
  assert.equal(count(scripts[core], /\bwindow\b/g), 0, "計算のタグは window を使わない（計算役でも動くため）");
  assert.equal(count(prelude, /\?\.|\?\?/g), 0, "見張りは古い書き方だけ（古いブラウザーで、見張りも一緒に落ちないため）");
});

// 組み立てた物から見張りを取り出し、偽の画面で動かす。名前に本物のファイルの場所を付けない（カバレッジが重なるため）
const watch = ({ version, loadMsg = true } = {}) => {
  const el = () => ({ style: {}, attrs: {}, textContent: "", setAttribute(k, v) { this.attrs[k] = v; } });
  const bands = [], msg = loadMsg ? el() : null;
  let fire = null;
  const window = { addEventListener: (type, f) => { if (type === "error") fire = f; } };
  if (version) window.RPDX = { VERSION: version };
  const document = {
    title: "", createElement: el, body: { appendChild: (e) => bands.push(e) },
    getElementById: (id) => (id === "loadMsg" ? msg : bands.find((e) => e.id === id) ?? null),
  };
  vm.runInNewContext(inlineBlocks(build(), "script")[1], { window, document }, { filename: "試験で取り出した見張り" });
  fire({ message: "Uncaught Error: 試しの誤り", filename: "開いた場所?data=選手の名前", lineno: 12, colno: 34 });
  return { bands, msg };
};

test("#212 build: 見張りは、誤りの文・版・行と桁を帯に出し、読み込みの画面の文を替える（開いた場所は出さない）", () => {
  const { bands, msg } = watch({ version: "9.8.7" });
  assert.equal(bands.length, 1, "帯は 1 つ");
  assert.equal(bands[0].id, "fatal");
  assert.equal(bands[0].textContent, "Uncaught Error: 試しの誤り @ v9.8.7 12:34\n", "文・版・行と桁だけ");
  assert.equal(msg.textContent, "起動できませんでした。ブラウザーを新しくするか、ページを開き直してください。直らないときは、上に出ている文を開発者に知らせてください");
  assert.equal(msg.attrs.role, "alert");
  assert.equal(watch().bands[0].textContent, "Uncaught Error: 試しの誤り @ v? 12:34\n", "計算のタグが落ちて、版が分からないとき");
  assert.equal(watch({ version: "9.8.7", loadMsg: false }).bands.length, 1, "読み込みの画面の文が無くても落ちない");
});

test("#212 build: 誤りの行が取れない形でも、場所を出して止まる", () => {
  // 名前を替える注釈は、誤りの行より上に置く（下に置くと、ふつうの形になる）
  const override = add("app/ui.mjs", "//# source" + "URL=別の名前\n" + BAD);
  const place = "build: 構文の誤り rpdx/app/ui.mjs";
  assert.throws(() => build({ override }), (e) => {
    assert.ok([place, `${place}:${lastLine("app/ui.mjs") + 1}`].includes(e.message.split(" — ")[0]), e.message);
    return true;
  });
});

test("#212 build: 検査で止まったら、前に出来た dist を書き替えない", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "rpdx-build-"));
  const copy = (p) => join(dir, "rpdx", p);
  try {
    for (const p of ["src", "app", "build.mjs"]) cpSync(join(root, p), copy(p), { recursive: true });
    mkdirSync(join(dir, "dist"));
    const out = join(dir, "dist", "rpdx.html");
    writeFileSync(out, "前に出来た物");
    const env = { ...process.env };
    delete env.NODE_V8_COVERAGE;   // 写しの組み立てを、カバレッジに混ぜない
    const run = () => {
      try {
        execFileSync(process.execPath, [copy("build.mjs")], { env, encoding: "utf8", stdio: "pipe", timeout: 20000 });
        return { code: 0, err: "" };
      } catch (e) { return { code: e.status, err: e.stderr }; }
    };
    // 写しのファイルを 1 つ替えて動かし、元に戻す
    const stops = (name, override, place) => t.test(name, () => {
      const [[file, text]] = Object.entries(override);
      writeFileSync(copy(file), text);
      const { code, err } = run();
      writeFileSync(copy(file), rd(file));
      assert.equal(code, 1, "終了コード");
      assert.ok(readFileSync(out, "utf8") === "前に出来た物", "dist は 1 字も変わらない");
      assert.equal(err.split(" — ")[0], `build: ${place}`, err);
      assert.ok(err.trim().endsWith("\ndist/rpdx.html は書き替えていません（前の物のまま）"), err);
    });
    await stops("画面のファイルに構文の誤り", add("app/ui.mjs", BAD), `構文の誤り rpdx/app/ui.mjs:${lastLine("app/ui.mjs")}`);
    // もとのファイルの見出しが無い所の誤りは、タグの番号で場所を出す
    const zero = "window.__rpdxCsp=0;", title = 'document.title = "RPDX-ERROR"', listen = 'window.addEventListener("error", (e) => {';
    await stops("違反を数える処理の中の誤り", swap("build.mjs", [zero, "window.__rpdxCsp=0 0;"]), "タグごとの検査 1 番目のタグ");
    await stops("見張りの中の誤り", swap("build.mjs", [title, title + " 0"]), "タグごとの検査 2 番目のタグ");
    await stops("数える処理と見張りが同じ名前を const", swap("build.mjs", [zero, "const ZZ212=1;" + zero], [listen, "const ZZ212 = 2;\n" + listen]), "つないだ検査 2 番目のタグ");
    await t.test("誤りが無ければ、組み立てた物に替わる", () => {
      assert.deepEqual(run(), { code: 0, err: "" });
      assert.ok(readFileSync(out, "utf8") === build());
    });
    // dist を元に戻さなくて済むように、最後に行う
    await t.test("書き出しの失敗は、もとの誤りのまま落とす", () => {
      rmSync(out);
      mkdirSync(out);
      const { code, err } = run();
      assert.equal(code, 1, "終了コード");
      assert.ok(!err.includes("書き替えていません"), err);
      assert.match(err, /EISDIR/);
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
