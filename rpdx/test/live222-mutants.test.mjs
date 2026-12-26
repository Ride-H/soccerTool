// #222 直した行を 1 つずつ戻すと、対応する確かめが必ず落ちる（確かめに「見る力」があることを、毎回見る）。
// 戻し方は、src の文を読み込むときに差し替える（src のファイルは書き換えない）。
// 差し替える文が src に 1 か所だけ無ければ、戻し方が古いので、その試験は例外で落ちる。
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SRC_ORDER } from "./load.mjs";
import { freshMaker, loadCtx, MUT } from "./live222.mjs";
import { CHECKS, CLAMP, FLAG, MARK, UNDO, firstBad } from "./live222-checks.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fresh = freshMaker(join(here, "..", "src"), SRC_ORDER);
const ctx = loadCtx(here, fresh());
const L = "live.mjs", E = "engine.mjs", G = "generic.mjs", I = "inputs.mjs";
// 見本の名前を見ない行は、1 つ目の合わない所で止める（例外で止まるのも「落ちた」。中身は firstBad）
const falls = (c, mk) => firstBad(() => CHECKS[c](mk, ctx)) !== null;

// [戻す形の名前, { ファイル: [[いまの文, 戻した文]] }, 落ちるはずの確かめ, 落ちなければならない見本の名前（在るときだけ。合わない所の文の始まり）]
const MUTANTS = [
  /* ---- 印と、試合を作るときの決まり ---- */
  ["終わりちょうど・過ぎた入力を、終わりの 1 秒前にしない", { [L]: [["return { i, raw: t, t: t >= b ? b - R.engine.PLACE_BACK : t < a ? a : t };", "return { i, raw: t, t: t > b ? b : t < a ? a : t };"]] }, ["clockAndMinute"]],
  ["区切りで入れた交代を、時刻で置く", { [L]: [["if (isSub && r.brk === true && (r.p === \"h3\" || r.p === \"h4\")) return { i, t: a };", ""]] }, ["addedTime"]],
  ["区切りの前後 1 秒の入力を、時刻だけで決める", { [L]: [["if (Math.abs(t - T.h3.start) <= 1 || Math.abs(t - T.h4.start) <= 1) return Math.min(i, markedIdx(s));", ""]] }, ["breakEntries"]],
  ["区切りの交代を、本編の印で持つ（1 秒前に収まる）", { [L]: [["if (m === 0 && t >= T.h3.start) return { p: \"h3\", brk: true };", "if (m === 0 && t >= T.h3.start) return { p: \"h2\" };"]] }, ["breakSubs"]],
  ["h1 の印を、本編と読まない", { [L]: [["const idxOf = (T, r) => (r.p === \"h1\" ? 0 : PK3.includes(r.p)", "const idxOf = (T, r) => (PK3.includes(r.p)"]] }, ["mismatch"]],
  ["その試合に無いピリオドの印も使う", { [L]: [["const X = base.time.h3 && base.time.h4 ? base.time : null;", "const X = base.time;"]] }, ["mismatch"]],
  ["時計合わせで区切りを越えても、開始の印を付けない", { [L]: [["if (last.t > b) { if (!clock.some((c) => c.p === k)) add.push(k); }", "if (last.t > b) { }"]] }, ["breakSync"]],
  ["時計合わせで戻しても、付けた印を外さない", { [L]: [["else if (PK3.indexOf(k) > held && clock.some((c) => c.p === k && c.synced))", "else if (false)"]] }, ["breakSync"]],
  ["区切りの交代を、開始の印を残す理由に数える", { [L]: [["if ((x.p === \"h3\" || x.p === \"h4\") && x.brk !== true) m = Math.max(m, PK3.indexOf(x.p));", "if (x.p === \"h3\" || x.p === \"h4\") m = Math.max(m, PK3.indexOf(x.p));"]] }, ["breakSync"]],
  ["後半の終わりの区切りの交代を、延長の記録に数える", { [L]: [["(x.p === \"h3\" && x.brk !== true) || x.p === \"h4\").length;", "x.p === \"h3\" || x.p === \"h4\").length;"]] }, ["selectAndDrop"]],
  ["延長前半の終わりの区切りの交代を、延長の記録に数えない", { [L]: [["(x.p === \"h3\" && x.brk !== true) || x.p === \"h4\").length;", "(x.p === \"h3\" || x.p === \"h4\") && x.brk !== true).length;"]] }, ["selectAndDrop"]],
  ["延長の記録の時刻を、ミリ秒で丸めない", { [L]: [["const x = p === \"h3\" || p === \"h4\" ? { ...e, t: ms(ev.t), p } : { ...e, p };", "const x = { ...e, p };"]] }, ["addedTime"]],
  ["取り消しを、保存した時刻だけで選ぶ", { [L]: [["subLast = a.i > b.i || (a.i === b.i && a.t >= b.t);", ""]] }, ["orderAndUndo"]],
  ["取り消しで、一覧の最後を消す", { [L]: [["if (T) { iEv = lastPlaced(T, s.events, false); iSub = lastPlaced(T, s.subs, true); }", ""]] }, ["orderAndUndo"], UNDO],
  ["並べる順を、保存した時刻だけにする", { [L]: [[".sort((x, y) => x.k.i - y.k.i || x.k.t - y.k.t)", ".sort((x, y) => x.r.t - y.r.t)"]] }, ["orderAndUndo"]],
  ["同じ時刻の交代を入れた順に当てるのを、延長前半の始まりから後だけにする", { [E]: [["same = LX ? LX.h2.end - E.PLACE_BACK : Infinity;", "same = LX ? LX.h3.start : Infinity;"]] }, ["addedTime"], [`${CLAMP}（つながった 2 つ）`]],
  ["読み込んだ記録に付いていた、作りの時刻の印と同じ名前の項目を外さない", { [L]: [["{ ...without(ev, [\"atEnd\"]), t, min:", "{ ...ev, t, min:"]] }, ["mismatch"], ["goal", "corner"].map((k) => `${MARK}（延長あり・${k}・true）: 世界`)],
  /* ---- 「分」・向き・印 ---- */
  ["「分」を、入力のときに作った値のままにする", { [L]: [["events.push(pl ? { ...without(ev, [\"atEnd\"]), t, min: R.subs.tToLabel(base, t), ...(late ? { atEnd: true } : {}) } : { ...ev, t });", "events.push(pl ? { ...without(ev, [\"atEnd\"]), t, ...(late ? { atEnd: true } : {}) } : { ...ev, t });"]] }, ["clockAndMinute"]],
  ["ピリオドの始まりちょうどの交代を 45'・90'・105' と書く", { [L]: [["const min = t === X.h2.start ? \"46'\" : t === X.h3.start ? \"91'\" : t === X.h4.start ? \"106'\" : R.subs.tToLabel(base, t);", "const min = R.subs.tToLabel(base, t);"]] }, ["clockAndMinute"]],
  ["攻める向きを、後半より前かだけで決める", { [L]: [["base.dir[ev.team][R.engine.halfOf(base, t) === 1 ? \"h1\" : \"h2\"] : 1;", "base.dir[ev.team][t < H2 ? \"h1\" : \"h2\"] : 1;"]] }, ["goalDirection"]],
  ["「試合終了」の印を、後半の終わりに置く", { [L]: [["events.push({ t: X ? X.h4.end : END, type: \"fulltime\", label: \"試合終了\" });", "events.push({ t: END, type: \"fulltime\", label: \"試合終了\" });"]] }, ["marksAndClock"]],
  ["延長の開始の印を足さない", { [L]: [["if (X) events.push({ t: X.h3.start, type: \"halftime\", label: \"後半終了 — 延長へ\" },", "if (X && false) events.push({ t: X.h3.start, type: \"halftime\", label: \"後半終了 — 延長へ\" },"]] }, ["marksAndClock"]],
  ["L.stateAt の時刻を、後半の終わりで止める", { [L]: [["const t = clamp(L.tAt(s, wallMs), 0, E.playedRange(match).t1);", "const t = clamp(L.tAt(s, wallMs), 0, match.time.h2.end);"]] }, ["marksAndClock"]],
  /* ---- 区切りで切るもの ---- */
  ["本編の終わりで、球を置く時間を切らない", { [L]: [["const held = (h) => (X ? Math.min(h, END - t) : h);", "const held = (h) => h;"]] }, ["breakEntries"]],
  ["本編の終わりの近くでも、中央へ戻す球を置く", { [L]: [["const back = !X || t + RESTART <= END - 5;", "const back = true;"]] }, ["lateGoal"]],
  ["延長の球を置く時間を、ピリオドの終わりで切らない", { [L]: [["const held = (h) => Math.min(h, pe - t);", "const held = (h) => h;"]] }, ["breakEntries"]],
  ["延長の終わりの近くでも、中央へ戻す球を置く", { [L]: [["const back = () => { if (t + RESTART <= pe - 5) put({ t: t + RESTART, x: 0, y: 0, hold: 6 }); };", "const back = () => { put({ t: Math.min(t + RESTART, pe - 5), x: 0, y: 0, hold: 6 }); };"]] }, ["lateGoal"]],
  ["球の、出来事の前の点を、ピリオドの始まりより前へも打つ", { [L]: [["const put = (a) => { if (a.t >= ps) ballAnchors.push({ ...a, leave: LEAVE }); };", "const put = (a) => { ballAnchors.push({ ...a, leave: LEAVE }); };"]] }, ["startGoal"]],
  ["得点のあとの喜びの動きを、次のピリオドでも効かせる", { [E]: [["N.smooth(clamp((40 - dtc) / 12)) * E.cutGain(match, c.t, t, true);", "N.smooth(clamp((40 - dtc) / 12));"]] }, ["breakEntries"]],
  ["保持を攻めた側に決める幅を、ピリオドの始まりで切らない", { [E]: [["if (ev.type === \"goal\") forcedWins.push({ t0: Math.max(te - 24, lo), t1: Math.min(ev.t + 1, hi), team: ev.team });", "if (ev.type === \"goal\") forcedWins.push({ t0: ev.t - 24, t1: ev.t + 1, team: ev.team });"]] }, ["startGoal"]],
  ["延長の開始の 0〜6 秒を、キックオフのチームに決めない", { [E]: [["forcedWins.push({ t0: k0, t1: k0 + 6, team: ko.team, kickoff: true });", ""]] }, ["breakEntries"]],
  ["コーナーの集まりを、次のピリオドでも効かせる", { [E]: [["if (LX) { w *= E.cutGain(match, ev.t, t, true); if (w < 0.01) continue; }", ""]] }, ["breakCrowd"]],
  ["警告のあとの保持の幅を、ピリオドの終わりで切らない", { [E]: [["forcedWins.push({ t0: ev.t + 0.5, t1: Math.min(ev.t + 16, hi), team: opp });", "forcedWins.push({ t0: ev.t + 0.5, t1: ev.t + 16, team: opp });"]] }, ["forcedClip"]],
  ["警告のあとの壁を、次のピリオドでも作る", { [E]: [["if (E.cutGain(match, ev.t, t, false) === 0) continue;", ""]] }, ["breakCrowd"]],
  ["延長の警告の置き場がコーナーの旗でも、壁を作る", { [E]: [["if (LX && ev.t >= LX.h3.start && Math.abs(spot.x) > 52 && Math.abs(spot.y) > 33) continue;", ""]] }, ["flagWall"], FLAG.map((x) => x[0])],
  ["勢いの先読みと後読みを、区切りで止めない", { [E]: [["if (T) { a = Math.max(a, spanLo(T, t)); b = Math.min(b, spanHi(T, t)); }", ""]] }, ["startGoal"]],
  ["得点のあと 45 秒の決まりを、ピリオドの終わりで切らない", { [E]: [["tt <= g + 45 && (!LX || tt < spanHi(LX, g)))", "tt <= g + 45)"]] }, ["breakEntries"]],
  ["効き目を、区切りで一度に 0 にする", { [E]: [["return fade && hi - t < 3 ? N.smooth((hi - t) / 3) : 1;", "return 1;"]] }, ["breakEntries"]],
  ["試合の終わりでも、効き目を下げる", { [E]: [["const spanHi = (T, te) => (te < T.h3.start ? T.h3.start : te < T.h4.start ? T.h4.start : Infinity);", "const spanHi = (T, te) => (te < T.h3.start ? T.h3.start : te < T.h4.start ? T.h4.start : T.h4.end);"]] }, ["marksAndClock"]],
  /* ---- 流れの曲線・球の離れる秒数 ---- */
  ["影響を、直前の出来事より前から始める", { [L]: [["const S = prevT != null && prevT >= lead ? prevT : ps +", "const S = ps +"]] }, ["flowShape"]],
  ["着くのを遅らせない", MUT["着くのを遅らせない"], ["flowShape"]],
  ["ピリオドの終わりの 1 秒前に、流れの点を打たない", { [L]: [["    at.add(pe - 1);\n", ""]] }, ["flowShape"]],
  ["試合の終わりにも、流れの 0 の点を打つ", { [L]: [["if (!last) possessionKP.push([pe, 0]);", "possessionKP.push([pe, 0]);"]] }, ["flowShape"]],
  ["後半の終わりの 1 秒前にも、流れの点を打つ", { [L]: [["    possessionKP.push([END, 0]);\n    if (X) {\n", "    if (X) { const kp = possessionKP.slice().sort((a, b) => a[0] - b[0]); possessionKP.push([END - 1, kp[kp.length - 1][1]]); }\n    possessionKP.push([END, 0]);\n    if (X) {\n"]] }, ["selectKeepsPast"]],
  ["終わりちょうど・過ぎた記録の流れの点を、置いた時刻（終わりの 1 秒前）で作る", { [L]: [["tm = late ? END : t;", "tm = t;"]] }, ["selectKeepsPast"]],
  ["本編の最後の球の点に、離れる秒数を入れない", MUT["本編の最後の球の点に、離れる秒数を入れない"], ["selectKeepsPast"]],
  ["離れる秒数を、全部の試合に入れる", { [E]: [["if (a.leave == null) {", "if (false) {"], ["list.push({ t: a.t, x: a.x, y: a.y, leave: a.leave });", "list.push({ t: a.t, x: a.x, y: a.y, leave: a.leave ?? 12 });"],
    ["if (a.hold) list.push({ t: a.t + a.hold, x: a.x, y: a.y, leave: a.leave });", "if (a.hold) list.push({ t: a.t + a.hold, x: a.x, y: a.y, leave: a.leave ?? 12 });"]] }, ["recordedMatches", "plainLive"]],
  ["本編のコーナーのあとも、流れを閉じる", { [L]: [["        possessionKP.push([tm, (ev.team === kA ? +1 : -1) * 0.7]);\n      }\n", "        possessionKP.push([tm, (ev.team === kA ? +1 : -1) * 0.7]);\n        possessionKP.push([Math.min(tm + 60, END), 0]);\n      }\n"]] }, ["plainLive"]],
  ["旗の前に壁を作らない決まりを、延長の無いライブにも効かせる", { [E]: [["if (LX && ev.t >= LX.h3.start && Math.abs(spot.x) > 52", "if (Math.abs(spot.x) > 52"]] }, ["plainLive"], ["ホームのコーナーの 4.5 秒あとの警告", "アウェイのコーナーの 4.5 秒あとの警告"]],
  ["同じ時刻の交代を入れた順に当てるのを、延長つきのライブのほかにも効かせる", { [E]: [["same = LX ? LX.h2.end - E.PLACE_BACK : Infinity;", "same = LX ? LX.h2.end - E.PLACE_BACK : -Infinity;"]] }, ["plainLive", "rosterKept"], ["ハーフタイムのつながった交代 2 つ", ...Object.keys(ctx.pins.roster)]],
  ["本編にも、決まった時刻の流れの点を打つ", { [L]: [["    possessionKP.push([END, 0]);\n    if (X) {\n", "    possessionKP.push([END, 0]);\n    for (let g = 300; g < END; g += 300) pin(g);\n    if (X) {\n"]] }, ["plainLive"]],
  /* ---- 時計と試合定義・延長を選ぶ／やめる ---- */
  ["延長の記録があっても、名簿の差し替えで延長を外す", { [L]: [["if (L.extraCount(s) === 0 && !s.clock.some((c) => c.p === \"h3\" || c.p === \"h4\")) return dropExtra(s, cfg);", "if (true) return dropExtra(s, cfg);"]] }, ["mismatch"]],
  ["延長をやめても、記録の印を外さない", { [L]: [["events: s.events.map((e) => without(e, [\"p\"])).sort((a, b) => a.t - b.t),", "events: s.events.slice().sort((a, b) => a.t - b.t),"]] }, ["selectAndDrop"]],
  ["延長をやめても、時計の開始の印を外さない", { [L]: [["clock: s.clock.map((c) => (c.p === \"h3\" || c.p === \"h4\" || c.synced ? without(c, [\"p\", \"synced\"]) : c)) });", "clock: s.clock });"]] }, ["selectAndDrop"]],
  ["延長をやめても、試合定義に extra: false を残す", { [L]: [["return dropExtra(s, without(s.cfg, [\"extra\"]));", "return dropExtra(s, { ...s.cfg, extra: false });"]] }, ["selectAndDrop"]],
  ["延長を選んだとき、終わりで入れてあった交代を、区切りの交代にしない", { [L]: [["subs: s.subs.map((x) => (x.t >= end ? { ...x, p: \"h3\", brk: true } : { ...x, p: \"h2\" })) },", "subs: s.subs.map((x) => ({ ...x, p: \"h2\" })) },"]] }, ["breakSubs"]],
  ["アディショナルタイムを変えたとき、区切りの交代の時刻も動かす", { [L]: [["return !d[i] || (isSub && r.brk === true) ? r : { ...r, t: ms(r.t + d[i]) };", "return !d[i] ? r : { ...r, t: ms(r.t + d[i]) };"]] }, ["addedTime"]],
  ["アディショナルタイムを変えたとき、延長の記録を動かさない", { [L]: [["return snapToEnd({ ...s, cfg, events: s.events.map(mv(false)), subs: s.subs.map(mv(true)), clock }, T0.h2.end, T1.h2.end);", "return snapToEnd({ ...s, cfg }, T0.h2.end, T1.h2.end);"]] }, ["addedTime"]],
  ["止まった時計を、どこにあっても新しい終わりへ合わせる", { [L]: [["if (last.rate || !(last.t >= oldEnd) || last.t === newEnd ||", "if (last.rate || last.t === newEnd ||"]] }, ["addedTime"]],
  /* ---- 保存と読み込み ---- */
  ["時計合わせの目印を、保存のときに落とす", { [L]: [["...(c.synced ? { synced: true } : {}) })),", "})),"]] }, ["breakSync"]],
  ["前の版の記録: 区切りちょうどの出来事を、次のピリオドと読む", { [L]: [[": { ...e, p: e.t === T.h3.start ? \"h2\" : e.t === T.h4.start ? \"h3\" : PK3[byTime(T, e.t)] }));", ": { ...e, p: PK3[byTime(T, e.t)] }));"]] }, ["savedByOlder"]],
  ["前の版の記録: 区切りちょうどの交代を、区切りの交代にしない", { [L]: [[": x.t === T.h3.start ? { ...x, p: \"h3\", brk: true } : x.t === T.h4.start ? { ...x, p: \"h4\", brk: true }\n", "\n"]] }, ["savedByOlder"]],
  ["前の版の記録: 延長の記録も印も無い時計を、後半の終わりへ合わせない", { [L]: [["if (running || L.extraCount({ events, subs }) === 0) t = T.h3.start;", "if (running) t = T.h3.start;"]] }, ["savedByOlder"]],
  ["前の版の記録: 動いたまま区切りを過ぎた時計を、終わりちょうどへ合わせない", { [L]: [["if (running) t = T.h4.start;", "if (false) t = T.h4.start;"]] }, ["savedByOlder"]],
  ["前の版の記録: 区切りを過ぎた時計に、開始の印を付けない", { [L]: [["for (const k of add) clock.push({ wall, t, rate: 0, p: k, synced: true });", ""]] }, ["savedByOlder"]],
  /* ---- 入口の検査 ---- */
  ["出来事の印 p を検査しない", { [I]: [["if (isObj(ev)) oneOf(at(q, \"p\"), ev.p, PERIODS, true);", ""]] }, ["mismatch"]],
  ["交代の印 p を検査しない", { [I]: [["        oneOf(at(q, \"p\"), s.p, PERIODS, true);\n", ""]] }, ["mismatch"]],
  ["交代の brk を検査しない", { [I]: [["if (s.brk != null && s.brk !== true) e(at(q, \"brk\"), \"true ではありません\");", ""]] }, ["mismatch"]],
  ["時計の目印を検査しない", { [I]: [["if (c.synced != null && c.synced !== true) e(at(q, \"synced\"), \"true ではありません\");", ""]] }, ["mismatch"]],
  /* ---- 自作の試合 ---- */
  ["自作の延長つきの試合に、印と中央の球を足さない", { [G]: [["if (time.h3 && !cfg.ballAnchors && !cfg.possessionKP) {", "if (false) {"]] }, ["customMatch"]],
  ["球の点や流れの点を自分で渡した試合にも、印を足す", { [G]: [["if (time.h3 && !cfg.ballAnchors && !cfg.possessionKP) {", "if (time.h3) {"]] }, ["customMatch"]],
  ["延長の無い自作の試合にも、終わりに中央の球を足す", { [G]: [["} else events.push({ t: time.h2.end, type: \"fulltime\", label: \"試合終了\" });", "} else { events.push({ t: time.h2.end, type: \"fulltime\", label: \"試合終了\" }); ballAnchors.push({ t: time.h2.end, x: 0, y: 0, hold: 6 }); }"]] }, ["customMatch"]],
];

for (const [name, patches, checks, must] of MUTANTS) {
  test(`#222 戻すと落ちる: ${name}`, () => {
    const mk = () => fresh(patches);
    mk();                                   // 差し替える文が見つからなければ、ここで例外になる（戻し方が古い）
    const lines = [];
    const fell = checks.filter((c) => {
      if (!must) return falls(c, mk);
      try { const bad = CHECKS[c](mk, ctx); lines.push(...bad); return bad.length > 0; } catch { return true; }      // 例外で止まるのも「落ちた」に数える
    });
    assert.deepEqual(fell, checks, "戻しても落ちない確かめがある（見る力が無い）");
    if (must) assert.deepEqual(must.filter((w) => !lines.some((x) => x.startsWith(`${w}: `))), [], "戻しても落ちない見本がある（見る力が無い）");
  });
}
test("#222 戻す形の名前が重なっていない・確かめの名前が在る", () => {
  assert.equal(new Set(MUTANTS.map((m) => m[0])).size, MUTANTS.length);
  assert.deepEqual(MUTANTS.flatMap((m) => m[2]).filter((c) => !CHECKS[c]), []);
  assert.equal(falls("orderAndUndo", fresh), false, "壊していない版を「落ちた」と言った（止める形 falls か firstBad の誤り）");
  assert.equal(firstBad(() => { throw new Error("見本"); }), "例外: 見本", "例外で止まった物を「落ちた」に数えていない");
});
