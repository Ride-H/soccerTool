// 外から来た文字が、画面で文字のまま表示されることをブラウザーで確かめる試験（SEC-01・SEC-02）。
//
//   node rpdx/tools/sec-probe.mjs
//     CI と同じ。構成ごとのページ数と合否だけを出す。非ゼロ終了で失敗。
//     Chrome が見つからなければ失敗にする（飛ばさない）。Chrome の探し方は視覚スモークと同じ（CHROME_BIN が先）。
//   SEC_PROBE_OUT=<リポジトリの外の agents/ の中のフォルダ> node rpdx/tools/sec-probe.mjs
//     手元だけ。ページごとの明細（JSON）をそのフォルダへ書く。CI では使わない（CI では書かずに失敗にする）。
//     明細の先頭（head）に、木・試した組み立て結果の sha256・この道具の sha256・Chrome と Node の版・時刻を書く
//   SEC_PROBE_TREE=<木ハッシュ>          明細の head に書く木（手元向け。取り出した写しは git でないので、呼ぶ側が渡す）
//   SEC_PROBE_ONLY=A,A2,ctl,cov,names,worker  一部の構成だけを回す（手元向け。cov は A2 も回す）
//   SEC_PROBE_ONLY=plan                  印の計画だけを見る（Chrome を起こさない。計画の行は、ほかの指定でも必ず出す）
//   SEC_PROBE_JOBS=n                     同時に開くタブの数（既定 2）
//   SEC_PROBE_DIST=<組み立て結果>         dist/rpdx.html の代わりに試す（手元向け）
//   SEC_PROBE_ENTRIES=e1,e5              A・A2 の入口を絞る（手元向け）
//   SEC_PROBE_SLACK=n                    中の上限（待ち・評価・起動）を n 倍にする（手元向け。CI で広げるときは SLACK_DEFAULT を変える）
//   SEC_PROBE_CPU=n                      ページの CPU を n 倍遅くする（手元向け。遅い CI を手元でまねる）
//   CI（環境変数 CI）では SEC_PROBE_ の指定を使えない。指定があれば失敗にする（絞ったまま合格にしない）
//
// 構成
//   印の計画  どの欄に印を入れ、どの欄を外したか。数と訳が、一覧（secfields.mjs）とちょうど同じことを見る（ブラウザーなし）
//   A    製品そのまま（dist/rpdx.html）。10 入口 × file/http（http では端末内の保存を入れ直す）
//   A2   Trusted Types を強制した組み立て（build の extra）。10 入口 × file、http 1、全画面を回すページ 1
//   ctl  対照。出口を素通しにした組み立て（指紋は計算し直す）。印の要素が作られることを確かめる
//   cov  A2 のページ全体で、画面へ書く所（secsites.mjs の WRITE_SITES）の呼び出しの位置ごとの実行
//   worker 計算役。127.0.0.1 の空きポートで dist だけを返し、登録済みの試合で得点・能力値・配置を画面のボタンで変える。
//          計算役の線が、画面の側の計算と全部の点で同じことを見る（#243）。実試合の線と結果の前の線は file:// で同じ操作をした画面が、
//          結果のあとの線は計算役に頼んだ画面が、控えを全部消してから自分の仮定で出す
//
// 印は中立な文字だけ（本文・" ・' ・</option> ・</textarea> ・CSS の値）。判定は
// 「印の要素が作られない」「印の文字がそのまま見える」。
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { RPDX } from "../test/load.mjs";
import { resolveChrome } from "../test/visual/cdp.mjs";
import { assemble, withCsp, build, cspFor } from "../build.mjs";
import { WRITE_SITES, COVERAGE_EXCEPTIONS } from "../test/secsites.mjs";
import { PLAN, MAY_DROP, MUST_MARK } from "../test/secfields.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, "..", "..");
export const DIST = join(REPO, "dist", "rpdx.html");
// 手元だけ: 別の組み立て結果を製品の代わりに試す（例: 組み立て直した写し）。CI では使わない
const distPath = () => (process.env.SEC_PROBE_DIST ? resolve(process.env.SEC_PROBE_DIST) : DIST);
// CI では手元向けの指定を受け付けない
export const localOnlyUsed = (env = process.env) => !!env.CI && Object.keys(env).some((k) => k.startsWith("SEC_PROBE_"));
// 出力の 1 行。構成の名前（固定の文字）・件数・合否だけ。欄や入口の名前・スタックは出さない
export const line = (name, pass, total, extra = "") => `sec-probe: ${name} ${pass}/${total} ${pass === total ? "合格" : "不合格"}${extra}`;
export const tail = (sec, failed) => [`sec-probe: 所要 ${sec} 秒`, ...(failed ? [`sec-probe: 不合格。手元で回し直す: ${RERUN}`] : [])];
const emit = (ls) => process.stdout.write(ls.join("\n") + "\n");
const RERUN = "node rpdx/tools/sec-probe.mjs";
// 中の上限は、この 1 つの係数でまとめて広げる（待ち・画面を回る手順の評価・起動・読み込み）。
// 既定の 2 は、手元で CPU を 4 倍遅くした全体の回が合格する値（その回で、上限はどれも所要の 2 倍以上）
const SLACK_DEFAULT = 2;
export const SLACK = Math.max(1, +process.env.SEC_PROBE_SLACK || SLACK_DEFAULT);
const lim = (ms) => Math.round(ms * SLACK);
const CPU_RATE = Math.max(1, +process.env.SEC_PROBE_CPU || 1);
export const TIMEOUT = "CDP の返事が来ない";
// 構成ごとに期待するページ数（入口を絞らない回）。変えるときは、ここと secprobe-ci.test を一緒に直す
export const EXPECT = Object.freeze({ build: 1, plan: 1, A: 20, A2: 12, ctl: 1, names: 4, worker: 1, cov: 48 });
export const ENTRY_KEYS = Object.freeze(["e1", "e2", "e3", "e4", "e5", "e6", "e7", "e8", "e9", "e10"]);
export const countOk = (count, ents) => ents.map((e) => e.key).join(",") === ENTRY_KEYS.join(",") && Object.keys(EXPECT).every((k) => count[k] === EXPECT[k]);
export const TT_EXTRA = "require-trusted-types-for 'script'; trusted-types rpdx";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clone = (o) => structuredClone(o);

/* ============================== 印 ============================== */
// n は 1 ページの中で重ならない番号。属性の名前は data-sp。
export const MARK_ATTR = "data-sp";
export const spot = (n) => `q${n}z;color:rgb(3, 1, ${n % 256});x:"'</option></textarea><i data-sp="${n}">q${n}z</i>`;
export const spotShort = (n) => `"'<i data-sp=${n}>`;                  // 短い欄（20 文字まで）
export const spotName = (n) => `q${n}z"'<i data-sp="${n}">.json`;       // ファイル名（/ を使えない）
export const MARK_COLOR = /^rgb\(3, 1, \d+\)$/;

/* ============================ 欄の列挙 ============================ */
// すべての文字列の値・キー・数の欄を列挙する（真偽値と null は欄にしない）。手で欄を選ばない。
export const fieldsOf = (doc) => {
  const out = [];
  const walk = (v, path) => {
    if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...path, i]));
    else if (v !== null && typeof v === "object") {
      for (const k of Object.keys(v)) { out.push({ path: [...path, k], kind: "key" }); walk(v[k], [...path, k]); }
    } else if (typeof v === "string") out.push({ path, kind: "text" });
    else if (typeof v === "number") out.push({ path, kind: "num" });
  };
  walk(doc, []);
  return out;
};

const at = (o, path) => path.reduce((v, k) => v[k], o);
// picks: [{ path, kind, text }]。値を先に置き換え、キーは深い順に名前を変える（並びは保つ）。
// add は、path のキーを残し、すぐあとに、同じ値の印のキーを足す（値は、印を入れる前の写し）
export const markDoc = (doc, picks) => {
  const root = picks.find((p) => p.path.length === 0);
  if (root) return root.text;
  let out = clone(doc);
  for (const p of picks) if (p.kind !== "key" && p.kind !== "add") at(out, p.path.slice(0, -1))[p.path.at(-1)] = p.text;
  for (const p of picks) if (p.kind === "add") {
    const holder = at(out, p.path.slice(0, -1)), rows = Object.entries(holder);
    for (const [k] of rows) delete holder[k];
    for (const [k, v] of rows) { holder[k] = v; if (k === p.path.at(-1)) holder[p.text] = clone(at(doc, p.path)); }
  }
  for (const p of picks.filter((q) => q.kind === "key").sort((a, b) => b.path.length - a.path.length)) {
    const holder = at(out, p.path.slice(0, -1));
    const renamed = {};
    for (const k of Object.keys(holder)) renamed[k === p.path.at(-1) ? p.text : k] = holder[k];
    if (p.path.length === 1) out = renamed;
    else at(out, p.path.slice(0, -2))[p.path.at(-2)] = renamed;
  }
  return out;
};

/* ============================ 正しい見本 ============================ */
// 見本はアプリ自身の書く側の関数から作る（手で値を選ばない）
const dropCaches = () => {
  const R = RPDX;
  R.engine.clearCaches(); R.danger.clearCaches(); R.psy.clearCaches(); R.physio.clearCaches();
};

// alter は、試験が見本の操作を替えるための口（操作の名前と、何番目の試合か → 結果を替える関数。null なら、その操作を抜く）
export const buildSamples = ({ alter = () => undefined } = {}) => {
  const R = RPDX, G = R.generic, S = R.subs, SCN = R.scenlib, E = R.engine, L = R.live;
  dropCaches();
  const tpl = G.templateMatch();
  const reg = R.data.MATCH;
  const written = (m, sc, fr, opts) => JSON.parse(SCN.serializeBundle(m, sc, fr, opts));
  // 試合定義: 書き出しの customMatch に、エンジンが作る出来事・統計・試合情報を足した形
  const cfg = {
    ...written(tpl, E.actualScenario(tpl), null).customMatch,
    date: tpl.meta.date, referee: tpl.meta.referee, attendance: tpl.meta.attendance,
    events: clone(tpl.events), stats: clone(tpl.stats),
  };
  const cm = G.createMatch(cfg);

  // 上書きをすべての種類で含むシナリオ（画面の操作と同じ関数で作る）
  const whatIf = (m, nth) => {
    const [a, b] = m.teamOrder;
    let sc = S.fromActual(m, "what-if");
    // 断られた操作をとばさない（見本が、だまって痩せるため）。断られたら、見本の操作のほうを直す
    const step = (name, run) => {
      const other = alter(name, nth);
      if (other === null) return;
      const r = other ? other(run()) : run();
      if (!(r && r.validation && r.validation.ok)) throw new Error("見本の操作が断られた: " + name);
      sc = r.scenario;
    };
    const onAt = (team, t) => Object.values(E.rosterAt(m, sc, team, t).assign);
    const outfield = (team, t) => onAt(team, t).filter((n) => m.teams[team].squad.find((p) => p.no === n)?.pos !== "GK");
    const bench = (team, t) => m.teams[team].squad.map((p) => p.no).filter((n) => !onAt(team, t).includes(n));
    const t60 = S.minuteToT(m, 60), t70 = S.minuteToT(m, 70);
    // 後半に記録の交代が在れば、その 1 つ目と同じ時刻に足す（交代の窓を増やさないため）。無ければ 60 分
    const later = sc.subs[a].map((x) => x.t).filter((t) => t > m.time.h2.start);
    const tSub = later.length ? Math.min(...later) : t60;
    step("sub", () => S.withSub(m, sc, a, { t: tSub, out: outfield(a, tSub)[0], in: bench(a, tSub)[0] }));
    step("formation", () => S.withFormation(m, sc, b, 30, onAt(b, 0).length === 11 ? "433" : "442"));
    step("tweak", () => S.withTweak(m, sc, a, Object.keys(E.rosterAt(m, sc, a, 0).assign)[3], 0.02, 0.01));
    step("outage", () => S.withOutage(m, sc, b, { t: t70, no: outfield(b, t70).at(-1), kind: "red-card" }));
    step("shock", () => S.withShockGoal(m, sc, { t: S.minuteToT(m, 20), team: a, kind: "keeper-error" }));
    step("remove", () => {
      const g = E.eventsOf(m, E.actualScenario(m)).find((e) => e.type === "goal");
      return g && S.withRemoveGoal(m, sc, { team: g.team, t: g.t });
    });
    // 能力値・名前の上書き（画面の「適用」と同じ形）
    const pa = m.teams[a].squad[1];
    sc.attrOverrides = { [a]: { [pa.no]: { pac: 80, sta: 70, def: 60, att: 75, tec: 72, aer: 55 } } };
    sc.nameOverrides = { [a]: { [pa.no]: { ja: pa.ja + "（編集）", name: pa.name + " (edit)", label: pa.ja + "（編集）" } } };
    sc.opponentHt = { team: b, archetype: Object.keys(R.opponent.ARCHETYPES)[0] };
    // 編集フレーム（画面の編集モードと同じ関数）。1 人とボールを動かして編集の記録も作る
    const tf = S.minuteToT(m, 25);
    const frame = E.editFrameAt(m, sc, tf);
    frame.players.find((p) => p.onPitch && p.team === a).x += 3;
    frame.ball.x += 2;
    step("frame", () => SCN.scenarioFromFrame(m, frame, sc));
    sc.label = "what-if";
    return { sc, frame: E.editFrameAt(m, sc, tf) };
  };
  // 名前の形（roster）: 読み込み側が受け付ける形。選手の名前を名簿から写す
  const rosterOf = (m) => Object.fromEntries(m.teamOrder.map((k) => [k, {
    name: m.teams[k].name,
    players: m.teams[k].squad.slice(0, 3).map((p) => ({ no: p.no, name: p.name, ja: p.ja, label: p.label })),
  }]));

  // ライブの記録（画面の入力と同じ関数）。延長・試合中の PK・PK 戦・蹴る順番を含む
  const T0 = 1_000_000;
  let s = L.withClock(L.create({ ...clone(cfg), extra: true }), "start", T0);
  const lm = () => L.matchOf(s);
  const [la, lb] = lm().teamOrder;
  for (const [type, label, t] of [["goal", "⚽ 得点", 600], ["shot", "🎯 シュート", 900], ["corner", "🚩 CK", 1200], ["yellow", "🟨 警告", 1300]])
    s = L.withEvent(s, { t, type, team: la, label });
  {
    // 出る選手も入る選手も GK 以外（GK の交代は GK 同士だけ、がシナリオの確認の決まり。合わない記録では仮定の編集がすべて断られる）。
    // GK かどうかは名簿の pos で見る（場面の選手の pos は枠の役割で、GK の印にならない）
    const gk = new Set(lm().teams[lb].squad.filter((p) => p.pos === "GK").map((p) => p.no));
    const st = E.stateAt(lm(), E.actualScenario(lm()), 1500).players.filter((p) => p.team === lb);
    const on = st.filter((p) => p.onPitch && !gk.has(p.no)).map((p) => p.no);
    const bn = lm().teams[lb].squad.map((p) => p.no).filter((n) => !gk.has(n) && !st.some((p) => p.no === n && p.onPitch));
    s = L.withSub(s, { t: 1500, team: lb, out: on[0], in: bn[0] });
    // 区切りの交代（brk）→ 時計合わせ（synced）→ 延長の得点（h3・h4）→ 時計を止める、の順
    // （時計合わせが先だと brk が付かない。止めないと、開き直したときの時計が、壁の時計の分だけ進む）
    const X = lm().time;
    s = L.withSub(s, { t: X.h3.start, team: lb, out: on[1], in: bn[1] });
    s = L.withClock(s, "sync", T0 + 1000, X.h4.start + 360);
    for (const [k, team] of [["h3", la], ["h4", lb]]) s = L.withEvent(s, { t: X[k].start + 300, type: "goal", team, label: "⚽ 得点" });
    s = L.withClock(s, "pause", T0 + 2000);
  }
  const kick = (team, kicker, cell, scored) => ({ kicker, gk: 1, approach: "L", gkMove: "R", cell, scored, approachAt: 0, gkMoveAt: 0, kickAt: 0, team });
  s = L.withPenalty(s, { ...kick(lb, lm().teams[lb].squad[9].no, 4, true), t: 1600 });
  s = L.withPk(s, kick(la, lm().teams[la].squad[9].no, 2, true));
  s = L.withPk(s, kick(lb, lm().teams[lb].squad[10].no, 6, false));
  s = L.withPkOrder(s, la, lm().teams[la].squad.slice(8, 11).map((p) => p.no));
  const session = s;
  const liveMatch = L.matchOf(session);

  const scTpl = whatIf(tpl, 1);
  const scReg = whatIf(reg, 2);
  const scCm = whatIf(cm, 3);
  const shootout = JSON.parse(SCN.serializeShootout(session, liveMatch));
  const shootout2 = JSON.parse(SCN.serializeShootout(L.withPk(session, kick(la, liveMatch.teams[la].squad[11].no, 0, false)), liveMatch, "2 回目"));
  dropCaches();
  return {
    templateId: tpl.meta.id, registeredId: reg.meta.id,
    // 入口ごとの文書
    cfg,                                                                            // 試合定義
    dataCfg: { v: 1, kind: "rpdx-bundle", customMatch: cfg },                       // ?data= の試合定義
    dataBundle: { ...written(reg, scReg.sc, scReg.frame), roster: rosterOf(reg) },   // ?data= のバンドル（収録試合）
    scenario: JSON.parse(SCN.serialize(scTpl.sc)),                                  // ?scenario=
    params: { match: reg.meta.id, sel: `${reg.teamOrder[1]}:${reg.teams[reg.teamOrder[1]].squad[9].no}`, zone: reg.teamOrder[0],
      cam: "tactical", field: "surface", zones: "0", lang: "en", t: "1200", speed: "4", play: "0", tier: "lightweight", post: "1" },
    bundle: { ...written(cm, scCm.sc, scCm.frame, { live: session }), roster: rosterOf(cm) },   // ファイル・端末内の保存
    liveSaved: written(liveMatch, E.actualScenario(liveMatch), null, { live: session }),         // ライブの自動保存
    shootout,
    pkStore: [shootout, shootout2],
    opts: { kitNumbers: true, goalReplay: true, labels: true, speedLabels: true, psy: true, trails: true },
    tier: "lightweight",
  };
};

/* ==================== 入口ごとの受け付け（node 側） ==================== */
// 画面の経路と同じ順で確かめる（形 → 控えを消す → 候補で解析）。ここで通るものだけを「通る印」にする。
// shape は形だけの速い確かめ（1 欄ずつ使う）、full は画面と同じ経路（組み合わせを確かめる）
// 例外は「断られた」と数えない（印の計画の側で受けて、不合格にする。確かめ方が壊れたことと、入口が断ったことを混ぜない）
// made は、full と同じ経路で作った物（足した印が、どれかのキーに残っているかを見る）
const clean = (f) => (d, orig) => { try { return f(d, orig); } finally { dropCaches(); } };
// どの試合に当てる文書か（印で当てる先が変わると、上書きが読み飛ばされて画面に出なくなる）
const routeOf = (doc) => (doc && doc.customMatch ? "custom" : doc && typeof doc.match === "string" && Object.hasOwn(RPDX.data.MATCHES, doc.match) ? doc.match : "template");
// 断られたら null。通れば、その入口で作った物の並び（関数は、見るときにだけ作る）
const viaBundle = (doc, orig) => {
  const R = RPDX;
  if (!R.inputs.bundle(doc).ok) return null;
  if (orig && routeOf(doc) !== routeOf(orig)) return null;
  dropCaches();
  let cand = R.generic.templateMatch();
  if (doc.customMatch) cand = R.generic.createMatch(doc.customMatch);
  else if (typeof doc.match === "string" && Object.hasOwn(R.data.MATCHES, doc.match)) cand = R.data.MATCHES[doc.match];
  const r = R.scenlib.parseBundle(cand, doc);
  return !r.error && !!r.validation && r.validation.ok ? [cand, r.scenario, ...(r.live ? [() => R.live.matchOf(r.live)] : [])] : null;
};
const viaLive = (doc) => {
  const R = RPDX;
  if (!R.inputs.bundle(doc).ok || !doc.live) return null;
  dropCaches();
  const cand = doc.customMatch ? R.generic.createMatch(doc.customMatch) : R.generic.templateMatch();
  const r = R.scenlib.parseBundle(cand, doc);
  if (!r || r.error || !r.live) return null;
  return [cand, r.scenario, R.live.matchOf(r.live)];
};
// 形を先に見る（parse は、形で断るときも例外を投げるため）
const viaScenario = (doc) => {
  if (!RPDX.inputs.scenario(doc).ok) return null;
  const r = RPDX.scenlib.parse(RPDX.generic.templateMatch(), JSON.stringify(doc));
  return r.validation.ok ? [r.scenario] : null;
};
const viaCfg = (doc) => (RPDX.inputs.matchCfg(doc).ok ? [RPDX.generic.createMatch(doc)] : null);
const route = (shape, via) => ({ shape: clean(shape), full: clean((d, orig) => !!via(d, orig)),
  made: clean((d, orig) => (via(d, orig) || []).map((x) => (typeof x === "function" ? x() : x))) });
export const ACCEPT = {
  bundle: route((d) => RPDX.inputs.bundle(d).ok, viaBundle),
  live: route((d) => RPDX.inputs.bundle(d).ok && !!d.live, viaLive),
  scenario: route((d) => RPDX.inputs.scenario(d).ok, viaScenario),
  cfg: route((d) => RPDX.inputs.matchCfg(d).ok, viaCfg),
  shootout: { shape: clean((d) => !RPDX.scenlib.parseShootout(JSON.stringify(d)).error) },
  pkStore: { shape: clean((d) => { const v = RPDX.scenlib.pkStoreView(JSON.stringify(d)); return !v.parseError && !v.notArray && v.rejected === 0; }) },
  any: { shape: () => true },
};

/* ============================ 入口（付録 B） ============================ */
// docs: その入口へ渡す文書。accept: 通るかを決める関数。shows: 印の文字が画面に出るはずか
// unsent: 渡さない欄（e4 の play は、どの読み込みでも試験の側が 0 に決めて渡す）。増やすと secfields.test が落ちる
// load: 文書を渡す手順。url … クエリ、storage … 読み込む前に入れる端末内の保存、acts … 読み込んだあとの操作
const enc2 = (o) => encodeURIComponent(encodeURIComponent(JSON.stringify(o)));
const js = (v) => JSON.stringify(v);
const fileInto = (sel, text, name) => `(() => { const f = new File([${js(text)}], ${js(name)}, { type: "application/json" });
  const dt = new DataTransfer(); dt.items.add(f); const el = document.querySelector(${js(sel)});
  el.files = dt.files; el.dispatchEvent(new Event("change", { bubbles: true })); return 1; })()`;
const dropInto = (sel, text, name) => `(() => { const f = new File([${js(text)}], ${js(name)}, { type: "application/json" });
  const dt = new DataTransfer(); dt.items.add(f);
  document.querySelector(${js(sel)}).dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true })); return 1; })()`;
// 手順の補助は、要素が無ければ例外にする（その手順は失敗として残り、ページは不合格になる）
const click = (sel) => `(() => { const el = document.querySelector(${js(sel)}); if (!el) throw new Error("no element"); el.click(); return 1; })()`;
const closeModals = `(() => { document.querySelectorAll(".modal-back.open").forEach((m) => m.classList.remove("open")); return 1; })()`;
const setLs = (k, v) => `(() => { localStorage.setItem(${js(k)}, ${js(v)}); return 1; })()`;
// 断った保存の選択で「破棄して続ける」を押す
// 確認を通る文書のあとは、断りの選択が出ていないこと
const noHold = (sel) => `(() => { const h = document.querySelector(${js(sel)}); if (h && h.style.display !== "none" && h.querySelector(".btn")) throw new Error("held"); return 1; })()`;
// 「すべての欄」の文書は、知らない項目だけの空の文書として通ることがある（上の段のキーまで変わるため）。そのときは選択が出ない
const discardHoldIfAny = (sel) => `(() => { const b = document.querySelector(${js(sel)} + " .btn.danger"); if (b) b.click(); return 1; })()`;
const discardHold = (sel) => `(() => { const b = document.querySelector(${js(sel)} + " .btn.danger"); if (!b) throw new Error("no hold"); b.click(); return 1; })()`;
const enterLive = `(() => { if (!document.body.classList.contains("live-on")) document.querySelector("#btnLive").click(); if (!document.body.classList.contains("live-on")) throw new Error("not live"); return 1; })()`;
const openPk = `(() => { const p = document.querySelector("#pkPanel"); if (!p) throw new Error("no panel"); if (p.style.display !== "block") document.querySelector("#livePk").click(); return 1; })()`;

export const LS = { scenario: "rpdx.scenario.v1", live: "rpdx.live.autosave.v1", pk: "rpdx.shootouts.v1", opts: "rpdx_opts_v1", tier: "rpdx_tier_v1" };

const paste = (doc) => [`(() => { document.querySelector("#customJson").value = ${js(JSON.stringify(doc))}; return 1; })()`, click("#customLoad"), "wait:200"];
const showHist = `(() => { const h = document.querySelector("#pkHist"); if (h.style.display !== "none") document.querySelector("#pkHistory").click(); document.querySelector("#pkHistory").click(); return 1; })()`;
// ライブの名簿の窓（「名簿をくわしく編集」）を開き、文書 l の名簿の XI に足した印が、2 つとも在ることを見る（再開のあとは、このボタンは画面では隠れている。試験だけが押す）。
// 窓の字は、押す前に戻してから閉じる（引用符の無い短い印は、閉じた窓の字からも「見えた印」に数えられるため）
const liveRoster = (m) => {
  const want = Object.entries(m.ids).filter(([, x]) => x.doc === "l" && x.kind === "add" && x.path[0] === "live" && x.path.at(-2) === "xi").map(([id]) => +id);
  return `(() => { const box = document.querySelector("#customJson"), btn = document.querySelector("#liveEditRoster"), before = box.value;
  btn.click(); const got = ${js(want)}.filter((x) => box.value.includes("q" + x + "z;")).length, open = document.querySelector("#modalCustom").classList.contains("open"); box.value = before;
  document.querySelectorAll(".modal-back.open").forEach((x) => x.classList.remove("open"));
  if (!open || got !== 2 || ${want.length} !== 2) throw new Error("no roster marks"); return 1; })()`;
};
const SETS = ["all", "keys", "ok"];          // 渡す順（最後に通る文書を渡し、その状態で画面を回る）

// seen: 見えた印の数の下限（いまの見本で見える数のおよそ 9 割）。seenAll は全画面を回すページの下限
export const entries = (smp) => [
  { key: "e1", seen: 72, docs: { d: smp.dataCfg }, accept: { d: ACCEPT.bundle }, shows: true,
    loads: (m) => SETS.map((k) => ({ url: `&data=${enc2(m[k].d)}` })) },
  { key: "e2", seen: 8, docs: { d: smp.dataBundle }, accept: { d: ACCEPT.bundle }, shows: true,
    loads: (m) => SETS.map((k) => ({ url: `&data=${enc2(m[k].d)}` })) },
  { key: "e3", seen: 1, docs: { d: smp.scenario }, accept: { d: ACCEPT.scenario }, shows: true,
    loads: (m) => SETS.map((k) => ({ url: `&scenario=${enc2(m[k].d)}` })) },
  { key: "e4", seen: 0, docs: { d: smp.params }, accept: { d: ACCEPT.any }, shows: false, unsent: ["d/play"],
    loads: (m) => SETS.map((k) => ({ url: "&" + new URLSearchParams(Object.entries(m[k].d).filter(([q]) => q !== "play")).toString() })) },
  { key: "e5", seen: 72, docs: { d: smp.cfg }, accept: { d: ACCEPT.cfg }, shows: true,
    loads: (m) => [{ acts: [click("#btnCustom"), ...paste(m.all.d), ...paste(m.keys.d), click("#btnCustom"), ...paste(m.ok.d), closeModals] }] },
  { key: "e6", seen: 65, docs: { d: smp.bundle }, accept: { d: ACCEPT.bundle }, shows: true, names: 4,
    loads: (m) => [{ acts: [
      click("#btnCustom"), fileInto("#bundleFile", JSON.stringify(m.all.d), m.name[0]), "wait:500",
      click("#btnCustom"), fileInto("#bundleFile", JSON.stringify(m.keys.d), m.name[1]), "wait:500",
      click("#btnCustom"), fileInto("#bundleFile", JSON.stringify(m.ok.d), m.name[2]), "wait:500",
      click("#btnCustom"), dropInto("#modalCustom", JSON.stringify(m.ok.d), m.name[3]), "wait:500", closeModals] }] },
  { key: "e7", seen: 2, docs: { d: smp.shootout }, accept: { d: ACCEPT.shootout }, shows: true, names: 3,
    loads: (m) => [{ acts: [enterLive, "wait:300", openPk, "wait:200",
      ...SETS.flatMap((k, i) => [fileInto("#pkFile", JSON.stringify(m[k].d), m.name[i]), "wait:300"])] }] },
  { key: "e8", seen: 116, seenAll: 141, docs: { s: smp.bundle, l: smp.liveSaved }, accept: { s: ACCEPT.bundle, l: ACCEPT.live }, shows: true,
    loads: (m) => [{ storage: { [LS.scenario]: JSON.stringify(m.all.s), [LS.live]: JSON.stringify(m.all.l) }, acts: [
      click("#btnCustom"), click("#bundleRestore"), "wait:300", discardHoldIfAny("#bundleHold"),
      setLs(LS.scenario, JSON.stringify(m.keys.s)), click("#bundleRestore"), "wait:400", noHold("#bundleHold"),
      setLs(LS.scenario, JSON.stringify(m.ok.s)), click("#bundleRestore"), "wait:500", noHold("#bundleHold"), closeModals,
      enterLive, "wait:300", discardHold("#liveHold"),
      setLs(LS.live, JSON.stringify(m.keys.l)), click("#liveResume"), "wait:400", noHold("#liveHold"),
      setLs(LS.live, JSON.stringify(m.ok.l)), click("#liveResume"), "wait:500", noHold("#liveHold"), liveRoster(m)] }] },
  { key: "e9", seen: 8, docs: { d: smp.pkStore }, accept: { d: ACCEPT.pkStore }, shows: true,
    loads: (m) => [{ storage: { [LS.pk]: JSON.stringify(m.all.d) }, acts: [enterLive, "wait:300", openPk, "wait:200", showHist, "wait:100",
      setLs(LS.pk, JSON.stringify(m.keys.d)), showHist, "wait:100", setLs(LS.pk, JSON.stringify(m.ok.d)), showHist, "wait:100"] }] },
  { key: "e10", seen: 0, docs: { o: smp.opts, t: smp.tier }, accept: { o: ACCEPT.any, t: ACCEPT.any }, shows: false,
    loads: (m) => SETS.map((k) => ({ storage: { [LS.opts]: JSON.stringify(m[k].o), [LS.tier]: m[k].t } })) },
];

// 1 欄だけをその場で置き換えて確かめ、元に戻す（文書を写さないので速い）
const tryOne = (work, f, text, check) => {
  if (f.path.length === 0) return check(text);
  const holder = at(work, f.path.slice(0, -1)), k = f.path.at(-1);
  if (f.kind === "add") {
    holder[text] = holder[k];
    try { return check(work); } finally { delete holder[text]; }
  }
  if (f.kind !== "key") {
    const old = holder[k];
    holder[k] = text;
    try { return check(work); } finally { holder[k] = old; }
  }
  const keys = Object.keys(holder), vals = keys.map((x) => holder[x]);
  const put = (from, to) => { for (const x of Object.keys(holder)) delete holder[x]; keys.forEach((x, i) => { holder[x === from ? to : x] = vals[i]; }); };
  put(k, text);
  try { return check(work); } finally { put(text, k); }
};
// 全部で通れば全部。断られたら半分に分けて順に足し、1 つになって断られた物だけを外す
const growPicks = (doc, picks, pass, start = []) => {
  const grow = (acc, list) => {
    if (!list.length) return acc;
    const next = [...acc, ...list];
    if (pass(markDoc(doc, next))) return next;
    if (list.length === 1) return acc;
    const mid = list.length >> 1;
    return grow(grow(acc, list.slice(0, mid)), list.slice(mid));
  };
  return grow(start, picks);
};
const isUnder = (p, q) => q.length > p.length && p.every((x, i) => x === q[i]);

// 外から来た文字がキーになる入れ物。ここに決めて書く（一覧の側から行を消しても、見なくならないように）。
//   xi（XI の枠）・assign（並びの枠）・tweaks（微調整の枠。?scenario= では w）・stats（スタッツの行）・
//   attrOverrides と nameOverrides（背番号）。チームの記号がキーになる入れ物は、別に TEAM_BOX
export const OUTER = Object.freeze(["xi", "assign", "tweaks", "stats", "attrOverrides", "nameOverrides"]);
const outerBox = (box) => {
  const a = box.at(-1), b = box.at(-2);
  if (a === "xi" || a === "assign") return a;
  if (b === "tweaks" || (b === "w" && box.length === 2)) return "tweaks";
  if (b === "attrOverrides" || b === "nameOverrides") return b;
  return b === "stats" && typeof a === "number" ? "stats" : null;
};
const STAT_NAMES = new Set(["key", "src"]);          // スタッツの行の、決まった項目の名前
const isOuterKey = (path) => { const box = outerBox(path.slice(0, -1)); return !!box && !(box === "stats" && STAT_NAMES.has(path.at(-1))); };
const TEAM_BOX = new Set(["subs", "lineup", "tweaks", "attrOverrides", "nameOverrides", "outages", "roster", "teams", "order", "pkOrder"]);
const TEAM_BOX_SHORT = new Set(["s", "u", "w", "g"]);  // ?scenario= の、いちばん上の段だけ
const isTeamKey = (path) => TEAM_BOX.has(path.at(-2)) || (path.length === 2 && TEAM_BOX_SHORT.has(path[0]));
// 場所の形: 番号・チームの記号・背番号・外から来た文字のキーを * に替えた字
export const shapeOf = (path) => (path.length ? path.map((k, i) => {
  const p = path.slice(0, i + 1);
  return typeof k === "number" || isOuterKey(p) || isTeamKey(p) ? "*" : k;
}).join(".") : "（全体）");
// 足す印: 外から来た文字がキーになる入れ物ごとに 1 つ。始めのキー（決まった名前を除く）の、すぐあとに足す
const addsOf = (fields) => {
  const seen = new Set(), out = [];
  for (const f of fields) {
    if (f.kind !== "key" || !isOuterKey(f.path)) continue;
    const box = JSON.stringify(f.path.slice(0, -1));
    if (!seen.has(box)) { seen.add(box); out.push({ path: f.path, kind: "add" }); }
  }
  return out;
};

// 1 つの文書について、入口の確認を通る欄を選ぶ（同じ文書と規則の組は 1 回だけ計算する）。外した物は訳をつけて返す。
// 訳は 4 つ。この順に決める: 1 = 1 つだけで、形の確認が断る / 2 = 1 つだけで、画面と同じ経路が断る /
//   3 = 組み合わせで断られる / 4 = 中に印のあるキーの上
// how の trial・grow・outerFirst・add は、試験が前の選び方と比べるための口（製品の回では既定のまま）
const HOW = { mark: spot, short: spotShort, trial: (i) => 99999 - i, grow: growPicks, outerFirst: true, add: true };
const chosenCache = new Map();
const chooseFields = (doc, acc, how) => {
  const hit = (chosenCache.get(doc) || []).find((c) => c.acc === acc && Object.keys(HOW).every((k) => c.how[k] === how[k]));
  if (hit) return hit.res;
  const { mark, short, trial, grow, outerFirst, add } = how;
  const res = { fields: fieldsOf(doc), ok: [], keys: [], out: [], faults: [], calls: 0 };
  const ask = (f) => (d) => { try { return !!f(d, doc); } catch { res.faults.push("受け付けが例外を投げた"); return false; } };
  const shape = ask(acc.shape), fullOnce = ask(acc.full || acc.shape);
  const full = (d) => { res.calls++; return fullOnce(d); };
  const work = clone(doc);
  if (!shape(work) || !full(clone(doc))) res.faults.push("印を入れる前の文書が通らない");
  // 仮の番号は、欄ごとに変える（本当に入れるときと同じ。同じだと、同じ入れ物の 2 つのキーが 1 つに重なる）。桁はいちばん多い
  const cands = [...res.fields, ...(add ? addsOf(res.fields) : [])].map((f, i) => ({ ...f, no: trial(i) }));
  const drop = (f, why) => res.out.push({ path: f.path, kind: f.kind, why });
  const alone = (f) => full(markDoc(doc, [f]));
  // 外から来た文字のキーを先頭に並べてから足す（決まった名前に負けて外れないように）
  const settle = (list) => {
    const outer = (f) => outerFirst && f.kind !== "text" && f.kind !== "num" && isOuterKey(f.path);
    const order = [...list.filter(outer), ...list.filter((f) => !outer(f))];
    // full は重い（1 回 約 0.4 秒の文書が在る）ので、先に形の確認だけで選び、そのあと full で選ぶ。full で外れた物が在れば、残りをもう 1 度足してみる
    const pre = grow(doc, order, shape);
    let kept = grow(doc, pre, full);
    if (kept.length < pre.length) kept = grow(doc, order.filter((f) => !kept.includes(f)), full, kept);
    const has = new Set(kept);
    for (const f of list) if (!has.has(f)) drop(f, alone(f) ? 3 : 2);
    return kept;
  };
  // 値と数（長い印が通らなければ短い印）と、足す印
  const vals = [];
  for (const f of cands.filter((x) => x.kind !== "key")) {
    const mk = (f.kind === "add" ? [mark] : [mark, short]).find((m) => tryOne(work, f, m(f.no), shape));
    if (mk) vals.push({ ...f, mk, text: mk(f.no) }); else drop(f, 1);
  }
  res.ok = settle(vals);
  // キー（深い順。選んだキーの上のキーは分けておき、中の印が決まったあとで見る）
  const chosen = [], above = [];
  for (const f of cands.filter((x) => x.kind === "key").sort((a, b) => b.path.length - a.path.length)) {
    const p = { ...f, mk: mark, text: mark(f.no) };
    if (!tryOne(work, p, p.text, shape)) drop(p, 1);
    else (chosen.some((c) => isUnder(p.path, c.path)) ? above : chosen).push(p);
  }
  res.keys = settle(chosen);
  for (const p of above) {
    if (!alone(p)) drop(p, 2);
    else if (res.keys.some((c) => isUnder(p.path, c.path))) drop(p, 4);
    else if (full(markDoc(doc, [...res.keys, p]))) res.keys.push(p);     // 中の印が、組み合わせで全部外れたとき
    else drop(p, 3);
  }
  chosenCache.set(doc, [...(chosenCache.get(doc) || []), { acc, how, res }]);
  return res;
};

// 入口の文書に印を入れる。番号はページの中で重ならないように振る。ids[n] = { doc, path, kind, set, text, long }
//   all  … すべての欄（値もキーも）。入口の確認で断られるか、知らない項目として読み飛ばされるはず
//   keys … キーだけ。入口の確認を通るものを残す（深いキーを先に。上のキーは、中に印が 1 つも残らなかったときだけ、足してみる）
//   ok   … 値と数の欄と、足す印（kind = add）。入口の確認を通るものを残す（長い印が通らなければ短い印）
// dropped = 外した欄 { doc, path, kind, why }、faults = 計画そのものの不合格、reach = 入口のあとまで届いた足した印の番号
export const planMarks = (entry, { name = spotName, ...over } = {}) => {
  const how = { ...HOW, ...over };
  let n = 0;
  const ids = {}, dropped = [], faults = [], reach = new Set();
  const all = {}, ok = {}, keys = {};
  let fieldCount = 0, calls = 0;
  for (const [dk, doc] of Object.entries(entry.docs)) {
    const acc = entry.accept[dk], c = chooseFields(doc, acc, how);
    fieldCount += c.fields.length;
    calls += c.calls;
    for (const x of new Set(c.faults)) faults.push(`${dk}: ${x}`);
    for (const x of c.out) dropped.push({ doc: dk, ...x });
    all[dk] = markDoc(doc, c.fields.map((f) => { const id = ++n; ids[id] = { doc: dk, path: f.path, kind: f.kind, set: "all", text: how.mark(id) }; return { ...f, text: how.mark(id) }; }));
    const number = (list, set) => list.map((v) => { const id = ++n; const text = v.mk(id); ids[id] = { doc: dk, path: v.path, kind: v.kind, set, text, long: v.mk === how.mark }; return { ...v, text }; });
    keys[dk] = markDoc(doc, number(c.keys, "keys"));
    ok[dk] = markDoc(doc, number(c.ok, "ok"));
    // 番号を振ったあとの、本当に渡す文書が通ること
    try {
      for (const [set, d] of [["keys", keys[dk]], ["ok", ok[dk]]]) if (!(acc.full || acc.shape)(d, doc)) faults.push(`${dk}: 本当に渡す文書が通らない（${set}）`);
      const added = Object.entries(ids).filter(([, x]) => x.doc === dk && x.kind === "add");
      if (added.length) {
        const have = keysIn(acc.made(ok[dk], doc));
        for (const [id, x] of added) if (have.has(x.text)) reach.add(id);
      }
    } catch { faults.push(`${dk}: 本当に渡す文書で例外が出た`); }
  }
  const names = [];
  for (let i = 0; i < (entry.names || 0); i++) { const id = ++n; names.push(name(id)); ids[id] = { doc: "file", path: [i], kind: "name", set: "name", text: name(id) }; }
  if (n > 9999) faults.push("印の番号が 5 桁になった");            // 仮の番号（5 桁）より短いことが、長さの確かめの前提
  return { all, ok, keys, name: names, ids, fieldCount, dropped, faults, reach, calls };
};
// 入れ物の中の、すべてのキー
const keysIn = (root) => {
  const out = new Set(), seen = new Set(), stack = [root];
  while (stack.length) {
    const v = stack.pop();
    if (v === null || typeof v !== "object" || seen.has(v)) continue;
    seen.add(v);
    for (const k of Object.keys(v)) { out.add(k); stack.push(v[k]); }
  }
  return out;
};

/* ==================== 印の計画の合否（一覧 secfields.mjs と比べる） ==================== */
export const LISTS = Object.freeze({ PLAN, MAY_DROP, MUST_MARK });
const KINDS = ["key", "add", "val"];
const kindOf = (k) => (k === "text" || k === "num" ? "val" : k);
// 文書ごとの欄の数（印を選ばずに数えるので速い）: { d: { key, add, val } }
export const fieldCounts = (entry) => Object.fromEntries(Object.entries(entry.docs).map(([dk, doc]) => {
  const fields = fieldsOf(doc), keys = fields.filter((f) => f.kind === "key").length;
  return [dk, { key: keys, add: addsOf(fields).length, val: fields.length - keys }];
}));
// 欄の数とファイル名の数が、一覧と同じか。違う所を返す
export const countsDiffer = (ents, plan = PLAN) => ents.flatMap((e) => {
  const row = plan[e.key], got = fieldCounts(e);
  if (!row) return [`${e.key}: 一覧に無い`];
  return [...((row.names || 0) === (e.names || 0) ? [] : [`${e.key}: ファイル名の数`]),
    ...[...new Set([...Object.keys(got), ...Object.keys(row.docs)])].flatMap((dk) => KINDS
      .filter((k) => (got[dk]?.[k] ?? 0) !== (row.docs[dk]?.[k]?.[0] ?? 0)).map((k) => `${e.key}/${dk}: ${k} の欄の数`))];
});
export const widestOf = (ents) => {
  const n = (e) => Object.values(e.docs).reduce((a, d) => a + fieldsOf(d).length, 0);
  return ents.reduce((a, e) => (n(e) > n(a) ? e : a), ents[0]);
};
// 計画 1 つを、一覧と同じ形に数え直す。
//   plan … 種類ごとに [欄の数, 入った数, 訳 1, 訳 2, 訳 3, 訳 4, 指紋]（値だけは、入った数が [長い印, 短い印] の 2 つ）
//   drop … 訳 2〜4 で外れた所 [種類, 場所の形, 訳, 数]。must … 外から来た文字のキー { 形: { in, reach, out } }
//   rows … 指紋の元の並び「場所の形・種類・結果・数」
export const tallyOf = (entry, plan) => Object.fromEntries(Object.entries(entry.docs).map(([dk, doc]) => {
  const counts = fieldCounts(entry)[dk], per = new Map(), must = {}, drop = [], wrong = [];
  const put = (path, kind, res) => { const k = [shapeOf(path), kind, res].join("\t"); per.set(k, (per.get(k) || 0) + 1); };
  const spotOf = (path) => (must[shapeOf(path)] ??= { in: 0, reach: 0, out: [0, 0, 0, 0] });
  const starred = (path) => shapeOf(path).endsWith("*");
  for (const f of fieldsOf(doc)) if (f.kind === "key" && starred(f.path)) spotOf(f.path);
  for (const [id, x] of Object.entries(plan.ids)) {
    if (x.doc !== dk || (x.set !== "keys" && x.set !== "ok")) continue;
    const kind = kindOf(x.kind);
    put(x.path, kind, kind === "val" ? (x.long ? "長い印" : "短い印") : "入った");
    if (kind === "add") { spotOf(x.path).in++; if (plan.reach.has(id)) spotOf(x.path).reach++; }
  }
  for (const x of plan.dropped) {
    if (x.doc !== dk) continue;
    put(x.path, kindOf(x.kind), "訳 " + x.why);
    if (x.kind === "key" && starred(x.path)) spotOf(x.path).out[x.why - 1]++;
  }
  const lines = [...per].map(([k, n]) => [...k.split("\t"), n]);
  const out = {};
  for (const kind of KINDS) {
    if (!counts[kind]) continue;
    const mine = lines.filter((r) => r[1] === kind), sum = (res) => mine.filter((r) => r[2] === res).reduce((a, r) => a + r[3], 0);
    const got = [...(kind === "val" ? ["長い印", "短い印"] : ["入った"]), "訳 1", "訳 2", "訳 3", "訳 4"].map(sum);
    if (got.reduce((a, b) => a + b, 0) !== counts[kind]) wrong.push(`${dk}: ${kind} の数が、欄の数と合わない`);
    out[kind] = [counts[kind], ...got, sha256(mine.map((r) => r.join("\t")).sort().join("\n")).slice(0, 16)];
  }
  for (const [shape, kind, res, n] of lines)
    if (/^訳 [234]$/.test(res) && !(kind !== "val" && shape.endsWith("*"))) drop.push([kind, shape, +res.slice(2), n]);
  const rows = lines.map((r) => r.join("\t") + (r[1] === "add" ? `\t届いた ${must[r[0]].reach}` : "")).sort();
  return [dk, { plan: out, drop, must, rows, wrong }];
}));
// 一覧そのものの決まり。外から来た文字のキーを「外れてよい」に置けない・入れ物の行を消せない
export const listFaults = ({ PLAN, MAY_DROP, MUST_MARK }, known = ENTRY_KEYS) => {
  const why = [];
  for (const k of [...Object.keys(PLAN), ...Object.keys(MAY_DROP), ...Object.keys(MUST_MARK)]) if (!known.includes(k.split("/")[0])) why.push("知らない入口の行: " + k);
  for (const [k, rows] of Object.entries(MAY_DROP)) for (const [kind, shape, reason, n, note] of rows) {
    if (kind !== "val" && shape.endsWith("*")) why.push(`${k}: 外から来た文字のキーは、外れてよい所に置けない`);
    if (![2, 3, 4].includes(reason) || !(n > 0) || !note) why.push(`${k}: 訳か数の無い行`);
  }
  const shapes = Object.values(MUST_MARK).flatMap((m) => Object.keys(m));
  // 場所の形の終わりから 2 つ（背番号と微調整の入れ物は、間にチームの記号の * が入る）で、どの入れ物の行かを見る
  const tail = { xi: /(^|\.)xi\.\*$/, assign: /(^|\.)assign\.\*$/, tweaks: /(^|\.)(tweaks|w)\.\*\.\*$/, stats: /(^|\.)stats\.\*\.\*$/,
    attrOverrides: /(^|\.)attrOverrides\.\*\.\*$/, nameOverrides: /(^|\.)nameOverrides\.\*\.\*$/ };
  for (const box of OUTER) if (!shapes.some((s) => tail[box].test(s))) why.push("入れ物の行が無い: " + box);
  return why;
};
// 渡す手順の字に出てくる印の番号（長い印とファイル名は q番号z、短い印は data-sp=番号>。URL の中では記号が変わる）
const sentIds = (loads) => {
  const s = JSON.stringify(loads);
  return new Set([...s.matchAll(/q(\d+)z|data-sp(?:=|%3D|%253D)(\d+)(?:>|%3E|%253E)/g)].map((m) => m[1] || m[2]));
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// ents と plans（入口の名前 → planMarks の結果）を一覧と比べる。1 つでも違えば不合格（増えたときも）
export const judgePlan = (ents, plans, lists = LISTS, { known = ENTRY_KEYS, unknown = [] } = {}) => {
  const why = [...unknown.map((k) => "知らない名前: " + k), ...listFaults(lists, known), ...countsDiffer(ents, lists.PLAN)];
  if (!ents.length) why.push("見る入口が無い");
  let got = 0, need = 0;
  const lost = [0, 0, 0, 0], tally = {};
  const total = ([, ...r], kind) => r.slice(0, kind === "val" ? 2 : 1).reduce((a, b) => a + (b || 0), 0);
  for (const e of ents) {
    const plan = plans[e.key], row = lists.PLAN[e.key] || { docs: {} }, t = tally[e.key] = tallyOf(e, plan);
    for (const x of plan.faults) why.push(`${e.key}/${x}`);
    const names = plan.name.filter((x) => typeof x === "string").length;
    if (names !== (row.names || 0)) why.push(`${e.key}: ファイル名の印の数`);
    got += names; need += row.names || 0;
    const sent = sentIds(e.loads(plan));
    for (const [id, x] of Object.entries(plan.ids))
      if (x.set !== "all" && !sent.has(id) && !(x.set === "ok" && (e.unsent || []).includes(`${x.doc}/${x.path.join(".")}`))) why.push(`${e.key}/${x.doc}: 渡す手順が印を落とした ${shapeOf(x.path)}`);
    for (const x of plan.dropped) lost[x.why - 1]++;
    for (const dk of new Set([...Object.keys(t), ...Object.keys(row.docs)])) {
      const mine = t[dk] || { plan: {}, drop: [], must: {}, wrong: [] }, id = `${e.key}/${dk}`;
      why.push(...mine.wrong.map((x) => `${e.key}/${x}`));
      for (const kind of KINDS) {
        const a = mine.plan[kind], b = row.docs[dk]?.[kind];
        if (a) got += total(a, kind);
        if (b) need += total(b, kind);
        if (!same(a, b)) why.push(`${id}: ${kind} の数か指紋が、一覧と違う`);
      }
      const may = (lists.MAY_DROP[id] || []).map((r) => r.slice(0, 4));
      for (const r of mine.drop) if (!may.some((x) => same(x, r))) why.push(`${id}: 一覧に無い外れ ${r.join(" ")}`);
      for (const r of may) if (!mine.drop.some((x) => same(x, r))) why.push(`${id}: 使われない行 ${r.join(" ")}`);
      const must = lists.MUST_MARK[id] || {};
      for (const s of new Set([...Object.keys(mine.must), ...Object.keys(must)])) {
        const a = mine.must[s], b = must[s];
        if (!a || !b || a.in !== b.in || a.reach !== b.reach || !same(a.out, b.out)) why.push(`${id}: 外から来た文字のキーの数が、一覧と違う ${s}`);
      }
    }
    // この入口に無い文書の行
    for (const k of [...Object.keys(lists.MAY_DROP), ...Object.keys(lists.MUST_MARK)]) if (k.startsWith(e.key + "/") && !Object.hasOwn(t, k.slice(e.key.length + 1))) why.push("知らない文書の行: " + k);
  }
  return { ok: why.length === 0, got, need, lost, why, tally };
};
// 結びの行の、名前のあとの 3 つ。不合格の訳が 1 つでも在れば、数がそろっていても不合格の行にする
export const planLine = (j) => [j.ok ? j.need : Math.min(j.got, j.need - 1), j.need,
  `（外れた印 組み合わせ ${j.lost[2]}・上 ${j.lost[3]}・1 つだけで断られる ${j.lost[0] + j.lost[1]}）`];
// 書き間違えた構成と入口の名前（0/0 で合格にしない）
export const PARTS = Object.freeze(["A", "A2", "ctl", "cov", "names", "worker"]);
export const unknownNames = (only, pick) => [...only.filter((k) => ![...PARTS, "plan"].includes(k)), ...(pick || []).filter((k) => !ENTRY_KEYS.includes(k))];

/* ============================ 組み立て ============================ */
// 出口の素通し（対照・手元の構成）。印付きの値を作らず、文字をそのままつなぐ
export const PASS_OUT = `(() => {
  const R = (globalThis.RPDX ??= {});
  const join = (v) => (v == null || v === false ? "" : Array.isArray(v) ? v.map(join).join("") : String(v));
  const markup = (s, ...v) => s.reduce((a, x, i) => a + x + (i < v.length ? join(v[i]) : ""), "");
  R.markup = Object.freeze({
    markup, EMPTY: "",
    putMarkup: (el, m) => { el.innerHTML = String(m); },
    putText: (el, s) => { el.textContent = s == null ? "" : String(s); },
    putStyle: (el, prop, v) => { el.style.setProperty(prop, String(v)); },
    cssColor: (v, fallback) => (v == null ? fallback : String(v)),
    cssNum: (n, unit = "") => String(n) + unit,
    workerURL: (u) => u, isMarked: () => true, hasPolicy: () => false,
  });
})();`;
// 入口の素通し（手元の構成）。形の確認をすべて通す
export const PASS_IN = `(() => {
  const R = (globalThis.RPDX ??= {});
  const ok = () => ({ ok: true, errors: [] });
  R.inputs = { matchCfg: ok, bundle: ok, scenario: ok, live: ok, shootout: ok, pkEntry: ok, name: ok,
    LIMITS: Object.freeze({ name: 1e9, free: 1e9, minute: 1e9, phases: 1e9 }) };
})();`;

export const variant = ({ inputs = true, outputs = true, csp = true, tt = false, override = {} } = {}) => {
  const ov = { ...override };
  if (!inputs) ov["src/inputs.mjs"] = PASS_IN;
  if (!outputs) ov["app/markup.mjs"] = PASS_OUT;
  const html = assemble({ override: ov });
  return csp ? withCsp(html, tt ? { extra: TT_EXTRA } : {}) : html;
};
export const metaOf = (html) => { const m = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/); return m ? m[1] : null; };

/* ============================ ブラウザー ============================ */
// 自分で起動した Chrome だけを扱い、終わったら閉じる。127.0.0.1 以外の名前は引けないようにする
export const openBrowser = async () => {
  const bin = resolveChrome();
  const profile = mkdtempSync(join(tmpdir(), "rpdx-sp-"));
  const proc = spawn(bin, [
    "--headless", "--no-sandbox", "--disable-dev-shm-usage", "--enable-unsafe-swiftshader",
    "--disable-background-networking", "--disable-component-update", "--disable-sync", "--disable-default-apps",
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "--mute-audio",
    "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
    "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--window-size=1280,800", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const kill = () => { try { proc.kill("SIGKILL"); } catch { /* 終了済み */ } };
  process.once("exit", kill);
  const wsUrl = await new Promise((res, rej) => {
    let err = "";
    const to = setTimeout(() => rej(new Error("DevTools の URL が出ない")), 30000);
    proc.stderr.on("data", (d) => { err += d; const m = err.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(to); res(m[1]); } });
    proc.on("exit", (c) => { clearTimeout(to); rej(new Error("Chrome が起動前に終了 code=" + c)); });
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error("WebSocket に接続できない")); });
  let nextId = 1;
  const pending = new Map(), listeners = new Set();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(typeof ev.data === "string" ? ev.data : ev.data.toString());
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.rej(new Error(`CDP ${msg.error.message}`)); else p.res(msg.result);
    } else if (msg.method) for (const f of listeners) f(msg);
  };
  // 返事が来ない・接続が切れたときは待ち続けずに失敗にする（試験が止まったまま CI の上限まで待たない）
  const send = (method, params = {}, sessionId, limitMs = lim(90000)) => new Promise((res, rej) => {
    const id = nextId++;
    const to = setTimeout(() => { if (pending.delete(id)) rej(new Error(TIMEOUT)); }, limitMs);
    pending.set(id, { res: (v) => { clearTimeout(to); res(v); }, rej: (e) => { clearTimeout(to); rej(e); } });
    try { ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params })); }
    catch (e) { pending.delete(id); clearTimeout(to); rej(e); }
  });
  ws.onclose = () => { for (const p of pending.values()) p.rej(new Error("接続が切れた")); pending.clear(); };
  await send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(() => {});
  const newPage = async ({ width = 1280, height = 800 } = {}) => {
    // ページごとに別の文脈（端末内の保存を共有しない。同時に開いても混ざらない）
    const { browserContextId } = await send("Target.createBrowserContext", { disposeOnDetach: true });
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const events = [];
    const f = (m) => { if (m.sessionId === sessionId) events.push(m); };
    listeners.add(f);
    const s = (m, p, limitMs) => send(m, p, sessionId, limitMs);
    for (const d of ["Page", "Runtime", "Network", "Log"]) await s(`${d}.enable`);
    // 確認の窓（alert・confirm など）が開いたら閉じる。開いたままだとページの評価が止まる
    listeners.add((m) => { if (m.sessionId === sessionId && m.method === "Page.javascriptDialogOpening") s("Page.handleJavaScriptDialog", { accept: false }).catch(() => {}); });
    await s("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    if (CPU_RATE > 1) await s("Emulation.setCPUThrottlingRate", { rate: CPU_RATE });
    return {
      events, send: s,
      // 画面を回る手順は 1 分を超えることがあるので、上限を渡せるようにする
      async eval(expr, limitMs) {
        const r = await s("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, limitMs);
        if (r.exceptionDetails) throw new Error("ページ内の評価に失敗");
        return r.result.value;
      },
      async navigate(url, timeoutMs = lim(30000)) {
        const n0 = events.length;
        await s("Page.navigate", { url });
        const t0 = Date.now();
        while (Date.now() - t0 < timeoutMs) {
          if (events.slice(n0).some((e) => e.method === "Page.loadEventFired")) return true;
          await sleep(50);
        }
        return false;
      },
      async close() {
        listeners.delete(f);
        try { await send("Target.closeTarget", { targetId }); } catch { /* 閉じ済み */ }
        try { await send("Target.disposeBrowserContext", { browserContextId }); } catch { /* 閉じ済み */ }
      },
    };
  };
  return {
    newPage,
    version: () => send("Browser.getVersion"),
    async close() {
      try { await send("Browser.close"); } catch { /* 終了済み */ }
      kill();
      try { ws.close(); } catch { /* 閉じ済み */ }
      await sleep(200);
      try { rmSync(profile, { recursive: true, force: true }); } catch { /* 残っても一時フォルダ */ }
    },
  };
};

// 127.0.0.1 の空きポートで、渡したファイルだけを返す（CSP のヘッダーは付けない）
export const serve = async (files) => {
  // ?data= の共有リンクは長い（印を入れると数百 KB）。既定の 16KB では読めないので広げる
  const srv = createServer({ maxHeaderSize: 8 * 1024 * 1024 }, (req, res) => {
    const p = (req.url || "").split("?")[0];
    if (Object.hasOwn(files, p)) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); res.end(files[p]); }
    else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return { origin: `http://127.0.0.1:${srv.address().port}`, close: () => new Promise((r) => srv.close(r)) };
};

/* ============================ ページの中の見張り ============================ */
// 読み込みの開始時に入れる（CDP の新文書の処理）。印の要素の作成・CSP 違反・印の文字を記録する
export const WATCH = `(() => {
  if (window.__sp) return;
  const sp = window.__sp = { made: [], texts: [], v: 0, vd: [] };
  document.addEventListener("securitypolicyviolation", (e) => { sp.v++; sp.vd.push(e.effectiveDirective || e.violatedDirective); }, true);
  const KEEP = /data-sp|&(amp|lt|gt|quot|#39);/;
  // script と style の中身は画面の文字ではない（http では少しずつ読み込まれるので、親で見分ける）
  const code = (n) => /^(SCRIPT|STYLE)$/.test(n.nodeName) || !!(n.parentNode && /^(SCRIPT|STYLE)$/.test(n.parentNode.nodeName));
  const keep = (s) => { if (typeof s === "string" && KEEP.test(s) && sp.texts.length < 20000) sp.texts.push(s); };
  // 足された要素の属性も残す（すぐ閉じる編集の行の値なども、崩れていれば見つかるように）
  const ATTRS = ["title", "aria-label", "value", "placeholder", "alt", "label"];
  const attrs = (n) => {
    if (!n || n.nodeType !== 1) return;
    for (const el of [n, ...n.querySelectorAll("*")]) for (const a of ATTRS) { const v = el.getAttribute(a); if (v) keep(v); }
  };
  const scan = (n) => {
    if (!n || n.nodeType !== 1) return;
    if (n.hasAttribute("data-sp")) sp.made.push(n.getAttribute("data-sp"));
    for (const x of n.querySelectorAll("[data-sp]")) sp.made.push(x.getAttribute("data-sp"));
  };
  new MutationObserver((recs) => {
    for (const r of recs) {
      if (r.type === "childList") for (const n of r.addedNodes) { scan(n); if (!code(n)) { keep(n.textContent); attrs(n); } }
      else if (r.type === "characterData") { if (!code(r.target)) keep(r.target.data); }
      else if (r.type === "attributes") { if (r.attributeName === "data-sp") scan(r.target); else keep(r.target.getAttribute(r.attributeName)); }
    }
  }).observe(document, { childList: true, subtree: true, characterData: true, attributes: true,
    attributeFilter: ["data-sp", "title", "aria-label", "value", "placeholder"] });
  const d = Object.getOwnPropertyDescriptor(Element.prototype, "innerHTML");
  Object.defineProperty(Element.prototype, "innerHTML", { configurable: true, enumerable: d.enumerable, get: d.get,
    set(v) { d.set.call(this, v); scan(this); } });
})();`;

// 終わったときに集める
const COLLECT = `(() => {
  const sp = window.__sp;
  if (!sp) return JSON.stringify({ watch: false });
  const vals = [];
  for (const el of document.querySelectorAll("input, textarea, select")) vals.push(el.value);
  for (const el of document.querySelectorAll("[title], [aria-label], [placeholder]"))
    for (const a of ["title", "aria-label", "placeholder"]) if (el.hasAttribute(a)) vals.push(el.getAttribute(a));
  let marked = 0;
  for (const el of document.querySelectorAll("body *")) {
    const cs = getComputedStyle(el);
    for (const p of ["color", "background-color", "border-top-color"]) if (/^rgb\\(3, 1, \\d+\\)$/.test(cs.getPropertyValue(p))) marked++;
    const st = el.getAttribute("style");
    if (st && st.includes("rgb(3, 1,")) marked++;
  }
  const A = globalThis.RPDX && RPDX.app;
  // 画面の文字（script と style の中身は除く）
  const shown = () => { const out = []; const w = document.createTreeWalker(document.body || document, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const p = n.parentElement; if (p && /^(SCRIPT|STYLE)$/.test(p.tagName)) continue; out.push(n.data); } return out.join(" "); };
  return JSON.stringify({ watch: true, made: [...new Set(sp.made.concat([...document.querySelectorAll("[data-sp]")].map((e) => e.getAttribute("data-sp"))))],
    text: sp.texts.join("\\n") + "\\n" + document.title + "\\n" + shown() + "\\n" + vals.join("\\n"),
    fatalText: ((document.getElementById("fatal") || {}).textContent || "").slice(0, 300),
    v: sp.v, vd: sp.vd.slice(0, 20), csp: window.__rpdxCsp, colors: marked,
    started: !!(A && A.match && A.renderer), fatal: !!document.getElementById("fatal"), title: document.title, href: location.href });
})()`;

// 1 回だけ違反させる（style 要素の追加）。数え方が生きていることを確かめる
const ONE_VIOLATION = `(() => { const s = document.createElement("style"); s.textContent = "#sp-none{}"; document.head.appendChild(s); s.remove(); return 1; })()`;
// 生の文字列を 1 回入れる（Trusted Types を強制した版では例外になる）
const RAW_ONCE = `(() => { try { document.createElement("div").innerHTML = "<b>sp</b>"; return "通った"; } catch (e) { return e && e.name || "例外"; } })()`;

// ページの中で見るもの（画面を順に開く）。どの画面も、開けなければ飛ばして続ける
export const TOUR = `(async () => {
  const $ = (s) => document.querySelector(s);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const miss = [];
  // 段ごとの所要と、待ちの所要（上限に対してどれだけ使ったか）を残す。上限は係数 __spSlack 倍
  const S = window.__spSlack || 1, T = (window.__spT ??= {}), W = (window.__spW ??= []);
  const step = async (name, fn, ms = 40) => { const t0 = Date.now(); try { await fn(); } catch (e) { miss.push(name); } await wait(ms); T[name] = Math.max(T[name] || 0, Date.now() - t0); };
  const until = async (fn, ms = 4000, label = "") => { const t0 = Date.now(), cap = ms * S; let ok = false; while (Date.now() - t0 < cap) { if (fn()) { ok = true; break; } await wait(80); } if (label) W.push([label, Date.now() - t0, cap, ok]); return ok; };
  const closeAll = () => document.querySelectorAll(".modal-back.open").forEach((m) => m.classList.remove("open"));
  // 時間軸を押して試合の途中へ移る（利用者のスクラブと同じ。保持者や心理の表示が出る時刻へ）
  await step("scrub", () => {
    const cv = $("#tlCanvas"), r = cv.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return;
    const o = { clientX: r.left + r.width * 0.3, clientY: r.top + r.height / 2, bubbles: true, pointerId: 1 };
    cv.dispatchEvent(new PointerEvent("pointerdown", o)); cv.dispatchEvent(new PointerEvent("pointerup", o));
  }, 300);
  await step("info", () => $("#btnInfo").click());
  await step("def", async () => { const b = $("#btnDefStruct"); if (b) { b.click(); await until(() => $("#defStructBox table")); } });
  await step("model", () => { closeAll(); $("#btnModel").click(); });
  closeAll();
  await step("hover", () => {
    const A = RPDX.app, E = RPDX.engine, cv = $("#tlCanvas"), r = cv.getBoundingClientRect(), t1 = E.playedRange(A.match).t1;
    if (!(r.width > 0 && r.height > 0)) return;          // 隠れている時間軸には触れない（利用者も触れない）
    const evs = E.eventsOf(A.match, A.scenario || E.actualScenario(A.match)).filter((e) => e.label).slice(0, 40);
    for (const t of [t1 * 0.3, ...evs.map((e) => e.t)])
      cv.dispatchEvent(new PointerEvent("pointermove", { clientX: r.left + (t / t1) * r.width, clientY: r.top + r.height / 2, bubbles: true }));
    cv.dispatchEvent(new PointerEvent("pointerleave"));
  });
  const tabs = [...document.querySelectorAll("#rosterTabs button")].length;
  for (let k = 0; k < tabs; k++) {
    await step("tab", () => document.querySelectorAll("#rosterTabs button")[k].click());
    // 選手の詳細は、各チームの先頭の数人だけ開く（名前は名簿の行に出ている。詳細の文は textContent）
    const rows = Math.min(window.__spAllRows ? 1e9 : 4, document.querySelectorAll("#plist .prow").length);
    for (let i = 0; i < rows; i++) await step("row", () => { const row = document.querySelectorAll("#plist .prow")[i]; if (row) row.click(); }, 10);
    await step("edit", () => { $("#inspEditBtn").click(); }, 60);
    await step("editoff", () => { const f = $("#inspEditForm"); if (f) f.style.display = "none"; });
    await step("redit", () => { const b = $("#plist .redit"); if (b) { b.click(); const c = $("#redCancel"); if (c) c.click(); } });
    await step("advise", () => $("#btnAdvise").click());
  }
  await step("close", () => $("#inspClose").click());
  return miss;
})()`;

// 全画面を回すページだけで追加する操作（実行率のため）
export const TOUR_ALL = `(async () => {
  const $ = (s) => document.querySelector(s);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const miss = [];
  // 段ごとの所要と、待ちの所要（上限に対してどれだけ使ったか）を残す。上限は係数 __spSlack 倍
  const S = window.__spSlack || 1, T = (window.__spT ??= {}), W = (window.__spW ??= []);
  const step = async (name, fn, ms = 60) => { const t0 = Date.now(); try { await fn(); } catch (e) { miss.push(name); } await wait(ms); T[name] = Math.max(T[name] || 0, Date.now() - t0); };
  const until = async (fn, ms = 6000, label = "") => { const t0 = Date.now(), cap = ms * S; let ok = false; while (Date.now() - t0 < cap) { if (fn()) { ok = true; break; } await wait(80); } if (label) W.push([label, Date.now() - t0, cap, ok]); return ok; };
  const rows = () => [...document.querySelectorAll("#plist .prow")];
  // 交代の検査の誤り（試合時間の外へ交代を入れる）
  await step("suberr", () => {
    const on = rows().find((r) => r.querySelector(".dot.on")); if (on) on.click();
    const off = rows().find((r) => r.querySelector(".dot.off")); if (off) off.click();
    $("#subMin").value = "200"; $("#subApply").click();
  });
  // 得点の記帳 → 結果 → 巻き返し案
  // 得点を記帳して点差を作る（同点になったら、もう 1 点）
  await step("shock", async () => {
    // 点差ができるまで、チームと分を変えて記帳する。断られた編集（誤りの知らせ）は待たずに失敗にする
    for (let i = 0; i < 4 && !$("#btnRecovery"); i++) {
      const sel = $("#shockTeam");
      if (sel && sel.options.length) sel.selectedIndex = i % sel.options.length;
      $("#shockMin").value = String(55 + i * 7);
      // 誤りの知らせは、同じ文なら回数の表示が変わり、多いときは古いものから消える。数ではなく、知らせの要素と文の変化で見分ける
      const errOf = () => new Map([...document.querySelectorAll("#toasts .toast")].filter((t) => t.querySelector(".k-error")).map((t) => [t, t.textContent]));
      const errs0 = errOf();
      $("#shockAdd").click();
      if ([...errOf()].some(([t, s]) => errs0.get(t) !== s)) throw new Error("rejected");
      const done = await until(() => $("#btnRecovery") || ($("#outcomeBody") && /–/.test($("#outcomeBody").textContent) && !/再計算中/.test($("#outcomeBody").textContent)), 30000, "outcome");
      if (!done) throw new Error("no outcome");
      await wait(200);
    }
  });
  // ボタンが出なければ、黙って進まずに失敗として残す
  await step("recovery", async () => {
    const b = $("#btnRecovery");
    if (!b) throw new Error("no button");
    b.click();
    if (!(await until(() => $("#recoveryBox") && $("#recoveryBox").childElementCount > 0, 30000, "recovery"))) throw new Error("no result");
  });
  await step("remove", () => { $("#removeMin").value = "41"; $("#removeAdd").click(); });
  // シナリオの書き出しの知らせ
  await step("export", () => { $("#btnCustom").click(); $("#bundleExport").click(); });
  // 断った保存（端末内）→ 書き出しの失敗 → 破棄
  await step("hold", async () => {
    localStorage.setItem("rpdx.scenario.v1", "{");
    $("#bundleRestore").click();
    await until(() => $("#bundleHold .btn"));
    const u = URL.createObjectURL;
    URL.createObjectURL = () => { throw new Error("sp"); };
    try { $("#bundleHold .btn").click(); } finally { URL.createObjectURL = u; }
    const d = $("#bundleHold .btn.danger"); if (d) d.click();
  });
  document.querySelectorAll(".modal-back.open").forEach((m) => m.classList.remove("open"));
  // ライブ → PK 戦（キッカー・GK・升目）→ 記録に残す → 記録の一覧
  await step("live", async () => { if (!document.body.classList.contains("live-on")) $("#btnLive").click(); await until(() => $("#liveBar") && $("#liveBar").style.display !== "none"); });
  await step("pk", async () => { if ($("#pkPanel").style.display !== "block") $("#livePk").click(); await until(() => $("#pkGrid .cell")); });
  await step("pkrec", () => { $("#pkGrid .cell").click(); $("#pkOk").click(); });
  await step("pkkeep", () => $("#pkKeep").click());
  await step("pkhist", () => { const h = $("#pkHist"); if (h.style.display !== "none") $("#pkHistory").click(); $("#pkHistory").click(); });
  return miss;
})()`;

/* ============================ 1 ページを回す ============================ */
// mode: { file|http の base URL、storage、coverage、alarm（手元だけ）}
// 戻り値は観察の結果（判定は呼び出し側）
export const runEntry = async (browser, { base, entry, plan, tour = true, tourAll = false, coverage = false, extraWatch = "", extraCollect = "", settleMs = 900 }) => {
  const page = await browser.newPage();
  let navs = 0;
  const loads = entry.loads(plan);
  const obs = { entry: entry.key, loads: [], miss: [], started: true, made: [], text: "", v: 0, log: 0, csp: 0, colors: 0, cspDefined: true, watch: true };
  try {
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH });
    if (extraWatch) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: extraWatch });
    if (coverage) {
      await page.send("Profiler.enable");
      await page.send("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
    }
    for (const [li, ld] of loads.entries()) {
      const url = base + "?play=0" + (ld.url || "");
      navs++;
      // 端末内の保存は、読み込みごとに入れ直す（file と http は別の場所。前の読み込みの保存も消す）
      let sid = null;
      if (ld.storage) sid = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source:
        `(() => { try { localStorage.clear(); const s = ${js(ld.storage)}; for (const k of Object.keys(s)) localStorage.setItem(k, s[k]); } catch (e) {} })();` })).identifier;
      const t0 = Date.now();
      const loaded = await page.navigate(url);
      if (sid) await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: sid });
      let ready = false;
      while (loaded && !ready && Date.now() - t0 < lim(20000)) {
        const st = await page.eval("document.getElementById('fatal') ? -1 : !!(globalThis.RPDX && RPDX.app && RPDX.app.match && document.getElementById('loading') && document.getElementById('loading').style.display === 'none')").catch(() => false);
        if (st === -1) break;
        ready = st === true;
        if (!ready) await sleep(100);
      }
      if (!ready) obs.started = false;
      obs.readyMs = Math.max(obs.readyMs || 0, Date.now() - t0);
      if (!loaded) obs.miss.push("load");
      // 手順が上限で切れたら、そのページはそこで打ち切って不合格にする（切れた手順と次の手順を重ねて走らせない）
      const cut = (e, name) => { if (e && e.message === TIMEOUT) { obs.timeout = name; throw e; } obs.miss.push(name); };
      for (const [ai, a] of (ld.acts || []).entries()) {
        if (a.startsWith("wait:")) await sleep(lim(+a.slice(5)));
        else await page.eval(a).catch((e) => cut(e, `act${ai}`));
      }
      // 画面を回るのは最後の読み込み（入口の確認を通る文書を渡したあと）だけ
      const tt0 = Date.now();
      if (li === loads.length - 1 && ready) {
        await page.eval(`window.__spSlack = ${SLACK}; window.__spAllRows = ${tourAll ? 1 : 0}`);
        // 全画面のページは名簿の詳細を全員分開くので、画面を回る手順の上限も長くする
        const tq0 = Date.now();
        if (tour) obs.miss.push(...(await page.eval(TOUR, lim(tourAll ? 480000 : 180000)).catch((e) => cut(e, "tour") || [])));
        const tq1 = Date.now();
        if (tourAll) obs.miss.push(...(await page.eval(TOUR_ALL, lim(240000)).catch((e) => cut(e, "tourAll") || [])));
        obs.tourMs = { tour: tq1 - tq0, tourAll: Date.now() - tq1, limTour: lim(tourAll ? 480000 : 180000), limTourAll: lim(240000) };
        const tw = JSON.parse(await page.eval("JSON.stringify({ T: window.__spT || {}, W: window.__spW || [] })"));
        obs.steps = tw.T; obs.waits = tw.W;
      }
      (obs.ms ??= []).push({ load: tt0 - t0, tour: Date.now() - tt0 });
      await sleep(lim(settleMs));
      obs.loads.push(JSON.parse(await page.eval(COLLECT).catch(() => JSON.stringify({ watch: false }))));
      if (extraCollect) (obs.extra ??= []).push(await page.eval(extraCollect).catch(() => null));
    }
    // 違反を 1 回だけ起こして、数え方が生きていることを確かめる（ここまでのログの数を先に取る）
    const secLog = () => page.events.filter((e) => e.method === "Log.entryAdded" && e.params.entry.source === "security");
    const logBefore = secLog().length;
    const last = obs.loads.at(-1) || {};
    await page.eval(ONE_VIOLATION).catch(() => {});
    await sleep(300);
    const after = JSON.parse(await page.eval(`JSON.stringify({ v: window.__sp ? window.__sp.v : null, csp: window.__rpdxCsp })`).catch(() => "{}"));
    obs.oneV = { v: (after.v ?? NaN) - (last.v ?? NaN), csp: (after.csp ?? NaN) - (last.csp ?? NaN), log: secLog().length - logBefore };
    obs.raw = await page.eval(RAW_ONCE).catch(() => "評価できない");
    if (coverage) {
      obs.coverage = (await page.send("Profiler.takePreciseCoverage")).result;
      await page.send("Debugger.enable");
      obs.scripts = [];
      for (const e of page.events) if (e.method === "Debugger.scriptParsed" && e.params.length > 100000) {
        const src = (await page.send("Debugger.getScriptSource", { scriptId: e.params.scriptId })).scriptSource;
        if (src.includes("/* ===== app/ui.mjs ===== */")) obs.scripts.push({ id: e.params.scriptId, src });
      }
    }
    obs.log = logBefore;
    obs.logTexts = secLog().slice(0, logBefore).map((e) => e.params.entry.text.slice(0, 160)).slice(0, 5);
    // ログのセキュリティ項目・画面の移動・通信
    const mainNav = page.events.filter((e) => e.method === "Page.frameNavigated" && !e.params.frame.parentId).length;
    obs.nav = Math.max(0, mainNav - navs) + page.events.filter((e) => e.method === "Page.navigatedWithinDocument" || e.method === "Page.windowOpen").length;
    const own = new URL(base);
    const isOwnDoc = (e) => { try { const u = new URL(e.params.request.url); return e.params.type === "Document" && u.origin === own.origin && u.pathname === own.pathname; } catch { return false; } };
    obs.net = page.events.filter((e) => e.method === "Network.requestWillBeSent")
      .filter((e) => !/^(file|blob|data):/.test(e.params.request.url) && !isOwnDoc(e)).length;
    obs.netUrls = page.events.filter((e) => e.method === "Network.requestWillBeSent").map((e) => e.params.request.url.slice(0, 80))
      .filter((u) => !/^(file|blob|data):/.test(u));
  } catch (e) {
    if (!obs.timeout) obs.timeout = "page";
    obs.oneV ??= { v: NaN, csp: NaN, log: NaN };
  } finally { await page.close(); }
  // 読み込みごとの結果をまとめる
  for (const c of obs.loads) {
    if (!c.watch) { obs.watch = false; continue; }
    obs.made.push(...c.made);
    obs.text += c.text + "\n";
    obs.v += c.v; obs.colors += c.colors;
    if (c.csp === undefined) obs.cspDefined = false; else obs.csp += c.csp;
    if (!c.started) obs.started = false;
    if (c.fatal) obs.fatal = (obs.fatal || 0) + 1;
  }
  obs.made = [...new Set(obs.made)];
  return obs;
};

// 印の文字の見え方: 番号ごとに、入れた文字がそのまま出ているか
export const textCheck = (obs, plan) => {
  const seen = new Set();
  for (const m of obs.text.matchAll(/data-sp="?(\d+)/g)) seen.add(m[1]);
  let full = 0;
  const broken = [];
  for (const id of seen) {
    const it = plan.ids[id];
    if (!it) continue;
    if (obs.text.includes(it.text)) full++; else broken.push(id);
  }
  const entities = (obs.text.match(/&(amp|lt|gt|quot|#39);/g) || []).length;
  const around = [...obs.text.matchAll(/&(amp|lt|gt|quot|#39);/g)].slice(0, 3).map((m) => obs.text.slice(Math.max(0, m.index - 40), m.index + 20));
  return { seen: seen.size, full, broken, entities, around };
};

/* ============================ 画面へ書く所の実行率 ============================ */
// ソースのうちコードの位置（注釈・文字列・正規表現の外）を印にする
export const codeMask = (src) => {
  const mask = new Uint8Array(src.length);
  const stack = [];          // テンプレートの ${ の深さ
  let i = 0, depth = 0, prev = "";
  const regexOk = () => !prev || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || /\b(return|typeof|case|do|else|in|of|new|delete|void|throw)$/.test(prev);
  const mode = { v: "code" };
  while (i < src.length) {
    const c = src[i], d = src[i + 1];
    if (mode.v === "code") {
      if (c === "/" && d === "/") { const e = src.indexOf("\n", i); i = e < 0 ? src.length : e; continue; }
      if (c === "/" && d === "*") { const e = src.indexOf("*/", i + 2); i = e < 0 ? src.length : e + 2; continue; }
      if (c === '"' || c === "'") { const q = c; i++; while (i < src.length && src[i] !== q) { if (src[i] === "\\") i++; i++; } i++; prev = "x"; continue; }
      if (c === "`") { mode.v = "tpl"; i++; continue; }
      if (c === "/" && regexOk()) {
        i++; let cls = false;
        while (i < src.length) { const ch = src[i]; if (ch === "\\") { i += 2; continue; } if (ch === "[") cls = true; else if (ch === "]") cls = false; else if (ch === "/" && !cls) break; else if (ch === "\n") break; i++; }
        i++; while (/[a-z]/i.test(src[i] || "")) i++; prev = "x"; continue;
      }
      if (c === "{") depth++;
      if (c === "}") {
        if (stack.length && stack.at(-1) === depth) { stack.pop(); mode.v = "tpl"; i++; continue; }
        depth--;
      }
      mask[i] = 1;
      if (!/\s/.test(c)) prev = /[A-Za-z0-9_$]/.test(c) ? (/[A-Za-z0-9_$]/.test(prev.slice(-1)) ? prev + c : c) : c;
      i++;
    } else {                                   // テンプレートの文字の部分
      if (c === "\\") { i += 2; continue; }
      if (c === "`") { mode.v = "code"; i++; prev = "x"; continue; }
      if (c === "$" && d === "{") { stack.push(depth); mode.v = "code"; i += 2; prev = "("; continue; }
      i++;
    }
  }
  return mask;
};

// 画面へ書く呼び出し（putMarkup / putText / putStyle）の位置と、最後の引数の名前
export const writeCalls = (src, from = 0) => {
  const mask = codeMask(src);
  const out = [];
  const re = /\bput(Markup|Text|Style)\s*\(/g;
  re.lastIndex = from;
  let m;
  while ((m = re.exec(src))) {
    if (!mask[m.index]) continue;
    const open = m.index + m[0].length - 1;
    let dep = 0, end = -1, lastComma = -1;
    for (let j = open; j < src.length; j++) {
      if (!mask[j]) continue;
      const c = src[j];
      if (c === "(" || c === "[" || c === "{") dep++;
      else if (c === ")" || c === "]" || c === "}") { dep--; if (dep === 0) { end = j; break; } }
      else if (c === "," && dep === 1) lastComma = j;
    }
    const lit = end > 0 && lastComma > 0 ? src.slice(lastComma + 1, end).trim().match(/^"([a-z0-9]+)"$/) : null;
    out.push({ kind: { Markup: "markup", Text: "text", Style: "style" }[m[1]], at: m.index, name: lit ? lit[1] : null });
  }
  return out;
};

// ブロック単位の実行回数: その位置を含む一番内側の範囲の回数
const countAt = (fns, off) => {
  let best = null;
  for (const f of fns) for (const r of f.ranges)
    if (r.startOffset <= off && off < r.endOffset && (!best || r.endOffset - r.startOffset < best.endOffset - best.startOffset)) best = r;
  return best ? best.count : 0;
};

// A2 のページ全体で数える。合格は例外を除いて 100%
export const coverageOf = (pages) => {
  const per = Object.fromEntries(Object.keys(WRITE_SITES).map((k) => [k, 0]));
  let ok = true, measured = 0;
  const problems = [];
  for (const p of pages) {
    if (!p.coverage || !p.scripts || p.scripts.length !== 1) { ok = false; problems.push("計測できない"); continue; }
    const { id, src } = p.scripts[0];
    const from = src.indexOf("/* ===== app/ui.mjs ===== */");
    const calls = writeCalls(src, from);
    const fns = (p.coverage.find((s) => s.scriptId === id) || {}).functions;
    if (!fns) { ok = false; problems.push("計測できない"); continue; }
    measured++;
    for (const name of Object.keys(WRITE_SITES)) {
      const c = calls.filter((x) => x.name === name);
      if (c.length !== 1 || c[0].kind !== WRITE_SITES[name]) { ok = false; problems.push("位置が決まらない:" + name); continue; }
      per[name] += countAt(fns, c[0].at);
    }
    const unknown = calls.filter((x) => !x.name || !Object.hasOwn(WRITE_SITES, x.name));
    if (unknown.length) { ok = false; problems.push("一覧に無い呼び出し"); }
  }
  const need = Object.keys(WRITE_SITES).filter((k) => !Object.hasOwn(COVERAGE_EXCEPTIONS, k));
  const hit = need.filter((k) => per[k] > 0);
  return { ok: ok && measured > 0 && hit.length === need.length, hit: hit.length, need: need.length, per,
    missing: need.filter((k) => per[k] <= 0), problems: [...new Set(problems)] };
};

/* ============================ 判定 ============================ */
// 構成 A・A2: 起動は有、印の要素 0、違反 0（数えられること）、画面の移動 0、外への通信 0、
// 色は出口の値（印の色 0）、印の文字がそのまま見える、わざと 1 回の違反を数えられる
export const judgeA = (obs, plan, entry, { tt = false, all = false } = {}) => {
  const t = textCheck(obs, plan);
  const why = [];
  if (obs.timeout) why.push("途中で打ち切り");
  if (obs.miss.length) why.push("手順の失敗");
  if (!obs.watch) why.push("見張りが入っていない");
  if (!obs.started) why.push("起動していない");
  if (obs.fatal) why.push("実行時エラー");
  if (obs.made.length) why.push("印の要素");
  if (obs.v || obs.log || obs.csp) why.push("違反");
  if (!obs.cspDefined) why.push("製品の数えが無い");
  if (!(obs.oneV.v === 1 && obs.oneV.csp === 1 && obs.oneV.log >= 1)) why.push("違反を数えられない");
  if (obs.nav) why.push("画面の移動");
  if (obs.net) why.push("通信");
  if (obs.colors) why.push("色");
  if (entry.shows && t.full === 0) why.push("印の文字が見えない");
  if (t.full < (all && entry.seenAll != null ? entry.seenAll : entry.seen)) why.push("見えた印が少ない");
  if (t.broken.length || t.entities) why.push("印の文字が崩れた");
  if (tt && obs.raw !== "TypeError") why.push("生の文字列が通った");
  return { ok: why.length === 0, why, text: t };
};
// 対照（出口を素通し）: 印の要素が作られる
export const judgeControl = (obs) => ({ ok: obs.watch && obs.started && obs.made.length > 0, why: obs.made.length ? [] : ["印の要素が作られない"] });

/* ============================ 普通の名前 ============================ */
// 文字として正しく扱われるべき普通の名前。どれも入口の確認を通る（制御文字を含まない・100 文字まで）
export const NAMES = ["O'Neil", "A&B", 'He said "x"', "<b>", "日本語の名前", "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}",
  "\u2764\uFE0F", "\u{1F1EF}\u{1F1F5}", "e\u0301", "\u0645\u062D\u0645\u062F"];
const LIVE_NAMES = ["県立南高校", "北高校"];

// 書き出し（Blob で落とす）の中身を、ページの中で写し取る（計算役の Blob は除く）
const CAPTURE = `(() => { if (window.__spBlobs) return 1; window.__spBlobs = []; const u0 = URL.createObjectURL;
  URL.createObjectURL = function (b) { if (b instanceof Blob && b.type !== "text/javascript") b.text().then((t) => window.__spBlobs.push(t)); return u0.call(URL, b); };
  return 1; })()`;
const lastBlob = `(window.__spBlobs || []).at(-1) ?? null`;
const shownText = `(() => { const out = []; const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { if (!/^(SCRIPT|STYLE)$/.test(n.parentElement.tagName)) out.push(n.data); }
  for (const el of document.querySelectorAll("input, textarea")) out.push(el.value);
  return out.join("\\n"); })()`;

export const nameSamples = (smp) => {
  const R = RPDX, G = R.generic, E = R.engine, SCN = R.scenlib;
  const c = clone(smp.cfg);
  [c.home.name, c.home.nameEn, c.away.name, c.away.nameEn] = [NAMES[1], NAMES[2], NAMES[0], NAMES[3]];
  c.competition = NAMES[4] + " " + NAMES[3];
  c.home.squad.forEach((p, i) => { const n = NAMES[i % NAMES.length]; p.ja = n; p.name = n; p.label = n; });
  const limit = (k) => { const x = clone(c); x.home.squad[11].ja = "\u{1F600}".repeat(k); return x; };
  // 同じ試合 ID になる候補（テンプレートの種のまま、陣形だけ変える）。編集フレームの点は空（位置はエンジンが出す）
  dropCaches();
  const tpl = G.templateMatch();
  const base = JSON.parse(SCN.serializeBundle(tpl, E.actualScenario(tpl), null)).customMatch;
  const same = clone(base);
  same.home.formation = "442"; same.away.formation = "343"; delete same.home.xi; delete same.away.xi;
  const frame = { v: 1, t: 1500, p: [], b: null, r: [] };
  const noGk = clone(same); for (const p of noGk.home.squad) p.pos = "MF";
  const badColor = clone(same); badColor.home.color = "red";
  const bundleOf = (cm) => ({ v: 1, kind: "rpdx-bundle", match: "custom-" + cm.seed, label: "", overrides: {}, customMatch: cm, frame });
  // 端末内の保存の見本（整形の空白も 1 バイトも変えずに残ることを見る）
  const okShootout = smp.pkStore[0];
  const mixed = `[\n  ${JSON.stringify(okShootout)},\n  {"kind": "rpdx-shootout", "kicks": [{"team": "TMA", "cell": 42, "scored": true}]}\n]\n`;
  const badLive = `{\n  "v": 1, "kind": "rpdx-bundle",\n  "live": { "cfg": { "home": { "code": "A", "color": "red" } } }\n}\n`;
  dropCaches();
  const liveOf = typeof smp.liveSaved === "string" ? JSON.parse(smp.liveSaved).live : smp.liveSaved.live;
  return { cfg: c, limit100: limit(100), limit101: limit(101), same: bundleOf(same), noGk: bundleOf(noGk), badColor: bundleOf(badColor),
    sameLive: { ...bundleOf(same), live: liveOf },
    mixed, notArray: `{"x": 1}\n`, badLive };
};

const waitReady = async (page, ms = lim(20000)) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    if (await page.eval("!!(globalThis.RPDX && RPDX.app && RPDX.app.match && document.getElementById('loading').style.display === 'none')").catch(() => false)) return true;
    await sleep(100);
  }
  return false;
};
const go = async (page, url) => { await page.navigate(url); return waitReady(page); };
// 画面を回る手順の戻り値（失敗した段の名前の一覧）を、手順の失敗の形にする。一覧が返らなければ全体の失敗
export const tourMiss = (r) => (Array.isArray(r) ? r.map((n) => "tour:" + n) : ["tour"]);
// 手順の失敗は握りつぶさず、ページの miss に積む（名前の合否に入る）
const evs = async (page, list) => {
  for (const a of list) {
    if (a.startsWith("wait:")) await sleep(lim(+a.slice(5)));
    else await page.eval(a).catch(() => (page.miss ||= []).push(a.replace(/\s+/g, " ").slice(0, 60)));
  }
};
// 断ったあと控えを消し直す所を通す（自然な文書では、解析のあとで断られるものが無いため）。解析の関数を 1 回だけ
// 「元の解析を最後まで行ってから例外」にする。呼ばれた回数を数え、呼ばれたら元へ戻る
const LATE_ON = `(() => { const S = RPDX.scenlib, f = S.parseBundle; window.__spPb = f; window.__spPbN = 0;
  S.parseBundle = function (...a) { window.__spPbN++; S.parseBundle = f; f.apply(this, a); throw new Error("試験"); }; return 1; })()`;
// 起動時の読み込みの前に入れる形（部品が組み立てられた時点で、解析の関数を同じように差し替える）
const LATE_BOOT = `(() => { window.__spPbN = 0;
  const onS = (S) => { Object.defineProperty(S, "parseBundle", { configurable: true, enumerable: true, get: () => undefined, set: (f) => {
    window.__spPb = f;
    Object.defineProperty(S, "parseBundle", { configurable: true, enumerable: true, writable: true,
      value: function (...a) { window.__spPbN++; S.parseBundle = f; f.apply(this, a); throw new Error("試験"); } }); } }); };
  const onR = (R) => { let S; Object.defineProperty(R, "scenlib", { configurable: true, enumerable: true, get: () => S, set: (v) => { S = v; onS(v); } }); };
  let R0; Object.defineProperty(window, "RPDX", { configurable: true, get: () => R0,
    set: (v) => { Object.defineProperty(window, "RPDX", { configurable: true, enumerable: true, writable: true, value: v }); onR(v); } });
})();`;
const LATE_USED = `window.__spPbN === 1 && RPDX.scenlib.parseBundle === window.__spPb`;
const LATE_OFF = `(() => { if (window.__spPb) RPDX.scenlib.parseBundle = window.__spPb; return 1; })()`;
// 控えに候補の値が残っていない: テンプレートの試合（候補と同じ試合 ID）の結果が、控えを全部消して計算し直した値と同じ
const NO_STALE = `(() => { const G = RPDX.generic, E = RPDX.engine, m = G.templateMatch(), sc = E.actualScenario(m);
  const pos = (st) => st.players.filter((q) => q.onPitch).map((q) => q.team + q.no + ":" + q.x.toFixed(3) + "," + q.y.toFixed(3)).join(";");
  const snap = () => pos(E.stateAt(m, sc, 1500)) + "|" + pos(E.editFrameAt(m, sc, 1500));
  const a = snap();
  for (const k of Object.keys(RPDX)) { const x = RPDX[k]; if (x && x !== RPDX.app && typeof x.clearCaches === "function") x.clearCaches(); }
  return a === snap(); })()`;

// 4 ページ。どれも製品そのまま（dist）を file で開く。戻り値は確かめた項目ごとの真偽
export const runNames = async (browser, { base, smp }) => {
  const ns = nameSamples(smp);
  const out = {};
  // 端末内の保存は同じ file の出どころで共有される。ページごとに空にしてから始める
  const page = async (fn) => {
    const p = await browser.newPage();
    p.miss = [];
    try { await go(p, base + "?play=0"); await p.eval("localStorage.clear(), 1"); const r = await fn(p); r.miss = p.miss; return r; } finally { await p.close(); }
  };
  const LIVE = LS.live, PK = LS.pk;
  const jobs = [];
  // N1: 表示・往復・3 回の編集・上限
  jobs.push(["n1", () => page(async (p) => {
    const r = { started: await go(p, base + "?play=0") };
    await evs(p, [click("#btnCustom"), ...paste(ns.cfg), "wait:300"]);
    r.loaded = await p.eval(`(() => { const T = RPDX.app.match.teams; const want = ${js(ns.cfg)};
      return document.querySelector("#customErr").textContent === "" && T.TMA.name === want.home.name && T.TMA.nameEn === want.home.nameEn
        && T.TMB.name === want.away.name && T.TMB.nameEn === want.away.nameEn
        && want.home.squad.every((q) => { const p = T.TMA.squad.find((x) => x.no === q.no); return p && p.ja === q.ja && p.name === q.name; }); })()`).catch(() => false);
    await evs(p, [closeModals]);
    await p.eval(`window.__spSlack = ${SLACK}; 1`).catch(() => p.miss.push("slack"));
    p.miss.push(...tourMiss(await p.eval(TOUR, lim(180000)).catch(() => null)));
    const text = await p.eval(shownText).catch(() => "");
    r.shown = NAMES.every((n) => text.includes(n));
    r.noEntity = !/&(amp|lt|gt|quot|#39);/.test(text);
    await evs(p, [CAPTURE, click("#btnCustom"), click("#bundleExport"), "wait:300", closeModals]);
    const ex = JSON.parse((await p.eval(lastBlob).catch(() => null)) || "null");
    r.exported = !!ex && !!ex.customMatch && ex.customMatch.home.name === ns.cfg.home.name && ex.customMatch.away.name === ns.cfg.away.name
      && ns.cfg.home.squad.every((q) => { const s = ex.customMatch.home.squad.find((x) => x.no === q.no); return s && s.ja === q.ja && s.name === q.name; });
    // 名簿の ✎ で、入っている名前を読み取ってそのまま保存する。3 回くり返しても同じ
    r.edit3 = await p.eval(`(async () => { const wait = (ms) => new Promise((f) => setTimeout(f, ms));
      const A = RPDX.app; A.rosterTab = "TMA"; document.querySelectorAll("#rosterTabs button")[0].click(); await wait(100);
      const want = ${js(ns.cfg.home.squad.slice(0, NAMES.length).map((q) => ({ no: q.no, ja: q.ja })))};
      for (const w of want) for (let k = 0; k < 3; k++) {
        const row = document.querySelector('#plist .prow[data-no="' + w.no + '"]'); if (!row) return false;
        row.querySelector(".redit").click(); await wait(30);
        const v = document.querySelector("#redName").value; if (v !== w.ja) return false;
        document.querySelector("#redSave").click(); await wait(60);
      }
      return want.every((w) => A.match.teams.TMA.squad.find((x) => x.no === w.no).ja === w.ja); })()`).catch(() => false);
    // 上限ちょうど（絵文字 100）は通り、+1 は断る（いまの試合は残る）
    await evs(p, [click("#btnCustom"), ...paste(ns.limit100), "wait:300"]);
    const hundred = "\u{1F600}".repeat(100);
    r.limit = await p.eval(`document.querySelector("#customErr").textContent === "" && RPDX.app.match.teams.TMA.squad.some((x) => x.ja === ${js(hundred)})`).catch(() => false);
    await evs(p, [...paste(ns.limit101), "wait:300"]);
    r.limit1 = await p.eval(`document.querySelector("#customErr").textContent !== "" && RPDX.app.match.teams.TMA.squad.some((x) => x.ja === ${js(hundred)})`).catch(() => false);
    return r;
  })]);
  // N2: ライブで日本語の名前に変えて往復する。断った自動保存は、選ぶまで入力できず、消えず、そのまま書き出せる
  jobs.push(["n2", () => page(async (p) => {
    const url = base + "?play=0";
    const r = { started: await go(p, url) };
    await evs(p, [`localStorage.clear(), 1`, enterLive, "wait:300",
      `(() => { document.querySelector("#liveHomeName").value = ${js(LIVE_NAMES[0])}; document.querySelector("#liveAwayName").value = ${js(LIVE_NAMES[1])}; return 1; })()`,
      click("#liveNameApply"), "wait:300", click("#liveStart"), "wait:200", click("#liveTeams button"), click("#liveEvents button"), "wait:300"]);
    const saved = JSON.parse((await p.eval(`localStorage.getItem(${js(LIVE)})`).catch(() => null)) || "null");
    r.saved = !!saved && !!saved.live && saved.live.cfg.home.name === LIVE_NAMES[0] && saved.live.cfg.away.name === LIVE_NAMES[1] && saved.live.events.length >= 1;
    await go(p, url);
    await evs(p, [enterLive, "wait:300", click("#liveResume"), "wait:500"]);
    r.resumed = await p.eval(`(() => { const T = RPDX.app.match.teams; const n = Object.values(T).map((t) => t.name); return n.includes(${js(LIVE_NAMES[0])}) && n.includes(${js(LIVE_NAMES[1])}); })()`).catch(() => false);
    // 陽性の対照: 止めていないときは、下の innerKept と同じ押し方で開始の処理に届き、保存が変わる
    const press = `(() => { const b = document.querySelector("#liveStart"); b.disabled = false; b.click(); return 1; })()`;
    const s0 = await p.eval(`localStorage.getItem(${js(LIVE)})`).catch(() => null);
    await evs(p, [press, "wait:300"]);
    const s1 = await p.eval(`localStorage.getItem(${js(LIVE)})`).catch(() => null);
    r.innerReach = !!s0 && !!s1 && s1 !== s0;
    // ライブの再開で、候補を解析したあとに断ったとき: 断った保存を止めて選ばせ、控えに候補の値が残らない
    await evs(p, [`(() => { localStorage.setItem(${js(LIVE)}, ${js(JSON.stringify(ns.sameLive))}); return 1; })()`]);
    await go(p, url);
    await evs(p, [enterLive, "wait:300", LATE_ON, click("#liveResume"), "wait:500"]);
    r.liveUsed = await p.eval(LATE_USED).catch(() => false);
    r.liveLate = await p.eval(`(() => { const h = document.querySelector("#liveHold"); return !!h && h.style.display !== "none"; })()`).catch(() => false)
      && await p.eval(NO_STALE).catch(() => false);
    await evs(p, [LATE_OFF]);
    await evs(p, [`(() => { localStorage.setItem(${js(LIVE)}, ${js(ns.badLive)}); return 1; })()`]);
    await go(p, url);
    await evs(p, [enterLive, "wait:300"]);
    r.held = await p.eval(`(() => { const h = document.querySelector("#liveHold"); const ev = [...document.querySelectorAll("#liveEvents button, #liveTeams button")];
      return !!h && h.style.display !== "none" && document.querySelector("#liveStart").disabled && ev.length > 0 && ev.every((b) => b.disabled)
        && /停止中/.test(document.querySelector("#liveState").textContent); })()`).catch(() => false);
    await evs(p, [click("#liveStart"), click("#liveTeams button"), click("#liveEvents button"), "wait:300"]);
    r.kept = (await p.eval(`localStorage.getItem(${js(LIVE)})`).catch(() => null)) === ns.badLive;
    // 内側の止め: 押せないボタンを試験の側で押せるようにして押しても、断った保存は書き換わらない（届くことは上の innerReach で見た）
    await evs(p, [press, "wait:300"]);
    r.innerKept = (await p.eval(`localStorage.getItem(${js(LIVE)})`).catch(() => null)) === ns.badLive;
    await go(p, url);
    r.keptReload = (await p.eval(`localStorage.getItem(${js(LIVE)})`).catch(() => null)) === ns.badLive;
    await evs(p, [CAPTURE, enterLive, "wait:300", `(() => { document.querySelector("#liveHold .btn").click(); return 1; })()`, "wait:300"]);
    r.exportSame = (await p.eval(lastBlob).catch(() => null)) === ns.badLive;
    return r;
  })]);
  // N3: PK の蓄積。合わない記録があっても、足したあと元の文字が 1 バイトも変わらない。配列でない値は上書きしない
  jobs.push(["n3", () => page(async (p) => {
    const url = base + "?play=0";
    const r = { started: await go(p, url) };
    const rec = [enterLive, "wait:300", openPk, "wait:300", click("#pkGrid .cell"), click("#pkOk"), "wait:100", click("#pkKeep"), "wait:200"];
    await evs(p, [`(() => { localStorage.setItem(${js(PK)}, ${js(ns.mixed)}); return 1; })()`, ...rec]);
    const after = await p.eval(`localStorage.getItem(${js(PK)})`).catch(() => null);
    const cut = ns.mixed.lastIndexOf("]");
    r.mixedKept = typeof after === "string" && after.startsWith(ns.mixed.slice(0, cut)) && after.endsWith(ns.mixed.slice(cut))
      && (() => { try { return JSON.parse(after).length === 3; } catch { return false; } })();
    await evs(p, [`(() => { localStorage.setItem(${js(PK)}, ${js(ns.notArray)}); return 1; })()`]);
    await go(p, url);
    await evs(p, [CAPTURE, ...rec]);
    r.notArrayHeld = await p.eval(`(() => { const h = document.querySelector("#pkHold"); return !!h && h.style.display !== "none" && document.querySelector("#pkKeep").disabled; })()`).catch(() => false);
    r.notArrayKept = (await p.eval(`localStorage.getItem(${js(PK)})`).catch(() => null)) === ns.notArray;
    await evs(p, [`(() => { document.querySelector("#pkHold .btn").click(); return 1; })()`, "wait:300"]);
    r.exportSame = (await p.eval(lastBlob).catch(() => null)) === ns.notArray;
    return r;
  })]);
  // N4: 断ったあと、いまの試合のシナリオ・時刻・選択が残り、解析の結果が候補の古い値にならない。
  //     候補を解析したあとで断ったとき（控えに候補の値が入ったあと）も同じ。形も規則も通る文書には、解析のあとで断られるものが無いので、
  //     解析の関数を 1 回だけ「解析してから例外」にして起こす（LATE_ON）。取り込みと、起動時の ?data= の 2 つで行う（ライブの再開は N2）。
  //     通した候補（同じ試合 ID）の解析も、前の試合の古い値にならない
  jobs.push(["n4", () => page(async (p) => {
    const r = { started: await go(p, base + "?play=0&t=1500") };
    const pos = `((st) => st.players.filter((q) => q.onPitch).map((q) => q.team + q.no + ":" + q.x.toFixed(3) + "," + q.y.toFixed(3)).join(";"))`;
    const snap = `(() => { const A = RPDX.app, E = RPDX.engine; return JSON.stringify({ t: A.t, sel: A.selected && A.selected.team + ":" + A.selected.no,
      sc: A.scenario === window.__spSc, label: A.scenario && A.scenario.label,
      act: ${pos}(E.stateAt(A.match, E.actualScenario(A.match), 1500)), what: ${pos}(E.stateAt(A.match, A.scenario || E.actualScenario(A.match), 1500)),
      frame: ${pos}(E.editFrameAt(A.match, E.actualScenario(A.match), 1500)) }); })()`;
    await evs(p, [`(() => { document.querySelector("#plist .prow").click(); return 1; })()`, "wait:100", click("#shockAdd"), "wait:1500",
      `(() => { window.__spSc = RPDX.app.scenario; return 1; })()`]);
    const before = await p.eval(snap).catch(() => "x");
    const reject = async (doc, name) => {
      await evs(p, [click("#btnCustom"), fileInto("#bundleFile", JSON.stringify(doc), name), "wait:600"]);
      const err = await p.eval(`document.querySelector("#bundleMsg").classList.contains("err")`).catch(() => false);
      const now = await p.eval(snap).catch(() => "y");
      return err && now === before && JSON.parse(before).sc === true;
    };
    r.shapeNg = await reject(ns.badColor, "a.json");
    r.checkNg = await reject(ns.noGk, "b.json");
    await evs(p, [LATE_ON]);
    r.lateNg = await reject(ns.same, "d.json");
    r.lateUsed = await p.eval(LATE_USED).catch(() => false);   // 1 回だけ呼ばれて、元へ戻った
    await evs(p, [LATE_OFF]);
    // 通した候補: 編集フレームは、控えを消して計算し直した値と同じ
    await evs(p, [click("#btnCustom"), fileInto("#bundleFile", JSON.stringify(ns.same), "c.json"), "wait:800", closeModals]);
    r.fresh = await p.eval(`(() => { const A = RPDX.app, E = RPDX.engine; if (!A.editFrame) return false;
      const got = ${pos}(A.editFrame); E.clearCaches(); RPDX.danger.clearCaches(); RPDX.psy.clearCaches(); RPDX.physio.clearCaches();
      return got === ${pos}(E.editFrameAt(A.match, A.scenario || E.actualScenario(A.match), A.editFrame.t)); })()`).catch(() => false);
    // 起動時の ?data= で、候補を解析したあとに断ったとき、控えに候補の値が残らない（読み込む前に同じ差し替えを入れる）
    await evs(p, ["localStorage.clear(), 1"]);   // 端末内の保存から先に読み込まれないように
    const hook = await p.send("Page.addScriptToEvaluateOnNewDocument", { source: LATE_BOOT }).catch(() => null);
    r.bootStarted = !!hook && await go(p, base + "?play=0&t=1500&data=" + encodeURIComponent(JSON.stringify(ns.same)));
    r.bootUsed = await p.eval(LATE_USED).catch(() => false);
    r.bootLate = await p.eval(NO_STALE).catch(() => false);
    if (hook) await p.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: hook.identifier }).catch(() => 0);
    return r;
  })]);
  const res = await pool(jobs.map(([k, f]) => async () => [k, await f()]), jobs.length > 1 ? 2 : 1);
  for (const [k, r] of res) out[k] = r;
  return out;
};
// 名前の合否: 手順の失敗の記録（miss）があって空で、ほかの項目がすべて真
export const judgeNames = (res) => Object.values(res).map((r) => Array.isArray(r.miss) && r.miss.length === 0
  && Object.entries(r).every(([k, v]) => k === "miss" || v === true));

/* ============================ 計算役 ============================ */
// 頼みの中身のうち、残すのは試合・見方だけ（仮定の中身は読み直さない。比べる線は、画面が持っている仮定から出す）
const WORKER_WATCH = `(() => {
  const w = window.__spw = { made: 0, ok: 0, err: 0, warn: 0, wsrc: 0, req: {}, res: {}, lat: [] };
  document.addEventListener("securitypolicyviolation", (e) => { if ((e.effectiveDirective || e.violatedDirective) === "worker-src") w.wsrc++; }, true);
  const cw = console.warn;
  console.warn = function (...a) { if (/worker|フォールバック/i.test(a.map(String).join(" "))) w.warn++; return cw.apply(this, a); };
  const W0 = window.Worker;
  if (!W0) return;
  window.Worker = function (u, o) {
    const x = new W0(u, o); w.made++;
    const pm = x.postMessage.bind(x);
    x.postMessage = (m) => { if (m && m.id != null) w.req[m.id] = { m: { matchId: m.matchId, opts: m.opts, geomOnly: m.geomOnly }, at: performance.now() }; return pm(m); };
    x.addEventListener("message", (e) => {
      const d = e.data || {}, q = w.req[d.id];
      if (q) w.lat.push(Math.round(performance.now() - q.at));
      if (d.pts) { w.ok++; w.res[d.id] = JSON.stringify(d.pts); } else w.err++;
    });
    x.addEventListener("error", () => { w.err++; });
    return x;
  };
})();`;

// 仮定を変える操作（#243）。画面のボタンだけで行い、http と file:// で同じ順に押す。引きずらない（座標がぶれない）
const SLIDERS_MIN = `(() => { const rs = [...document.querySelectorAll("#inspEditForm input[type=range]")]; if (!rs.length) throw new Error("no element");
  for (const r of rs) { r.value = r.min; r.dispatchEvent(new Event("input", { bubbles: true })); } return rs.length; })()`;
const WORKER_OPS = [
  { op: "score", acts: [click("#shockAdd")] },
  // 名簿の 1 番上は GK（線に効く能力が少ない）なので、2 番目
  { op: "attr", has: "attrOverrides", acts: [click("#plist .prow:nth-child(2)"), click("#inspEditBtn"), SLIDERS_MIN, click("#edApply")] },
  { op: "move", has: "editAnchors", acts: [click("#btnEdit"), click("#editMirror"), click("#editReplay")] },
];
const WORKER_STATE = `(() => { const A = globalThis.RPDX && RPDX.app; if (!A || !A.match) return "null";
  const s = A.scenario || {}, w = window.__spw || { req: {}, res: {}, err: 0 };
  return JSON.stringify({ match: A.match.meta.id, idle: document.querySelector("#curveStatus").textContent === "", id: s.id || null, computing: !!A.computing, outcome: !!s.outcome,
    attrOverrides: !!s.attrOverrides, editAnchors: !!(s.editAnchors && s.editAnchors.length), asked: Object.keys(w.req).length, got: Object.keys(w.res).length + w.err }); })()`;
// 仮定の中身を、比べるための文字にする（id は作った順の番号なので除く）
const SCEN_TEXT = `(() => { const { id, ...s } = RPDX.app.scenario; return JSON.stringify(s, (k, v) => (v === undefined ? "(undefined)" : Object.is(v, -0) ? "(-0)" : v)); })()`;
// 2 つの画面の仮定で違った項目の名前（値は書かない）
export const scenDiff = (a, b) => { const out = []; const walk = (x, y, at) => { if (JSON.stringify(x) === JSON.stringify(y)) return; if (!x || !y || typeof x !== "object" || typeof y !== "object") { out.push(at); return; } const kx = Object.keys(x), ky = Object.keys(y); if (kx.join() !== ky.join() || Array.isArray(x) !== Array.isArray(y)) out.push(at + "（項目の並び）"); for (const k of new Set([...kx, ...ky])) walk(x[k], y[k], at ? at + "." + k : k); }; walk(JSON.parse(a), JSON.parse(b), ""); return out; };
// 同じ操作が入ったか。結果（outcome）の中の数は、前に何を計算したかで変わりうる（#223 か控えの上限。訳は未確認）ので、合否に使わない。
// outcome が片方に無い・outcome のすぐ下の項目の並びが違うのは不合格。それより中の違いは、名前だけを残す
export const scenSame = (diffs) => diffs.flat().every((p) => p.startsWith("outcome."));
// その画面が持っている仮定から、線を出す。控えは全部消してから（前に何を計算したかで変わらないように）
const ownLine = (what, opts) => `(() => { const R = RPDX, m = R.app.match, sc = { ...R.app.scenario };
  ${what === "before" ? "delete sc.outcome;" : ""}
  for (const p of Object.values(R)) if (p && typeof p.clearCaches === "function") p.clearCaches();
  return JSON.stringify(R.danger.curve(m, ${what === "real" ? "R.engine.actualScenario(m)" : "sc"}, ${js(opts)})); })()`;
// 2 本の線の違い: 点の数・違う点の数・最大の差
const lineDiff = (a, b) => {
  let diff = 0, max = 0;
  a.forEach((p, i) => {
    const q = b[i];
    if (!q || q.t !== p.t) { diff++; return; }
    const d = Math.max(...Object.keys(p.v).map((k) => Math.abs(p.v[k] - q.v[k])));
    if (d !== 0) { diff++; if (d > max) max = d; }
  });
  return { points: a.length, other: b.length, diff, max };
};
// 操作を順に行う。押せない・待ちきれない・仮定に入っていないときは、理由を miss に残して止める（捨てない）
const workerOps = async (page, matchId, side, out) => {
  const http = side === "http", run = { started: false, asked: [], texts: [] };
  const miss = (why) => { out.miss.push(`${side} ${why}`); return run; };
  const until = async (ms, done) => {
    const t0 = Date.now();
    for (;;) {
      const s = JSON.parse(await page.eval(WORKER_STATE).catch(() => "null"));
      if (s && done(s)) return s;
      if (Date.now() - t0 >= ms) return null;
      await sleep(100);
    }
  };
  run.started = !!(await until(lim(20000), (s) => s.match === matchId));
  if (!run.started) return miss("start");
  // 始めに、実試合の線ができるまで待つ（http では、計算役の答えが届くまで）
  let s = await until(lim(15000), (x) => x.idle && (!http || (x.asked > 0 && x.got >= x.asked)));
  if (!s) return miss("real");
  run.asked.push(s.asked);
  for (const { op, has, acts } of WORKER_OPS) {
    const t0 = Date.now(), prev = s;
    try { for (const a of acts) await page.eval(a); } catch { return miss(`${op}: press`); }
    // 結果を付ける計算が終わり、http では、頼んだ数だけ答えが届くまで。上限は操作ごと
    s = await until(lim(15000) - (Date.now() - t0), (x) => x.id !== prev.id && !x.computing && x.outcome && (!http || (x.asked > prev.asked && x.got >= x.asked)));
    if (!s) return miss(`${op}: wait`);
    out.ops.push({ op, side, ms: Date.now() - t0 });
    if (has && !s[has]) return miss(`${op}: ${has}`);
    const text = await page.eval(SCEN_TEXT).catch(() => null);
    if (!text) return miss(`${op}: text`);
    run.asked.push(s.asked);
    run.texts.push(text);
  }
  return run;
};

export const runWorker = async (browser, { html = readFileSync(distPath(), "utf8"), matchId = RPDX.data.MATCH.meta.id } = {}) => {
  const srv = await serve({ "/rpdx.html": html });
  // same: 計算役の線が、画面の側で出した線と同じ／scen: 2 つの画面の仮定が、結果（outcome）の中のほかは同じ（違った項目の名前は scenDiff）／
  // moved: 能力値と配置の操作で線が動いた
  const out = { made: 0, ok: 0, err: 0, warn: 0, wsrc: 0, same: false, lat: [], started: false, scen: false, scenDiff: [], moved: false, miss: [], asked: [], ops: [], steps: [], lines: [] };
  const query = `?play=0&t=1500&match=${encodeURIComponent(matchId)}`;
  try {
    const page = await browser.newPage();
    let w = null, http = null, after = null;
    try {
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: WORKER_WATCH });
      await page.navigate(`${srv.origin}/rpdx.html${query}`);
      http = await workerOps(page, matchId, "http", out);
      out.started = http.started; out.asked = http.asked;
      w = JSON.parse(await page.eval("JSON.stringify(window.__spw || null)").catch(() => "null"));
      // 結果のあとの線は、計算役に渡した物と同じ結果を持つ、この画面で出す
      if (w && http.texts.length === WORKER_OPS.length) { const last = Math.max(...Object.keys(w.req).map(Number)); after = { id: last, text: await page.eval(ownLine("after", w.req[last].m.opts)).catch(() => null) }; }
    } finally { await page.close(); }
    if (!w) return out;
    Object.assign(out, { made: w.made, ok: w.ok, err: w.err, warn: w.warn, wsrc: w.wsrc, lat: w.lat });
    if (http.texts.length < WORKER_OPS.length) return out;
    // 頼みの番号の順で、どの操作の・結果を付ける前かあとかを決める（操作の 1 つ目が前、最後があと）。
    // 得点の記帳だけは、前の線が実試合と同じ鍵なので、前の頼みが無い
    const ids = Object.keys(w.req).map(Number).sort((a, b) => a - b);
    const [score, attr, move] = WORKER_OPS.map((_, k) => ids.slice(http.asked[k], http.asked[k + 1]));
    const id = { real: ids[0], score: score.at(-1), attr0: attr[0], attr1: attr.at(-1), move0: move[0], move1: move.at(-1) };
    if (attr.length < 2 || move.length < 2 || Object.values(id).some((n) => !w.res[n])) { out.miss.push("http answers"); return out; }
    const got = (k) => JSON.parse(w.res[id[k]]);
    // 能力値と配置の操作で、1 つ前の操作の同じ段の線（前どうし・あとどうし）と違うこと
    out.steps = [["attr", "before", "attr0", "real"], ["attr", "after", "attr1", "score"], ["move", "before", "move0", "attr0"], ["move", "after", "move1", "attr1"]]
      .map(([op, at, a, b]) => ({ op, at, ...lineDiff(got(a), got(b)) }));
    out.moved = out.steps.every((x) => x.max > 0);
    // file:// で同じ操作をし、画面の側（計算役を使わない）で出した線と比べる
    const tmp = mkdtempSync(join(tmpdir(), "rpdx-spw-"));
    try {
      const f = join(tmp, "rpdx.html");
      writeFileSync(f, html);
      const fp = await browser.newPage();
      try {
        await fp.navigate(pathToFileURL(f).href + query);
        const file = await workerOps(fp, matchId, "file", out);
        if (file.texts.length < WORKER_OPS.length) return out;
        const diffs = file.texts.map((x, i) => scenDiff(http.texts[i], x)); out.scen = scenSame(diffs); out.scenDiff = WORKER_OPS.flatMap(({ op }, i) => diffs[i].map((p) => op + ": " + p));
        for (const [op, at, k] of [["real", "real", "real"], ["move", "before", "move0"], ["move", "after", "move1"]]) {
          if (at === "after" && (!after || after.id !== id.move1 || !after.text)) out.miss.push("http after: " + (after && after.id !== id.move1 ? "id" : "line"));
          const mine = at === "after" ? (after && after.id === id.move1 ? after.text : null) : await fp.eval(ownLine(at, w.req[id[k]].m.opts)).catch(() => null);
          out.lines.push({ op, at, same: mine !== null && mine === w.res[id[k]], ...(mine === null ? {} : lineDiff(got(k), JSON.parse(mine))) });
        }
        out.same = out.lines.every((x) => x.same);
      } finally { await fp.close(); }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  } finally { await srv.close(); }
  return out;
};
export const judgeWorker = (w) => ({ ok: w.started && w.made >= 1 && w.ok >= 1 && w.err === 0 && w.warn === 0 && w.wsrc === 0 && w.same
  && w.miss.length === 0 && w.scen && w.moved });

/* ============================ 明細の置き場所 ============================ */
// 手元だけ。リポジトリの外で、agents という名前のフォルダの中だけに書く。CI では書かない
// 手元の明細の先頭: 何を・どの道具で・どこで試したか
export const sha256 = (s) => createHash("sha256").update(s).digest("hex");
export const detailHead = ({ dist, chrome = null, env = process.env } = {}) => ({
  tree: env.SEC_PROBE_TREE || null, dist: dist == null ? null : sha256(dist), tool: sha256(readFileSync(fileURLToPath(import.meta.url))),
  chrome, node: process.version, at: new Date().toISOString(),
});
export const detailDir = () => {
  const d = process.env.SEC_PROBE_OUT;
  if (!d) return null;
  if (process.env.CI) throw new Error("CI では明細を書かない");
  const abs = resolve(d);
  if (abs === REPO || abs.startsWith(REPO + sep)) throw new Error("明細はリポジトリの外に書く");
  if (!abs.split(sep).includes("agents")) throw new Error("明細は agents/ の中に書く");
  mkdirSync(abs, { recursive: true });
  return abs;
};

/* ============================ 回す ============================ */
export const pool = async (tasks, jobs) => {
  const out = new Array(tasks.length);
  let i = 0;
  const one = async () => { while (i < tasks.length) { const k = i++; out[k] = await tasks[k](); } };
  await Promise.all(Array.from({ length: Math.max(1, jobs) }, one));
  return out;
};

const main = async () => {
  const T0 = Date.now();
  const only = process.env.SEC_PROBE_ONLY ? process.env.SEC_PROBE_ONLY.split(",") : [...PARTS];
  const want = (k) => only.includes(k) || (k === "A2" && only.includes("cov"));
  const jobs = +(process.env.SEC_PROBE_JOBS || 2);
  const lines = [];
  let failed = false;
  const report = (name, pass, total, extra = "") => {
    lines.push(line(name, pass, total, extra));
    if (pass !== total) failed = true;
  };
  let detail = null, browser = null, head = null;
  const details = [];
  // 構成ごとのページ数（入口や構成を絞らない回では EXPECT と同じでなければ不合格）
  const narrowed = !!(process.env.SEC_PROBE_ONLY || process.env.SEC_PROBE_ENTRIES);
  const count = {};
  checks: try {
    if (localOnlyUsed()) throw new Error("CI では手元向けの指定を使えない");
    detail = detailDir();
    // 組み立ての確かめ: dist の <meta> が組み立て結果と同じ・dist の中身から計算し直しても同じ
    const dist = readFileSync(distPath(), "utf8");
    if (detail) head = detailHead({ dist });
    const metaOk = metaOf(dist) !== null && metaOf(dist) === metaOf(build()) && metaOf(dist) === cspFor(dist);
    report("組み立て", metaOk ? 1 : 0, 1);
    count.build = 1;
    const smp = buildSamples();
    const pick = process.env.SEC_PROBE_ENTRIES ? process.env.SEC_PROBE_ENTRIES.split(",") : null;
    const ents = entries(smp).filter((e) => !pick || pick.includes(e.key));
    const tp = Date.now();
    const plans = Object.fromEntries(ents.map((e) => [e.key, planMarks(e)]));
    const planned = judgePlan(ents, plans, LISTS, { unknown: unknownNames(only, pick) });
    report("印の計画", ...planLine(planned));
    count.plan = 1;
    // 訳と、指紋の元の並び（場所の形・種類・結果・数）は、手元の明細にだけ書く
    if (detail) details.push({ cfg: "plan", ok: planned.ok, why: planned.why, ms: Date.now() - tp, calls: ents.reduce((a, e) => a + plans[e.key].calls, 0),
      rows: ents.flatMap((e) => Object.entries(planned.tally[e.key]).flatMap(([dk, t]) => t.rows.map((r) => `${e.key}/${dk}\t${r}`))),
      lists: planned.tally });
    if (!ents.length) throw new Error("見る入口が無い");
    if (!PARTS.some(want)) break checks;                // 計画だけの回（Chrome を起こさない）
    const widest = widestOf(ents);
    const tmp = mkdtempSync(join(tmpdir(), "rpdx-sph-"));
    const files = { "/a.html": dist, "/a2.html": variant({ tt: true }), "/ctl.html": variant({ outputs: false }) };
    for (const [k, v] of Object.entries(files)) writeFileSync(join(tmp, k.slice(1)), v);
    const srv = await serve(files);
    browser = await openBrowser();
    if (head) head.chrome = (await browser.version().catch(() => ({}))).product || null;
    const fileBase = (k) => pathToFileURL(join(tmp, k)).href;
    try {
      const keep = (cfg, e, r, j) => { if (detail) details.push({ cfg, entry: e.key, ok: j.ok, why: j.why, text: j.text, obs: { ...r, text: undefined, coverage: undefined, scripts: undefined }, ids: Object.fromEntries((j.text?.broken || []).map((id) => [id, plans[e.key].ids[id]])), made: r.made.map((id) => plans[e.key].ids[id]) }); };
      // A と A2 は 1 つの順番待ちで回す。重いページ（全画面・欄の多い入口）を先に始めて、最後に 1 ページだけ残らないようにする
      const tasks = [];   // { cfg, cost, run }
      if (want("A")) {
        for (const e of ents) for (const base of [fileBase("a.html"), srv.origin + "/a.html"])
          tasks.push({ cfg: "A", cost: plans[e.key].fieldCount, run: async () => { const r = await runEntry(browser, { base, entry: e, plan: plans[e.key] }); const j = judgeA(r, plans[e.key], e); keep("A " + (base.startsWith("http") ? "http" : "file"), e, r, j); return j.ok; } });
      }
      const covPages = [];
      if (want("A2")) {
        const add = (e, base, extra = {}) => tasks.push({ cfg: "A2", cost: plans[e.key].fieldCount * (extra.tourAll ? 4 : 2), run: async () => {
          const r = await runEntry(browser, { base, entry: e, plan: plans[e.key], coverage: true, ...extra });
          const j = judgeA(r, plans[e.key], e, { tt: true, all: !!extra.tourAll });
          keep("A2 " + (base.startsWith("http") ? "http" : "file") + (extra.tourAll ? " all" : ""), e, r, j);
          covPages.push(r);
          return j.ok;
        } });
        for (const e of ents) add(e, fileBase("a2.html"));
        const h = ents.find((e) => e.key === "e8") || ents[0];
        add(h, srv.origin + "/a2.html");
        add(widest, fileBase("a2.html"), { tourAll: true });
      }
      if (tasks.length) {
        const order = [...tasks].sort((x, y) => y.cost - x.cost);
        const res = await pool(order.map((t) => t.run), jobs);
        const of = (name) => res.filter((_, k) => order[k].cfg === name);
        if (want("A")) report("A", of("A").filter(Boolean).length, of("A").length);
        if (want("A2")) report("A2", of("A2").filter(Boolean).length, of("A2").length);
        count.A = of("A").length; count.A2 = of("A2").length;
      }
      if (want("ctl")) {
        const r = await runEntry(browser, { base: fileBase("ctl.html"), entry: widest, plan: plans[widest.key] });
        const j = judgeControl(r);
        keep("ctl", widest, r, j);
        report("対照", j.ok ? 1 : 0, 1);
        count.ctl = 1;
      }
      if (want("cov")) {
        const c = coverageOf(covPages);
        if (detail) details.push({ cfg: "cov", ...c });
        report("実行率", c.ok ? c.hit : Math.min(c.hit, c.need - 1), c.need);
        count.cov = c.need;
      }
      if (want("names")) {
        const res = await runNames(browser, { base: fileBase("a.html"), smp });
        const ok = judgeNames(res);
        if (detail) details.push({ cfg: "names", res });
        report("名前", ok.filter(Boolean).length, ok.length);
        count.names = ok.length;
      }
      if (want("worker")) {
        const w = await runWorker(browser);
        const j = judgeWorker(w);
        if (detail) details.push({ cfg: "worker", ...w, ok: j.ok });
        report("計算役", j.ok ? 1 : 0, 1, w.lat.length ? `（応答 最大 ${Math.max(...w.lat)}ms・記録のみ）` : "");
        count.worker = 1;
      }
      if (!narrowed) {
        const ok = countOk(count, ents);
        if (detail) details.push({ cfg: "count", count, expect: EXPECT });
        report("ページ数", ok ? 1 : 0, 1);
      }
    } finally {
      await browser.close();
      browser = null;
      await srv.close();
      rmSync(tmp, { recursive: true, force: true });
    }
  } catch (e) {
    if (detail) details.push({ cfg: "error", message: String(e && e.message) });
    report("準備", 0, 1);
  } finally {
    if (browser) await browser.close();
  }
  const sec = ((Date.now() - T0) / 1000).toFixed(0);
  emit([...lines, ...tail(sec, failed)]);
  if (detail) writeFileSync(join(detail, `sec-probe-${new Date().toISOString().replace(/[:.]/g, "-")}.json`), JSON.stringify({ head, lines, details }, null, 1));
  process.exit(failed ? 1 : 0);
};

// 直接起動されたときだけ回す。経路に別名（シンボリックリンク）があっても見分ける（見分け損ねて何もせずに 0 で終わらない）
export const isMain = (argv1 = process.argv[1], self = fileURLToPath(import.meta.url)) => {
  if (!argv1) return false;
  try { return realpathSync(argv1) === realpathSync(self); } catch { return false; }
};
if (isMain()) {
  // 想定外の例外でもスタックは出さない（CI の失敗は公開の Issue になる）
  const bail = () => { emit([line("準備", 0, 1), ...tail("-", true)]); process.exit(1); };
  process.on("uncaughtException", bail);
  process.on("unhandledRejection", bail);
  main().catch(bail);
}
