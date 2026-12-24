// #222 並ぶ順・延長を選ぶ前と後・鎖の区間・区切りの瞬間の跳びを、番号から作る見本で見るための部品（決定論。Math.random は使わない）。
// ここは src を読み込まない（どの世界で動かすかは、呼ぶ側が fresh で渡す）。比べる 2 つの世界は、別に読み込んだ世界で作る。
import { rng32, driver, buildLive, addEv, posAt, gapOf } from "./live222.mjs";

export const KINDS5 = ["goal", "pen+", "pen-", "shot", "corner"];
const r3 = (v) => Math.round(v * 1000) / 1000;
const steps = (a, b, d) => { const o = []; for (let i = 0; a + i * d <= b + 1e-9; i++) o.push(a + i * d); return o; };
const world = (R, s) => { const m = R.live.matchOf(s); return { R, s, m, sc: R.engine.actualScenario(m) }; };
const at = (w, t) => posAt(w.R, w.m, w.sc, t);
const gapMax = (a, b, ts) => { let worst = 0, when = null; for (const t of ts) { const g = gapOf(at(a, t), at(b, t)); if (g > worst) { worst = g; when = t; } } return { worst, when }; };
// 保存して開き直した世界
const reopen = (fresh, make, savedAt, wall = 2_000_000) => {
  const R = fresh(), s = R.live.fromObj(JSON.parse(JSON.stringify({ ...R.live.toObj(make(R)), ...(savedAt == null ? {} : { savedAt }) })), wall);
  if (!s) throw new Error("開き直せない");
  return world(R, s);
};
// 試合の下ごしらえ: 追加時間を番号から決め、先発のフィールドの選手と控えを並べる
const setup = (R, seed, id) => {
  const rnd = rng32(seed), pk = (a) => a[Math.floor(rnd() * a.length)];
  const cfg = { ...R.generic.template(), seed: id, added1: pk([0, 2, 5]), added2: pk([0, 3, 5, 7]) };
  const base = R.generic.createMatch(cfg), [A, B] = base.teamOrder, each = (f) => Object.fromEntries(base.teamOrder.map((k) => [k, f(k, Object.values(base.teams[k].phases[0].assign))]));
  return { rnd, pk, cfg, base, A, B, END: base.time.h2.end, H2: base.time.h2.start,
    out: each((k) => Object.entries(base.teams[k].phases[0].assign).filter(([slot]) => slot !== "GK").map(([, no]) => no)),
    bench: each((k, xi) => base.teams[k].squad.filter((p) => !xi.includes(p.no)).map((p) => p.no)),
    benchF: each((k, xi) => base.teams[k].squad.filter((p) => !xi.includes(p.no) && p.pos !== "GK").map((p) => p.no)) };
};

/* ---------------- 延長を選ぶ前と後（後半の終わりの 60 秒より前が変わらない） ----------------
   番号   0〜  999 本編の記録 0〜3 個と、終わりちょうど・過ぎた記録 1〜2 個
        1,000〜1,999 記録が全部、終わりの 1 秒前まで（最後の 60 秒に決まった PK・半分は 1 秒前にコーナー）
        2,000〜2,599 上と同じ記録に、止めた時計と交代（2,200〜 = ハーフタイムの、つながった 2 つ・2,400〜 = 終わりの 1 秒前の、つながった 2 つ）
        2,600〜2,999 終わりの前の 1 秒の中の記録と、1〜300 秒過ぎた記録（並びが入れ替わる。開き直したあとも見る）
        3,000〜3,099 終わりの 600〜100 秒前のコーナーと、2〜6.9 秒後の守る側の警告（警告を置く場所が、旗になる） */
export const selectCase = (R, n) => {
  const g = n < 1000 ? 1 : n < 2000 ? 2 : n < 2600 ? 3 : n < 3000 ? 4 : 5;
  const c = setup(R, 0x22300000 + n, `c10-${n}`), { rnd, pk, END, H2, A, B, out, bench, benchF } = c;
  const ev = (kind, t, team0) => { const u = rnd(), team = team0 ?? (u < 0.5 ? A : B); return { kind, t: r3(t), team, no: pk(out[team]), cell: Math.floor(rnd() * 9) }; };
  let evs, subs = [];
  if (g <= 3) {
    const k = Math.floor(rnd() * 4), near = n % 2 === 1, body = [];
    for (let i = 0; i < k; i++) { const kind = pk(KINDS5), t = near ? END - 600 + rnd() * 599 : 60 + rnd() * (END - 61); body.push(ev(kind, t)); }
    body.sort((a, b) => a.t - b.t);
    if (g === 1) {
      const m = 1 + Math.floor(rnd() * 2), tail = [];
      for (let i = 0; i < m; i++) { const kind = pk(KINDS5), over = rnd() < 0.5, t = over ? END + 1 + rnd() * 299 : END; tail.push(ev(kind, t)); }
      evs = [...body, ...tail];
    } else {
      const pen = ev("pen+", END - 60 + rnd() * 59), corner = ev("corner", END - 1);
      evs = [...body, pen, ...(Math.floor(n / 2) % 2 === 1 ? [corner] : [])];
    }
  } else if (g === 4) {
    const i = n - 2600, k1 = KINDS5[Math.floor(i / 16) % 5], k2 = KINDS5[Math.floor(i / 80) % 5];
    evs = [ev(k1, END - 0.999 + rnd() * 0.998), ev(k2, END + 1 + rnd() * 299)];
  } else {
    const t = END - (600 - 5 * (n - 3000 + 0.5)), team = n % 2 === 0 ? A : B, corner = ev("corner", t, team), gap = 2 + rnd() * 4.9;
    evs = [corner, ev("yellow", corner.t + gap, team === A ? B : A)];
  }
  if (g === 3) {
    const rs = rng32(0x22310000 + n), ps = (a) => a[Math.floor(rs() * a.length)], named = new Set(evs.filter((e) => e.kind !== "corner").map((e) => e.team + "#" + e.no));
    if (n >= 2200) {
      const team = rs() < 0.5 ? A : B, a = ps(out[team].filter((no) => !named.has(team + "#" + no))), b = ps(benchF[team]), q = ps(benchF[team].filter((x) => x !== b)), t = n < 2400 ? H2 : END - 1;
      subs = [{ t, team, out: a, in: b }, { t, team, out: b, in: q }];
    } else {
      const m = 1 + Math.floor(rs() * 2), forms = m === 2 ? ["mid", "end"] : [rs() < 0.5 ? "mid" : "end"], usedOut = new Set(), usedIn = new Set();
      for (const f of forms) {
        const team = rs() < 0.5 ? A : B, outs = out[team].filter((no) => !named.has(team + "#" + no) && !usedOut.has(team + "#" + no)), ins = bench[team].filter((no) => !usedIn.has(team + "#" + no));
        const o = ps(outs), i = ps(ins); usedOut.add(team + "#" + o); usedIn.add(team + "#" + i);
        subs.push({ t: f === "mid" ? r3(H2 + 60 + rs() * (END - 60 - (H2 + 60))) : rs() < 0.5 ? r3(END + 1 + rs() * 299) : END, team, out: o, in: i });
      }
    }
  }
  return { ...c, n, g, evs, subs };
};
const selectWorld = (fresh, c, mode) => {
  const R = fresh();
  let s = buildLive(R, c.cfg, c.evs);
  for (const x of c.subs) s = R.live.withSub(s, x);
  if (c.g === 3) { const o = driver(R, c.cfg); o.s = s; s = o.toEndH2(0).s; }
  if (mode !== "前") s = R.live.withExtra(s, true);
  if (mode === "開き直し") return reopen(fresh, () => s);
  return world(R, s);
};
// 位置のずれの最大［m］。見る時刻 = 終わりの 600〜60 秒前を 2 秒おき・それより前を 120 秒おき
export const selectGap = (fresh, n) => {
  const c = selectCase(fresh(), n), P = selectWorld(fresh, c, "前"), ts = [...steps(n % 30, c.END - 600, 120), ...steps(c.END - 600, c.END - 60, 2)];
  return ["直後", ...(c.g === 4 ? ["開き直し"] : [])].map((mode) => { const V = selectWorld(fresh, c, mode); if (!V.m.time.h3 || V.m.time.h2.end !== c.END) throw new Error(`番号 ${n}: 試合の時刻が合わない`); return { n, mode, ...gapMax(P, V, ts) }; });
};

/* ---------------- 並ぶ順（保存して開き直す前と後・延長に出来事を足す前と後） ---------------- */
const listOf = (s) => JSON.stringify(s.events.map((e) => [e.t, e.type, e.team, e.p ?? null, e.no ?? null]).concat(s.subs.map((x) => [x.t, x.team, x.out, x.in, x.p ?? null])));
const points = (w, to = Infinity) => JSON.stringify([w.m.possessionKP.filter((p) => p[0] <= to), w.m.ballAnchors.filter((p) => p.t <= to)]);
const body = (END) => [...steps(0, END - 600, 120), ...steps(END - 600, END - 20, 10), ...steps(END - 18, END, 1)];
// 合わない所の一覧を返す（空なら合格）
const comparer = (n) => {
  const bad = [];
  return { bad, pos: (what, a, b, ts) => { const g = gapMax(a, b, ts); if (!(g.worst <= 0.001)) bad.push(`番号 ${n}・${what}: 位置が ${g.worst.toFixed(4)} m 違う（${g.when} 秒）`); },
    same: (what, a, b) => { if (a !== b) bad.push(`番号 ${n}・${what}`); }, ok: (cond, what) => { if (!cond) bad.push(`番号 ${n}・${what}`); } };
};
// 0〜199: 延長なしで、終わりの 0.5 秒前と 3 秒あとの記録 → 延長を選ぶ（置かれる順は、入れたままの時刻の順と逆になる）。
//   延長前半 120 秒に出来事を足しても、その 60 秒前まで変わらない。保存して開き直しても、試合の全部が変わらない
export const swapCheck = (fresh, n) => {
  const K = comparer(n), c = setup(fresh(), 0x22320000 + n, `c3o-${n}`), { rnd, pk, END } = c;
  const who = () => { const team = rnd() < 0.5 ? c.A : c.B; return { team, no: pk(c.out[team]), cell: Math.floor(rnd() * 9) }; };
  const X = { kind: KINDS5[Math.floor(n / 8) % 5], t: r3(END - 0.5), ...who() }, Y = { kind: KINDS5[Math.floor(n / 40) % 5], t: END + 3, ...who() }, Z = { kind: KINDS5[n % 5], t: END + 120, ...who() };
  const make = (R) => R.live.withExtra(buildLive(R, c.cfg, [X, Y]), true), one = () => { const R = fresh(); return world(R, make(R)); };
  const R2 = fresh(), W1 = one(), W2 = world(R2, addEv(R2, make(R2), Z)), W3 = reopen(fresh, make);
  K.pos("延長の出来事を足す前と後", W1, W2, [...body(END), ...steps(END, END + 60, 5)]);
  K.pos("開き直す前と後", one(), W3, [...body(END), ...steps(END, W1.m.time.h4.end, 60)]);
  K.same("延長の出来事を足す前と後の、流れの点と球の点", points(W1, END + 60), points(W2, END + 60));
  K.same("開き直す前と後の、流れの点と球の点", points(W1), points(W3));
  return K.bad;
};
// 200〜399: 延長なしで、終わりの 200 秒あとの記録 → 止めて延長を選ぶ → 止めている間に、終わりちょうどの記録 → 保存して開き直す
export const lateCheck = (fresh, n) => {
  const K = comparer(n), c = setup(fresh(), 0x22320000 + n, `c3o-${n}`), { rnd, pk, END } = c, i = n - 200, w0 = 1_000_000, w1 = w0 + (END + 200) * 1000;
  const who = () => { const team = rnd() < 0.5 ? c.A : c.B; return { team, no: pk(c.out[team]), cell: Math.floor(rnd() * 9) }; }, p1 = who(), p2 = who();
  const make = (R) => {
    const L = R.live;
    let s = L.withClock(L.create(c.cfg), "start", w0, 0);
    s = addEv(R, s, { kind: KINDS5[Math.floor(i / 8) % 5], t: L.tAt(s, w1), ...p1 });
    s = L.withExtra(L.withClock(s, "pause", w1), true);
    return addEv(R, s, { kind: KINDS5[Math.floor(i / 40) % 5], t: L.tAt(s, w1 + 60_000), ...p2 });
  };
  const R1 = fresh(), W1 = world(R1, make(R1)), W2 = reopen(fresh, make, w1 + 120_000, w1 + 180_000);
  K.pos("開き直す前と後", W1, W2, [...body(END), ...steps(END, W1.m.time.h4.end, 60)]);
  K.same("開き直すと、記録の並びが違う", listOf(W1.s), listOf(W2.s));
  K.same("開き直すと、試合の ID が違う", W1.m.meta.id, W2.m.meta.id);
  K.same("開き直すと、流れの点か球の点が違う", points(W1), points(W2));
  return K.bad;
};
// 0〜119: 同じ時刻の交代 2 つ（退く a・入る b → 退く b・入る c）。場所 3（後半の終わりの区切り・延長前半の終わりの区切り・延長の途中）× ホーム／アウェイ
export const linkedCheck = (fresh, n) => {
  const K = comparer(n), c = setup(fresh(), 0x22330000 + n, `c3s-${n}`), { rnd, pk, END } = c, place = n % 3, team = Math.floor(n / 3) % 2 === 0 ? c.A : c.B, linked = Math.floor(n / 6) % 2 === 0;
  const a = pk(c.out[team]), d = pk(c.out[team].filter((x) => x !== a)), b = pk(c.benchF[team]), q = pk(c.benchF[team].filter((x) => x !== b)), u = rnd(), out2 = linked ? b : d;
  const make = (R) => {
    const o = driver(R, c.cfg);
    if (place === 0) return o.toH2().runTo(END + 30).sub(team, a, b).pause().extra(true).wait(60).sub(team, out2, q);
    o.toH2().runTo(END).pause().extra(true).wait(60).next();
    const T = o.match().time;
    if (place === 1) o.runTo(T.h3.end).wait(60); else o.runTo(r3(T.h3.start + 60 + u * (T.h3.end - T.h3.start - 200))).pause().wait(5);
    return o.sub(team, a, b).wait(5).sub(team, out2, q);
  };
  const R1 = fresh(), o1 = make(R1), W1 = world(R1, o1.s), W2 = reopen(fresh, (R) => make(R).s, o1.w + 60_000, o1.w + 120_000);
  for (const [name, W] of [["開き直す前", W1], ["開き直したあと", W2]]) {
    const l = W.m.subsActual[team];
    if (l.length !== 2 || l[0].t !== l[1].t) throw new Error(`番号 ${n}・${name}: 2 つの交代が、同じ時刻に置かれていない`);
    const on = new Set(W.R.engine.stateAt(W.m, W.sc, l[0].t + 60).players.filter((p) => p.onPitch && p.team === team).map((p) => p.no)), [stay, gone] = linked ? [[q], [a, b]] : [[b, q], [a, d]];
    K.ok(stay.every((x) => on.has(x)) && !gone.some((x) => on.has(x)) && on.size === 11, `${name}: ピッチに居る選手が違う`);
    K.ok(W.R.subs.validateScenario(W.m, W.sc).ok, `${name}: 交代の検査が不合格`);
  }
  K.pos("開き直す前と後", W1, W2, steps(0, W1.m.time.h4.end, 60));
  K.same("開き直すと、記録の並びが違う", listOf(W1.s), listOf(W2.s));
  K.same("開き直すと、試合の ID が違う", W1.m.meta.id, W2.m.meta.id);
  return K.bad;
};

/* ---------------- 区切りの瞬間の跳び: 後半の終わりの 0.01 秒前と、終わりの、位置の差［m］ ---------------- */
export const jumpOf = (fresh, n, kind) => {
  const R = fresh(), c = setup(R, 0x222d0000 + n, `jmp-${n}`), { rnd, pk, END } = c, team = rnd() < 0.5 ? c.A : c.B, no = pk(c.out[team]), cell = Math.floor(rnd() * 9), past = n % 2 === 0 ? 0 : 1 + rnd() * 299;
  const w = world(R, R.live.withExtra(buildLive(R, c.cfg, [{ kind, t: r3(END + past), team, no, cell }]), true));
  const on = (t) => new Map(R.engine.stateAt(w.m, w.sc, t).players.filter((p) => p.onPitch).map((p) => [p.team + "#" + p.no, p])), a = on(END - 0.01), b = on(END), r = { field: 0, gk: 0 };
  if (a.size !== b.size) return { field: Infinity, gk: Infinity };
  for (const [k, p] of a) { const q = b.get(k), d = q ? Math.hypot(p.x - q.x, p.y - q.y) : Infinity, key = p.role === "GK" ? "gk" : "field"; if (!(d <= r[key])) r[key] = Number.isFinite(d) ? d : Infinity; }
  return r;
};

/* ---------------- 鎖の区間（だれが・いつからいつまで球を持つか）: 延長なしと、延長を選んだあと ----------------
   番号 ÷ 3 の余り = 0 得点・1 シュート・2 コーナー（終わりちょうどの記録 1 つだけ）。得点は終わりの 17 秒前・ほかは 12 秒前より前に始まる区間を比べる */
export const chainDiff = (fresh, n) => {
  const kind = ["goal", "shot", "corner"][n % 3], c = setup(fresh(), 0x22340000 + n, `seg-${n}`), { rnd, pk, END } = c, team = rnd() < 0.5 ? c.A : c.B, ev = { kind, t: END, team, no: pk(c.out[team]) };
  const segs = (extra) => {
    const R = fresh(); let s = buildLive(R, c.cfg, [ev]); if (extra) s = R.live.withExtra(s, true);
    const w = world(R, s), out = [], lim = END - (kind === "goal" ? 17 : 12);
    R.engine.stateAt(w.m, w.sc, 100);
    for (let t = 0; t < END; t += 0.25) { const x = R.engine.carrierAt(w.m, w.sc, t); if (!x || x.seg.t0 >= lim) continue; const l = out[out.length - 1]; if (!l || l.t0 !== x.seg.t0) out.push(x.seg); }
    return out;
  };
  const a = segs(false), b = segs(true);
  let bad = 0;
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const x = a[i], y = b[i]; if (!(x && y && Math.abs(x.t0 - y.t0) <= 1e-6 && Math.abs(x.t1 - y.t1) <= 1e-6 && x.team === y.team && x.no === y.no && (x.restart || null) === (y.restart || null))) bad++; }
  return { seen: a.length, bad };
};

/* ---------------- 区切りの近くの記録 1 つの、2 つの世界の差（文を戻す前と後） ----------------
   番号 0〜199・400〜449・500〜549 = 後半の終わり・ほかは延長前半の終わり。0〜399 得点・400〜499 決まった PK（どちらも最後の 60 秒）・500〜599 コーナー（最後の 1 秒） */
export const lateCase = (R, n) => {
  const kind = n < 400 ? "goal" : n < 500 ? "pen+" : "corner", first = n < 200 || (n >= 400 && n < 450) || (n >= 500 && n < 550);
  const rnd = rng32(0x22360000 + n), cfg = { ...R.generic.template(), extra: true, seed: `late-${n}` }, base = R.generic.createMatch(cfg), T = base.time, END = first ? T.h2.end : T.h3.end;
  const team = base.teamOrder[rnd() < 0.5 ? 0 : 1], out = Object.entries(base.teams[team].phases[0].assign).filter(([slot]) => slot !== "GK").map(([, no]) => no);
  let t = r3(END - rnd() * (kind === "corner" ? 1 : 60));
  if (t >= END) t = r3(END - 0.001);
  return { cfg, END, ev: { kind, t, team, no: out[Math.floor(rnd() * 10)], cell: Math.floor(rnd() * 9) } };
};
export const lateGap = (fa, fb, n, ts) => { const mk = (f) => { const R = f(), c = lateCase(R, n); return [c, world(R, buildLive(R, c.cfg, [c.ev]))]; }, [c, a] = mk(fa), [, b] = mk(fb); return gapMax(a, b, ts(c.END)).worst; };
