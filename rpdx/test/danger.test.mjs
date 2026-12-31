import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { RPDX, MATCH, MATCHES } from "./load.mjs";
import { arrival, peakToArrival } from "./goal-arrival.mjs";

const D = RPDX.danger, E = RPDX.engine;

test("脅威面 T(x,y): ゴール距離に単調・敵陣半面でほぼゼロ", () => {
  assert.ok(D.threatAt(-46, 0, -1) > D.threatAt(-30, 0, -1));
  assert.ok(D.threatAt(-30, 0, -1) > D.threatAt(-5, 0, -1));
  assert.ok(D.threatAt(30, 0, -1) < 0.02, "far half ~0");
  // 角度: 正面 > 同距離のサイド
  assert.ok(D.threatAt(-42, 0, -1) > D.threatAt(-48.5, 22, -1));
});

// 合成状態を直接作る（距離→危険度の関係性を単離検証）
const mkState = (players, ball, possession = 1) => ({
  half: 2, possession, ball: { ...ball, z: 0.11 },
  players: players.map(p => ({
    onPitch: true, entering: 0, role: p.role || "ST", team: p.team,
    no: p.no || 9, label: "T", x: p.x, y: p.y,
    attrs: p.attrs || { pac: 80, sta: 80, def: 70, att: 80, tec: 80, aer: 70 },
  })),
});

test("距離-危険度: 守備者が近づくほど危険度が下がる（CPR単調性）", () => {
  // ブラジル(攻撃方向 h2 = -X)のストライカーがPA内、守備者の距離を変化
  const striker = { team: "BRA", no: 9, x: -42, y: 2 };
  const vals = [];
  for (const dd of [20, 10, 5, 2]) {
    const st = mkState([
      striker,
      { team: "JPN", no: 4, x: -42 + dd, y: 2, role: "CB" },
    ], { x: -42, y: 2 });
    const ix = D.indexFor(MATCH, st, "BRA", {});
    vals.push(ix.total);
  }
  for (let i = 1; i < vals.length; i++) {
    assert.ok(vals[i] < vals[i - 1] + 1e-9, `defender closer -> danger down: ${vals.map(v => v.toFixed(1))}`);
  }
  // 上の行だけでは、守備者を見ていなくても（4 つが同じでも）通る（#248）
  assert.ok(vals[vals.length - 1] < vals[0], `いちばん近い 2m の値が、いちばん遠い 20m より低くない: ${vals.map(v => v.toFixed(1))}`);
});

test("距離-危険度: ゴールに近い攻撃者ほど危険（同一守備条件）", () => {
  const mk = (x) => mkState([
    { team: "BRA", no: 9, x, y: 0 },
    { team: "JPN", no: 4, x: x + 12, y: 6, role: "CB" },
  ], { x, y: 0 });
  const near = D.indexFor(MATCH, mk(-44), "BRA", {}).total;
  const far = D.indexFor(MATCH, mk(-20), "BRA", {}).total;
  assert.ok(near > far, `near=${near.toFixed(1)} far=${far.toFixed(1)}`);
});

test("GKトグル: 20人（既定）↔ 22人でGKが守備側に算入される", () => {
  const players = [
    { team: "BRA", no: 9, x: -46, y: 0 },
    { team: "JPN", no: 1, x: -51.5, y: 0, role: "GK" },
    { team: "JPN", no: 4, x: -20, y: 10, role: "CB" },
  ];
  const st = mkState(players, { x: -46, y: 0 });
  const without = D.indexFor(MATCH, st, "BRA", { includeGK: false }).total;
  const withGK = D.indexFor(MATCH, st, "BRA", { includeGK: true }).total;
  assert.ok(withGK < without, `GK included lowers danger: ${withGK.toFixed(1)} < ${without.toFixed(1)}`);
});

test("パスレーン: レーン上の守備者がPLVを下げる", () => {
  const base = [
    { team: "BRA", no: 9, x: -30, y: 0 },                       // carrier
    { team: "BRA", no: 22, x: -46, y: 6, role: "W" },           // receiver near goal
    { team: "JPN", no: 4, x: -20, y: 20, role: "CB" },          // 遠い守備者
  ];
  const open = D.indexFor(MATCH, mkState(base, { x: -30, y: 0 }), "BRA", {});
  const blocked = D.indexFor(MATCH, mkState([
    ...base,
    { team: "JPN", no: 22, x: -38, y: 3, role: "CB" },          // レーン上
  ], { x: -30, y: 0 }), "BRA", {});
  assert.ok(blocked.mods.PLV < open.mods.PLV,
    `PLV blocked ${blocked.mods.PLV.toFixed(1)} < open ${open.mods.PLV.toFixed(1)}`);
});

test("v2モジュール: 6モジュール(SDI/CPR/PLV/OVL/TPA/TRV)が揃い[0,100]", () => {
  const ix = D.indexAt(MATCH, null, 3510, {}).BRA;
  for (const m of D.MODULES) {
    assert.ok(m in ix.mods, `${m} が存在`);
    assert.ok(isFinite(ix.mods[m]) && ix.mods[m] >= 0 && ix.mods[m] <= 100.001, `${m}=${ix.mods[m]}`);
  }
  assert.deepEqual(D.MODULES, ["SDI", "CPR", "PLV", "OVL", "TPA", "TRV"]);
});

test("OVL 局所数的優位: ボール周辺の攻撃人数が増えると上がる", () => {
  const mk = (extra) => ({
    half: 2, possession: 1, ball: { x: -42, y: 0, z: 0.11 },
    carrier: { team: "BRA", no: 9, mode: "hold", u: 1 },
    players: [
      { onPitch: true, entering: 0, role: "ST", team: "BRA", no: 9, x: -42, y: 0, attrs: { pac: 84, sta: 80, def: 55, att: 87, tec: 87, aer: 66 } },
      ...extra,
      { onPitch: true, entering: 0, role: "CB", team: "JPN", no: 4, x: -48, y: 4, attrs: { pac: 71, sta: 79, def: 87, att: 58, tec: 74, aer: 85 } },
    ],
  });
  const alone = D.indexFor(MATCH, mk([]), "BRA", {}).mods.OVL;
  const supported = D.indexFor(MATCH, mk([
    { onPitch: true, entering: 0, role: "AM", team: "BRA", no: 20, x: -40, y: -3, attrs: { pac: 78, sta: 83, def: 64, att: 85, tec: 90, aer: 68 } },
    { onPitch: true, entering: 0, role: "W", team: "BRA", no: 7, x: -44, y: 5, attrs: { pac: 95, sta: 85, def: 45, att: 92, tec: 93, aer: 50 } },
  ]), "BRA", {}).mods.OVL;
  assert.ok(supported > alone, `数的優位でOVL上昇: ${supported.toFixed(1)} > ${alone.toFixed(1)}`);
});

test("TPA 持続圧力: 波状攻撃の継続で瞬時値より積み上がる／HTで持ち越さない", () => {
  // 56'失点前は後半で圧力が持続 → TPA>0
  const tpa = D.indexAt(MATCH, null, 3510, {}).BRA.mods.TPA;
  assert.ok(tpa > 0, `後半の持続圧力 TPA=${tpa.toFixed(1)} > 0`);
  // 後半開始直後(2882s)はハーフ跨ぎの持ち越しがない → 前半終了際より低い
  const justAfterHT = D.indexAt(MATCH, null, 2884, {}).BRA.mods.TPA;
  // この線は、区切りを外しても通る。区切りは esparg の「持続圧力は…1 度も読まない」が見る（#248）
  assert.ok(justAfterHT < 40, `HT直後は圧力リセット TPA=${justAfterHT.toFixed(1)}`);
});

test("TRV 侵攻速度: ボールが自ゴールへ急接近するカウンターで上がる", () => {
  // 佐野の29'独走（日本が-Xへ急進） → JPNのTRVが平常より高い
  let best = 0;
  for (let t = 1725; t <= 1735; t += 1) best = Math.max(best, D.indexAt(MATCH, null, t, {}).JPN.mods.TRV);
  const calm = D.indexAt(MATCH, null, 1200, {}).JPN.mods.TRV;
  assert.ok(best > calm, `カウンターでTRV上昇: ${best.toFixed(1)} > ${calm.toFixed(1)}`);
});

// 日本の 29 分は、記録の時刻では 62.0 で届かない（2027-01-01 の値）。約 1 秒後に球が着くときに届く（#248）
test("較正: 実試合の3失点は、球がゴールに着くまでに CRITICAL(≥75) へ到達", () => {
  const goals = MATCH.events.filter(e => e.type === "goal");
  assert.equal(goals.length, 3, "得点の数");
  for (const g of goals) {
    const peak = peakToArrival(MATCH, g);
    assert.notEqual(peak, null, `${g.min} ${g.team}: 球がゴールに着く時刻が見つからない`);
    const b = E.ballAt(MATCH, null, arrival(MATCH, g) - 0.1);   // 部品を通さずに、球の場所だけを見る
    assert.ok(Math.abs(b.x) < 52 || Math.abs(b.y) > 3.66, `${g.min} ${g.team}: 着く 0.1 秒前に、球がもうゴールに入っている（着く時刻が遅すぎる）`);
    assert.ok(peak >= D.CRIT_AT, `${g.min} ${g.team} ピーク危険度 ${peak.toFixed(1)} < ${D.CRIT_AT}`);
  }
});

// 値が正しいかは分からない。画面の値が、決めた 3 つの時刻の平均どおりかだけを見る（#248）
test("画面の値: その時刻・2.5 秒前・5 秒前の、3 つの平均と一致する", () => {
  const T = MATCH.time, goals = MATCH.events.filter((e) => e.type === "goal");
  assert.equal(goals.length, 3, "得点の数");
  for (const g of goals) {
    const start = g.t >= T.h2.start ? T.h2.start : E.playedRange(MATCH).t0;
    assert.ok(g.t - start > 5, `${g.min}: 始まりから 5 秒より後ろ`);   // 近いと、前半は始まりに詰まり、後半は前半の終わりが混ざる（#300）
    const xs = [0, 2.5, 5].map((d) => D.indexAt(MATCH, null, g.t - d, {})), sm = D.indexSmooth(MATCH, null, g.t, {});
    const v = xs.map((x) => x[g.team].total);
    assert.ok(Math.max(...v) - Math.min(...v) > 0.5, `${g.min}: 3 つの値が違う（同じだと、平均を見たことにならない）`);
    for (const k of E.teamKeys(MATCH)) {
      const mean = (f) => xs.reduce((a, x) => a + f(x[k]), 0) / 3, total = mean((x) => x.total);
      assert.ok(Math.abs(sm[k].total - total) <= 1e-9, `${g.min} ${k} total: ${sm[k].total} と ${total}`);
      for (const n of D.MODULES) assert.ok(Math.abs(sm[k].mods[n] - mean((x) => x.mods[n])) <= 1e-9, `${g.min} ${k} ${n}`);
      assert.equal(sm[k].status, total >= D.CRIT_AT ? "CRITICAL" : total >= D.WARN_AT ? "WARNING" : "OK", `${g.min} ${k} 段`);
    }
  }
});

// #278: 画面の「モデル」に出す「この試合の N 得点すべてで CRITICAL に届く」の文が、事実と合う。
// 試合・得点の数・「いつまでに」は、画面の表の文から読む（ここに写さない）。画面の文と同じ条件（20人・pace反映・仮定なし）で、1 秒おき ＋ 終わりの瞬間（球が着いた時刻か、得点の時刻）に見る
test("#278 画面の文: 収録した試合の全部の得点で、文のとおりの時までに CRITICAL に届く", () => {
  const ui = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "app", "ui.mjs"), "utf8");
  const facts = [...ui.matchAll(/"([\w-]+)": "この試合の(\d+)得点(?:（(\d+)分）)?([^"]*)"/g)];
  assert.ok(facts.length >= 4, `画面の表の文が少なすぎる（${facts.length}）— 読み方が壊れていないか確認`);
  // 始まりの字が違う行は、上の読み方では拾えない。黙って見ないままにせず、表の行と比べて落とす
  const rows = Object.keys(new Function(`return (${ui.match(/const CRIT_FACT = (\{[\s\S]*?\n {2}\});/)[1]})`)());
  assert.deepEqual(facts.map(([, id]) => id), rows, `画面の表に、文を読めない行が在る（表 ${rows.length} 行・読めた文 ${facts.length}）`);
  D.setGeomOnly(false);
  for (const [, id, count, min, rest] of facts) {
    const m = MATCHES[id];
    assert.ok(m, `${id}: 収録した試合に無い`);
    const goals = m.events.filter((e) => e.type === "goal"), sc = E.actualScenario(m);
    assert.equal(goals.length, Number(count), `${id}: 文の得点の数`);
    if (min) assert.deepEqual(goals.map((g) => parseInt(g.min, 10)), [Number(min)], `${id}: 文の分`);
    const arrive = rest.includes("球がゴールに着くまでに");
    assert.ok(arrive || rest.includes("得点の時刻までに"), `${id}: 「いつまでに」が読めない: ${rest}`);
    for (const g of goals) {
      const end = arrive ? arrival(m, g) : g.t;
      assert.notEqual(end, null, `${id} ${g.min} ${g.team}: 球がゴールに着く時刻が見つからない`);
      let peak = D.indexAt(m, sc, end, { includeGK: false })[g.team].total;
      for (let t = g.t - 30; t < end; t += 1) peak = Math.max(peak, D.indexAt(m, sc, t, { includeGK: false })[g.team].total);
      assert.ok(peak >= D.CRIT_AT, `${id} ${g.min} ${g.team}: ${peak.toFixed(1)} < ${D.CRIT_AT}`);
    }
  }
});

test("実試合: 指数は[0,100]・失点前に高危険・状態整合", () => {
  for (const t of [100, 1000, 1733, 3000, 3510, 4500, 5857, 6100]) {
    const ix = D.indexAt(MATCH, null, t, {});
    for (const k of ["JPN", "BRA"]) {
      const v = ix[k];
      assert.ok(v.total >= 0 && v.total <= 100, `${k} total ∈[0,100] @${t}`);
      for (const m of Object.values(v.mods)) assert.ok(isFinite(m) && m >= 0 && m <= 100.0001);
      const expected = v.total >= D.CRIT_AT ? "CRITICAL" : v.total >= D.WARN_AT ? "WARNING" : "OK";
      assert.equal(v.status, expected);
      assert.ok(Array.isArray(v.contrib) && v.contrib.length >= 9, "contrib list");
    }
  }
  // カゼミーロ弾直前: ブラジルの危険度が日本の平常時より高い
  const preGoal = D.indexAt(MATCH, null, 3510, {}).BRA.total;
  const calm = D.indexAt(MATCH, null, 1200, {}).JPN.total;
  assert.ok(preGoal > calm, `pre-goal BRA ${preGoal.toFixed(1)} > calm JPN ${calm.toFixed(1)}`);
  console.log(`    56'失点直前 BRA危険度=${preGoal.toFixed(1)} / 90+5直前=${D.indexAt(MATCH, null, 5857, {}).BRA.total.toFixed(1)}`);
});

test("ヒートマップ場: 有限・両符号・後半はブラジル脅威が-X側に集中", () => {
  const st = E.stateAt(MATCH, null, 3510);
  const f = D.fieldAt(MATCH, st, {});
  assert.equal(f.grid.length, f.nx * f.ny);
  let maxV = -1, maxI = -1, hasNeg = false;
  for (let i = 0; i < f.grid.length; i++) {
    assert.ok(isFinite(f.grid[i]));
    if (f.grid[i] > maxV) { maxV = f.grid[i]; maxI = i; }
    if (f.grid[i] < 0) hasNeg = true;
  }
  assert.ok(maxV > 0, "positive BRA threat exists");
  const cx = -52.5 + ((maxI % f.nx + 0.5) / f.nx) * 105;
  assert.ok(cx < 0, `BRA(h2, -X攻撃) 最大脅威セル x=${cx.toFixed(1)} < 0`);
  assert.equal(f.plus, "BRA");
  assert.ok(hasNeg, "守る側の脅威も、負の値で入っている");
  // 日本の得点（29 分）の時刻で、日本の脅威の側と、大きさの下限を見る。
  // 弱い確かめ: 見つかるのは「負の値が消える」「向きが逆」「約 1,700 分の 1 より小さくなる」だけ（いまの比は約 173、線は 0.1。2027-01-01 の値）。
  // 上の 3510 秒では、日本が自陣に居て、比は 0.0001 しかない（#248）
  const g = MATCH.events.find((e) => e.type === "goal" && e.team === "JPN"), st2 = E.stateAt(MATCH, null, g.t);
  const f2 = D.fieldAt(MATCH, st2, {}), dir = MATCH.dir.JPN[st2.half === 1 ? "h1" : "h2"];
  let hi = 0, lo = 0, li = -1;
  f2.grid.forEach((v, i) => { if (v > hi) hi = v; if (v < lo) { lo = v; li = i; } });
  const x2 = -52.5 + ((li % f2.nx + 0.5) / f2.nx) * 105;
  assert.ok(li >= 0 && x2 * dir > 0, `日本の最大脅威セル x=${x2.toFixed(1)} が、攻める側に無い`);
  assert.ok(-lo >= 0.1 * hi, `日本 ${(-lo).toFixed(3)} は、ブラジル ${hi.toFixed(3)} の 1 割に届かない`);
});

test("曲線: 決定論・キャッシュ一貫・シナリオで分岐", () => {
  D.clearCaches();
  const c1 = D.curve(MATCH, null, { step: 60 });
  D.clearCaches();
  const c2 = D.curve(MATCH, null, { step: 60 });
  assert.equal(c1.length, c2.length);
  for (let i = 0; i < c1.length; i++) {
    assert.equal(c1[i].v.BRA, c2[i].v.BRA);
    assert.equal(c1[i].v.JPN, c2[i].v.JPN);
  }
  // シナリオ: 66'交代なし（堂安続投）→ 少なくともどこかで曲線が変わる
  const S = RPDX.subs;
  const sc = S.fromActual(MATCH, "test");
  sc.subs.JPN = sc.subs.JPN.filter(s => !(s.out === 10));
  const c3 = D.curve(MATCH, sc, { step: 60 });
  let differs = false;
  for (let i = 0; i < c1.length; i++) if (Math.abs(c1[i].v.BRA - c3[i].v.BRA) > 1e-9 || Math.abs(c1[i].v.JPN - c3[i].v.JPN) > 1e-9) { differs = true; break; }
  assert.ok(differs, "scenario changes the curve");
});
