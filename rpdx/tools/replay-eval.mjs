// リプレイ評価ハーネス — 収録試合を頭から終わりまで「時間軸に沿って」走らせ、
// 見た目ではなく振る舞いを採点する。CI でも 1 回動かす（.github/workflows/ci.yml の Replay evaluation）。
//
//   実行: node rpdx/tools/replay-eval.mjs                （全試合・0.25 秒刻み）
//         node rpdx/tools/replay-eval.mjs --dt=0.5       （粗く刻む。既知の一覧は 0.25 秒の物なので使わない）
//         node rpdx/tools/replay-eval.mjs --match=wc2026-final-esp-arg
//         node rpdx/tools/replay-eval.mjs --json=out.json（機械可読の出力＝前回との差分用）
//
// なぜ要るか: 単体テストは「ある時刻」を点で見る。画面キャプチャは「ある一枚」を見る。
// どちらも、試合が進むあいだに起きる破綻（危険度が飛ぶ・保持者がちらつく・助言が固まる・
// 実時間に間に合わない）を捕まえられない。ここは時系列そのものを検査する。
//
// 判定は 2 種類（合否の決め方は replay-judge.mjs）:
//   NG   … 破綻（NaN・場外・速度超過・番号の過不足・瞬間移動・形の道具が読めない 等）。1 件でも在れば終了コード 1。
//          分かっている速度の違反だけは、試合・選手・時刻・速さの名指し（../spec/replay-known.mjs）で除く
//   WARN … 帯を外れているが仕様として未充足と分かっているもの（形状帯 #136-138 など）
// 刻み: 番号・座標・場外・速さは --dt（0.25 秒）。危険度と助言は --dtSlow（6 秒）。得点の前の危険度だけは 1 秒
// 見えない物: 1 刻みの間に行って戻る飛び（大きさに依らない）・ピリオドの替わり目の速さ・仮定の試合とライブ・
//   入る途中の選手の場外と速さ（途中の印が外れないままでも、ほかに 1 組でも比べていれば、ここでは見つからない）
// 出すだけで、合否に入れない物: 保持（替わった回数。始めから終わりまで保持者が居なくても合格になる）・
//   ボールの速さ・最小ペア距離・危険度の跳び・計算の速さ（実時間の何倍か）・形状帯
import { writeFileSync } from "node:fs";
import { RPDX, MATCHES } from "../test/load.mjs";
import { KNOWN, KNOWN_DT } from "../spec/replay-known.mjs";
import { wantNos, diffNos, judge, rowsToWrite, rowOf, show, exitOf, dtOf } from "./replay-judge.mjs";

const { engine: E, danger: D, tactics: T } = RPDX;
const arg = (k, d) => { const a = process.argv.find((s) => s.startsWith(`--${k}=`)); // 値に = を含む（URL 等）ので split は使わない
  return a ? a.slice(a.indexOf("=") + 1) : d; };
const stop = (why) => { console.log(`✖ ${why}`); process.exit(1); };
const { dt: DT, why: dtWhy } = dtOf(arg("dt", "0.25"));   // 運動学の刻み[s]
if (dtWhy) stop(dtWhy);
const { dt: DT_SLOW, why: slowWhy } = dtOf(arg("dtSlow", "6"), "dtSlow", 60);   // 危険度・助言の刻み[s]（重いので粗く）
if (slowWhy) stop(slowWhy);
const ONLY = arg("match", null);
if (ONLY !== null && !Object.hasOwn(MATCHES, ONLY)) stop(`「${ONLY}」という試合は無い（在るのは ${Object.keys(MATCHES).join("・")}）`);
const JSON_OUT = arg("json", null);

const PITCH_X = 52.5 + 3, PITCH_Y = 34 + 3;   // 場外判定の許容（タッチライン外の助走を許す）
const V_MAX = 9.9, V_SLACK = 0.05;            // 上限と、違反に数えるまでの余り [m/s]
const KNOWN_FILE = "rpdx/spec/replay-known.mjs";
const useLedger = DT === KNOWN_DT;            // 一覧は、同じ刻みのときだけ使う

const report = { generatedAt: new Date().toISOString(), dt: DT, matches: [] };
const judged = [];                            // 試合ごとの判定（report.matches と同じ並び）
let warnTotal = 0;

for (const [id, match] of Object.entries(MATCHES)) {
  if (ONLY !== null && id !== ONLY) continue;
  const sc = E.actualScenario(match);
  const range = E.playedRange(match);
  const keys = E.teamKeys(match);
  // 途中で打ち切らない。既知を除く前に切ると、そのあとの新しい違反が消える（切るのは出すときだけ）
  const ng = [], warn = [];
  const add = (kind, msg, more) => ng.push({ kind, msg, ...more });

  /* ---- 1) 運動学の走査（毎 DT 秒）---- */
  let prev = null, prevBall = null, prevPeriod = null, samples = 0, pairs = 0, unpaired = 0;
  let vMaxSeen = 0, ballMaxStep = 0, minPair = 1e9, minPairAt = "", last = NaN;
  const wall0 = process.hrtime.bigint();
  for (let t = range.t0; t <= range.t1; t += DT) {
    const st = E.stateAt(match, sc, t);
    samples++; last = t;
    // 交代の前後は退く選手と入る選手が同時に players に載る。ピッチ上の 11 人だけを見る
    // （ここを取り違えると「12 人居る」と誤検出する。入場中はタッチライン外から走り込む）。
    const on = st.players.filter((p) => p.onPitch);
    for (const k of keys) {
      // 退場があれば 10 人が正しい。先発・交代・退場から数えた番号と 1 つずつ比べる（エンジンの名簿とは比べない）
      const diff = diffNos(on.filter((p) => p.team === k).map((p) => p.no), wantNos(match, k, t));
      if (diff) add("roster", `t=${t} ${k} に ${diff}`);
      if (on.filter((p) => p.team === k && p.role === "GK").length !== 1) add("gk", `t=${t} ${k} の GK が 1 人でない`);
    }
    for (const p of on) {
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) { add("nan", `t=${t} ${p.team}#${p.no} の座標が NaN`); continue; }
      if (p.entering > 0) continue;
      if (Math.abs(p.x) > PITCH_X || Math.abs(p.y) > PITCH_Y) add("out", `t=${t} ${p.team}#${p.no} が場外 (${p.x.toFixed(1)},${p.y.toFixed(1)})`);
    }
    if (!Number.isFinite(st.ball.x) || !Number.isFinite(st.ball.y) || !Number.isFinite(st.ball.z))
      add("nan", `t=${t} ボール座標が NaN`);
    // 速度上限（ピリオド境界と入退場をまたぐ組は除外）。前後半・延長の切替では
    // 両チームが自陣へ整列し直すので、そこを速度で測っても意味がない。
    const period = E.periodOf ? E.periodOf(match, t) : st.half;
    const samePeriod = prev && period === prevPeriod;
    if (prev && Math.abs(t - prev.t - DT) < 1e-9 && st.half === prev.half && samePeriod) {
      const byNo = new Map(prev.players.filter((p) => p.onPitch && !p.entering).map((p) => [p.team + p.no, p]));
      for (const p of on) {
        if (p.entering > 0) continue;
        const q = byNo.get(p.team + p.no); if (!q) continue;
        const v = Math.hypot(p.x - q.x, p.y - q.y) / DT;
        pairs++;
        vMaxSeen = Math.max(vMaxSeen, v);
        if (v > V_MAX + V_SLACK) add("speed", `t=${t} ${p.team}#${p.no} が ${v.toFixed(2)}m/s（上限 ${V_MAX}）`, { team: p.team, no: p.no, t, v });
      }
      const bs = Math.hypot(st.ball.x - prevBall.x, st.ball.y - prevBall.y);
      ballMaxStep = Math.max(ballMaxStep, bs / DT);
    } else unpaired++;
    // すり抜け（最小ペア距離）は重いので 30 秒ごとに抜き取り
    if (Math.abs(t % 30) < DT / 2) {
      const live = on.filter((p) => !p.entering);
      for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
        const d = Math.hypot(live[i].x - live[j].x, live[i].y - live[j].y);
        if (d < minPair) { minPair = d; minPairAt = `t=${t.toFixed(0)} ${live[i].team}#${live[i].no}/${live[j].team}#${live[j].no}`; }
      }
    }
    prev = st; prevBall = st.ball; prevPeriod = period;
  }
  // 比べ忘れ: 前の点と比べないのは、始めの 1 点とピリオドの替わり目だけ = ピリオドの数と同じ
  const spans = ["h1", "h2", "h3", "h4"].map((h) => match.time[h]).filter(Boolean), periods = spans.length;
  if (unpaired !== periods) add("skip", `前の点と比べなかった時刻が ${unpaired} 個（ピリオドの数 ${periods} と同じはず）`);
  if (pairs === 0) add("skip", "速さを 1 組も比べていない");
  // 見た長さ: 走査の始めと終わりはエンジンから取るので、試合の時間の表と比べる
  const from = spans[0].start, to = spans.at(-1).end;
  if (range.t0 !== from || !(last + DT > to)) add("skip", `見た時刻が ${range.t0}〜${last} 秒（試合は ${from}〜${to} 秒）`);
  const wallMs = Number(process.hrtime.bigint() - wall0) / 1e6;
  const simSec = range.t1 - range.t0;
  const rtFactor = simSec / (wallMs / 1000);   // 1 を超えれば実時間より速く回せる

  /* ---- 2) 解釈レイヤーの走査（毎 DT_SLOW 秒）---- */
  let prevIdx = null, maxIdxJump = 0, holderFlips = 0, prevHolder = null;
  const adviceKinds = new Set();
  let adviceEmpty = 0, adviceSamples = 0;
  for (let t = range.t0; t <= range.t1; t += DT_SLOW) {
    const ix = D.indexAt(match, sc, t);
    for (const k of keys) {
      const v = ix[k].total;
      if (!Number.isFinite(v)) { add("danger", `t=${t} 危険度が NaN（${k}）`); continue; }
      if (v < 0 || v > 100) add("danger", `t=${t} 危険度が範囲外 ${v.toFixed(1)}（${k}）`);
      if (prevIdx) maxIdxJump = Math.max(maxIdxJump, Math.abs(v - prevIdx[k].total));
    }
    prevIdx = ix;
    const st = E.stateAt(match, sc, t);
    const holder = st.carrier ? `${st.carrier.team}#${st.carrier.no}` : null;
    if (prevHolder !== null && holder !== prevHolder) holderFlips++;
    prevHolder = holder;
    for (const team of keys) {
      const a = T.frameAnalysis(match, st, { team });
      adviceSamples++;
      if (!a || !a.suggestions || !a.suggestions.length) { adviceEmpty++; continue; }
      for (const s of a.suggestions) {
        adviceKinds.add(s.exploits);
        if (!Number.isFinite(s.severity)) add("advice", `t=${t} 助言の severity が NaN（${team}）`);
        if (typeof s.text !== "string" || !s.text) add("advice", `t=${t} 助言の本文が空（${team}）`);
      }
    }
  }
  if (adviceEmpty) add("advice", `助言が空の標本が ${adviceEmpty}/${adviceSamples} 件`);
  if (adviceKinds.size <= 1) warn.push(`助言の種類が ${adviceKinds.size} 種しか出ない（固まっている疑い）`);

  /* ---- 3) 記録イベントとの整合（全ゴールの直前が CRITICAL）---- */
  // 見る窓は、記録の 14 秒前から 1 秒あとまで。「球がゴールに着くまで」ではない（#248 で較正の試験をそろえる窓とは、
  // 終わりの意味が違う）。ここは空振りの見張りなので、そろえていない
  for (const ev of match.events.filter((e) => e.type === "goal")) {
    // ピークは鋭いので 1 秒刻みで見る（粗く刻むと山を跨いで見落とす）
    let peak = 0;
    for (let t = Math.max(range.t0, ev.t - 14); t <= ev.t + 1; t += 1) peak = Math.max(peak, D.indexAt(match, sc, t)[ev.team].total);
    // 窓の中に 1 点でも NaN が在れば、peak も NaN になる。線と比べる前に見る（NaN < 線 は偽で、合格に見える）
    if (!Number.isFinite(peak)) add("goal", `${ev.min} のゴール直前の危険度に NaN が在る`);
    else if (peak < D.CRIT_AT) add("goal", `${ev.min} のゴール直前に CRITICAL へ達していない（peak ${peak.toFixed(1)} < ${D.CRIT_AT}）`);
  }

  /* ---- 4) 形状帯（#135 エピック・未充足なので WARN）---- */
  // 帯の定義と判定は shape-probe.mjs の BANDS / shapeVerdicts が唯一の出所。
  // ここで閾値を書き直すと、ゲートと表示で基準がずれる。
  // 帯の外と「測れていない」は知らせるだけ。道具そのものが動かないときは、見ていないので違反にする
  const shape = {};
  try {
    const { shapeVerdicts, fmt } = await import("./shape-probe.mjs");
    for (const r of shapeVerdicts(match)) {
      (shape[r.team] ||= {})[r.key] = { v: r.values, n: r.n, verdict: r.verdict };
      if (r.verdict === "out") warn.push(`${r.team} ${r.label} ${fmt(r)}（#${r.issue}）`);
      if (r.verdict === "unmeasured") warn.push(`${r.team} の${r.label}が測れていない（${r.detail}）`);
    }
  } catch (e) { add("shape", `形状プローブを実行できない: ${e.message}`); }

  const j = judge(ng, KNOWN[id] || [], useLedger);
  judged.push(j);
  warnTotal += warn.length;
  const msgs = (list) => list.map((g) => g.msg);
  report.matches.push({
    id, samples, simSec: +simSec.toFixed(0), wallMs: +wallMs.toFixed(0), rtFactor: +rtFactor.toFixed(1),
    vMaxSeen: +vMaxSeen.toFixed(2), ballMaxStep: +ballMaxStep.toFixed(2), minPair: +minPair.toFixed(2), minPairAt,
    pairs, unpaired, maxIdxJump: +maxIdxJump.toFixed(1), holderFlips, adviceKinds: [...adviceKinds], shape,
    ng: msgs(j.fresh), known: msgs(j.known), worse: msgs(j.worse), gone: j.gone.map((r) => r.at), warn,
  });
}
// 一覧に、収録していない試合の名前が在れば不合格（書き誤りだと、その行はだれも見ない）
const ghosts = useLedger ? Object.keys(KNOWN).filter((id) => !Object.hasOwn(MATCHES, id)) : [];

/* ---- 出力 ---- */
const lines = (mark, list) => { for (const s of show(list)) console.log(`  ${mark} ${s}`); };
console.log(`# リプレイ評価（刻み ${DT}s / 解釈 ${DT_SLOW}s）`);
if (!useLedger) console.log(`この刻みの一覧は無い（${KNOWN_FILE} は ${KNOWN_DT} 秒の物）。分かっている違反も、新しい違反に数える`);
report.matches.forEach((m, i) => {
  const j = judged[i];
  console.log(`\n## ${m.id}`);
  console.log(`  走査 ${m.samples} 点（試合 ${m.simSec}s を ${(m.wallMs / 1000).toFixed(1)}s で計算 = 実時間の ${m.rtFactor}倍速） / 速さを比べた組 ${m.pairs}`);
  console.log(`  最大選手速度 ${m.vMaxSeen}m/s（上限 ${V_MAX}） / ボール最大 ${m.ballMaxStep}m/s / 最小ペア距離 ${m.minPair}m（${m.minPairAt}）`);
  console.log(`  危険度の最大跳び ${m.maxIdxJump}（${DT_SLOW}s あたり） / 保持者の交代 ${m.holderFlips} 回 / 助言の種類 ${m.adviceKinds.length}`);
  for (const k of Object.keys(m.shape)) {
    const cells = Object.entries(m.shape[k]).map(([key, v]) =>
      `${key}=${v.verdict === "unmeasured" ? `測定不能(n=${v.n})` : v.v.join("–")}`);
    console.log(`  形状 ${k}: ${cells.join(" / ")}`);
  }
  for (const w of m.warn) console.log(`  △ ${w}`);
  lines("・既知", j.known.map((g) => `#${g.issue}: ${g.msg}`));
  lines("・", j.lower.map((g) => `${rowOf(`${g.team}#${g.no}@${g.t}`, g.was)} の \`v\` を ${g.v.toFixed(2)} に下げてよい`));
  lines("✖", m.ng);
  lines("✖ 既知の値より高い:", j.worse.map((g) => `${g.msg}・一覧の値 ${g.was}`));
  lines("✖ 直ったのに一覧に残る:", m.gone);
  const rows = useLedger ? rowsToWrite(j) : [];
  if (rows.length) {
    console.log(`  まず直す。直せないと決まった物だけ、\`issue\` と \`reason\` を書いて足す（${KNOWN_FILE}）`);
    lines("  ", rows);
  }
  if (j.gone.length) {
    console.log(`  一覧から消す行（${KNOWN_FILE}）`);
    lines("  ", j.gone.map((r) => rowOf(r.at, r.v)));
  }
});
for (const id of ghosts) console.log(`\n✖ 一覧に、収録していない試合の名前が在る: ${id}（${KNOWN_FILE}）`);

const sum = (k) => judged.reduce((s, j) => s + j[k].length, 0);
const code = exitOf([...judged.map((j) => j.bad.length), ...(ghosts.length ? [ghosts.length] : [])]);
console.log(`\n${code ? "不合格" : "合格"} — 不合格の元: 新規 ${sum("fresh")}／高くなった ${sum("worse")}／直ったのに残る ${sum("gone")}`
  + `${ghosts.length ? `／無い試合の名前 ${ghosts.length}` : ""}。知らせるだけ: 既知 ${sum("known")}／未充足の帯 ${warnTotal}。刻み ${DT} 秒・見た試合 ${judged.length}`);
console.log(`止まっている選手なら、約 ${((V_MAX + V_SLACK) * DT).toFixed(1)}m より小さい飛びは見えない`);
if (JSON_OUT) { writeFileSync(JSON_OUT, JSON.stringify(report, null, 1)); console.log(`JSON: ${JSON_OUT}`); }
process.exit(code);
