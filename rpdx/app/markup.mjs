/* =========================================================================
   RPDX.markup — 画面へ書く唯一の口（SEC-01）
   - 外から来た文字（チーム名・選手名・ラベル・保存データなど）は、必ず文字として表示する。
   - 画面へ書けるのは putMarkup だけ。受け付けるのは markup が作った印付きの値だけで、
     ただの文字列や、同じ形のただの物（JSON から作れるもの）は受け付けない。
   - markup は差し込む値の位置を見分ける:
       文字の位置・引用符で囲んだ属性 … & < > " ' を必ず変換する
       style 属性の中 …………………… cssColor / cssNum が作った値だけ（それ以外は例外）
       URL を取る属性・on… 属性・引用符の無い属性・タグの中の素の位置 … 例外
   - Trusted Types が使えるときは、名前付きの方針 rpdx を 1 つだけ作る（強制はしない）。
     方針はこの中に閉じていて、外からは使えない。
   - DOM 非依存: el は呼び出し側から渡される。node --test で単体テストできる。
   ========================================================================= */
(() => {
  const R = (globalThis.RPDX ??= {});

  const MARKED = new WeakSet();   // markup が作った値
  const CSSV = new WeakSet();     // cssColor / cssNum が作った値

  const mark = (set, s) => {
    const v = Object.freeze({ s, toString() { return s; } });
    set.add(v);
    return v;
  };

  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ESC[c]);

  const URL_ATTRS = new Set([
    "href", "src", "action", "formaction", "xlink:href", "srcset", "imagesrcset", "poster", "data", "background",
    "srcdoc", "ping", "cite", "longdesc", "manifest", "codebase", "archive", "usemap",
  ]);
  // 書いてよい要素。ここに無い要素（script・style・textarea・title・svg・iframe など、中身の読み方が
  // 違う要素や、属性で外を指す要素）は、固定部分にも書けない。足すときは位置の見分けを確かめ直す
  const TAGS = new Set(["div", "span", "b", "i", "br", "h4", "table", "tr", "td", "button", "select", "option", "label", "input"]);
  const WS = /[\t\n\f\r ]/;                     // ページの読み方での空白 5 種（JS の \s より狭い）
  const ATTR_NAME = /^[A-Za-z][-A-Za-z0-9_:.]*$/;

  // 固定部分（値は含まない）を前から順に読み、次の値が入る位置を見分ける。
  // 読んだところまでの状態を持ち越すので、区切りごとに続きから読むだけで済む。
  // 迷う形（注釈・知らない要素・変わった属性名）は、読み違える前に例外にする。
  const fail = (why) => { throw new TypeError("markup: " + why); };
  const scan = (st, chunk) => {
    const n = chunk.length;
    let i = 0;
    while (i < n) {
      const c = chunk[i];
      if (st.state === "text") {
        if (c !== "<") { i++; continue; }
        if (i === n - 1) fail("固定部分の最後に < は置けません");   // 後ろの値や断片の先頭がタグの名前になるため
        const d = chunk[i + 1] || "";
        if (d === "!" || d === "?") fail("注釈や宣言は書けません");
        if (d === "/" || /[A-Za-z]/.test(d)) {
          st.closing = d === "/";
          let k = i + (st.closing ? 2 : 1), name = "";
          while (k < n && /[A-Za-z0-9]/.test(chunk[k])) name += chunk[k++];
          if (!name) fail("タグの名前がありません");
          st.tag = name.toLowerCase();
          if (!TAGS.has(st.tag)) fail(`<${st.tag}> は書けません`);
          if (k < n && !WS.test(chunk[k]) && chunk[k] !== ">" && chunk[k] !== "/") fail("タグの名前が読めません");
          st.state = "tag";
          i = k;
        } else i++;                                // 「a < b」のような文字の < はタグと見なさない
      } else if (st.state === "tag") {
        if (c === ">") { st.state = "text"; i++; continue; }
        if (WS.test(c) || c === "/") { i++; continue; }
        let k = i;
        while (k < n && !WS.test(chunk[k]) && !"/>=\"'<".includes(chunk[k])) k++;
        const name = chunk.slice(i, k);
        if (!name || !ATTR_NAME.test(name)) fail("属性の名前が読めません");
        st.attr = name.toLowerCase();
        i = k;
        while (i < n && WS.test(chunk[i])) i++;
        if (chunk[i] === "=") {
          i++;
          while (i < n && WS.test(chunk[i])) i++;
          st.state = "eq";
        } else if (i >= n) st.state = "afterName";    // 名前のあとで固定部分が終わった（値はここに入れられない）
      } else if (st.state === "afterName") {
        st.state = "tag";                          // 次の固定部分の続きを属性として読む
      } else if (st.state === "eq") {
        if (c === '"') { st.state = "dq"; i++; }
        else if (c === "'") { st.state = "sq"; i++; }
        else st.state = "unq";
      } else if (st.state === "dq" || st.state === "sq") {
        if (c === (st.state === "dq" ? '"' : "'")) st.state = "tag";
        i++;
      } else {                                     // unq: 引用符の無い値
        if (WS.test(c) || c === ">") st.state = "tag"; else i++;
      }
    }
  };
  const contextOf = (st) => {
    switch (st.state) {
      case "text": return { kind: "text" };
      case "dq": return { kind: "attr", name: st.attr };
      case "sq": return { kind: "bad", why: "単引用符の属性" };
      case "eq": case "unq": return { kind: "bad", why: "引用符の無い属性" };
      default: return { kind: "bad", why: "タグの中の素の位置" };
    }
  };

  const textPart = (v) => {
    if (v == null || v === false) return "";   // 「条件 && 値」の偽を「false」と出さない
    if (MARKED.has(v)) return v.s;
    if (Array.isArray(v)) return v.map(textPart).join("");
    return esc(v);
  };

  const attrPart = (v) => {
    if (v == null) return "";
    if (MARKED.has(v)) throw new TypeError("markup: 属性の中に組み立て済みの断片は入れられません");
    if (Array.isArray(v)) throw new TypeError("markup: 属性の中に配列は入れられません");
    return esc(v);
  };

  const stylePart = (v) => {
    if (CSSV.has(v)) return v.s;
    throw new TypeError("markup: style 属性の中には cssColor / cssNum の値だけを入れられます");
  };

  // タグ関数: markup`<b>${name}</b>`
  const markup = (strings, ...vals) => {
    if (!strings || !Array.isArray(strings.raw)) throw new TypeError("markup はタグとして使う");
    const st = { state: "text", tag: "", closing: false, attr: "" };
    let out = strings[0], fixed = strings[0];
    scan(st, strings[0]);
    for (let i = 0; i < vals.length; i++) {
      const c = contextOf(st);
      if (c.kind === "text") out += textPart(vals[i]);
      else if (c.kind === "attr") {
        if (c.name === "style") out += stylePart(vals[i]);
        else if (URL_ATTRS.has(c.name) || c.name.startsWith("on")) throw new TypeError(`markup: ${c.name} 属性には値を入れられません`);
        else out += attrPart(vals[i]);
      } else throw new TypeError(`markup: ${c.why}には値を入れられません`);
      out += strings[i + 1];
      fixed += strings[i + 1];
      scan(st, strings[i + 1]);
    }
    if (/\sstyle\s*=\s*'/i.test(fixed) || /\sstyle\s*=\s*[^"'\s>]/i.test(fixed)) throw new TypeError("markup: style 属性は二重引用符で書く");
    if (st.state !== "text") throw new TypeError("markup: 組み立ての最後がタグの途中です");
    return mark(MARKED, out);
  };

  // 中身の無い印付きの値（条件で何も出さないとき）
  const EMPTY = mark(MARKED, "");

  // 色の出口: # と 16 進 6 桁だけ。合わなければ欄ごとの既定色（既定色も同じ形でなければ例外）
  const HEX6 = /^#[0-9A-Fa-f]{6}$/;
  const cssColor = (v, fallback) => {
    if (typeof fallback !== "string" || !HEX6.test(fallback)) throw new TypeError("cssColor: 既定色は # と 16 進 6 桁で渡す");
    return mark(CSSV, typeof v === "string" && HEX6.test(v) ? v : fallback);
  };

  // 数の出口: 有限の数と決まった単位だけ。数でなければ 0
  const UNITS = new Set(["", "px", "%", "deg", "em", "rem", "s", "ms", "vw", "vh", "fr"]);
  const cssNum = (n, unit = "") => {
    if (!UNITS.has(unit)) throw new TypeError("cssNum: 決まっていない単位");
    const x = typeof n === "number" && Number.isFinite(n) ? n : 0;
    return mark(CSSV, String(x) + unit);
  };

  // Trusted Types の方針（使えるときだけ。強制はしない）
  let policy = null;
  try {
    const tt = globalThis.trustedTypes;
    if (tt && typeof tt.createPolicy === "function") {
      policy = tt.createPolicy("rpdx", {
        createHTML: (s) => s,
        createScriptURL: (u) => {
          if (!/^blob:/.test(String(u))) throw new TypeError("rpdx: 計算役は blob: からだけ作る");
          return u;
        },
      });
    }
  } catch { policy = null; }

  const assertEl = (el) => {
    if (!el || typeof el !== "object") throw new TypeError("書き込む先の要素が無い");
  };

  // 画面へ書く唯一の口。site は呼び出し位置の名前（一覧と照合する）
  const putMarkup = (el, m, site) => {
    assertEl(el);
    if (!MARKED.has(m)) throw new TypeError(`putMarkup(${site}): markup で組み立てた値だけを書ける`);
    el.innerHTML = policy ? policy.createHTML(m.s) : m.s;
  };

  // 文字だけを書く
  const putText = (el, s, site) => {
    assertEl(el);
    el.textContent = s == null ? "" : String(s);
  };

  // CSSOM へ書く。値は cssColor / cssNum が作ったものだけ
  const putStyle = (el, prop, v, site) => {
    assertEl(el);
    if (!CSSV.has(v)) throw new TypeError(`putStyle(${site}): cssColor / cssNum の値だけを書ける`);
    el.style.setProperty(prop, v.s);
  };

  // 計算役の作成に渡す URL（blob: だけ）
  const workerURL = (u) => {
    if (!/^blob:/.test(String(u))) throw new TypeError("計算役は blob: からだけ作る");
    return policy ? policy.createScriptURL(u) : u;
  };

  R.markup = Object.freeze({
    markup, EMPTY, putMarkup, putText, putStyle, cssColor, cssNum, workerURL,
    isMarked: (v) => MARKED.has(v),
    hasPolicy: () => policy !== null,
  });
})();
