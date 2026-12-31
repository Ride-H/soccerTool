// #222 延長つきのライブの記録の確かめ。1 つの確かめ = 世界を作る関数 fresh を受け取り、合わない所の一覧を返す関数。
// - live222.test.mjs は、いまの src の世界で、どの確かめも一覧が空になることを見る。
// - live222-mutants.test.mjs は、直した行を 1 つ戻した世界で、対応する確かめの一覧が空でなくなることを見る。
// ここは src を読み込まない（どの世界で動かすかは、呼ぶ側が fresh で渡す）。
import { driver, posAt, gapOf, fnv, worldDigest, timesOf, plainLiveCases, liveCaseValue, buildLive } from "./live222.mjs";

// 1 つ目の合わない所で止めるか。true にするのは firstBad だけ（いまの src を見る live222.test.mjs は、いつも終わりまで見る）
let stopAtFirst = false;
class Stop extends Error {}
const col = () => {
  const bad = [];
  if (stopAtFirst) bad.push = (x) => { bad[bad.length] = x; throw new Stop(bad[0]); };      // 積んでから投げる（途中の catch に飲まれても、一覧に残る）
  const same = (a, b) => Object.is(a, b) || JSON.stringify(a) === JSON.stringify(b);
  return { bad,
    eq: (got, want, what) => { if (!same(got, want)) bad.push(`${what}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`); },
    ok: (cond, what) => { if (!cond) bad.push(what); } };
};
// 確かめを、1 つ目の合わない所まで動かす。返すのは、その文（例外で止まったときは例外の文）。合わない所が無ければ null。同期の確かめだけ
export const firstBad = (run) => {
  stopAtFirst = true;
  try { const bad = run(); return bad.length > 0 ? bad[0] : null; }
  catch (e) { return e instanceof Stop ? e.message : `例外: ${e && e.message}`; }
  finally { stopAtFirst = false; }
};
const disp = (R, m, t) => R.engine.clockAt(m, t).disp;
const cfgX = (R, more) => ({ ...R.generic.template(), extra: true, ...more });
// 先発のフィールドの選手と、控えのフィールドの選手（交代に使う）
const people = (base, team) => {
  const sq = base.teams[team].squad, xi = Object.values(base.teams[team].phases[0].assign);
  const gk = (no) => sq.find((p) => p.no === no).pos === "GK";
  return { xi: xi.filter((no) => !gk(no)), bench: sq.map((p) => p.no).filter((no) => !xi.includes(no) && !gk(no)) };
};
// 世界の値が数であること（選手と球。時刻の一覧で）
const finite = (R, m, ts) => {
  const sc = R.engine.actualScenario(m);
  for (const t of ts) for (const [, x, y] of posAt(R, m, sc, t)) if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  return true;
};
// 保存して開き直した記録
const reopen = (R, s) => R.live.fromObj(JSON.parse(JSON.stringify({ ...R.live.toObj(s), savedAt: 1_000_000 })), 5_000_000);
// 入力した出来事（チームのある出来事のうち、キックオフの印を除く）
const entered = (m) => m.events.filter((e) => e.team && e.type !== "kickoff");
const rec = (R, m, type) => m.events.filter((e) => e.type === type).map((e) => [disp(R, m, e.t), e.min, e.p]);

/* ---------------- 条件 1: 入力した時計と、記録の時計・「分」が合う ---------------- */
export const clockAndMinute = (fresh) => {
  const R = fresh(), { live: L, generic: G } = R, K = col();
  const cfg = cfgX(R, { added3: 2 }), base = G.createMatch(cfg), T = base.time, [A, B] = base.teamOrder, pa = people(base, A);
  const zones = [["後半", T.h2.start + 500, "53:20", "54'", "h2"], ["後半の追加時間", T.h2.start + 2900, "90+3:20", "90+4'", "h2"],
    ["延長前半", T.h3.start + 500, "98:20", "99'", "h3"], ["延長前半の追加時間", T.h3.start + 970, "105+1:10", "105+2'", "h3"],
    ["延長後半", T.h4.start + 500, "113:20", "114'", "h4"],
    ["試合の終わりちょうど", T.h4.end, "120+1:59", "120+2'", "h4"], ["試合の終わりを過ぎた", T.h4.end + 30, "120+1:59", "120+2'", "h4"]];
  // 時計が空（時刻だけを渡す入れ方）
  for (const type of ["goal", "shot", "corner", "yellow"]) for (const [zn, t, clock, min, p] of zones) {
    const s = L.withEvent(L.create(cfg), { t, type, team: A, no: pa.xi[3] }), m = L.matchOf(s);
    K.eq([...rec(R, m, type)[0], s.events[0].t], [clock, min, p, t], `時計が空・${type}・${zn}`);
  }
  for (const [zn, t, clock, min, p, brk] of [["後半 70 分", T.h2.start + 1500, "70:00", "70'", "h2"], ["ハーフタイム", T.h2.start, "45:00", "46'", "h2"],
    ["後半の終わりの区切り", T.h3.start, "90:00", "91'", "h3", true], ["延長前半 5 分", T.h3.start + 300, "95:00", "95'", "h3"],
    ["延長前半の終わりの区切り", T.h4.start, "105:00", "106'", "h4", true], ["延長後半 8 分 20 秒", T.h4.start + 500, "113:20", "114'", "h4"]]) {
    const s = L.withSub(L.create(cfg), { t, team: A, out: pa.xi[2], in: pa.bench[0] }), m = L.matchOf(s), x = m.subsActual[A][0];
    K.eq([disp(R, m, x.t), x.min, s.subs[0].p, s.subs[0].brk === true], [clock, min, p, !!brk], `時計が空・交代・${zn}`);
  }
  // 「開始」のボタンを順に押した時計
  const d = driver(R, cfg).toH2();
  d.runTo(T.h2.start + 500).ev("goal", A).runTo(T.h2.start + 1500).sub(A, pa.xi[0], pa.bench[0]).runTo(T.h2.start + 2900).ev("shot", B);
  d.runTo(T.h2.end).wait(60);
  K.eq([d.brk(), d.t()], ["h3", T.h2.end], "後半の終わりで止まり、延長前半の開始を待つ");
  d.ev("corner", A).sub(A, pa.xi[1], pa.bench[1]);                    // 止めている間: 出来事は後半の最後・交代は延長の開始から
  d.next().runTo(T.h3.start + 300).sub(B, people(base, B).xi[0], people(base, B).bench[0]).runTo(T.h3.start + 500).ev("goal", A).runTo(T.h3.start + 970).ev("yellow", B);
  d.runTo(T.h3.end).wait(60);
  K.eq([d.brk(), d.t()], ["h4", T.h3.end], "延長前半の終わりで止まり、延長後半の開始を待つ");
  d.ev("shot", A).sub(A, pa.xi[2], pa.bench[2]);
  d.next().runTo(T.h4.start + 500).ev("goal", B).runTo(T.h4.end + 50).ev("goal", A);
  const m = R.live.matchOf(d.s);
  K.eq(entered(m).map((e) => [e.type, disp(R, m, e.t), e.min, e.p]), [
    ["goal", "53:20", "54'", "h2"], ["shot", "90+3:20", "90+4'", "h2"], ["corner", "90+4:59", "90+5'", "h2"],
    ["goal", "98:20", "99'", "h3"], ["yellow", "105+1:10", "105+2'", "h3"], ["shot", "105+1:59", "105+2'", "h3"],
    ["goal", "113:20", "114'", "h4"], ["goal", "120+1:59", "120+2'", "h4"]], "ボタンを順に押した時計・出来事");
  K.eq(m.subsActual[A].map((x) => [disp(R, m, x.t), x.min]), [["70:00", "70'"], ["90:00", "91'"], ["105:00", "106'"]], "ボタンを順に押した時計・交代");
  K.eq(m.subsActual[B].map((x) => [disp(R, m, x.t), x.min]), [["95:00", "95'"]], "ボタンを順に押した時計・延長の中の交代");
  K.eq(d.s.subs.map((x) => [x.p, x.brk === true]), [["h2", false], ["h3", true], ["h3", false], ["h4", true]], "交代の印");
  // 終わりを過ぎて止めた時計で入れた交代（延長を選ぶ前に入れてあったもの）も、延長の開始から
  const e = driver(R, R.generic.template()).toEndH2(200);
  e.sub(A, pa.xi[0], pa.bench[0]).ev("goal", A).extra(true);
  const me = R.live.matchOf(e.s);
  K.eq([disp(R, me, me.subsActual[A][0].t), me.subsActual[A][0].min, e.s.subs[0].p, e.s.subs[0].brk], ["90:00", "91'", "h3", true], "終わりを過ぎて入れてあった交代");
  K.eq([...rec(R, me, "goal")[0], e.t(), e.brk()], ["90+4:59", "90+5'", "h2", T.h2.end, "h3"], "終わりを過ぎて入れてあった得点と、延長を選んだあとの時計");
  return K.bad;
};

/* ---------------- 条件 2: 延長の得点の瞬間（入力した時刻）に、球が攻めている側のゴールにある ---------------- */
export const goalDirection = (fresh) => {
  const R = fresh(), { live: L, generic: G, engine: E } = R, K = col();
  const cfg = cfgX(R), base = G.createMatch(cfg), T = base.time;
  for (const k of ["h2", "h3", "h4"]) for (const team of base.teamOrder) {
    const t = T[k].start + 500, m = L.matchOf(L.withEvent(L.create(cfg), { t, type: "goal", team, no: people(base, team).xi[8] }));
    const st = E.stateAt(m, E.actualScenario(m), t), dir = m.dir[team][E.halfOf(m, t) === 1 ? "h1" : "h2"];
    K.ok(Math.sign(st.ball.x) === dir && Math.abs(st.ball.x) > 50, `${k}・${team}: 得点の瞬間の球 x=${st.ball.x.toFixed(1)}・攻める向き ${dir}`);
  }
  return K.bad;
};

/* ---------------- 条件 17: 終わりの印・延長の開始の印・L.stateAt の時刻 ---------------- */
export const marksAndClock = (fresh) => {
  const R = fresh(), { live: L, generic: G } = R, K = col();
  const cfg = cfgX(R), base = G.createMatch(cfg), T = base.time, [A, B] = base.teamOrder;
  const m = L.matchOf(L.create(cfg));
  K.eq(m.events.map((e) => [e.type, disp(R, m, e.t), e.team ?? null]), [["kickoff", "00:00", A], ["halftime", "45:00", null], ["kickoff", "45:00", B],
    ["halftime", "90:00", null], ["kickoff", "90:00", A], ["halftime", "105:00", null], ["kickoff", "105:00", B], ["fulltime", "120+2:00", null]], "延長つきの試合の印");
  for (const k of ["h3", "h4"]) {
    const st = R.engine.stateAt(m, R.engine.actualScenario(m), T[k].start);
    K.ok(Math.hypot(st.ball.x, st.ball.y) < 0.01, `${k} の開始で球が中央`);
  }
  for (const t of [T.h3.start + 300, T.h4.start + 300, T.h4.end + 60]) {
    const s = L.withClock(L.create(cfg), "sync", 0, t);
    K.eq(L.stateAt(s, 0).t, Math.min(t, T.h4.end), `L.stateAt の時刻（時計 ${t} 秒）`);
  }
  // 試合の終わり（延長後半の終わり）では、効き目を下げない（次のキックオフが無い）
  K.eq([R.engine.cutGain(m, T.h4.end - 10, T.h4.end - 1, true), R.engine.cutGain(m, T.h4.end - 10, T.h4.end - 0.25, true)], [1, 1], "試合の終わりでは、効き目を下げない");
  const m0 = L.matchOf(L.create(R.generic.template()));
  K.eq([R.engine.cutGain(m0, 100, 4000, true), R.engine.cutGain(m0, 5000, 5819.5, true)], [1, 1], "延長の無い試合では、何も切らない");
  K.eq(m0.events.map((e) => e.type), ["kickoff", "halftime", "kickoff", "fulltime"], "延長の無い試合の印は前のまま");
  return K.bad;
};

/* ---------------- 条件 18: 並ぶ順は「ピリオド、収めたあとの時刻」。取り消しも同じ順 ---------------- */
// 取り消しで一覧の最後を消す形に戻すと、落ちなければならない 2 つ
export const UNDO = ["延長を選んだ直後の取り消し", "追加時間を 5 分から 3 分に変えた直後の取り消し"];
export const orderAndUndo = (fresh) => {
  const R = fresh(), { live: L, generic: G } = R, K = col();
  const base = G.createMatch(cfgX(R)), T = base.time, [A, B] = base.teamOrder, pa = people(base, A);
  // 後半の終わりを 3 分過ぎて入れた得点（延長を選ぶ前）と、延長前半 1 分の得点
  const d = driver(R, G.template()).toEndH2(180);
  d.ev("goal", A, { label: "過ぎて入れた" }).extra(true).next().runTo(T.h3.start + 60).ev("goal", B, { label: "延長の 1 分" });
  K.eq(d.s.events.map((e) => [e.label, e.p, e.t]), [["過ぎて入れた", "h2", T.h2.end + 180], ["延長の 1 分", "h3", T.h3.start + 60]], "並ぶ順");
  K.eq(L.undo(d.s).events.map((e) => e.label), ["過ぎて入れた"], "取り消しで消えるのは、延長の得点");
  // 交代との比べ: 延長前半 30 秒の交代と、過ぎて入れた本編の得点 → 消えるのは交代
  const d2 = driver(R, G.template()).toEndH2(180);
  d2.ev("goal", A).extra(true).next().runTo(T.h3.start + 30).sub(A, pa.xi[0], pa.bench[0]);
  K.eq([L.undo(d2.s).subs.length, L.undo(d2.s).events.length], [0, 1], "取り消しで消えるのは、延長の交代");
  // 区切りの交代（延長の開始から）と、後半の最後に収まる出来事 → 消えるのは交代
  const d3 = driver(R, cfgX(R)).toEndH2();
  d3.sub(A, pa.xi[0], pa.bench[0]).ev("shot", A);
  K.eq([L.undo(d3.s).subs.length, L.undo(d3.s).events.length], [0, 1], "区切りの交代は、後半の最後の出来事より後");
  // 同じ時刻に入れたものは、入れた順
  const d4 = driver(R, cfgX(R)).toEndH2();
  d4.ev("goal", A, { label: "1" }).ev("shot", B, { label: "2" }).ev("goal", A, { label: "3" });
  K.eq(d4.s.events.map((e) => e.label), ["1", "2", "3"], "同じ時刻は入れた順");
  // 一覧の最後が、試合に置かれた時刻のいちばん後とは限らないとき（終わりちょうど・過ぎた記録は、終わりの 1 秒前に置かれる）
  const plain = G.template(), END = base.time.h2.end, two = (cfg, t1, t2) => L.withEvent(L.withEvent(L.create(cfg), { t: t1, type: "corner", team: A, label: "あとに置かれる" }),
    { t: t2, type: "goal", team: B, no: people(base, B).xi[8], label: "過ぎて入れた" });
  const sel = L.withExtra(two(plain, END - 0.5, END + 3), true);
  const cfg3 = cfgX(R, { added2: 3 }), end3 = G.timeOf(cfg3).h2.end, cut = L.withCfg(two(cfgX(R), end3 - 0.5, end3 + 50), cfg3);
  for (const [who, s, end] of [[UNDO[0], sel, END], ["延長を選び、保存して開き直したあとの取り消し", reopen(R, sel), END],
    [UNDO[1], cut, end3], ["追加時間を 5 分から 3 分に変え、保存して開き直したあとの取り消し", reopen(R, cut), end3]]) {
    K.eq(L.matchOf(s).events.filter((e) => e.type === "corner" || e.type === "goal").map((e) => [e.label, e.t]), [["過ぎて入れた", end - 1], ["あとに置かれる", end - 0.5]], `${who}: 置かれた時刻`);
    K.eq(L.undo(s).events.map((e) => e.label), ["過ぎて入れた"], `${who}: 消えるのは、置かれた時刻がいちばん後の記録`);
  }
  return K.bad;
};

/* ---------------- 条件 6: 区切り（後半の終わり・延長前半の終わり）の前後 ---------------- */
// 区切りまで進める。early = 終わりの何秒前で止めずに入力するか（0 なら、終わりで止まってから）
const toBreak = (R, cfg, bkey, early) => {
  const d = driver(R, cfg), T = d.match().time;
  if (bkey === "h3") d.toH2(); else d.toEndH2().next();
  const end = T[bkey].start;
  return { d: d.runTo(end - early), end, prev: bkey === "h3" ? "h2" : "h3" };
};
export const breakEntries = (fresh) => {
  const R0 = fresh(), K = col();
  const cfg = cfgX(R0), base = R0.generic.createMatch(cfg), [A, B] = base.teamOrder;
  for (const bkey of ["h3", "h4"]) for (const kind of ["goal", "pen", "shot", "corner", "yellow"]) for (const early of [0, 3]) for (const team of [A, B]) {
    const R = fresh(), L = R.live, E = R.engine;            // 1 組ごとに、別に読み込んだ世界
    const { d, end, prev } = toBreak(R, cfg, bkey, early), who = `${bkey} の前・${kind}・${early ? "終わりの 3 秒前" : "止めている間"}・${team}`;
    const no = people(base, team).xi[8];
    if (early === 0) d.wait(30);
    if (kind === "pen") d.pen(team, true); else d.ev(kind, team, { no });
    if (early) d.runTo(end).wait(30);
    const m = L.matchOf(d.s), sc = E.actualScenario(m), ev = m.events.find((e) => e.team === team && e.type === (kind === "pen" ? "penalty" : kind));
    K.eq([ev.t, ev.p, d.brk()], [early ? end - 3 : end - 1, prev, bkey], `${who}: 記録の時刻・印・次の開始を待つ`);
    if (kind === "goal" || kind === "pen") {
      const st = E.stateAt(m, sc, ev.t), dir = m.dir[team][E.halfOf(m, ev.t) === 1 ? "h1" : "h2"];
      K.ok(Math.sign(st.ball.x) === dir && Math.abs(st.ball.x) > 50, `${who}: 球が、前のピリオドの向きのゴールにある（x=${st.ball.x.toFixed(1)}・向き ${dir}）`);
    }
    // 次のピリオドの 0 秒で球が中央。そのあと 10 秒、球がゴールへ戻らない
    const b0 = E.stateAt(m, sc, end).ball;
    K.ok(Math.hypot(b0.x, b0.y) < 0.01, `${who}: 次のピリオドの 0 秒で球が中央（${b0.x.toFixed(1)}, ${b0.y.toFixed(1)}）`);
    for (let t = end; t <= end + 10; t += 1) K.ok(Math.abs(E.stateAt(m, sc, t).ball.x) < 40, `${who}: ${t - end} 秒後に球がゴールの近くへ戻った`);
    // 効き目の関数の値: 喜びの動き・コーナーの集まり・壁は、次のピリオドで 0
    for (const t of [end, end + 5, end + 30]) K.eq([E.cutGain(m, ev.t, t, true), E.cutGain(m, ev.t, t, false)], [0, 0], `${who}: 次のピリオドの ${t - end} 秒で効き目が 0`);
    K.eq(E.cutGain(m, ev.t, end - 0.5, false), 1, `${who}: 同じピリオドの中では効く`);
    const g = E.cutGain(m, ev.t, end - 1.5, true);
    K.ok(g > 0 && g < 1 && E.cutGain(m, ev.t, end - 3.5, true) === 1, `${who}: 区切りの 3 秒前から、効き目を 0 へ下げる（1.5 秒前の値 ${g}）`);
    // 得点のあとの「止める決まり」（45 秒）は、次のピリオドで働かない
    if (kind === "goal") K.eq(E.chainCalmAt(m, sc, end + 20), false, `${who}: 得点のあとの決まりが、次のピリオドの 20 秒で働いていない`);
    // 始まりに球を持つのは、キックオフのチーム（延長前半 = 前半と同じ・延長後半 = 後半と同じ）
    const ko = bkey === "h3" ? A : B;
    for (const t of [end + 1, end + 3, end + 5]) { const c = E.stateAt(m, sc, t).carrier; K.eq(c && c.team, ko, `${who}: ${t - end} 秒後に球を持つチーム`); }
    // 得点した選手が、次のピリオドの 12〜45 秒に、旗のそばへ寄っていない
    if (kind === "goal") for (const t of [end + 12, end + 25, end + 45]) {
      const p = E.stateAt(m, sc, t).players.find((q) => q.team === team && q.no === no);
      K.ok(!(Math.abs(p.x) > 35 && Math.abs(p.y) > 18), `${who}: 得点者が ${t - end} 秒後に旗のそばにいる（${p.x.toFixed(1)}, ${p.y.toFixed(1)}）`);
    }
    K.ok(finite(R, m, [end - 20, end - 3, end - 1, end - 0.5, end, end + 0.5, end + 6, end + 20]), `${who}: 数でない値`);
  }
  return K.bad;
};
// 止めている間に 2 つ続けて入れる（同じ時刻になる）
export const breakDoubles = (fresh) => {
  const R0 = fresh(), K = col();
  const cfg = cfgX(R0), base = R0.generic.createMatch(cfg), [A, B] = base.teamOrder;
  const kinds = ["goal", "pen", "shot", "corner"];
  for (const bkey of ["h3", "h4"]) for (const k1 of kinds) for (const k2 of kinds) for (const t2 of [A, B]) {
    const R = fresh(), L = R.live, E = R.engine;
    const { d, end } = toBreak(R, cfg, bkey, 0);
    const put = (k, team) => (k === "pen" ? d.pen(team, true) : d.ev(k, team, { no: people(base, team).xi[8] }));
    put(k1, A); put(k2, t2);
    const m = L.matchOf(d.s);
    K.ok(m.possessionKP.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) && m.ballAnchors.every((a) => Number.isFinite(a.t) && Number.isFinite(a.x) && Number.isFinite(a.y)),
      `${bkey} の前・${k1} と ${k2}（${t2}）: 流れの点か球の点が数でない`);
    K.ok(finite(R, m, [end - 30, end - 5, end - 1.5, end - 1, end - 0.5, end, end + 3]), `${bkey} の前・${k1} と ${k2}（${t2}）: 世界に数でない値`);
    const sc = E.actualScenario(m), b0 = E.stateAt(m, sc, end).ball;
    K.ok(Math.hypot(b0.x, b0.y) < 0.01, `${bkey} の前・${k1} と ${k2}（${t2}）: 次のピリオドの 0 秒で球が中央`);
  }
  // 延長の中で、同じ時刻に 2 つ（時計が空の入れ方）
  for (const k of ["h3", "h4"]) {
    const R = fresh(), L = R.live;
    const t = base.time[k].start + 400;
    let s = L.withEvent(L.create(cfg), { t, type: "goal", team: A, no: people(base, A).xi[8] });
    s = L.withEvent(s, { t, type: "goal", team: B, no: people(base, B).xi[8] });
    K.ok(finite(R, L.matchOf(s), [t - 30, t - 10, t - 1, t, t + 1, t + 30]), `${k}: 同じ時刻の得点 2 つで数でない値`);
  }
  return K.bad;
};
// 区切りでの時計合わせ（＋1 分・−1 分）と、開始の印
export const breakSync = (fresh) => {
  const R = fresh(), { live: L, generic: G } = R, K = col();
  const cfg = cfgX(R), base = G.createMatch(cfg), T = base.time, [A] = base.teamOrder, pa = people(base, A);
  for (const bkey of ["h3", "h4"]) for (const withSub of [false, true]) {
    const who = `${bkey} の前${withSub ? "・交代を 1 つ入れたあと" : ""}`;
    const { d, end, prev } = toBreak(fresh(), cfg, bkey, 0);
    if (withSub) d.sub(A, pa.xi[0], pa.bench[0]);
    d.wait(10).plus(60);
    K.eq([d.s.clock.some((c) => c.p === bkey), d.brk()], [true, null], `${who}: ＋1 分で区切りを越えると、開始の印が付く`);
    d.plus(-60);
    K.eq([d.t(), d.s.clock.some((c) => c.p === bkey), d.brk()], [end, false, bkey], `${who}: −1 分で戻すと、印が外れて「開始」を待つ`);
    d.ev("goal", A, { no: pa.xi[8] });
    const m = L.matchOf(d.s), g = m.events.find((e) => e.type === "goal");
    K.eq([g.t, g.p], [end - 1, prev], `${who}: そのあとの得点は、前のピリオドの最後`);
    // 区切りを越えてから戻して再開すると、終わりで止まる
    const e = toBreak(fresh(), cfg, bkey, 300).d;
    if (withSub) e.sub(A, pa.xi[0], pa.bench[0]);
    e.plus(600).plus(-700).runTo(end + 5);
    K.eq([e.t(), e.brk()], [end, bkey], `${who}: 越えてから戻して再開すると、終わりで止まる`);
    // 止めたまま越えてから戻しても同じ（時計が止まっていても動いていても同じ決まり）
    const f = toBreak(fresh(), cfg, bkey, 300).d.pause();
    f.plus(600).plus(-700).resume().runTo(end + 5);
    K.eq([f.t(), f.brk()], [end, bkey], `${who}: 止めたまま越えてから戻しても、終わりで止まる`);
    // 「開始」のボタンで付けた印は、戻しても外れない
    const g2 = toBreak(fresh(), cfg, bkey, 0).d.next().runTo(end + 120).plus(-300);
    K.eq(g2.s.clock.some((c) => c.p === bkey), true, `${who}: ボタンで付けた印は、戻しても残る`);
    // 延長の記録があるピリオドの印は、戻しても外れない
    const h = toBreak(fresh(), cfg, bkey, 0).d.plus(120).ev("shot", A).plus(-300);
    K.eq(h.s.clock.some((c) => c.p === bkey), true, `${who}: 延長の記録がある印は、戻しても残る`);
  }
  // 止めたまま時計合わせで 95:00 へ進めて入れた得点は、時計も記録も 95:00
  const d = toBreak(fresh(), cfg, "h3", 0).d.wait(5).sync(T.h3.start + 300).ev("goal", A, { no: pa.xi[8] });
  const m = L.matchOf(d.s), g = m.events.find((e) => e.type === "goal");
  K.eq([disp(R, m, d.t()), disp(R, m, g.t), g.min, g.p], ["95:00", "95:00", "95'", "h3"], "時計合わせで 95:00 へ進めて入れた得点");
  // 一気に延長後半まで進めると、2 つの印が付く。目印は保存しても落ちない
  const z = toBreak(fresh(), cfg, "h3", 0).d.sync(T.h4.start + 60);
  K.eq(z.s.clock.filter((c) => c.p && c.synced).map((c) => c.p), ["h3", "h4"], "延長後半まで進めると、2 つの印が付く");
  const back = L.fromObj(JSON.parse(JSON.stringify({ ...L.toObj(z.s), savedAt: z.w })), z.w + 5000);
  K.eq([back.clock.filter((c) => c.synced).map((c) => c.p).sort(), L.tAt(back, z.w + 9000)], [["h3", "h4"], T.h4.start + 60], "保存して戻しても、目印と時刻が残る");
  const z2 = { s: L.withClock(back, "sync", z.w + 9000, T.h3.start - 10) };
  K.eq(z2.s.clock.some((c) => c.p === "h3" || c.p === "h4"), false, "戻したあとに時計を戻すと、時計合わせの印が外れる");
  // 延長の無い試合と、ハーフタイムは変わらない
  const n = driver(fresh(), G.template()).toH2().runTo(T.h2.start + 600).plus(3000);
  K.eq(n.s.clock.some((c) => c.p === "h3" || c.synced), false, "延長の無い試合では、時計合わせで印を付けない");
  return K.bad;
};

// 終わりのちょうど 5 秒前の得点・決まった PK: 得点の瞬間の球はゴールにある（中央へ戻す球を、終わりの近くには置かない）
export const lateGoal = (fresh) => {
  const R0 = fresh(), K = col();
  const cfg = cfgX(R0), base = R0.generic.createMatch(cfg), [A] = base.teamOrder;
  for (const bkey of ["h3", "h4", "end"]) for (const kind of ["goal", "pen"]) {
    const R = fresh(), L = R.live, E = R.engine, T = base.time, end = bkey === "end" ? T.h4.end : T[bkey].start;
    const ev = kind === "pen" ? { t: end - 5, type: "penalty", team: A, cell: 4, scored: true } : { t: end - 5, type: "goal", team: A, no: people(base, A).xi[8] };
    const m = L.matchOf(L.withEvent(L.create(cfg), ev)), sc = E.actualScenario(m);
    for (const t of [end - 5, end - 3, end - 1.5]) {
      const b = E.stateAt(m, sc, t).ball;
      K.ok(Math.abs(b.x) > 50, `${bkey} の 5 秒前の ${kind}: ${end - t} 秒前の球がゴールに無い（x=${b.x.toFixed(1)}）`);
    }
    K.eq(m.ballAnchors.filter((a) => a.x === 0 && a.y === 0 && a.t > end - 60 && a.t < end).length, 0, `${bkey} の 5 秒前の ${kind}: 終わりの近くに、中央へ戻す球の点がある`);
  }
  return K.bad;
};
// 延長の始まりの直後の出来事が、前のピリオドを変えない（球の前の点はピリオドの始まりより前へ打たない・勢いは同じピリオドの中の値だけ）
export const startGoal = (fresh) => {
  const R0 = fresh(), K = col();
  const cfg = cfgX(R0), base = R0.generic.createMatch(cfg), [A, B] = base.teamOrder, T = base.time;
  for (const k of ["h3", "h4"]) for (const kind of ["goal", "pen", "shot"]) for (const team of [A, B]) {
    const Ra = fresh(), Rb = fresh(), ps = T[k].start, who = `${k} の始まり 5 秒後の ${kind}（${team}）`;
    const ev = kind === "pen" ? { t: ps + 5, type: "penalty", team, cell: 4, scored: true } : { t: ps + 5, type: kind, team, no: people(base, team).xi[8] };
    const ma = Ra.live.matchOf(Ra.live.create(cfg)), mb = Rb.live.matchOf(Rb.live.withEvent(Rb.live.create(cfg), ev));
    const sa = Ra.engine.actualScenario(ma), sb = Rb.engine.actualScenario(mb);
    K.ok(mb.ballAnchors.every((a) => !(a.t > ps - 15 && a.t < ps)), `${who}: 球の点が、ピリオドの始まりより前にある`);
    for (let t = ps - 10; t < ps; t += 0.5) {
      const a = Ra.engine.stateAt(ma, sa, t).ball, b = Rb.engine.stateAt(mb, sb, t).ball;
      K.ok(Math.hypot(a.x - b.x, a.y - b.y) <= 0.001, `${who}: 前のピリオドの最後の ${ps - t} 秒の球が動いた`);
    }
    for (const t of [ps - 3, ps - 1.5, ps - 0.5]) K.eq(Rb.engine.trendAt(mb, t), Ra.engine.trendAt(ma, t), `${who}: 境目の手前（${ps - t} 秒前）の勢いの値`);
    const sp = (t) => Rb.noise.spline(mb.possessionKP, t)[0];
    K.eq(Rb.engine.trendAt(mb, ps + 1), (sp(ps + 3) - sp(ps)) / 4, `${who}: 境目の直後の勢いは、同じピリオドの値だけで決まる`);
    K.eq(Rb.engine.trendAt(mb, ps + 300), (sp(ps + 302) - sp(ps + 298)) / 4, `${who}: ピリオドの中では、前後 2 秒の差`);
  }
  return K.bad;
};
// 区切りの直前のコーナーと警告が、次のピリオドに集まりと壁を作らない（位置で見る）
const near = (st, x, y, r, team) => st.players.filter((p) => p.onPitch && p.pos2 !== "GK" && p.role !== "GK" && (!team || p.team === team) && Math.hypot(p.x - x, p.y - y) <= r).length;
export const breakCrowd = (fresh) => {
  const R0 = fresh(), K = col();
  const cfg = cfgX(R0), base = R0.generic.createMatch(cfg), [A, B] = base.teamOrder;
  for (const bkey of ["h3", "h4"]) for (const team of [A, B]) {
    const R = fresh(), L = R.live, E = R.engine, { d, end } = toBreak(R, cfg, bkey, 0);
    d.wait(20).ev("corner", team);
    const m = L.matchOf(d.s), sc = E.actualScenario(m), c = m.ballAnchors.find((a) => a.t === end - 1 && Math.abs(a.x) > 50);
    K.ok(!!c, `${bkey} の前のコーナー（${team}）: 球の点が無い`);
    if (!c) continue;
    const bx = Math.sign(c.x) * 44.5;
    // 次のピリオドでは、ゴール前へ集まらない（区切りの前の 10 秒は、キックオフの整列が勝つので、見ない）
    for (const t of [end + 8, end + 10, end + 12]) {
      const n = near(E.stateAt(m, sc, t), bx, 0, 14);
      K.ok(n <= 5, `${bkey} の前のコーナー（${team}）: 次のピリオドの ${t - end} 秒に、ゴール前 14m に ${n} 人`);
    }
  }
  // 後半の終わりで止めている間のコーナー（A）と警告（B）: 延長前半に、B の壁が旗の近くにできない
  for (const [atk, def] of [[A, B], [B, A]]) {
    const R = fresh(), L = R.live, E = R.engine, { d, end } = toBreak(R, cfg, "h3", 0);
    d.wait(20).ev("corner", atk).ev("yellow", def, { no: people(base, def).xi[4] });
    const m = L.matchOf(d.s), sc = E.actualScenario(m), c = m.ballAnchors.find((a) => a.t === end - 1 && Math.abs(a.x) > 50);
    for (const t of [end + 10, end + 12, end + 14]) {
      const n = near(E.stateAt(m, sc, t), c.x, c.y, 14, def);
      K.ok(n <= 1, `後半の終わりのコーナー（${atk}）と警告（${def}）: 延長前半の ${t - end} 秒に、旗の近く 14m に守る側が ${n} 人`);
    }
  }
  return K.bad;
};

// 延長のコーナーのすぐ前・すぐあとの、守る側の警告: 旗の前に、守る側の壁（CB・DM・CM）ができない
// （警告を置く場所は、反則の場所ではなく、近くの球の点。コーナーの前後では旗になる）
export const FLAG = [["延長前半・ホームのコーナーの 4.5 秒あと", "h3", 0, 400, 404.5], ["延長前半・アウェイのコーナーの 4.5 秒あと", "h3", 1, 400, 404.5],
  ["延長後半・ホームのコーナーの 4.5 秒あと", "h4", 0, 400, 404.5], ["延長後半・アウェイのコーナーの 4.5 秒あと", "h4", 1, 400, 404.5],
  ["延長前半・ホームのコーナーの 4 秒前", "h3", 0, 404, 400], ["延長後半・アウェイのコーナーの 4 秒前", "h4", 1, 404, 400]];
export const flagWall = (fresh) => {
  const R0 = fresh(), K = col(), cfg = cfgX(R0), base = R0.generic.createMatch(cfg);
  for (const [who, p, i, dc, dy] of FLAG) {
    const R = fresh(), L = R.live, E = R.engine, atk = base.teamOrder[i], def = base.teamOrder[1 - i], tc = base.time[p].start + dc, ty = base.time[p].start + dy;
    const m = L.matchOf(L.withEvent(L.withEvent(L.create(cfg), { t: tc, type: "corner", team: atk }), { t: ty, type: "yellow", team: def, no: people(base, def).xi[0] }));
    const sc = E.actualScenario(m), c = m.ballAnchors.find((a) => a.t === tc && Math.abs(a.x) > 52 && Math.abs(a.y) > 33);
    K.ok(!!c, `${who}: 旗の球の点が無い`);
    if (!c) continue;
    for (const dt of [10, 12, 14]) {
      const wall = E.stateAt(m, sc, ty + dt).players.filter((q) => q.onPitch && q.team === def && (q.role === "CB" || q.role === "DM" || q.role === "CM")).map((q) => [q, Math.hypot(q.x - c.x, q.y - c.y)]).filter((q) => q[1] <= 14);
      K.ok(wall.length <= 1, `${who}: 警告の ${dt} 秒後に、旗の 14m 以内に守る側の壁の役が ${wall.length} 人（${wall.map(([q, d]) => `#${q.no} ${q.role} ${d.toFixed(1)}m`).join("・")}）`);
    }
  }
  return K.bad;
};

// 流れの曲線（攻めた側を ＋）: 点の表の値・影響の始まり・着くのを遅らせる・ピリオドの終わり
export const flowShape = (fresh) => {
  const R0 = fresh(), K = col();
  const cfg = cfgX(R0), base = R0.generic.createMatch(cfg), [A, B] = base.teamOrder, T = base.time;
  const sg = (team) => (team === A ? 1 : -1), near = (a, b) => Math.abs(a - b) < 1e-9;
  const world = (evs) => {
    const R = fresh();
    let s = R.live.create(cfg);
    for (const e of evs) s = e.type === "penalty" ? R.live.withPenalty(s, e) : R.live.withEvent(s, e);
    const m = R.live.matchOf(s);
    return (t) => R.noise.spline(m.possessionKP, t)[0];
  };
  const no = (team) => people(base, team).xi[8];
  for (const k of ["h3", "h4"]) for (const team of [A, B]) {
    const t = T[k].start + 400;       // 影響の始まり = 24 秒前から、あとの 5 秒おきの時刻へ切り上げ = 始まりの 380 秒後
    for (const [name, ev, peak, dur] of [["得点", { t, type: "goal", team, no: no(team) }, 0.95, 90], ["決まった PK", { t, type: "penalty", team, cell: 4, scored: true }, 0.95, 60],
      ["外れた PK", { t, type: "penalty", team, cell: 4, scored: false }, 0.6, 60], ["シュート", { t, type: "shot", team, no: no(team) }, 0.5, 30], ["コーナー", { t, type: "corner", team }, 0.7, 60]]) {
      const f = world([ev]), who = `${k}・${team}・${name}`;
      K.ok(near(f(t), sg(team) * peak), `${who}: 出来事の時刻の値 ${f(t)}`);
      K.ok(near(f(t - 20), 0) && near(f(t - 21), 0) && near(f(t - 60), 0), `${who}: 影響の始まり（20 秒前）より前は 0`);
      K.ok(Math.abs(f(t - 12)) > 0.05, `${who}: 始まりのあとは上がっている`);
      K.ok(near(f(t + dur), 0) && near(f(t + dur + 7), 0), `${who}: ${dur} 秒後に 0`);
    }
    // 得点の 10 秒後に相手のシュート: 得点の瞬間の値は 0.95 のまま（影響は、直前の出来事より前から始めない）
    const f1 = world([{ t, type: "goal", team, no: no(team) }, { t: t + 10, type: "shot", team: team === A ? B : A, no: no(team === A ? B : A) }]);
    K.ok(near(f1(t), sg(team) * 0.95), `${k}・${team}: 得点の 10 秒後に相手のシュートを足すと、得点の瞬間の値が ${f1(t)}`);
    // 相手のシュートの 14 秒後の得点: 値の差が 1.45 と大きいので、着くのを遅らせる（始まりから 1.45 × 12 = 17.4 秒より早くは着かない）。
    // 得点の瞬間は、まだ途中（−0.5 ＋ 1.45 × smooth(14 ÷ 17.4) = 0.81 の近く）。そのあと 0.9 を超える
    const opp = team === A ? B : A, f2 = world([{ t, type: "shot", team: opp, no: no(opp) }, { t: t + 14, type: "goal", team, no: no(team) }]);
    let top = 0;
    for (let x = t + 14; x < t + 40; x += 0.25) top = Math.max(top, sg(team) * f2(x));
    const atGoal = sg(team) * f2(t + 14);
    K.ok(atGoal > 0.75 && atGoal < 0.86 && top > 0.9, `${k}・${team}: 相手のシュートの 14 秒後の得点（得点の瞬間 ${atGoal.toFixed(3)}・そのあとの最大 ${top.toFixed(3)}）`);
  }
  // ピリオドの終わりでは 0 に戻さない: 終わりの 3 秒前の得点で、終わりの 1 秒前まで値が残る。次のピリオドの始まりは 0。試合の終わりには 0 の点を打たない
  const f3 = world([{ t: T.h3.end - 3, type: "goal", team: A, no: no(A) }]), f4 = world([{ t: T.h4.end - 3, type: "goal", team: B, no: no(B) }]);
  K.ok(near(f3(T.h3.end - 3), 0.95) && f3(T.h3.end - 1) > 0.9 && near(f3(T.h4.start), 0) && near(f3(T.h4.start + 30), 0), `延長前半の終わりの 3 秒前の得点: 1 秒前 ${f3(T.h3.end - 1).toFixed(3)}・次の始まり ${f3(T.h4.start)}`);
  K.ok(near(f4(T.h4.end - 3), -0.95) && f4(T.h4.end - 1) < -0.9 && f4(T.h4.end - 0.25) < -0.9, `延長後半の終わりの 3 秒前の得点: 1 秒前 ${f4(T.h4.end - 1).toFixed(3)}・0.25 秒前 ${f4(T.h4.end - 0.25).toFixed(3)}`);
  // 後半の終わりは、前のまま（終わりちょうどに 0。1 秒前の点は打たない）
  const R = fresh(), m = R.live.matchOf(R.live.withEvent(R.live.create(cfg), { t: 1800, type: "corner", team: A }));
  K.eq(m.possessionKP.filter((p) => p[0] > 1800 && p[0] <= T.h3.start), [[T.h2.end, 0]], "後半の終わりの流れの点");
  return K.bad;
};
// 保持を決める幅は、ピリオドの終わりで切る: 区切りで止めている間の警告のあと、次のピリオドの 7〜14 秒に、反則を受けた側が持つと決まっていない
export const forcedClip = (fresh) => {
  const R0 = fresh(), K = col();
  let n = 0, hit = 0;
  for (let i = 0; i < 12; i++) {
    const R = fresh(), cfg = cfgX(R, { seed: `clip-${i}` }), base = R.generic.createMatch(cfg), [A, B] = base.teamOrder;
    const bkey = i % 2 ? "h4" : "h3", team = i % 4 < 2 ? A : B, opp = team === A ? B : A;
    const { d, end } = toBreak(R, cfg, bkey, 0);
    d.wait(20).ev("yellow", team, { no: people(base, team).xi[4] });
    const m = R.live.matchOf(d.s), sc = R.engine.actualScenario(m);
    for (let t = end + 7; t <= end + 14; t += 1) { const c = R.engine.stateAt(m, sc, t).carrier; if (c) { n++; if (c.team === opp) hit++; } }
  }
  K.ok(n >= 48, `球を持つ選手が決まっている刻みが少ない（${n}）`);
  K.ok(hit / n < 0.9, `区切りの警告のあと、次のピリオドの 7〜14 秒に、反則を受けた側が持つ割合 ${hit}／${n}`);
  return K.bad;
};

/* ---------------- 条件 7: アディショナルタイムを変える ---------------- */
const sampleRecord = (R, cfg) => {
  const base = R.generic.createMatch(cfg), T = base.time, [A, B] = base.teamOrder, pa = people(base, A), pb = people(base, B);
  const d = driver(R, cfg).toH2();
  d.runTo(T.h2.start + 500.437).ev("goal", A).runTo(T.h2.start + 1500).sub(A, pa.xi[0], pa.bench[0]).runTo(T.h2.start + 2900).ev("shot", B);
  d.runTo(T.h2.end).wait(40).ev("corner", A).sub(A, pa.xi[1], pa.bench[1]);
  d.next().runTo(T.h3.start + 300.5).sub(B, pb.xi[0], pb.bench[0]).runTo(T.h3.start + 500.123).ev("goal", A).runTo(T.h3.start + 700).ev("yellow", B);
  d.runTo(T.h3.end).wait(40).sub(B, pb.xi[1], pb.bench[1]).next().runTo(T.h4.start + 500.0004).pen(B, true).runTo(T.h4.start + 620).pause();
  return d;
};
// 当てる順の境目を戻すと、落ちなければならない見本
export const CLAMP = "追加時間を 5 分から 3 分に減らして、同じ時刻に収まる交代";
export const addedTime = (fresh) => {
  const R = fresh(), { live: L, generic: G, subs: S } = R, K = col();
  const cfg = cfgX(R), d = sampleRecord(R, cfg), s0 = d.s, m0 = L.matchOf(s0);
  const extraOf = (m) => m.events.filter((e) => e.p === "h3" || e.p === "h4").map((e) => [e.type, disp(R, m, e.t)]);
  const subsOf = (m) => m.teamOrder.map((k) => m.subsActual[k].map((x) => [disp(R, m, x.t), x.min]));
  K.eq(extraOf(m0), [["goal", "98:20"], ["yellow", "101:40"], ["penalty", "113:20"]], "もとの延長の記録");
  K.eq(subsOf(m0), [[["70:00", "70'"], ["90:00", "91'"]], [["95:00", "96'"], ["105:00", "106'"]]], "もとの交代（95:00.5 の交代は 96'）");
  for (const a2 of [0, 3, 5, 7, 10, 30]) {
    const s1 = L.withCfg(s0, { ...cfg, added2: a2 }), m1 = L.matchOf(s1), who = `後半の追加時間 ${a2} 分`;
    K.eq(extraOf(m1), extraOf(m0), `${who}: 延長の記録の時計`);
    K.eq(subsOf(m1).map((l) => l.filter((x) => x[0] !== "70:00")), subsOf(m0).map((l) => l.filter((x) => x[0] !== "70:00")), `${who}: 区切りと延長の交代`);
    K.eq(disp(R, m1, m1.subsActual[m1.teamOrder[0]][0].t), a2 === 5 ? "70:00" : disp(R, m1, s0.subs[0].t), `${who}: 後半 70 分の交代は、保存した時刻のまま`);
    K.ok(m1.events.filter((e) => e.p === "h2").every((e) => e.t < m1.time.h3.start), `${who}: 本編の記録が延長へ移った`);
    K.ok(entered(m1).every((e) => e.min === S.tToLabel(m1, e.t)), `${who}: 「分」が時計と合わない`);
    K.eq(disp(R, m1, L.tAt(s1, d.w)), disp(R, m0, L.tAt(s0, d.w)), `${who}: 延長の中で止めた時計の表示`);
    K.eq(JSON.stringify(L.toObj(L.withCfg(s1, cfg))), JSON.stringify(L.toObj(s0)), `${who}: 元に戻すと、記録が 1 つも変わっていない`);
  }
  for (const a1 of [0, 5, 30]) {
    const s1 = L.withCfg(s0, { ...cfg, added1: a1 }), m1 = L.matchOf(s1);
    K.eq(extraOf(m1), extraOf(m0), `前半の追加時間 ${a1} 分: 延長の記録の時計`);
    K.eq(JSON.stringify(L.toObj(L.withCfg(s1, cfg))), JSON.stringify(L.toObj(s0)), `前半の追加時間 ${a1} 分: 元に戻すと同じ`);
  }
  // ミリ秒より細かい時刻で入れた延長の記録（時刻を直に渡す入れ方）も、変えて戻すと同じ
  let sf = L.withEvent(L.create(cfg), { t: G.timeOf(cfg).h3.start + 500.0004, type: "goal", team: m0.teamOrder[0], no: 15 });
  sf = L.withSub(sf, { t: G.timeOf(cfg).h4.start + 100.0007, team: m0.teamOrder[1], out: people(m0, m0.teamOrder[1]).xi[0], in: people(m0, m0.teamOrder[1]).bench[0] });
  for (const a2 of [3, 7]) K.eq(JSON.stringify(L.toObj(L.withCfg(L.withCfg(sf, { ...cfg, added2: a2 }), cfg))), JSON.stringify(L.toObj(sf)), `ミリ秒より細かい時刻の記録・後半の追加時間 ${a2} 分: 元に戻すと同じ`);
  // 70:00 で止めた時計は、追加時間を変えても動かない。後半の終わりで止めた時計は、新しい終わりへ合う
  const T = G.timeOf(cfg);
  const p70 = driver(fresh(), cfg).toH2().runTo(T.h2.start + 1500).pause();
  for (const a2 of [3, 7]) K.eq(L.tAt(L.withCfg(p70.s, { ...cfg, added2: a2 }), p70.w + 9000), T.h2.start + 1500, `70:00 で止めた時計（追加時間 ${a2} 分）`);
  const pEnd = driver(fresh(), cfg).toEndH2();
  for (const a2 of [3, 7]) {
    const s1 = L.withCfg(pEnd.s, { ...cfg, added2: a2 }), b1 = G.createMatch(s1.cfg);
    K.eq([L.tAt(s1, pEnd.w), L.breakAt(s1, b1, pEnd.w)], [b1.time.h2.end, "h3"], `後半の終わりで止めた時計（追加時間 ${a2} 分）`);
  }
  // 追加時間を減らすと、交代 2 つ（a→b・b→c）が同じ時刻（終わりの 1 秒前）に収まる: c が居て、a と b が居ない。5 分に戻すと、保存した時刻のまま
  const cfgS = cfgX(R, { added1: 2, added2: 5 }), A1 = m0.teamOrder[0], pa1 = people(m0, A1);
  for (const linked of [true, false]) {
    const [a, d] = pa1.xi, [b, c] = pa1.bench, second = linked ? b : d, who = `${CLAMP}（${linked ? "つながった 2 つ" : "対照"}）`;
    const s5 = L.withSub(L.withSub(L.create(cfgS), { t: 5720, team: A1, out: a, in: b }), { t: 5760, team: A1, out: second, in: c }), s3 = L.withCfg(s5, { ...cfgS, added2: 3 }), s55 = L.withCfg(s3, cfgS);
    for (const [name, s, ts] of [["3 分に減らす", s3, [5699, 5699]], ["5 分に戻す", s55, [5720, 5760]]]) {
      const m = L.matchOf(s), sc = R.engine.actualScenario(m), on = R.engine.stateAt(m, sc, m.time.h3.start + 120).players.filter((p) => p.onPitch && p.team === A1).map((p) => p.no);
      K.eq(m.subsActual[A1].map((x) => x.t), ts, `${who}: ${name}・置かれた時刻`);
      K.eq([a, b, c, d].map((no) => on.includes(no)), linked ? [false, false, true, true] : [false, true, true, false], `${who}: ${name}・延長前半の 120 秒に居る選手`);
      K.ok(S.validatePlan(m, sc.subs).ok, `${who}: ${name}・交代の検査が不合格`);
    }
    K.eq(s55.subs.map((x) => x.t), [5720, 5760], `${who}: 5 分に戻すと、保存した時刻のまま`);
  }
  // 区切りの交代は、追加時間を変えても、保存した時刻を動かさない
  K.eq(L.withCfg(s0, { ...cfg, added2: 7 }).subs.filter((x) => x.brk).map((x) => x.t), s0.subs.filter((x) => x.brk).map((x) => x.t), "区切りの交代の、保存した時刻");
  return K.bad;
};

/* ---------------- 条件 13: 印と試合が合わないとき、落ちず、数でない値を出さない ---------------- */
export const MARK = "作りの時刻の印と同じ名前の項目";
export const mismatch = (fresh) => {
  const R = fresh(), { live: L, generic: G } = R, K = col();
  const cfg = cfgX(R), plain = G.template(), base = G.createMatch(cfg), T = base.time, [A] = base.teamOrder, pa = people(base, A);
  // 入口の検査を先に見る（世界を作らないので早い）
  // 入口の検査: 印は「無いか、4 つのピリオドの名前」・brk と時計の目印は「無いか true」。試合定義の中の出来事の p は見ない
  const one = (c, ev, sub) => ({ cfg: c, clock: [], events: ev ? [{ type: "goal", team: A, no: pa.xi[8], min: "1'", ...ev }] : [],
    subs: sub ? [{ team: A, out: pa.xi[0], in: pa.bench[0], ...sub }] : [], pk: [] });
  const okIn = (o) => R.inputs.live(JSON.parse(JSON.stringify(o))).ok;
  K.eq([okIn(one(cfg, { t: 1, p: "h5" })), okIn(one(cfg, { t: 1, p: "" })), okIn(one(cfg, { t: 1, p: 3 })), okIn(one(cfg, null, { t: 1, p: "x" })), okIn(one(cfg, null, { t: 1, brk: 1 })), okIn(one(cfg, null, { t: 1, brk: false }))],
    [false, false, false, false, false, false], "入口で断る形");
  K.eq([okIn(one(cfg, { t: 1, p: "h1" })), okIn(one(cfg, { t: 1 })), okIn(one(cfg, null, { t: 1, p: "h4", brk: true })), okIn({ ...one(cfg), clock: [{ wall: 1, t: 2, rate: 0, p: "h3", synced: true }] }),
    okIn({ ...one({ ...cfg, events: [{ t: 5, type: "kickoff", team: A, p: "なんでも" }] }) })], [true, true, true, true, true], "入口で通す形");
  K.eq(okIn({ ...one(cfg), clock: [{ wall: 1, t: 2, rate: 0, p: "h3", synced: "yes" }] }), false, "時計の目印が true でないものは断る");
  const world = (s, who) => {
    let m;
    try { m = L.matchOf(s); } catch (e) { K.bad.push(`${who}: 試合を作れない（${e.message}）`); return null; }
    const r = R.engine.playedRange(m);
    K.ok(m.events.every((e) => Number.isFinite(e.t) && e.t >= 0 && e.t <= r.t1), `${who}: 出来事の時刻が試合の外`);
    // 交代の時刻: 延長のある試合では、試合の中に収める。延長の無い試合では、前のとおり、保存した時刻のまま（終わりで切らない）
    K.ok(Object.values(m.subsActual).flat().every((x) => Number.isFinite(x.t) && x.t >= 0 && (!m.time.h3 || x.t <= r.t1)), `${who}: 交代の時刻が試合の外`);
    try { K.ok(finite(R, m, [100, T.h2.end - 30, T.h2.end - 1, r.t1 - 1].filter((t) => t < r.t1)), `${who}: 世界に数でない値`); } catch (e) { K.bad.push(`${who}: 世界を計算できない（${e.message}）`); }
    return m;
  };
  const load = (o, who) => {
    let s;
    try { s = L.fromObj(JSON.parse(JSON.stringify(o)), 5_000_000); } catch (e) { K.bad.push(`${who}: 読み込みで落ちた（${e.message}）`); return null; }
    if (!s) { K.bad.push(`${who}: 読み込みで断られた`); return null; }
    return s;
  };
  const d = sampleRecord(R, cfg), full = { ...L.toObj(d.s), savedAt: d.w };
  // 延長の記録があるまま、延長の指定の無い名簿に差し替える → 延長の指定を引き継ぐ
  const sw = L.withCfg(d.s, { ...plain, home: { ...plain.home, name: "差し替えた名前" } });
  K.eq([sw.cfg.extra, sw.cfg.home.name, sw.events.length], [true, "差し替えた名前", d.s.events.length], "延長の記録があるまま、延長の無い名簿に差し替える");
  world(sw, "差し替えたあと");
  // 開始の印だけがある（記録は無い）ときも引き継ぐ
  const onlyMark = driver(fresh(), cfg).toEndH2().next().runTo(T.h3.start + 30).pause();
  K.eq(L.withCfg(onlyMark.s, plain).cfg.extra, true, "延長の開始の印だけがあるときも、延長の指定を引き継ぐ");
  // 前の版で開いて延長をやめ、保存したもの = 延長の印と時計の印が残ったまま、試合定義に延長が無い
  const dropped = load({ ...full, cfg: plain }, "延長の無い試合定義に、延長の印が残った記録");
  if (dropped) { const m = world(dropped, "延長の無い試合定義に、延長の印が残った記録"); if (m) K.ok(m.events.every((e) => e.t <= m.time.h2.end), "延長の無い試合では、終わりを越えた記録は後半の終わりへ"); }
  // 印の値の組み合わせ
  for (const [who, o, want] of [
    ["延長なしで p: h4", one(plain, { t: 1000, p: "h4" }), 1000],
    ["延長なしで p: h3・時刻は終わりのあと", one(plain, { t: T.h2.end + 300, p: "h3" }), T.h2.end],
    ["p: h3 で 100 秒", one(cfg, { t: 100, p: "h3" }), T.h3.start],
    ["p: h4 で 100 秒", one(cfg, { t: 100, p: "h4" }), T.h4.start],
    ["p: h2 で延長の時刻", one(cfg, { t: T.h4.start + 5, p: "h2" }), T.h2.end - 1],
    ["p: h1", one(cfg, { t: 1000, p: "h1" }), 1000],
    ["p: h1 で延長の時刻", one(cfg, { t: T.h3.start + 50, p: "h1" }), T.h2.end - 1]]) {
    const s = load(o, who);
    if (!s) continue;
    const m = world(s, who);
    if (m) K.eq(m.events.find((e) => e.type === "goal").t, want, `${who}: 置かれた時刻`);
    world(L.withCfg(s, { ...s.cfg, added2: 7 }), `${who}・追加時間を変えたあと`);
    world(L.withCfg(s, s.cfg.extra ? plain : cfg), `${who}・延長の指定を入れ替えたあと`);
  }
  for (const [who, o, want] of [
    ["p の無い brk", one(cfg, null, { t: 4000, brk: true }), 4000],
    ["h1 の印の brk", one(cfg, null, { t: 4000, p: "h1", brk: true }), 4000],
    ["h2 の印の brk", one(cfg, null, { t: 4000, p: "h2", brk: true }), 4000],
    ["延長なしの試合の brk", one(plain, null, { t: 4000, p: "h3", brk: true }), 4000],
    ["h3 の brk（時刻は本編）", one(cfg, null, { t: 4000, p: "h3", brk: true }), T.h3.start],
    ["h4 の brk（時刻は本編）", one(cfg, null, { t: 4000, p: "h4", brk: true }), T.h4.start]]) {
    const s = load(o, who);
    if (!s) continue;
    const m = world(s, who);
    if (m) K.eq(m.subsActual[A][0].t, want, `${who}: 置かれた時刻`);
    world(L.withCfg(s, s.cfg.extra ? plain : cfg), `${who}・延長の指定を入れ替えたあと`);
  }
  // 作りの時刻の印と同じ名前の項目が、読み込んだ記録に付いていても、付いていないときと同じ世界になる（延長あり・なし）。
  // 延長つきでは、試合の出来事にもその項目を残さない。試合の ID は、入力の全部から作るので違う（比べない）。世界は、1 つずつ別に読み込んで作る
  for (const [ext, c, p] of [["延長あり", cfg, { p: "h2" }], ["延長なし", plain, {}]]) for (const type of ["goal", "corner"]) {
    const val = (more) => {
      const R1 = fresh(), m = R1.live.matchOf(R1.live.fromObj(JSON.parse(JSON.stringify(one(c, { type, t: T.h2.start + 700, ...p, ...more }))), 5_000_000));
      return { world: worldDigest(R1, m, R1.engine.actualScenario(m), timesOf(R1, m, 61)), events: fnv(JSON.stringify(m.events)) };
    };
    const without = val({});
    for (const v of [true, 5, "x"]) {
      const w = val({ atEnd: v }), who = `${MARK}（${ext}・${type}・${JSON.stringify(v)}）`;
      K.eq(w.world, without.world, `${who}: 世界`);
      if (c === cfg) K.eq(w.events, without.events, `${who}: 試合の出来事`);
    }
  }
  return K.bad;
};

/* ---------------- 条件 14: 区切りの交代は、交代の回数（窓）に数えない ---------------- */
export const breakSubs = (fresh) => {
  const R = fresh(), { live: L, generic: G, subs: S, engine: E } = R, K = col();
  const cfg = cfgX(R), base = G.createMatch(cfg), T = base.time, [A] = base.teamOrder, pa = people(base, A);
  const check = (s, who) => {
    const m = L.matchOf(s), sc = E.actualScenario(m), v = S.validatePlan(m, sc.subs);
    K.ok(v.ok, `${who}: 交代の検証が不合格（${v.errors.join(" / ")}）`);
    // what-if の編集が通る: 実際の交代をもとにした仮定を作り、検証する
    const wf = S.fromActual(m, "仮定"), v2 = S.validateScenario(m, wf);
    K.ok(v2.ok, `${who}: 仮定を作ると検証が不合格（${(v2.errors || []).join(" / ")}）`);
    return m;
  };
  // 後半 3 回 ＋ 延長の前の区切り 1 回
  const d = driver(R, cfg).toH2();
  d.runTo(T.h2.start + 1500).sub(A, pa.xi[0], pa.bench[0]).runTo(T.h2.start + 2000).sub(A, pa.xi[1], pa.bench[1]).runTo(T.h2.start + 2400).sub(A, pa.xi[2], pa.bench[2]);
  d.runTo(T.h2.end).wait(100).sub(A, pa.xi[3], pa.bench[3]);
  const m = check(d.s, "後半 3 回と区切り 1 回");
  K.eq(m.subsActual[A].map((x) => disp(R, m, x.t)), ["70:00", "78:20", "85:00", "90:00"], "後半 3 回と区切り 1 回: 時刻");
  // そのあと後半の追加時間を 5 分から 7 分に変えても合格。後半 70 分の交代は 70 分のまま
  const s7 = L.withCfg(d.s, { ...cfg, added2: 7 }), m7 = check(s7, "追加時間を 7 分にしたあと");
  K.eq(m7.subsActual[A].map((x) => disp(R, m7, x.t)), ["70:00", "78:20", "85:00", "90:00"], "追加時間を 7 分にしたあと: 時刻");
  // 延長前半 1 回 ＋ 105:00 の区切り 1 回
  d.next().runTo(T.h3.start + 400).sub(A, pa.xi[4], pa.bench[4]).runTo(T.h3.end).wait(100).sub(A, pa.xi[5], pa.bench[5]);
  const m2 = check(d.s, "延長前半 1 回と 105:00 の区切り 1 回");
  K.eq(m2.subsActual[A].map((x) => [disp(R, m2, x.t), x.min]).slice(3), [["90:00", "91'"], ["96:40", "97'"], ["105:00", "106'"]], "延長の交代の時刻と「分」");
  check(L.withCfg(d.s, { ...cfg, added2: 7 }), "延長の交代のあとに、追加時間を 7 分にした");
  // 延長を選ぶ前に、後半の終わりで入れてあった交代も、区切りの交代になる
  const e = driver(fresh(), G.template()).toH2();
  e.runTo(T.h2.start + 1500).sub(A, pa.xi[0], pa.bench[0]).runTo(T.h2.start + 2000).sub(A, pa.xi[1], pa.bench[1]).runTo(T.h2.start + 2400).sub(A, pa.xi[2], pa.bench[2]);
  e.runTo(T.h2.end).pause().sub(A, pa.xi[3], pa.bench[3]).extra(true);
  check(e.s, "延長を選ぶ前に、後半の終わりで入れてあった交代");
  K.eq(e.s.subs.map((x) => [x.p, x.brk === true]), [["h2", false], ["h2", false], ["h2", false], ["h3", true]], "延長を選んだときの交代の印");
  return K.bad;
};

/* ---------------- 条件 15: 延長を選んで、記録が無いままやめると、選ぶ前に戻る ---------------- */
export const selectAndDrop = (fresh) => {
  const R = fresh(), { live: L, generic: G } = R, K = col();
  const plain = G.template(), base = G.createMatch(plain), T = base.time, [A, B] = base.teamOrder, pa = people(base, A);
  for (const withBreakSub of [false, true]) {
    const who = withBreakSub ? "区切りの交代がある試合" : "区切りの交代が無い試合";
    const d = driver(fresh(), plain).toH2();
    d.runTo(T.h2.start + 500).ev("goal", A).runTo(T.h2.start + 1500).sub(A, pa.xi[0], pa.bench[0]).runTo(T.h2.end).pause().ev("shot", B);
    if (withBreakSub) d.sub(A, pa.xi[1], pa.bench[1]);
    const before = L.matchOf(d.s), s0 = JSON.stringify(L.toObj(d.s));
    d.extra(true);
    const mid = L.matchOf(d.s);
    K.ok(mid.meta.id !== before.meta.id && !!mid.time.h3, `${who}: 選ぶと延長つきになる`);
    K.eq(entered(mid).map((e) => e.min), ["54'", "90+5'"], `${who}: 選んだあとの「分」`);
    K.eq(L.extraCount(d.s), 0, `${who}: 区切りの交代だけなら、延長の記録は 0`);
    d.extra(false);
    const after = L.matchOf(d.s);
    K.eq([after.meta.id, after.events.map((e) => e.min ?? null), "extra" in d.s.cfg, d.s.clock.some((c) => c.p === "h3" || c.p === "h4" || c.synced)],
      [before.meta.id, before.events.map((e) => e.min ?? null), false, false], `${who}: やめると、試合の ID・「分」・時計の印が、選ぶ前と同じ`);
    K.eq(JSON.stringify(L.toObj(d.s)), s0, `${who}: やめると、記録が選ぶ前と同じ`);
  }
  // 区切りの交代を入れて、追加時間を 5 分から 7 分にし、延長をやめ、5 分に戻しても、交代の時刻が後半の終わりのまま
  const d = driver(fresh(), cfgX(R)).toEndH2();
  d.sub(A, pa.xi[1], pa.bench[1]).cfg({ ...d.s.cfg, added2: 7 }).extra(false);
  K.eq(["extra" in d.s.cfg, d.s.subs[0].t], [false, T.h2.end], "区切りの交代・7 分・やめる");
  d.cfg({ ...d.s.cfg, added2: 5 });
  K.eq([d.s.subs[0].t, d.s.subs[0].p ?? null, d.s.subs[0].brk ?? null], [T.h2.end, null, null], "5 分に戻しても、交代の時刻が後半の終わりのまま");
  // 時計合わせで開始の印だけが付いたあと（記録は無い）にやめると、時計の印も外れる
  const g = driver(fresh(), cfgX(R)).toEndH2().plus(90);
  K.eq([g.s.clock.some((c) => c.p === "h3"), L.withExtra(g.s, false).clock.some((c) => c.p === "h3" || c.p === "h4" || c.synced)], [true, false], "やめると、時計の延長の開始の印が外れる");
  // 延長の記録がある間は、やめられない（記録は 1 つも変わらない）
  const e = driver(fresh(), cfgX(R)).toEndH2().next().runTo(T.h2.end + 60).ev("yellow", A);
  K.eq([L.extraCount(e.s), L.withExtra(e.s, false) === e.s], [1, true], "延長の記録がある間は、やめられない");
  // 延長後半の区切りの交代は、延長の記録に数える（やめると、交代が試合の外の時刻に残るため）
  const f = driver(fresh(), cfgX(R)).toEndH3();
  f.sub(A, pa.xi[1], pa.bench[1]);
  K.eq([f.s.subs[0].p, f.s.subs[0].brk, L.extraCount(f.s), L.withExtra(f.s, false) === f.s], ["h4", true, 1, true], "延長前半の終わりの区切りの交代は、延長の記録に数える");
  return K.bad;
};

/* ---------------- 条件 16: 自作の試合 ---------------- */
export const customMatch = (fresh, ctx) => {
  const R = fresh(), { generic: G, engine: E } = R, K = col();
  const m = G.createMatch(cfgX(R)), T = m.time, [A, B] = m.teamOrder;
  K.eq(m.events.filter((e) => e.t >= T.h3.start && e.type !== "goal").map((e) => [e.type, disp(R, m, e.t), e.team ?? null]),
    [["halftime", "90:00", null], ["kickoff", "90:00", A], ["halftime", "105:00", null], ["kickoff", "105:00", B], ["fulltime", "120+2:00", null]], "延長つきの自作の試合の印");
  for (const k of ["h3", "h4"]) { const b = E.stateAt(m, null, T[k].start).ball; K.ok(Math.hypot(b.x, b.y) < 0.01, `自作の試合: ${k} の開始で球が中央`); }
  const val = (cfg) => { const R2 = fresh(), mm = R2.generic.createMatch(cfg); return `${mm.meta.id}|${fnv(JSON.stringify(mm))}|${worldDigest(R2, mm, R2.engine.actualScenario(mm), timesOf(R2, mm, 61), 6)}`; };
  const plain = G.createMatch(G.template());
  const got = {
    "延長なし": val(G.template()),
    "延長なし 種を変える": val({ ...G.template(), seed: "abc-2", added1: 1, added2: 4 }),
    "延長つき・出来事を渡す": val(cfgX(R, { events: plain.events.map((e) => ({ ...e })) })),
    "延長つき・球の点を渡す": val(cfgX(R, { ballAnchors: plain.ballAnchors.map((e) => ({ ...e })) })),
    "延長つき・流れの点を渡す": val(cfgX(R, { possessionKP: plain.possessionKP.map((e) => e.slice()) })),
  };
  if (ctx && ctx.dump) ctx.dump.custom = got;
  else K.eq(got, ctx.pins.custom, "延長なし・自分で点を渡した自作の試合は、直す前と同じ");
  return K.bad;
};

// 固定した値との比べ。見本の名前ごとに比べる（どの見本で違ったかが、名前で出る）
const eachPin = (K, got, pins, what) => {
  K.eq(Object.keys(got).sort(), Object.keys(pins).sort(), `固定した値の見本の顔ぶれ（${what}）`);
  for (const name of Object.keys(pins)) if (name in got) K.eq(got[name], pins[name], `${name}: ${what}`);
};

/* ---------------- 条件 4: 延長の無いライブは、直す前と同じ ---------------- */
export const plainLive = (fresh, ctx) => {
  const K = col(), R0 = fresh(), got = {};
  for (const [name, s] of Object.entries(plainLiveCases(R0))) got[name] = liveCaseValue(fresh(), s, 6);
  if (ctx && ctx.dump) ctx.dump.plain = got;
  else eachPin(K, got, ctx.pins.plain, "延長の無いライブの、試合の ID・試合の中身・世界の値");
  return K.bad;
};

/* ---------------- 条件 12: 収録した試合の世界は変わらない（丸めた値。丸めない値は、新旧を別に動かして比べる） ---------------- */
export const recordedMatches = (fresh, ctx) => {
  const K = col(), got = {};
  for (const id of Object.keys(ctx.matches)) {
    const R = fresh(), m = ctx.matchOf(R, id), sc = R.engine.actualScenario(m);
    got[id] = worldDigest(R, m, sc, timesOf(R, m, 7), 6);
  }
  if (ctx && ctx.dump) ctx.dump.recorded = got;
  else K.eq(got, ctx.pins.recorded, "収録した試合の世界の値");
  return K.bad;
};

// 延長の在る試合（収録した試合・自作の試合。ライブではない）で、延長前半の始まりに、つながった交代 2 つ（退く a・入る b → 退く b・入る c）を入れた仮定の割当。
// 当てる順を変えたのは、延長つきのライブだけ。見るのは割当だけで、交代の決まりに合うかは見ない
// （b・c = GK でない控えの、まだ出ていない選手から。足りなければ、もう退いた選手から）
export const rosterKept = (fresh, ctx) => {
  const K = col(), R = fresh(), { generic: G, engine: E } = R, got = {};
  const long = Object.keys(ctx.matches).map((id) => [id, ctx.matchOf(R, id)]).filter(([, m]) => m.time.h3);
  for (const [id, m] of [...long, ["自作の延長つき", G.createMatch(cfgX(R))]]) for (const k of E.teamKeys(m)) {
    const t = m.time.h3.start, sc = structuredClone(E.actualScenario(m)); delete sc.actual; sc.id = "wf2";
    const now = E.rosterAt(m, sc, k, t - 1).assign, subs = sc.subs[k] || [], used = new Set([...Object.values(m.teams[k].phases[0].assign), ...subs.flatMap((x) => [x.out, x.in])]);
    const off = m.teams[k].squad.filter((p) => p.pos !== "GK" && !Object.values(now).includes(p.no)).map((p) => p.no);
    const a = Object.entries(now).find(([slot]) => slot !== "GK")[1], [b, c] = [...off.filter((no) => !used.has(no)), ...off.filter((no) => used.has(no))];
    sc.subs[k] = [...subs, { t, out: a, in: b }, { t, out: b, in: c }];
    for (const d of [0, 60]) {
      const r = E.rosterAt(m, sc, k, t + d);
      got[`${id}・${k}・${a}→${b}・${b}→${c}・${d} 秒あと`] = `${fnv(JSON.stringify([Object.entries(r.assign).sort(), r.shape, r.phaseFrom, Object.entries(r.entered).sort(), r.outage]))}|${Object.values(r.assign).join(",")}`;
    }
  }
  if (ctx && ctx.dump) ctx.dump.roster = got;
  else eachPin(K, got, ctx.pins.roster, "延長前半の始まりに交代 2 つを入れた仮定の割当");
  return K.bad;
};

/* ---------------- 条件 10: 延長を選ぶ前と後で、後半の終わりの 60 秒より前の世界が変わらない ---------------- */
// 見本は 27: 延長の無いライブの 15（plainLiveCases）と、後半の終わりの記録が 1 つだけの 10（終わりちょうど・終わりの 30 秒あと × 5 種類）と、
// 延長を選ぶと並びが入れ替わる 2（終わりの 0.5 秒前と 3 秒あと。終わりちょうど・過ぎた記録は「終わりの 1 秒前」に置かれるので、前後が替わる）。
// 並びが入れ替わる 2 つは、選んで・保存して・開き直したあととも比べる。
// 位置のほかに、後半の終わりより前の流れの点が、延長を選ぶ前と 1 つずつ同じことも見る。
// 見る順は、出来事なし → 終わりの記録の在る見本 → 残り（わざと壊した版が、早く落ちるように）。
// 「出来事なし」が先頭なのは、終わりの記録の在る見本では落ちない壊し方が在るため。
const endCases = (R) => {
  const cfg = R.generic.template(), base = R.generic.createMatch(cfg), END = base.time.h2.end, [A, B] = base.teamOrder, out = {};
  const ev = (kind, t, team) => ({ kind, t, team, no: people(base, team).xi[8] });
  [["得点", "goal"], ["決まった PK", "pen+"], ["外れた PK", "pen-"], ["シュート", "shot"], ["コーナー", "corner"]].forEach(([name, kind], i) => {
    out[`終わりちょうどの${name}`] = buildLive(R, cfg, [ev(kind, END, i % 2 ? B : A)]);
    out[`終わりの 30 秒あとの${name}`] = buildLive(R, cfg, [ev(kind, END + 30, i % 2 ? A : B)]);
  });
  out["並びが入れ替わる: 0.5 秒前のコーナーと 3 秒あとの得点"] = buildLive(R, cfg, [ev("corner", END - 0.5, A), ev("goal", END + 3, B)]);
  out["並びが入れ替わる: 0.5 秒前の得点と 3 秒あとのコーナー"] = buildLive(R, cfg, [ev("goal", END - 0.5, B), ev("corner", END + 3, A)]);
  return out;
};
export const selectKeepsPast = (fresh) => {
  const K = col(), R0 = fresh(), cases = [];
  const P = plainLiveCases(R0), Q = endCases(R0);
  for (const [name, s] of Object.entries({ "出来事なし": P["出来事なし"], ...Q, ...P })) {
    cases.push([name, s, false]);
    if (name.startsWith("並びが入れ替わる")) cases.push([`${name}（開き直したあと）`, s, true]);
  }
  for (const [name, s, again] of cases) {
    const Ra = fresh(), Rb = fresh(), chosen = Rb.live.withExtra(s, true);
    const ma = Ra.live.matchOf(s), mb = Rb.live.matchOf(again ? reopen(Rb, chosen) : chosen);
    const flow = (m) => m.possessionKP.filter((p) => p[0] < ma.time.h2.end);
    K.eq(flow(mb), flow(ma), `${name}: 後半の終わりより前の流れの点`);
    const sa = Ra.engine.actualScenario(ma), sb = Rb.engine.actualScenario(mb), end = ma.time.h2.end;
    let worst = 0, at = null;
    // 見る時刻: 37 秒おき（最後の 400 秒は 1 秒おき）と、球の点のあと 14 秒まで（球が点から離れていく所）
    const ts = [];
    for (let t = 7; t <= end - 60; t += t > end - 400 ? 1 : 37) ts.push(t);
    for (const a of ma.ballAnchors) for (let d = 0.5; d <= 14; d += 1.5) if (a.t + (a.hold || 0) + d <= end - 60) ts.push(a.t + (a.hold || 0) + d);
    for (const t of ts) { const g = gapOf(posAt(Ra, ma, sa, t), posAt(Rb, mb, sb, t)); if (g > worst) { worst = g; at = t; } }
    const g60 = gapOf(posAt(Ra, ma, sa, end - 60), posAt(Rb, mb, sb, end - 60));
    K.ok(Math.max(worst, g60) <= 0.001, `${name}: 延長を選ぶと、後半の終わりの 60 秒より前が変わった（最大 ${Math.max(worst, g60).toFixed(4)} m・終わりの ${(end - (at ?? end - 60)).toFixed(0)} 秒前）`);
  }
  K.eq(cases.length, 29, "見た見本の数（27 と、開き直したあとの 2）");
  return K.bad;
};

/* ---------------- 条件 9: 前の版が書き出した文書を読む ---------------- */
// ctx.saved = { 名前: 前の版が書き出したバンドルの文（そのまま） }
export const savedByOlder = (fresh, ctx) => {
  const R = fresh(), { live: L, generic: G, subs: S, engine: E, scenlib: SCN } = R, K = col();
  const WALL = 1_800_000_000_000;
  const open = (name) => {
    const text = ctx.saved[name];
    if (!text) { K.bad.push(`見本が無い: ${name}`); return null; }
    const o = JSON.parse(text), s = L.fromObj(o.live, WALL);
    if (!s) { K.bad.push(`${name}: 読み込みで断られた`); return null; }
    const d = driver(R, s.cfg, WALL); d.s = s;
    return { o, d, b: G.createMatch(s.cfg) };
  };
  const goals = (d) => { const m = L.matchOf(d.s); return entered(m).map((e) => [e.type, disp(R, m, e.t), e.min, e.p]); };
  for (const v of ["v1.4.1", "v1.4.0"]) {
    const a = open(`${v} 1 ふつう（98:20 と 113:20 の得点）`);
    if (a) K.eq(goals(a.d), [["goal", "98:20", "99'", "h3"], ["goal", "113:20", "114'", "h4"]], `${v} ふつうの記録`);
    const c = open(`${v} 3 開始の印なし・98:20 の得点と時計`);
    if (c) {
      K.eq([goals(c.d), disp(R, c.b, c.d.t()), c.d.brk(), c.d.s.clock.filter((x) => x.p === "h3").length > 0], [[["goal", "98:20", "99'", "h3"]], "98:20", null, true], `${v} 開始の印なし・98:20`);
      // 追加時間を変えても、時計と記録がずれない
      c.d.cfg({ ...c.d.s.cfg, added2: 7 });
      const m = L.matchOf(c.d.s);
      K.eq([goals(c.d), disp(R, m, c.d.t())], [[["goal", "98:20", "99'", "h3"]], "98:20"], `${v} 開始の印なし・98:20・追加時間を 7 分に`);
      c.d.resume().wait(60).ev("shot", c.b.teamOrder[0]);
      K.eq(goals(c.d).slice(1), [["shot", "99:20", "100'", "h3"]], `${v} 開始の印なし・再開して 1 分後の入力`);
    }
  }
  const b = open("v1.4.1 2 区切りちょうどの得点 2 つ");
  if (b) K.eq(goals(b.d), [["goal", "90+4:59", "90+5'", "h2"], ["goal", "105+0:59", "105+1'", "h3"]], "区切りちょうどの得点は、前のピリオドの最後");
  for (const name of ["v1.4.1 4 笛の 45 秒後に止めてから延長を選んだ（記録なし）", "v1.4.1 4b 開始の印なし・95:00 の時計（記録なし）"]) {
    const a = open(name);
    if (!a) continue;
    K.eq([a.d.t(), a.d.brk(), a.d.s.clock.some((x) => x.p === "h3")], [a.b.time.h2.end, "h3", false], `${name}: 時計は後半の終わりちょうどで、延長前半の開始を待つ`);
    a.d.ev("goal", a.b.teamOrder[0]);
    K.eq(goals(a.d), [["goal", "90+4:59", "90+5'", "h2"]], `${name}: 読んだあとの得点は、後半の最後`);
    a.d.cfg({ ...a.d.s.cfg, added2: 3 });
    K.eq([a.d.t(), a.d.brk()], [G.createMatch(a.d.s.cfg).time.h2.end, "h3"], `${name}: 追加時間を変えると、時計は新しい終わりへ`);
  }
  const e = open("v1.4.1 5 開始の印なし・95:00 の時計（警告あり）");
  if (e) {
    K.eq([goals(e.d), disp(R, e.b, e.d.t()), e.d.brk()], [[["yellow", "95:00", "95'", "h3"]], "95:00", null], "開始の印なし・95:00・警告あり");
    e.d.ev("goal", e.b.teamOrder[0]).cfg({ ...e.d.s.cfg, added2: 7 });
    const m = L.matchOf(e.d.s);
    K.eq([goals(e.d), disp(R, m, e.d.t())], [[["yellow", "95:00", "95'", "h3"], ["goal", "95:00", "95'", "h3"]], "95:00"], "開始の印なし・95:00・得点を入れて追加時間を変える");
  }
  const f = open("v1.4.1 6 後半 3 回の交代と 5,820 秒の交代（延長前半を始めた）");
  if (f) {
    const m = L.matchOf(f.d.s), v = S.validatePlan(m, E.actualScenario(m).subs), A = f.b.teamOrder[0];
    K.ok(v.ok, `後半 3 回と区切りの交代: 交代の検証が不合格（${v.errors.join(" / ")}）`);
    K.eq([m.subsActual[A].map((x) => [disp(R, m, x.t), x.min]), f.d.s.subs.map((x) => [x.p, x.brk === true])],
      [[["60:00", "60'"], ["70:00", "70'"], ["80:00", "80'"], ["90:00", "91'"]], [["h2", false], ["h2", false], ["h2", false], ["h3", true]]], "後半 3 回と区切りの交代");
    const m7 = L.matchOf(L.withCfg(f.d.s, { ...f.d.s.cfg, added2: 7 }));
    K.ok(S.validatePlan(m7, E.actualScenario(m7).subs).ok, "後半 3 回と区切りの交代・追加時間を 7 分に: 交代の検証が不合格");
  }
  const g = open("v1.4.1 7 時計合わせで延長前半の終わりを過ぎて止めた");
  if (g) K.eq([g.d.t(), g.d.s.clock.some((x) => x.p === "h4"), g.d.brk()], [g.b.time.h3.end + 120, true, null], "延長前半の終わりを過ぎて止めた時計: 延長後半の印が付き、時刻はそのまま");
  const h = open("v1.4.1 8 延長前半の終わりちょうどで止まった");
  if (h) K.eq([h.d.t(), h.d.s.clock.some((x) => x.p === "h4"), h.d.brk()], [h.b.time.h3.end, false, "h4"], "延長前半の終わりちょうどで止まった時計: 印は付かず、延長後半の開始を待つ");
  const i = open("v1.4.1 9 動いたまま延長前半の途中（6,700 秒）で保存");
  if (i) {
    K.eq([i.d.t(), L.isRunning(i.d.s), i.d.brk()], [6700, false, null], "動いたまま 6,700 秒で保存: 6,700 秒で止まって開く");
    i.d.resume().runTo(i.b.time.h3.end + 30);
    K.eq([i.d.t(), i.d.brk()], [i.b.time.h3.end, "h4"], "再開すると、延長前半の終わりで止まり、延長後半の開始を待つ");
  }
  const j = open("v1.4.1 10 動いたまま延長前半の終わりの 5 秒後の時刻で保存");
  if (j) K.eq([j.d.t(), L.isRunning(j.d.s), j.d.s.clock.some((x) => x.p === "h4"), j.d.brk()], [j.b.time.h3.end, false, false, "h4"], "動いたまま終わりの 5 秒後で保存: 延長前半の終わりで止まって開く");
  // 文書ごと読む道（画面と同じ順: 試合を作り直してから読む）でも、同じ記録になる
  for (const name of Object.keys(ctx.saved)) {
    if (!/^v1\.4\.[01] /.test(name)) continue;
    const o = JSON.parse(ctx.saved[name]);
    let r;
    try { r = SCN.parseBundle(G.createMatch(o.customMatch), ctx.saved[name]); } catch (err) { K.bad.push(`${name}: 文書を読めない（${err.message}）`); continue; }
    K.ok(!r.error && !!r.live, `${name}: 文書を読めない（${r.error}）`);
    if (r.live) K.eq(JSON.stringify(L.toObj(r.live).events), JSON.stringify(L.toObj(L.fromObj(o.live, WALL)).events), `${name}: 文書ごと読んだ記録`);
  }
  // いまの版の記録の形（前の版の読み込みに通ることを、前の版の写しで確かめた形）が変わっていない
  if (ctx.saved["いまの版 見本"]) {
    const d = sampleRecord(fresh(), cfgX(R));
    K.eq(JSON.stringify({ ...L.toObj(d.s), savedAt: d.w }), JSON.stringify(JSON.parse(ctx.saved["いまの版 見本"]).live), "いまの版が書き出す記録の形");
  } else if (!(ctx && ctx.dump)) K.bad.push("見本が無い: いまの版 見本");
  return K.bad;
};
export const sampleBundle = (R) => {
  const d = sampleRecord(R, cfgX(R)), m = R.live.matchOf(d.s), real = Date.now;
  Date.now = () => d.w;
  try { return R.scenlib.serializeBundle(m, R.engine.actualScenario(m), null, { live: d.s }); } finally { Date.now = real; }
};

// 名前 → 確かめ（直した行を戻す試験が、名前で引く）
export const CHECKS = { clockAndMinute, goalDirection, marksAndClock, orderAndUndo, breakEntries, breakDoubles, breakSync, lateGoal, startGoal, breakCrowd, flagWall, flowShape, forcedClip, addedTime, mismatch, breakSubs, selectAndDrop,
  customMatch, plainLive, recordedMatches, rosterKept, selectKeepsPast, savedByOlder };
