// #216 計算の控え（キャッシュ）の鍵 — 中身が違えば混ざらず、中身が同じなら使い回す。
// 「正しい値」は、控えを消して作り直すのではなく、別に読み込んだ世界（freshWorld）で作る。
// 控えの消し忘れがあっても、同じ間違いを両方でしないため。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";
import { RPDX, MATCH, MATCHES, SRC_ORDER } from "./load.mjs";

const { engine: E, danger: D, subs: S, sim: SIM, psy: PSY, duel: DUEL, physio: PHYS, tactics: T,
  opponent: OPP, policy: POL, generic: G, live: L } = RPDX;

const srcDir = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const scripts = SRC_ORDER.map((f) => new vm.Script(readFileSync(join(srcDir, f), "utf8"), { filename: join(srcDir, f) }));
// 何も計算していない、まっさらな世界（部品を全部読み込み直す。別の文脈にしないのは、文脈をまたぐと数倍遅いため）
const freshWorld = () => {
  const keep = globalThis.RPDX;
  try {
    delete globalThis.RPDX;
    for (const s of scripts) s.runInThisContext();
    assert.notEqual(globalThis.RPDX, keep);
    return globalThis.RPDX;
  } finally { globalThis.RPDX = keep; }
};
const clone = (x) => structuredClone(x);
const emptyAll = () => { for (const k of Object.keys(RPDX)) if (RPDX[k] && typeof RPDX[k].clearCaches === "function") RPDX[k].clearCaches(); };

// ずれが有限の数でなければ、測れていないとして落とす（NaN は if で偽になり、「ずれ 0」と見分けられないため）
const measured = (d, what) => { assert.ok(Number.isFinite(d), `測れていない: ${what}のずれが有限の数でない（${d}）。値に NaN などが混ざっている`); return d; };

// 位置（ピッチ上の全員 + ボール）のずれの最大［m］
const snap = (R, m, sc, ts) => ts.map((t) => {
  const st = R.engine.stateAt(m, sc, t);
  return { ball: [st.ball.x, st.ball.y], p: Object.fromEntries(st.players.filter((p) => p.onPitch).map((p) => [p.team + p.no, [p.x, p.y]])) };
});
const gap = (a, b) => {
  let mx = 0;
  a.forEach((x, i) => {
    assert.deepEqual(Object.keys(x.p).sort(), Object.keys(b[i].p).sort(), "ピッチ上の顔ぶれが同じ");
    for (const k of Object.keys(x.p)) mx = Math.max(mx, Math.hypot(x.p[k][0] - b[i].p[k][0], x.p[k][1] - b[i].p[k][1]));
    mx = Math.max(mx, Math.hypot(x.ball[0] - b[i].ball[0], x.ball[1] - b[i].ball[1]));
  });
  return measured(mx, "位置");
};
// 曲線のずれの最大［ポイント］
const curveGap = (a, b) => {
  assert.equal(a.length, b.length);
  let mx = 0;
  a.forEach((p, i) => { for (const k of Object.keys(p.v)) mx = Math.max(mx, Math.abs(p.v[k] - b[i].v[k])); });
  return measured(mx, "曲線");
};
const range = (a, b, d) => { const out = []; for (let t = a; t < b; t += d) out.push(t); return out; };

// 収録 4 試合で、交代を 1 件取り消すと結果が変わる仮定（17 通り）
const CASES = [
  ["wc2026-r32-bra-jpn", "JPN", 1], ["wc2026-r32-bra-jpn", "JPN", 2], ["wc2026-r32-bra-jpn", "BRA", 1],
  ["wc2026-r16-arg-egy", "ARG", 0], ["wc2026-r16-arg-egy", "ARG", 4], ["wc2026-r16-arg-egy", "EGY", 0], ["wc2026-r16-arg-egy", "EGY", 1],
  ["wc2026-final-esp-arg", "ESP", 1], ["wc2026-final-esp-arg", "ESP", 3], ["wc2026-final-esp-arg", "ESP", 4],
  ["wc2026-final-esp-arg", "ESP", 5], ["wc2026-final-esp-arg", "ARG", 3], ["wc2026-final-esp-arg", "ARG", 5],
  ["wc2026-sf-fra-esp", "FRA", 1], ["wc2026-sf-fra-esp", "FRA", 2], ["wc2026-sf-fra-esp", "FRA", 4], ["wc2026-sf-fra-esp", "ESP", 2],
];
const cancelSub = (R, id, team, i) => {
  const m = R.data.MATCHES[id];
  const sc = R.subs.withoutSub(m, R.subs.fromActual(m, "x"), team, i).scenario;
  delete sc.outcome;
  return [m, sc];
};

// 結果の中身は、1 通りにつき 1 回だけ計算して使い回す（計算の時間のほとんどが、これ）
const outcomes = new Map();
const outcomeOf = (c) => {
  if (!outcomes.has(c)) { const [m, sc] = cancelSub(RPDX, ...c); outcomes.set(c, clone(SIM.outcome(m, sc))); }
  return clone(outcomes.get(c));
};

/* ------------------------------ 結果が付いたあと ------------------------------ */

test("#216 結果が付く前に描いた時刻を、付いたあとに描き直しても、別に作った世界と同じ位置（17 通り）", () => {
  const off = {};
  for (const c of CASES) {
    const [m, sc] = cancelSub(RPDX, ...c), name = `${c[0]} ${c[1]} ${c[2] + 1} 件目の取り消し`, oc = outcomeOf(c);
    assert.ok(oc.added.length + oc.removed.length > 0, `${name}: 結果が変わる仮定で見ている`);
    emptyAll();
    const ts = range(300, E.playedRange(m).t1, 97.3);
    snap(RPDX, m, sc, ts);                                       // 結果が出る前に描く
    // 同じ物体に結果が付く。結果の計算はここでは挟まない（挟むと控えがあふれて空になり、古い値が残らないので、
    // 直っていないコードでも合格してしまう）
    sc.outcome = oc;
    const seen = snap(RPDX, m, sc, ts);
    const F = freshWorld(), [fm, fsc] = cancelSub(F, ...c);
    fsc.outcome = clone(oc);                                     // 結果の中身だけを写す（attach は呼ばない）
    const d = gap(seen, snap(F, fm, fsc, ts));
    if (d !== 0) off[name] = d;
  }
  assert.deepEqual(off, {}, "ずれた仮定と、ずれの最大［m］");
});

test("#216 画面と同じスレッドで計算した危険度の曲線が、別に作った世界の曲線と同じ（4 試合から 1 通りずつ）", () => {
  const opts = { step: 48, includeGK: false }, off = {};
  for (const c of [CASES[1], CASES[3], CASES[9], CASES[15]]) {   // 直す前のコードで、この 4 通りはどれもずれる
    const [m, sc] = cancelSub(RPDX, ...c), name = `${c[0]} ${c[1]} ${c[2] + 1} 件目の取り消し`, oc = outcomeOf(c);
    emptyAll();
    const before = D.curve(m, sc, opts);                         // 結果が付く前の計算（控えに残る。上と同じ理由で、結果の計算は挟まない）
    sc.outcome = oc;
    const seen = D.curve(m, sc, opts);
    // 作り直す側には、結果の前の計算をさせない（SIM.attach は中で結果の前の曲線を計算するので呼ばない）
    const F = freshWorld(), [fm, fsc] = cancelSub(F, ...c);
    fsc.outcome = clone(oc);
    const right = F.danger.curve(fm, fsc, opts), d = curveGap(seen, right);
    if (d !== 0) off[name] = d;
    assert.ok(curveGap(before, right) > 1, `${name}: 結果の前と後で曲線が違う`);
  }
  assert.deepEqual(off, {}, "ずれた仮定と、ずれの最大［ポイント］");
});

/* ------------------------------ 鍵の中身 ------------------------------ */

// エンジンが知っている項目を全部持つ仮定。末端の値を 1 つずつ変えて調べる
const RICH = () => ({
  id: "sim-1", label: "題", actual: false, __notified: true,
  subs: { JPN: [{ t: 3000, out: 10, in: 2, min: "50'" }], BRA: [{ t: 3600, out: 7, in: 26, min: "60'" }] },
  lineup: { JPN: { phases: [{ from: 0, shape: "3421", assign: { GK: 1, LCB: 3 } }, { from: 2700, shape: "433", assign: { GK: 1, LCB: 4 } }] } },
  tweaks: { BRA: { ST: { dx: 0.02, dy: -0.1 } } },
  outages: { BRA: [{ t: 4000, no: 5, kind: "red-card", reshape: "10_441" }] },
  shockGoals: [{ t: 1800, team: "JPN", kind: "deflection" }],
  removeGoals: [{ t: 1700, team: "JPN" }],
  editAnchors: [{ t: 3140, team: "JPN", no: 15, x: 3.5, y: -2, sigma: 6 }],
  editFrom: 3140,
  editBall: [{ t: 3140, x: 1, y: 2 }],
  attrOverrides: { JPN: { 15: { pac: 60, sta: 70, def: 50, att: 51, tec: 52, aer: 53 } } },
  nameOverrides: { JPN: { 15: { name: "name", ja: "名前", label: "札" } } },
  opponentHt: { team: "BRA", archetype: "mass", staff: 30, stages: 4, toolShare: 0.4, fieldShare: 0.6 },
  outcome: {
    sig: 12345, events: [{ t: 1800, type: "goal", team: "JPN", no: null, sim: true, shock: true, kind: "deflection", label: "題", detail: "説明" }],
    score: { JPN: 1, BRA: 0 }, removed: [{ t: 1700, team: "JPN", no: 9, reason: "理由" }], added: [],
    suppress: [{ t0: 1674, t1: 1760 }], ballAnchors: [{ t: 1800, x: 52.2, y: 0.4, hold: 4 }],
    playerAnchors: [{ t: 1792, team: "JPN", no: 9, x: 24, y: 1, sigma: 7 }],
    teamDelta: { JPN: { lambda: 0.4, added: 0, deltaPct: 3 } }, actualScore: { JPN: 1, BRA: 2 },
  },
  futureField: { nested: [1, "1", { deep: true }] },             // エンジンが知らない項目も、鍵には入る
});
const leavesOf = (root) => {
  const out = [], stack = [[root, []]];
  while (stack.length) {
    const [v, path] = stack.pop();
    if (v !== null && typeof v === "object") for (const k of Object.keys(v)) stack.push([v[k], [...path, k]]);
    else out.push(path);
  }
  return out;
};
const withLeaf = (root, path, f) => {
  const x = clone(root);
  let o = x;
  for (const k of path.slice(0, -1)) o = o[k];
  o[path.at(-1)] = f(o[path.at(-1)]);
  return x;
};
const bump = (v) => (typeof v === "number" ? v + 1 : typeof v === "string" ? v + "x" : typeof v === "boolean" ? !v : 7);
const SKIPPED = (p) => ["id", "label", "actual", "__notified"].includes(p[0]) || (p[0] === "subs" && p[3] === "min");
const KNOWN = ["subs", "lineup", "tweaks", "outages", "shockGoals", "removeGoals", "editAnchors", "editFrom", "editBall",
  "attrOverrides", "nameOverrides", "opponentHt"];

test("#216 鍵: 中身の末端の値を 1 つ変えるたびに別の鍵になる（入れないと決めた項目だけは同じ）", () => {
  const base = RICH(), k0 = E.cacheKey(MATCH, base), p0 = E.planCacheKey(MATCH, base);
  assert.equal(E.cacheKey(MATCH, clone(base)), k0, "中身が同じなら、別の物体でも同じ鍵");
  const world = new Map([[k0, "もとの中身"]]), plan = new Map([[p0, "もとの中身"]]);
  const paths = leavesOf(base);
  for (const f of KNOWN) assert.ok(paths.some((p) => p[0] === f), `${f} を調べている`);
  for (const p of ["name", "ja", "label"]) assert.ok(paths.some((q) => q.join(".") === `nameOverrides.JPN.15.${p}`), `名前の上書きの ${p} を調べている`);
  for (const path of paths) {
    const name = path.join("."), x = withLeaf(base, path, bump);
    const k = E.cacheKey(MATCH, x), p = E.planCacheKey(MATCH, x);
    if (SKIPPED(path) || ["shockGoals", "removeGoals"].includes(path[0])) assert.equal(k, k0, `${name} は鍵に入れない`);
    else { assert.ok(!world.has(k), `${name} を変えた鍵が、${world.get(k)} と同じ`); world.set(k, name); }
    // 結果を作る側の控え（policy）の鍵は、結果を除き、得点の足し引きの指定を入れる
    if (SKIPPED(path) || path[0] === "outcome") assert.equal(p, p0, `${name} は結果を作る側の鍵に入れない`);
    else { assert.ok(!plan.has(p), `${name} を変えた結果を作る側の鍵が、${plan.get(p)} と同じ`); plan.set(p, name); }
  }
});

test("#216 鍵: 型の違い・区切りのずれを混ぜない。空の入れ物と「結果なし」の 4 つの書き方は同じ", () => {
  const key = (x) => E.cacheKey(MATCH, { subs: { JPN: [], BRA: [] }, ...x });
  const vals = [0, -0, NaN, 1, "1", "", "0", null, true, false, undefined, Infinity, -1, "N", "n1;", [0], [1, 1], [[1], 1], [1, [1]],
    ["a", "bc"], ["ab", "c"], ["a", "sb"], ["as", "b"], [{ a: 1 }], { a: 1 }, { a: "1" }, { b: 1 }, { a: { b: 1 } }, { a: 1, b: 1 }, { "a1:b": 1 }, { "an1;b": 1 }, [null], [{}], [[]]];
  const seen = new Map([[key({}), "無い"]]);
  for (const v of vals) {
    const k = key({ z: v }), name = JSON.stringify(v) + " " + typeof v + (Object.is(v, -0) ? " -0" : "");
    if (name.startsWith("[[]]")) { assert.equal(k, key({ z: [{}] }), "並びの中の空の入れ物どうしは同じ"); continue; }
    assert.ok(!seen.has(k), `${name} と ${seen.get(k)} が同じ鍵`);
    seen.set(k, name);
  }
  for (const v of [{}, [], { a: {} }, { a: [], b: { c: {} } }]) assert.equal(key({ z: v }), key({}), `空の入れ物 ${JSON.stringify(v)}`);
  assert.equal(key({ attrOverrides: { BRA: {} } }), key({}), "能力値を戻したあとに空の入れ物が残っても同じ");
  for (const outcome of [undefined, null, { sig: 0, events: [{ t: 1 }] }]) assert.equal(key({ outcome }), key({}), "結果なし");
  assert.notEqual(key({ outcome: { sig: 1 } }), key({}), "結果あり");
  // 交代の表示用の分（min）は入れないが、チームの記号が min のときの交代は入れる（min は記号に使える）
  const subsOfMin = (t) => key({ subs: { min: [{ t, out: 10, in: 2 }], BRA: [] } });
  assert.notEqual(subsOfMin(3000), subsOfMin(3131), "記号が min のチームの交代が、鍵に入っていない");
  // 項目の並び順には依らない
  assert.equal(key({ a: 1, b: { x: 1, y: 2 } }), key({ b: { y: 2, x: 1 }, a: 1 }));
  // 決まった型でない中身は、同じ中身かを確かめられないので混ぜない
  for (const v of [new Map([[1, 2]]), new Set([1]), () => 1, Symbol("s"), new Date(0)]) assert.notEqual(key({ z: v }), key({ z: v }), String(typeof v));
});

test("#216 鍵: 直下の項目を替えた・足した・消した・名前だけ替えたことを、同じ物体でも見つける", () => {
  const sc = { subs: { JPN: [], BRA: [] }, a: 5 };
  const k0 = E.cacheKey(MATCH, sc);
  assert.equal(E.cacheKey(MATCH, sc), k0);
  sc.a = 6; const k1 = E.cacheKey(MATCH, sc);
  sc.b = 7; const k2 = E.cacheKey(MATCH, sc);
  delete sc.a; const k3 = E.cacheKey(MATCH, sc);
  delete sc.b; sc.c = 7; const k4 = E.cacheKey(MATCH, sc);       // 名前だけが違い、値は同じ
  assert.equal(new Set([k0, k1, k2, k3, k4]).size, 5);
  sc.d = 1;
  assert.notEqual(E.cacheKey(MATCH, sc), k4);
  delete sc.d;
  assert.equal(E.cacheKey(MATCH, sc), k4, "いちばん後ろの項目を消した");
  delete sc.c; sc.a = 5;
  assert.equal(E.cacheKey(MATCH, sc), k0, "元の中身に戻せば元の鍵");
});

test("#216 鍵: 収録した試合の「実試合」と、編集していない仮定は、同じ鍵になる", () => {
  // 交代の写し方は 2 つで違う（実試合は項目を全部・仮定は t・out・in だけ）。交代に項目が増えると、ここで分かる
  for (const m of Object.values(MATCHES))
    assert.equal(E.cacheKey(m, E.actualScenario(m)), E.cacheKey(m, S.fromActual(m, "x")), `${m.meta.id}: 同じ世界なのに鍵が分かれ、同じ計算を 2 回する`);
});

// 直す前のコード（v1.4.1）で出した値
const PINNED = {
  "wc2026-r32-bra-jpn": [-1522396563, "-1522396563|0||||"],
  "wc2026-r16-arg-egy": [94188482, "94188482|0||||"],
  "wc2026-final-esp-arg": [1536550032, "1536550032|0||||"],
  "wc2026-sf-fra-esp": [-1533684084, "-1533684084|0||||"],
  "wc2026-r32-bra-jpn JPN 3": [920705495, "920705495|-90412180||||"],
  "wc2026-r16-arg-egy EGY 2": [1250514015, "1250514015|-1062462753||||"],
  "wc2026-final-esp-arg ARG 6": [-1991318887, "-1991318887|-112087835||||"],
  "wc2026-sf-fra-esp ESP 3": [1871703830, "1871703830|1051899665||||"],
  "全部の項目": [-1913153690, "-1913153690|12345|BRA:mass:30:4|e3140:1:szs2kxb1:h2a|JPN15:60,70,50,51,52,53;|JPN15|"],
  "仮定なし": [0, "0|0||||"],
};

test("#216 鍵: scenarioHash と scenarioKey の値は変えない", () => {
  const v = (sc) => [E.scenarioHash(sc), E.scenarioKey(sc)];
  const got = {};
  // 表に値がある 4 試合だけを見る（収録の試合が増えても、この試験は変えなくてよい）
  for (const id of new Set(CASES.map((c) => c[0]))) got[id] = v(E.actualScenario(MATCHES[id]));
  for (const c of [CASES[1], CASES[6], CASES[12], CASES[16]]) {  // 結果が付いた仮定（試合ごとに 1 つ）
    const w = cancelSub(RPDX, ...c)[1];
    w.outcome = outcomeOf(c);
    got[`${c[0]} ${c[1]} ${c[2] + 1}`] = v(w);
  }
  got["全部の項目"] = v(RICH());
  got["仮定なし"] = v(null);
  assert.deepEqual(got, PINNED);
});

/* ------------------------------ 漏れていた控え ------------------------------ */

test("#216 名前の上書き: 選手の欄と、交代で退く途中の両方に、いまの名前が出る", () => {
  emptyAll();
  const sub = MATCH.subsActual.JPN[0], base = S.fromActual(MATCH, "x");
  const named = (o) => { const sc = S.fork(MATCH, base); sc.nameOverrides = { JPN: { [sub.out]: o } }; return sc; };
  const at = (sc, t) => { const p = E.stateAt(MATCH, sc, t).players.find((q) => q.team === "JPN" && q.no === sub.out); return [p.name, p.ja, p.label, p.onPitch]; };
  const orig = MATCH.teams.JPN.squad.find((p) => p.no === sub.out);
  for (const o of [{ name: "First", ja: "一つ目", label: "一" }, { name: "Second", ja: "二つ目", label: "二" },
    { name: "Second", ja: "二つ目", label: "三" }, { name: "Third" }]) {
    const sc = named(o), want = [o.name, o.ja || o.name, o.label || orig.label];
    assert.deepEqual(at(sc, sub.t - 5), [...want, true], "交代の前");
    assert.deepEqual(at(sc, sub.t + 5), [...want, false], "退く途中");
    assert.deepEqual(at(sc, sub.t + 29), [...want, false], "退き終わる直前");
  }
  assert.deepEqual(at(base, sub.t + 5), [orig.name, orig.ja, orig.label, false], "上書きが無ければ名簿の名前");
});

test("#216 走行距離: 同じ番号・同じ中身の仮定でも、試合が違えば混ざらない", () => {
  emptyAll();
  const ids = ["wc2026-final-esp-arg", "wc2026-sf-fra-esp"], F = freshWorld();
  const nos = ids.map((id) => Object.values(MATCHES[id].teams.ESP.phases[0].assign));
  const no = nos[0].find((n) => nos[1].includes(n) && n !== 1);
  const got = ids.map((id) => E.distanceCovered(MATCHES[id], { subs: {} }, "ESP", no, 600));
  const right = ids.map((id) => freshWorld().engine.distanceCovered(F.data.MATCHES[id], { subs: {} }, "ESP", no, 600));
  assert.notEqual(right[0], right[1]);
  assert.deepEqual(got, right);
});

test("#216 控えの全部: ID・仮定・選手の番号・時刻が同じで、試合だけが違うとき、どの計算も前の試合の値を出さない", async () => {
  emptyAll();
  const ids = ["wc2026-final-esp-arg", "wc2026-sf-fra-esp"], team = "ESP";
  // 2 つの試合に同じ ID を付ける（中身はまったく違う）
  const pair = () => ids.map((id) => { const m = clone(MATCHES[id]); m.meta.id = "same-id"; return m; });
  const scen = () => ({ subs: {}, opponentHt: { team, archetype: "mass" } });
  const [a, b] = pair();
  const start = [a, b].map((m) => Object.values(m.teams[team].phases[0].assign));
  const no = start[0].find((n) => start[1].includes(n) && n !== 1);
  const goals = [a, b].flatMap((m) => m.events.filter((e) => e.type === "goal").map((e) => e.t)).filter((t) => t < E.playedRange(b).t1 - 60);
  assert.ok(goals.length >= 2);
  const ts = [...goals.flatMap((t) => [t - 20, t - 3, t + 1, t + 6, t + 20, t + 45, t + 58]), ...range(200, 5400, 331.7)];
  const state = (R, m, sc, t) => { const st = R.engine.stateAt(m, sc, t); return [st.players.filter((p) => p.team === team).map((p) => [p.no, p.x, p.y, p.onPitch]), st.ball, st.score[team]]; };
  const line = (R, m, sc, f) => ts.map((t) => R.engine[f](m, sc, team, t));
  // HT 修正は、この 2 試合では同じ値になるので、下の試験（toolShare・fieldShare）で見る
  const probes = {
    "最終ライン": (R, m, sc) => line(R, m, sc, "defensiveLineAt"),
    "オフサイドの境目": (R, m, sc) => line(R, m, sc, "offsideLineAt"),
    "保持の並び": (R, m, sc) => R.engine.chainStats(m, sc),
    "パスのつながり": (R, m, sc) => R.engine.passNetwork(m, sc, 3000)[team].pairs,
    "走行距離": (R, m, sc) => R.engine.distanceCovered(m, sc, team, no, 300),
    "危険度の曲線": (R, m, sc) => R.danger.curve(m, sc, { step: 300 }).map((p) => p.v[team]),
    "ファウル": (R, m, sc) => R.duel.foulsOf(m, sc).map((f) => [f.t, f.x, f.y]),
    "局面の時間": (R, m, sc) => R.tactics.phaseShares(m, sc)[team],
    "守備の平均": (R, m, sc) => R.tactics.defenseProfile(m, sc, { step: 600 }).conceded[team],
    "情報の圧": (R, m, sc) => ts.map((t) => R.opponent.iflAt(m, sc, t)),
    "心理": (R, m, sc) => ts.map((t) => R.psy.playerAt(m, sc, team, no, t)),
    "流れの曲線": (R, m, sc) => R.psy.momentumCurve(m, sc, 600),
    "選手の集計": (R, m, sc) => R.physio.summary(m, sc, team, no, { step: 60 }),
    "選手の集計（分けて計算）": (R, m, sc) => new Promise((res) => R.physio.summaryAsync(m, sc, team, no, res, { step: 61 })),
  };
  const run = async (R, m, sc) => { const out = {}; for (const [k, f] of Object.entries(probes)) out[k] = JSON.stringify(await f(R, m, sc)); return out; };
  const sa = scen(), sb = scen(), F = freshWorld(), [, fb] = pair(), fsb = scen();
  // 位置は、同じ時刻を 2 つの試合で続けて描く（1 つだけ覚える控えも見る）
  for (const t of ts) {
    const pa = state(RPDX, a, sa, t), pb = state(RPDX, b, sb, t);
    assert.deepEqual(pb, state(F, fb, fsb, t), `位置 t=${t}`);
    assert.notDeepEqual(pa, pb, `2 つの試合の位置が違う時刻で見ている t=${t}`);
  }
  const gotA = await run(RPDX, a, sa), gotB = await run(RPDX, b, sb), right = await run(F, fb, fsb);
  for (const k of Object.keys(probes)) {
    assert.notEqual(gotA[k], right[k], `${k}: 2 つの試合で値が違うものを見ている`);
    assert.equal(gotB[k], right[k], `${k}: 前の試合の値が出ていない`);
  }
});

test("#216 HT 修正: toolShare と fieldShare だけを変えても、前の値が出ない", () => {
  emptyAll();
  const team = MATCH.possessionPlus, mk = (R, o) => { const s = R.subs.fromActual(R.data.MATCH, "x"); s.opponentHt = { team, staff: 40, stages: 4, ...o }; return s; };
  const seen = new Set();
  for (const o of [{ toolShare: 0.1, fieldShare: 0.1 }, { toolShare: 0.9, fieldShare: 0.1 }, { toolShare: 0.9, fieldShare: 0.95 }]) {
    const c = E.htCorrectionOf(MATCH, mk(RPDX, o), team), F = freshWorld(), f = F.engine.htCorrectionOf(F.data.MATCH, mk(F, o), team);
    assert.deepEqual([c.delaySec, c.blendSec], [f.delaySec, f.blendSec]);
    seen.add(c.delaySec + "|" + c.blendSec);
  }
  assert.equal(seen.size, 3, "3 つとも違う値になる組み合わせで見ている");
});

test("#216 似た編集: 足し算では同じ印になる別の編集を、続けて見ても混ざらない", () => {
  emptyAll();
  // scenarioHash は t×7 + out×131 + in×977 の足し算なので、t を 131、out を 7 ずらすと同じ値になる
  const a = { subs: { JPN: [{ t: 3000, out: 14, in: 6 }], BRA: [] } }, b = { subs: { JPN: [{ t: 3131, out: 7, in: 6 }], BRA: [] } };
  assert.equal(E.scenarioKey(a), E.scenarioKey(b));
  const ts = [3100, 3400, 4000];
  snap(RPDX, MATCH, a, ts);
  const F = freshWorld();
  assert.equal(gap(snap(RPDX, MATCH, b, ts), snap(F, F.data.MATCH, clone(b), ts)), 0);
  // 結果の署名も足し算: 時刻が 131 秒・番号が 7 違う得点どうしが同じ署名になる
  const oc = (t, no) => { const base = S.fromActual(MATCH, "x"); base.outcome = { sig: 1, events: [{ t, type: "goal", team: "JPN", no }], suppress: [], ballAnchors: [], playerAnchors: [] }; return base; };
  assert.notEqual(E.cacheKey(MATCH, oc(1000, 14)), E.cacheKey(MATCH, oc(1131, 7)));
  assert.equal(E.scoreAt(MATCH, 1100, oc(1000, 14)).JPN, 1);
  assert.equal(E.stateAt(MATCH, oc(1000, 14), 1100).score.JPN, 1);
  assert.equal(E.stateAt(MATCH, oc(1131, 7), 1100).score.JPN, 0);
});

test("#216 能力値と名前を続けて 2 回変えても、別に作った世界と同じ", () => {
  emptyAll();
  const ts = range(4200, 5200, 97.3);
  const edit = (R, m, sc, a) => { const n = R.subs.fork(m, sc); n.attrOverrides = { JPN: { 15: a } }; n.nameOverrides = { JPN: { 15: { name: "n" + a.sta } } }; return n; };
  let sc = S.fromActual(MATCH, "x");
  snap(RPDX, MATCH, sc, ts);
  for (const a of [{ sta: 40, pac: 45 }, { sta: 95, pac: 90 }]) {
    sc = edit(RPDX, MATCH, sc, a);
    const F = freshWorld(), fm = F.data.MATCH, fsc = edit(F, fm, F.subs.fromActual(fm, "x"), a);
    assert.equal(gap(snap(RPDX, MATCH, sc, ts), snap(F, fm, fsc, ts)), 0);
    assert.equal(E.stateAt(MATCH, sc, 4200).players.find((p) => p.team === "JPN" && p.no === 15).name, "n" + a.sta);
  }
});

test("#216 入れない項目を変えても、控えを使う関数の答えは変わらない", () => {
  emptyAll();
  const sub = MATCH.subsActual.JPN[0];
  const mk = (R, x) => { const sc = R.subs.fromActual(R.data.MATCH, "x"); sc.shockGoals = [{ t: 1000, team: "JPN", kind: "manual" }]; return Object.assign(sc, x); };
  const answer = (R, sc) => {
    const m = R.data.MATCH, st = R.engine.stateAt(m, sc, sub.t + 200);
    return JSON.stringify([st.players.map((p) => [p.team, p.no, p.x, p.y, p.name]), st.ball, st.score, R.danger.curve(m, sc, { step: 300 }),
      R.engine.passNetwork(m, sc, 3000).JPN.pairs, R.engine.distanceCovered(m, sc, "JPN", 15, 300)]);
  };
  const right = answer(freshWorld(), mk(RPDX, {}));
  for (const x of [{}, { id: "other" }, { label: "別の題" }, { __notified: true }, { shockGoals: [] }, { removeGoals: [{ team: "BRA", t: 1 }] },
    { subs: { ...S.fromActual(MATCH, "x").subs, JPN: MATCH.subsActual.JPN.map((s) => ({ ...s, min: "表示だけ" })) } }]) {
    const sc = mk(RPDX, x);
    assert.equal(E.cacheKey(MATCH, sc), E.cacheKey(MATCH, mk(RPDX, {})), `${Object.keys(x)} は鍵に入れない`);
    assert.equal(answer(RPDX, sc), right, `${Object.keys(x)} を変えても答えは同じ`);
  }
});

test("#216 結果を作る側の控え: 同じ物体の指定を変えても、別の試合に使っても、古い結果が出ない", () => {
  emptyAll();
  const key = (R, m, sc, team) => R.policy.objective(m, sc, team);
  const mk = (R, x) => Object.assign(R.subs.fromActual(R.data.MATCH, "x"), x);
  const sc = mk(RPDX, {}), a = key(RPDX, MATCH, sc, "JPN");
  sc.shockGoals = [{ t: 1000, team: "JPN", kind: "manual" }];    // 同じ物体の、直下の項目だけを替える
  const b = key(RPDX, MATCH, sc, "JPN");
  const F = freshWorld();
  assert.equal(b, key(F, F.data.MATCH, mk(F, { shockGoals: [{ t: 1000, team: "JPN", kind: "manual" }] }), "JPN"));
  assert.ok(b - a > 0.5, `1 点足した仮定は目的の値が上がる（${a} → ${b}）`);
  // 同じ中身なら作り直さない。件数に上限があり、あふれて作り直しても値は変わらない
  const real = SIM.outcome;
  let made = 0;
  SIM.outcome = (...args) => { made++; return real(...args); };
  try {
    assert.equal(key(RPDX, MATCH, mk(RPDX, { shockGoals: clone(sc.shockGoals) }), "JPN"), b);
    assert.equal(made, 0, "中身が同じなら、別の物体でも控えを使う");
    for (const t of range(200, 900, 10)) key(RPDX, MATCH, mk(RPDX, { shockGoals: [{ t, team: "BRA", kind: "manual" }] }), "JPN");
    assert.equal(made, 70);
    assert.equal(key(RPDX, MATCH, sc, "JPN"), b);
    assert.equal(made, 71, "控えの件数に上限がある");
  } finally { SIM.outcome = real; }
});

/* ------------------------------ 試合の番号 ------------------------------ */

const TS = range(600, 5400, 487.3);

test("#216 ライブ: 得点と交代を足した直後の位置が、別に作った世界と同じ", () => {
  const build = (R, n) => {
    const LV = R.live;
    let s = LV.withClock(LV.create(R.generic.template()), "start", 0);
    if (n > 0) s = LV.withEvent(s, { t: 1500, type: "goal", team: "TMA", no: 9 });
    if (n > 1) s = LV.withSub(s, { t: 2000, team: "TMB", out: 9, in: 15 });
    const m = LV.matchOf(s);
    return [m, R.engine.actualScenario(m)];
  };
  emptyAll();
  for (const n of [0, 1, 2]) {
    const F = freshWorld();
    assert.equal(gap(snap(RPDX, ...build(RPDX, n), TS), snap(F, ...build(F, n), TS)), 0, `${n} 件足した直後`);
  }
});

test("#216 試合の番号: ID が同じで中身の違う 2 つの試合を、控えを消さずに続けて描いても混ざらない", () => {
  emptyAll();
  const mk = (R, f) => { const c = R.generic.template(); c.home.formation = f; const m = R.generic.createMatch(c); return [m, R.engine.actualScenario(m)]; };
  const a = mk(RPDX, "433"), b = mk(RPDX, "352");
  assert.equal(a[0].meta.id, b[0].meta.id);
  for (const [x, f] of [[a, "433"], [b, "352"], [a, "433"]]) {
    const F = freshWorld();
    assert.equal(gap(snap(RPDX, ...x, TS), snap(F, ...mk(F, f), TS)), 0, f);
  }
  assert.notEqual(E.cacheKey(...a), E.cacheKey(...b));
  // 同じ物体の ID だけが変わったときも、別の試合として扱う
  const k = E.cacheKey(...a);
  a[0].meta.id += "-2";
  assert.notEqual(E.cacheKey(...a), k);
});

test("#216 名簿の編集: その場で書き換えても、計算の途中で書き換えても、前の名簿の控えが出ない", async () => {
  const mk = (R) => { const m = R.generic.templateMatch(); return [m, R.subs.fromActual(m, "x")]; };
  const edits = [{ no: 23 }, { pos: "GK" }];
  emptyAll();
  const [m, sc] = mk(RPDX);
  snap(RPDX, m, sc, TS);
  for (const [i, patch] of edits.entries()) {
    const no = i ? 23 : 10, opts = { step: 30 + 10 * i, includeGK: false };   // 刻みを変えて、前の回の控えに当たらないようにする
    const k = E.cacheKey(m, sc);
    // 計算の途中（最初の一区切りのあと）で名簿を直す
    let edited = false;
    await new Promise((res) => D.curveAsync(m, sc, opts, () => { if (!edited) { edited = true; assert.ok(G.editEntry(m, "TMA", no, patch).ok); } }, res));
    assert.ok(edited);
    const F = freshWorld(), [fm, fsc] = mk(F);
    for (let j = 0; j <= i; j++) assert.ok(F.generic.editEntry(fm, "TMA", j ? 23 : 10, edits[j]).ok);
    assert.equal(gap(snap(RPDX, m, sc, TS), snap(F, fm, fsc, TS)), 0, "位置");
    // 途中で書き換わった計算の曲線は、直したあとの鍵では引かれない
    const F2 = freshWorld(), [fm2, fsc2] = mk(F2);
    for (let j = 0; j <= i; j++) F2.generic.editEntry(fm2, "TMA", j ? 23 : 10, edits[j]);
    snap(F2, fm2, fsc2, TS);                                     // 計算の順番をそろえる
    assert.equal(curveGap(D.curve(m, sc, opts), F2.danger.curve(fm2, fsc2, opts)), 0, "曲線");
    assert.notEqual(E.cacheKey(m, sc), k, "編集が成功したら番号が替わる");
  }
  const k = E.cacheKey(m, sc);
  assert.equal(G.editEntry(m, "TMA", 5, { no: 23 }).ok, false);
  assert.equal(E.cacheKey(m, sc), k, "断ったときは番号を替えない");
});

test("#216 試合の番号: エンジンが無い所でも名簿の編集は動く", () => {
  const real = RPDX.engine;
  const m = G.templateMatch();
  try { delete RPDX.engine; assert.ok(G.editEntry(m, "TMA", 9, { name: "エース" }).ok); } finally { RPDX.engine = real; }
  assert.equal(m.teams.TMA.squad.find((p) => p.no === 9).ja, "エース");
});

/* ------------------------------ 上限 ------------------------------ */

const cpuMs = (f) => { const a = process.cpuUsage(); f(); const b = process.cpuUsage(a); return (b.user + b.system) / 1000; };

test("#216 上限: 深い入れ子・大きい項目でも例外を出さず、すぐにやめて、混ぜない", () => {
  const deep = () => { let x = { v: 1 }; for (let i = 0; i < 200000; i++) x = i & 1 ? [x] : { x }; return x; };
  const big = { "20MB の文字": () => "あ".repeat(20 * 1024 * 1024), "20MB の並び": () => Array.from({ length: 2500000 }, (_, i) => i),
    "深さ 200,000": deep, "たくさんの小さい物体": () => Array.from({ length: 300000 }, (_, i) => ({ i })) };
  const mk = (z) => ({ ...S.fromActual(MATCH, "x"), z });
  for (const [name, make] of Object.entries(big)) {
    const a = mk(make()), b = mk(make());
    let ka, kb;
    const ms = Math.min(cpuMs(() => { ka = E.cacheKey(MATCH, a); }), cpuMs(() => { kb = E.cacheKey(MATCH, b); }));
    assert.ok(ms <= 100, `${name}: 鍵を作る CPU 時間 ${ms.toFixed(1)}ms`);
    assert.notEqual(ka, kb, `${name}: 同じ中身でも、物体ごとに別の番号`);
    assert.equal(E.cacheKey(MATCH, a), ka, `${name}: 変えなければ同じ番号`);
    a.tweaks = { JPN: { ST: { dx: 0.01, dy: 0 } } };
    const k2 = E.cacheKey(MATCH, a);
    delete a.tweaks;
    const k3 = E.cacheKey(MATCH, a);
    assert.equal(new Set([ka, k2, k3]).size, 3, `${name}: 直下の項目を変えた・消したら、新しい番号`);
  }
  // 値も正しい（遅くなるだけ）
  const F = freshWorld(), x = mk(deep());
  assert.equal(gap(snap(RPDX, MATCH, x, [1000, 4000]), snap(F, F.data.MATCH, F.subs.fromActual(F.data.MATCH, "x"), [1000, 4000])), 0);
  // 深さの境目: 上限までは中身で引き、超えたら物体ごと
  const nest = (n) => { let v = 1; for (let i = 0; i < n; i++) v = [v]; return v; };
  const lim = E.KEY_LIMITS.depth;
  assert.equal(E.cacheKey(MATCH, mk(nest(lim - 1))), E.cacheKey(MATCH, mk(nest(lim - 1))));
  assert.notEqual(E.cacheKey(MATCH, mk(nest(lim))), E.cacheKey(MATCH, mk(nest(lim))));
});

test("#216 上限: 表があふれても値は正しく、使っているシナリオの番号は変わらず、曲線の控えも残る", () => {
  const real = { ...E.KEY_LIMITS };
  assert.deepEqual(real, { depth: 64, chars: 1048576, entries: 2000, totalChars: 33554432 });
  const opts = { step: 600, includeGK: false };
  const mk = (R, sta) => { const sc = R.subs.fromActual(R.data.MATCH, "x"); sc.attrOverrides = { JPN: { 15: { sta } } }; return sc; };
  const fits = 5;
  for (const small of [{ entries: fits }, { totalChars: 0 }]) {
    emptyAll();
    const cur = mk(RPDX, 41), k0 = E.cacheKey(MATCH, cur), curve = D.curve(MATCH, cur, opts);
    const text1 = JSON.stringify(cur).length;                    // 1 件分のおよその文字数
    try {
      Object.assign(E.KEY_LIMITS, small.totalChars === 0 ? { totalChars: text1 * fits } : small);
      const old = mk(RPDX, 42), kOld = E.cacheKey(MATCH, old);
      for (let i = 0; i < 40; i++) {
        const sc = mk(RPDX, 50 + i);
        const at = snap(RPDX, MATCH, sc, [5000]);
        if (i % 13 === 0) { const F = freshWorld(); assert.equal(gap(at, snap(F, F.data.MATCH, mk(F, 50 + i), [5000])), 0, `${i} 件目`); }
        assert.equal(E.cacheKey(MATCH, cur), k0, "使っているシナリオ");
      }
      assert.equal(E.cacheKey(MATCH, mk(RPDX, 41)), k0, "使っている中身は、表に残っている");
      assert.equal(D.curve(MATCH, cur, opts), curve, "曲線の控えがそのまま引ける");
      assert.equal(E.cacheKey(MATCH, old), kOld, "捨てられても、その物体の番号は変わらない");
      assert.notEqual(E.cacheKey(MATCH, mk(RPDX, 42)), kOld, "使っていない古いものは捨てられている");
      // 取り込みを断ったときと同じ: 計算の控えを消しても、番号は変わらない（番号で引く曲線の控えが空にならない）
      E.clearCaches();
      assert.equal(E.cacheKey(MATCH, cur), k0, "控えを消しても、同じ中身は同じ番号");
      assert.equal(D.curve(MATCH, cur, opts), curve);
    } finally { Object.assign(E.KEY_LIMITS, real); }
  }
});

test("#216 番号: 控えを消したあとに別の中身を引いても、前の番号を使い回さない", () => {
  const mk = (sta) => { const sc = S.fromActual(MATCH, "x"); sc.attrOverrides = { JPN: { 15: { sta } } }; return sc; };
  const seen = new Map();
  for (let i = 0; i < 6; i++) {
    const k = E.cacheKey(MATCH, mk(60 + i));
    assert.ok(!seen.has(k), `${i} 件目が ${seen.get(k)} 件目と同じ番号`);
    seen.set(k, i);
    emptyAll();
  }
  // 控えを消せば、物体ごとの覚えも消える（深い所を書き換えた物体も、いまの中身で引き直す）
  const deep = mk(60);
  E.cacheKey(MATCH, deep);
  deep.attrOverrides.JPN[15].sta = 61;
  E.clearCaches();
  assert.equal(E.cacheKey(MATCH, deep), E.cacheKey(MATCH, mk(61)));
  const m2 = structuredClone(MATCH), k2 = E.cacheKey(m2, mk(60)), k1 = E.cacheKey(MATCH, mk(60));
  assert.ok(seen.has(k1), "控えを消しても、試合の番号は変わらない");
  assert.notEqual(k1, k2, "写した試合は別の番号");
});

/* ------------------------------ 分けて計算するもの ------------------------------ */

test("#216 計算の途中で結果が付いても、始めの写しで最後まで計算し、始めの鍵で控える", async () => {
  const [id, team, i] = CASES[1], opts = { step: 48, includeGK: false }, oc = outcomeOf(CASES[1]);
  emptyAll();
  const F = freshWorld(), [fm, fsc] = cancelSub(F, id, team, i);
  const right = F.danger.curve(fm, fsc, opts);                   // 結果なしのまま計算した曲線
  const F2 = freshWorld(), [fm2, fsc2] = cancelSub(F2, id, team, i); fsc2.outcome = clone(oc);
  const right2 = F2.danger.curve(fm2, fsc2, opts);               // 結果つきの曲線
  assert.ok(curveGap(right, right2) > 1);

  const [m, sc] = cancelSub(RPDX, id, team, i);
  const got = await new Promise((res) => D.curveAsync(m, sc, opts, () => { sc.outcome = oc; }, res));
  assert.equal(curveGap(got, right), 0, "返る値");
  const plain = cancelSub(RPDX, id, team, i)[1];
  assert.equal(D.curve(m, plain, opts), got, "始めの中身の鍵に残る");
  assert.equal(curveGap(D.curve(m, sc, opts), right2), 0, "結果つきの鍵には残っていない");

  // 選手の集計も同じ（得点の再現に出る選手 = 位置が結果で変わる選手で見る）
  const pa = oc.playerAnchors[0] || { team, no: MATCH.events.find((e) => e.type === "goal" && e.team === "JPN").no };
  const fs = F.physio.summary(fm, fsc, pa.team, pa.no), fs2 = F2.physio.summary(fm2, fsc2, pa.team, pa.no);
  assert.notDeepEqual({ ...fs }, { ...fs2 }, "結果の前と後で集計が違う選手で見ている");
  const sc3 = cancelSub(RPDX, id, team, i)[1];
  const p = new Promise((res) => PHYS.summaryAsync(m, sc3, pa.team, pa.no, res));
  sc3.outcome = oc;                                              // 最初の一区切りのあと
  assert.deepEqual({ ...(await p) }, { ...fs }, "返る値");
  assert.deepEqual({ ...PHYS.summary(m, plain, pa.team, pa.no) }, { ...fs }, "始めの中身の鍵に残る");
  assert.deepEqual({ ...PHYS.summary(m, sc3, pa.team, pa.no) }, { ...fs2 }, "結果つきの鍵には残っていない");
});

test("#216 S.fork: エンジンが知っている項目を、すべて引き継ぐ", () => {
  // コードが読む項目の名前を、コードから集める（項目が増えたら、ここも増える）
  const names = new Set();
  for (const f of SRC_ORDER) for (const m of readFileSync(join(srcDir, f), "utf8").matchAll(/\bscenario\.([A-Za-z_]\w*)/g)) names.add(m[1]);
  for (const k of ["id", "label", "actual", "outcome", "__notified"]) names.delete(k);
  assert.deepEqual([...names].sort(), [...KNOWN].sort(), "この試験の RICH に、知っている項目が全部ある");
  const src = RICH(), copy = S.fork(MATCH, src);
  for (const k of names) {
    assert.deepEqual(copy[k], src[k], k);
    if (typeof src[k] === "object") assert.notEqual(copy[k], src[k], `${k} は写し（元の物体を共有しない）`);
  }
  assert.equal(copy.outcome, null);
  assert.equal(copy.futureField, undefined, "知らない項目は引き継がない");
});

/* ------------------------------ 危険度のモード（pace 反映 ⇄ 幾何のみ） ------------------------------ */

// 別に読み込んだ 2 つの世界。pace は始めから pace 反映で、geom は始めから幾何のみで計算する（下の試験で使い回す）
let modeWorlds = null;
const worldsOfModes = () => {
  if (!modeWorlds) {
    modeWorlds = { pace: freshWorld(), geom: freshWorld() };
    modeWorlds.geom.danger.setGeomOnly(true);
  }
  return modeWorlds;
};

test("#285 幾何のみモードへ替えて戻しても、守備の平均・情報の圧・心理は、どれもそのモードの値（収録した全試合とひな形）", () => {
  const { pace: P, geom: Q } = worldsOfModes();
  const probes = {
    "守備の平均": (R, m, sc) => R.tactics.defenseProfile(m, sc, { step: 600 }).conceded,
    "情報の圧": (R, m, sc) => range(30, 5400, 120).map((t) => R.opponent.iflAt(m, sc, t)),
    "心理": (R, m, sc) => R.engine.teamKeys(m).flatMap((k) => {
      const no = Object.values(R.engine.phasesOf(m, sc, k)[0].assign)[1];
      return range(900, 5400, 1500).map((t) => R.psy.playerAt(m, sc, k, no, t));
    }),
  };
  const values = (R, m) => Object.fromEntries(Object.entries(probes).map(([k, f]) => [k, clone(f(R, m, R.engine.actualScenario(m)))]));
  const matches = (R) => [...Object.values(R.data.MATCHES), R.generic.templateMatch()];
  const others = matches(Q);
  assert.ok(others.length >= 5);
  matches(P).forEach((m, i) => {
    const first = values(P, m), want = values(Q, others[i]);          // どちらも、その試合を初めて計算した値
    for (const k of Object.keys(probes)) assert.notDeepEqual(first[k], want[k], `${m.meta.id} ${k}: 2 つのモードで値が違うものを見ている`);
    // 画面と同じ替え方（setGeomOnly）は、始めの 1 試合で見る。ほかは、危険度の控えを消さない withGeom で替えて、計算を減らす
    const inGeom = i === 0 ? (f) => { P.danger.setGeomOnly(true); try { f(); } finally { P.danger.setGeomOnly(false); } } : (f) => P.danger.withGeom(true, f);
    inGeom(() => assert.deepEqual(values(P, m), want, `${m.meta.id}: 幾何のみ`));
    assert.deepEqual(values(P, m), first, `${m.meta.id}: pace 反映へ戻したあと`);
  });
});

test("#285 T.clearCaches は、守備の平均の控えも消す", () => {
  const { pace: P } = worldsOfModes(), m = P.data.MATCH, real = P.danger.indexAt;
  let calls = 0;
  P.danger.indexAt = (...a) => { calls++; return real(...a); };
  try {
    const run = () => { calls = 0; P.tactics.defenseProfile(m, null, { step: 2000 }); return calls > 0; };
    P.tactics.clearCaches();
    assert.deepEqual([run(), run()], [true, false], "1 回目は計算し、2 回目は控えで答える");
    P.tactics.clearCaches();
    assert.equal(run(), true, "消したあとは、計算し直す");
  } finally { P.danger.indexAt = real; }
});

test("#285 相手のハーフタイムの遅れを書いた仮定: モードを替えても、作った順を替えても、選手の位置は同じ", () => {
  const { pace: P, geom: Q } = worldsOfModes(), ts = range(2880, 3400, 5);
  const make = (R) => {
    const m = R.data.MATCHES["wc2026-r32-bra-jpn"], sc = R.subs.withFormation(m, R.subs.fromActual(m, "x"), "JPN", 46, "3421").scenario;
    delete sc.outcome;
    sc.opponentHt = { team: "JPN", staff: 40, stages: 6, toolShare: 0 };   // 3 つの型では、遅れがモードで替わらない
    return [m, sc];
  };
  const look = (R) => { R.engine.clearCaches(); const [m, sc] = make(R); return { delay: R.engine.htCorrectionOf(m, sc, "JPN").delaySec, at: snap(R, m, sc, ts) }; };
  const base = look(P);
  assert.ok(base.delay < 600, "遅れが上限に張り付いていない");
  const same = (x, what) => { assert.equal(x.delay, base.delay, what); assert.equal(gap(x.at, base.at), 0, what); };
  same(look(Q), "始めから幾何のみ");
  same(Q.danger.withGeom(false, () => look(Q)), "幾何のみのあとに pace 反映");
  same(P.danger.withGeom(true, () => look(P)), "pace 反映のあとに幾何のみ");
  // 遅れを、いまのモードの危険度で計算する形にすると、位置が違う見本であること
  const real = Q.danger.withGeom;
  Q.danger.withGeom = (geom, fn) => fn();
  try {
    const x = look(Q);
    assert.notEqual(x.delay, base.delay);
    assert.ok(gap(x.at, base.at) > 1, "モードで位置が変わる見本で見ている");
  } finally { Q.danger.withGeom = real; Q.engine.clearCaches(); }
});

test("#285 withGeom は、入れ子でも、中で例外が出ても、モードを元へ戻し、控えを消さない", () => {
  const m = MATCH, opts = { step: 600 }, kept = D.curve(m, null, opts);
  const seen = D.withGeom(true, () => [D.isGeomOnly(), D.withGeom(false, () => D.isGeomOnly()), D.isGeomOnly()]);
  assert.deepEqual([...seen, D.isGeomOnly()], [true, false, true, false]);
  assert.throws(() => D.withGeom(true, () => { throw new Error("中の例外"); }), /中の例外/);
  assert.equal(D.isGeomOnly(), false);
  assert.equal(D.curve(m, null, opts), kept);
});

test("#304 曲線の計算の途中でモードを替えても、始めのモードの値だけで、そのモードの鍵に入る。仮定の結果も同じ", async () => {
  const { pace: P, geom: Q } = worldsOfModes(), id = "wc2026-r32-bra-jpn";
  // 日本を始めから 3-4-2-1 にした仮定（モードで結果の得点が違う）
  const make = (R) => { const m = R.data.MATCHES[id], sc = R.subs.withFormation(m, R.subs.fromActual(m, "x"), "JPN", 0, "3421").scenario; delete sc.outcome; return [m, sc]; };
  // plan = { 何回目の区切りのあと: 替えるモード }
  const run = (m, sc, opts, plan) => new Promise((done) => {
    let n = 0;
    D.curveAsync(m, sc, opts, () => { n++; if (n in plan) D.setGeomOnly(plan[n]); }, done);
  });
  const [m, sc] = make(RPDX), [pm, psc] = make(P), [qm, qsc] = make(Q);
  const wide = { step: 48, includeGK: false }, right = P.danger.curve(pm, psc, wide), other = Q.danger.curve(qm, qsc, wide);
  assert.ok(curveGap(right, other) > 1, "2 つのモードで曲線が違う");
  emptyAll();
  try {
    // 1 回替えて、そのまま
    assert.equal(curveGap(await run(m, sc, wide, { 10: true }), right), 0, "1 回替えた: 返る値");
    assert.equal(curveGap(D.curve(m, sc, wide), other), 0, "幾何のみの鍵には入っていない");
    D.withGeom(false, () => assert.equal(curveGap(D.curve(m, sc, wide), right), 0, "pace 反映の鍵"));
    assert.equal(curveGap(await run(m, sc, { ...wide, geomOnly: false }, {}), right), 0, "幾何のみの間に、pace 反映を渡す");
    // 始めのモードを渡す（いまのモードは pace 反映のまま）
    D.setGeomOnly(false);
    assert.equal(curveGap(await run(m, sc, { ...wide, geomOnly: true }, {}), other), 0, "渡したモードで計算する");
    assert.equal(curveGap(D.curve(m, sc, wide), right), 0, "いまのモードの鍵には入っていない");
    // 2 回替えて、元へ戻す。結果の計算は、この曲線を控えから引く
    const fine = { step: 8, includeGK: false };
    const got = await run(m, sc, fine, { 8: true, 24: false });
    assert.equal(D.isGeomOnly(), false);
    assert.equal(D.curve(m, sc, fine), got, "控えに残った曲線を見ている");
    assert.deepEqual(clone(SIM.outcome(m, sc)), clone(P.sim.outcome(pm, psc)), "仮定の結果");
    assert.equal(curveGap(got, P.danger.curve(pm, psc, fine)), 0, "2 回替えた: 控えの値");
  } finally { D.setGeomOnly(false); }
});

/* ------------------------------ 増えたら落ちる ------------------------------ */

const SRC = Object.fromEntries(readdirSync(srcDir).filter((f) => f.endsWith(".mjs")).map((f) => [f, readFileSync(join(srcDir, f), "utf8")]));
const linesOf = (re) => Object.entries(SRC).flatMap(([f, s]) => s.split("\n").filter((l) => re.test(l)).map((l) => `${f}: ${l.trim()}`));

test("#216 控えの鍵: scenarioKey や物体で引く控えが増えたら落ちる", () => {
  assert.deepEqual(linesOf(/scenarioKey/), ["engine.mjs: E.scenarioKey = (scenario) => {"], "計算層では定義だけ（控えは E.cacheKey で引く）");
  assert.deepEqual(linesOf(/WeakMap/), [
    "engine.mjs: let worldMemo = new WeakMap(), planMemo = new WeakMap();",
    "engine.mjs: const matchNos = new WeakMap();",
    "engine.mjs: const outageReshapeCache = new WeakMap();   // scenario → Map(key → {assign, shape})",
    "engine.mjs: worldMemo = new WeakMap(); planMemo = new WeakMap();",
  ], "物体で引く表は、鍵を作るためのものと、割当そのものを鍵にした outageReshapeCache だけ");
  // 鍵を作る行は、どれも E.cacheKey か E.planCacheKey を通る
  const keys = linesOf(/\bconst (?:key|memoKey|sk) =/).filter((l) => !/E\.(?:cacheKey|planCacheKey)\(match, scenario\)/.test(l));
  assert.deepEqual(keys, [
    "danger.mjs: const key = curveKey(match, scenario, step, opts);",
    "danger.mjs: const key = D.withGeom(geom, () => curveKey(match, scenario, step, opts));",
    "engine.mjs: const key = `${team}|${outage.t}|${outage.no}|${shapeId}|${fromShape}|${Object.entries(assign11).sort().map(([k, v]) => k + v).join(\",\")}`;",
    "live.mjs: const key = L.playerKey(teamName, name);",         // 選手ごとの集計（計算の控えではない）
  ]);
  assert.equal(linesOf(/E\.cacheKey\(match, scenario\)/).length, 25, "鍵を作る所の数");
});

// 控えを持つ計算を、全部 1 回ずつ通す
const callAll = (m, sc, k) => {
  const no = Object.values(E.phasesOf(m, sc, k)[0].assign)[5], t = 3300;
  const htTeam = sc.opponentHt && sc.opponentHt.team;
  if (htTeam) E.htCorrectionOf(m, sc, htTeam);
  E.stateAt(m, sc, t); E.editFrameAt(m, sc, t); E.defensiveLineAt(m, sc, k, t + 1); E.offsideLineAt(m, sc, k, t + 1);
  E.offsideAttackersAt(m, sc, k, t); E.isOffsidePos(m, sc, k, 0, t); E.carrierAt(m, sc, t); E.chainStats(m, sc); E.possessionStats(m, sc, t);
  E.sequenceAt(m, sc, t); E.passNetwork(m, sc, t); E.ballAt(m, sc, t); E.pressTriggerAt(m, sc, t);
  E.distanceCovered(m, sc, k, no, 120); E.speedKmh(m, sc, k, no, t);
  D.curve(m, sc, { step: 600 }); D.seqAccumAt(m, sc, t, { step: 600 }); D.indexSmooth(m, sc, t);
  PSY.momentumCurve(m, sc, 600); PSY.momentumAt(m, sc, t);
  PSY.playerAt(m, sc, k, no, t); PSY.teamAt(m, sc, t);
  DUEL.foulsOf(m, sc); T.phaseShares(m, sc); T.defenseProfile(m, sc, { step: 900 }); T.phaseStrip(m, sc, 5);
  OPP.iflAt(m, sc, t); PHYS.summary(m, sc, k, no, { step: 600 });
  POL.objective(m, sc, k); SIM.outcome(m, sc);
};
const FULL = (m, k) => {
  const sc = S.fromActual(m, "x");
  sc.opponentHt = { team: k, archetype: "mass" };
  sc.nameOverrides = { [k]: { 9: { name: "n" } } };
  return sc;
};

test("#216 控えの鍵: scenarioKey を呼んだら落ちる形に差し替えても、全部の計算が通る", () => {
  emptyAll();
  const real = E.scenarioKey;
  E.scenarioKey = () => { throw new Error("控えに scenarioKey を使っている"); };
  try {
    callAll(MATCH, FULL(MATCH, "JPN"), "JPN");
    const done = [];
    const no = Object.values(MATCH.teams.JPN.phases[0].assign)[4];
    D.curveAsync(MATCH, FULL(MATCH, "JPN"), { step: 7000 }, null, () => done.push("curve"));
    PHYS.summaryAsync(MATCH, FULL(MATCH, "JPN"), "JPN", no, () => done.push("summary"), { step: 7000 });
    assert.deepEqual(done, ["curve", "summary"]);
    assert.equal(typeof D.curveKeyOf(MATCH, null, 8, {}), "string", "仮定なしでも鍵が作れる");
  } finally { E.scenarioKey = real; }
});

test("#216 試合の中身へ直接書くのは、名簿の編集（番号を替える所）だけ", () => {
  // 文字として: match の先への代入・削除・並びの書き換えが無い（名簿の編集 editEntry は、この試験の対象の外）
  const appDir = join(srcDir, "..", "app");
  const all = { ...SRC, ...Object.fromEntries(readdirSync(appDir).filter((f) => f.endsWith(".mjs")).map((f) => [f, readFileSync(join(appDir, f), "utf8")])) };
  const path = String.raw`\b(?:App\.)?match(?:\??\.[A-Za-z_$][\w$]*|\[[^\]\n]*\])+`;
  const write = new RegExp(`${path}\\s*(?:=(?![=>])|[-+*/|&^]=|\\+\\+|--)|delete\\s+${path}|Object\\.assign\\(\\s*(?:App\\.)?match\\b|${path}\\.(?:push|pop|shift|unshift|splice|sort|reverse|fill)\\(`);
  const hits = Object.entries(all).flatMap(([f, s]) => s.split("\n").filter((l) => write.test(l.replace(/(^|\s)\/\/.*$/, ""))).map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(hits, []);
  for (const l of ["match.meta.id = 1;", "App.match.teams[k].squad.push(p)", "delete match.outagesActual;", "match.events[0].t += 3", "Object.assign(match, x)"])
    assert.ok(write.test(l), `書き込みを見つけられる: ${l}`);
  for (const l of ["App.match = m;", "if (match.meta.id === x)", "const f = match.events.map((e) => e.t)"]) assert.ok(!write.test(l), l);
  // 動かして: 計算を全部通しても、試合の中身が変わらない
  for (const [m, k] of [[MATCH, "JPN"], [MATCHES["wc2026-final-esp-arg"], "ARG"], [G.templateMatch(), "TMA"]]) {
    const before = JSON.stringify(m);
    callAll(m, FULL(m, k), k);
    assert.equal(JSON.stringify(m), before, m.meta.id);
  }
});
