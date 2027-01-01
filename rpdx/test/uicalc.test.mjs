// #305・#313 計算のしかた（pace反映／幾何のみ）と 20 人／22 人を替えたあとの字: 「モデル解説」の警報の評価と、編集の「方向的解析」に、前の計算の字が残らない。
// 台は uibench.mjs（ui.mjs をそのまま、小さい偽の画面の上で動かす）。評価の計算は重いので偽物に替え（b.judge）、方向的解析は本物を 1 コマだけ計算する（b.analyse）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { RPDX, MATCHES } from "./load.mjs";
import { UI, G, boot, col, recorded, BRA, ARG } from "./uibench.mjs";

// 計算のしかたは、ほかの試験と同じ部品が持つ。終わりに必ず pace反映 へ戻す
const toPace = () => RPDX.danger.setGeomOnly(false);
const inPace = (run) => (src) => { const K = col(); toPace(); try { run(K, src); } finally { toPace(); } return K.bad; };

/* ------------------------------ 警報の評価（#305） ------------------------------ */
const IDLE = "未実行（ボタンで評価 — 曲線未計算の試合は先に計算します）";
const PACE = "計算のしかた: 支配核 — pace反映", GEOM = "計算のしかた: 幾何のみ（等能力）";
const said = (b) => b.text("#uqOut");
const got = (b) => { const s = said(b); return [s.split("\n")[0], /Brier (\S+)/.exec(s)?.[1]]; };   // 結果の 1 行目と、Brier
const PACE_IS = [PACE, "0.0207"], GEOM_IS = [GEOM, "0.0202"];
// 「モデル解説」を開いた所。b.judged = 評価を計算した回（渡した試合）
const opened = (src) => {
  const b = recorded(src); b.judged = [];
  b.judge = (ms) => {
    const geom = RPDX.danger.isGeomOnly(), w = RPDX.uq.wilson; b.judged.push(ms.map((m) => m.meta.id));
    return { thr: 75, tpr: w(11, 11), fpr: w(3, 100), brier: geom ? 0.0202 : 0.0207, brierBase: 0.0248, skill: geom ? 0.187 : 0.166, rows: [{ match: BRA, min: "29", peak: geom ? 83 : 84 }] };
  };
  b.press("#btnModel");
  return b;
};
const reopen = (b) => { b.press('[data-close="modalModel"]'); b.press("#btnModel"); };
const drain = (b) => { while (b.curves.length) b.curves.shift()(); };
// 評価の途中（1 試合目の曲線が済み、2 試合目を待っている）。返す値 = 待っている答え
const midway = (K, b, what) => {
  b.curves = []; b.press("#btnRunUQ");
  const one = b.curves.shift(); one.say(0.5); K.eq(said(b), `曲線計算中 1/${Object.keys(MATCHES).length} — 50%`, `${what}: 途中の字`);
  one(); K.eq(b.curves.length, 1, `${what}: 2 試合目を待っている`);
  return b.curves.shift();
};
// 前の回の答えが、あとから届いても、何も書かず、続きも頼まない
const silent = (K, b, late, what) => {
  const n = b.curves.length, was = said(b);
  late.say(0.9); K.eq(said(b), was, `${what}: 途中の字を書かない`);
  late(); K.eq([said(b), b.curves.length, b.judged.length], [was, n, 0], `${what}: 次の試合を頼まず、結果も出さない`);
};

/* ------------------------------ 方向的解析（#313） ------------------------------ */
// ひな形の試合。計算のしかたで字が違う時刻（57:00）と、20 人と 22 人で字が違う見込みの時刻（52:00）
const T_CORE = 3540, T_GK = 3240;
const words = (list) => "方向的解析（モデル推定・位置系）: " + list.map((s, i) => `${i + 1}. ${s.text}`).join("　／　");
// 同じ配置を、名指しの計算のしかたと人数で計算した字（画面の部品を通さない）
const want = (b, geom, gk) => { const m = b.App.match; return words(RPDX.danger.withGeom(geom, () => RPDX.tactics.frameAnalysis(m, b.App.editFrame, { team: m.teamOrder?.[1] ?? Object.keys(m.teams)[1], includeGK: gk })).suggestions); };
const line = (b) => b.text("#editAnalysis");
const spied = (b) => { b.runs = 0; b.analyse = (...a) => { b.runs++; return RPDX.tactics.frameAnalysis(...a); }; return b; };
const editing = (src, t) => { const b = spied(boot(src)); assert.equal(b.App.match.meta.id, G.templateMatch().meta.id, "ひな形の試合"); b.App.t = t; b.press("#btnEdit"); return b; };
const layout = (b) => ({ xy: b.App.editFrame.players.map((p) => [p.team, p.no, p.x, p.y]), ball: [b.App.editFrame.ball.x, b.App.editFrame.ball.y], idx: b.App.editHist.idx, steps: b.App.editHist.stack.length, undo: b.$("#editUndo").disabled, redo: b.$("#editRedo").disabled });

/* ------------------------------ 確かめ（ui.mjs の文を受け取り、合わない所の一覧を返す） ------------------------------ */
const CHECKS = {
  // 替えると未実行に戻る（開いたまま・開き直しても）。結果に計算のしかたが出て、押し直すといまの値になる
  after: inPace((K, src) => {
    const b = opened(src); K.eq(said(b), IDLE, "始め");
    b.press("#btnRunUQ"); K.eq(got(b), PACE_IS, "pace反映の結果"); K.ok(said(b).includes("得点の前後のピーク: bra-jpn 29 84"), "直前のピークの行も、いままでどおり出る");
    b.press("#coreGeom"); K.eq(said(b), IDLE, "幾何のみ に替えた"); reopen(b); K.eq(said(b), IDLE, "閉じて開き直した");
    b.press("#btnRunUQ"); K.eq(got(b), GEOM_IS, "幾何のみの結果"); reopen(b); K.eq(got(b), GEOM_IS, "替えなければ、開き直しても残る");
    b.press('[data-close="modalModel"]'); b.press("#corePace"); b.press("#btnModel"); K.eq(said(b), IDLE, "窓を閉じてから戻した");
    b.press("#btnRunUQ"); K.eq(got(b), PACE_IS, "pace反映の結果（もう 1 度）");
    K.eq(b.judged, Array(3).fill(Object.keys(MATCHES)), "評価するのは、いつも収録した試合の全部を 1 回ずつ");
  }),
  // 評価の途中で替える（替えて戻したときも）
  during: inPace((K, src) => {
    for (const [what, go, is] of [["替えた", ["#coreGeom"], GEOM_IS], ["替えて戻した", ["#coreGeom", "#corePace"], PACE_IS]]) {
      toPace();
      const b = opened(src), late = midway(K, b, what);
      for (const s of go) b.press(s);
      K.eq(said(b), IDLE, `${what}: 未実行に戻る`); silent(K, b, late, what);
      drain(b); K.eq([said(b), b.judged.length], [IDLE, 0], `${what}: ほかの線が届いても、未実行のまま`);
      b.press("#btnRunUQ"); drain(b); K.eq([got(b), b.judged.length], [is, 1], `${what}: もう 1 度押すと、いまの計算のしかたの値`);
    }
  }),
  // 途中でもう 1 度押す: 前の回は止まり、評価は 1 回だけ
  twice: inPace((K, src) => {
    const b = opened(src), late = midway(K, b, "2 度押し");
    b.press("#btnRunUQ"); silent(K, b, late, "2 度押し");
    drain(b); K.eq([got(b), b.judged.length], [PACE_IS, 1], "2 度押し: 評価は 1 回");
  }),
  // 同じ計算のしかたの押し直しと、20 人／22 人（評価は、いつも 20 人）では消さない
  keep: inPace((K, src) => {
    const b = opened(src); b.press("#btnRunUQ"); const was = said(b);
    for (const s of ["#corePace", "#gk22", "#gk20"]) { b.press(s); K.eq(said(b), was, `${s} では消さない`); }
    b.curves = []; b.press("#btnRunUQ"); b.press("#gk22"); drain(b); K.eq([got(b), b.judged.length], [PACE_IS, 2], "途中の 20 人／22 人では止めない");
  }),
  // 試合を替える・ライブ
  match: inPace((K, src) => {
    let b = opened(src), late = midway(K, b, "試合"); b.list(ARG); K.eq(said(b), IDLE, "試合を替えた"); silent(K, b, late, "試合を替えた");
    b.curves = null; b.press("#btnRunUQ"); K.eq([got(b), b.judged.length], [PACE_IS, 1], "替えたあとの試合で押す");
    b = opened(src); b.press("#btnLive"); b.press("#btnRunUQ"); K.eq(got(b), PACE_IS, "ライブの間に押す"); b.press("#coreGeom"); K.eq(said(b), IDLE, "ライブの間に替える");
    b.press("#btnRunUQ"); K.eq(got(b), GEOM_IS, "ライブの間に押し直す"); b.press("#liveExit"); K.eq(said(b), IDLE, "ライブを閉じる（いままでどおり、窓を作り直す）");
  }),
  // 編集中に計算のしかたを替える（57:00・20 人）
  core: inPace((K, src) => {
    const b = editing(src, T_CORE), pace = want(b, false, false), geom = want(b, true, false);
    K.ok(pace !== geom, `見本の時刻で、2 つの字が違う（同じなら、この試験は何も見ていない）: ${pace}`);
    K.eq(line(b), pace, "編集に入った所");
    b.press("#coreGeom"); K.eq(line(b), geom, "幾何のみ に替えた"); b.press("#corePace"); K.eq(line(b), pace, "pace反映 に戻した");
  }),
  // 編集中に 20 人／22 人を替える（52:00）。ボタンと G のキー
  gk: inPace((K, src) => {
    let seen = 0;
    for (const mode of [false, true]) {
      toPace(); const b = editing(src, T_GK); if (mode) b.press("#coreGeom");
      const w20 = want(b, mode, false), w22 = want(b, mode, true), what = mode ? "幾何のみ" : "pace反映"; if (w20 !== w22) seen++;
      b.press("#gk22"); K.eq(line(b), w22, `${what}: 22 人`); b.press("#gk20"); K.eq(line(b), w20, `${what}: 20 人`);
      b.key("KeyG"); K.eq([b.App.options.includeGK, line(b)], [true, w22], `${what}: G のキー`);
    }
    K.ok(seen > 0, "見本の時刻で、20 人と 22 人の字が違う（どちらかの計算のしかたで）");
  }),
  // 動かしたあとに替える: 配置・履歴・選んだ選手はそのまま。元に戻しても、いまの計算のしかたの字
  moved: inPace((K, src) => {
    const b = editing(src, T_CORE), frame = b.App.editFrame, p = frame.players.find((x) => x.onPitch && x.role !== "GK"), x0 = p.x;
    b.App.editSel = p; b.p.nudgeSel(0.5, 0); b.p.nudgeSel(0, 0.5); b.press("#editUndo"); const was = layout(b);
    K.eq([was.idx, was.steps, p.x], [1, 3, x0 + 0.5], "2 回動かして、1 回戻した所");
    let geom = false, gk = false;
    for (const s of ["#coreGeom", "#gk22", "#corePace", "#gk20", "#coreGeom"]) {
      b.press(s); if (s.startsWith("#core")) geom = s === "#coreGeom"; else gk = s === "#gk22";
      K.ok(b.App.editFrame === frame && b.App.editSel === p, `${s}: 同じ配置・同じ選手`); K.eq(layout(b), was, `${s}: 位置と履歴`); K.eq(line(b), want(b, geom, gk), `${s}: 字`);
    }
    b.press("#editUndo"); K.eq([p.x, line(b)], [x0, want(b, true, false)], "元に戻す"); b.press("#editRedo"); K.eq([p.x, line(b)], [x0 + 0.5, want(b, true, false)], "やり直す");
  }),
  // 編集中でないとき: 計算しない・字も替えない・止まらない
  idle: inPace((K, src) => {
    const b = spied(boot(src)); b.App.t = T_CORE;
    const all = (what) => { const n = b.runs, was = line(b); for (const s of ["#coreGeom", "#gk22", "#corePace", "#gk20"]) b.press(s); b.key("KeyG"); b.key("KeyG"); K.eq([b.runs - n, line(b), b.step()], [0, was, "描けた"], what); };
    all("1 度も編集していない"); b.press("#btnEdit"); K.eq(b.runs, 1, "編集に入ると 1 回"); b.press("#editExit"); all("編集を終えたあと");
    b.press("#btnEdit"); b.list(ARG); all("編集の途中で試合を替えたあと");
  }),
  // 編集の途中でライブを開き、替えて閉じる: 続きの字は、いまの計算のしかた
  live: inPace((K, src) => {
    const b = editing(src, T_CORE), n = b.runs; b.press("#btnLive"); b.press("#coreGeom"); K.eq(b.runs, n, "ライブの間は計算しない");
    b.press("#liveExit"); K.ok(b.App.editFrame, "編集の続きに戻る"); K.eq(line(b), want(b, true, false), "続きの字");
  }),
};

test("#305 警報の評価: 計算のしかたを替えると未実行に戻り、結果にはどちらの計算のしかたかが出て、押し直すといまの値になる", () => { assert.deepEqual(CHECKS.after(UI), []); });
test("#305 警報の評価: 途中で計算のしかたを替えると未実行に戻り、前の回の答えが届いても何も書かない", () => { assert.deepEqual(CHECKS.during(UI), []); });
test("#305 警報の評価: 途中でもう 1 度押すと、前の回は止まり、評価は 1 回だけ", () => { assert.deepEqual(CHECKS.twice(UI), []); });
test("#305 警報の評価: 同じ計算のしかたの押し直しと、20 人／22 人では消えない", () => { assert.deepEqual(CHECKS.keep(UI), []); });
test("#305 警報の評価: 試合を替えると前の回が止まり、ライブの間に替えても前の結果が残らない", () => { assert.deepEqual(CHECKS.match(UI), []); });
test("#313 編集中に計算のしかたを替えると、「方向的解析」が、同じ配置をいまの計算のしかたで見た字になる", () => { assert.deepEqual(CHECKS.core(UI), []); });
test("#313 編集中に 20 人／22 人を替えると、「方向的解析」が、いまの人数で見た字になる", () => { assert.deepEqual(CHECKS.gk(UI), []); });
test("#313 動かしたあとに替えても、配置・履歴・選んだ選手は変わらず、元に戻しても、いまの計算のしかたの字になる", () => { assert.deepEqual(CHECKS.moved(UI), []); });
test("#313 編集中でないときに替えても、「方向的解析」を計算しない", () => { assert.deepEqual(CHECKS.idle(UI), []); });
test("#313 編集の途中でライブを開いて替えても、閉じたあとの「方向的解析」は、いまの計算のしかたの字になる", () => { assert.deepEqual(CHECKS.live(UI), []); });
