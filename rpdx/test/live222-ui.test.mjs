// #222 ライブの画面の知らせの文と、延長を選ぶ・やめるボタンの処理。
// 画面の部品はブラウザーの中でしか動かないので、ui.mjs から必要な定義だけを取り出し、偽の画面・偽の時計で動かす
// （ボタンに付いた処理を、そのまま呼ぶ）。試合は作るが、選手の位置は 1 回も計算しない。
// - 確かめ（CHECKS）= ui.mjs の文を受け取り、合わない所の一覧を返す関数。いまの文では、どれも空になる。
// - 戻す形（MUTANTS）= 直した所を 1 つ戻した文。対応する確かめが、必ず落ちる。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { RPDX } from "./load.mjs";

const { live: L, generic: G, engine: E } = RPDX;
const UI = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "app", "ui.mjs"), "utf8");

// 2 字下げの const 定義を、次の同じ深さの文の手前まで取り出す
const defOf = (src, name) => {
  const m = new RegExp(`\\n  const ${name} = `).exec(src);
  assert.ok(m, `ui.mjs に ${name} の定義がある`);
  const rest = src.slice(m.index + 1), end = rest.slice(1).search(/\n  [^\s}\])]/);
  return end < 0 ? rest : rest.slice(0, end + 1);
};
const NAMES = ["teamOrder", "LIVE_EVENTS", "liveState", "liveTimeNow", "liveOnly", "liveRecord", "liveNoteAdd", "liveNoteUndo", "LIVE_BREAK",
  "LIVE_LS", "liveSave", "liveHasSaved", "liveRebuild", "liveLog", "liveSetExtra", "liveRenderEnd", "liveRenderBar",
  "liveLand", "livePress", "liveWait", "livePickOpen", "liveName", "LIVE_TIED", "livePickShow", "livePickKeep", "livePickSub", "liveAdd",
  "pkState", "pkTeamKeys", "pkTeam", "pkReset", "pkFillWho", "pkRefresh","pkRenderOrder", "pkRenderResult", "pkFilter", "pkRenderTally", "pkFieldOf", "pkCommit", "bindPk", "bindLive", "liveTick"];

// 偽の画面。at = 試合の時刻まで進める・press = ボタンを押す・add = チームを選んで出来事を押す
const bench = (src, { cfg = G.template(), session = null, holds = {} } = {}) => {
  let wall = 1_000_000;
  const noop = () => {};
  const make = () => ({ style: {}, dataset: {}, children: [], textContent: "", value: "", classList: { add: noop, remove: noop, toggle: noop }, setAttribute: noop, focus: noop, addEventListener: noop,
    appendChild(c) { this.children.push(c); return c; }, replaceChildren(...c) { this.children = c; }, hasChildNodes() { return this.children.length > 0; } });
  // 選ぶ欄: 一覧を作り直すと先頭に戻り、一覧に無い番号を入れると空になる
  const select = () => { let v = ""; const el = make(); el.options = []; return Object.defineProperty(el, "value", { get: () => v, set: (x) => { v = el.options.includes(String(x)) ? String(x) : ""; } }); };
  const els = new Map(), store = new Map(), order = [];   // order = 作り直し・保存・帯・知らせの、呼ばれた順
  const $ = (id) => { if (!els.has(id)) els.set(id, ["#pkKicker", "#pkGk"].includes(id) ? select() : make()); return els.get(id); };
  // 光を持つボタン（助走・GK・種類・見る範囲）
  const lamp = (key, val) => { const on = new Set(), el = make(); el.dataset[key] = val; el.classList = { add: (c) => on.add(c), remove: (c) => on.delete(c), toggle: (c, v = !on.has(c)) => { v ? on.add(c) : on.delete(c); }, contains: (c) => on.has(c) }; return el; };
  const lamps = { "#pkPanel [data-pkapp]": ["L", "C", "R"].map((v) => lamp("pkapp", v)), "#pkPanel [data-pkgk]": ["L", "C", "R", "S"].map((v) => lamp("pkgk", v)),
    "#pkKind [data-pkkind]": ["shootout", "match"].map((v) => lamp("pkkind", v)), "#pkScope [data-pkscope]": ["kicker", "team", "all"].map((v) => lamp("pkscope", v)) };
  const markup = (s, ...v) => s.reduce((a, x, i) => a + [v[i - 1]].flat().join("") + x);
  const App = { match: null, t: 0 };
  // 交代を選ぶ画面が読む「いまピッチに居る選手」は、先発の一覧で代える（位置を計算しないため）
  const stateAt = (m) => ({ players: m.teamOrder.flatMap((team) => Object.values(m.teams[team].phases[0].assign).map((no) => ({ team, no, onPitch: true }))) });
  const env = { R: RPDX, E: { ...E, stateAt }, G, SCN: RPDX.scenlib, App, $, holds, clamp: RPDX.noise.clamp, Date: { now: () => wall }, renderer: null, getComputedStyle: () => ({ getPropertyValue: () => "0" }),   // 0 = 縦とパソコンの並び
    document: { createElement: make, querySelectorAll: (sel) => sel.split(",").flatMap((x) => lamps[x.trim()] ?? []), body: make() },
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { order.push("保存"); store.set(k, v); }, removeItem: (k) => { store.delete(k); } },
    markup, EMPTY: "", putMarkup: (el, m) => { el.options = [...m.matchAll(/<option value="([^"]*)"/g)].map((x) => x[1]); el.value = el.options[0]; },
    setMatch: (m) => { order.push("作り直し"); App.match = m; }, applyHolds: () => { order.push("帯"); }, ...Object.fromEntries(["pkOpen", "pkGoShootout", "liveExit", "liveEnter", "liveRestore"].map((k) => [k, noop])) };
  const u = new Function(...Object.keys(env), `${NAMES.map((n) => defOf(src, n)).join("\n")}\nreturn { liveState, pkState, liveRebuild, liveRenderBar, bindLive, liveTick };`)(...Object.values(env));
  u.liveState.session = session ?? L.create(cfg);
  u.bindLive(); u.liveRebuild(); u.liveRenderBar();
  const b = {
    App, $, st: u.liveState, pk: u.pkState, order, T: () => App.match.time,
    log: () => $("#liveLog").textContent, now: () => L.tAt(u.liveState.session, wall), running: () => L.isRunning(u.liveState.session),
    wait: (ms) => { wall += ms; u.liveTick(); },
    at: (t) => { b.wait(Math.round((t - b.now()) * 1000)); return b; },
    press: (id) => { $(id).onclick(); return b.log(); },
    team: (i) => $("#liveTeams").children[i].onclick(),
    add: (i, label) => { b.team(i); $("#liveEvents").children.find((x) => x.textContent === label).onclick(); return b.log(); },
    sub: (i, out, inn) => { b.add(i, "🔁 交代"); for (const n of [out, inn]) $("#liveSubPick").children.flatMap((c) => c.children).findLast((x) => x.textContent === n).onclick(); return b.log(); },
    // 試合中の PK（lead = 蹴る何ミリ秒前に GK が動いたか。null なら押さない）
    penalty: (i, scored, lead = null) => { b.team(i); u.pkState.kind = "match"; u.pkState.cell = 4; if (lead != null) { u.pkState.gkMoveAt = wall; u.pkState.kickAt = wall + lead; } return b.press(scored ? "#pkOk" : "#pkNg"); },
    shown: (id) => $(id).style.display !== "none",
    // 開始を押し、ハーフタイムを越えて、後半の途中まで進める
    toH2: () => { b.press("#liveStart"); b.at(b.T().h1.end + 1); b.press("#liveHalf"); return b; },
  };
  return b;
};
// 後半の終わりで、延長を選んだ所（時計は後半の終わりちょうどで止まっている）
const atBreak3 = (src) => { const b = bench(src).toH2(); b.at(b.T().h2.end + 1); b.team(0); b.$("#liveEnd").children[1].onclick(); return b; };
// 延長前半の終わりで、自動で止まった所
const atBreak4 = (src) => { const b = atBreak3(src); b.press("#liveHalf"); b.at(b.T().h3.end + 1); return b; };

const LONG3 = "に記録しました。延長の出来事は「▶ 延長前半開始」を押してから入れてください";
const LONG4 = "に記録しました。延長後半の出来事は「▶ 延長後半開始」を押してから入れてください";
const LOCKED = "停止中（延長の記録があるので、延長はやめられません）";
const HOW = "後半を続けるときは、「時計合わせ」で戻してから「▶ 開始」を押してください";
const minutes = (b) => [...b.App.match.events.filter((e) => e.team && e.type !== "kickoff").map((e) => e.min), ...Object.values(b.App.match.subsActual).flat().map((x) => x.min)];

const col = () => { const bad = []; return { bad, eq: (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${what}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`); } }; };
const CHECKS = {
  // 記録の知らせ: 延長の中・区切り
  record(src) {
    const K = col();
    let b = atBreak3(src);
    K.eq(b.add(0, "⚽ 得点"), `チームA の ⚽ 得点 を、後半の最後（90+4:59）${LONG3}`, "後半の終わりの得点");
    K.eq(b.penalty(1, true, 800), `チームB の PK 成功 を、後半の最後（90+4:59）${LONG3} — GK は蹴る 0.8 秒前に動いた`, "後半の終わりの PK");
    K.eq(b.sub(0, 11, 14), "チームA #11 → #14 の交代（延長の開始から）を記録", "後半の終わりの交代");
    K.eq(minutes(b), ["90+5'", "90+5'", "91'"], "後半の終わりの一覧の「分」");
    b.press("#liveHalf"); b.at(b.T().h3.start + 500);
    K.eq(b.add(0, "⚽ 得点"), "チームA の ⚽ 得点（98:20）を記録", "延長前半の得点");
    K.eq(b.penalty(0, false, 800), "チームA の PK 失敗（98:20）を記録 — GK は蹴る 0.8 秒前に動いた", "延長前半の PK");
    K.eq(b.sub(1, 9, 14), "チームB #9 → #14 の交代（98:20）を記録", "延長前半の交代");
    K.eq(minutes(b).filter((m) => m === "99'").length, 3, "延長前半の一覧の「分」");
    b = atBreak4(src);
    K.eq(b.add(1, "🎯 シュート"), `チームB の 🎯 シュート を、延長前半の最後（105+0:59）${LONG4}`, "延長前半の終わりのシュート");
    K.eq(b.sub(1, 9, 14), "チームB #9 → #14 の交代（延長後半の開始から）を記録", "延長前半の終わりの交代");
    b.press("#liveHalf"); b.at(b.T().h4.end + 5);
    K.eq(b.add(0, "🚩 CK"), "チームA の 🚩 CK（120+1:59）を記録", "延長後半の終わりのあと");
    // 止めた時計が、減らしたアディショナルタイムの終わりを過ぎている: ボタンは出ているが、記録は次のピリオドに入るので、「最後」とは書かない
    b = bench(src, { cfg: { ...G.template(), extra: true } }).toH2(); b.at(5750); b.press("#liveStart"); b.press("#liveAt");
    for (let i = 0; i < 2; i++) b.$("#liveSubPick").children[2].children[1].onclick();
    K.eq([b.now(), b.T().h2.end, b.shown("#liveHalf"), b.$("#liveHalf").textContent], [5750, 5700, true, "▶ 延長前半開始"], "後半を減らして、終わりが時計より前になった");
    K.eq(b.add(0, "⚽ 得点"), "チームA の ⚽ 得点（90:50）を記録", "後半の終わりを過ぎた時計の得点");
    b = atBreak3(src); b.press("#liveHalf"); b.at(6770); b.press("#liveStart");
    b.st.session = L.withCfg(b.st.session, { ...b.st.session.cfg, added3: 0 });
    K.eq(b.add(0, "⚽ 得点"), "チームA の ⚽ 得点（105:50）を記録", "延長前半の終わりを過ぎた時計の得点");
    K.eq([b.now(), b.T().h3.end, b.shown("#liveHalf"), b.$("#liveHalf").textContent], [6770, 6720, true, "▶ 延長後半開始"], "延長前半を減らして、終わりが時計より前になった");
    return K.bad;
  },
  // 延長なしのライブ: 変わる 2 つ（試合中の PK・後半の終わりを過ぎた得点など）と、変わらない 2 つ（交代の時刻・一覧の「分」）
  plain(src) {
    const K = col(), b = bench(src);
    b.press("#liveStart"); b.at(1200);
    K.eq(b.add(0, "⚽ 得点"), "チームA の ⚽ 得点（20:00）を記録", "前半の得点");
    b.at(b.T().h1.end + 1);
    K.eq(b.add(1, "🚩 CK"), "チームB の 🚩 CK（45:00）を記録", "ハーフタイムのコーナー");
    b.press("#liveHalf"); b.at(b.T().h2.start + 2000);
    K.eq(b.penalty(0, true), "チームA の PK 成功（78:20）を記録", "試合中の PK");
    b.at(b.T().h2.end + 200);
    K.eq(b.add(0, "⚽ 得点"), "チームA の ⚽ 得点（90+5:00）を記録", "終わりを過ぎた得点");
    K.eq(b.penalty(1, false), "チームB の PK 失敗（90+5:00）を記録", "終わりを過ぎた PK");
    K.eq(b.sub(0, 11, 14), "チームA #11 → #14 の交代（90+8:20）を記録", "終わりを過ぎた交代");
    K.eq(minutes(b), ["20'", "45'", "78'", "98'", "98'", "98'"], "一覧の「分」");
    // 記録と試合に、知らせのための印を残さない
    K.eq(b.st.session.events.map((e) => Object.keys(e).filter((k) => !["kicker", "gk", "approach", "gkMove", "cell", "scored", "approachAt", "gkMoveAt", "kickAt"].includes(k)).sort().join()),
      b.st.session.events.map((e) => (e.type === "penalty" ? "min,t,team,type" : "label,min,t,team,type")), "記録の項目");
    K.eq(b.App.match.events.some((e) => "shown" in e), false, "試合の項目");
    b.pk.kind = "shootout"; b.pk.cell = 4;
    K.eq(b.press("#pkOk"), "記録しました（○）", "PK 戦の記録");
    return K.bad;
  },
  // 取り消しの知らせ
  undo(src) {
    const K = col();
    let b = atBreak3(src);
    b.add(0, "⚽ 得点"); b.penalty(1, true); b.sub(0, 11, 14);
    K.eq(b.press("#liveUndo"), "チームA #11 → #14 の交代（延長の開始から）を取り消しました", "区切りの交代");
    b.pk.kind = "match";
    K.eq(b.press("#pkUndo"), "チームB の PK 成功（90+4:59）を取り消しました", "試合中の PK");
    K.eq(b.press("#liveUndo"), "チームA の ⚽ 得点（90+4:59）を取り消しました", "得点");
    K.eq(b.press("#liveUndo"), "取り消す記録がありません", "消す物が無い");
    K.eq(b.press("#pkUndo"), "取り消す記録がありません", "消す物が無い（試合中の PK の側）");
    b.pk.kind = "shootout"; b.pk.cell = 4; b.press("#pkOk");
    K.eq(b.press("#pkUndo"), "直前の PK 記録を取り消しました", "PK 戦");
    K.eq(b.press("#pkUndo"), "取り消す記録がありません", "PK 戦の消す物が無い");
    b = atBreak4(src); b.sub(1, 9, 14);
    K.eq(b.press("#liveUndo"), "チームB #9 → #14 の交代（延長後半の開始から）を取り消しました", "延長後半の開始からの交代");
    b = bench(src).toH2(); b.at(b.T().h2.end + 200); b.sub(0, 11, 14); b.add(1, "🟨 警告");
    K.eq(b.press("#liveUndo"), "チームA #11 → #14 の交代（90+8:20）を取り消しました", "延長なしの交代");
    K.eq(b.press("#liveUndo"), "チームB の 🟨 警告（90+5:00）を取り消しました", "延長なしの警告");
    // 読み込んだ記録: 種類はボタンの名前で書く（長い label を出さない）・一覧に無い種類は「出来事」・チームの無い記録
    const load = (ev) => { const x = bench(src, { session: { ...L.create(G.template()), events: [ev] } }); return x.press("#liveUndo"); };
    const team = b.App.match.teamOrder[0];
    K.eq(load({ t: 600, type: "goal", team, label: "とても長い題".repeat(20) }), "チームA の ⚽ 得点（10:00）を取り消しました", "label のある記録");
    K.eq(load({ t: 600, type: "foul", team }), "チームA の 出来事（10:00）を取り消しました", "一覧に無い種類");
    K.eq(load({ t: 600, type: "halftime" }), "出来事（10:00）を取り消しました", "チームの無い記録");
    return K.bad;
  },
  // 区切りで自動で止まったときの案内
  breaks(src) {
    const K = col();
    for (const extra of [false, true]) {
      const b = bench(src, { cfg: extra ? { ...G.template(), extra: true } : G.template() });
      b.press("#liveStart"); b.at(b.T().h1.end + 1);
      K.eq([b.log(), b.now(), b.running()], ["前半終了です。ハーフタイムの入力もできます。「後半開始」で再開してください", b.T().h1.end, false], "前半の終わり");
      if (!extra) continue;
      b.press("#liveHalf"); b.at(b.T().h2.end + 1);
      K.eq([b.log(), b.now(), b.$("#liveHalf").textContent], ["後半終了です。区切りの間の入力もできます。「▶ 延長前半開始」で再開してください", b.T().h2.end, "▶ 延長前半開始"], "後半の終わり");
      b.press("#liveHalf"); b.at(b.T().h3.end + 1);
      K.eq([b.log(), b.now(), b.$("#liveHalf").textContent], ["延長前半終了です。区切りの間の入力もできます。「▶ 延長後半開始」で再開してください", b.T().h3.end, "▶ 延長後半開始"], "延長前半の終わり");
    }
    return K.bad;
  },
  // 延長を選ぶ・やめる（入口 2 つ）
  choose(src) {
    const K = col();
    // 同点の箱から。時計が動いたまま、終わりを 3 分 20 秒過ぎて選ぶ
    let b = bench(src).toH2();
    b.at(b.T().h2.end + 200); b.team(0); b.$("#liveEnd").children[1].onclick();
    const said = "延長を行います。「▶ 延長前半開始」で再開してください。一覧の「分」は、90+4' のような書き方に変わります";
    K.eq([b.log(), b.running(), b.now(), b.shown("#liveHalf"), b.$("#liveHalf").textContent], [said, false, b.T().h2.end, true, "▶ 延長前半開始"], "同点の箱から選ぶ");
    b.wait(2000);
    K.eq(b.log(), said, "2 秒あとも、知らせが残る");
    // 上の帯のボタンから。選んでやめると、試合の ID・「分」・試合定義・時計の印が、選ぶ前に戻る
    for (const cfg of [G.template(), { ...G.template(), extra: false }]) {
      b = bench(src, { cfg }).toH2();
      b.at(b.T().h2.start + 1530); b.add(0, "⚽ 得点"); b.at(b.T().h2.end - 60); b.add(1, "⚽ 得点"); b.at(b.T().h2.end); b.press("#liveStart"); b.sub(0, 11, 14);
      const id = b.App.match.meta.id, min = minutes(b);
      K.eq(min, ["70'", "94'", "95'"], "選ぶ前の「分」");
      K.eq(b.press("#liveExtra"), "延長を行います（120分まで）。一覧の「分」は、90+4' のような書き方に変わります", "帯のボタンで選ぶ");
      K.eq([minutes(b), b.shown("#liveHalf"), b.$("#liveExtra").textContent, b.shown("#liveExtra")], [["71'", "90+4'", "91'"], true, "延長をやめる", true], "選んだあと");
      K.eq(b.press("#liveExtra"), "延長を行いません", "やめる");
      K.eq([minutes(b), b.shown("#liveHalf"), "extra" in b.st.session.cfg, b.st.session.clock.some((c) => c.p === "h3" || c.p === "h4"), b.st.session.events.some((e) => "p" in e), b.st.session.subs.some((x) => "p" in x || "brk" in x)],
        [min, false, false, false, false, false], "やめたあと");
      if (!("extra" in cfg)) K.eq(b.App.match.meta.id, id, "試合の ID");
    }
    return K.bad;
  },
  // 延長をやめられないとき
  locked(src) {
    const K = col(), holds = {}, b = bench(src, { cfg: { ...G.template(), extra: true }, holds });
    const look = () => [b.$("#liveState").textContent, b.shown("#liveExtra")];
    b.toH2(); b.at(b.T().h2.end + 1);
    b.add(0, "⚽ 得点"); b.sub(1, 9, 14);
    K.eq(look(), ["停止中", true], "区切りの記録だけなら、やめられる");
    b.press("#liveHalf"); b.at(b.T().h3.start + 60); b.add(0, "⚽ 得点");
    K.eq(look(), ["進行中", false], "延長の途中");
    b.press("#liveStart"); b.st.session = L.withClock(b.st.session, "sync", 1e12, b.T().h2.end); b.wait(1e12); b.team(0);
    K.eq([look(), b.log()], [[LOCKED, false], "チームA の ⚽ 得点（91:00）を記録"], "後半の終わりへ戻した");
    holds.live = { why: "x" }; b.team(0);
    K.eq(b.$("#liveState").textContent, "停止中（保存データの扱いを選ぶまで入力できません）", "読めなかった保存の知らせが先");
    // 延長の無い試合では、印の付いた記録があっても出さない
    const plain = bench(src).toH2(); plain.at(plain.T().h2.end); plain.press("#liveStart");
    plain.st.session = { ...plain.st.session, events: [{ t: 600, type: "goal", team: b.App.match.teamOrder[0], p: "h4" }] }; plain.team(0);
    K.eq([plain.$("#liveState").textContent, plain.shown("#liveExtra")], ["停止中", true], "延長の無い試合");
    return K.bad;
  },
  // 区切りでアディショナルタイムを増やしたとき
  added(src) {
    const K = col();
    const step = (b, row, i) => { b.$("#liveLog").textContent = ""; b.$("#liveSubPick").children[row].children[i].onclick(); return b.log(); };
    const b = atBreak3(src); b.press("#liveAt");
    K.eq([step(b, 2, 2), b.now(), b.shown("#liveHalf")], [HOW, b.T().h2.end, true], "後半を増やす");
    K.eq(step(b, 2, 1), "", "後半を減らす");
    K.eq(step(b, 1, 2), "", "前半を増やす");
    b.st.session = L.withCfg(b.st.session, { ...b.st.session.cfg, added2: 30 }); b.press("#liveAt"); b.press("#liveAt");
    K.eq(step(b, 2, 2), "", "30 分から増やす（増えない）");
    const c = atBreak3(src); c.press("#liveHalf"); c.at(c.T().h3.start + 60); c.press("#liveAt");
    K.eq(step(c, 2, 2), "", "延長の途中で後半を増やす");
    const d = bench(src).toH2(); d.at(d.T().h2.end); d.press("#liveStart"); d.press("#liveAt");
    K.eq(step(d, 2, 2), "", "延長なし");
    return K.bad;
  },
  // #265 試合中の PK は、記録でも取り消しでも「作り直し → 保存 → 帯」を 1 回ずつ。PK 戦では作り直さない
  order(src) {
    const K = col(), b = bench(src).toH2(), ran = (go, want, what) => { b.order.length = 0; go(); K.eq(b.order, want, what); }, all = ["作り直し", "保存", "帯"];
    b.team(0); b.pk.kind = "match";
    for (const [what, id] of [["○", "#pkOk"], ["✕", "#pkNg"]]) { b.pk.cell = 4; ran(() => b.press(id), all, `試合中の PK ${what}`); }
    ran(() => b.press("#pkUndo"), all, "試合中の PK の取り消し");
    b.pk.kind = "shootout"; b.pk.cell = 4;
    ran(() => b.press("#pkOk"), ["保存"], "PK 戦の記録"); ran(() => b.press("#pkUndo"), ["保存"], "PK 戦の取り消し");
    return K.bad;
  },
  // #265 選手の欄の「G×N」の数え方（ui.mjs の文を取り出して、そのまま動かす）
  goals(src) {
    const K = col(), hit = /const goals = (evs\.filter\(.*\)\.length);/.exec(src);
    assert.ok(hit, "ui.mjs に「G×N」を数える文がある");
    const count = new Function("evs", "team", "no", "App", "E", `return ${hit[1]};`), s0 = L.create(G.template()), [A, B] = G.templateMatch().teamOrder;
    const n = (s, team, no) => { const m = L.matchOf(s); return count(E.eventsOf(m, E.actualScenario(m)), team, no, { match: m, t: 700 }, E); };
    const pen = (scored, kicker) => L.withPenalty(s0, { t: 600, team: A, kicker, cell: 4, scored });
    K.eq([n(pen(true, 10), A, 10), n(pen(true, 10), A, 9), n(pen(true, 10), B, 10), n(pen(false, 10), A, 10)], [1, 0, 0, 0], "10 番の PK ○（本人・別の番号・相手の 10 番）と ✕");
    K.eq(n(L.withEvent(s0, { t: 600, type: "goal", team: A, no: 10 }), A, 10), 1, "ふつうの得点");
    return K.bad;
  },
};

test("#222 画面: 記録の知らせは、試合に置かれた時刻で出す（得点など・交代・試合中の PK）", () => { assert.deepEqual(CHECKS.record(UI), []); });
test("#222 画面: 延長なしのライブで変わるのは、試合中の PK と、後半の終わりを過ぎた記録の知らせだけ（交代の時刻と「分」は同じ）", () => { assert.deepEqual(CHECKS.plain(UI), []); });
test("#222 画面: 取り消しの知らせに、消えた記録の種類・チーム・時刻が出る", () => { assert.deepEqual(CHECKS.undo(UI), []); });
test("#222 画面: 区切りの案内は、次に始めるピリオドで出し分ける（ハーフタイムの文は変わらない）", () => { assert.deepEqual(CHECKS.breaks(UI), []); });
test("#222 画面: 延長を選ぶボタン 2 つは時計を止めてから選び、やめると試合が選ぶ前に戻る", () => { assert.deepEqual(CHECKS.choose(UI), []); });
test("#222 画面: 延長の記録がある間は「延長をやめる」を出さず、理由を出す", () => { assert.deepEqual(CHECKS.locked(UI), []); });
test("#222 画面: 後半の終わりの区切りで後半を延ばしたときだけ、続け方を知らせる", () => { assert.deepEqual(CHECKS.added(UI), []); });
test("#265 画面: 試合中の PK の記録と取り消しは、作り直し → 保存 → 帯の順に 1 回ずつ。PK 戦では作り直さない", () => { assert.deepEqual(CHECKS.order(UI), []); });
test("#265 画面: 選手の「G×N」に、その選手が決めた PK が入る（外れた PK は入らない）", () => { assert.deepEqual(CHECKS.goals(UI), []); });

// [戻す形の名前, [[いまの文, 戻した文], …], 落ちるはずの確かめ]
const LOG = "liveLog(liveNoteAdd(before, liveState.session));";
const MUTANTS = [
  ["得点などの知らせを、入力の時刻で出す", [[`    ${LOG}\n    liveRenderBar();`, "    liveLog(`${App.match.teams[liveState.team].name} の ${ev.label}（${E.clockAt(App.match, t).disp}）を記録`);\n    liveRenderBar();"]], ["record", "plain"]],
  ["交代の知らせを、入力の時刻で出す", [[`liveRenderBar();\n        ${LOG}`, "liveRenderBar();\n        liveLog(`${App.match.teams[team].name} #${out} → #${n} の交代（${E.clockAt(App.match, t).disp}）を記録`);"]], ["record"]],
  ["試合中の PK の知らせを、○✕ だけにする", [["      note = liveNoteAdd(before, liveState.session);\n", ""]], ["record", "plain"]],
  ["PK の知らせから、GK の文を落とす", [["liveLog(`${note}${lead ? ` — GK は蹴る ${lead} 秒前に動いた` : \"\"}`);", "liveLog(note);"]], ["record"]],
  ["知らせの時刻を、試合に置かれた時刻にしない", [["E.clockAt(m, at ? at.t : rec.t).disp", "E.clockAt(m, rec.t).disp"]], ["record", "plain", "undo"]],
  ["区切りの交代にも、時刻を書く", [["when: atBreak ?? ", "when: "]], ["record", "undo"]],
  ["PK の種類を、成功と失敗に分けない", [["`PK ${rec.scored ? \"成功\" : \"失敗\"}`", "\"PK 成功\""]], ["record", "plain"]],
  ["「後半の最後」の文を出さない", [["if (next === \"h3\" && it.rec.p === \"h2\") return", "if (false) return"]], ["record"]],
  ["「延長前半の最後」の文を出さない", [["if (next === \"h4\" && it.rec.p === \"h3\") return", "if (false) return"]], ["record"]],
  ["ハーフタイムの記録にも「最後」の文を出す", [["if (next === \"h3\" && it.rec.p === \"h2\") return", "if ((next === \"h3\" && it.rec.p === \"h2\") || next === \"h2\") return"]], ["plain"]],
  ["延長前半に入った記録にも、「後半の最後」と書く", [["if (next === \"h3\" && it.rec.p === \"h2\") return", "if (next === \"h3\") return"]], ["record"]],
  ["延長後半に入った記録にも、「延長前半の最後」と書く", [["if (next === \"h4\" && it.rec.p === \"h3\") return", "if (next === \"h4\") return"]], ["record"]],
  ["取り消しの知らせを、前の文に戻す", [["liveLog(liveNoteUndo(before, liveState.session));", "liveLog(\"直前の入力を取り消しました\");"]], ["undo"]],
  ["試合中の PK の取り消しを、前の文に戻す", [["liveLog(inMatch ? liveNoteUndo(before, liveState.session) : ", "liveLog(inMatch ? \"直前の PK 記録を取り消しました\" : "]], ["undo"]],
  ["PK 戦の消す物が無いときも、取り消したと書く", [["(before.pk || []).length ? \"直前の PK 記録を取り消しました\" : \"取り消す記録がありません\"", "\"直前の PK 記録を取り消しました\""]], ["undo"]],
  ["取り消しの種類に、記録の label を書く", [["LIVE_EVENTS.find((e) => e.type === rec.type)?.label ?? \"出来事\"", "rec.label ?? \"出来事\""]], ["undo"]],
  ["区切りの案内を、どこでも前半の終わりの文にする", [["liveLog(LIVE_BREAK[R.live.breakAt(brk, App.match, Date.now())]);", "liveLog(LIVE_BREAK.h2);"]], ["breaks"]],
  ["同点の箱から選んだときに、「分」のことを書かない", [["で再開してください。一覧の「分」は、90+4' のような書き方に変わります\"", "で再開してください\""]], ["choose"]],
  ["帯のボタンで選んだときに、「分」のことを書かない", [["延長を行います（120分まで）。一覧の「分」は、90+4' のような書き方に変わります\"", "延長を行います（120分まで）\""]], ["choose"]],
  ["時計が動いたまま、延長を選ぶ", [["R.live.withExtra(on && R.live.isRunning(s) ? R.live.withClock(s, \"pause\", now) : s, on)", "R.live.withExtra(s, on)"]], ["choose"]],
  ["延長を選んだあとで、時計を止める", [["liveState.session = R.live.withExtra(on && R.live.isRunning(s) ? R.live.withClock(s, \"pause\", now) : s, on);", "liveState.session = R.live.withExtra(s, on); if (on && R.live.isRunning(s)) liveState.session = R.live.withClock(liveState.session, \"pause\", now);"]], ["choose"]],
  ["延長をやめても、試合定義に extra: false を残す", [["R.live.withExtra(on && R.live.isRunning(s) ? R.live.withClock(s, \"pause\", now) : s, on)", "R.live.withCfg(on && R.live.isRunning(s) ? R.live.withClock(s, \"pause\", now) : s, { ...s.cfg, extra: on })"]], ["choose"]],
  ["延長の記録があっても、「延長をやめる」を出す", [["ex.style.display = here && !held ? \"\" : \"none\";", "ex.style.display = here ? \"\" : \"none\";"]], ["locked"]],
  ["延長をやめられない理由を出さない", [["if (here && held && !holds.live) $(\"#liveState\")", "if (false) $(\"#liveState\")"]], ["locked"]],
  ["読めなかった保存の知らせより、延長の理由を先に出す", [["if (here && held && !holds.live)", "if (here && held)"]], ["locked"]],
  ["延長の無い試合でも、延長の理由を出す", [["const held = !!liveState.session.cfg.extra && ", "const held = "]], ["locked"]],
  ["後半を延ばしたときの続け方を出さない", [["if (key === \"added2\" && v > old && ", "if (false && "]], ["added"]],
  ["続け方を、前半を延ばしたときにも出す", [["if (key === \"added2\" && v > old && ", "if (v > old && "]], ["added"]],
  ["続け方を、減らしたとき・増えないときにも出す", [["if (key === \"added2\" && v > old && ", "if (key === \"added2\" && "]], ["added"]],
  ["続け方を、区切りでないときにも出す", [["v > old && R.live.breakAt(liveState.session, App.match, Date.now()) === \"h3\")", "v > old)"]], ["added"]],
];
test("#222 画面: 直した所を 1 つずつ戻すと、対応する確かめが落ちる", () => {
  const weak = [];
  for (const [name, patches, checks] of MUTANTS) {
    let src = UI;
    for (const [a, z] of patches) { assert.equal(src.split(a).length, 2, `戻す文が 1 か所に無い（${name}）: ${a}`); src = src.replace(a, () => z); }
    for (const c of checks) if (!CHECKS[c](src).length) weak.push(`${name} → ${c}`);
  }
  assert.deepEqual(weak, [], "戻しても落ちない確かめがある（見る力が無い）");
});
