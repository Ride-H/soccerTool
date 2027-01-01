// 画面の使いやすさ・見やすさを**測る**道具（目視だけに頼らない）。
//   node rpdx/tools/ui-probe.mjs [--url=...] [--w=390] [--h=844] [--scene=名前の一部]
//   終了: 0 = 全部の画面を測れて、指摘なし ／ 1 = 全部を測れたが、指摘が在る ／ 2 = 測れなかった画面が在るか、途中で止まった
//   **測れなかった画面は、合格に数えない**（#262）。開けない・操作部が無い・途中で止まった、は、画面の名前と訳を終わりにまとめて出す
//
// 見るもの:
//   1. 操作標的の大きさ — 試合を見ながら押すボタンは 44px 以上（Apple HIG / WCAG 2.5.5 の目安）
//   2. 文字の大きさ     — 本文が 11px 未満だと高校生でもスタンドで読めない
//   3. 文字と背景のコントラスト比 — WCAG AA（本文 4.5:1 / 大きい文字 3:1）
//   4. 横スクロールの発生 — 幅の狭い端末で画面外へはみ出していないか
//   5. 指の送り         — スマホの並びで、左の引き出しの名簿・交代の一覧の上から指で送れるか（#337）
// 端末幅は既定でスマートフォン（390×844）。現地でスマホを持って使うのが中核の使い方のため。
//
// 【画面ごとに測る（2026-08-04 改訂）】
// 旧版は「ライブバーが出ていたらライブバーだけ」を測っていた（scope = liveVisible ? live : body）。
// 既定 URL も ?live=1 だったため、**分析画面は一度も測られていなかった**。
// ここでは引き出し・下部シートを 1 つずつ開いて、画面（シーン）ごとに測る。
//
// 閉じている引き出しの中身を「画面外」と数えない。開いていないものは、その画面には
// 存在しないものとして扱う（閉じた引き出しを不具合として数えると、本物の不具合が埋もれる）。
import { launch } from "../test/visual/cdp.mjs";
import { isMain } from "./ismain.mjs";

const arg = (k, d) => { const a = process.argv.find((s) => s.startsWith(`--${k}=`)); // 値に = を含む（URL 等）ので split は使わない
  return a ? a.slice(a.indexOf("=") + 1) : d; };
const W = +arg("w", 390), H = +arg("h", 844);
const URL_ = arg("url", `file://${new URL("../../dist/rpdx.html", import.meta.url).pathname}?play=0`);
const only = arg("scene", "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const READY_LIMIT_MS = 40000;   // アプリの起動を待つ上限

// 例外の文。1 行目だけ・200 字まで（呼び出しの跡や、送った式の全部を出さない）
const why = (e) => String((e && e.message) || e || "例外").split("\n")[0].slice(0, 200);

// すべての引き出し・シートを閉じた状態へ戻す（シーン間で状態を持ち越さない）。
// 見えているかの見方 probeSee も、ここで画面に置く（操作部・引き出し・PK 戦が、同じ物を使う）
//   inWin = 四角の端が 4 つとも窓の中（ゆとり 0.5px） / boxIn = 在って、隠れておらず、全部が窓の中 / onWin = 隠れておらず、窓に 1px 以上かかっている
const RESET = `(() => {
  const q = (s) => document.querySelector(s);
  const shown = (el) => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e);
    if (s.display === "none" || s.visibility === "hidden" || s.opacity === "0") return false; } return true; };
  const inWin = (r) => r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && r.left >= -0.5 && r.right <= innerWidth + 0.5;
  const boxIn = (s) => { const el = q(s); if (!el || !shown(el)) return false; const r = el.getBoundingClientRect(); return r.width >= 1 && r.height >= 1 && inWin(r); };
  const onWin = (s) => { const el = q(s); if (!el || !shown(el)) return false; const r = el.getBoundingClientRect();
    return Math.min(r.right, innerWidth) - Math.max(r.left, 0) >= 1 && Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) >= 1; };
  globalThis.probeSee = { shown, inWin, boxIn, onWin };
  for (const s of ["#dockL", "#dockR"]) q(s) && q(s).classList.remove("shown");
  for (const s of ["#viewbar", "#timelineWrap"]) q(s) && q(s).classList.remove("open");
  q("#inspector") && q("#inspector").classList.remove("open");
  const lb = q("#liveBar");
  if (lb && getComputedStyle(lb).display !== "none" && q("#btnLive")) q("#btnLive").click();
  // 編集は、ライブを閉じたあとに閉じる。残すと、次の画面に編集の帯が重なる
  if (q("#editBar") && q("#editBar").classList.contains("open") && q("#editExit")) q("#editExit").click();
  return "ok";
})()`;

// 測る画面。open は「その画面を出す操作」。途中で止まれば「開けなかった」= 測れなかったに数える（終了 2）。
// mustSee: その画面を開いた目的を果たすために、**スクロールせずに見えていなければ**
// ならない操作部。これを宣言しないと、開いたのに画面外にある操作を見逃す
// （#195: PK パネルが下端の 300px 超はみ出したまま指摘 0 件だった）。
//
// 引き出し（dockL/dockR）に mustSee を置かないのは意図的。あれは縦スクロールする一覧で、
// はみ出しが正常だから。**一覧はスクロールしてよい／操作盤はスクロールさせない**の区別。
// 代わりに opens で、開いたあとに箱そのものが画面の中に出たことを見る（出てこなければ、測れなかったに数える）。
function holdScene(name, box, open, after = "") {
  const B = JSON.stringify(box);
  return { name, open, scope: box, mustSee: [`${box} .btn:not(.danger)`, `${box} .btn.danger`],
    hold: `(() => { const b = document.querySelector(${B}); const bad = [];
      if (!b || getComputedStyle(b).display === "none") return JSON.stringify(["選択の箱が出ていない: ${box}"]);
      const a = document.activeElement;
      if (!b.contains(a)) bad.push("フォーカスが箱の外: " + (a ? (a.id || a.className || a.tagName) : "なし"));
      const m = b.querySelector("[role=alert]");
      if (!m || !m.textContent.trim()) bad.push("箱の文が role=alert でない");
      if (b.querySelectorAll("button").length !== 2) bad.push("箱のボタンが 2 つでない: " + b.querySelectorAll("button").length);
      return JSON.stringify(bad); })()`,
    close: `(() => { const d = document.querySelector(${B} + " .btn.danger"); if (d) d.click(); ${after}; return "ok"; })()` };
}

// 画面の中で使う部品。覆われていないか・四角の全部が、窓と、中を送る親の枠の中に在るか
const PARTS = `
  const q = (s) => document.querySelector(s);
  const at = (el, x, y) => { const t = document.elementFromPoint(x, y); return !!t && (t === el || el.contains(t)); };
  const press = (s, why) => { const el = q(s); if (!el) return [why + "が無い"]; const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
    return r.width > 0 && at(el, x, y) ? [] : [why + "が押せない（前面は " + ((document.elementFromPoint(x, y) || {}).id || (document.elementFromPoint(x, y) || {}).className || "画面の外") + "）"]; };
  const whole = (el) => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return "出ていない";
    const box = [[0, 0, innerWidth, innerHeight, "窓"]];
    for (let e = el.parentElement; e; e = e.parentElement) { const s = getComputedStyle(e); if (/auto|scroll|hidden/.test(s.overflowX + s.overflowY)) { const p = e.getBoundingClientRect(); box.push([p.left, p.top, p.right, p.bottom, e.id || e.className || e.tagName]); } }
    const out = box.find(([l, t, rr, b]) => r.left < l - 0.5 || r.top < t - 0.5 || r.right > rr + 0.5 || r.bottom > b + 0.5);
    return out ? out[4] + " の枠から出ている（上" + Math.round(r.top) + " 下" + Math.round(r.bottom) + " / 枠 " + Math.round(out[1]) + "〜" + Math.round(out[3]) + "）" : ""; };`;
// 事実とモデルの区別の札（横向きのとき）。5 点（真ん中と、辺の真ん中から 2px 内側。角が丸いので、すみは使わない）が、どれも札に当たる
const EST = `(() => { ${PARTS}
  const bad = [];
  for (const id of ["estChip", "calibChip"]) { const el = q("#" + id), r = el.getBoundingClientRect(), x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
    const miss = [[x, y], [x, r.top + 2], [x, r.bottom - 2], [r.left + 2, y], [r.right - 2, y]].filter(([a, b]) => !at(el, a, b)).length;
    if (r.width < 1 || miss) bad.push("「推定」の札が見えない: 「" + el.textContent + "」 5 点のうち " + (r.width < 1 ? 5 : miss)); }
  return JSON.stringify(bad); })()`;

// ライブの、選ぶ欄（交代・時計合わせ・アディショナルタイム）。横向きで、開いた直後に、見出し・番号の全部・終わりのボタンが、送らずに見えて押せること（#333）。
// 測るのは欄の中だけ（scope）。帯が動いて、上に残る知らせの下に入った出来事のボタンは、送れば押せる。送る前の形は「ライブ実況バー」で測っている。
// hold と close は、何も開いていない形でも止まらない。
// then: 開いてから wait ミリ秒あとに、2 つ目の手（act）を押す。続けて押すと、2 度押しを防ぐ 0.4 秒の間なので効かない。できなければ、open と同じ「開けなかった」
function pickScene(name, key, head, count, last, press, then) {
  return { name, phone: true, scope: "#liveSubPick", holdName: name, then,
    open: `(() => { document.querySelector("#btnLive").click(); document.querySelector("#liveTeams .btn").click(); document.querySelector("#liveStart").click();
      ${press}; return "ok"; })()`,
    hold: `(() => { ${PARTS} const bad = [], box = q("#liveSubPick"), kids = box && getComputedStyle(box).display !== "none" ? [...box.children] : [];
      const i = kids.map((k) => k.classList.contains("hint")).lastIndexOf(true), h = kids[i], end = kids[kids.length - 1];
      if (!h || !h.textContent.startsWith(${JSON.stringify(head)})) return JSON.stringify([${JSON.stringify(`見出し「${head}」が出ていない`)}]);
      const seen = (el) => { const r = el.getBoundingClientRect(), x = r.left + r.width / 2; return !whole(el) && [r.top + 2, r.top + r.height / 2, r.bottom - 2].every((y) => at(el, x, y)); };
      const nums = kids.slice(i).filter((k) => k.classList.contains("live-nums")).flatMap((k) => [...k.querySelectorAll("button")]), n = nums.filter(seen).length;
      if (!seen(h)) bad.push(${JSON.stringify(`見出し「${head}」が、送らないと見えない`)});
      if (nums.length !== ${count} || n !== ${count}) bad.push(${JSON.stringify(key)} + " " + n + "／" + nums.length + "（送らずに押せる数。要るのは ${count}）");
      if (!end || end.textContent !== ${JSON.stringify(last)}) bad.push(${JSON.stringify(`「${last}」が無い`)}); else if (!seen(end)) bad.push(${JSON.stringify(`「${last}」が、送らないと押せない`)});
      const log = q("#liveLog"), r = log.getBoundingClientRect(), b = q("#liveBar").getBoundingClientRect();
      if (r.height < 11 || r.top < b.top || ![2, 9, 16].every((y) => at(log, r.left + r.width / 2, r.top + y))) bad.push("知らせの始めの行が見えない");
      return JSON.stringify(bad); })()`,
    // 欄は閉じずに「✕ 終了」を押す（「閉じる」を先に押すと、そのあとの 0.4 秒は「✕ 終了」が効かない）
    close: `(() => { const bad = [], key = "rpdx.live.autosave.v1", bar = document.querySelector("#liveBar"), on = () => !!bar && getComputedStyle(bar).display !== "none";
      if (on()) document.querySelector("#liveExit").click(); localStorage.removeItem(key);
      if (on()) bad.push("「✕ 終了」で、ライブの帯が閉じない"); if (localStorage.getItem(key) !== null) bad.push("端末の保存が残る");
      return JSON.stringify(bad); })()` };
}
const SUB = `[...document.querySelectorAll("#liveEvents button")].find((x) => x.textContent.includes("交代")).click()`;

// PK 戦の間は消える欄（要件 UX-07）。入る前に見えていたことを probePk に覚えてから、入る
const PK_GONE = { "#dockR": "危険度の欄（#dockR）", "#timelineWrap": "時間軸（#timelineWrap）" };
const PK_KEYS = JSON.stringify(Object.keys(PK_GONE));
const PK_LEFT = `JSON.stringify({ was: globalThis.probePk, left: ${PK_KEYS}.filter((s) => probeSee.onWin(s)) })`;
// PK 戦の試合時刻。終わりは、アプリが使う関数を通さずに、試合の時刻の表から取る（同じ誤りを、両方で見落とさないため）。
// 差は「0.5 秒以内だと言えないとき」に当てる（数でない値は、「0.5 秒を超える」の形だと当たらずに過ぎる）。
// 数かどうかは画面の中で決めて、字で返す（数でない値は、受け渡しの間に別の値へ替わる）
const PK_TIME = `(() => { const A = RPDX.app, T = A.match.time, end = (T.h4 || T.h3 || T.h2).end, el = document.querySelector("#clock");
  if (!el || !probeSee.shown(el)) return JSON.stringify({ none: true });
  const want = RPDX.engine.clockAt(A.match, end).disp, said = el.textContent, gap = Math.abs(A.t - end), off = !(gap <= 0.5);
  const more = !Number.isFinite(A.t) || !Number.isFinite(end) ? "・画面の中の時刻か、試合の終わりが、数でない"
    : said === want ? "・画面の中の時刻は、終わりと " + gap.toFixed(1) + " 秒ちがう" : "";
  return JSON.stringify({ wrong: off || said !== want, say: "PK 戦の試合時刻が、試合の終わりでない: 「" + said + "」（終わりは「" + want + "」）" + more }); })()`;

const SCENES = [
  // est: 横向きのとき、「推定」の札 2 つが見えていることも測る（ひな形の試合は未較正なので、2 つとも出る）
  { name: "分析画面（初期表示）", open: `"ok"`, est: true },
  // land: 幅が高さより大きいときだけ測る。縦の編集の帯は、まだ基準に届かない（#274 で直して、land を外す）
  { name: "編集の帯（横向き）", land: true, open: `document.querySelector("#btnEdit").click(), "ok"`, mustSee: ["#editSave", "#editExit"] },
  { name: "左の引き出し（名簿・配置・交代）", open: `document.querySelector("#toggleL").click(), "ok"`, opens: "#dockL" },
  { name: "右の引き出し（危険度・算定）", open: `document.querySelector("#toggleR").click(), "ok"`, opens: "#dockR" },
  { name: "表示切替バー", open: `document.querySelector("#viewToggle").click(), "ok"`, mustSee: ["#viewbar .cam"] },
  { name: "危険度タイムライン", open: `document.querySelector("#tlToggle").click(), "ok"`, mustSee: ["#btnPlay"], est: true },
  { name: "選手インスペクタ", open: `document.querySelector("#inspector").classList.add("open"), "ok"`, mustSee: ["#inspClose"], est: true },
  { name: "ライブ実況バー", open: `document.querySelector("#btnLive").click(), "ok"`, mustSee: ["#liveStart", "#liveUndo"], est: true },
  // 横向きでは、右の欄が 2 つ重なる（#297）。選手の欄が前で、× を押すとライブの帯に戻る。窓は、さらに前
  // 測るのは選手の欄の中だけ（後ろのライブの帯が覆われるのは、決めたとおり。帯は「ライブ実況バー」で測っている）
  { name: "ライブ中に選手を選んだ形", phone: true, est: true, holdName: "右の欄", scope: "#inspector",
    open: `(() => { document.querySelector("#btnLive").click(); document.querySelector("#liveTeams .btn").click(); document.querySelector("#liveStart").click();
      [...document.querySelectorAll("#liveEvents button")].find((x) => x.textContent === "⚽ 得点").click();
      document.querySelector("#plist .prow").click(); return "ok"; })()`,
    mustSee: ["#inspClose"],
    hold: `(() => { ${PARTS} const box = q("#inspector"); if (!box.classList.contains("open")) return JSON.stringify(["選手の欄が開いていない"]);
      const bad = press("#inspClose", "×"); q("#inspEditBtn").scrollIntoView({ block: "nearest" }); bad.push(...press("#inspEditBtn", "「選手を編集」"), ...press("#inspClose", "送ったあとの ×")); box.scrollTop = 0; return JSON.stringify(bad); })()`,
    close: `(() => { ${PARTS} const bad = [], m = q("#modalCustom");
      q("#btnCustom").click(); bad.push(...press("#modalCustom .close", "「カスタム」の窓の ✕")); m.classList.remove("open"); bad.push(...press("#inspClose", "窓を閉じたあとの ×"));
      q("#inspClose").click(); bad.push(...press("#liveUndo", "× のあとの「取消」"));
      const n = (JSON.parse(localStorage.getItem("rpdx.live.autosave.v1") || "{}").live || { events: [] }).events.length; if (n !== 1) bad.push("記録が 1 つでない: " + n);
      q("#liveExit").click(); localStorage.removeItem("rpdx.live.autosave.v1"); return JSON.stringify(bad); })()` },
  // 編集とライブは同時に開かない（#208）。帯が重なると、どちらかが押せなくなる
  { name: "編集を開いてからライブを開く", open: `(document.querySelector("#btnEdit").click(), globalThis.probeEdited = document.querySelector("#editBar").classList.contains("open"), document.querySelector("#btnLive").click(), "ok")`,
    mustSee: ["#liveStart", "#liveUndo"], holdName: "編集",
    hold: `JSON.stringify([...(globalThis.probeEdited ? [] : ["ライブを開く前に、編集が開いていない"]), ...(document.querySelector("#editBar").classList.contains("open") ? ["ライブを開いても、編集が開いたまま"] : [])])` },
  { name: "PK コース記録", pk: true,
    open: `(document.querySelector("#btnLive").click(), globalThis.probePk = ${PK_KEYS}.filter((s) => probeSee.boxIn(s)), document.querySelector("#livePk").click(), "ok")`,
    mustSee: ["#pkGrid", "#pkOk", "#pkNg"] },
  // 試合中の PK は、ライブの帯の中に出る。横向きでは、知らせ・チーム・コース・○ ✕ を、送らずに押せること（#297）。縦は、送って押す並びのまま
  { name: "試合中の PK", phone: true, holdName: "試合中の PK",
    // 試合を始めた形で測る（始める前だけ在る名前の欄は、格子の下に送って出る物なので）
    open: `(document.querySelector("#btnLive").click(), document.querySelector("#liveTeams .btn").click(), document.querySelector("#liveStart").click(),
      document.querySelector("#livePk").click(), document.querySelector('#pkKind [data-pkkind="match"]').click(), "ok")`,
    hold: `(() => { ${PARTS} const bad = [];
      for (const s of ["#liveLog", "#liveTeams .btn", "#pkGrid", "#pkOk", "#pkNg"]) { const all = [...document.querySelectorAll(s)]; if (all.length !== (s === "#liveTeams .btn" ? 2 : 1)) bad.push(s + " の数: " + all.length);
        for (const el of all) { const why = whole(el); if (why) bad.push("送らないと見えない: " + s + "（" + why + "）"); } }
      return JSON.stringify(bad); })()`,
    // 記録の種類を PK 戦へ戻す（次の画面へ持ち越さない）。戻すと全画面に入るので、閉じて、印が残らないことを見る
    close: `(() => { document.querySelector('#pkKind [data-pkkind="shootout"]').click(); document.querySelector("#livePk").click();
      const left = ["pk-mode", "pk-open"].filter((c) => document.body.classList.contains(c)).map((c) => "閉じても印が残る: " + c);
      document.querySelector("#liveExit").click(); localStorage.removeItem("rpdx.live.autosave.v1"); return JSON.stringify(left); })()` },
  pickScene("交代の欄（退く選手）", "退く", "退く選手", 11, "やめる", SUB),
  pickScene("交代の欄（入る選手）", "入る", "入る選手", 7, "やめる", SUB, { wait: 500, act: `document.querySelectorAll("#liveSubPick .live-nums button")[1].click()` }),
  pickScene("時計合わせの欄", "時計", "中継の経過時間", 7, "閉じる", `document.querySelector("#liveSync").click()`),
  pickScene("アディショナルタイムの欄", "AT", "アディショナルタイム", 4, "閉じる", `document.querySelector("#liveAt").click()`),
  // 端末の保存を読み込めなかったときの選択の箱（SEC-01）。通常の起動では出ないので、読めない保存を入れてから出す。
  // 測るのは箱の中だけ（scope）。箱のまわりの画面は上の画面で測っている。覆われているかは画面全体で判定する。
  // hold: 出した直後にフォーカスが箱の中にあり、文が role="alert" であることも確かめる。
  // close: 「破棄して続ける」で箱を閉じ、入れた保存を消す（次の画面へ持ち越さない）。
  holdScene("保存を断った選択（シナリオの保存枠）", "#bundleHold",
    `(localStorage.setItem("rpdx.scenario.v1", "{"), document.querySelector("#btnCustom").click(),
      document.querySelector("#bundleRestore").click(), "ok")`,
    `document.querySelector("#modalCustom").classList.remove("open")`),
  holdScene("保存を断った選択（ライブの帯）", "#liveHold",
    `(localStorage.setItem("rpdx.live.autosave.v1", "{"), document.querySelector("#btnLive").click(), "ok")`),
  holdScene("保存を断った選択（PK の記録）", "#pkHold",
    // PK の画面は、ライブを出入りしても開いたままのことがある。開き直して、開くときの確認を通す
    `(() => { localStorage.setItem("rpdx.shootouts.v1", "{}"); document.querySelector("#btnLive").click();
      const pk = document.querySelector("#livePk");
      if (getComputedStyle(document.querySelector("#pkPanel")).display !== "none") pk.click();
      pk.click(); return "ok"; })()`),
];

const probeFor = (mustSee, scope) => `(() => {
  const MUST = ${JSON.stringify(mustSee || [])};
  const ROOT = ${JSON.stringify(scope || "")} ? document.querySelector(${JSON.stringify(scope || "")}) : document;
  if (!ROOT) return JSON.stringify({ targets: [], texts: [], hidden: 0, unseen: [], lost: [], scrollX: false, missing: true,
    scrollW: 0, winW: window.innerWidth, winH: window.innerHeight });
  const { shown, inWin } = probeSee;
  const lum = (c) => { const m = c.match(/[\\d.]+/g).map(Number);
    const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
  // 背景色は「一番手前の不透明でない色」ではなく、**下地と合成した実際の色**を返す。
  // 半透明の重ね（例: 選択中ボタンの薄い金 rgba(200,169,110,0.09)）を不透明として
  // 読むと、下地が暗いのに明るい色として扱われ、コントラスト比が実際より低く出る。
  const bgOf = (el) => {
    const stack = [];
    for (let e = el; e; e = e.parentElement) {
      const m = (getComputedStyle(e).backgroundColor || "").match(/[\\d.]+/g);
      if (!m) continue;
      const a = m.length > 3 ? +m[3] : 1;
      if (a <= 0) continue;
      stack.push([+m[0], +m[1], +m[2], a]);
      if (a >= 1) break;                     // ここで下が見えなくなる
    }
    let [r, g, b] = stack.length && stack[stack.length - 1][3] >= 1
      ? stack.pop().slice(0, 3) : [11, 15, 22];   // 一番下の不透明色（無ければページ地色）
    for (let i = stack.length - 1; i >= 0; i--) {  // 下から順に重ねる
      const [sr, sg, sb, sa] = stack[i];
      r = sr * sa + r * (1 - sa); g = sg * sa + g * (1 - sa); b = sb * sa + b * (1 - sa);
    }
    return \`rgb(\${Math.round(r)}, \${Math.round(g)}, \${Math.round(b)})\`;
  };
  // 親のスクロール領域の外へ出ている（横スクロールしないと見えない）要素は、
  // 「その画面に出ているもの」として数えない。数えると、実際にはそこに描かれていない
  // 要素の中心が別の要素に当たり、「覆われて押せない」として大量に誤検出される。
  const clippedByScroll = (el) => {
    const r = el.getBoundingClientRect();
    for (let e = el.parentElement; e; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (!/auto|scroll|hidden/.test(s.overflowX + s.overflowY)) continue;
      const p = e.getBoundingClientRect();
      const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      if (cx < p.left - 0.5 || cx > p.right + 0.5 || cy < p.top - 0.5 || cy > p.bottom + 0.5) return true;
    }
    return false;
  };
  const out = { targets: [], texts: [], hidden: 0, unseen: [], lost: [],
    scrollX: document.documentElement.scrollWidth > window.innerWidth + 1,
    scrollW: document.documentElement.scrollWidth, winW: window.innerWidth, winH: window.innerHeight };
  // 入力欄も「押す/触る」標的。ボタンだけ見ていると、小さすぎる入力欄を見逃す。
  for (const b of ROOT.querySelectorAll("button, input:not([type=hidden]), select, textarea")) {
    const r = b.getBoundingClientRect();
    if (r.width < 1 || !shown(b)) continue;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    // 中心が画面の外＝この画面には出ていない（閉じた引き出しの中身など）。不具合ではない。
    if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight || clippedByScroll(b)) { out.hidden++; continue; }
    const st = getComputedStyle(b);
    // 押せるか: 中心の実際の当たり判定が自分（か子）であること。
    // 大きさとコントラストだけ見ても、他のパネルに覆われていたら押せない。
    const hit = document.elementFromPoint(cx, cy);
    const covered = !(hit && (hit === b || b.contains(hit)));
    // 端が画面からはみ出しているか。ただし**スクロールして持ってこられる方向**は不備ではない
    // （横スクロールする帯の中のボタンは、はみ出していて当たり前）。
    // その方向にスクロールできる親が無いときだけ「到達できない」と数える。
    // 「スクロールできる」は指定だけでなく**実際に動かせる余地がある**ことまで見る。
    // overflow-y だけ指定しても overflow-x は auto に計算されるため、指定だけで判定すると
    // 「横スクロールで取れる」と誤って結論して、本当に切れている要素を見逃す。
    const scrollable = (dir) => {
      for (let e = b.parentElement; e; e = e.parentElement) {
        const s2 = getComputedStyle(e);
        const spec = dir === "x" ? s2.overflowX : s2.overflowY;
        if (!/auto|scroll/.test(spec)) continue;
        const room = dir === "x" ? e.scrollWidth - e.clientWidth : e.scrollHeight - e.clientHeight;
        if (room > 1) return true;
      }
      return false;
    };
    const outX = r.left < -0.5 || r.right > window.innerWidth + 0.5;
    const outY = r.top < -0.5 || r.bottom > window.innerHeight + 0.5;
    const clipped = (outX && !scrollable("x")) || (outY && !scrollable("y"));
    out.targets.push({ label: ((b.textContent || b.getAttribute("aria-label") || b.placeholder || b.tagName) + "").trim().slice(0, 12),
      w: Math.round(r.width), h: Math.round(r.height),
      font: parseFloat(st.fontSize), fg: st.color, bg: bgOf(b), covered, clipped,
      by: covered && hit ? (hit.id || hit.className || hit.tagName).toString().slice(0, 24) : "" });
  }
  for (const el of ROOT.querySelectorAll("button, .hint, .eyebrow, b, span, td, label, div")) {
    const txt = (el.textContent || "").trim();
    if (!txt || el.children.length) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || !shown(el)) continue;
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight || clippedByScroll(el)) continue;
    const st = getComputedStyle(el);
    out.texts.push({ txt: txt.slice(0, 14), size: parseFloat(st.fontSize), fg: st.color, bg: bgOf(el) });
  }
  // その画面を開いた目的を果たす操作部が、スクロールせずに見えているか。
  // 無い・1 つも見えていない = 測れなかった（lost）。画面の外・帯の中で送られている = 場所が分かるので、指摘（unseen）
  const centerIn = (el) => { const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    return cx >= 0 && cy >= 0 && cx <= window.innerWidth && cy <= window.innerHeight; };
  for (const sel of MUST) {
    const all = [...document.querySelectorAll(sel)], up = all.filter((el) => el.getBoundingClientRect().width >= 1 && shown(el));
    if (!all.length) { out.lost.push("必ず見えるはずの操作部が無い: " + sel); continue; }
    if (!up.length) { out.lost.push("必ず見えるはずの操作部が隠れている: " + sel); continue; }
    // 代表は、始めの見えている 1 つ。それが帯の中で送られて切れているときだけ、切れずに見えている次の物で見る
    let el = up[0], band = centerIn(el) && clippedByScroll(el);
    const next = band && up.find((x) => centerIn(x) && !clippedByScroll(x));
    if (next) { el = next; band = false; }
    const r = el.getBoundingClientRect();
    if (band || !inWin(r)) out.unseen.push({ sel, band,
      label: ((el.textContent || el.getAttribute("aria-label") || el.tagName) + "").trim().slice(0, 14),
      top: Math.round(r.top), bottom: Math.round(r.bottom) });
  }
  return JSON.stringify(out);
})()`;

const ratio = (fg, bg) => {
  const f = (c) => { const m = c.match(/[\d.]+/g).map(Number);
    const g = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    return 0.2126 * g(m[0]) + 0.7152 * g(m[1]) + 0.0722 * g(m[2]); };
  const a = f(fg), b = f(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

export const MIN_TARGET = 44, MIN_FONT = 11, MIN_CONTRAST = 4.5, MIN_CONTRAST_LG = 3;

// 直す予定が決まっている不備は、ここに Issue 番号つきで書いて通す。
// **ここに書いたものだけ**を許し、増えたら落ちる（他のゲートと同じ流儀）。
// 黙って除外するのではなく、実測の出力に「既知」として毎回出す。
export const KNOWN_UNSEEN = {};

// 1 画面ぶんの判定。測った中身 data を読んで、結果 r に、数・指摘・測れなかった訳を足す
const judge = (r, data, scope) => {
  const seen = new Set(r.findings);
  const add = (msg) => { if (!seen.has(msg)) { seen.add(msg); r.findings.push(msg); } };
  for (const t of data.targets) {
    const cr = ratio(t.fg, t.bg);
    if (Math.min(t.w, t.h) < MIN_TARGET) add(`標的が小さい: 「${t.label}」 ${t.w}×${t.h}px（基準 ${MIN_TARGET}）`);
    if (cr < (t.font >= 18 ? MIN_CONTRAST_LG : MIN_CONTRAST))
      add(`コントラスト不足: 「${t.label}」 ${cr.toFixed(2)}:1（基準 ${t.font >= 18 ? MIN_CONTRAST_LG : MIN_CONTRAST}）`);
    if (t.covered) add(`覆われて押せない: 「${t.label}」（前面は ${t.by}）`);
    if (t.clipped) add(`画面から切れている: 「${t.label}」`);
  }
  for (const x of data.texts) if (x.size < MIN_FONT) add(`文字が小さい: 「${x.txt}」 ${x.size}px`);
  if (data.scrollX) add(`横スクロールが出ている（内容 ${data.scrollW}px > 画面 ${data.winW}px）`);
  const allow = KNOWN_UNSEEN[r.name] || [];
  for (const u of data.unseen) {
    const msg = `開いても画面に出ていない: 「${u.label}」（${u.sel}・上${u.top} 下${u.bottom} / 画面 ${data.winH}${u.band ? "・帯の中で送られている" : ""}）`;
    if (allow.includes(u.sel)) r.known.push(msg + " ← 既知（#197 で解消予定）");
    else add(msg);
  }
  Object.assign(r, { nTargets: data.targets.length, nTexts: data.texts.length, hidden: data.hidden, unseen: data.unseen.length });
  r.unmeasured.push(...data.lost);
  if (data.missing) r.unmeasured.push(`測る範囲が画面に無い: ${scope}`);
  if (!data.targets.length && !r.unmeasured.length) r.unmeasured.push("押す物が 1 つも見えない（標的 0 個）");
};

// ---- 左の引き出しを指で送る（#337） ----
// 名簿と交代の一覧の上から指で送って、外の引き出しが動くか。値の指定が正しくても、台本や上に載った物が指を取れば動かないので、本物のブラウザーで送って見る。
// 見るのはスマホの並びだけ。app.css のスマホの並びの条件と同じ字で決める（ずれると uicontract の試験が落ちる）
const PHONE_CSS = "(max-width: 860px), (max-height: 460px) and (pointer: coarse)";
// 150px 送って、100px 以上 = 動いた・1px 以内 = 動かない・間は不合格。room = 始めに要る、送る向きの残り。
// path = 指の道の長さ（合図は、触れ始めの遊びの分だけ長く動くので、150px に 20px の余裕を足す）
const SWIPE = { name: "左の引き出し（名簿・交代）を指で送る", px: 150, moved: 100, still: 1, room: 200, path: 170, sends: 9 };
const SWIPE_PAGE = `(() => { const q = (s) => document.querySelector(s), D = q("#dockL"), P = q("#plist"), S = q("#subList"), max = () => D.scrollHeight - D.clientHeight;
  globalThis.probeSwipe = {
    dock() { const r = D.getBoundingClientRect(); return D.classList.contains("shown") && r.left >= 0 && r.right <= innerWidth; },
    // 送る前の形を作る。rows = 交代の一覧に入れる仮の行の数（ページごと捨てるので、戻さない）
    put(box, up, rows) {
      if (rows) S.replaceChildren(...Array.from({ length: rows }, (_, i) => Object.assign(document.createElement("div"), { className: "srow", textContent: "行 " + (i + 1) })));
      S.scrollTop = 0; P.scrollTop = 0;
      if (box !== "#subList") D.scrollTop = 400; else if (up) D.scrollTop += S.getBoundingClientRect().top - 90; else D.scrollTop = max() - ${SWIPE.room};
      return 1; },
    see(box, up, inner) {
      const e = box ? q(box) : D, r = e.getBoundingClientRect(), x = Math.round(box ? r.left + r.width / 2 : r.left + 6), bad = [];
      const y = Math.round(box !== "#subList" ? (up ? 100 : 250) : up ? r.top + 10 : Math.min(Math.max(r.top + 10, ${SWIPE.path} + 5), r.bottom - 10));
      const t = document.elementFromPoint(x, y), end = up ? y + ${SWIPE.path} : y - ${SWIPE.path}, room = Math.round(up ? D.scrollTop : max() - D.scrollTop), left = Math.round(e.scrollHeight - e.clientHeight - e.scrollTop);
      if (!t || (box ? !t.closest(box) : t !== D)) bad.push("狙った点 " + x + "," + y + " が当たっていない（前面は " + (t ? t.id || t.className || t.tagName : "画面の外") + "）");
      if (Math.min(y, end) < 0 || Math.max(y, end) >= innerHeight) bad.push("指の道 " + y + " → " + end + " が窓（高さ " + innerHeight + "）を出る");
      if (room < ${SWIPE.room}) bad.push("引き出しの残り " + room + "px");
      if (inner && left < ${SWIPE.room}) bad.push("一覧の中の残り " + left + "px");
      return { x, y, bad, dock: D.scrollTop, list: box ? e.scrollTop : 0 }; } };
  return 1; })()`;
// できなかったこと（送る前の形が合わない・途中で止まった・回数が足りない）は、どの送りかを付けて「測れなかった」に数える。指摘は、送ったのに動かなかったときだけ
const swipeProbe = async (b, { url, width, height }, r) => {
  let at = "ページを開く", page = null, silent = false;
  const one = async (label, box, up, { rows = 0, inner = false } = {}) => {
    at = label;
    const args = `${JSON.stringify(box)}, ${up}`;
    await page.evaluate(`probeSwipe.put(${args}, ${rows})`); await sleep(500);
    const a = await page.evaluate(`probeSwipe.see(${args}, ${inner})`);
    if (a.bad.length) { r.unmeasured.push(`送る前の形が合わない: ${label}（${a.bad.join("・")}）`); return; }
    await page.swipe({ x: a.x, y: a.y, dy: up ? SWIPE.px : -SWIPE.px }); r.sent++; await sleep(450);
    const c = await page.evaluate(`probeSwipe.see(${args}, ${inner})`), way = up ? -1 : 1;
    const dock = Math.round((c.dock - a.dock) * way), list = Math.round((c.list - a.list) * way);
    r.lines.push(`${label}: 引き出し ${dock}px${box ? `・一覧の中 ${list}px` : ""}`);
    if (inner ? list < SWIPE.moved || Math.abs(dock) > SWIPE.still : dock < SWIPE.moved)
      r.findings.push(`指で送れない: ${label}（${SWIPE.px}px 送って、引き出し ${dock}px・一覧の中 ${list}px。${inner ? "一覧の中だけが動くはず" : "引き出しが動くはず"}）`);
  };
  const both = async (label, box, o) => { await one(`${label}から上へ`, box, true, o); await one(`${label}から下へ`, box, false, o); };
  const dockIn = async () => { if (!(await page.evaluate("probeSwipe.dock()"))) throw new Error("引き出しが窓の中に無い"); };
  try {
    page = await b.newPage({ width, height, touch: true });
    // 端末の保存は、ページを分けても共通。前の画面の残りを持ち込まない
    await page.injectOnNewDocument(`globalThis.probeKept = (() => { try { localStorage.clear(); return localStorage.length; } catch (e) { return -1; } })();`);
    await page.navigate(url);
    await bootWait(page);
    if ((await page.evaluate("globalThis.probeKept")) !== 0) throw new Error("端末の保存を空にできない");
    r.chrome = await page.evaluate(`(navigator.userAgent.match(/Chrome\\/[\\d.]+/) || ["版が分からない"])[0]`);
    at = "引き出しを開く";
    await page.evaluate(SWIPE_PAGE); await page.evaluate(`document.querySelector("#toggleL").click(), 1`); await sleep(700); await dockIn();
    await both("左の余白（合図が効くかの対照）", "");
    await both("名簿", "#plist");
    await both("短い交代の一覧（2 行）", "#subList", { rows: 2 });
    await one("長い交代の一覧（24 行）から下へ", "#subList", false, { rows: 24, inner: true });
    at = "ライブを開く";
    await page.evaluate(`document.querySelector("#btnLive").click(), 1`); await sleep(700);
    if (!(await page.evaluate(`document.body.classList.contains("live-on")`))) throw new Error("ライブが開かない");
    if (!(await page.evaluate("probeSwipe.dock()"))) { await page.evaluate(`document.querySelector("#toggleL").click(), 1`); await sleep(700); }
    await dockIn();
    await both("ライブ中の名簿", "#plist");
  } catch (e) { silent = Boolean(e.timedOut); r.bare = true; r.unmeasured.push(`途中で測れなくなった: ${why(e)}（指の送り・${at}）`); }
  // ほかの訳が在るときは、足さない（同じ失敗を 2 度数えない）
  if (!r.unmeasured.length && r.sent !== SWIPE.sends) r.unmeasured.push(`送った回数が足りない: ${r.sent}/${SWIPE.sends} 回`);
  if (page && !silent) await page.dispose();
};

// ---- 何を測るか（ブラウザーを起こす前に決める） ----
// 1 画面も測らずに終えるときの失敗。said = 出す字の全部
const halt = (said) => Object.assign(new Error(said.split("\n")[0]), { said });

// スマホの並びになる大きさか。数は PHONE_CSS の字から読む（ここに手で書くと、条件が替わったときに黙ってずれる）
const phoneSize = (w, h, touch) => {
  const m = /^\(max-width: (\d+)px\), \(max-height: (\d+)px\) and \(pointer: coarse\)$/.exec(PHONE_CSS);
  if (!m) throw halt("実測: スマホの並びの条件（PHONE_CSS）から、幅と高さを読めない — 1 画面も測っていない。次: この道具の PHONE_CSS を、app.css のスマホの並びの条件と同じ字にする。条件の形そのものを変えたなら、phoneSize の読み方も直す");
  return w <= +m[1] || (h <= +m[2] && touch);
};

// 測るはずの画面 = 名前と大きさの両方に合う物 ＋ 指の送り（スマホの並びのとき）。n = その数
const planOf = ({ scene, width, height, touch }) => {
  const narrow = phoneSize(width, height, touch);
  const phone = touch && width > 560 && height <= 460;   // スマホの横向きの並び（app.css の終わりのまとまりと同じ条件）
  const named = SCENES.filter((sc) => sc.name.includes(scene)), picked = SWIPE.name.includes(scene);
  const scenes = named.filter((sc) => {
    if (sc.land && width <= height) return false;
    if (sc.phone && !phone) return false;
    return true;
  });
  const swipe = picked && narrow, n = scenes.length + (swipe ? 1 : 0);
  const list = (names) => names.map((s) => `\n  ・ ${s}`).join("");
  if (!named.length && !picked) throw halt(`実測: 「${scene}」に合う画面が無い — 1 画面も測っていない\n在る画面:${list([...SCENES.map((sc) => sc.name), SWIPE.name])}`);
  if (!n) throw halt(`実測: 「${scene}」に合う画面は在るが、この大きさ（${width}×${height}）では測らない — 1 画面も測っていない。次: --w=844 --h=390 を付けて、もう 1 度\n合った画面:${list([...named.map((sc) => sc.name), ...(picked ? [SWIPE.name] : [])])}`);
  return { scenes, swipe, picked, narrow, phone, n };
};

// ---- 起動 ----
// 倒れた形（実行時の誤りの箱・描画が使えないときの字）を、起動の印より先に見る。倒れたあとに、印がそろうことが在る
const BOOT = `(() => { const q = (s) => document.querySelector(s), bad = q("#fatal") || q("#loading .load-err"), l = q("#loading");
  if (bad) return "broken:" + (bad.textContent || "").trim().split("\\n")[0].slice(0, 80);
  return globalThis.RPDX && RPDX.app && RPDX.app.match && l && getComputedStyle(l).display === "none" ? "ready" : ""; })()`;
const bootWait = async (page) => {
  const look = async () => {
    const s = await page.evaluate(BOOT);
    if (s.startsWith("broken:")) throw Object.assign(new Error(`アプリの起動が途中で止まった: ${s.slice(7)}`),
      { next: "その画面をブラウザーで開いて、同じ字が出るかを見る。出なければ、この道具が起こしたブラウザーの側（描画・混み方）を見る" });
    return s === "ready";
  };
  let ready = false;
  for (const t0 = Date.now(); !ready && Date.now() - t0 < READY_LIMIT_MS;) { await sleep(300); ready = await look(); }
  if (!ready) throw Object.assign(new Error(`アプリの起動が ${READY_LIMIT_MS / 1000} 秒で終わらなかった`),
    { next: "その画面をブラウザーで開いて見る。開くなら、混んでいないときにもう 1 度" });
  await sleep(1200);
  await look();   // 印が出たあとに倒れることも在る
};

// ---- 1 画面 ----
// 画面を出す手を 1 つ押す。返す値 = 開けなかった訳（できたら空）
const press = async (p, act) => {
  const s = `${await p.evaluate(`(() => { try { ${act}; return "ok"; } catch (e) { return "skip:" + ((e && e.message) || e); } })()`)}`;
  return s.startsWith("skip:") ? `開けなかった: ${why(s.slice(5))}（操作: ${act.replace(/\s+/g, " ").trim().slice(0, 80)}）` : "";
};

// 失敗した画面のあとの片付け。次の画面へ、開いたままの窓も、ライブも、保存も持ち越さない。
// 順は替えない（ライブを閉じる時に、記録が保存へ書き直される）。1 つが失敗しても、残りへ進む。
// 返事が来なくなったら、そこでやめて、その失敗を返す（続けると、命令のたびに上限まで待つ）
const CLOSE_LIVE = `(() => { const b = document.querySelector("#liveBar"); if (b && getComputedStyle(b).display !== "none") document.querySelector("#btnLive").click(); return "ok"; })()`;
const WIPE = `(() => { for (const k of ["rpdx.scenario.v1", "rpdx.live.autosave.v1", "rpdx.shootouts.v1"]) localStorage.removeItem(k); return "ok"; })()`;
const cleanUp = async (p, sc, closed) => {
  for (const act of [closed ? "" : sc.close, CLOSE_LIVE, WIPE]) {
    if (!act) continue;
    try { await p.evaluate(act); } catch (e) { if (e.timedOut) return e; }
  }
  await sleep(200);
  return null;
};

const newResult = (name) => ({ name, nTargets: 0, nTexts: 0, hidden: 0, unseen: 0, findings: [], known: [], notes: [], unmeasured: [], bare: false });

// PK 戦の間、危険度の欄と時間軸が消えていることと、試合時刻が終わりに在ること（UX-07）。
// 入る前から見えていなかった欄は、消えたことを見ていない。スマホの並びでは始めから閉じているので、そう出すだけ。広い幅では、測れなかったに数える
const pkSee = async (p, r, narrow) => {
  const { was, left } = JSON.parse(await p.evaluate(PK_LEFT));
  for (const s of left) r.findings.push(`PK 戦に入っても残っている: ${PK_GONE[s]}`);
  const never = Object.keys(PK_GONE).filter((s) => !was.includes(s)).map((s) => PK_GONE[s]).join("・");
  if (never && narrow) r.notes.push(`PK 戦に入る前から閉じているので、消えることは見ていない: ${never}`);
  else if (never) r.unmeasured.push(`PK 戦に入る前に見えていない: ${never}`);
  // 画面の時計は 1 秒に 8 回しか書き替わらないので、違えば 200 ミリ秒おきに 10 回まで見直す
  let t = JSON.parse(await p.evaluate(PK_TIME));
  for (let i = 0; i < 10 && t.wrong; i++) { await sleep(200); t = JSON.parse(await p.evaluate(PK_TIME)); }
  if (t.none) r.unmeasured.push("PK 戦の試合時刻を読めない: #clock が無いか、隠れている");
  else if (t.wrong) r.findings.push(t.say);
};

// RESET から閉じるまで。途中で例外が出ても、そこまでの指摘は捨てない。
// 返す値 = { r, dead }。dead = 返事が来なくなった失敗（残りの画面は測らない）
const probeScene = async (p, sc, { phone, narrow }) => {
  const r = newResult(sc.name), label = sc.holdName || "選択の箱";
  let dead = null, closed = false;
  try {
    await p.evaluate(RESET);
    await sleep(250);
    let shut = await press(p, sc.open);
    if (!shut && sc.then) { await sleep(sc.then.wait); shut = await press(p, sc.then.act); }
    if (shut) {
      r.bare = true; r.unmeasured.push(shut);
      return { r, dead: await cleanUp(p, sc, false) };
    }
    // 出した直後の確かめ（フォーカス・読み上げ）。落ち着いたあとにもう一度見て、どちらかで外れたら数える
    const hold = async () => { for (const m of JSON.parse(await p.evaluate(sc.hold))) if (!r.findings.includes(`${label}: ${m}`)) r.findings.push(`${label}: ${m}`); };
    if (sc.hold) await hold();
    await sleep(450);
    if (sc.hold) await hold();
    if (sc.opens) {   // 引き出しは動いて出てくるので、混んでいるときは遅れる。外なら、200 ミリ秒おきに 10 回まで見直す
      const look = `probeSee.boxIn(${JSON.stringify(sc.opens)})`;
      let on = await p.evaluate(look);
      for (let i = 0; i < 10 && !on; i++) { await sleep(200); on = await p.evaluate(look); }
      if (!on) r.unmeasured.push(`開く操作をしても、画面の中に出てこない: ${sc.opens}`);
    }
    if (sc.pk) await pkSee(p, r, narrow);
    judge(r, JSON.parse(await p.evaluate(probeFor(sc.mustSee, sc.scope))), sc.scope);
    if (sc.est && phone) r.findings.push(...JSON.parse(await p.evaluate(EST)));
    // close は、片付けながら見た事（合わない所の一覧）を返してよい
    if (sc.close) { closed = true; const left = await p.evaluate(sc.close); if ((left + "").startsWith("[")) r.findings.push(...JSON.parse(left).map((m) => `${label}: ${m}`)); await sleep(200); }
  } catch (e) {
    r.bare = true; r.unmeasured.push(`途中で測れなくなった: ${why(e)}`);
    dead = e.timedOut ? e : await cleanUp(p, sc, closed);
  }
  return { r, dead };
};

// 終わりの 1 画面 = 指の送り。もとのページを捨ててから、別のページで見る。
// スマホの並びかは、画面にも聞く。渡した大きさからの答えと違えば、見ていないので、測れなかったに数える
const swipeStep = async (b, p, o, plan) => {
  const r = Object.assign(newResult(SWIPE.name), { swipe: true, lines: [], sent: 0, chrome: "版が分からない" });
  let at = "並びを聞く";
  try {
    const narrow = await p.evaluate(`matchMedia(${JSON.stringify(PHONE_CSS)}).matches`), say = (v) => (v ? "スマホの並び" : "広い幅");
    if (narrow !== plan.narrow) r.unmeasured.push(`指の送りを見ていない: 渡した大きさ（${o.width}×${o.height}）では${say(plan.narrow)}のはずなのに、画面の答えが違う`);
    else if (!narrow) return { name: SWIPE.name, notSeen: "広い幅の指の送りは見ていない" };
    else { at = "もとのページを捨てる"; await p.dispose(); await swipeProbe(b, o, r); }
  } catch (e) { r.bare = true; r.unmeasured.push(`途中で測れなくなった: ${why(e)}（指の送り・${at}）`); }
  return r;
};

// ---- 実測を走らせる ----
// 返す値 = { match: 開いた試合の 2 チーム, results: 画面ごとの結果 }。1 画面も見ていなければ投げる（空の並びを返すと、呼ぶ側が合格と読む）。
// touch: 実機と同じ pointer:coarse / hover:none で測る。これを外すと、タッチ端末だけに
// 当たる指定（タップ標的の拡大・hover 依存UIの常時表示）が測定に現れない。
const optsOf = (opts) => ({ url: URL_, width: W, height: H, scene: "", touch: true, ...opts });
export const uiProbe = async (opts) => {
  const o = optsOf(opts), plan = planOf(o), results = [];
  const b = await launch({ width: o.width, height: o.height });
  try {
    const p = await b.newPage({ width: o.width, height: o.height, touch: o.touch });
    await p.navigate(o.url);
    await bootWait(p);
    // ライブを開くと試合が替わるので、起動のすぐあとに読む
    const match = await p.evaluate(`(() => { const T = RPDX.app.match.teams; return Object.keys(T).map((k) => T[k].name).join(" × "); })()`);
    let dead = null;
    const cut = (r) => { r.bare = true; r.unmeasured.push(`前の画面で止まったので、測っていない: ${why(dead)}`); return r; };
    for (const sc of plan.scenes) {
      if (dead) { results.push(cut(newResult(sc.name))); continue; }
      const one = await probeScene(p, sc, plan);
      results.push(one.r); dead = one.dead;
    }
    // 見ない回は、見ていないと残す
    if (!plan.picked) results.push({ name: SWIPE.name, notSeen: "指の送りは見ていない（ほかの画面を選んだ）" });
    else if (!dead) results.push(await swipeStep(b, p, o, plan));
    else if (plan.swipe) results.push(cut(newResult(SWIPE.name)));
    else results.push({ name: SWIPE.name, notSeen: "広い幅の指の送りは見ていない" });
    if (!results.some((r) => !r.notSeen)) throw new Error("画面を 1 つも見ていない");
    return { match, results };
  } finally { await b.close(); }
};

// ---- 出す字と、終了の番号 ----
// got = uiProbe の返す値か、{ error, cut }（cut = await の外で起きた失敗）。返す値 = { text, code }
export const report = (opts, { match, results, error, cut = false }) => {
  const o = optsOf(opts), out = [], say = (s) => out.push(s), done = (code) => ({ text: out.join("\n") + "\n", code });
  if (error) {
    if (error.said) { say(error.said); return done(2); }
    const { n } = planOf(o), chrome = "Chrome（`CHROME_BIN`）が起きるかを見て、もう 1 度";
    if (cut) say(`実測: ${why(error)} — 途中で止まった（測るはず ${n} 画面。どの画面も合格に数えない）。次: ${chrome}`);
    else if (error.next) say(`実測: ${why(error)} — 1 画面も測っていない（測るはず ${n} 画面・開いた物 ${o.url}）。次: ${error.next}`);
    else say(`実測: ${why(error)} — 1 画面も測っていない（測るはず ${n} 画面）。次: ${chrome}`);
    return done(2);
  }
  const { n } = planOf(o);
  say(`# 画面の実測（${o.width}×${o.height}・タッチ端末・${n} 画面・${match}）`);
  if (o.width <= o.height) say("編集の帯は見ていない（#274 で外す）");
  for (const r of results) {
    if (r.notSeen) { say(`\n## ${r.name}\n  — ${r.notSeen}`); continue; }
    // 開けなかった・途中で止まった画面の見出しは、名前だけ（「標的 0 個」と出すと、測って 0 だったと読める）
    say(r.bare ? `\n## ${r.name}`
      : r.swipe ? `\n## ${r.name}（${r.chrome}・スマホの並び・送った回数 ${r.sent}/${SWIPE.sends}）`
      : `\n## ${r.name}（標的 ${r.nTargets} 個 / 文字 ${r.nTexts} 箇所 / この画面に出ていない標的 ${r.hidden} 個）`);
    for (const u of r.unmeasured) say(`  ? 測れなかった: ${u}`);
    for (const l of [...(r.lines || []), ...r.notes, ...r.known]) say(`  ・ ${l}`);
    if (!r.findings.length) { if (!r.unmeasured.length) say("  ✓ 指摘なし（既知を除く）"); continue; }
    // 同じ種類が大量に出ると読めないので、種類ごとに数を出してから並べる
    const byKind = {};
    for (const f of r.findings) { const k = f.split(":")[0]; (byKind[k] ||= []).push(f); }
    for (const [k, list] of Object.entries(byKind)) {
      say(`  ✖ ${k} ${list.length} 件`);
      const cap = r.swipe ? list.length : 6;   // 指の送りは、どこで送れないかを全部出す
      for (const f of list.slice(0, cap)) say(`      ${f}`);
      if (list.length > cap) say(`      … 他 ${list.length - cap} 件`);
    }
  }
  // 測れた数は、引き算にせず、数えて出す（黙って抜けた画面が在れば、数が合わない）
  const all = results.filter((r) => !r.notSeen), ok = all.filter((r) => !r.unmeasured.length), ng = all.filter((r) => r.unmeasured.length);
  const count = (list) => list.reduce((sum, r) => sum + r.findings.length, 0), total = count(all), inNg = count(ng), odd = n !== ok.length + ng.length;
  say(`\n実測: 測るはず ${n} 画面・測れた ${ok.length}・測れなかった ${ng.length} ／ 指摘 ${total} 件${inNg ? `（うち、測れなかった画面で ${inNg} 件）` : ""}・測れた ${ok.length} 画面のうち ${ok.filter((r) => !r.findings.length).length} が基準内`);
  if (odd) say(`実測: 数が合わない（測るはず ${n}・測れた ${ok.length}・測れなかった ${ng.length}）— 合格ではない（終了 2）。次: この道具を直す`);
  for (const r of ng) for (const u of r.unmeasured) say(`  測れなかった: ${r.name} — ${u}`);
  const code = ng.length || odd ? 2 : total ? 1 : 0;
  if (code === 2) say("  合格ではない（終了 2）。次: 画面の作りを変えたなら、この道具の SCENES の操作と指定を合わせる。変えていなければ、その画面が開くかをブラウザーで見る。「途中で測れなくなった」「前の画面で止まった」なら、混んでいないときにもう 1 度");
  return done(code);
};

// 測って、出す字と番号を返す。成功も失敗も、同じ report を通る
export const probeAll = async (opts) => {
  try { return report(opts, await uiProbe(opts)); } catch (error) { return report(opts, { error }); }
};

// ---- CLI ----
if (isMain(import.meta.url)) {
  process.exitCode = 2;   // 結果を出さずに終わった回を、合格にしない
  const opts = { url: URL_, width: W, height: H, scene: only };
  // 字を出すのは、先に来た 1 回だけ。書き終わる前にもう 1 つ来たら、途中で止まった回なので、番号は 2 にする
  let said = false, code = 2;
  const end = (r) => {
    code = said ? 2 : r.code;
    if (said) return;
    said = true;
    process.stdout.write(r.text, () => process.exit(code));
  };
  // await の外の失敗（実行できない Chrome を起こしたときなど）は、probeAll では受けられない
  process.on("uncaughtException", (error) => end(report(opts, { error, cut: true })));
  probeAll(opts).then(end);
}
