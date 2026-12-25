// #243 計算役（Web Worker）へ渡す仮定と、返ってくる危険度の線。
// 計算役はブラウザーの中でしか作れないので、画面のコードから計算役の道をそのまま切り出し、偽の計算役で動かす。
// 仮定の渡し方は structuredClone（ブラウザーの postMessage と同じ写し方）。答えは、別に読み込んだ世界で計算させる。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";
import { RPDX, MATCH, MATCHES, SRC_ORDER } from "./load.mjs";

const { engine: E, danger: D, subs: S, sim: SIM, scenlib: SCN, generic: G } = RPDX;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const appDir = join(root, "app");
const UI = readFileSync(join(appDir, "ui.mjs"), "utf8");
const CORE = SRC_ORDER.map((f) => readFileSync(join(root, "src", f), "utf8")).join("\n");   // 組み立てた画面の #rpdx-core と同じ並び

/* ------------------------------ 切り出して動かす ------------------------------ */

// 画面のコードを、from の行から to の手前まで、そのまま切り出す。見つからない・2 つ以上在るときは不合格
const cut = (from, to) => {
  for (const x of [from, to]) assert.equal(UI.split(x).length, 2, `画面のコードに「${x}」が 1 つだけ在る`);
  const a = UI.indexOf(from), b = UI.indexOf(to);
  assert.ok(a < b, `「${from}」が「${to}」より前に在る`);
  return UI.slice(a, b);
};
// 計算役の道を、偽の計算役 Fake につないで組み立てる。計算役に渡る文は、Fake を作るときの 1 つ目の引数で届く
const route = (Fake, { to = "const ensureCurveFor = ", out = "workerCurve", env = {} } = {}) => {
  const warns = [];
  const all = {
    R: { markup: { workerURL: (u) => u } }, D, location: { protocol: "https:" }, Worker: Fake,
    document: { getElementById: (id) => (id === "rpdx-core" ? { textContent: CORE } : null) },
    URL: { createObjectURL: (b) => b.text }, Blob: class { constructor(parts) { this.text = parts.join(""); } },
    console: { warn: (...x) => warns.push(x.map(String).join(" ")) }, ...env,
  };
  return { ...new Function(...Object.keys(all), `${cut("let dWorker = null", to)}\nreturn { ${out} };`)(...Object.values(all)), warns };
};
// 大域の名前を、fn の間だけ差し替える（undefined なら消す）。終わったら、もとに戻す
const withGlobals = (over, fn) => {
  const keep = Object.keys(over).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  try {
    for (const [k, value] of Object.entries(over)) {
      delete globalThis[k];
      if (value !== undefined) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true, enumerable: true });
    }
    return fn();
  } finally { for (const [k, d] of keep) { delete globalThis[k]; if (d) Object.defineProperty(globalThis, k, d); } }
};
const emptyAll = (R) => { for (const p of Object.values(R)) if (p && typeof p.clearCaches === "function") p.clearCaches(); };

// 受け取る側の世界。1 つだけ作り、全部の頼みで使い続ける（本物の計算役と同じ）
let world = null, curves = 0, inner = 0, deep = 0;
const replies = [];
class WorldWorker {
  constructor(text) {
    assert.equal(world, null, "計算役を作るのは 1 回だけ");
    // 部品は globalThis.RPDX に足していく形なので、先に消してから読み込む（消さないと、画面の側の部品が上書きされる）。
    // ファイル名は本物と違う名前にする（同じ名前だと、カバレッジの数え方が重なる）
    world = withGlobals({ RPDX: undefined, self: {} }, () => {
      new vm.Script(text, { filename: "計算役の文/workercurve.js" }).runInThisContext();
      return { R: globalThis.RPDX, onmessage: globalThis.self.onmessage };
    });
    assert.ok(world.R && world.R !== RPDX && world.R.danger !== D, "画面の側とは別の世界");
    const curve = world.R.danger.curve;
    world.R.danger.curve = (...x) => { if (deep) inner++; else curves++; deep++; try { return curve(...x); } finally { deep--; } };
  }
  postMessage(msg) {
    const data = structuredClone(msg), out = [];
    withGlobals({ RPDX: world.R, postMessage: (x) => out.push(structuredClone(x)) }, () => world.onmessage({ data }));
    for (const x of out) { replies.push(x); this.onmessage({ data: x }); }
  }
  terminate() {}
}
const main = route(WorldWorker);
// 1 つ頼む。返った線・答えの中身・その間に別の世界で線を計算した回数（外側と、その計算の中）
const ask = (m, sc, opts) => {
  const n = curves, i = inner, k = replies.length, got = [];
  const sent = main.workerCurve(m, sc, opts, (pts) => got.push(pts));
  return { sent, got, replies: replies.slice(k), calls: [curves - n, inner - i] };
};

/* ------------------------------ 仮定の種類 ------------------------------ */

const OPTS = { step: 48, includeGK: false };
const T_EDIT = 1488;                                             // 配置とボールを動かす時刻（48 秒刻みの点の上）
const ok = (r, what) => { assert.ok(r.validation.ok, `${what}: ${r.validation.errors.join(" / ")}`); return r.scenario; };
const xi = (m, k) => Object.values(m.teams[k].phases[0].assign).filter((no) => m.teams[k].squad.find((p) => p.no === no).pos !== "GK");
const LOW = { pac: 20, sta: 20, def: 20, att: 20, tec: 20, aer: 20 };   // 画面のつまみの、いちばん下
const ATTR = { pac: 45, att: 30, tec: 40 };
const shift = (f, team) => { for (const p of f.players) if (p.onPitch && p.team === team && p.role !== "GK") p.x += p.x > 0 ? -10 : 10; return f; };
const withMove = (m, sc, team, t) => ok(SCN.scenarioFromFrame(m, shift(E.editFrameAt(m, sc, t), team), sc), "配置");
const withScore = (m, sc, team) => {
  const goal = m.events.filter((e) => e.type === "goal").at(-1);
  const a = ok(S.withShockGoal(m, sc, { t: 1200, team, kind: "manual" }), "得点の記帳");
  return ok(S.withRemoveGoal(m, a, { team: goal.team, t: goal.t }), "得点の取り消し");
};
// 画面で変えられる物を全部入れた仮定（どの試合でも作れる形）
const everything = (m) => {
  const [a, b] = m.teamOrder;
  const calm = [b, a].find((k) => E.outagesOf(m, S.fromActual(m, "x"), k).length === 0);   // 実試合で退場が無いチーム
  const stays = xi(m, calm).find((no) => !(m.subsActual[calm] || []).some((s) => s.out === no));
  const t46 = S.minuteToT(m, 46);
  let sc = S.fromActual(m, "全部入り");
  sc = ok(S.withFormation(m, sc, b, 46, ["442", "433"].find((x) => x !== E.rosterAt(m, sc, b, t46).shape)), "布陣");
  sc = ok(S.withTweak(m, sc, a, Object.keys(m.teams[a].phases[0].assign)[3], 0.05, -0.1), "微調整");
  sc = ok(S.withOutage(m, sc, calm, { t: 4000, no: stays, kind: "red-card" }), "退場");
  sc = withScore(m, sc, b);
  sc = S.fork(m, sc);
  sc.attrOverrides = { [a]: Object.fromEntries(xi(m, a).slice(-2).map((no) => [no, { ...ATTR }])) };
  sc.nameOverrides = { [b]: { [xi(m, b)[4]]: { name: "Name", ja: "名前", label: "札" } } };
  sc.opponentHt = { team: b, archetype: "mass" };
  const f = shift(E.editFrameAt(m, sc, T_EDIT), b);
  f.ball.x += f.ball.x > 0 ? -12 : 12;
  sc = ok(SCN.scenarioFromFrame(m, f, sc), "配置とボール");
  assert.ok(sc.editAnchors.length && sc.editBall.length, "配置もボールも入っている");
  return sc;
};
const edited = (edit) => () => { const sc = S.fromActual(MATCH, "x"); return edit(sc) || sc; };
const READ_BACK = "ファイルから読み戻した仮定";
// line: 線に効くか（false は、渡る中身だけを見る）
const KINDS = [
  { name: "能力値", make: edited((sc) => { sc.attrOverrides = { JPN: { 15: { ...LOW } }, BRA: { 9: { ...ATTR } } }; }) },
  { name: "名前", line: false, make: edited((sc) => { sc.nameOverrides = { JPN: { 15: { name: "Name", ja: "名前", label: "札" } } }; }) },
  { name: "配置", make: edited((sc) => withMove(MATCH, sc, "JPN", T_EDIT)) },
  { name: "ボール", make: edited((sc) => {
    const f = E.editFrameAt(MATCH, sc, T_EDIT);
    f.ball.x += f.ball.x > 0 ? -12 : 12;
    const next = ok(SCN.scenarioFromFrame(MATCH, f, sc), "ボール");
    assert.ok(next.editBall.length === 1 && !next.editAnchors, "ボールだけを動かした仮定");
    return next;
  }) },
  // 布陣替えの遅れとして効くので、後半の開始の 1 分後の布陣替えに付ける。bare は、HT 修正だけを外すための項目の名前
  { name: "HT 修正", bare: "opponentHt", make: edited((sc) => {
    const next = S.fork(MATCH, ok(S.withFormation(MATCH, sc, "JPN", 46, "442"), "布陣"));
    next.opponentHt = { team: "JPN", archetype: "mass" };
    return next;
  }) },
  { name: "退場", make: edited((sc) => ok(S.withOutage(MATCH, sc, "JPN", { t: 3600, no: 3, kind: "red-card" }), "退場")) },
  { name: "布陣と微調整", make: edited((sc) => ok(S.withTweak(MATCH, ok(S.withFormation(MATCH, sc, "JPN", 30, "442"), "布陣"), "BRA", "ST", 0.08, -0.2), "微調整")) },
  { name: "得点の足し引き", make: edited((sc) => withScore(MATCH, sc, "JPN")) },
  { name: "全部入り", make: () => everything(MATCH) },
  { name: "知らない項目", line: false, make: edited((sc) => { sc.futureField = { nested: [1, "1", { deep: true }] }; }) },
  { name: READ_BACK, make: () => {
    const r = SCN.parseBundle(MATCH, SCN.serializeBundle(MATCH, everything(MATCH)));
    assert.equal(r.error, undefined);
    const sc = ok(r, "読み戻し");
    assert.ok(sc.attrOverrides && sc.editAnchors, "読み戻した仮定に、能力値と配置が在る");
    assert.ok(Object.values(sc).some((v) => v && typeof v === "object" && Object.getPrototypeOf(v) === null), "原型なしの入れ物が残っている");
    return sc;
  } },
  { name: "undefined の項目と -0", make: edited((sc) => { sc.tweaks = { BRA: { ST: { dx: -0, dy: 0.2 } } }; sc.opponentHt = undefined; }) },
  ...Object.values(MATCHES).filter((m) => m !== MATCH).map((m) => ({ name: `全部入り ${m.meta.id}`, m, make: () => everything(m) })),
].map((k) => ({ m: MATCH, line: true, ...k }));
// 結果は 1 種類に 1 回だけ計算し、下の試験で使い回す（計算の時間のほとんどが、これ）。全部の結果を先に作る
let made = null;
const cases = () => (made ??= KINDS.map((k) => {
  const before = k.make();
  return { ...k, before, after: { ...before, outcome: structuredClone(SIM.outcome(k.m, before)) } };
}));

// 線のずれ。点の数と時刻が同じで、値が有限の数であることも見る（測れていない物を「ずれ 0」と読まない）
const curveGap = (a, b, what) => {
  assert.deepEqual(a.map((p) => p.t), b.map((p) => p.t), `${what}: 点の数と時刻が同じ`);
  let max = 0, t = null, points = 0;
  a.forEach((p, i) => {
    assert.deepEqual(Object.keys(p.v).sort(), Object.keys(b[i].v).sort(), `${what}: チームが同じ`);
    const d = Math.max(...Object.keys(p.v).map((k) => Math.abs(p.v[k] - b[i].v[k])));
    assert.ok(Number.isFinite(d), `測れていない: ${what} の ${p.t} 秒の値が有限の数でない`);
    if (d > 0) points++;
    if (d > max) { max = d; t = p.t; }
  });
  return { max, t, points };
};

/* ------------------------------ 試験 ------------------------------ */

test("#243 渡る中身: 仮定を計算役へ渡しても、控えの鍵が 2 つとも変わらない（結果を付ける前とあと）", () => {
  const got = [], off = [], keys = new Set();
  const { workerCurve } = route(class { postMessage(m) { got.push(structuredClone(m)); } });
  for (const { name, m, before, after } of cases()) for (const [when, sc] of [["前", before], ["あと", after]]) {
    const n = got.length;
    assert.equal(workerCurve(m, sc, OPTS, () => {}), true, `${name}: 計算役へ送った`);
    assert.equal(got.length, n + 1);
    const { scen, matchId } = got.at(-1);
    assert.equal(matchId, m.meta.id);
    if (when === "前" && name !== READ_BACK) keys.add(E.planCacheKey(m, sc));   // 読み戻した物は、中身が全部入りと同じ
    const same = scen !== null && typeof scen === "object" && scen !== sc
      && E.cacheKey(m, scen) === E.cacheKey(m, sc) && E.planCacheKey(m, scen) === E.planCacheKey(m, sc);
    if (!same) off.push(`${name}（結果の${when}）`);
  }
  assert.deepEqual(off, [], "渡ったあとに、中身が変わった仮定");
  assert.equal(keys.size, cases().length - 1, "ほかのどの種類も、別の中身として見ている");
  workerCurve(MATCH, E.actualScenario(MATCH), OPTS, () => {});
  assert.equal(got.at(-1).scen, null, "実試合は、中身を渡さない");
});

test("#243 写せない中身が入った仮定は、計算役へ渡さず、画面の側の計算に 1 回だけ替わる（前に頼んだ答えも届く）", () => {
  const PTS = [{ t: 0, v: { JPN: 1, BRA: 2 } }], o = { includeGK: false };
  const bench = () => {
    const b = { sent: [], jobs: [], timers: [], ends: [], worker: null };
    return Object.assign(b, route(class { constructor() { b.worker = this; } postMessage(m) { b.sent.push(structuredClone(m)); } terminate() {} }, {
      to: "const actualCurve = ", out: "workerCurve, ensureCurveFor",
      env: {
        App: { match: MATCH }, $: () => ({}), curveStore: new Map(), curveKeyOf: (sc, x) => D.curveKeyOf(MATCH, sc, 8, x),
        D: { ...D, curveAsync: (m, sc, x, progress, done) => b.jobs.push(done) },
        setTimeout: (f, ms) => b.timers.push(ms),                // 時計は進めない（進めると、答えを待ちきれないときの計算と見分けられない）
      },
    }));
  };
  const bad = () => ({ ...S.fromActual(MATCH, "写せない"), note: () => 1 });
  const b = bench();
  b.ensureCurveFor(edited((sc) => { sc.attrOverrides = { JPN: { 15: { ...LOW } } }; })(), o, () => b.ends.push("前の頼み"));
  assert.deepEqual([b.sent.length, b.jobs.length], [1, 0], "写せる仮定は、計算役へ渡る");
  b.ensureCurveFor(bad(), o, () => b.ends.push("写せない仮定"));
  assert.deepEqual([b.sent.length, b.jobs.length], [1, 1], "写せない仮定は渡らず、画面の側の計算が 1 回だけ走る");
  b.jobs[0](PTS);
  assert.deepEqual(b.ends, ["写せない仮定"]);
  b.worker.onmessage({ data: { id: b.sent[0].id, pts: PTS } });
  assert.deepEqual(b.ends, ["写せない仮定", "前の頼み"], "前に頼んだ答えも届く");
  assert.equal(b.jobs.length, 1);
  assert.deepEqual(b.timers, [2500], "待つ時計は、計算役へ渡した 1 つの分だけ");
  const c = bench();
  assert.equal(c.workerCurve(MATCH, bad(), o, () => {}), false, "計算役を使えないと返す");
  assert.equal(c.warns.filter((w) => /worker unavailable/.test(w)).length, 1);
});

test("#243 計算役の答え: 仮定を渡して返った危険度の線が、画面の側の計算と全部の点で同じ", () => {
  const issue = [
    { name: "能力値を 2 人（結果の前）", m: MATCH, sc: edited((sc) => { sc.attrOverrides = { BRA: { 9: { ...ATTR }, 10: { ...ATTR } } }; })() },
    { name: "日本の 10 人を 10m（結果の前）", m: MATCH, sc: SCN.scenarioFromFrame(MATCH, shift(E.editFrameAt(MATCH, null, 1500), "JPN")).scenario },
  ];
  const full = cases().find((k) => k.name === "全部入り");
  const list = [
    ...cases().filter((k) => k.line).map((k) => ({ name: k.name, m: k.m, sc: k.after, bare: k.bare })), ...issue,
    { name: "全部入り・GK 込み", m: MATCH, sc: full.after, opts: { step: 48, includeGK: true } },
    { name: "全部入り・幾何のみ", m: MATCH, sc: full.after, geom: true },
    { name: "全部入り・8 秒刻み", m: MATCH, sc: full.after, opts: { step: 8, includeGK: false } },
  ];
  const score = cases().find((k) => k.name === "得点の足し引き").after.outcome;
  assert.ok(score.sig !== 0 && score.added.length > 0 && score.removed.length > 0, "得点の足し引きで、結果が本当に変わっている");
  const real = new Map(), off = {}, flat = [], calls = {};
  for (const { name, m, sc, bare, opts = OPTS, geom = false } of list) {
    // 1 種類ごとに両側の控えを空にし、どちらの側も始めに線の計算を呼ぶ
    emptyAll(RPDX);
    if (world) emptyAll(world.R);
    try {
      if (geom) D.setGeomOnly(true);
      const right = D.curve(m, sc, opts), r = ask(m, sc, opts);
      assert.equal(r.sent, true, `${name}: 計算役へ送った`);
      calls[name] = r.calls;
      if (!Array.isArray(r.got[0])) { off[name] = `線が返らない（${r.replies[0] && r.replies[0].error}）`; continue; }
      const g = curveGap(right, r.got[0], name);
      if (g.max !== 0) off[name] = `値が違う: 最大 ${g.max.toFixed(4)} ポイント（${g.t} 秒）・${g.points} 点`;
      const k = [m.meta.id, opts.step, opts.includeGK, geom].join("|");
      if (!real.has(k)) real.set(k, D.curve(m, E.actualScenario(m), opts));
      if (curveGap(right, real.get(k), `${name} と実試合`).max === 0) flat.push(name);
      if (bare) {
        const { [bare]: gone, ...rest } = sc;
        assert.ok(gone, `${name}: 外す項目が在る`);
        if (curveGap(right, D.curve(m, rest, opts), `${name} を外した仮定`).max === 0) flat.push(`${name}（外しても同じ）`);
      }
    } finally { if (geom) D.setGeomOnly(false); }
  }
  assert.equal(D.isGeomOnly(), false, "見方を戻した");
  assert.deepEqual(off, {}, "画面の側の計算と違う線が返った仮定");
  assert.deepEqual(flat, [], "実試合の線と同じで、見分けになっていない仮定");
  assert.deepEqual(calls, Object.fromEntries(list.map((x) => [x.name, [1, x.sc.opponentHt ? 1 : 0]])), "線は、頼み 1 つに 1 回、別の世界で計算した（HT 修正が在るときだけ、その中で実試合の線をもう 1 本）");
  assert.deepEqual(main.warns, []);
});

test("#243 計算役の名簿に無い試合は、理由を返して断る（線は返さない）", () => {
  const m = G.templateMatch(), r = ask(m, S.fromActual(m, "x"), OPTS);
  assert.equal(MATCHES[m.meta.id], undefined, "名簿に無い試合で見ている");
  assert.equal(r.replies.length, 1);
  assert.equal(r.replies[0].error, "計算役の名簿に無い試合");
  assert.ok(!("pts" in r.replies[0]));
  assert.deepEqual(r.got, [null], "画面の側には、線が無いと伝わる");
  assert.deepEqual(r.calls, [0, 0]);
});

test("#243 画面のコードは、仮定を文字列にする serialize を呼ばない", () => {
  const CALL = /(?<![\w$])serialize\s*\(/;
  for (const l of ["SCN.serialize(sc)", "globalThis.RPDX.scenlib.serialize(sc),"]) assert.match(l, CALL, `見つけられる: ${l}`);
  for (const l of ["SCN.serializeBundle(m, sc)", "SCN.serializeFrame(f)", "parse(x)"]) assert.doesNotMatch(l, CALL, `別の名前: ${l}`);
  const files = readdirSync(appDir).filter((f) => f.endsWith(".mjs"));
  assert.ok(files.includes("ui.mjs"));
  const hits = files.flatMap((f) => readFileSync(join(appDir, f), "utf8").split("\n").filter((l) => CALL.test(l)).map((l) => `${f}: ${l.trim()}`));
  assert.deepEqual(hits, [], "項目を手で並べた文字列で仮定を渡すと、あとから足した項目が落ちる。中身をそのまま渡す");
});

test("#243 持久だけを変えると、後半の選手の位置が変わる（画面と README の説明のとおり）", (t) => {
  const h2 = MATCH.time.h2;
  // 後半の 1 分ごとに、出ている選手の位置を実試合と比べる
  const moved = (sc) => {
    let max = 0, at = "";
    for (let s = h2.start + 60; s < h2.end; s += 60) {
      const on = (x) => new Map(E.stateAt(MATCH, x, s).players.filter((p) => p.onPitch).map((p) => [p.team + p.no, [p.x, p.y]]));
      const a = on(E.actualScenario(MATCH)), b = on(sc);
      assert.deepEqual([...b.keys()].sort(), [...a.keys()].sort(), "ピッチ上の顔ぶれが同じ");
      for (const [k, [x, y]] of a) {
        const d = Math.hypot(b.get(k)[0] - x, b.get(k)[1] - y);
        assert.ok(Number.isFinite(d), `測れていない: ${k} の ${s} 秒`);
        if (d > max) { max = d; at = `${k}・${s} 秒`; }
      }
    }
    return { max, at };
  };
  assert.equal(moved(S.fromActual(MATCH, "x")).max, 0, "何も変えない仮定では動かない");
  const r = moved(edited((sc) => { sc.attrOverrides = { BRA: { 7: { sta: 20 } } }; })());
  t.diagnostic(`持久を 20 にしたときの、位置の違いの最大 ${r.max.toFixed(2)}m（${r.at}）`);
  assert.ok(r.max > 0, "持久を変えたのに、だれの位置も変わらない");
});
