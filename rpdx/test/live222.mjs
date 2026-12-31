// #222 の試験で使う部品。ここは src を読み込まない（どの世界で動かすかは、呼ぶ側が R で渡す）。
// - freshMaker: 何も計算していない、まっさらな世界を作る（比べる値は、毎回、別に読み込んだ世界で作る）。
//   patches を渡すと、src の文を書き換えた世界を作る（直した行を戻すと試験が落ちることを確かめるため）。
// - 位置の写し・ずれ・ダイジェスト。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import vm from "node:vm";

// FNV-1a 32bit（golden.test.mjs と同じ。依存ゼロの安定ハッシュ）
export const fnv = (str) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
  }
  return ("0000000" + h.toString(16)).slice(-8);
};

export const freshMaker = (srcDir, order) => {
  const text = Object.fromEntries(order.map((f) => [f, readFileSync(join(srcDir, f), "utf8")]));
  const plain = Object.fromEntries(order.map((f) => [f, new vm.Script(text[f], { filename: join(srcDir, f) })]));
  // patches: { "engine.mjs": [[前の文, あとの文], ...] }。前の文が 1 か所に無ければ、壊し方が古いので例外にする
  return (patches) => {
    const scripts = order.map((f) => {
      if (!patches || !patches[f]) return plain[f];
      let s = text[f];
      for (const [a, b] of patches[f]) {
        if (s.split(a).length !== 2) throw new Error(`壊す行が 1 か所に見つからない（${f}）: ${a}`);
        s = s.replace(a, () => b);
      }
      // 書き替えた版は、本物と別の名前にする（同じ名前だと、カバレッジが本物の続きとして数える）
      return new vm.Script(s, { filename: "壊した版/" + f });
    });
    const keep = globalThis.RPDX;
    try {
      delete globalThis.RPDX;
      for (const s of scripts) s.runInThisContext();
      return globalThis.RPDX;
    } finally { globalThis.RPDX = keep; }
  };
};

// 試験の脇に置いた 2 つのファイル: 直す前の src で取った値（live222-pins.json）と、前の版が書き出した文書（live222-saved.json）
export const loadCtx = (dir, R) => ({
  pins: JSON.parse(readFileSync(join(dir, "live222-pins.json"), "utf8")),
  saved: JSON.parse(readFileSync(join(dir, "live222-saved.json"), "utf8")),
  matches: Object.fromEntries(Object.keys(R.data.MATCHES).map((id) => [id, true])),
  matchOf: (R2, id) => R2.data.MATCHES[id],
});

// 時刻 t の、ピッチ上の全員と球の位置（名前順）
export const posAt = (R, m, sc, t) => {
  const st = R.engine.stateAt(m, sc, t);
  const out = [["ball", st.ball.x, st.ball.y]];
  for (const p of st.players) if (p.onPitch) out.push([p.team + "#" + p.no, p.x, p.y]);
  return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
};
// 2 つの写しのずれの最大［m］。人が合わない・数でない値があれば Infinity（「ずれ 0」と見分ける）
export const gapOf = (a, b) => {
  if (a.length !== b.length) return Infinity;
  let mx = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i][0] !== b[i][0]) return Infinity;
    const d = Math.hypot(a[i][1] - b[i][1], a[i][2] - b[i][2]);
    if (!Number.isFinite(d)) return Infinity;
    if (d > mx) mx = d;
  }
  return mx;
};
// 世界のダイジェスト。digits を渡すと、その桁で丸めた文字の FNV。渡さなければ、丸めない値（8 バイトずつ）の sha256
export const worldDigest = (R, m, sc, ts, digits) => {
  if (digits != null) {
    let s = "";
    for (const t of ts) for (const [k, x, y] of posAt(R, m, sc, t)) s += `${k}:${x.toFixed(digits)},${y.toFixed(digits)};`;
    return fnv(s);
  }
  const h = createHash("sha256");
  for (const t of ts) for (const [k, x, y] of posAt(R, m, sc, t)) { h.update(k); h.update(Buffer.from(new Float64Array([x, y]).buffer)); }
  return h.digest("hex").slice(0, 16);
};
export const timesOf = (R, m, step, from = 7) => {
  const r = R.engine.playedRange(m), ts = [];
  for (let t = r.t0 + from; t < r.t1; t += step) ts.push(t);
  return ts;
};

// 延長なしのライブの見本（出来事の種類ごと。条件 4）。名前 → 記録
export const plainLiveCases = (R) => {
  const { live: L, generic: G } = R;
  const cfg = G.template(), b = G.createMatch(cfg), [A, B] = b.teamOrder, T = b.time;
  const xi = Object.values(b.teams[A].phases[0].assign), bench = b.teams[A].squad.map((p) => p.no).filter((n) => !xi.includes(n));
  const one = (ev) => L.withEvent(L.create(cfg), ev);
  const out = {
    "出来事なし": L.create(cfg),
    "得点": one({ t: 1800, type: "goal", team: A, no: 9 }),
    "シュート": one({ t: 1800, type: "shot", team: B, no: 10 }),
    "コーナー": one({ t: 1800, type: "corner", team: A }),
    "警告": one({ t: 1800, type: "yellow", team: B, no: 4 }),
    "退場": one({ t: 1800, type: "red", team: B, no: 4 }),
    "ファウル": one({ t: 1800, type: "foul", team: A, no: 6 }),
    "PK 成功": L.withPenalty(L.create(cfg), { t: 1800, team: A, kicker: 9, cell: 2, scored: true }),
    "PK 失敗": L.withPenalty(L.create(cfg), { t: 1800, team: B, kicker: 10, cell: 4, scored: false }),
    "交代": L.withSub(L.create(cfg), { t: 3600, team: A, out: xi[5], in: bench[1] }),
  };
  // いろいろ: ハーフタイムの近く・終わりの近く・終わりちょうど・終わりを過ぎた時刻・開始の直後・交代
  let s = L.create(cfg);
  for (const ev of [
    { t: 5.5, type: "shot", team: A, no: 9 }, { t: 900, type: "corner", team: B }, { t: 925, type: "goal", team: B, no: 10 },
    { t: T.h1.end - 3, type: "corner", team: A }, { t: T.h2.start, type: "yellow", team: B, no: 5 }, { t: T.h2.start + 700, type: "goal", team: A, no: 11 },
    { t: T.h2.start + 714, type: "shot", team: B, no: 9 }, { t: T.h2.end - 200, type: "yellow", team: A, no: 3 }, { t: T.h2.end - 30, type: "goal", team: A, no: 9 },
    { t: T.h2.end, type: "shot", team: B, no: 7 }, { t: T.h2.end + 180, type: "goal", team: B, no: 10 },
  ]) s = L.withEvent(s, ev);
  s = L.withPenalty(s, { t: 2000, team: A, kicker: 9, cell: 0, scored: true });
  s = L.withPenalty(s, { t: T.h2.start + 1500, team: B, kicker: 10, cell: 8, scored: false });
  s = L.withSub(s, { t: T.h2.start, team: A, out: xi[4], in: bench[1] });
  s = L.withSub(s, { t: T.h2.start + 1200, team: A, out: xi[7], in: bench[2] });
  out["いろいろ"] = s;
  // 後半のコーナーのすぐあとの、守る側の警告（警告を置く場所が、旗になる）
  for (const [name, atk, def] of [["ホーム", A, B], ["アウェイ", B, A]])
    out[`${name}のコーナーの 4.5 秒あとの警告`] = L.withEvent(L.withEvent(L.create(cfg), { t: 3650.5, type: "corner", team: atk }), { t: 3655, type: "yellow", team: def, no: 4 });
  // ハーフタイムに、つながった交代 2 つ（退く a・入る b → 退く b・入る c）。延長の無い試合では、当てる順を変えていない
  const outA = Object.entries(b.teams[A].phases[0].assign).filter(([slot]) => slot !== "GK").map(([, no]) => no), inA = b.teams[A].squad.filter((p) => !xi.includes(p.no) && p.pos !== "GK").map((p) => p.no);
  out["ハーフタイムのつながった交代 2 つ"] = L.withSub(L.withSub(L.create(cfg), { t: T.h2.start, team: A, out: outA[5], in: inA[0] }), { t: T.h2.start, team: A, out: inA[0], in: inA[1] });
  out["いろいろ（アディショナルタイム 0 分と 3 分）"] = L.withCfg(s, { ...cfg, added1: 0, added2: 3 });
  return out;
};
// 延長なしのライブの値: 試合の ID・試合の中身の FNV・世界のダイジェスト
export const liveCaseValue = (R, s, digits) => {
  const m = R.live.matchOf(s), sc = R.engine.actualScenario(m);
  return `${m.meta.id}|${fnv(JSON.stringify(m))}|${worldDigest(R, m, sc, timesOf(R, m, 61), digits)}`;
};

// 画面の操作をまねる（時計を進める・区切りで自動で止まる・「▶ ◯◯開始」・時計合わせ・入力）
export const driver = (R, cfg, wall0 = 1_000_000) => {
  const { live: L, generic: G } = R;
  const o = { s: L.create(cfg), w: wall0 };
  o.match = () => G.createMatch(o.s.cfg);
  o.t = () => L.tAt(o.s, o.w);
  o.start = () => { o.s = L.withClock(o.s, "start", o.w, 0); return o; };
  o.runTo = (t) => { o.w += Math.round((t - o.t()) * 1000); const st = L.atHalfBreak(o.s, o.match(), o.w); if (st) o.s = st; return o; };
  o.next = () => { o.s = L.startSecondHalf(o.s, o.match(), o.w); return o; };
  o.pause = () => { o.s = L.withClock(o.s, "pause", o.w); return o; };
  o.resume = () => { o.s = L.withClock(o.s, "resume", o.w); return o; };
  o.sync = (t) => { o.s = L.withClock(o.s, "sync", o.w, t); return o; };
  o.plus = (sec) => o.sync(o.t() + sec);                       // 「＋1 分」「−1 分」
  o.wait = (sec) => { o.w += sec * 1000; return o; };
  o.ev = (type, team, extra) => { o.s = L.withEvent(o.s, { t: o.t(), type, team, ...extra }); return o; };
  o.pen = (team, scored) => { o.s = L.withPenalty(o.s, { t: o.t(), team, cell: 4, scored }); return o; };
  o.sub = (team, outNo, inNo) => { o.s = L.withSub(o.s, { t: o.t(), team, out: outNo, in: inNo }); return o; };
  o.cfg = (cfg2) => { o.s = L.withCfg(o.s, cfg2); return o; };
  o.extra = (on) => { o.s = L.withExtra(o.s, on); return o; };
  o.brk = () => L.breakAt(o.s, o.match(), o.w);
  // 前半を終え、後半を始めた所まで
  o.toH2 = () => { const T = o.match().time; return o.start().runTo(T.h1.end).wait(900).next(); };
  // 後半の終わりで止まっている所まで（延長つきなら自動で止まる。延長なしなら、その時刻で一時停止する）
  o.toEndH2 = (over = 0) => { o.toH2(); const T = o.match().time; o.runTo(T.h2.end + over); if (L.isRunning(o.s)) o.pause(); return o.wait(120); };
  o.toEndH3 = () => { o.toEndH2().next(); return o.runTo(o.match().time.h3.end).wait(120); };
  return o;
};

/* ---------------- 種から作る見本（決定論。Math.random は使わない） ---------------- */
export const rng32 = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const r3 = (v) => Math.round(v * 1000) / 1000;
// 出来事の種類（pen+ = 決まった PK・pen- = 外れた PK）を、ライブの記録に入れる
export const addEv = (R, s, e) => {
  const L = R.live;
  if (e.kind === "pen+" || e.kind === "pen-") return L.withPenalty(s, { t: e.t, team: e.team, kicker: e.no, cell: e.cell ?? 4, scored: e.kind === "pen+" });
  if (e.kind === "corner") return L.withEvent(s, { t: e.t, type: "corner", team: e.team });
  return L.withEvent(s, { t: e.t, type: e.kind, team: e.team, no: e.no });
};
export const buildLive = (R, cfg, evs) => { let s = R.live.create(cfg); for (const e of evs) s = addEv(R, s, e); return s; };
// 先発のフィールドの選手の背番号
const outfieldOf = (base) => Object.fromEntries(base.teamOrder.map((k) => [k,
  Object.entries(base.teams[k].phases[0].assign).filter(([slot]) => slot !== "GK").map(([, no]) => no)]));
const maker = (base, rnd) => {
  const [A, B] = base.teamOrder, out = outfieldOf(base);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  return { pick, ev: (kind, t, team) => { const k = team ?? (rnd() < 0.5 ? A : B); return { kind, t: r3(t), team: k, no: pick(out[k]), cell: Math.floor(rnd() * 9) }; } };
};
const KINDS7 = ["goal", "shot", "corner", "pen+", "pen-", "yellow", "red"];

/* ---------------- 「あとから足しても、60 秒より前は変わらない」の 1 組 ----------------
   組は 160 通り: 最後に足す種類 5 × 前の種類 8（無しを含む）× 場所 4（延長前半・延長後半・2 つの境目）。
   n を 160 で割った余りが組・n そのものが種。間隔は 10〜600 秒（半分は 10〜90 秒に寄せる）。
   境目の組は、足す出来事を、ピリオドの始まりから 24 秒以内に置く。
   160 組を 1 巡するごとに、奇数の巡では、本編に関係の無い出来事を 1〜3 個足す。 */
export const PAST = { added: ["goal", "shot", "corner", "pen+", "pen-"], prev: [null, ...KINDS7], place: ["h3", "h4", "b3", "b4"] };
export const pastCase = (R, n) => {
  const rnd = rng32(0x22200000 + n), c = n % 160;
  const added = PAST.added[c % 5], prev = PAST.prev[Math.floor(c / 5) % 8], place = PAST.place[Math.floor(c / 40)];
  const pk = (a) => a[Math.floor(rnd() * a.length)];
  const cfg = { ...R.generic.template(), extra: true, seed: `past-${n}`, added1: pk([0, 2, 5]), added2: pk([0, 3, 5, 7]), added3: pk([0, 1, 2]), added4: pk([0, 2, 3]) };
  const base = R.generic.createMatch(cfg), T = base.time, mk = maker(base, rnd);
  const gap = rnd() < 0.5 ? 10 + rnd() * 80 : 10 + rnd() * 590;
  const seg = place === "h3" || place === "b3" ? T.h3 : T.h4;
  let tA, tP;
  if (place[0] === "b") { tA = seg.start + rnd() * 24; tP = tA - gap; }
  else {
    tP = seg.start + 1 + rnd() * (seg.end - seg.start - 13);
    tA = tP + gap;
    if (tA > seg.end - 1) tA = tP + 10 + rnd() * Math.max(0, seg.end - 1 - tP - 10);
  }
  const list = [];
  if (Math.floor(n / 160) % 2 === 1) {
    const k = 1 + Math.floor(rnd() * 3), hi = Math.min(tA, tP) - 700;
    for (let i = 0; i < k; i++) list.push(mk.ev(mk.pick(KINDS7), 600 + rnd() * (hi - 600)));
  }
  const prevEv = prev ? mk.ev(prev, tP) : null;
  if (prevEv) list.push(prevEv);
  const addEvt = mk.ev(added, tA);
  return { n, cfg, time: T, list, added: addEvt, prev: prevEv, label: `${place} 前=${prev ?? "無し"} 足す=${added} 間隔=${prevEv ? (addEvt.t - prevEv.t).toFixed(1) : "-"}` };
};
// 見る時刻: 足した出来事の 60 秒ちょうど前・61〜67・90・150・400 秒前と、前の出来事のあと 0〜12 秒（どれも 60 秒以上前だけ）
export const pastTimes = (c) => {
  const tA = c.added.t, ts = [60, 61, 62, 63, 64, 65, 66, 67, 90, 150, 400].map((d) => tA - d);
  if (c.prev) for (let d = 0; d <= 12; d++) if (c.prev.t + d <= tA - 60) ts.push(c.prev.t + d);
  return ts.filter((t) => t >= 0);
};
// 1 組を見る。足す前の世界と、足したあとの世界は、別に読み込んだ世界で作る。返すのは、位置のずれの最大［m］
export const pastCheck = (fresh, n) => {
  const R0 = fresh(), R1 = fresh(), c = pastCase(R0, n);
  const m0 = R0.live.matchOf(buildLive(R0, c.cfg, c.list)), m1 = R1.live.matchOf(buildLive(R1, c.cfg, [...c.list, c.added]));
  const sc0 = R0.engine.actualScenario(m0), sc1 = R1.engine.actualScenario(m1);
  let worst = 0, at = null;
  const ts = pastTimes(c);
  for (const t of ts) {
    const g = gapOf(posAt(R0, m0, sc0, t), posAt(R1, m1, sc1, t));
    if (g > worst) { worst = g; at = t; }
  }
  return { n, label: c.label, worst, at, before: at == null ? null : c.added.t - at, seen: ts.length };
};

/* ---------------- 選手の速さ ---------------- */
// 0.5 秒刻みで、ピッチの上にいて入退場の途中でない選手の速さ［m/s］の最大を返す（role = その刻みの役）。
// skip に入る区間（キックオフの前後など）にかかる 1 刻みは数えない。
// field = { spans, gk } を渡すと、spans の区間では GK（gk に入る選手）だけを数える（喜びの動きの層を分けて見るため）。
// 止める線 stop を渡すと、超えた刻みで走査をやめる（渡さなければ終わりまで）。そのときの v は、始めに線を超えた刻みの中の最大。
// to = 見終えた時刻（終わりまで見たら t1）。
export const speedScan = (R, m, sc, t0, t1, skip = [], field = null, stop = Infinity) => {
  const DT = 0.5, E = R.engine;
  let prev = null, worst = { v: 0, who: null, role: null, t: null }, nan = 0, to = null;
  const steps = Math.floor((t1 - t0) / DT + 1e-9);
  for (let i = 0; i <= steps; i++) {
    const t = t0 + i * DT, st = E.stateAt(m, sc, t), cur = new Map();
    for (const p of st.players) if (p.onPitch && p.entering === 0) cur.set(p.team + "#" + p.no, p);
    if (prev && !skip.some(([a, b]) => t > a && t - DT < b)) {
      const gkOnly = !!field && field.spans.some(([a, b]) => t > a && t - DT < b);
      for (const [k, p] of cur) {
        const q = prev.get(k);
        if (!q || (gkOnly && !field.gk.has(k))) continue;
        const v = Math.hypot(p.x - q.x, p.y - q.y) / DT;
        if (!Number.isFinite(v)) { nan++; continue; }
        if (v > worst.v) worst = { v, who: k, role: p.role, t };
      }
    }
    prev = cur; to = t;
    if (worst.v > stop) break;
  }
  return { ...worst, nan, to };
};
// 流れの値（攻めた側を ＋）の「影響の始まり」と「始まりの値」を、製品の関数を呼ばずに計算する。
// 返すのは、延長の得点ごとの { t, team, ok }。ok = 始まりから得点までの秒が「値の差 × 12 秒」以上（得点の瞬間に 0.95 へ届く組）
export const flowReach = (time, plus, evs) => {
  const FLOW = { goal: [0.95, 90], "pen+": [0.95, 60], "pen-": [0.6, 60], shot: [0.5, 30], corner: [0.7, 60] };
  const sm = (u) => u * u * (3 - 2 * u), out = [];
  for (const seg of [time.h3, time.h4]) {
    const list = evs.filter((e) => FLOW[e.kind] && e.t >= seg.start && e.t < seg.end).map((e) => ({ ...e, t: Math.min(e.t, seg.end - 1) }));
    const cur = [];
    const val = (tt) => {
      let c = null;
      for (const x of cur) if (x.S <= tt) c = x;
      if (!c) return 0;
      if (tt < c.A) return c.v0 + (c.peak - c.v0) * sm((tt - c.S) / (c.A - c.S));
      return tt >= c.Z ? 0 : c.peak * (1 - sm((tt - c.A) / (c.Z - c.A)));
    };
    let prevT = null;
    for (const e of list) {
      const lead = Math.max(e.t - 24, seg.start);
      const S = prevT != null && prevT >= lead ? prevT : seg.start + Math.ceil(Math.round((lead - seg.start) * 1000) / 5000) * 5;
      const v0 = val(S), peak = (e.team === plus ? 1 : -1) * FLOW[e.kind][0], need = Math.abs(peak - v0) * 12;
      if (e.kind === "goal") out.push({ t: e.t, team: e.team, ok: e.t - S >= need, room: e.t - S, need });
      cur.push({ S, v0, peak, A: Math.max(e.t, S + need), Z: e.t + FLOW[e.kind][1] });
      prevT = e.t;
    }
  }
  return out;
};
/* 速さを見る試合（種 n）。4 つの型を順に回す:
   0 ふつう（延長に 3〜6 個）／1 間隔 10〜24 秒の組（相手のシュートのあとの得点を 3 組）／
   2 終わり際の得点（各ピリオドの最後の 40 秒）／3 コーナーの多い試合（延長に 8〜12 本と得点 1 つ）。
   どの型も、本編の前のほうに 0〜2 個の出来事を持つ。
   得点・決まった PK のあと、中央へ戻すキックオフ（55 秒後）までの間の出来事は取り除く（実際の試合では起きない並び）。
   除いて見る所（前からある動き。別に数える）:
   - キックオフ（延長の 2 つの開始と、得点・決まった PK の 55 秒後）の 13 秒前〜14 秒後（整列は 12 秒前から始まる）
   - 得点の 1.5〜40 秒後の、GK のほかの全員（喜びの動きの層。得点した側は旗のそばへ寄り、失点した側は自陣へ戻る） */
export const speedCase = (R, n) => {
  const rnd = rng32(0x22280000 + n), kind = n % 4;
  const pk = (a) => a[Math.floor(rnd() * a.length)];
  const cfg = { ...R.generic.template(), extra: true, seed: `speed-${n}`, added2: pk([3, 5, 7]), added3: pk([0, 1, 2]), added4: pk([0, 2, 3]) };
  const base = R.generic.createMatch(cfg), T = base.time, mk = maker(base, rnd), [A, B] = base.teamOrder;
  const all = [], inX = (seg, a = 0, b = 1) => seg.start + (seg.end - seg.start) * (a + (b - a) * rnd());
  for (let i = Math.floor(rnd() * 3); i > 0; i--) all.push(mk.ev(mk.pick(KINDS7), 300 + rnd() * (T.h2.end - 900)));
  if (kind === 0) for (let i = 3 + Math.floor(rnd() * 4); i > 0; i--) all.push(mk.ev(mk.pick(KINDS7), inX(rnd() < 0.5 ? T.h3 : T.h4)));
  if (kind === 1) for (const seg of [T.h3, T.h4, rnd() < 0.5 ? T.h3 : T.h4]) {
    const t = inX(seg, 0.05, 0.9), who = rnd() < 0.5 ? A : B;
    all.push(mk.ev("shot", t, who), mk.ev("goal", t + 10 + rnd() * 14, who === A ? B : A));
  }
  if (kind === 2) {
    const g0 = rnd() < 0.5 ? mk.ev("goal", T.h2.end - 1.5 - rnd() * 38) : null;
    if (g0) all.push(g0);
    all.push(mk.ev("goal", T.h3.end - 1.5 - rnd() * 38), mk.ev(mk.pick(["goal", "pen+"]), T.h4.end - 1.5 - rnd() * 38), mk.ev(mk.pick(KINDS7), inX(T.h3, 0.1, 0.8)));
  }
  if (kind === 3) {
    for (let i = 8 + Math.floor(rnd() * 5); i > 0; i--) all.push(mk.ev("corner", inX(rnd() < 0.5 ? T.h3 : T.h4)));
    all.push(mk.ev("goal", inX(T.h4, 0.1, 0.9)));
  }
  all.sort((a, b) => a.t - b.t);
  const evs = [];
  let lastGoal = -Infinity;
  for (const e of all) {
    if (e.t > lastGoal && e.t - lastGoal <= 55) continue;
    evs.push(e);
    if (e.kind === "goal" || e.kind === "pen+") lastGoal = e.t;
  }
  const skip = [T.h3.start, T.h4.start].map((k) => [k - 13, k + 14]);
  const placed = (t) => (t >= T.h4.start ? Math.min(t, T.h4.end - 1) : t >= T.h3.start ? Math.min(t, T.h3.end - 1) : Math.min(t, T.h2.end - 1));
  for (const e of evs) if (e.kind === "goal" || e.kind === "pen+") {
    const t = placed(e.t), pe = t >= T.h4.start ? T.h4.end : t >= T.h3.start ? T.h3.end : T.h2.end;
    if (t + 55 <= pe - 5) skip.push([t + 55 - 13, t + 55 + 14]);
  }
  const field = { spans: evs.filter((e) => e.kind === "goal").map((e) => [placed(e.t) + 1.5, placed(e.t) + 40]),
    gk: new Set(base.teamOrder.map((k) => k + "#" + base.teams[k].phases[0].assign.GK)) };
  return { n, kind, cfg, time: T, evs, skip, field, plus: base.possessionPlus || A };
};
// 1 試合を見る: 延長の中の最大の速さと、得点の瞬間の流れの値（どちらに攻めても、攻めた側を ＋）
// 止める線 stop を渡したときの v は、延長の中の最大とは限らない。end = 延長の終わりの時刻（to と同じなら、終わりまで見た）
export const speedCheck = (fresh, n, stop = Infinity) => {
  const R = fresh(), c = speedCase(R, n), m = R.live.matchOf(buildLive(R, c.cfg, c.evs)), sc = R.engine.actualScenario(m), T = c.time;
  const top = speedScan(R, m, sc, T.h3.start, T.h4.end, c.skip, c.field, stop);
  const flows = flowReach(T, c.plus, c.evs).map((g) => ({ ...g,
    v: (g.team === c.plus ? 1 : -1) * R.noise.spline(m.possessionKP, Math.min(g.t, g.t >= T.h4.start ? T.h4.end - 1 : T.h3.end - 1))[0] }));
  return { n, kind: c.kind, ...top, end: T.h4.end, flows };
};

/* ---------------- キックオフの 2〜14 秒後の速さ（1 回 = 1 試合の 1 つのキックオフ） ----------------
   種類: a1 出来事の無い試合の延長の開始／a2 前のピリオドの最後の 30 秒に出来事がある試合の延長の開始／
         a3 ピリオドの始まりから 10〜30 秒に出来事（得点・決まった PK・シュート・コーナー）がある試合の延長の開始／
         a3s 同じく 1〜10 秒／ai 延長の得点・決まった PK（3:1）のあとに中央へ戻すキックオフ
         o1・o3・o3s・oi は、延長の無い試合の後半で、同じ形（比べるもと）。
   延長の開始は、i が偶数なら延長前半・奇数なら延長後半。種は、種類が違っても i が同じなら同じ。
   a3・o3 の出来事の時刻は、その回の始めの番号 first からの順で、範囲を等しく分けた格子に置く。 */
const KO_TYPES = ["goal", "pen+", "shot", "corner"], KO_PREV = ["goal", "corner", "shot", "pen+", "pen-", "yellow"];
export const kickCase = (R, kind, i, total, first = 0) => {
  const rnd = rng32(0x222c0000 + i), old = kind[0] === "o";
  const cfg = { ...R.generic.template(), seed: `ko-${i}`, ...(old ? {} : { extra: true }) };
  const base = R.generic.createMatch(cfg), T = base.time, mk = maker(base, rnd);
  const seg = old ? T.h2 : i % 2 === 0 ? T.h3 : T.h4, half = old ? "h2" : i % 2 === 0 ? "h3" : "h4";
  const evs = [];
  let ko = seg.start, type = null, after = null;
  if (kind === "a2") { type = KO_PREV[Math.floor(i / 2) % KO_PREV.length]; evs.push(mk.ev(type, seg.start - 30 + rnd() * 29.999)); }
  if (kind === "a3" || kind === "o3" || kind === "a3s" || kind === "o3s") {
    const per = old ? 1 : 2, slots = total / (4 * per), j = Math.floor((i - first) / (4 * per)), short = kind.endsWith("s");
    type = KO_TYPES[Math.floor(i / per) % 4];
    after = short ? 1 + 9 * (j + 0.5) / slots : 10 + 20 * (j + 0.5) / slots;
    evs.push(mk.ev(type, seg.start + after));
  }
  if (kind === "ai" || kind === "oi") {
    type = Math.floor(i / (old ? 1 : 2)) % 4 === 3 ? "pen+" : "goal";
    const t = seg.start + 30 + rnd() * (seg.end - 75 - seg.start - 30);
    evs.push(mk.ev(type, t));
    ko = evs[0].t + 55;
  }
  return { kind, i, cfg, evs, ko, half, type, after };
};
export const kickCheck = (fresh, kind, i, total, first = 0) => {
  const R = fresh(), c = kickCase(R, kind, i, total, first), m = R.live.matchOf(buildLive(R, c.cfg, c.evs)), sc = R.engine.actualScenario(m);
  const w = speedScan(R, m, sc, c.ko + 2, c.ko + 14, []);
  return { kind, i, half: c.half, type: c.type, after: c.after, v: w.v, who: w.who, t: w.t == null ? null : w.t - c.ko, over: w.v > 9.9 };
};

/* ---------------- 直した行を 1 つずつ戻す形（戻すと、対応する試験が落ちることを確かめるため） ----------------
   名前 → { ファイル: [[いまの文, 戻した文], ...] }。いまの文が 1 か所に無ければ、freshMaker が例外にする。 */
const WIDTH9 = "if (LX && t >= LX.h3.start) for (let i = nA; i < anchors.length; i++) anchors[i].sigmaL = Math.min(anchors[i].sigma, 9);";
export const MUT = {
  "流れの点を、決まった時刻に打たない": { "live.mjs": [["        at.add(ps + n * GRID);\n", "        if (ps + n * GRID >= c.Z) at.add(ps + n * GRID);\n"]] },
  "延長の球の点に、離れる秒数を入れない": { "live.mjs": [["if (a.t >= ps) ballAnchors.push({ ...a, leave: LEAVE });", "if (a.t >= ps) ballAnchors.push({ ...a });"]] },
  "本編の最後の球の点に、離れる秒数を入れない": { "live.mjs": [["if (endOf(ballAnchors[i]) === lastEnd) ballAnchors[i] = { ...ballAnchors[i], leave: LEAVE };", ";"]] },
  "寄せる点に、手前の幅を付けない": { "engine.mjs": [[WIDTH9, ";"]] },
  "影響の始まりを 90 秒前にする": { "live.mjs": [["const LEAD = 24, GRID = 5, SLOW = 12, LEAVE = 12;", "const LEAD = 90, GRID = 5, SLOW = 12, LEAVE = 12;"]] },
  // 幅を 9 秒より縮めるだけでは、遠い選手は速度の上限を守る下限が勝つので、下限も外す
  "寄せる点の手前の幅を 4 秒にして、下限も外す": { "engine.mjs": [
    [WIDTH9, "if (LX && t >= LX.h3.start) for (let i = nA; i < anchors.length; i++) { anchors[i].sigmaL = Math.min(anchors[i].sigma, 4); anchors[i].nofloor = true; }"],
    ["const sg = Math.max(sgRaw, (dA * GAUSS_SLOPE) / ANCHOR_V);", "const sg = a.nofloor && t < a.t ? sgRaw : Math.max(sgRaw, (dA * GAUSS_SLOPE) / ANCHOR_V);"]] },
  "着くのを遅らせない": { "live.mjs": [["const LEAD = 24, GRID = 5, SLOW = 12, LEAVE = 12;", "const LEAD = 24, GRID = 5, SLOW = 0, LEAVE = 12;"]] },
};
