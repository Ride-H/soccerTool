// SEC-01 画面へ書く唯一の口（app/markup.mjs）の単体テスト。
// app/markup.mjs は DOM 非依存（書く先の要素は呼び出し側から渡す）なので Node で直接評価する。
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { evalFile } from "./load.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
evalFile(join(root, "app", "markup.mjs"));
const { markup: h, EMPTY, putMarkup, putText, putStyle, cssColor, cssNum, workerURL, isMarked } = globalThis.RPDX.markup;
const S = (m) => String(m);

// 固定部分を自分で組み立てて、タグとして呼ぶ（属性の名前を変えながら試すため）
const tag = (parts, ...vals) => h(Object.assign([...parts], { raw: [...parts] }), ...vals);
const throwsWith = (fn, re, msg) => assert.throws(fn, (e) => e instanceof TypeError && re.test(e.message), msg);

test("文字の位置では 5 つの記号（& < > と 2 種の引用符）をすべて変換する（& を先に変換し、二重にしない）", () => {
  assert.equal(S(h`<b>${`a<b>&"'`}</b>`), "<b>a&lt;b&gt;&amp;&quot;&#39;</b>");
  assert.equal(S(h`<b>${"&lt;"}</b>`), "<b>&amp;lt;</b>", "変換済みに見える文字も、文字として変換する");
  assert.equal(S(h`<b>${"O'Neil & A&B"}</b>`), "<b>O&#39;Neil &amp; A&amp;B</b>");
});

test("属性の値も同じく変換し、入れ子の断片と配列は 1 つずつ扱う", () => {
  assert.equal(S(h`<i title="${'x"y'}">${h`<b>${"z"}</b>`}</i>`), '<i title="x&quot;y"><b>z</b></i>');
  assert.equal(S(h`<div>${["<a>", h`<b>c</b>`, null, undefined, false, 0]}</div>`), "<div>&lt;a&gt;<b>c</b>0</div>");
  assert.equal(S(h`<div>${EMPTY}</div>`), "<div></div>");
});

test("同じ形のただの物は、組み立て済みの断片として扱わない", () => {
  const look = Object.freeze({ s: "<x>", toString() { return "<x>"; } });
  assert.equal(S(h`<div>${look}</div>`), "<div>&lt;x&gt;</div>");
  assert.equal(isMarked(look), false);
  assert.equal(isMarked(h`x`), true);
  assert.equal(isMarked(JSON.parse(JSON.stringify(h`<b>x</b>`))), false, "JSON を通した写しも印付きにならない");
});

test("属性の中に断片や配列は入れられない", () => {
  throwsWith(() => h`<i title="${h`<b>x</b>`}">`, /組み立て済みの断片/);
  throwsWith(() => h`<i title="${["a"]}">`, /配列/);
});

test("style 属性の中には cssColor / cssNum の値だけを入れられる", () => {
  assert.equal(S(h`<i style="color:${cssColor("#123456", "#000000")};width:${cssNum(3, "px")}"></i>`), '<i style="color:#123456;width:3px"></i>');
  throwsWith(() => h`<i style="color:${"red"}">`, /cssColor \/ cssNum/, "普通の文字列は例外");
  throwsWith(() => h`<i style="color:${cssColor("#123456", "#000000")};background:${"red"}">`, /cssColor \/ cssNum/, "2 つ目の値も確かめる");
  throwsWith(() => h`<i style="color:${h`x`}">`, /cssColor \/ cssNum/, "断片も例外");
  throwsWith(() => h`<i style='color:${cssColor("#123456", "#000000")}'>`, /単引用符/, "単引用符の style は例外");
  throwsWith(() => h`<i style=color:red></i>`, /二重引用符/, "引用符の無い style は固定部分でも例外");
});

test("URL を取る属性と on で始まる属性には値を入れられない（属性の名前ごとに確かめる）", () => {
  for (const a of ["href", "src", "action", "formaction", "srcset", "imagesrcset", "poster", "data", "background", "ping", "cite", "longdesc", "manifest", "codebase", "archive", "usemap", "xlink:href", "HREF"]) {
    throwsWith(() => tag([`<div ${a}="`, `"></div>`], "x"), /属性には値を入れられません/, a);
    throwsWith(() => tag([`<div title="t" ${a}="a`, `b"></div>`], "x"), /属性には値を入れられません/, a + "（値の途中）");
  }
  for (const a of ["onclick", "onpointerdown", "onfocus", "ONLOAD"]) throwsWith(() => tag([`<div ${a}="`, `"></div>`], "x"), /属性には値を入れられません/, a);
  assert.equal(S(tag(['<div title="', '"></div>'], "x")), '<div title="x"></div>', "普通の属性は通る");
});

test("引用符の無い位置・タグの中の素の位置・属性の名前のあとには値を入れられない", () => {
  throwsWith(() => h`<i title='${"x"}'>`, /単引用符/);
  throwsWith(() => h`<i title=${"x"}>`, /引用符の無い/);
  throwsWith(() => h`<i ${"x"}>`, /素の位置/);
  throwsWith(() => h`<i title ${"x"}>`, /素の位置/);
  throwsWith(() => tag(["<i title=\u00a0\"", "\"></i>"], "x"), /引用符の無い/, "HTML の空白でない空白（U+00A0）");
  throwsWith(() => tag(["<i title=\u000b\"", "\"></i>"], "x"), /引用符の無い/, "HTML の空白でない空白（垂直タブ）");
});

test("書いてよい要素は決まった 14 種だけで、注釈や宣言も書けない", () => {
  for (const t of ["a", "p", "u", "script", "style", "textarea", "title", "svg", "set", "animate", "iframe", "meta", "img", "object", "xmp", "noscript", "plaintext", "template"]) {
    throwsWith(() => tag([`<${t}>`, `</${t}>`], "x"), /書けません/, t);
    throwsWith(() => tag([`<b></${t}>`, ""], "x"), /書けません/, "/" + t);
  }
  for (const c of ["<!-- x -->", "<!-->", "<!--->", "<!-- a --!>", "<!doctype html>", "<?x?>"]) throwsWith(() => tag([c + "<b>", "</b>"], "x"), /注釈や宣言/, c);
  throwsWith(() => h`<div<b>${"x"}</b>`, /タグの名前/);
  throwsWith(() => h`</>${"x"}`, /タグの名前/);
  throwsWith(() => tag(['<div "x"="', '"></div>'], "y"), /属性の名前/);
  for (const t of ["div", "span", "b", "i", "br", "h4", "table", "tr", "td", "button", "select", "option", "label", "input"]) {
    assert.ok(isMarked(tag([`<${t} class="c">`, `</${t}>`], "x")), t);
  }
});

test("位置の見分け: 属性の値の中の > ・文字の < ・前の値のあとの属性", () => {
  assert.equal(S(h`<i title="a>b" data-x="${"<"}">${"c"}</i>`), '<i title="a>b" data-x="&lt;">c</i>');
  assert.equal(S(h`<div>${1} < ${2}</div>`), "<div>1 < 2</div>");
  assert.equal(S(h`<i style="color:${cssColor("#111111", "#000000")}" title="${"t"}">${"x"}</i>`), '<i style="color:#111111" title="t">x</i>');
});

test("組み立ての最後がタグの途中なら例外にする（入れ子にしたときに後ろの値が属性になるのを防ぐ）", () => {
  throwsWith(() => h`<div class="x" `, /最後がタグの途中/);
  throwsWith(() => h`<div title="x`, /最後がタグの途中/);
  throwsWith(() => tag(['<div title="', ''], "x"), /最後がタグの途中/);
});

test("固定部分の最後が < なら例外にする（後ろの値や断片がタグの名前にならない）", () => {
  throwsWith(() => tag(["<span>a <", ">b</span>"], "i"), /最後に < は置けません/, "値の前");
  throwsWith(() => tag(["<span>a <", ">b</span>"], h`i`), /最後に < は置けません/, "断片の前");
  throwsWith(() => h`<b>x</b><`, /最後に < は置けません/, "最後の固定部分");
  assert.equal(S(h`<div>${1} < ${2}</div>`), "<div>1 < 2</div>", "文字の < のあとに空白があれば通る");
  assert.equal(S(h`<div>a<b>${"x"}</b></div>`), "<div>a<b>x</b></div>");
});

test("markup はタグとしてだけ使える", () => {
  throwsWith(() => h("<b>x</b>"), /タグとして使う/);
  throwsWith(() => h(["<b>", "</b>"], "x"), /タグとして使う/, "raw の無い配列は受け付けない");
});

test("cssColor は # と 16 進 6 桁だけを通し、合わなければ既定色。既定色も同じ形でなければ例外", () => {
  for (const ok of ["#000000", "#ABCDEF", "#abcdef", "#5C6C8C"]) assert.equal(S(cssColor(ok, "#000000")), ok);
  for (const bad of ["#123", "#12345678", "red", "#12345g", " #123456", "#123456 ", "#123456;x", null, undefined, 123456, ["#123456"]]) {
    assert.equal(S(cssColor(bad, "#ABCDEF")), "#ABCDEF", String(bad));
  }
  assert.throws(() => cssColor("#123456", "red"), TypeError);
  assert.throws(() => cssColor("x", undefined), TypeError);
});

test("cssNum は有限の数と決まった単位だけ", () => {
  assert.equal(S(cssNum(12.5, "%")), "12.5%");
  assert.equal(S(cssNum(-3, "px")), "-3px");
  for (const bad of [NaN, Infinity, "3", null, undefined, {}]) assert.equal(S(cssNum(bad, "px")), "0px", String(bad));
  assert.throws(() => cssNum(1, "px;color:red"), TypeError);
  assert.throws(() => cssNum(1, "pt"), TypeError);
});

test("putMarkup は印付きの値だけを書き、ただの文字列や同じ形の物は断る", () => {
  const el = {};
  putMarkup(el, h`<b>${"<i>"}</b>`, "t");
  assert.equal(el.innerHTML, "<b>&lt;i&gt;</b>");
  assert.throws(() => putMarkup(el, "<b>x</b>", "t"), TypeError);
  assert.throws(() => putMarkup(el, { s: "<b>x</b>", toString() { return "<b>x</b>"; } }, "t"), TypeError);
  assert.throws(() => putMarkup(null, h`x`, "t"), TypeError);
  assert.equal(el.innerHTML, "<b>&lt;i&gt;</b>", "断ったときは何も書かない");
});

test("putText は文字として書く。putStyle は cssColor / cssNum の値だけ", () => {
  const el = { style: { set: {}, setProperty(k, v) { this.set[k] = v; } } };
  putText(el, "<b>x</b>", "t");
  assert.equal(el.textContent, "<b>x</b>");
  putText(el, null, "t");
  assert.equal(el.textContent, "");
  putStyle(el, "width", cssNum(5, "%"), "t");
  putStyle(el, "background-color", cssColor("#010203", "#000000"), "t");
  assert.deepEqual(el.style.set, { width: "5%", "background-color": "#010203" });
  assert.throws(() => putStyle(el, "width", "5%", "t"), TypeError);
});

test("計算役の URL は blob: だけ", () => {
  assert.equal(workerURL("blob:null/abc"), "blob:null/abc");
  for (const bad of ["data:text/javascript,1", "https://example.invalid/w.js", "./w.js", "javascript:1", " blob:x"]) {
    assert.throws(() => workerURL(bad), TypeError, bad);
  }
});

test("公開する口は凍結されていて、差し替えられない", () => {
  const M = globalThis.RPDX.markup;
  assert.ok(Object.isFrozen(M));
  assert.throws(() => { "use strict"; M.putMarkup = () => {}; }, TypeError);
});
