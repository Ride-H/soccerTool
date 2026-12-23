// SEC-01 文字の検査: 画面へ書く口が 1 つに保たれ、一覧（secsites.mjs）とコードが一致すること。
// 注釈と文字列の中も含めて数える（書き方を変えて抜けるのを防ぐため）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { WRITE_SITES, COVERAGE_EXCEPTIONS, EXTERNAL_READS, URL_PARAMS } from "./secsites.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const list = (d) => readdirSync(join(root, d)).filter((f) => f.endsWith(".mjs")).map((f) => `${d}/${f}`);
const FILES = [...list("app"), ...list("src"), "app/index.template.html", "build.mjs"];
const SRC = Object.fromEntries(FILES.map((f) => [f, readFileSync(join(root, f), "utf8")]));
const APP_JS = list("app");
const count = (s, re) => (s.match(new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g")) || []).length;
const where = (re) => FILES.flatMap((f) => (count(SRC[f], re) ? [`${f}×${count(SRC[f], re)}`] : []));
const UI = SRC["app/ui.mjs"];
const MK = SRC["app/markup.mjs"];
// 時刻の呼び出しを使うファイルと、そこで名前で渡してよい関数（1 ファイルに 1 つ）
const TIMER_NAMES = { "app/ui.mjs": "wait", "src/danger.mjs": "chunk", "src/physio.mjs": "chunk" };

test("HTML という並びは、書き込み口の中の 3 か所だけ", () => {
  assert.deepEqual(where(/HTML/), ["app/markup.mjs×3"]);
  assert.equal(count(MK, /el\.innerHTML = policy \? policy\.createHTML\(m\.s\) : m\.s;/), 1);
  assert.equal(count(MK, /createHTML: \(s\) => s,/), 1);
});

test("文字を処理として読む口を使わない", () => {
  for (const re of [/createContextualFragment/, /document\s*\.\s*write/, /DOMParser/, /javascript:/i, /setAttribute\(\s*["'`]on/i, /allow-duplicates/, /\beval\s*\(/, /\bFunction\s*\(/]) {
    assert.deepEqual(where(re), [], String(re));
  }
  // 時刻の呼び出しには () => の形で渡す。名前で渡すのは、上の一覧の名前だけ
  for (const f of FILES) {
    const name = TIMER_NAMES[f];
    const other = new RegExp(String.raw`\bset(?:Timeout|Interval)\b(?!\s*\(\s*(?:\(\s*\)\s*=>${name ? String.raw`|${name}\s*,` : ""}))`, "g");
    for (const m of SRC[f].matchAll(other)) {
      const line = SRC[f].slice(0, m.index).split("\n").length;
      assert.fail(`${f}:${line} 時刻の呼び出しには () => の形で渡す（注釈の中の語も数える）: ${SRC[f].slice(m.index, m.index + 40)}`);
    }
    if (!name) continue;
    const once = `${f}: ${name} は時刻の呼び出し用の名前。const ${name} = () => の形で 1 回だけ書く。ほかの変数は別の名前にする`;
    assert.equal(count(SRC[f], new RegExp(String.raw`\b(?:const|let|var)\s+${name}\b`)), 1, once);
    assert.equal(count(SRC[f], new RegExp(String.raw`\bconst\s+${name}\s*=\s*\(\s*\)\s*=>`)), 1, once);
  }
  assert.deepEqual(FILES.filter((f) => /\bset(?:Timeout|Interval)\b/.test(SRC[f])), Object.keys(TIMER_NAMES), "時刻の呼び出しを使うファイルが一覧と違う。足すときは、理由と一緒に一覧を直す");
  assert.deepEqual(where(/srcdoc/), ["app/markup.mjs×1"], "禁止する属性の一覧の中だけ");
});

test("組み立ての中に on で始まる属性を書かず、URL を取る属性に値を入れない", () => {
  for (const f of [...APP_JS, "app/index.template.html"]) {
    assert.equal(count(SRC[f], /<[A-Za-z][^<>]*\son[a-z]+\s*=/), 0, f);
    assert.equal(count(SRC[f], /\s(href|src|action|formaction|srcset|poster)\s*=\s*["']?\$\{/), 0, f);
  }
  assert.equal(count(SRC["app/index.template.html"], /\s(href|src|action|formaction)\s*=/), 0, "ページの雛形は外を指さない");
});

test(".style へは固定の文字か、固定の文字どうしの切り替えだけを代入する", () => {
  const lit = String.raw`"[^"\\]*"`;
  const ok = new RegExp(String.raw`^(?:${lit}|[^?;]+\?\s*${lit}\s*:\s*${lit})$`);
  for (const f of APP_JS) {
    for (const m of SRC[f].matchAll(/\.style\.([A-Za-z]+)\s*=(?!=)\s*([^;\n]+);/g)) {
      assert.match(m[2].trim(), ok, `${f}: .style.${m[1]} = ${m[2]}`);
    }
    assert.equal(count(SRC[f], /\.style\s*\[/), 0, `${f}: 角括弧での代入`);
    assert.equal(count(SRC[f], /\.cssText/), 0, `${f}: cssText`);
    assert.equal(count(SRC[f], /setAttribute\(\s*["'`]style/), 0, `${f}: setAttribute style`);
    assert.equal(count(SRC[f], /Object\.assign\([^)]*\.style/), 0, `${f}: Object.assign`);
    assert.equal(count(SRC[f], /(?<![.\w])style\s*=\s*'/), 0, `${f}: 単引用符の style`);
    assert.equal(count(SRC[f], /(?<![.\w])style\s*=(?!=)\s*[^"'\s]/), 0, `${f}: 引用符の無い style`);
  }
  assert.deepEqual(where(/setProperty\(/), ["app/markup.mjs×1"], "CSSOM へは putStyle だけ");
});

test("値を使って要素を探すときは CSS.escape を通す", () => {
  for (const f of APP_JS) {
    for (const m of SRC[f].matchAll(/(?:querySelector(?:All)?|\$)\(\s*`([^`]*)`/g)) {
      for (const v of m[1].matchAll(/\$\{([^}]*)\}/g)) assert.match(v[1], /^\s*CSS\.escape\(/, `${f}: ${m[0].slice(0, 60)}`);
    }
    const concat = [...SRC[f].matchAll(/(?:querySelector(?:All)?|\$)\(\s*["'][^"']*["']\s*\+\s*([^)]*)\)/g)];
    for (const m of concat) assert.match(m[1], /^CSS\.escape\(/, `${f}: ${m[0].slice(0, 60)}`);
  }
});

test("書き込み口と style は、決まった名前と決まった形でだけ使う", () => {
  const ESCAPED_ASCII = /\\u00(?:3[0-9]|4[1-9A-Fa-f]|5[0-9Aa]|5[Ff]|6[1-9A-Fa-f]|7[0-9Aa]|24)|\\u\{0*(?:3[0-9]|4[1-9A-Fa-f]|5[0-9Aa]|6[1-9A-Fa-f]|7[0-9Aa])\}/;
  assert.deepEqual(where(ESCAPED_ASCII), [], "\\u");
  assert.deepEqual(where(/\\x[0-9A-Fa-f]{2}/), [], "\\x");
  assert.deepEqual(where(/String\.fromCharCode|fromCodePoint|\batob\(|\bReflect\.|globalThis\[|window\[|self\[|document\[/), [], "名前の組み立て");
  assert.deepEqual(where(/["'`]\s*\.\s*to(?:Upper|Lower)Case\(/), [], "文字の変換");
  assert.deepEqual(where(/\[[^\]\n]*["'`][^\]\n]*(?:\+|\.[A-Za-z]+\()[^\]\n]*\]\s*(?:=(?!=)|\()/), [], "組み立てた名前への代入と呼び出し");
  assert.deepEqual(where(/Object\.defineProperty/), ["src/version.mjs×1"], "定義の追加は古い環境の補いの 1 か所だけ");
  for (const f of APP_JS) {
    assert.equal(count(SRC[f], /\.style\s*[;,)]/), 0, `${f}: style`);
    assert.equal(count(SRC[f], /=\s*(?:el|[A-Za-z_$][\w$]*)\.style\s*$/m), 0, `${f}: style`);
  }
  const uses = (UI.match(/\bputMarkup\b(?!\s*\()/g) || []).length;
  assert.equal(uses, 1, "putMarkup は呼ぶ形と、取り出しの 1 か所だけ");
  for (const f of APP_JS.filter((f) => f !== "app/markup.mjs" && f !== "app/ui.mjs")) assert.equal(count(SRC[f], /\bputMarkup\b/), 0, f);
  for (const f of APP_JS.filter((f) => f !== "app/markup.mjs")) assert.equal(count(SRC[f], /<\$\{/), 0, `${f}: 固定部分の最後に < を置かない`);
  assert.equal(count(SRC["app/markup.mjs"], /<\$\{/), 1, "markup.mjs の 1 か所は例外の文");
});

test("外とのやり取りの口は決まった所だけで、数も決まっている", () => {
  assert.deepEqual(where(/localStorage\s*\[|sessionStorage|indexedDB|document\.cookie|serviceWorker|caches\./), [], "保存");
  for (const f of APP_JS) {
    for (const m of SRC[f].matchAll(/localStorage\.([A-Za-z]+)/g)) assert.ok(["getItem", "setItem", "removeItem"].includes(m[1]), `${f}: localStorage.${m[1]}`);
  }
  assert.deepEqual(where(/\.text\(\s*\)|\.arrayBuffer\(|\.stream\(\)|readAsDataURL|readAsArrayBuffer|readAsBinaryString/), [], "ファイル");
  assert.equal(count(UI, /readAsText\(/), 2);
  assert.deepEqual(where(/addEventListener\(\s*["'`]message|\bonmessage\s*=/), ["app/ui.mjs×2"], "受け取り");
  assert.equal(count(UI, /\.onmessage\s*=/), 2);
  assert.deepEqual(where(/postMessage\(/), ["app/ui.mjs×3"], "送るのは計算役への 3 か所だけ");
  assert.deepEqual(where(/new Worker\(/), ["app/ui.mjs×1"], "計算役は 1 か所で作る");
  assert.deepEqual(where(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|\bimport\(|window\.open\(|\bopen\(\s*["'`]|RTCPeerConnection|BroadcastChannel|SharedWorker/), [], "通信");
  assert.deepEqual(where(/(?<![.\w$])open\s*\(/), [], "通信");
  assert.deepEqual(where(/new (?:Image|Audio|Video)\(|\.src\s*=|\.srcset\s*=|\.action\s*=|\.formAction\s*=|\.ping\s*=(?!=)|\.poster\s*=(?!=)|\.submit\(/), [], "読み込みと送信");
  assert.deepEqual(where(/createElementNS|setAttributeNS/), [], "名前空間つき");
  assert.deepEqual(where(/createAttribute|AttributeNode|NamedItem|\battributes\b/), [], "属性は markup か setAttribute で書く。attributes という語は、ほかの意味（3D の入れ物・見張りの設定・英語の表示）でも使わない（注釈の中の語も数える）");
  assert.deepEqual(where(/\[\s*["'`](?:href|src|srcset|action|formAction|formaction|srcdoc|ping|poster|location)["'`]\s*\]/), [], "角かっこの名前");
  assert.deepEqual(where(/Object\.assign\([^;]*?\b(?:href|src|srcset|action|formAction|ping|poster|srcdoc)\s*:/), [], "まとめての代入");
  for (const f of APP_JS) assert.equal(count(SRC[f], /\bhref\s*:/), 0, `${f}: href`);
  assert.deepEqual(where(/prototype\.[\w$.]*\.(?:call|apply)\(/), ["src/version.mjs×1"], "古い環境の補いの 1 か所だけ");
  // location は読むだけ（引数の search と、http か file かの protocol）。GLSL の layout(location=…) は別物
  for (const f of APP_JS) {
    const rest = SRC[f].replace(/layout\(location=\d+\)/g, "").replace(/\blocation\.(?:search|protocol)\b/g, "").replace(/\bg\.location \?/g, "");
    assert.equal(count(rest, /\blocation\b/), 0, `${f}: location`);
  }
  assert.deepEqual(where(/(?<!\brole\s*=\s*["']|["']role["']\s*,\s*["'])\bnavigation\b/), [], "画面の移動はしない。navigation は role の値としてだけ書ける（注釈の中の語も数える）");
  for (const m of UI.matchAll(/setAttribute\(\s*([^,)]*)/g)) assert.ok(/^["'](?:role|aria-[a-z]+)["']$/.test(m[1].trim()), `setAttribute(${m[1]})`);
  assert.deepEqual(APP_JS.flatMap((f) => [...SRC[f].matchAll(/setAttribute\(/g)].length && f !== "app/ui.mjs" ? [f] : []), [], "setAttribute は ui.mjs だけ");
  assert.deepEqual(where(/setAttribute(?!\()/), [], 'setAttribute は、要素に続けて setAttribute("role" か "aria-…", 値) の形で書く（注釈の中の語も数える）');
  const TAGS = new Set(["canvas", "a", "b", "button", "div", "span"]);
  for (const f of APP_JS) {
    for (const m of SRC[f].matchAll(/createElement\(\s*([^)]*)\)/g)) {
      const t = /^["']([a-z0-9]+)["']$/.exec(m[1].trim());
      assert.ok(t && TAGS.has(t[1]), `${f}: createElement(${m[1]})`);
    }
  }
  assert.deepEqual(where(/href/i), ["app/markup.mjs×2", "app/ui.mjs×1"], "href は、書き出しの 1 か所と禁止の一覧だけ。書き出しを足すときは downloadText を通す（注釈の中の語も数える）");
  assert.deepEqual(where(/\.href\s*=/), ["app/ui.mjs×1"], "href");
  assert.match(UI, /\.href\s*=\s*url\b/, "書き出しの href は自分で作った blob の URL");
});

test("実行率の例外にした画面の書き込みは、その場の固定の組み立てか、文字だけ", () => {
  for (const [name] of Object.entries(COVERAGE_EXCEPTIONS)) {
    const c = calls.find((x) => x.name === name);
    assert.ok(c, `${name} がコードにある`);
    if (c.fn === "putMarkup") {
      assert.match(c.text, /^putMarkup\(\s*[\w$.]+\s*,\s*markup`[^`$]*`\s*,\s*["']\w+["']\s*\)?$/, `${name}: 固定の組み立てをその場で渡す`);
    } else assert.equal(c.fn, "putText", `${name} は文字だけを書く`);
  }
});

test("書き込み口と方針の宣言はそれぞれ 1 か所", () => {
  assert.deepEqual(where(/\b(?:const|let|var|function)\s+markup\b/), ["app/markup.mjs×1"]);
  assert.deepEqual(where(/(?<![.\w])markup\s*=(?!=)/), ["app/markup.mjs×1"], "同じ名前の変数を作らない");
  assert.deepEqual(where(/(?<![.\w])putMarkup\s*=(?!=)/), ["app/markup.mjs×1"]);
  assert.deepEqual(where(/=\s*R\.markup\b|globalThis\.RPDX\.markup\b/), ["app/ui.mjs×1"], "取り出しは画面の層で 1 回");
  assert.deepEqual(where(/createPolicy\(/), ["app/markup.mjs×1"]);
  assert.equal(count(MK, /createPolicy\("rpdx",/), 1, "方針の名前は rpdx だけ（default は作らない）");
  assert.deepEqual(where(/\bnew\s+Worker\(/), ["app/ui.mjs×1"]);
  assert.match(UI, /new\s+Worker\(\s*R\.markup\.workerURL\(|new\s+Worker\(\s*workerURL\(/, "計算役の URL は workerURL を通す");
});

// ui.mjs の put*(…, "名前") を、括弧の対応を見て取り出す
const calls = (() => {
  const out = [];
  for (const m of UI.matchAll(/\b(putMarkup|putText|putStyle)\(/g)) {
    let i = m.index + m[0].length, depth = 1, q = null;
    while (depth > 0 && i < UI.length) {
      const c = UI[i];
      if (q) { if (c === "\\") i++; else if (c === q) q = null; }
      else if (c === '"' || c === "'" || c === "`") q = c;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
      i++;
    }
    const name = /,\s*"([A-Za-z0-9_-]+)"\s*\)$/.exec(UI.slice(m.index, i));
    out.push({ fn: m[1], name: name && name[1], text: UI.slice(m.index, i) });
  }
  return out;
})();

test("画面へ書く所が一覧（WRITE_SITES）と一致する（呼び出しの位置ごとに名前が一意）", () => {
  const KIND = { putMarkup: "markup", putText: "text", putStyle: "style" };
  assert.ok(calls.every((c) => c.name), "どの呼び出しにも名前がある");
  const names = calls.map((c) => c.name);
  assert.equal(new Set(names).size, names.length, "名前は一意");
  assert.deepEqual(Object.fromEntries(calls.map((c) => [c.name, KIND[c.fn]])), { ...WRITE_SITES });
  for (const k of Object.keys(COVERAGE_EXCEPTIONS)) assert.ok(Object.hasOwn(WRITE_SITES, k), `例外 ${k} は一覧にある`);
  for (const f of APP_JS.filter((f) => f !== "app/ui.mjs" && f !== "app/markup.mjs")) {
    assert.equal(count(SRC[f], /\b(putMarkup|putText|putStyle)\(/), 0, `${f} は画面へ書かない`);
  }
});

test("色と数の出口は決まった所だけで使う", () => {
  assert.deepEqual(where(/\bcssColor\(/), ["app/ui.mjs×3"]);
  assert.equal(count(UI, /const seriesCss = .*cssColor\(/), 1);
  assert.equal(count(UI, /const goldCss = cssColor\(/), 1);
  assert.equal(count(UI, /const kitCss = .*cssColor\(/), 1);
  assert.equal(count(UI, /\bcssNum\(/), 9, "cssNum の数（足したら一覧も見直す）");
});

test("外から読む所が一覧（EXTERNAL_READS）と一致し、通る確認が書いてある", () => {
  const READ = /JSON\.parse\(|\.getItem\(|\brd\.result\b|URLSearchParams\(|location\.search/;
  for (const r of EXTERNAL_READS) {
    const f = "app/" + r.file;
    assert.equal(SRC[f].split(r.key).length - 1, 1, `${r.file}: 「${r.key}」が 1 か所`);
    assert.ok(r.via, "通る確認を書く");
  }
  for (const f of APP_JS.filter((f) => f !== "app/markup.mjs")) {
    const keys = EXTERNAL_READS.filter((r) => "app/" + r.file === f).map((r) => r.key);
    SRC[f].split("\n").forEach((line, i) => {
      if (READ.test(line)) assert.ok(keys.some((k) => line.includes(k)), `${f}:${i + 1} が一覧に無い: ${line.trim().slice(0, 80)}`);
    });
  }
  assert.equal(count(UI, /new FileReader\(\)/), 2, "ファイルを読む所は 2 つ");
  assert.deepEqual(where(/location\.hash|document\.cookie|window\.name|\.dataTransfer\.getData/), []);
});

test("URL の引数が一覧（URL_PARAMS）と一致する", () => {
  assert.equal(count(UI, /urlq\.(?:get|has)\(\s*[^"\s]/), 0, "引数の名前は固定の文字");
  const used = new Set([...UI.matchAll(/urlq\.(?:get|has)\(\s*"([^"]+)"/g)].map((m) => m[1]));
  assert.deepEqual([...used].sort(), Object.keys(URL_PARAMS).sort());
});
