// #29 プレッシング・トリガ & カバーシャドウ（決定論・連続・幾何）
import { test } from "node:test";
import assert from "node:assert/strict";
import { RPDX, MATCHES } from "./load.mjs";

const E = RPDX.engine;
const act = (m) => E.actualScenario(m);
const med = (a) => { a.sort((x, y) => x - y); return a.length ? a[a.length >> 1] : NaN; };
const distToSeg = (p, a, b) => {
  const vx = b.x - a.x, vy = b.y - a.y;
  const L2 = vx * vx + vy * vy || 1e-9;
  let u = ((p.x - a.x) * vx + (p.y - a.y) * vy) / L2;
  u = Math.max(0, Math.min(1, u));
  return Math.hypot(p.x - (a.x + vx * u), p.y - (a.y + vy * u));
};
const supportCentroid = (st, c, hp) => {
  let sx = 0, sy = 0, sw = 0;
  for (const p of st.players) {
    if (!p.onPitch || p.team !== c.team || p.no === c.no || p.role === "GK") continue;
    const w = Math.exp(-Math.hypot(p.x - hp.x, p.y - hp.y) / 6);
    sx += p.x * w; sy += p.y * w; sw += w;
  }
  return sw > 1e-9 ? { x: sx / sw, y: sy / sw } : null;
};

test("#29 trigger: 決定論・点灯率2〜20%・level∈(0,1]・リスタート中はnull", () => {
  for (const m of Object.values(MATCHES)) {
    const sc = act(m), range = E.playedRange(m);
    let frames = 0, on = 0;
    for (let t = range.t0 + 30; t < range.t1; t += 5) {
      const c = E.carrierAt(m, sc, t);
      if (!c || c.mode !== "hold") continue;
      const trig = E.pressTriggerAt(m, sc, t);
      if (c.seg && c.seg.restart) { assert.equal(trig, null, `restart中 @${t}`); continue; }
      frames++;
      if (trig) {
        assert.ok(trig.level > 0 && trig.level <= 1, `level ${trig.level}`);
        assert.notEqual(trig.team, c.team, "プレス側は非保持チーム");
        if (trig.level > 0.5) on++;
        assert.deepEqual(trig, E.pressTriggerAt(m, sc, t), "決定論");
      }
    }
    const rate = on / frames;
    assert.ok(rate > 0.02 && rate < 0.2, `${m.meta.id} 点灯率 ${(rate * 100).toFixed(1)}%`);
  }
});

test("#29 press: トリガ点灯中は最近接守備者が平均≤5.5mまで寄せる（協調プレス実効）", () => {
  for (const m of Object.values(MATCHES)) {
    const sc = act(m), range = E.playedRange(m);
    let sum = 0, n = 0;
    for (let t = range.t0 + 30; t < range.t1; t += 5) {
      const trig = E.pressTriggerAt(m, sc, t);
      if (!trig || trig.level <= 0.6) continue;
      const st = E.stateAt(m, sc, t);
      const c = st.carrier;
      const hp = st.players.find(p => p.team === c.team && p.no === c.no);
      if (!hp) continue;
      let dn = 1e9;
      for (const p of st.players) {
        if (!p.onPitch || p.team === c.team || p.role === "GK") continue;
        dn = Math.min(dn, Math.hypot(p.x - hp.x, p.y - hp.y));
      }
      sum += dn; n++;
    }
    assert.ok(n > 20, `${m.meta.id} サンプル ${n}`);
    assert.ok(sum / n <= 5.5, `${m.meta.id} トリガ中の平均最近接 ${(sum / n).toFixed(2)}m`);
  }
});

test("#29 cover shadow: トリガ中の2番手はパスレーン近傍（回帰ガード: 中央値<9.5m・全体で悪化しない）", () => {
  const laneOn = [], laneOff = [];
  for (const m of Object.values(MATCHES)) {
    const sc = act(m), range = E.playedRange(m);
    for (let t = range.t0 + 30; t < range.t1; t += 5) {
      const st = E.stateAt(m, sc, t);
      const c = st.carrier;
      if (!c || c.mode !== "hold" || c.restart) continue;
      const hp = st.players.find(p => p.team === c.team && p.no === c.no);
      if (!hp) continue;
      const sh = supportCentroid(st, c, hp);
      if (!sh) continue;
      const defs = st.players.filter(p => p.onPitch && p.team !== c.team && p.role !== "GK")
        .map(p => ({ p, d: Math.hypot(p.x - hp.x, p.y - hp.y) })).sort((a, b) => a.d - b.d);
      if (!defs[1]) continue;
      const lane = distToSeg(defs[1].p, hp, sh);
      const trig = E.pressTriggerAt(m, sc, t);
      if (trig && trig.level > 0.6) laneOn.push(lane); else if (!trig) laneOff.push(lane);
    }
  }
  assert.ok(laneOn.length > 50, `トリガ中サンプル ${laneOn.length}`);
  const mOn = med(laneOn.slice()), mOff = med(laneOff.slice());
  assert.ok(mOn < 9.5, `トリガ中レーン距離中央値 ${mOn.toFixed(2)}m（シャドウ導入前は~9.8m）`);
  assert.ok(mOn <= mOff + 0.5, `on ${mOn.toFixed(2)} ≤ off ${mOff.toFixed(2)} + 0.5（シャドウが逆行しない）`);
});

/* ---------- #239 連動したプレスを、チームごとに見る（要件 TAC-03） ---------- */
// 上の「点灯率2〜20%」は両チームの合計なので、片方が 0% でも通る。ここは 1 チームずつ見る。
// 1 回の抽選の当たり外れで合否が替わらないように、9 つの平均で見る（収録の抽選と、ボールの回り方だけを替えた 8 つ）。

// --- #239 連動プレスの部品: ここから ---
const LINE = 0.02;         // 守る時間の 2%。いまの試験の下の線で、実際の試合の目安ではない
const MIN_DEF = 600;       // 秒。9 つのうちいちばん短い守った時間がこれに足りなければ「測れていない」（600 秒の 2% = 12 秒 = 合図の固まり 1 つ分）

// 守る側のチームごとに、守った秒 def・合図の点いた秒 on・数でない合図の数 nan・守る側でないチームの合図の数 wrong を数える
// 守った時間には、相手のパスが飛ぶ間も入る（上の「点灯率2〜20%」は、保持の間だけ）。再開は入らない
const scanOf = (match, api = E) => {
  const sc = api.actualScenario(match), R = api.playedRange(match), out = {};
  for (const k of api.teamKeys(match)) out[k] = { on: 0, def: 0, nan: 0, wrong: 0 };
  for (let t = R.t0 + 2; t < R.t1 - 1; t += 0.5) {
    const c = api.carrierAt(match, sc, t);
    if (!c || c.seg.restart) continue;
    const team = api.oppOf(match, c.team), o = out[team];
    o.def += 0.5;
    if (c.mode !== "hold") continue;                       // 合図が点きうる時だけ
    const trig = api.pressTriggerAt(match, sc, t);
    if (!trig) continue;
    const real = Number.isFinite(trig.level), ours = trig.team === team;
    if (!real) o.nan++;
    if (!ours) o.wrong++;
    if (real && ours && trig.level > 0.5) o.on += 0.5;
  }
  return out;
};
// i = 0 は収録の抽選。1〜8 は、seedId を元の ID のままにして id だけを替える = ボールの回り方（保持の並び）だけが替わる
const seedOf = (m, i) => (i ? { ...m, meta: { ...m.meta, id: `${m.meta.id}#${i}`, seedId: m.meta.id } } : m);
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
// 9 つが、2 チームとも全部同じ数 = 抽選が替わっていない（平均を見たことにならない）
const oneLot = (nine) => new Set(nine.map((s) => JSON.stringify(s))).size === 1;
// 9 つの数え（nine[抽選][チーム]）から、チームごとの行を作る
const rowsOf = (id, nine) => Object.keys(nine[0]).map((team) => {
  const a = nine.map((s) => s[team]);
  return { id, team, nine: a, same: oneLot(nine), minDef: Math.min(...a.map((s) => s.def)), rate: a[0].on / a[0].def, mRate: mean(a.map((s) => s.on / s.def)) };
});
// --- #239 連動プレスの部品: ここまで ---

// いま 2% に届かないチームの一覧 =「試合の ID チーム」（#231・#237）。増えたときも、届いたのに残っているときも、下の試験が落ちる
const LOW_PRESS = [
  // 開発版 277a101（2027-01-01）で測った名前
  "wc2026-r32-bra-jpn JPN",
  "wc2026-r16-arg-egy EGY",
  "wc2026-final-esp-arg ARG",
];

// 2% に届いていない（か、守った時間が足りない）チームの名前。下の 2 本とも、この関数の返した名前を見る
const shortOf = (rows) => rows.filter((r) => !(r.minDef >= MIN_DEF && r.mRate >= LINE)).map((r) => `${r.id} ${r.team}`);
// 一覧と合わない所の文（空なら合格）
const pressProblems = (rows, list) => {
  const names = shortOf(rows), bad = [], pc = (x) => `${(100 * x).toFixed(2)}%`;
  for (const r of rows) {
    const name = `${r.id} ${r.team}`, listed = list.includes(name), short = names.includes(name);
    const now = `9 つの平均 ${pc(r.mRate)}・収録の抽選 ${pc(r.rate)}`;
    const odd = r.nine.flatMap((s, i) => (s.def >= MIN_DEF && !s.nan && !s.wrong ? [] : [`抽選 ${i}（0 = 収録）: 守った ${s.def} 秒・数でない合図 ${s.nan}・守る側でない合図 ${s.wrong}`]));
    if (r.same) odd.push("9 つの抽選が、2 チームとも全部同じ数（抽選が替わっていない）");
    if (odd.length) {
      bad.push(`${name}: 測れていない（${odd.join("／")}）。一覧には足さない`);
    } else if (short && !listed) {
      bad.push(`${name}: 守る時間の 2% に届かない（${now}）。`
        + "足した試合なら、docs/MATCH_PACKS.md の「5. テスト」の順で見直し、rpdx/test/pressing.test.mjs の LOW_PRESS に、次の「貼る行」を貼る"
        + `／前から在る試合なら足さず、動きを見直す。貼る行 → "${name}",`);
    } else if (!short && listed) {
      bad.push(`${name}: 守る時間の 2% に届いた（${now}）。一覧・todo の印・要件 TAC-03 の 3 つを直す（todo の印と要件は、収録した全チームが届いたときだけ）`);
    }
  }
  for (const name of list) if (!rows.some((r) => `${r.id} ${r.team}` === name)) bad.push(`${name}: 見ていないチームが、一覧に在る`);
  return bad;
};

let pressMemo = null;                                                              // 下の 2 本で同じ計算を使う
const pressRows = () => (pressMemo ??= Object.values(MATCHES).flatMap((m) =>
  rowsOf(m.meta.id, Array.from({ length: 9 }, (_, i) => { E.clearCaches(); return scanOf(seedOf(m, i)); }))));

// 数える所と判定が働いているかを、作り物で見る（答えは手で数えた）
const checkPressJudge = () => {
  /* 数える所: 攻める側はどれも B、守る側は A。並びの前（始まり ＋2 秒より前）と後ろ（終わり −1 秒以後）には、いつも強さ 1 の合図を置く */
  const hold = (level, team = "A") => ({ mode: "hold", trig: level === null ? null : { team, level } });
  const count = (...slots) => {
    const outside = hold(1), at = (t) => slots[(t - 102) / 0.5] ?? outside;
    return scanOf({ meta: { id: "m" } }, {
      actualScenario: () => ({}), playedRange: () => ({ t0: 100, t1: 103 + slots.length / 2 }), teamKeys: () => ["A", "B"], oppOf: (m, team) => (team === "A" ? "B" : "A"),
      carrierAt: (m, sc, t) => ({ team: "B", mode: at(t).mode, seg: { restart: at(t).restart ?? null } }),
      pressTriggerAt: (m, sc, t) => { assert.equal(at(t).mode, "hold", "パスが飛ぶ間は、合図を聞かない"); return at(t).trig; },
    });
  };
  const four = (x) => [x, x, x, x], none = { on: 0, def: 0, nan: 0, wrong: 0 };
  for (const [what, slots, A] of [
    ["パスが飛ぶ間 4 つ", four({ mode: "flight" }), { on: 0, def: 2, nan: 0, wrong: 0 }],
    ["再開の球 4 つ", four({ ...hold(1), restart: "throwin" }), none],
    ["合図なし", [hold(null)], { on: 0, def: 0.5, nan: 0, wrong: 0 }],
    ["強さちょうど 0.5", [hold(0.5)], { on: 0, def: 0.5, nan: 0, wrong: 0 }],
    ["強さ 0.51", [hold(0.51)], { on: 0.5, def: 0.5, nan: 0, wrong: 0 }],
    ["数でない強さ", [hold(NaN)], { on: 0, def: 0.5, nan: 1, wrong: 0 }],
    ["攻める側のチームの合図", [hold(1, "B")], { on: 0, def: 0.5, nan: 0, wrong: 1 }],
  ]) assert.deepEqual(count(...slots), { A, B: none }, what);

  /* 抽選: 0 は収録のまま。1〜8 は ID だけが替わり、もとの ID を持つ */
  const m = { meta: { id: "m", x: 1 }, y: 2 }, nine = Array.from({ length: 9 }, (_, i) => seedOf(m, i));
  assert.equal(nine[0], m);
  assert.deepEqual(nine[8], { meta: { id: "m#8", x: 1, seedId: "m" }, y: 2 });
  assert.equal(new Set(nine.map((x) => x.meta.id)).size, 9, "9 つとも別の抽選");

  /* 行: 1 チームの 9 つの（点いた秒・守った秒）から */
  const lot = (on, def = 1000, o = {}) => ({ on, def, nan: 0, wrong: 0, ...o });
  const rows = (a, b) => rowsOf("m", a.map((x, i) => ({ A: x, B: b[i] })));
  const flat = (on, def) => Array.from({ length: 9 }, (_, i) => lot(on + (i === 1 ? 0.5 : i === 2 ? -0.5 : 0), def));   // 平均はちょうど on。9 つが全部同じにはならない
  const high = flat(100), low = flat(3);
  const says = (a, b, list, words) => { const got = pressProblems(rows(a, b), list); assert.equal(got.length, words.length, `文が ${words.length} つのはず（${words.flat().join("・")}）。出た文: ${got.join("／")}`); words.forEach((w, i) => w.forEach((x) => assert.ok(got[i].includes(x), `${got[i]} に「${x}」`))); return got; };
  assert.deepEqual(shortOf(rows(high, low)), ["m B"], "届いていない名前");
  assert.deepEqual(shortOf(rows(high, flat(100, 599))), ["m B"], "守った時間が足りなければ、割合が高くても、届いた側に入れない");
  says(high, low, ["m B"], []);
  says(high, low, [], [["m B: 守る時間の 2% に届かない（9 つの平均 0.30%・収録の抽選 0.30%）", "docs/MATCH_PACKS.md の「5. テスト」", "rpdx/test/pressing.test.mjs の LOW_PRESS", "前から在る試合なら足さず", '貼る行 → "m B",']]);
  const fixed = says(high, high, ["m B"], [["m B: 守る時間の 2% に届いた", "一覧・todo の印・要件 TAC-03 の 3 つを直す"]]);
  const just = rows(high, low).map((r) => (r.team === "B" ? { ...r, mRate: LINE } : r));   // ちょうど 2% は、届いた側（割り算の端数が入らないように、平均を直に置く）
  assert.deepEqual(pressProblems(just, []), []);
  assert.equal(pressProblems(just, ["m B"]).length, 1);
  says(high, [lot(25), ...low.slice(1)], ["m B"], []);                             // 収録の抽選だけが 2% をまたいでも、替わらない（上へ・下へ）
  says(high, [lot(3), ...high.slice(1)], [], []);
  says(high, [lot(3), ...high.slice(1)], ["m B"], [["2% に届いた"]]);               // 平均がまたげば、収録の抽選が届かなくても替わる（上へ・下へ）
  says(high, [lot(25), ...low.slice(1)], [], [["2% に届かない"]]);
  const unmeasured = [
    says(high, [...low.slice(0, 8), lot(3, 599)], ["m B"], [["m B: 測れていない（抽選 8（0 = 収録）: 守った 599 秒・数でない合図 0・守る側でない合図 0）", "一覧には足さない"]]),
    says(high, flat(100, 600), [], []),                                            // ちょうど 600 秒は、測れている
    says(high, [lot(0, 0), ...low.slice(1)], [], [["守った 0 秒"]]),                 // 0 で割った値を、合格と読まない
    says(high, [lot(3, 1000, { nan: 2 }), ...low.slice(1)], ["m B"], [["数でない合図 2"]]),
    says(high, [lot(3, 1000, { wrong: 2 }), ...low.slice(1)], ["m B"], [["守る側でない合図 2"]]),
    says(Array(9).fill(lot(100)), Array(9).fill(lot(3)), ["m B"], [["m A: 測れていない", "全部同じ数"], ["m B: 測れていない", "全部同じ数"]]),
    says(high, Array(9).fill(lot(3)), ["m B"], []),                                // 片方のチームだけが 9 つとも同じ（どれも 0% など）は、在りうる
    says(high, low, ["m B", "m C"], [["m C: 見ていないチームが、一覧に在る"]]),
  ];
  assert.ok([fixed, ...unmeasured].flat().every((x) => !x.includes("貼る行")), "足してはいけないときは、貼る行を出さない");
};

test("#239 連動プレス: 守る時間の 2% に届かないチームが、いま届いていないチームの一覧と同じ（抽選を替えた 9 つの平均）", (ctx) => {
  assert.equal(RPDX.tactics.pressSpans, undefined, "画面に出る指標が入った。点いた秒・守った秒・固まりの数を、ここの数え方と突き合わせる行に替える（#231）");
  const rows = pressRows();
  assert.equal(rows.length, 2 * Object.keys(MATCHES).length, "収録した試合の 2 チームずつ");
  for (const r of rows) {
    ctx.diagnostic(`連動プレス ${r.id} ${r.team}: 9 つの平均 ${(100 * r.mRate).toFixed(2)}%・収録の抽選 ${(100 * r.rate).toFixed(2)}%（守った ${r.nine[0].def} 秒のうち ${r.nine[0].on} 秒）`
      + ((r.mRate >= LINE) !== (r.rate >= LINE) ? "／★ 平均と収録の抽選で、2% の上と下が分かれている" : ""));
  }
  checkPressJudge();
  assert.deepEqual(pressProblems(rows, LOW_PRESS), []);
});

test("#239 満たしたとき（連動プレス）: 収録した試合のどのチームも、守る時間の 2% 以上で点く（抽選を替えた 9 つの平均）", { todo: "直るまで落ちるのが予定どおり（#231）" }, () => {
  assert.deepEqual(shortOf(pressRows()), []);
});
