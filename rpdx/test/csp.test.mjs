// SEC-02 読み込みの制限: 組み立てた単一ファイルの <meta> が、決めた形どおりであること。
// 指紋は組み立てたあとの中身から計算するので、中身を変えたら必ず計算し直される。
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { build, assemble, withCsp, inlineBlocks, COUNTER, prelude } from "../build.mjs";

const html = build();
const metaRe = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/;
const policyOf = (h) => {
  const m = metaRe.exec(h);
  assert.ok(m, "読み込みの制限の meta がある");
  return Object.fromEntries(m[1].split(/\s*;\s*/).filter(Boolean).map((d) => {
    const [k, ...v] = d.trim().split(/\s+/);
    return [k, v];
  }));
};
const sha = (s) => "'sha256-" + createHash("sha256").update(s, "utf8").digest("base64") + "'";

// 決めた全文（指紋の所だけを伏せた形）。項目の追加・削除・重複・順番の違いは、どれもここで落ちる
const SPEC = "default-src 'none'; script-src 'sha256-<counter>' 'sha256-<prelude>' 'sha256-<core>' 'sha256-<app>'; style-src 'unsafe-inline'; "
  + "style-src-elem 'sha256-<style>'; style-src-attr 'unsafe-inline'; worker-src blob:; child-src blob:; img-src 'none'; "
  + "font-src 'none'; connect-src 'none'; frame-src 'none'; object-src 'none'; manifest-src 'none'; base-uri 'none'; form-action 'none'";
const masked = (h) => {
  const names = ["counter", "prelude", "core", "app", "style"];
  let k = 0;
  return metaRe.exec(h)[1].replace(/'sha256-[A-Za-z0-9+/=]+'/g, () => `'sha256-<${names[k++] ?? "extra"}>'`);
};

test("製品の制限は、指紋の所を除いて決めた全文と 1 字ずつ同じ", () => {
  assert.equal(masked(html), SPEC);
});

test("試験の版（Trusted Types を強制）は、決めた全文に強制の 2 項目を足しただけ", () => {
  const forced = build({ extra: "require-trusted-types-for 'script'; trusted-types rpdx" });
  assert.equal(masked(forced), SPEC + "; require-trusted-types-for 'script'; trusted-types rpdx");
});

test("同じ項目を 2 回書いていない（ブラウザーは前の方だけを使うため）", () => {
  const names = metaRe.exec(html)[1].split(/\s*;\s*/).filter(Boolean).map((d) => d.trim().split(/\s+/)[0]);
  assert.equal(new Set(names).size, names.length);
  assert.ok(names.includes("style-src"), "style-src がある（style-src-elem を知らないブラウザー向け）");
});

test("meta は charset の直後にあり、最初の style 要素と script 要素より前", () => {
  const meta = html.search(metaRe);
  const charset = html.indexOf('<meta charset="utf-8">');
  assert.ok(charset >= 0 && meta > charset, "charset の後");
  assert.equal(html.slice(charset, meta).replace('<meta charset="utf-8">', "").trim(), "", "charset の直後");
  for (const tag of ["<style", "<script"]) {
    const at = html.indexOf(tag);
    assert.ok(at > meta, `${tag} より前`);
  }
});

test("埋め込みの script 要素の数と指紋の数が同じで、すべて一致する（違反を数える処理を含む）", () => {
  const p = policyOf(html);
  const scripts = inlineBlocks(html, "script");
  assert.equal(scripts.length, 4, "数える処理・見張り・計算層・画面の 4 つ");
  assert.equal(scripts[0], COUNTER, "最初は違反を数える処理");
  assert.equal(scripts[1], prelude, "2 つ目は、誤りを画面に出す見張り");
  assert.deepEqual(p["script-src"], scripts.map(sha));
  const styles = inlineBlocks(html, "style");
  assert.deepEqual(p["style-src-elem"], styles.map(sha));
});

test("script-src に危険な許可が無い", () => {
  const p = policyOf(html);
  for (const bad of ["'unsafe-inline'", "'unsafe-eval'", "'unsafe-hashes'", "*", "blob:", "data:", "'strict-dynamic'"]) {
    assert.ok(!p["script-src"].includes(bad), `script-src に ${bad} が無い`);
  }
});

test("既定を引き継がない項目と、外へつながる項目を明示している", () => {
  const p = policyOf(html);
  assert.deepEqual(p["default-src"], ["'none'"]);
  for (const k of ["connect-src", "img-src", "font-src", "frame-src", "object-src", "manifest-src", "base-uri", "form-action"]) {
    assert.deepEqual(p[k], ["'none'"], `${k} は 'none'`);
  }
  assert.deepEqual(p["worker-src"], ["blob:"]);
  assert.deepEqual(p["child-src"], ["blob:"]);
  assert.deepEqual(p["style-src-attr"], ["'unsafe-inline'"]);
});

test("製品の制限には Trusted Types の強制が無い（強制は試験の版だけ）", () => {
  const p = policyOf(html);
  assert.equal(p["require-trusted-types-for"], undefined);
  assert.equal(p["trusted-types"], undefined);
  const forced = policyOf(build({ extra: "require-trusted-types-for 'script'; trusted-types rpdx" }));
  assert.deepEqual(forced["require-trusted-types-for"], ["'script'"]);
  assert.deepEqual(forced["trusted-types"], ["rpdx"]);
});

test("改行の違い（\\r\\n・単独の \\r）があっても、指紋はブラウザーの読む中身と同じになる", () => {
  const lf = assemble();
  const crlf = lf.replace(/\n/g, "\r\n");
  const cr = lf.replace(/\n/g, "\r");
  assert.equal(withCsp(crlf), withCsp(lf));
  assert.equal(withCsp(cr), withCsp(lf));
});

test("中身を差し替えた版では、指紋も計算し直される", () => {
  const alt = build({ override: { "app/markup.mjs": "/* 差し替え */" } });
  assert.notDeepEqual(policyOf(alt)["script-src"], policyOf(html)["script-src"]);
  assert.deepEqual(policyOf(alt)["script-src"], inlineBlocks(alt, "script").map(sha));
});
