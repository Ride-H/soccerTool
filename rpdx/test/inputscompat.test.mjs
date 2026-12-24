// 互換の控え（SEC-01）: 入口で形を確かめるようにしても、アプリが書き出した文書と、
// そこから「省ける項目を省いた形」「空にした形」を読み込んだ結果が変わらないこと。
//
// - 見本は手で選ばない。書く側の関数（generic.template / scenlib の書き出し 3 種 /
//   live の withEvent・withPenalty・withPk・withSub・toObj）で作り、そこから機械で崩す。
// - 比べる値: 試合 ID・種・スコア・世界の値・シナリオのキー・what-if の結果・
//   危険度の曲線の要約・書き出した JSON のバイト列（保存時刻は固定する）。
// - 期待値は、入口の確認を入れる前の src で記録した（下の EXPECTED）。
//   UPDATE_INPUTSCOMPAT=1 で実行すると、いまの値を表示するだけで比べない。
import { test } from "node:test";
import assert from "node:assert/strict";
import { RPDX, MATCHES } from "./load.mjs";

const G = RPDX.generic, SCN = RPDX.scenlib, L = RPDX.live, E = RPDX.engine, S = RPDX.subs;
const D = RPDX.danger, SIM = RPDX.sim;
const DUMP = process.env.UPDATE_INPUTSCOMPAT === "1";

// FNV-1a 32bit（golden.test.mjs と同じ。依存ゼロの安定ハッシュ）
const fnv = (str) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return ("0000000" + h.toString(16)).slice(-8);
};
const NOW = 1767225600000;                       // 保存時刻を固定する（比較のため）
const atNow = (fn) => { const real = Date.now; Date.now = () => NOW; try { return fn(); } finally { Date.now = real; } };
const clone = (o) => JSON.parse(JSON.stringify(o));
const clearAll = () => { for (const k of Object.keys(RPDX)) if (RPDX[k] && typeof RPDX[k].clearCaches === "function") RPDX[k].clearCaches(); };

/* ---------------- 機械で崩す（省く・空にする・null にする） ---------------- */
const OMIT = Symbol("omit");
const setAt = (doc, path, v) => {
  const out = clone(doc);
  let o = out;
  for (let i = 0; i < path.length - 1; i++) o = o[path[i]];
  const k = path[path.length - 1];
  if (v === OMIT) { if (Array.isArray(o)) o.splice(k, 1); else delete o[k]; } else o[k] = v;
  return out;
};
// 配列は先頭の 1 要素だけを代表として崩す（同じ形の繰り返しなので）。
const formsOf = (doc, maxDepth = 4) => {
  const out = [];
  const walk = (node, path, depth) => {
    if (depth > maxDepth || node === null || typeof node !== "object") return;
    const entries = Array.isArray(node) ? (node.length ? [[0, node[0]]] : []) : Object.entries(node);
    for (const [k, v] of entries) {
      const p = [...path, k], name = p.join(".");
      if (!Array.isArray(node)) out.push(["省く " + name, setAt(doc, p, OMIT)]);
      if (typeof v === "string" && v !== "") out.push(["空 " + name, setAt(doc, p, "")]);
      else if (Array.isArray(v) && v.length) out.push(["空 " + name, setAt(doc, p, [])]);
      else if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length) out.push(["空 " + name, setAt(doc, p, {})]);
      else if (typeof v === "number" || typeof v === "boolean") out.push(["null " + name, setAt(doc, p, null)]);
      walk(v, p, depth + 1);
    }
  };
  walk(doc, [], 0);
  return out;
};

/* ---------------- 読み込んだ結果の値 ----------------
   読めなかったもの（例外・断る）は区別しない。いまの版で例外になる崩し方は、入口で断るようになってよい。 */
const NG = "読めない";
// 試合定義（createMatch）: 試合 ID・スコア・試合の中身すべて（種から作られる能力値・得点・アンカー）・書き出し
const cfgValue = (cfg) => {
  let m;
  try { m = G.createMatch(clone(cfg)); } catch { return NG; }
  let bytes;
  try { bytes = fnv(atNow(() => SCN.serializeBundle(m, E.actualScenario(m), null))); } catch { bytes = "書けない"; }
  return `${m.meta.id}|${JSON.stringify(m.meta.score)}|${fnv(JSON.stringify(m))}|${bytes}`;
};
// 世界の値（位置・ボール）と危険度の曲線の要約・what-if の結果（重いので代表の見本だけ）
const worldValue = (m, sc) => { try { return worldValue0(m, sc); } catch { return "計算できない"; } };
const worldValue0 = (m, sc) => {
  clearAll();
  const range = E.playedRange(m);
  let pos = "";
  for (let t = range.t0 + 37; t < range.t1; t += 1409) {
    const st = E.stateAt(m, sc, t);
    for (const p of st.players) if (p.onPitch) pos += `${p.team}${p.no}:${p.x.toFixed(3)},${p.y.toFixed(3)};`;
    pos += `b${st.ball.x.toFixed(3)},${st.ball.y.toFixed(3)};`;
  }
  const pts = D.curve(m, sc, { step: 240, includeGK: false });
  const keys = E.teamKeys(m);
  const dm = keys.map((k) => `${k}:${(pts.reduce((a, p) => a + p.v[k], 0) / pts.length).toFixed(3)}`).join(",");
  const oc = sc.actual ? null : SIM.outcome(m, sc);
  return `${fnv(pos)}|${dm}|${oc ? JSON.stringify(oc.score) : "-"}`;
};
// バンドル（画面の applyBundle と同じ順: customMatch があれば試合を作り直してから読む）
const bundleRead = (baseMatch, text) => {
  let o;
  try { o = JSON.parse(text); } catch { return null; }
  let m = baseMatch;
  if (o && o.customMatch) { try { m = G.createMatch(o.customMatch); } catch { return null; } }
  let r;
  try { r = atNow(() => SCN.parseBundle(m, text)); } catch { return null; }
  return r.error ? null : { m, r };
};
const bundleValue = (baseMatch, text, heavy) => {
  const got = bundleRead(baseMatch, text);
  if (!got) return NG;
  const { m, r } = got;
  const live = r.live ? fnv(JSON.stringify(L.toObj(r.live))) : "-";
  const frame = r.frame ? fnv(SCN.serializeFrame(r.frame)) : "-";
  let bytes;
  try { bytes = fnv(atNow(() => SCN.serializeBundle(m, r.scenario, r.frame, r.live ? { live: r.live } : undefined))); } catch { bytes = "書けない"; }
  try {
    const base = `${m.meta.id}|${r.validation.ok ? "合格" : "検証NG"}|${E.scenarioKey(r.scenario)}|${frame}|${live}|${bytes}`;
    return heavy ? `${base}|${worldValue(m, r.scenario)}` : base;
  } catch { return "読めたが計算できない"; }
};
// ?scenario= の文字列
const scenarioValue = (match, obj, heavy) => {
  let r;
  try { r = SCN.parse(match, JSON.stringify(obj)); } catch { return NG; }
  try {
    const base = `${r.validation.ok ? "合格" : "検証NG"}|${E.scenarioKey(r.scenario)}|${fnv(SCN.serialize(r.scenario))}`;
    return heavy ? `${base}|${worldValue(match, r.scenario)}` : base;
  } catch { return "読めたが計算できない"; }
};
// ライブの記録（toObj の形）
const WALL = 2_000_000;
const liveValue = (obj) => {
  let s;
  try { s = L.fromObj(clone(obj), WALL); } catch { return NG; }
  if (!s) return NG;
  let m;
  try { m = L.matchOf(s); } catch { return `${fnv(JSON.stringify(L.toObj(s)))}|試合を作れない`; }
  return `${fnv(JSON.stringify(L.toObj(s)))}|${m.meta.id}|${JSON.stringify(m.meta.score)}|${fnv(JSON.stringify(m))}`;
};
// PK 戦の文書
const shootoutValue = (obj) => {
  let r;
  try { r = SCN.parseShootout(JSON.stringify(obj)); } catch { return NG; }
  if (r.error) return NG;
  return fnv(JSON.stringify(r.shootout));
};

/* ---------------- 見本（書く側の関数で作る） ---------------- */
const NAMES = ["O'Neil", "A&B", "He said \"x\"", "<b>", "日本語太郎", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", "\u2764\uFE0F",
  "\u{1F1EF}\u{1F1F5}", "  前後に空白  ", "e\u0301", "\u0645\u062D\u0645\u062F"];
const oddCfg = () => {
  const c = G.template();
  c.seed = "compat-odd";
  c.home.name = "O'Neil & <b>\"FC\"";
  c.away.name = "  南高校\u{1F468}\u200D\u{1F469}\u200D\u{1F467}  ";
  NAMES.forEach((n, i) => { const q = c.home.squad[i + 1]; q.name = n; q.ja = n; delete q.label; });
  return c;
};
const noSeedNoAttrs = () => { const c = G.template(); delete c.seed; return c; };
const numericCodes = () => { const c = G.template(); c.home.code = "123"; c.away.code = "45"; return c; };

// what-if: 上書きをすべて含む（交代・退場と10人シェイプ・外的失点・減点・配置の微調整・陣形の変更・
// 能力値と名前の上書き・編集アンカー・ボール編集・HT 修正）
// 検証に通る最初の候補を決定論的に選ぶ（手で背番号を選ばない）
const firstValid = (cands) => { for (const f of cands) { const r = f(); if (r.validation.ok) return r.scenario; } throw new Error("候補が無い"); };
const allOverrides = (m) => {
  const [a, b] = E.teamKeys(m);
  let sc = S.fromActual(m, "互換の見本");
  if (sc.subs[a].length) sc = S.withoutSub(m, sc, a, sc.subs[a].length - 1).scenario;   // 枠を 1 つ空ける
  const squadOf = (k) => m.teams[k].squad.filter((p) => p.pos !== "GK").map((p) => p.no);
  const times = [...new Set([...sc.subs[a].map((x) => x.t), 3600])];
  const subC = [];
  for (const t of times) for (const out of squadOf(a)) for (const inn of squadOf(a)) if (out !== inn)
    subC.push(() => S.withSub(m, sc, a, { t, out, in: inn }));
  sc = firstValid(subC);
  sc = firstValid(squadOf(b).map((no) => () => S.withOutage(m, sc, b, { t: 3000, no, kind: "red-card", reshape: "10_441" })));
  sc = S.withShockGoal(m, sc, { t: 2000, team: a, kind: "keeper-error" }).scenario;
  const goal = m.events.find((e) => e.type === "goal");
  if (goal) sc = S.withRemoveGoal(m, sc, { team: goal.team, t: goal.t }).scenario;
  sc = S.withTweak(m, sc, a, Object.keys(m.teams[a].phases[0].assign)[3], 0.05, -0.1).scenario;
  sc = S.withFormation(m, sc, b, 60, "433").scenario;
  sc = S.fork(m, sc);
  sc.attrOverrides = { [a]: { 9: { pac: 61, att: 88 } } };
  sc.nameOverrides = { [b]: { 10: { name: "A&B", ja: "日本語の名前", label: "<b>" } } };
  // HT 修正は収録試合でだけ付ける（テンプレートの試合では、いまの版でもエンジンが計算できない）
  if (m.meta.calibrated !== false) sc.opponentHt = { team: a, archetype: "manpower" };
  const fr = E.editFrameAt(m, sc, 1500);
  const p = fr.players.find((x) => x.onPitch && x.team === a && x.no !== 1);
  p.x += 6; p.y -= 4;
  if (fr.ball) { fr.ball.x += 8; fr.ball.y += 3; }
  sc = SCN.scenarioFromFrame(m, fr, sc).scenario;
  return { scenario: sc, frame: E.editFrameAt(m, sc, 1800) };
};

// ライブ: 延長・試合中の PK（升目あり／なし）・PK 戦・順番・交代・ピリオドの印
const liveFull = () => {
  const T0 = 1_000_000;
  const cfg = G.template(); cfg.extra = true;
  let s = L.withClock(L.create(cfg), "start", T0);
  for (const [type, label, t] of [["goal", "⚽ 得点", 600], ["shot", "🎯 シュート", 900], ["corner", "🚩 CK", 1200],
    ["yellow", "🟨 警告", 1300], ["red", "🟥 退場", 1400]]) s = L.withEvent(s, { t, type, team: "TMA", label });
  s = L.withSub(s, { t: 1500, team: "TMB", out: 7, in: 15 });
  const pk = (o) => ({ kicker: null, gk: null, approach: null, gkMove: null, cell: 4, scored: true,
    approachAt: null, gkMoveAt: null, kickAt: null, ...o });
  s = L.withPenalty(s, pk({ t: 1600, team: "TMB", kicker: 9, gk: 1, approach: "L", gkMove: "R", approachAt: 1, gkMoveAt: 2, kickAt: 3 }));
  s = L.withPenalty(s, pk({ t: 1700, team: "TMA", cell: null, scored: false }));
  const m = L.matchOf(s);
  let wall = T0 + 10_000;
  for (const k of ["h1", "h2", "h3"]) {
    wall += 10_000;
    s = L.withClock(s, "sync", wall, m.time[k].end - 1);
    const brk = L.atHalfBreak(s, m, wall + 1500);
    s = L.startSecondHalf(brk, m, wall + 3000);
  }
  s = L.withPk(s, pk({ team: "TMA", kicker: 9, gk: 1, approach: "L", gkMove: "R", cell: 0, approachAt: 1000, gkMoveAt: 1800, kickAt: 2000 }));
  s = L.withPk(s, { team: "TMB", cell: 8, scored: false });
  s = L.withPk(s, pk({ team: "TMA", kicker: 10, cell: 6, scored: false }));
  s = L.withPkOrder(s, "TMA", [9, 10, 7]);
  s = L.withClock(s, "pause", wall + 60_000);
  return s;
};
// ライブで日本語のチーム名に変える（画面の liveRenameCfg と同じ処理）
const renameCfg = (cfg, home, away) => {
  const out = JSON.parse(JSON.stringify(cfg));
  const put = (side, name) => {
    out[side].name = name; out[side].nameEn = name;
    out[side].code = (name.replace(/[^A-Za-z0-9ぁ-んァ-ヶ一-龠]/g, "").slice(0, 3) || out[side].code).toUpperCase();
  };
  put("home", home); put("away", away);
  if (out.home.code === out.away.code) out.away.code = out.away.code + "2";
  return out;
};

/* ---------------- 全部の値を計算する ---------------- */
const computeAll = () => {
  const V = {};
  const tpl = G.templateMatch();
  const rec = MATCHES["wc2026-r32-bra-jpn"];

  // 1) 試合定義
  const cfgSamples = { "テンプレート": G.template(), "変な名前": oddCfg(), "種と能力値なし": noSeedNoAttrs(), "数字だけの記号": numericCodes() };
  for (const [n, c] of Object.entries(cfgSamples)) {
    V[`試合定義 ${n}`] = cfgValue(c);
    const m = G.createMatch(clone(c));
    V[`試合定義 ${n} 世界`] = worldValue(m, E.actualScenario(m));
  }
  const customMatch = JSON.parse(SCN.serializeBundle(tpl, E.actualScenario(tpl), null)).customMatch;
  V["試合定義 書き出したもの"] = cfgValue(customMatch);
  for (const [n, c] of formsOf(customMatch)) V[`試合定義 書き出したもの ${n}`] = cfgValue(c);
  for (const [n, c] of formsOf(G.template(), 2)) V[`試合定義 テンプレート ${n}`] = cfgValue(c);

  // 2) 変な名前の往復（書き出し → 読み込み → 書き出し で同じバイト列）
  {
    const m = G.createMatch(oddCfg());
    const b1 = atNow(() => SCN.serializeBundle(m, E.actualScenario(m), null));
    const got = bundleRead(m, b1);
    const b2 = atNow(() => SCN.serializeBundle(got.m, got.r.scenario, null));
    V["変な名前 往復"] = `${fnv(b1)}|${b1 === b2 ? "同じ" : "違う"}`;
  }

  // 3) バンドル: 上書きをすべて含む（テンプレートと収録試合）・空のシナリオ
  const tplAll = allOverrides(tpl);
  const bTpl = atNow(() => SCN.serializeBundle(tpl, tplAll.scenario, tplAll.frame));
  V["バンドル テンプレート 上書きすべて"] = bundleValue(tpl, bTpl, true);
  // 崩した形は編集フレームを外して作る（フレームの読み込みは毎回世界を計算するので重い）。
  // フレームは、実試合のシナリオの上で別に崩す。
  const noFrame = (text) => { const o = JSON.parse(text); delete o.frame; return o; };
  for (const [n, o] of formsOf(noFrame(bTpl), 3)) {
    if (n.includes("customMatch")) continue;                       // 試合定義は 1) で崩している
    V[`バンドル テンプレート 上書きすべて ${n}`] = bundleValue(tpl, JSON.stringify(o), false);
  }
  const recAll = allOverrides(rec);
  const bRec = atNow(() => SCN.serializeBundle(rec, recAll.scenario, recAll.frame));
  V["バンドル 収録試合 上書きすべて"] = bundleValue(rec, bRec, true);
  for (const [n, o] of formsOf(noFrame(bRec), 3)) V[`バンドル 収録試合 上書きすべて ${n}`] = bundleValue(rec, JSON.stringify(o), false);
  for (const m of [tpl, rec]) {
    const bf = JSON.parse(atNow(() => SCN.serializeBundle(m, E.actualScenario(m), E.editFrameAt(m, E.actualScenario(m), 1500))));
    V[`バンドル フレーム ${m.meta.id}`] = bundleValue(m, JSON.stringify(bf), false);
    for (const [n, o] of formsOf({ frame: bf.frame }, 3)) V[`バンドル フレーム ${m.meta.id} ${n}`] = bundleValue(m, JSON.stringify({ ...bf, ...o }), false);
  }
  for (const m of Object.values(MATCHES))
    V[`バンドル 収録試合 空 ${m.meta.id}`] = bundleValue(m, atNow(() => SCN.serializeBundle(m, E.actualScenario(m), null)), false);
  V["バンドル テンプレート 空"] = bundleValue(tpl, atNow(() => SCN.serializeBundle(tpl, E.actualScenario(tpl), null)), false);

  // 4) ?scenario= の文字列
  const scObj = JSON.parse(SCN.serialize(tplAll.scenario));
  V["シナリオ テンプレート 上書きすべて"] = scenarioValue(tpl, scObj, false);   // 世界の値はバンドルの側で見ている
  for (const [n, o] of formsOf(scObj, 3)) V[`シナリオ テンプレート 上書きすべて ${n}`] = scenarioValue(tpl, o, false);
  const scRec = JSON.parse(SCN.serialize(recAll.scenario));
  V["シナリオ 収録試合 上書きすべて"] = scenarioValue(rec, scRec, false);
  V["シナリオ 空"] = scenarioValue(tpl, JSON.parse(SCN.serialize(S.fromActual(tpl, "空"))), false);   // 名前を空にすると通し番号が入る

  // 5) ライブの記録（延長と PK を含む）と、その自動保存（バンドルに同梱）
  const s = liveFull();
  const lo = L.toObj(s);
  V["ライブ 延長とPK"] = liveValue(lo);
  for (const [n, o] of formsOf(lo, 3)) {
    if (n.includes(" cfg.")) continue;                              // 名簿は 1) で崩している
    V[`ライブ 延長とPK ${n}`] = liveValue(o);
  }
  const lm = L.matchOf(s);
  const autosave = atNow(() => SCN.serializeBundle(lm, E.actualScenario(lm), null, { live: s }));
  V["ライブ 自動保存"] = bundleValue(tpl, autosave, false);
  V["ライブ 自動保存 世界"] = worldValue(lm, E.actualScenario(lm));
  const s0 = L.create(G.template());
  V["ライブ 開始前"] = liveValue(L.toObj(s0));
  V["ライブ 開始前 自動保存"] = bundleValue(tpl, atNow(() => SCN.serializeBundle(L.matchOf(s0), E.actualScenario(L.matchOf(s0)), null, { live: s0 })), false);

  // 6) 日本語名に変えて入り直したライブ（自動保存 → 読み込み → 作り直し）
  {
    const sJ = L.withCfg(s, renameCfg(s.cfg, "県立南高校", "北高校"));
    const mJ = L.matchOf(sJ);
    const saved = atNow(() => SCN.serializeBundle(mJ, E.actualScenario(mJ), null, { live: sJ }));
    V["ライブ 日本語名"] = bundleValue(tpl, saved, false);
    const got = bundleRead(tpl, saved);
    const back = L.matchOf(got.r.live);
    V["ライブ 日本語名 入り直し"] = `${back.meta.id}|${JSON.stringify(back.meta.score)}|${worldValue(back, E.actualScenario(back))}`;
  }

  // 7) PK 戦の文書と、2 件以上の蓄積とその集計
  const doc = JSON.parse(atNow(() => SCN.serializeShootout(s, lm)));
  V["PK文書"] = shootoutValue(doc);
  for (const [n, o] of formsOf(doc, 3)) V[`PK文書 ${n}`] = shootoutValue(o);
  const doc0 = JSON.parse(atNow(() => SCN.serializeShootout(s0, L.matchOf(s0), "県大会 決勝")));
  V["PK文書 0本"] = shootoutValue(doc0);
  const sJ = L.withCfg(s, renameCfg(s.cfg, "県立南高校", "北高校"));
  const docJ = JSON.parse(atNow(() => SCN.serializeShootout(sJ, L.matchOf(sJ))));
  const store = JSON.stringify([doc, doc0, docJ]);
  V["PKの蓄積 3件"] = `${fnv(store)}|${fnv(JSON.stringify(L.pkAccumulate(JSON.parse(store))))}`;
  return V;
};

/* ---------------- 期待値（入口の確認を入れる前の src で記録） ---------------- */
const EXPECTED = {
  "試合定義 テンプレート": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 テンプレート 世界": "e2afca46|TMA:14.884,TMB:12.834|-",
  "試合定義 変な名前": "custom-compat-odd|{\"TMA\":0,\"TMB\":1}|ed08c3e9|0acdc738",
  "試合定義 変な名前 世界": "87412382|TMA:10.035,TMB:16.592|-",
  "試合定義 種と能力値なし": "custom-TMATMB|{\"TMA\":3,\"TMB\":0}|846c73f2|0fd54b6c",
  "試合定義 種と能力値なし 世界": "b534c2ea|TMA:28.061,TMB:7.428|-",
  "試合定義 数字だけの記号": "custom-template-generic|{\"45\":2,\"123\":1}|5d2d60b8|2989002a",
  "試合定義 数字だけの記号 世界": "b59d7068|45:13.680,123:17.646|-",
  "試合定義 書き出したもの": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く seed": "custom-TMATMB|{\"TMA\":3,\"TMB\":0}|846c73f2|0fd54b6c",
  "試合定義 書き出したもの 空 seed": "custom-TMATMB|{\"TMA\":3,\"TMB\":0}|846c73f2|0fd54b6c",
  "試合定義 書き出したもの 省く competition": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|85864252|1ef10dee",
  "試合定義 書き出したもの 空 competition": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|85864252|1ef10dee",
  "試合定義 書き出したもの 省く stage": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|f2773548|4ed3a834",
  "試合定義 書き出したもの 空 stage": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|f2773548|4ed3a834",
  "試合定義 書き出したもの 省く venue": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|e7e7f2c3|8c9f3095",
  "試合定義 書き出したもの 空 venue": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|e7e7f2c3|8c9f3095",
  "試合定義 書き出したもの 省く added1": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null added1": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く added2": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null added2": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home": "読めない",
  "試合定義 書き出したもの 空 home": "読めない",
  "試合定義 書き出したもの 省く home.code": "custom-template-generic|{\"undefined\":1,\"TMB\":2}|10161b91|0ba79d75",
  "試合定義 書き出したもの 空 home.code": "custom-template-generic|{\"\":1,\"TMB\":2}|acb8a1f2|7a018652",
  "試合定義 書き出したもの 省く home.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|73639956|89159ff2",
  "試合定義 書き出したもの 空 home.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|73639956|89159ff2",
  "試合定義 書き出したもの 省く home.nameEn": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|05ac0dde|0eec8d92",
  "試合定義 書き出したもの 空 home.nameEn": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|05ac0dde|0eec8d92",
  "試合定義 書き出したもの 省く home.coach": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 home.coach": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home.formation": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|f2978028|f152874c",
  "試合定義 書き出したもの 空 home.formation": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|f2978028|f152874c",
  "試合定義 書き出したもの 省く home.color": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 home.color": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home.colorDeep": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 home.colorDeep": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home.kit": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 home.kit": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|406cf32e|8cd30b2c",
  "試合定義 書き出したもの 省く home.kit.shirt": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|9c438892|8f862d4c",
  "試合定義 書き出したもの 空 home.kit.shirt": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|0203fef8|9f3be242",
  "試合定義 書き出したもの 省く home.kit.shorts": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|b5530b6d|8cfd7e47",
  "試合定義 書き出したもの 空 home.kit.shorts": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|a8aff22c|d8920606",
  "試合定義 書き出したもの 省く home.kit.number": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|a0f55a62|1b3179a0",
  "試合定義 書き出したもの 空 home.kit.number": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|2b52192b|5a2ffaed",
  "試合定義 書き出したもの 省く home.kit.gk": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|ca267bba|e1a299a2",
  "試合定義 書き出したもの 空 home.kit.gk": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|4b95a71a|76d12488",
  "試合定義 書き出したもの 省く home.kit.gkNumber": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|b8db2cc3|47283655",
  "試合定義 書き出したもの 空 home.kit.gkNumber": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|4e0a8d58|dc1ccf6a",
  "試合定義 書き出したもの 省く home.captainOrder": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home.xi": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 home.xi": "custom-template-generic|{\"TMA\":0,\"TMB\":0}|9f104eeb|b1f85a50",
  "試合定義 書き出したもの 省く home.xi.GK": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|af2ed518|ac4461c5",
  "試合定義 書き出したもの null home.xi.GK": "読めない",
  "試合定義 書き出したもの 省く home.xi.RB": "custom-template-generic|{\"TMA\":1,\"TMB\":3}|eb3bb247|3c7e86d6",
  "試合定義 書き出したもの null home.xi.RB": "読めない",
  "試合定義 書き出したもの 省く home.xi.RCB": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|460ba75f|808b1fe9",
  "試合定義 書き出したもの null home.xi.RCB": "読めない",
  "試合定義 書き出したもの 省く home.xi.LCB": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|a4cc8d6e|f50e4f54",
  "試合定義 書き出したもの null home.xi.LCB": "読めない",
  "試合定義 書き出したもの 省く home.xi.LB": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|03d43570|dd9064b2",
  "試合定義 書き出したもの null home.xi.LB": "読めない",
  "試合定義 書き出したもの 省く home.xi.DM": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|34bdd778|e3273d92",
  "試合定義 書き出したもの null home.xi.DM": "読めない",
  "試合定義 書き出したもの 省く home.xi.RCM": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|461c7e74|bab8e8f9",
  "試合定義 書き出したもの null home.xi.RCM": "読めない",
  "試合定義 書き出したもの 省く home.xi.LCM": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|0496c035|1f989f97",
  "試合定義 書き出したもの null home.xi.LCM": "読めない",
  "試合定義 書き出したもの 省く home.xi.RW": "custom-template-generic|{\"TMA\":1,\"TMB\":3}|f8c7f4e4|28af65f8",
  "試合定義 書き出したもの null home.xi.RW": "読めない",
  "試合定義 書き出したもの 省く home.xi.ST": "custom-template-generic|{\"TMA\":1,\"TMB\":3}|8aac582f|01360dc3",
  "試合定義 書き出したもの null home.xi.ST": "読めない",
  "試合定義 書き出したもの 省く home.xi.LW": "custom-template-generic|{\"TMA\":1,\"TMB\":3}|d526b08b|48f6564b",
  "試合定義 書き出したもの null home.xi.LW": "読めない",
  "試合定義 書き出したもの 省く home.squad": "読めない",
  "試合定義 書き出したもの 空 home.squad": "読めない",
  "試合定義 書き出したもの 空 home.squad.0": "読めない",
  "試合定義 書き出したもの 省く home.squad.0.no": "読めない",
  "試合定義 書き出したもの null home.squad.0.no": "読めない",
  "試合定義 書き出したもの 省く home.squad.0.pos": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|211e7e94|68d42a46",
  "試合定義 書き出したもの 空 home.squad.0.pos": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6d8c92de|678fd612",
  "試合定義 書き出したもの 省く home.squad.0.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|69bf54aa|a7b588ae",
  "試合定義 書き出したもの 空 home.squad.0.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|130c8525|8b9d0cf3",
  "試合定義 書き出したもの 省く home.squad.0.ja": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|65520502|077efe26",
  "試合定義 書き出したもの 空 home.squad.0.ja": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|65520502|077efe26",
  "試合定義 書き出したもの 省く home.squad.0.label": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|d66a833e|88164fb6",
  "試合定義 書き出したもの 空 home.squad.0.label": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|d66a833e|88164fb6",
  "試合定義 書き出したもの 省く home.squad.0.attrs": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 home.squad.0.attrs": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home.squad.0.attrs.pac": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null home.squad.0.attrs.pac": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home.squad.0.attrs.sta": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null home.squad.0.attrs.sta": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home.squad.0.attrs.def": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null home.squad.0.attrs.def": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home.squad.0.attrs.att": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null home.squad.0.attrs.att": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home.squad.0.attrs.tec": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null home.squad.0.attrs.tec": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く home.squad.0.attrs.aer": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null home.squad.0.attrs.aer": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away": "読めない",
  "試合定義 書き出したもの 空 away": "読めない",
  "試合定義 書き出したもの 省く away.code": "custom-template-generic|{\"TMA\":1,\"undefined\":2}|b7c4e41f|ccefc990",
  "試合定義 書き出したもの 空 away.code": "custom-template-generic|{\"TMA\":1,\"\":2}|8a5be756|a13f983b",
  "試合定義 書き出したもの 省く away.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|3e9834c8|8e029b6e",
  "試合定義 書き出したもの 空 away.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|3e9834c8|8e029b6e",
  "試合定義 書き出したもの 省く away.nameEn": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|776d02ca|d365bf1c",
  "試合定義 書き出したもの 空 away.nameEn": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|776d02ca|d365bf1c",
  "試合定義 書き出したもの 省く away.coach": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 away.coach": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.formation": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 away.formation": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.color": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 away.color": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.colorDeep": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 away.colorDeep": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.kit": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 away.kit": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|1333bcf3|9853c187",
  "試合定義 書き出したもの 省く away.kit.shirt": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|819f0293|ae44cec3",
  "試合定義 書き出したもの 空 away.kit.shirt": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|0ef62fe9|8e7dbf8f",
  "試合定義 書き出したもの 省く away.kit.shorts": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|50fad325|f0f4a8f7",
  "試合定義 書き出したもの 空 away.kit.shorts": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|f0f499ee|69942792",
  "試合定義 書き出したもの 省く away.kit.number": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|94fb458c|ada583d0",
  "試合定義 書き出したもの 空 away.kit.number": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6fe42563|d00abeb9",
  "試合定義 書き出したもの 省く away.kit.gk": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|b637ea64|c5728a26",
  "試合定義 書き出したもの 空 away.kit.gk": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|a2085614|78d311e8",
  "試合定義 書き出したもの 省く away.kit.gkNumber": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|91cd0aa7|1ac89971",
  "試合定義 書き出したもの 空 away.kit.gkNumber": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|8a75ef1e|5ac3ed7e",
  "試合定義 書き出したもの 省く away.captainOrder": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.xi": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 away.xi": "custom-template-generic|{\"TMA\":0,\"TMB\":0}|3035bc97|d2f81fc3",
  "試合定義 書き出したもの 省く away.xi.GK": "custom-template-generic|{\"TMA\":1,\"TMB\":3}|a78065e2|99a8f181",
  "試合定義 書き出したもの null away.xi.GK": "読めない",
  "試合定義 書き出したもの 省く away.xi.RB": "custom-template-generic|{\"TMA\":1,\"TMB\":3}|1699bd52|05d6e0ec",
  "試合定義 書き出したもの null away.xi.RB": "読めない",
  "試合定義 書き出したもの 省く away.xi.RCB": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|fccc5419|68a63e50",
  "試合定義 書き出したもの null away.xi.RCB": "読めない",
  "試合定義 書き出したもの 省く away.xi.LCB": "custom-template-generic|{\"TMA\":1,\"TMB\":3}|538683d5|513777c9",
  "試合定義 書き出したもの null away.xi.LCB": "読めない",
  "試合定義 書き出したもの 省く away.xi.LB": "custom-template-generic|{\"TMA\":1,\"TMB\":3}|22d3e54d|5ed6b647",
  "試合定義 書き出したもの null away.xi.LB": "読めない",
  "試合定義 書き出したもの 省く away.xi.RM": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|5d00b1e3|e30803d4",
  "試合定義 書き出したもの null away.xi.RM": "読めない",
  "試合定義 書き出したもの 省く away.xi.RCM": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|93b72543|58af75ab",
  "試合定義 書き出したもの null away.xi.RCM": "読めない",
  "試合定義 書き出したもの 省く away.xi.LCM": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|9903c898|d3e3a031",
  "試合定義 書き出したもの null away.xi.LCM": "読めない",
  "試合定義 書き出したもの 省く away.xi.LM": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|b1a1dd1c|06529d7f",
  "試合定義 書き出したもの null away.xi.LM": "読めない",
  "試合定義 書き出したもの 省く away.xi.RS": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|5ff2e428|b4c4e1d7",
  "試合定義 書き出したもの null away.xi.RS": "読めない",
  "試合定義 書き出したもの 省く away.xi.LS": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|4096976d|7f899960",
  "試合定義 書き出したもの null away.xi.LS": "読めない",
  "試合定義 書き出したもの 省く away.squad": "読めない",
  "試合定義 書き出したもの 空 away.squad": "読めない",
  "試合定義 書き出したもの 空 away.squad.0": "読めない",
  "試合定義 書き出したもの 省く away.squad.0.no": "読めない",
  "試合定義 書き出したもの null away.squad.0.no": "読めない",
  "試合定義 書き出したもの 省く away.squad.0.pos": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|014f537e|eea16bc8",
  "試合定義 書き出したもの 空 away.squad.0.pos": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|1950da36|90c4d442",
  "試合定義 書き出したもの 省く away.squad.0.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|7756d621|7487618b",
  "試合定義 書き出したもの 空 away.squad.0.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|8b833acc|51910a30",
  "試合定義 書き出したもの 省く away.squad.0.ja": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|11d37e3e|de0deafa",
  "試合定義 書き出したもの 空 away.squad.0.ja": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|11d37e3e|de0deafa",
  "試合定義 書き出したもの 省く away.squad.0.label": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|9cdf073c|d0442624",
  "試合定義 書き出したもの 空 away.squad.0.label": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|9cdf073c|d0442624",
  "試合定義 書き出したもの 省く away.squad.0.attrs": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 空 away.squad.0.attrs": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.squad.0.attrs.pac": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null away.squad.0.attrs.pac": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.squad.0.attrs.sta": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null away.squad.0.attrs.sta": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.squad.0.attrs.def": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null away.squad.0.attrs.def": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.squad.0.attrs.att": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null away.squad.0.attrs.att": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.squad.0.attrs.tec": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null away.squad.0.attrs.tec": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの 省く away.squad.0.attrs.aer": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 書き出したもの null away.squad.0.attrs.aer": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 テンプレート 省く seed": "custom-TMATMB|{\"TMA\":3,\"TMB\":0}|846c73f2|0fd54b6c",
  "試合定義 テンプレート 空 seed": "custom-TMATMB|{\"TMA\":3,\"TMB\":0}|846c73f2|0fd54b6c",
  "試合定義 テンプレート 省く competition": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|85864252|1ef10dee",
  "試合定義 テンプレート 空 competition": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|85864252|1ef10dee",
  "試合定義 テンプレート 省く stage": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|f2773548|4ed3a834",
  "試合定義 テンプレート 空 stage": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|f2773548|4ed3a834",
  "試合定義 テンプレート 省く venue": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|e7e7f2c3|8c9f3095",
  "試合定義 テンプレート 空 venue": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|e7e7f2c3|8c9f3095",
  "試合定義 テンプレート 省く home": "読めない",
  "試合定義 テンプレート 空 home": "読めない",
  "試合定義 テンプレート 省く home.code": "custom-template-generic|{\"undefined\":1,\"TMB\":2}|ba87ab6f|d6c07f92",
  "試合定義 テンプレート 空 home.code": "custom-template-generic|{\"\":1,\"TMB\":2}|b9e05f4f|b9b235d1",
  "試合定義 テンプレート 省く home.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|73639956|89159ff2",
  "試合定義 テンプレート 空 home.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|73639956|89159ff2",
  "試合定義 テンプレート 省く home.nameEn": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|05ac0dde|0eec8d92",
  "試合定義 テンプレート 空 home.nameEn": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|05ac0dde|0eec8d92",
  "試合定義 テンプレート 省く home.formation": "custom-template-generic|{\"TMA\":1,\"TMB\":3}|559c5ffa|177ddb6c",
  "試合定義 テンプレート 空 home.formation": "custom-template-generic|{\"TMA\":1,\"TMB\":3}|559c5ffa|177ddb6c",
  "試合定義 テンプレート 省く home.color": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 テンプレート 空 home.color": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 テンプレート 省く home.squad": "読めない",
  "試合定義 テンプレート 空 home.squad": "custom-template-generic|{\"TMA\":0,\"TMB\":0}|f5e8000c|ff3499db",
  "試合定義 テンプレート 空 home.squad.0": "読めない",
  "試合定義 テンプレート 省く away": "読めない",
  "試合定義 テンプレート 空 away": "読めない",
  "試合定義 テンプレート 省く away.code": "custom-template-generic|{\"TMA\":1,\"undefined\":2}|a94bf71f|084f07a2",
  "試合定義 テンプレート 空 away.code": "custom-template-generic|{\"TMA\":1,\"\":2}|16cefbfa|54603162",
  "試合定義 テンプレート 省く away.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|3e9834c8|8e029b6e",
  "試合定義 テンプレート 空 away.name": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|3e9834c8|8e029b6e",
  "試合定義 テンプレート 省く away.nameEn": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|776d02ca|d365bf1c",
  "試合定義 テンプレート 空 away.nameEn": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|776d02ca|d365bf1c",
  "試合定義 テンプレート 省く away.formation": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 テンプレート 空 away.formation": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 テンプレート 省く away.color": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 テンプレート 空 away.color": "custom-template-generic|{\"TMA\":1,\"TMB\":2}|6c962434|82c24b38",
  "試合定義 テンプレート 省く away.squad": "読めない",
  "試合定義 テンプレート 空 away.squad": "custom-template-generic|{\"TMA\":0,\"TMB\":0}|4fb6eeb2|a8d3a1a8",
  "試合定義 テンプレート 空 away.squad.0": "読めない",
  "変な名前 往復": "0acdc738|同じ",
  "バンドル テンプレート 上書きすべて": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||e8f296f7|-|70528ff8|93dca972|TMA:18.131,TMB:12.662|{\"TMA\":2,\"TMB\":1}",
  "バンドル テンプレート 上書きすべて 省く v": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|e20990bb",
  "バンドル テンプレート 上書きすべて null v": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|e20990bb",
  "バンドル テンプレート 上書きすべて 省く kind": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|e20990bb",
  "バンドル テンプレート 上書きすべて 空 kind": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|e20990bb",
  "バンドル テンプレート 上書きすべて 省く match": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|e20990bb",
  "バンドル テンプレート 上書きすべて 空 match": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|e20990bb",
  "バンドル テンプレート 上書きすべて 省く label": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|9e5fd54d",
  "バンドル テンプレート 上書きすべて 空 label": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|9e5fd54d",
  "バンドル テンプレート 上書きすべて 省く overrides": "custom-template-generic|合格|7|0|||||-|-|2c6ddcdc",
  "バンドル テンプレート 上書きすべて 空 overrides": "custom-template-generic|合格|7|0|||||-|-|2c6ddcdc",
  "バンドル テンプレート 上書きすべて 省く overrides.subs": "custom-template-generic|合格|-279029210|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|56aba80a",
  "バンドル テンプレート 上書きすべて 空 overrides.subs": "custom-template-generic|合格|-279029210|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|56aba80a",
  "バンドル テンプレート 上書きすべて 省く overrides.subs.TMA": "custom-template-generic|合格|-279029210|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|56aba80a",
  "バンドル テンプレート 上書きすべて 空 overrides.subs.TMA": "custom-template-generic|合格|-279029210|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|56aba80a",
  "バンドル テンプレート 上書きすべて 空 overrides.subs.TMA.0": "custom-template-generic|検証NG|-496167859|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|83cf45a2",
  "バンドル テンプレート 上書きすべて 省く overrides.lineup": "custom-template-generic|合格|158195971|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|65c8c8e0",
  "バンドル テンプレート 上書きすべて 空 overrides.lineup": "custom-template-generic|合格|158195971|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|975bae5b",
  "バンドル テンプレート 上書きすべて 省く overrides.lineup.TMB": "custom-template-generic|合格|158195971|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|975bae5b",
  "バンドル テンプレート 上書きすべて 空 overrides.lineup.TMB": "読めない",
  "バンドル テンプレート 上書きすべて 省く overrides.lineup.TMB.phases": "読めない",
  "バンドル テンプレート 上書きすべて 空 overrides.lineup.TMB.phases": "読めない",
  "バンドル テンプレート 上書きすべて 省く overrides.tweaks": "custom-template-generic|合格|-597659775|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|99a01a4d",
  "バンドル テンプレート 上書きすべて 空 overrides.tweaks": "custom-template-generic|合格|-597659775|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|bb8edc5c",
  "バンドル テンプレート 上書きすべて 省く overrides.tweaks.TMA": "custom-template-generic|合格|-597659775|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|bb8edc5c",
  "バンドル テンプレート 上書きすべて 空 overrides.tweaks.TMA": "custom-template-generic|合格|-597659775|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|5f87aeb8",
  "バンドル テンプレート 上書きすべて 省く overrides.tweaks.TMA.LCB": "custom-template-generic|合格|-597659775|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|5f87aeb8",
  "バンドル テンプレート 上書きすべて 空 overrides.tweaks.TMA.LCB": "custom-template-generic|合格|1744248299|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|18aa7aed",
  "バンドル テンプレート 上書きすべて 省く overrides.attrOverrides": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22||TMB10||-|-|52b0754e",
  "バンドル テンプレート 上書きすべて 空 overrides.attrOverrides": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22||TMB10||-|-|52b0754e",
  "バンドル テンプレート 上書きすべて 省く overrides.attrOverrides.TMA": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22||TMB10||-|-|52b0754e",
  "バンドル テンプレート 上書きすべて 空 overrides.attrOverrides.TMA": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22||TMB10||-|-|52b0754e",
  "バンドル テンプレート 上書きすべて 省く overrides.attrOverrides.TMA.9": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22||TMB10||-|-|52b0754e",
  "バンドル テンプレート 上書きすべて 空 overrides.attrOverrides.TMA.9": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22||TMB10||-|-|52b0754e",
  "バンドル テンプレート 上書きすべて 省く overrides.nameOverrides": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;||-|-|35b999b3",
  "バンドル テンプレート 上書きすべて 空 overrides.nameOverrides": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;||-|-|35b999b3",
  "バンドル テンプレート 上書きすべて 省く overrides.nameOverrides.TMB": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;||-|-|35b999b3",
  "バンドル テンプレート 上書きすべて 空 overrides.nameOverrides.TMB": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;||-|-|35b999b3",
  "バンドル テンプレート 上書きすべて 省く overrides.nameOverrides.TMB.10": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;||-|-|35b999b3",
  "バンドル テンプレート 上書きすべて 空 overrides.nameOverrides.TMB.10": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;||-|-|35b999b3",
  "バンドル テンプレート 上書きすべて 省く overrides.editAnchors": "custom-template-generic|合格|1744294489|0||b1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|c656e760",
  "バンドル テンプレート 上書きすべて 空 overrides.editAnchors": "custom-template-generic|合格|1744294489|0||b1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|c656e760",
  "バンドル テンプレート 上書きすべて 空 overrides.editAnchors.0": "custom-template-generic|合格|1744294489|0||b1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|c656e760",
  "バンドル テンプレート 上書きすべて 省く overrides.editAnchors.0.t": "custom-template-generic|合格|1744294489|0||e1500:1:74iosfb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|b1ccd8e7",
  "バンドル テンプレート 上書きすべて null overrides.editAnchors.0.t": "custom-template-generic|合格|1744294489|0||e1500:1:74iosfb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|3b2d3bee",
  "バンドル テンプレート 上書きすべて 省く overrides.editAnchors.0.team": "custom-template-generic|合格|1744294489|0||b1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|c656e760",
  "バンドル テンプレート 上書きすべて 空 overrides.editAnchors.0.team": "custom-template-generic|合格|1744294489|0||b1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|c656e760",
  "バンドル テンプレート 上書きすべて 省く overrides.editAnchors.0.no": "custom-template-generic|合格|1744294489|0||e1500:1:74iommb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|97edd6d4",
  "バンドル テンプレート 上書きすべて null overrides.editAnchors.0.no": "custom-template-generic|合格|1744294489|0||e1500:1:74iommb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|0ce2cc7c",
  "バンドル テンプレート 上書きすべて 省く overrides.editAnchors.0.x": "custom-template-generic|合格|1744294489|0||e1500:1:1rwl909b1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|a57f8152",
  "バンドル テンプレート 上書きすべて null overrides.editAnchors.0.x": "custom-template-generic|合格|1744294489|0||e1500:1:74iteib1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|69411487",
  "バンドル テンプレート 上書きすべて 省く overrides.editAnchors.0.y": "custom-template-generic|合格|1744294489|0||e1500:1:1rwl909b1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|71d1e996",
  "バンドル テンプレート 上書きすべて null overrides.editAnchors.0.y": "custom-template-generic|合格|1744294489|0||e1500:1:74itmub1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|b9e1bf96",
  "バンドル テンプレート 上書きすべて 省く overrides.editAnchors.0.sigma": "custom-template-generic|合格|1744294489|0||e1500:1:74itp3b1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|77cabaf2",
  "バンドル テンプレート 上書きすべて null overrides.editAnchors.0.sigma": "custom-template-generic|合格|1744294489|0||e1500:1:74itp3b1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|e856dac4",
  "バンドル テンプレート 上書きすべて 省く overrides.editFrom": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|e20990bb",
  "バンドル テンプレート 上書きすべて null overrides.editFrom": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|e20990bb",
  "バンドル テンプレート 上書きすべて 省く overrides.outages": "custom-template-generic|合格|1659346290|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|03bebeef",
  "バンドル テンプレート 上書きすべて 空 overrides.outages": "custom-template-generic|合格|1659346290|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|03bebeef",
  "バンドル テンプレート 上書きすべて 省く overrides.outages.TMB": "custom-template-generic|合格|1659346290|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|03bebeef",
  "バンドル テンプレート 上書きすべて 空 overrides.outages.TMB": "custom-template-generic|合格|1659346290|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|03bebeef",
  "バンドル テンプレート 上書きすべて 空 overrides.outages.TMB.0": "custom-template-generic|検証NG|-997515118|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|61e8282f",
  "バンドル テンプレート 上書きすべて 省く overrides.shockGoals": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|1aaf6bb3",
  "バンドル テンプレート 上書きすべて 空 overrides.shockGoals": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|1aaf6bb3",
  "バンドル テンプレート 上書きすべて 空 overrides.shockGoals.0": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|1aaf6bb3",
  "バンドル テンプレート 上書きすべて 省く overrides.shockGoals.0.kind": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|d33d4ea1",
  "バンドル テンプレート 上書きすべて 空 overrides.shockGoals.0.kind": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|d33d4ea1",
  "バンドル テンプレート 上書きすべて 省く overrides.shockGoals.0.t": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|6d668f3a",
  "バンドル テンプレート 上書きすべて null overrides.shockGoals.0.t": "custom-template-generic|検証NG|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|7ba0d3f5",
  "バンドル テンプレート 上書きすべて 省く overrides.shockGoals.0.team": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|1aaf6bb3",
  "バンドル テンプレート 上書きすべて 空 overrides.shockGoals.0.team": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|1aaf6bb3",
  "バンドル テンプレート 上書きすべて 省く overrides.editBall": "custom-template-generic|合格|1744294489|0||e1500:1:74itqb|TMA9:61,,,88,,;|TMB10||-|-|f6eb582a",
  "バンドル テンプレート 上書きすべて 空 overrides.editBall": "custom-template-generic|合格|1744294489|0||e1500:1:74itqb|TMA9:61,,,88,,;|TMB10||-|-|f6eb582a",
  "バンドル テンプレート 上書きすべて 空 overrides.editBall.0": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:4b|TMA9:61,,,88,,;|TMB10||-|-|995c46a7",
  "バンドル テンプレート 上書きすべて 省く overrides.editBall.0.t": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z141ra|TMA9:61,,,88,,;|TMB10||-|-|70bd4912",
  "バンドル テンプレート 上書きすべて null overrides.editBall.0.t": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z141ra|TMA9:61,,,88,,;|TMB10||-|-|7677a053",
  "バンドル テンプレート 上書きすべて 省く overrides.editBall.0.x": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:87z|TMA9:61,,,88,,;|TMB10||-|-|c8b5d442",
  "バンドル テンプレート 上書きすべて null overrides.editBall.0.x": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13txw|TMA9:61,,,88,,;|TMB10||-|-|c93a1ab9",
  "バンドル テンプレート 上書きすべて 省く overrides.editBall.0.y": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:87z|TMA9:61,,,88,,;|TMB10||-|-|f84cfafb",
  "バンドル テンプレート 上書きすべて null overrides.editBall.0.y": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u3p|TMA9:61,,,88,,;|TMB10||-|-|34002556",
  "バンドル テンプレート 上書きすべて 省く overrides.removeGoals": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|a89fff0f",
  "バンドル テンプレート 上書きすべて 空 overrides.removeGoals": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|a89fff0f",
  "バンドル テンプレート 上書きすべて 空 overrides.removeGoals.0": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|a89fff0f",
  "バンドル テンプレート 上書きすべて 省く overrides.removeGoals.0.team": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|a89fff0f",
  "バンドル テンプレート 上書きすべて 空 overrides.removeGoals.0.team": "custom-template-generic|合格|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|a89fff0f",
  "バンドル テンプレート 上書きすべて 省く overrides.removeGoals.0.t": "custom-template-generic|検証NG|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|3e0f4458",
  "バンドル テンプレート 上書きすべて null overrides.removeGoals.0.t": "custom-template-generic|検証NG|1744294489|0||e1500:1:74itqbb1:1z13u22|TMA9:61,,,88,,;|TMB10||-|-|b0cf2f6d",
  "バンドル 収録試合 上書きすべて": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||74d5043d|-|c9c738a2|e2a9903c|JPN:2.924,BRA:21.316|{\"JPN\":1,\"BRA\":1}",
  "バンドル 収録試合 上書きすべて 省く v": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|d6e8dfc5",
  "バンドル 収録試合 上書きすべて null v": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|d6e8dfc5",
  "バンドル 収録試合 上書きすべて 省く kind": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|d6e8dfc5",
  "バンドル 収録試合 上書きすべて 空 kind": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|d6e8dfc5",
  "バンドル 収録試合 上書きすべて 省く match": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|d6e8dfc5",
  "バンドル 収録試合 上書きすべて 空 match": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|d6e8dfc5",
  "バンドル 収録試合 上書きすべて 省く label": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|ed709693",
  "バンドル 収録試合 上書きすべて 空 label": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|ed709693",
  "バンドル 収録試合 上書きすべて 省く overrides": "wc2026-r32-bra-jpn|合格|7|0|||||-|-|7faa2b91",
  "バンドル 収録試合 上書きすべて 空 overrides": "wc2026-r32-bra-jpn|合格|7|0|||||-|-|7faa2b91",
  "バンドル 収録試合 上書きすべて 省く overrides.subs": "wc2026-r32-bra-jpn|合格|-1809010767|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|02554132",
  "バンドル 収録試合 上書きすべて 空 overrides.subs": "wc2026-r32-bra-jpn|合格|-1809010767|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|02554132",
  "バンドル 収録試合 上書きすべて 省く overrides.subs.JPN": "wc2026-r32-bra-jpn|合格|769582431|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|1fd6d8ca",
  "バンドル 収録試合 上書きすべて 空 overrides.subs.JPN": "wc2026-r32-bra-jpn|合格|769582431|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|1fd6d8ca",
  "バンドル 収録試合 上書きすべて 空 overrides.subs.JPN.0": "wc2026-r32-bra-jpn|検証NG|-199528910|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|fd204a12",
  "バンドル 収録試合 上書きすべて 省く overrides.subs.BRA": "wc2026-r32-bra-jpn|合格|-1337181691|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|91c3edce",
  "バンドル 収録試合 上書きすべて 空 overrides.subs.BRA": "wc2026-r32-bra-jpn|合格|-1337181691|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|91c3edce",
  "バンドル 収録試合 上書きすべて 空 overrides.subs.BRA.0": "wc2026-r32-bra-jpn|検証NG|-2031676305|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|63b31950",
  "バンドル 収録試合 上書きすべて 省く overrides.lineup": "wc2026-r32-bra-jpn|合格|74354963|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|00197f56",
  "バンドル 収録試合 上書きすべて 空 overrides.lineup": "wc2026-r32-bra-jpn|合格|74354963|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|99b01bd9",
  "バンドル 収録試合 上書きすべて 省く overrides.lineup.BRA": "wc2026-r32-bra-jpn|合格|74354963|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|99b01bd9",
  "バンドル 収録試合 上書きすべて 空 overrides.lineup.BRA": "読めない",
  "バンドル 収録試合 上書きすべて 省く overrides.lineup.BRA.phases": "読めない",
  "バンドル 収録試合 上書きすべて 空 overrides.lineup.BRA.phases": "読めない",
  "バンドル 収録試合 上書きすべて 省く overrides.tweaks": "wc2026-r32-bra-jpn|合格|-1656973661|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|961f49d5",
  "バンドル 収録試合 上書きすべて 空 overrides.tweaks": "wc2026-r32-bra-jpn|合格|-1656973661|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|54a87018",
  "バンドル 収録試合 上書きすべて 省く overrides.tweaks.JPN": "wc2026-r32-bra-jpn|合格|-1656973661|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|54a87018",
  "バンドル 収録試合 上書きすべて 空 overrides.tweaks.JPN": "wc2026-r32-bra-jpn|合格|-1656973661|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|8cc880b0",
  "バンドル 収録試合 上書きすべて 省く overrides.tweaks.JPN.LCB": "wc2026-r32-bra-jpn|合格|-1656973661|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|8cc880b0",
  "バンドル 収録試合 上書きすべて 空 overrides.tweaks.JPN.LCB": "wc2026-r32-bra-jpn|合格|-274811987|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|c1f75447",
  "バンドル 収録試合 上書きすべて 省く overrides.opponentHt": "wc2026-r32-bra-jpn|合格|-274833129|0||e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|d09c99f9",
  "バンドル 収録試合 上書きすべて 空 overrides.opponentHt": "wc2026-r32-bra-jpn|合格|-274833129|0|undefined::0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|c42802c8",
  "バンドル 収録試合 上書きすべて 省く overrides.opponentHt.team": "wc2026-r32-bra-jpn|合格|-274833129|0|undefined:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|08dd35e6",
  "バンドル 収録試合 上書きすべて 空 overrides.opponentHt.team": "wc2026-r32-bra-jpn|合格|-274833129|0|:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|27257ed9",
  "バンドル 収録試合 上書きすべて 省く overrides.opponentHt.archetype": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN::0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|4f9a8b1b",
  "バンドル 収録試合 上書きすべて 空 overrides.opponentHt.archetype": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN::0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|69af73c8",
  "バンドル 収録試合 上書きすべて 省く overrides.attrOverrides": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz||BRA10||-|-|1a168284",
  "バンドル 収録試合 上書きすべて 空 overrides.attrOverrides": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz||BRA10||-|-|1a168284",
  "バンドル 収録試合 上書きすべて 省く overrides.attrOverrides.JPN": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz||BRA10||-|-|1a168284",
  "バンドル 収録試合 上書きすべて 空 overrides.attrOverrides.JPN": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz||BRA10||-|-|1a168284",
  "バンドル 収録試合 上書きすべて 省く overrides.attrOverrides.JPN.9": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz||BRA10||-|-|1a168284",
  "バンドル 収録試合 上書きすべて 空 overrides.attrOverrides.JPN.9": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz||BRA10||-|-|1a168284",
  "バンドル 収録試合 上書きすべて 省く overrides.nameOverrides": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;||-|-|97a6628b",
  "バンドル 収録試合 上書きすべて 空 overrides.nameOverrides": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;||-|-|97a6628b",
  "バンドル 収録試合 上書きすべて 省く overrides.nameOverrides.BRA": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;||-|-|97a6628b",
  "バンドル 収録試合 上書きすべて 空 overrides.nameOverrides.BRA": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;||-|-|97a6628b",
  "バンドル 収録試合 上書きすべて 省く overrides.nameOverrides.BRA.10": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;||-|-|97a6628b",
  "バンドル 収録試合 上書きすべて 空 overrides.nameOverrides.BRA.10": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;||-|-|97a6628b",
  "バンドル 収録試合 上書きすべて 省く overrides.editAnchors": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|3c633c59",
  "バンドル 収録試合 上書きすべて 空 overrides.editAnchors": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|3c633c59",
  "バンドル 収録試合 上書きすべて 空 overrides.editAnchors.0": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|3c633c59",
  "バンドル 収録試合 上書きすべて 省く overrides.editAnchors.0.t": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szrwtdb1:8rz|JPN9:61,,,88,,;|BRA10||-|-|dfd7470f",
  "バンドル 収録試合 上書きすべて null overrides.editAnchors.0.t": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szrwtdb1:8rz|JPN9:61,,,88,,;|BRA10||-|-|6c1c33a8",
  "バンドル 収録試合 上書きすべて 省く overrides.editAnchors.0.team": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|3c633c59",
  "バンドル 収録試合 上書きすべて 空 overrides.editAnchors.0.team": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|3c633c59",
  "バンドル 収録試合 上書きすべて 省く overrides.editAnchors.0.no": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szrp73b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|488b5920",
  "バンドル 収録試合 上書きすべて null overrides.editAnchors.0.no": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szrp73b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|e4c403c4",
  "バンドル 収録試合 上書きすべて 省く overrides.editAnchors.0.x": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs5a4b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|dd10d1cf",
  "バンドル 収録試合 上書きすべて null overrides.editAnchors.0.x": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs5c5b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|f720542a",
  "バンドル 収録試合 上書きすべて 省く overrides.editAnchors.0.y": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs5a4b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|724f41ca",
  "バンドル 収録試合 上書きすべて null overrides.editAnchors.0.y": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4v0b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|227c020a",
  "バンドル 収録試合 上書きすべて 省く overrides.editAnchors.0.sigma": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4xlb1:8rz|JPN9:61,,,88,,;|BRA10||-|-|d4d97960",
  "バンドル 収録試合 上書きすべて null overrides.editAnchors.0.sigma": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4xlb1:8rz|JPN9:61,,,88,,;|BRA10||-|-|0736f5a2",
  "バンドル 収録試合 上書きすべて 省く overrides.editFrom": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|d6e8dfc5",
  "バンドル 収録試合 上書きすべて null overrides.editFrom": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|d6e8dfc5",
  "バンドル 収録試合 上書きすべて 省く overrides.outages": "wc2026-r32-bra-jpn|合格|-794720527|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|ac9d2c94",
  "バンドル 収録試合 上書きすべて 空 overrides.outages": "wc2026-r32-bra-jpn|合格|-794720527|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|ac9d2c94",
  "バンドル 収録試合 上書きすべて 省く overrides.outages.BRA": "wc2026-r32-bra-jpn|合格|-794720527|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|ac9d2c94",
  "バンドル 収録試合 上書きすべて 空 overrides.outages.BRA": "wc2026-r32-bra-jpn|合格|-794720527|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|ac9d2c94",
  "バンドル 収録試合 上書きすべて 空 overrides.outages.BRA.0": "wc2026-r32-bra-jpn|検証NG|-311872857|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|061189f8",
  "バンドル 収録試合 上書きすべて 省く overrides.shockGoals": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|1a63526b",
  "バンドル 収録試合 上書きすべて 空 overrides.shockGoals": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|1a63526b",
  "バンドル 収録試合 上書きすべて 空 overrides.shockGoals.0": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|1a63526b",
  "バンドル 収録試合 上書きすべて 省く overrides.shockGoals.0.kind": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|2e9c94a7",
  "バンドル 収録試合 上書きすべて 空 overrides.shockGoals.0.kind": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|2e9c94a7",
  "バンドル 収録試合 上書きすべて 省く overrides.shockGoals.0.t": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|54e271cc",
  "バンドル 収録試合 上書きすべて null overrides.shockGoals.0.t": "wc2026-r32-bra-jpn|検証NG|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|87f66885",
  "バンドル 収録試合 上書きすべて 省く overrides.shockGoals.0.team": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|1a63526b",
  "バンドル 収録試合 上書きすべて 空 overrides.shockGoals.0.team": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|1a63526b",
  "バンドル 収録試合 上書きすべて 省く overrides.editBall": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1|JPN9:61,,,88,,;|BRA10||-|-|79117057",
  "バンドル 収録試合 上書きすべて 空 overrides.editBall": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1|JPN9:61,,,88,,;|BRA10||-|-|79117057",
  "バンドル 収録試合 上書きすべて 空 overrides.editBall.0": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:4b|JPN9:61,,,88,,;|BRA10||-|-|1413df5e",
  "バンドル 収録試合 上書きすべて 省く overrides.editBall.0.t": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:ob|JPN9:61,,,88,,;|BRA10||-|-|d074bcc8",
  "バンドル 収録試合 上書きすべて null overrides.editBall.0.t": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:ob|JPN9:61,,,88,,;|BRA10||-|-|245d23a3",
  "バンドル 収録試合 上書きすべて 省く overrides.editBall.0.x": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:87z|JPN9:61,,,88,,;|BRA10||-|-|20d0bfa8",
  "バンドル 収録試合 上書きすべて null overrides.editBall.0.x": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8ca|JPN9:61,,,88,,;|BRA10||-|-|6497b0cb",
  "バンドル 収録試合 上書きすべて 省く overrides.editBall.0.y": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:87z|JPN9:61,,,88,,;|BRA10||-|-|d3315eac",
  "バンドル 収録試合 上書きすべて null overrides.editBall.0.y": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8nf|JPN9:61,,,88,,;|BRA10||-|-|9345f909",
  "バンドル 収録試合 上書きすべて 省く overrides.removeGoals": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|4d968da7",
  "バンドル 収録試合 上書きすべて 空 overrides.removeGoals": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|4d968da7",
  "バンドル 収録試合 上書きすべて 空 overrides.removeGoals.0": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|4d968da7",
  "バンドル 収録試合 上書きすべて 省く overrides.removeGoals.0.team": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|4d968da7",
  "バンドル 収録試合 上書きすべて 空 overrides.removeGoals.0.team": "wc2026-r32-bra-jpn|合格|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|4d968da7",
  "バンドル 収録試合 上書きすべて 省く overrides.removeGoals.0.t": "wc2026-r32-bra-jpn|検証NG|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|e9a8a5d5",
  "バンドル 収録試合 上書きすべて null overrides.removeGoals.0.t": "wc2026-r32-bra-jpn|検証NG|-274833129|0|JPN:manpower:0:0|e1500:1:szs4x1b1:8rz|JPN9:61,,,88,,;|BRA10||-|-|33e8b008",
  "バンドル フレーム custom-template-generic": "custom-template-generic|合格|7|0|||||2cdbd1b1|-|6118a197",
  "バンドル フレーム custom-template-generic 省く frame": "custom-template-generic|合格|7|0|||||2cdbd1b1|-|6118a197",
  "バンドル フレーム custom-template-generic 空 frame": "custom-template-generic|合格|7|0|||||1622aa15|-|da1d1aff",
  "バンドル フレーム custom-template-generic 省く frame.v": "custom-template-generic|合格|7|0|||||2cdbd1b1|-|6118a197",
  "バンドル フレーム custom-template-generic null frame.v": "custom-template-generic|合格|7|0|||||2cdbd1b1|-|6118a197",
  "バンドル フレーム custom-template-generic 省く frame.t": "custom-template-generic|合格|7|0|||||3121bded|-|c1b84c89",
  "バンドル フレーム custom-template-generic null frame.t": "custom-template-generic|合格|7|0|||||3121bded|-|c1b84c89",
  "バンドル フレーム custom-template-generic 省く frame.p": "custom-template-generic|合格|7|0|||||2cdbd1b1|-|6118a197",
  "バンドル フレーム custom-template-generic 空 frame.p": "custom-template-generic|合格|7|0|||||2cdbd1b1|-|6118a197",
  "バンドル フレーム custom-template-generic 空 frame.p.0": "custom-template-generic|合格|7|0|||||2cdbd1b1|-|6118a197",
  "バンドル フレーム custom-template-generic 空 frame.p.0.0": "custom-template-generic|合格|7|0|||||2cdbd1b1|-|6118a197",
  "バンドル フレーム custom-template-generic 省く frame.b": "custom-template-generic|合格|7|0|||||2cdbd1b1|-|6118a197",
  "バンドル フレーム custom-template-generic 空 frame.b": "custom-template-generic|合格|7|0|||||0d11e8aa|-|bea6720c",
  "バンドル フレーム custom-template-generic null frame.b.0": "custom-template-generic|合格|7|0|||||134e00ab|-|0a18c6e7",
  "バンドル フレーム custom-template-generic 省く frame.r": "custom-template-generic|合格|7|0|||||2cdbd1b1|-|6118a197",
  "バンドル フレーム wc2026-r32-bra-jpn": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||16a94229|-|b7671c8f",
  "バンドル フレーム wc2026-r32-bra-jpn 省く frame": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||16a94229|-|b7671c8f",
  "バンドル フレーム wc2026-r32-bra-jpn 空 frame": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||1d679995|-|32dfe93b",
  "バンドル フレーム wc2026-r32-bra-jpn 省く frame.v": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||16a94229|-|b7671c8f",
  "バンドル フレーム wc2026-r32-bra-jpn null frame.v": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||16a94229|-|b7671c8f",
  "バンドル フレーム wc2026-r32-bra-jpn 省く frame.t": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||161bae0d|-|71caf67d",
  "バンドル フレーム wc2026-r32-bra-jpn null frame.t": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||161bae0d|-|71caf67d",
  "バンドル フレーム wc2026-r32-bra-jpn 省く frame.p": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||16a94229|-|b7671c8f",
  "バンドル フレーム wc2026-r32-bra-jpn 空 frame.p": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||16a94229|-|b7671c8f",
  "バンドル フレーム wc2026-r32-bra-jpn 空 frame.p.0": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||16a94229|-|b7671c8f",
  "バンドル フレーム wc2026-r32-bra-jpn 空 frame.p.0.0": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||16a94229|-|b7671c8f",
  "バンドル フレーム wc2026-r32-bra-jpn 省く frame.b": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||16a94229|-|b7671c8f",
  "バンドル フレーム wc2026-r32-bra-jpn 空 frame.b": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||afca86be|-|2c034fb2",
  "バンドル フレーム wc2026-r32-bra-jpn null frame.b.0": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||a0818ee3|-|d296e7fd",
  "バンドル フレーム wc2026-r32-bra-jpn 省く frame.r": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||16a94229|-|b7671c8f",
  "バンドル 収録試合 空 wc2026-r32-bra-jpn": "wc2026-r32-bra-jpn|合格|-1522396563|0|||||-|-|74c57e52",
  "バンドル 収録試合 空 wc2026-r16-arg-egy": "wc2026-r16-arg-egy|合格|94188482|0|||||-|-|38b0fa37",
  "バンドル 収録試合 空 wc2026-final-esp-arg": "wc2026-final-esp-arg|合格|1536550032|0|||||-|-|240247cc",
  "バンドル 収録試合 空 wc2026-sf-fra-esp": "wc2026-sf-fra-esp|合格|-1533684084|0|||||-|-|5a6038b2",
  "バンドル テンプレート 空": "custom-template-generic|合格|7|0|||||-|-|82c24b38",
  "シナリオ テンプレート 上書きすべて": "合格|1744294489|0||b1:1z13u22|||aadfd0ba",
  "シナリオ テンプレート 上書きすべて 省く l": "合格|1744294489|0||b1:1z13u22|||50ff657f",
  "シナリオ テンプレート 上書きすべて 空 l": "合格|1744294489|0||b1:1z13u22|||50ff657f",
  "シナリオ テンプレート 上書きすべて 省く s": "合格|-279029210|0||b1:1z13u22|||3b9c9c25",
  "シナリオ テンプレート 上書きすべて 空 s": "合格|-279029210|0||b1:1z13u22|||3b9c9c25",
  "シナリオ テンプレート 上書きすべて 省く s.TMA": "合格|-279029210|0||b1:1z13u22|||3b9c9c25",
  "シナリオ テンプレート 上書きすべて 空 s.TMA": "合格|-279029210|0||b1:1z13u22|||3b9c9c25",
  "シナリオ テンプレート 上書きすべて 空 s.TMA.0": "検証NG|-496167859|0||b1:1z13u22|||aa9a01a5",
  "シナリオ テンプレート 上書きすべて null s.TMA.0.0": "合格|1729205961|0||b1:1z13u22|||0d524e0a",
  "シナリオ テンプレート 上書きすべて 省く u": "合格|158195971|0||b1:1z13u22|||318fe2e7",
  "シナリオ テンプレート 上書きすべて 空 u": "合格|158195971|0||b1:1z13u22|||c6e27b74",
  "シナリオ テンプレート 上書きすべて 省く u.TMB": "合格|158195971|0||b1:1z13u22|||c6e27b74",
  "シナリオ テンプレート 上書きすべて 空 u.TMB": "読めない",
  "シナリオ テンプレート 上書きすべて 省く u.TMB.phases": "読めない",
  "シナリオ テンプレート 上書きすべて 空 u.TMB.phases": "読めない",
  "シナリオ テンプレート 上書きすべて 空 u.TMB.phases.0": "読めたが計算できない",
  "シナリオ テンプレート 上書きすべて 省く w": "合格|-597659775|0||b1:1z13u22|||1d87be2e",
  "シナリオ テンプレート 上書きすべて 空 w": "合格|-597659775|0||b1:1z13u22|||642a4ca5",
  "シナリオ テンプレート 上書きすべて 省く w.TMA": "合格|-597659775|0||b1:1z13u22|||642a4ca5",
  "シナリオ テンプレート 上書きすべて 空 w.TMA": "合格|-597659775|0||b1:1z13u22|||07a423c9",
  "シナリオ テンプレート 上書きすべて 省く w.TMA.LCB": "合格|-597659775|0||b1:1z13u22|||07a423c9",
  "シナリオ テンプレート 上書きすべて 空 w.TMA.LCB": "合格|1744248299|0||b1:1z13u22|||65063a9c",
  "シナリオ テンプレート 上書きすべて 省く w.TMA.LCB.dx": "合格|1744248299|0||b1:1z13u22|||f7bc41c9",
  "シナリオ テンプレート 上書きすべて null w.TMA.LCB.dx": "合格|874676959|0||b1:1z13u22|||0981065e",
  "シナリオ テンプレート 上書きすべて 省く w.TMA.LCB.dy": "合格|1744248299|0||b1:1z13u22|||ccb313eb",
  "シナリオ テンプレート 上書きすべて null w.TMA.LCB.dy": "合格|1744287173|0||b1:1z13u22|||b53aa99b",
  "シナリオ テンプレート 上書きすべて 省く g": "合格|1659346290|0||b1:1z13u22|||76a68b26",
  "シナリオ テンプレート 上書きすべて 空 g": "合格|1659346290|0||b1:1z13u22|||76a68b26",
  "シナリオ テンプレート 上書きすべて 省く g.TMB": "合格|1659346290|0||b1:1z13u22|||76a68b26",
  "シナリオ テンプレート 上書きすべて 空 g.TMB": "合格|1659346290|0||b1:1z13u22|||76a68b26",
  "シナリオ テンプレート 上書きすべて 空 g.TMB.0": "検証NG|-997515118|0||b1:1z13u22|||420c5851",
  "シナリオ テンプレート 上書きすべて null g.TMB.0.0": "合格|1744248737|0||b1:1z13u22|||a8692dc0",
  "シナリオ テンプレート 上書きすべて 省く q": "合格|1744294489|0||b1:1z13u22|||2e860f46",
  "シナリオ テンプレート 上書きすべて 空 q": "合格|1744294489|0||b1:1z13u22|||2e860f46",
  "シナリオ テンプレート 上書きすべて 空 q.0": "検証NG|1744294489|0||b1:1z13u22|||86a0fdae",
  "シナリオ テンプレート 上書きすべて null q.0.0": "検証NG|1744294489|0||b1:1z13u22|||e0b7d223",
  "シナリオ テンプレート 上書きすべて 省く eb": "合格|1744294489|0|||||798a7148",
  "シナリオ テンプレート 上書きすべて 空 eb": "合格|1744294489|0|||||798a7148",
  "シナリオ テンプレート 上書きすべて 空 eb.0": "合格|1744294489|0||b1:4b|||742834aa",
  "シナリオ テンプレート 上書きすべて null eb.0.0": "合格|1744294489|0||b1:1z141ra|||c2a622cd",
  "シナリオ テンプレート 上書きすべて 省く rg": "合格|1744294489|0||b1:1z13u22|||dc596ce0",
  "シナリオ テンプレート 上書きすべて 空 rg": "合格|1744294489|0||b1:1z13u22|||dc596ce0",
  "シナリオ テンプレート 上書きすべて 空 rg.0": "検証NG|1744294489|0||b1:1z13u22|||58053b41",
  "シナリオ テンプレート 上書きすべて 空 rg.0.0": "検証NG|1744294489|0||b1:1z13u22|||4d95c467",
  "シナリオ 収録試合 上書きすべて": "合格|-274833129|0|JPN:manpower:0:0|b1:8rz|||a3130395",
  "シナリオ 空": "合格|7|0|||||1e8651fd",
  "ライブ 延長とPK": "a3a0bc57|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く cfg": "読めない",
  "ライブ 延長とPK 空 cfg": "ba4d08f9|試合を作れない",
  "ライブ 延長とPK 省く clock": "74dbda14|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 空 clock": "74dbda14|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 空 clock.0": "0a41827e|live-template-generic-2gjss|{\"TMA\":1,\"TMB\":1}|0d2ae649",
  "ライブ 延長とPK 省く clock.0.wall": "0a41827e|live-template-generic-2gjss|{\"TMA\":1,\"TMB\":1}|0d2ae649",
  "ライブ 延長とPK null clock.0.wall": "a3a0bc57|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く clock.0.t": "5f014daf|live-template-generic-2gjss|{\"TMA\":1,\"TMB\":1}|0d2ae649",
  "ライブ 延長とPK null clock.0.t": "a3a0bc57|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く clock.0.rate": "a3a0bc57|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK null clock.0.rate": "a3a0bc57|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く events": "69a4508e|live-template-generic-1rlhqny|{\"TMA\":0,\"TMB\":0}|a48e1fb2",
  "ライブ 延長とPK 空 events": "69a4508e|live-template-generic-1rlhqny|{\"TMA\":0,\"TMB\":0}|a48e1fb2",
  "ライブ 延長とPK 空 events.0": "64b2fa34|live-template-generic-rwqwbt|{\"TMA\":0,\"TMB\":1}|1020103e",
  "ライブ 延長とPK 省く events.0.t": "4225558f|live-template-generic-ntcf6a|{\"TMA\":1,\"TMB\":1}|22f10f17",
  "ライブ 延長とPK null events.0.t": "3924452e|live-template-generic-14ru2p8|{\"TMA\":1,\"TMB\":1}|a0b5be99",
  "ライブ 延長とPK 省く events.0.type": "25f0f89a|live-template-generic-1spbvxi|{\"TMA\":0,\"TMB\":1}|dde13d16",
  "ライブ 延長とPK 空 events.0.type": "0e901d44|live-template-generic-126azdp|{\"TMA\":0,\"TMB\":1}|14e0b003",
  "ライブ 延長とPK 省く events.0.team": "4dfd383e|live-template-generic-1gx191o|{\"TMA\":0,\"TMB\":1}|99cb4c7c",
  "ライブ 延長とPK 空 events.0.team": "d414f6bd|live-template-generic-11p11wg|{\"TMA\":0,\"TMB\":1}|b24159cd",
  "ライブ 延長とPK 省く events.0.label": "43224d96|live-template-generic-3wge5f|{\"TMA\":1,\"TMB\":1}|ada3ccae",
  "ライブ 延長とPK 空 events.0.label": "393156f2|live-template-generic-1i5wm1p|{\"TMA\":1,\"TMB\":1}|88ad6069",
  "ライブ 延長とPK 省く events.0.min": "ed9375bb|live-template-generic-1xha9hg|{\"TMA\":1,\"TMB\":1}|70defddc",
  "ライブ 延長とPK 空 events.0.min": "5709d86b|live-template-generic-p0ncbv|{\"TMA\":1,\"TMB\":1}|fcabe199",
  "ライブ 延長とPK 省く subs": "526c29e3|live-template-generic-11w9rub|{\"TMA\":1,\"TMB\":1}|638b3ccb",
  "ライブ 延長とPK 空 subs": "526c29e3|live-template-generic-11w9rub|{\"TMA\":1,\"TMB\":1}|638b3ccb",
  "ライブ 延長とPK 空 subs.0": "43a3b6cb|live-template-generic-1c0xkty|{\"TMA\":1,\"TMB\":1}|e5c2cec0",
  "ライブ 延長とPK 省く subs.0.t": "d1ff7b7f|live-template-generic-14e7eh4|{\"TMA\":1,\"TMB\":1}|2485b788",
  "ライブ 延長とPK null subs.0.t": "48e14132|live-template-generic-1i6fpdz|{\"TMA\":1,\"TMB\":1}|efc582b8",
  "ライブ 延長とPK 省く subs.0.team": "566e971f|live-template-generic-kvk5u6|{\"TMA\":1,\"TMB\":1}|e762c606",
  "ライブ 延長とPK 空 subs.0.team": "09030346|live-template-generic-12dqktz|{\"TMA\":1,\"TMB\":1}|f5fbf5df",
  "ライブ 延長とPK 省く subs.0.out": "a564411e|live-template-generic-aj3x4h|{\"TMA\":1,\"TMB\":1}|3a4b2b2f",
  "ライブ 延長とPK null subs.0.out": "119fea67|live-template-generic-97uhse|{\"TMA\":1,\"TMB\":1}|5804ebaf",
  "ライブ 延長とPK 省く subs.0.in": "857c9536|live-template-generic-155gktt|{\"TMA\":1,\"TMB\":1}|054b3f4c",
  "ライブ 延長とPK null subs.0.in": "bfad90fa|live-template-generic-1imziht|{\"TMA\":1,\"TMB\":1}|322ebfbd",
  "ライブ 延長とPK 省く pk": "dc43d2e0|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 空 pk": "dc43d2e0|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 空 pk.0": "b20efdbd|live-template-generic-2gjss|{\"TMA\":1,\"TMB\":1}|0d2ae649",
  "ライブ 延長とPK 省く pk.0.n": "487a50f0|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK null pk.0.n": "e1a00db7|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く pk.0.kicker": "2a09dd09|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK null pk.0.kicker": "544beeff|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く pk.0.gk": "34f3931c|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK null pk.0.gk": "975763b1|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く pk.0.approach": "0d669867|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 空 pk.0.approach": "aff5b151|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く pk.0.gkMove": "593f153c|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 空 pk.0.gkMove": "655fcec1|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く pk.0.cell": "408fcb1d|live-template-generic-2gjss|{\"TMA\":1,\"TMB\":1}|0d2ae649",
  "ライブ 延長とPK null pk.0.cell": "32fe20f4|live-template-generic-2gjss|{\"TMA\":1,\"TMB\":1}|0d2ae649",
  "ライブ 延長とPK 省く pk.0.scored": "173551df|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK null pk.0.scored": "daa2d3b0|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く pk.0.approachAt": "a9fce91d|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK null pk.0.approachAt": "71548d13|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く pk.0.gkMoveAt": "0e67465c|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK null pk.0.gkMoveAt": "b8da81df|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く pk.0.kickAt": "0428bf3e|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK null pk.0.kickAt": "80fddf3a|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く pk.0.team": "868ef0d8|live-template-generic-2gjss|{\"TMA\":1,\"TMB\":1}|0d2ae649",
  "ライブ 延長とPK 空 pk.0.team": "a9c41af7|live-template-generic-2gjss|{\"TMA\":1,\"TMB\":1}|0d2ae649",
  "ライブ 延長とPK 省く pkOrder": "064933fb|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 空 pkOrder": "f2deadf0|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 省く pkOrder.TMA": "f2deadf0|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 空 pkOrder.TMA": "fcdf6ee0|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK null pkOrder.TMA.0": "7f1a3907|live-template-generic-2gjss|{\"TMA\":1,\"TMB\":1}|0d2ae649",
  "ライブ 延長とPK 省く events.0.p": "a3a0bc57|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 空 events.0.p": "読めない",
  "ライブ 延長とPK 省く subs.0.p": "a3a0bc57|live-template-generic-du67ta|{\"TMA\":1,\"TMB\":1}|f928edbd",
  "ライブ 延長とPK 空 subs.0.p": "読めない",
  "ライブ 自動保存": "custom-live-template-generic-du67ta|合格|26289|0|||||-|b0aea731|76dfbef1",
  "ライブ 自動保存 世界": "35391be5|TMA:19.987,TMB:10.847|-",
  "ライブ 開始前": "759309b4|live-template-generic-1fzvle9|{\"TMA\":0,\"TMB\":0}|7af6a3c2",
  "ライブ 開始前 自動保存": "custom-live-template-generic-1fzvle9|合格|7|0|||||-|9e9cd80e|17c062cd",
  "ライブ 日本語名": "custom-live-template-generic-1af62lz|合格|7|0|||||-|47b33d12|80daa74e",
  "ライブ 日本語名 入り直し": "live-template-generic-1af62lz|{\"県立南\":0,\"北高校\":0}|計算できない",
  "PK文書": "6acd1d47",
  "PK文書 省く v": "d6190320",
  "PK文書 null v": "ccd46c3d",
  "PK文書 省く kind": "読めない",
  "PK文書 空 kind": "読めない",
  "PK文書 省く label": "a36cfdb9",
  "PK文書 空 label": "646950f3",
  "PK文書 省く savedAt": "fd33dbb7",
  "PK文書 null savedAt": "c043ada0",
  "PK文書 省く teams": "232a5621",
  "PK文書 空 teams": "83ff297b",
  "PK文書 省く teams.TMA": "b9ce6538",
  "PK文書 空 teams.TMA": "a16307fc",
  "PK文書 省く teams.TMA.name": "14e44a54",
  "PK文書 空 teams.TMA.name": "457933dd",
  "PK文書 省く teams.TMA.squad": "c109d519",
  "PK文書 空 teams.TMA.squad": "d98feb85",
  "PK文書 空 teams.TMA.squad.0": "481b36ff",
  "PK文書 省く teams.TMB": "987ecbac",
  "PK文書 空 teams.TMB": "3021df91",
  "PK文書 省く teams.TMB.name": "f66afb1f",
  "PK文書 空 teams.TMB.name": "b9986d4a",
  "PK文書 省く teams.TMB.squad": "10323c53",
  "PK文書 空 teams.TMB.squad": "512acf79",
  "PK文書 空 teams.TMB.squad.0": "56ea2bd4",
  "PK文書 省く kicks": "読めない",
  "PK文書 空 kicks": "6ab25ff6",
  "PK文書 空 kicks.0": "読めない",
  "PK文書 省く kicks.0.n": "3a8b3fb8",
  "PK文書 null kicks.0.n": "3a0b920d",
  "PK文書 省く kicks.0.kicker": "2bec61df",
  "PK文書 null kicks.0.kicker": "4bb28c95",
  "PK文書 省く kicks.0.gk": "19e0cb1e",
  "PK文書 null kicks.0.gk": "6e32d547",
  "PK文書 省く kicks.0.approach": "f59a0701",
  "PK文書 空 kicks.0.approach": "da454c53",
  "PK文書 省く kicks.0.gkMove": "ac29272e",
  "PK文書 空 kicks.0.gkMove": "19561207",
  "PK文書 省く kicks.0.cell": "読めない",
  "PK文書 null kicks.0.cell": "読めない",
  "PK文書 省く kicks.0.scored": "読めない",
  "PK文書 null kicks.0.scored": "読めない",
  "PK文書 省く kicks.0.approachAt": "399f8ff1",
  "PK文書 null kicks.0.approachAt": "cea8accb",
  "PK文書 省く kicks.0.gkMoveAt": "f706260c",
  "PK文書 null kicks.0.gkMoveAt": "56cf690f",
  "PK文書 省く kicks.0.kickAt": "7c4dacea",
  "PK文書 null kicks.0.kickAt": "4e8565ca",
  "PK文書 省く kicks.0.team": "読めない",
  "PK文書 空 kicks.0.team": "読めない",
  "PK文書 省く order": "696bd0a0",
  "PK文書 空 order": "696bd0a0",
  "PK文書 省く order.TMA": "696bd0a0",
  "PK文書 空 order.TMA": "f58db310",
  "PK文書 null order.TMA.0": "a97eccef",
  "PK文書 0本": "c419fc6f",
  "PKの蓄積 3件": "0020d116|e4dbf841",
};

/* ---------------- 確認を入れて変わってよいもの ----------------
   1) もともと使えなかった見本（読めない・読めたが計算できない・規則の検証で不合格・試合を作れない）は、
      入口で断るようになってよい。
   2) 受け付ける形の表で断ると決めた形（下の一覧・理由つき）。当たった見本は必ず断られていること。
   3) キットの色が一部だけのときは、足りない色を既定値で埋める（表のとおり）。試合 ID とスコアは変わらない。
   一覧のどの規則も 1 件以上の見本に当たること（古い規則を残さない）。 */
const WAS_UNUSABLE = (v) => v === NG || v === "読めたが計算できない" || v.includes("検証NG") || v.includes("試合を作れない");
const RULES = [
  [/(省く|空) (home|away)\.code$/, "断る", "チームの記号は必須で、文字か数字の 1〜6 文字"],
  [/空 (home|away)\.formation$/, "断る", "陣形は決まった値だけ（空文字は不可）"],
  [/空 (home|away)\.(color|colorDeep|kit\.\w+)$/, "断る", "色は # と 16 進 6 桁だけ（空文字を既定値として扱わない）"],
  [/空 (home|away)\.squad\.0\.pos$/, "断る", "ポジションは決まった値だけ（空文字は不可）"],
  [/(空 (home|away)\.kit|省く (home|away)\.kit\.\w+)$/, "埋める", "キットの足りない色を既定値で埋める（種には入らない）"],
  [/空 overrides\.shockGoals\.0\.kind$/, "断る", "外的失点の種類は決まった値だけ（空文字は不可）"],
  [/空 overrides\.opponentHt\.team$/, "断る", "チームはあれば記号の形"],
  [/ライブ 延長とPK (空 events\.0|(省く|空) events\.0\.(type|team))$/, "断る", "出来事の種類は必須。区切り以外の出来事はチームが必須"],
  [/ライブ 延長とPK (空 subs\.0|(省く|空) subs\.0\.team|(省く|null) subs\.0\.(out|in))$/, "断る", "交代のチームと背番号は必須"],
  [/ライブ 延長とPK (空 pk\.0|(省く|空) pk\.0\.team|(省く|null) pk\.0\.cell)$/, "断る", "PK 戦の 1 本はチームと升目が必須"],
  [/ライブ 延長とPK null pkOrder\.TMA\.0$/, "断る", "蹴る順番の背番号は必須"],
  [/PK文書 (空 teams\.(TMA|TMB)\.squad\.0|null order\.TMA\.0)$/, "断る", "背番号は必須（空を許すのはキッカー・GK だけ）"],
  // 次の 3 つは、以前から画面か世界の計算で落ちていた形（控えの値は落ちる前の所までしか見ていない）
  [/^試合定義 書き出したもの (省く home\.formation|空 (home|away)\.xi|省く (home|away)\.xi\.\w+)$/, "断る",
    "XI を書くときは陣形（無ければ 442）の枠をすべて持つ（欠けると試合情報の XI の表で落ちる。away はもとから 442）"],
  [/上書きすべて (空 (overrides\.tweaks|w)\.\w+\.\w+|省く w\.\w+\.\w+\.d[xy])$/, "断る",
    "配置の微調整は dx と dy の欄が要る（null は 0 として通す。欠けると位置の計算で落ちる）"],
  [/^ライブ 延長とPK 省く events\.0\.t$/, "断る", "出来事は時刻の欄が要る（null は通す。欠けると世界の計算で落ちる）"],
  // 次の 4 つも、以前から位置・試合時刻が数でなくなるか、画面の操作で落ちていた形
  [/上書きすべて (省く overrides\.editAnchors\.0\.[xy]|空 overrides\.editBall\.0|省く overrides\.editBall\.0\.[xy])$/, "断る",
    "編集の目印とボールの編集は x・y の欄が要る（欠けると位置が数でなくなる）"],
  [/^バンドル フレーム [\w-]+ (空 frame\.b|null frame\.b\.0)$/, "断る",
    "編集フレームのボールは有限の数 2 つ（欠けると位置が数でなくなり、null は編集の反映で落ちる）"],
  [/^シナリオ テンプレート 上書きすべて 空 eb\.0$/, "断る", "ボールの編集 [t, x, y] は x・y が要る（欠けると位置が数でなくなる）"],
  [/^ライブ 延長とPK (空 clock\.0|省く clock\.0\.(wall|t))$/, "断る", "時計の区間は wall と t の欄が要る（欠けると試合時刻が数でなくなる）"],
  [/^試合定義 テンプレート 空 (home|away)\.squad$/, "断る",
    "XI を書かないときは、陣形の枠を名簿から選びきれる人数が要る（空の名簿は試合情報の XI の表で落ちる。以前から）"],
];
const head2 = (v) => v.split("|").slice(0, 2).join("|");     // 試合 ID とスコア

test("互換の控え: アプリが書き出した文書と、そこから省いた形・空にした形の読み込み結果が変わらない", () => {
  const t0 = Date.now();
  const V = computeAll();
  if (DUMP || !EXPECTED) {
    console.log(JSON.stringify(V, null, 0));
    console.log(`件数 ${Object.keys(V).length}・${Date.now() - t0} ms`);
    return;
  }
  assert.deepEqual(Object.keys(V).sort(), Object.keys(EXPECTED).sort(), "見本の顔ぶれが同じ");
  const bad = [], used = new Set();
  let same = 0, refused = 0, filled = 0;
  for (const k of Object.keys(EXPECTED)) {
    const was = EXPECTED[k], now = V[k];
    const rule = RULES.find(([re]) => re.test(k));
    if (rule) {
      used.add(rule);
      if (rule[1] === "断る" && now === NG) { refused++; continue; }
      if (rule[1] === "埋める" && now !== NG && now !== was && head2(now) === head2(was)) { filled++; continue; }
      bad.push(`${k}（${rule[2]}）: ${was} → ${now}`);
      continue;
    }
    if (now === was) { same++; continue; }
    if (now === NG && WAS_UNUSABLE(was)) { refused++; continue; }
    bad.push(`${k}: ${was} → ${now}`);
  }
  assert.deepEqual(bad, [], "変わってはいけない見本が変わった");
  assert.deepEqual(RULES.filter((r) => !used.has(r)).map((r) => String(r[0])), [], "どの見本にも当たらない規則");
  assert.ok(same > 450, `同じ値の見本 ${same} 件`);
});

// 試合情報の XI の表（app/ui.mjs の xiRows と同じ引き方）
const xiTable = (m) => m.teamOrder.forEach((k) => {
  const T = m.teams[k];
  RPDX.formations.SHAPES[T.phases[0].shape].forEach((sl) => T.squad.find((q) => q.no === T.phases[0].assign[sl.id]).no);
});
test("確認を通った試合定義から作った試合を書き出すと、その書き出しは確認を通り、ライブの名簿にでき、XI の表を作れる", () => {
  const tpl = G.templateMatch();
  const written = JSON.parse(SCN.serializeBundle(tpl, E.actualScenario(tpl), null)).customMatch;
  let passed = 0, refused = 0;
  for (const [base, doc] of [["書き出したもの", written], ["テンプレート", G.template()]]) {
    for (const [n, c] of [["そのまま", doc], ...formsOf(doc, 4)]) {
      const name = `${base} ${n}`;
      if (!RPDX.inputs.matchCfg(c).ok) { refused++; continue; }
      passed++;
      const m = G.createMatch(clone(c));
      xiTable(m);
      // 画面がライブに入るときと同じく、書き出した名簿をそのまま使う
      const cfg = JSON.parse(SCN.serializeBundle(m, E.actualScenario(m), null)).customMatch;
      const shape = RPDX.inputs.bundle({ v: 1, kind: "rpdx-bundle", customMatch: cfg });
      assert.ok(shape.ok, `${name}: ${shape.errors.join(" / ")}`);
      const lm = L.matchOf(L.create(cfg));
      xiTable(lm);
    }
  }
  assert.ok(passed >= 100 && refused >= 50, `通った ${passed}・断った ${refused}`);
});
