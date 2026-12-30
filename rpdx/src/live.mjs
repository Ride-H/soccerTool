/* =========================================================================
   RPDX.live — ライブ実況セッション（中継を見ながら使うための時計とイベント入力）
   収録パックは「試合が終わってから」の完全な記録だが、ライブでは
   (1) 試合時刻が壁時計で進み、(2) イベントは起きた順に少しずつ増える。
   ここはその 2 点だけを担い、世界の生成は既存エンジン（generic.createMatch）に渡す。

   設計の要点:
   - **セッションは不変**。すべての操作は新しいセッションを返す。同じセッションと同じ壁時計を
     与えれば必ず同じ世界になる（f(session, wallMs) の純関数）。
   - **時計は区間の列**。start/pause/resume/sync を「壁時計→試合時刻」の写像の区間として持つ。
     中継のロスタイムやハーフタイムに合わせて sync でずらせる。
   - **過去は書き換わらない**。入力したイベントが世界へ及ぼす影響は PRE_ROLL 秒前までに限る。
     ライブでは「70分に得点を入れたら30分の表示が変わった」は許されないため、
     アンカーとポゼッションの生成をこの窓の中だけに収める。
   ========================================================================= */
(() => {
  const R = (globalThis.RPDX ??= {});
  const L = (R.live = {});
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  // チームを外から来た記号で引くときは、自分で持っている項目だけを見る（原型の項目を拾わない）
  const own = (o, k) => (o != null && typeof o === "object" && Object.hasOwn(o, k) ? o[k] : undefined);

  // 入力したイベントが過去へさかのぼって効く上限［秒］。これより前の世界は不変。
  L.PRE_ROLL = 60;

  /* ---------------- セッションの生成 ---------------- */
  // cfg は generic.createMatch と同じ形（home/away/added1/added2/seed…）
  L.create = (cfg) => ({
    cfg,
    clock: [],        // 時計の区間: {wall, t, rate}
    events: [],       // 入力したイベント（時刻昇順）
    subs: [],         // 入力した交代 {t, team, out, in}
    pk: [],           // PK コース記録（#189・入力順）
  });

  /* ---------------- 時計 ---------------- */
  // op: "start"（試合開始）/ "pause"（中断）/ "resume"（再開）/ "sync"（中継に合わせて時刻を合わせる）
  // t を省くと、その時点の試合時刻を引き継ぐ。
  L.withClock = (s, op, wallMs, t) => {
    const cur = L.tAt(s, wallMs);
    const at = (rate, t0) => ({ ...s, clock: [...s.clock, { wall: wallMs, t: t0, rate }] });
    if (op === "start") return at(1, t ?? 0);
    if (op === "pause") return at(0, cur);
    if (op === "resume") return at(1, t ?? cur);
    if (op === "sync") return syncMarks(at(s.clock.length && lastSeg(s).rate ? 1 : 0, t ?? cur));
    throw new Error(`live.withClock: 未知の操作 ${op}`);
  };
  const lastSeg = (s) => s.clock[s.clock.length - 1];

  /* ---------------- ピリオドの印（#222） ----------------
     延長のある試合だけ、出来事と交代に、どのピリオドで入れたかの印 p（h2 = 本編・h3・h4）を付ける。
     記録には、入れたままの時刻と印を残す。ピリオドの中に収めるのは、試合を作るとき（matchOf）。
     延長の無い試合は、印を付けず、印を読まない（前のまま）。 */
  const PK3 = ["h2", "h3", "h4"];
  const ms = (v) => Math.round(v * 1000) / 1000;
  // 延長のある試合のピリオドの時刻（延長が無ければ null）
  const extraTime = (cfg) => {
    const T = cfg && cfg.extra ? R.generic.timeOf(cfg) : null;
    return T && T.h3 && T.h4 ? T : null;
  };
  const hasP = (r) => r.p === "h1" || PK3.includes(r.p);
  const byTime = (T, t) => (t >= T.h4.start ? 2 : t >= T.h3.start ? 1 : 0);
  // 記録のピリオド（0 = 本編・1 = 延長前半・2 = 延長後半）。印が無ければ時刻で決める。h1 は本編と読む
  const idxOf = (T, r) => (r.p === "h1" ? 0 : PK3.includes(r.p) ? PK3.indexOf(r.p) : byTime(T, r.t));
  const spanOf = (T, i) => (i === 0 ? [0, T.h2.end] : i === 1 ? [T.h3.start, T.h3.end] : [T.h4.start, T.h4.end]);
  // 試合に置く時刻 t: 印のピリオドの中に収める。終わりちょうど・過ぎたものは、終わりの 1 秒前。raw は入れたままの時刻
  // （ちょうどだと次のピリオドの 0 秒になり、逆のゴールに入る）。
  // 区切りで入れた交代（brk。印が h3 か h4 のときだけ）は、時刻を見ずに、印のピリオドの 0 秒
  // （1 秒前に置くと、区切りの交代が交代の回数に数えられる）。
  const place = (T, r, isSub) => {
    const i = idxOf(T, r), [a, b] = spanOf(T, i);
    if (isSub && r.brk === true && (r.p === "h3" || r.p === "h4")) return { i, t: a };
    const t = Number.isFinite(r.t) ? r.t : a;
    return { i, raw: t, t: t >= b ? b - R.engine.PLACE_BACK : t < a ? a : t };
  };
  // 並べる順は「ピリオド、収めたあとの時刻」（同じなら入れた順）
  const sortPlaced = (T, list, isSub) => list.map((r) => ({ r, k: place(T, r, isSub) }))
    .sort((x, y) => x.k.i - y.k.i || x.k.t - y.k.t).map((x) => x.r);
  const markedIdx = (s) => (s.clock.some((c) => c.p === "h4") ? 2 : s.clock.some((c) => c.p === "h3") ? 1 : 0);
  // 出来事に付ける印: ふつうは時刻が示すピリオド。区切りの前後 1 秒以内だけ、
  // 「時刻が示すピリオド」と「開始の印があるピリオド」の早いほう（時計が空なら時刻だけで決める）
  const stampIdx = (s, T, t) => {
    const i = byTime(T, t);
    if (!s.clock.length) return i;
    if (Math.abs(t - T.h3.start) <= 1 || Math.abs(t - T.h4.start) <= 1) return Math.min(i, markedIdx(s));
    return i;
  };
  // 交代に付ける印: ピリオドの終わりちょうどか、過ぎていて、次の開始の印がまだ無いときは、
  // 次のピリオドの印と「区切りで入れた」印 brk。ほかは出来事と同じ
  const stampSub = (s, T, t) => {
    if (!s.clock.length) {
      if (t === T.h3.start) return { p: "h3", brk: true };
      if (t === T.h4.start) return { p: "h4", brk: true };
      return { p: PK3[byTime(T, t)] };
    }
    const m = markedIdx(s);
    if (m === 0 && t >= T.h3.start) return { p: "h3", brk: true };
    if (m === 1 && t >= T.h4.start) return { p: "h4", brk: true };
    return { p: PK3[stampIdx(s, T, t)] };
  };
  // 「延長の記録」の数: h3・h4 の印の出来事と交代。後半の終わりの区切りで入れた交代（h3 の brk）だけは数えない
  L.extraCount = (s) => (s.events || []).filter((e) => e.p === "h3" || e.p === "h4").length
    + (s.subs || []).filter((x) => (x.p === "h3" && x.brk !== true) || x.p === "h4").length;
  // 開始の印を残す理由になる記録がある、いちばん後のピリオド（区切りの交代は、h3・h4 とも数えない）
  const heldIdx = (s) => {
    let m = 0;
    for (const e of s.events) if (e.p === "h3" || e.p === "h4") m = Math.max(m, PK3.indexOf(e.p));
    for (const x of s.subs) if ((x.p === "h3" || x.p === "h4") && x.brk !== true) m = Math.max(m, PK3.indexOf(x.p));
    return m;
  };
  const without = (o, keys) => {
    const out = {};
    for (const k of Object.keys(o)) if (!keys.includes(k)) out[k] = o[k];
    return out;
  };
  // 時計合わせのあとの、延長の開始の印（延長のある試合だけ。時計が止まっていても動いていても同じ）:
  // 区切りを越えたら、越えた区切りの開始の印を全部付ける（中継に追いつく操作なので、延長に入ったとみる）。
  // そのピリオドの始まり以前（ちょうどを含む）へ戻したら、時計合わせで付けた印は外す
  // （「開始」のボタンで付けた印と、そのピリオドかあとのピリオドに延長の記録がある印は外さない）。
  const syncMarks = (s) => {
    const T = extraTime(s.cfg);
    if (!T) return s;
    const last = lastSeg(s), held = heldIdx(s);
    let clock = s.clock;
    const add = [];
    for (const k of ["h3", "h4"]) {
      const b = T[k].start;
      if (last.t > b) { if (!clock.some((c) => c.p === k)) add.push(k); }
      else if (PK3.indexOf(k) > held && clock.some((c) => c.p === k && c.synced))
        clock = clock.map((c) => (c.p === k && c.synced ? without(c, ["p", "synced"]) : c));
    }
    if (add.length) clock = [...clock.slice(0, -1), ...add.map((k) => ({ wall: last.wall, t: last.t, rate: last.rate, p: k, synced: true }))];
    return clock === s.clock ? s : { ...s, clock };
  };

  // 壁時計［ms］→ 試合時刻［秒］。開始前は 0。
  L.tAt = (s, wallMs) => {
    if (!s.clock.length) return 0;
    let seg = s.clock[0];
    for (const c of s.clock) if (c.wall <= wallMs) seg = c; else break;
    if (wallMs < s.clock[0].wall) return s.clock[0].t;
    return seg.t + (seg.rate ? (wallMs - seg.wall) / 1000 : 0);
  };
  L.isRunning = (s) => !!(s.clock.length && lastSeg(s).rate);

  /* ---------------- イベント入力 ---------------- */
  // ev: { t, type, team, no?, assist?, label?, detail? }
  //   type: goal / shot / corner / yellow / red / foul / penalty（エンジンが解釈する型）
  //   penalty は**試合中の PK**。試合時間 t を持ち、得点・シュートと同列に試合の記録へ入る。
  //   PK 戦（withPk）とは別物 — あちらは試合時間を持たず、順番 n だけを持つ。
  L.withEvent = (s, ev) => {
    if (!ev || typeof ev.t !== "number" || !Number.isFinite(ev.t)) throw new Error("live.withEvent: t が必要");
    if (!ev.type) throw new Error("live.withEvent: type が必要");
    const e = { ...ev, min: ev.min ?? minLabel(s, ev.t) };
    const T = extraTime(s.cfg);
    if (!T) return { ...s, events: [...s.events, e].sort((a, b) => a.t - b.t) };
    // #222 延長のある試合: 印を付ける。延長の記録の時刻は、ミリ秒で丸める
    // （アディショナルタイムを変えて戻したとき、いちばん下の桁が変わらないように）
    const p = hasP(ev) ? ev.p : PK3[stampIdx(s, T, ev.t)];
    const x = p === "h3" || p === "h4" ? { ...e, t: ms(ev.t), p } : { ...e, p };
    return { ...s, events: sortPlaced(T, [...s.events, x], false) };
  };
  L.withSub = (s, sub) => {
    if (!sub || typeof sub.t !== "number") throw new Error("live.withSub: t が必要");
    const T = extraTime(s.cfg);
    if (!T) return { ...s, subs: [...s.subs, { ...sub }].sort((a, b) => a.t - b.t) };
    let x = hasP(sub) ? { ...sub } : { ...sub, ...stampSub(s, T, sub.t) };
    if ((x.p === "h3" || x.p === "h4") && x.brk !== true) x = { ...x, t: ms(x.t) };   // 区切りの交代の時刻は動かさない
    return { ...s, subs: sortPlaced(T, [...s.subs, x], true) };
  };
  // 「ピリオド、収めたあとの時刻」の順でいちばん後のものの番号（同じなら、一覧で後のもの）。無ければ −1
  const lastPlaced = (T, list, isSub) => {
    let k = -1, m = null;
    list.forEach((r, n) => {
      const q = place(T, r, isSub);
      if (!m || q.i > m.i || (q.i === m.i && q.t >= m.t)) { k = n; m = q; }
    });
    return k;
  };
  // 直前に入れたものを取り消す（誤入力の訂正）
  L.undo = (s) => {
    let iEv = s.events.length - 1, iSub = s.subs.length - 1;
    const lastEv = s.events[iEv], lastSub = s.subs[iSub];
    let subLast = !!lastSub && (!lastEv || lastSub.t >= lastEv.t);
    // #222 延長のある試合は、「ピリオド、収めたあとの時刻」の順でいちばん後のものを消す。
    // 延長を選んだ直後・アディショナルタイムを変えた直後は、一覧がこの順に並んでいないので、一覧の最後とは限らない
    const T = extraTime(s.cfg);
    if (T) { iEv = lastPlaced(T, s.events, false); iSub = lastPlaced(T, s.subs, true); }
    if (T && lastSub && lastEv) {
      const a = place(T, s.subs[iSub], true), b = place(T, s.events[iEv], false);
      subLast = a.i > b.i || (a.i === b.i && a.t >= b.t);
    }
    if (subLast) return { ...s, subs: s.subs.filter((_, n) => n !== iSub) };
    if (lastEv) return { ...s, events: s.events.filter((_, n) => n !== iEv) };
    return s;
  };

  /* ---------------- 試合中の PK（#196） ----------------
     PK 戦（下の withPk）と混ぜない。違いは:
       試合中の PK … 試合時間 t を持つ／同じチームに連続で与えられ得る／危険度に効く
       PK 戦       … 試合時間を持たない／順番 n で交互／危険度に関係しない
     コースと結果は PK 戦と同じ格子・同じ意味で持つ（記録の読み方を揃えるため）。 */
  L.withPenalty = (s, ev) => {
    if (!ev || ev.t == null) throw new Error("試合中の PK には t が必要");
    if (!ev.team) throw new Error("試合中の PK には team が必要");
    if (typeof ev.scored !== "boolean") throw new Error("試合中の PK には scored（○×）が必要");
    if (ev.cell != null && (!Number.isInteger(ev.cell) || ev.cell < 0 || ev.cell >= L.PK_COLS * L.PK_ROWS))
      throw new Error("試合中の PK の cell が範囲外");
    return L.withEvent(s, { ...ev, type: "penalty" });
  };

  /* ---------------- PK 戦のコース記録（#189） ----------------
     規律は docs/RESPONSIBLE_ANALYSIS.md §6。ここに入るのは**観測して記帳した事実**だけで、
     確率も次の 1 本の予想も持たない。集計は本数と母数で返す（pkTally）。 */

  // ゴールマウス 7.32×2.44m を 3×3 に切る。番号は 0=低左 1=低中 2=低右 / 3..5=中段 / 6..8=上段。
  // 5×3 も検討したが、1 セルあたりの本数が 1 本以下になり、分けても傾向が見えにくくなる。
  L.PK_COLS = 3;
  L.PK_ROWS = 3;
  L.PK_GOAL_W = 7.32;
  L.PK_GOAL_H = 2.44;

  // セル番号 → ゴール面上の中心［m］。w は幅方向（キッカーから見て左が負）、h は高さ。
  L.pkCellCenter = (cell) => {
    const c = cell % L.PK_COLS, r = Math.floor(cell / L.PK_COLS);
    return { w: (c - (L.PK_COLS - 1) / 2) * (L.PK_GOAL_W / L.PK_COLS),
      h: (r + 0.5) * (L.PK_GOAL_H / L.PK_ROWS) };
  };

  const PK_SIDE = { L: 1, C: 1, R: 1 };          // 助走側 / GK の動き（S=静止は GK のみ）
  const PK_GK = { L: 1, C: 1, R: 1, S: 1 };

  // rec: { team, kicker, gk, approach, gkMove, cell, scored, approachAt?, gkMoveAt?, kickAt? }
  // 蹴る**前**の観測（助走側・GK の早期の動き）は時刻つきで残す。結果だけを記録しても
  // 「GK が早く倒れるか」は後から見られない。
  L.withPk = (s, rec) => {
    if (!rec || !rec.team) throw new Error("PK 記録には team が必要");
    if (!Number.isInteger(rec.cell) || rec.cell < 0 || rec.cell >= L.PK_COLS * L.PK_ROWS)
      throw new Error("PK 記録の cell が範囲外");
    if (typeof rec.scored !== "boolean") throw new Error("PK 記録には scored（○×）が必要");
    if (rec.approach != null && !PK_SIDE[rec.approach]) throw new Error("助走側は L/C/R");
    if (rec.gkMove != null && !PK_GK[rec.gkMove]) throw new Error("GK の動きは L/C/R/S");
    const pk = s.pk || [];
    return { ...s, pk: [...pk, { n: pk.length + 1, ...rec }] };
  };

  // PK の取り消しは PK の列だけを見る（イベント・交代とは入力の文脈が別）
  L.undoPk = (s) => ((s.pk && s.pk.length) ? { ...s, pk: s.pk.slice(0, -1) } : s);

  // 集計は**本数と母数**で返す。割合は返さない（§6: 確率を表示しない）。
  // source: "shootout"（既定・PK 戦）/ "match"（試合中の PK）/ "both"
  // 数える関数を分けると、片方だけ直る不具合を生む。対象の指定で 1 本にする。
  L.pkTally = (s, filter = {}) => {
    const src = filter.source || "shootout";
    const shootout = src === "match" ? [] : (s.pk || []);
    const inMatch = src === "shootout" ? []
      : (s.events || []).filter((e) => e.type === "penalty" && e.cell != null);
    const rows = [...shootout, ...inMatch].filter((r) =>
      (!filter.team || r.team === filter.team) && (filter.kicker == null || r.kicker === filter.kicker));
    const cells = new Array(L.PK_COLS * L.PK_ROWS).fill(0);
    let scored = 0;
    for (const r of rows) { cells[r.cell]++; if (r.scored) scored++; }
    return { cells, total: rows.length, scored };
  };

  // 5 本ずつ → 同点ならサドンデス。**PK 戦（s.pk）だけ**を見る。
  // 試合中の PK（events の penalty）は順番を持たないので、ここには入れない。
  L.pkStanding = (s, teams) => {
    const [a, b] = teams;
    const score = { [a]: 0, [b]: 0 }, taken = { [a]: 0, [b]: 0 };
    for (const r of s.pk || []) { taken[r.team] = (own(taken, r.team) || 0) + 1; if (r.scored) score[r.team] = own(score, r.team) + 1; }
    const n = (s.pk || []).length;
    const next = n % 2 === 0 ? a : b;                 // 交互（先攻は teams[0]）
    return { n: n + 1, team: next, score, taken };
  };

  /* ---------------- PK 戦の進行（#191） ----------------
     位置エンジンには載せない。エンジンは 22 人の連続な f(t)、PK 戦は 2 人の逐次離散イベントで
     構造が違う（#179・#137 で、構造に合わないものを載せると較正済みレイヤーが壊れることを実測済み）。
     ここは記録の上に乗る集計だけを持つ。成否の予測はしない（#187 §6）。 */
  L.PK_REGULAR = 5;                        // 5 本ずつ → 同点ならサドンデス

  // 決着判定。返値 { decided, winner, phase, score, taken, reason }
  //   phase: "regular"（5 本ずつ）/ "sudden"（サドンデス）
  L.pkResult = (s, teams) => {
    const [a, b] = teams;
    const N = L.PK_REGULAR;
    const score = { [a]: 0, [b]: 0 }, taken = { [a]: 0, [b]: 0 };
    for (const r of s.pk || []) { taken[r.team] = own(taken, r.team) + 1; if (r.scored) score[r.team] = own(score, r.team) + 1; }
    const rest = (t) => Math.max(0, N - taken[t]);
    const base = { score, taken };
    if (taken[a] <= N && taken[b] <= N) {
      // 残り本数で追いつけなくなったら、5 本を待たずに決着。
      // 両者が 5 本蹴り終えている場合は「打ち切り」ではなく通常の決着。
      const early = taken[a] < N || taken[b] < N;
      const why = early ? "打ち切り" : `${N} 本ずつ`;
      if (score[a] > score[b] + rest(b)) return { decided: true, winner: a, phase: "regular", reason: why, ...base };
      if (score[b] > score[a] + rest(a)) return { decided: true, winner: b, phase: "regular", reason: why, ...base };
      if (taken[a] < N || taken[b] < N) return { decided: false, phase: "regular", ...base };
      if (score[a] !== score[b])
        return { decided: true, winner: score[a] > score[b] ? a : b, phase: "regular", reason: "5 本ずつ", ...base };
      return { decided: false, phase: "sudden", ...base };
    }
    // サドンデス: 同数蹴った時点で差がついていれば決着
    if (taken[a] === taken[b] && score[a] !== score[b])
      return { decided: true, winner: score[a] > score[b] ? a : b, phase: "sudden", reason: "サドンデス", ...base };
    return { decided: false, phase: "sudden", ...base };
  };

  /* 蹴る順番の計画。記録（pk）とは別に持つので、順番を後から変えても
     記録済みの本は 1 本も動かない。 */
  L.withPkOrder = (s, team, nos) => {
    if (!team) throw new Error("順番には team が必要");
    if (!Array.isArray(nos)) throw new Error("順番は背番号の配列");
    if (!nos.length && !(own(s.pkOrder, team) || []).length) return s;   // 空を空にしても、記録は変わらない（#268）
    return { ...s, pkOrder: { ...(s.pkOrder || {}), [team]: nos.slice() } };
  };

  // n 本目（1 始まり）にそのチームが蹴る予定の背番号。計画が無ければ null。
  L.pkPlanned = (s, team, n) => {
    const list = own(s.pkOrder, team);
    if (!list || !list.length) return null;
    return list[(n - 1) % list.length] ?? null;
  };

  /* ---------------- 選手ごとの蓄積（#199） ----------------
     蓄積の単位は #198 の PK 戦の文書そのもの。新しい形式は作らない。
     集計はそこから毎回導出する（保存箱は 1 つ、見え方が複数）。

     **選手の同一性**: 安定した ID が無い（チーム名・選手名・背番号はすべて編集可能で、
     TMA/TMB はテンプレ固定）。チーム名＋選手名で紐づけ、背番号は補助表示にする。
     自動で賢く名寄せしようとすると、別人を合算したときに気づけない。
     「名前を変えると別人として数える」という単純な規則のほうが安全で、画面にも明示する。

     規律（docs/RESPONSIBLE_ANALYSIS.md §6）: 本数と母数だけを返す。確率は返さない。
     **順位付けもしない** — 並びはチーム名→選手名で、成否の良し悪しでは並べない。 */
  L.playerKey = (teamName, playerName) => `${teamName ?? "?"}／${playerName ?? "?"}`;

  L.pkAccumulate = (docs) => {
    const byPlayer = new Map();
    for (const d of docs || []) {
      const teams = d.teams || {};
      for (const k of d.kicks || []) {
        const t = own(teams, k.team);
        const teamName = t?.name ?? k.team ?? "?";
        const p = (t?.squad || []).find((x) => x.no === k.kicker);
        const name = p?.ja ?? (k.kicker != null ? String(k.kicker) : "?");
        const key = L.playerKey(teamName, name);
        let e = byPlayer.get(key);
        if (!e) {
          e = { key, team: teamName, name, no: k.kicker ?? null,
            cells: new Array(L.PK_COLS * L.PK_ROWS).fill(0), total: 0, scored: 0, shootouts: 0 };
          byPlayer.set(key, e);
        }
        if (Number.isInteger(k.cell) && k.cell >= 0 && k.cell < e.cells.length) e.cells[k.cell]++;
        e.total++;
        if (k.scored) e.scored++;
        e._docs = e._docs || new Set();
        e._docs.add(d.savedAt ?? d.label ?? docs.indexOf(d));
      }
    }
    const out = [...byPlayer.values()].map((e) => { e.shootouts = e._docs ? e._docs.size : 0; delete e._docs; return e; });
    // 並びは中立に（チーム名 → 選手名）。成否で並べると順位表になる（§6 で禁止）。
    return out.sort((a, b) => (a.team < b.team ? -1 : a.team > b.team ? 1 : a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  };

  const minLabel = (s, t) => {
    const h2 = 2700 + (s.cfg.added1 ?? 2) * 60;
    const m = t < h2 ? Math.floor(t / 60) : 45 + Math.floor((t - h2) / 60);
    return `${m}'`;
  };

  /* ---------------- 世界の生成 ---------------- */
  // 入力イベントから、エンジンが必要とするアンカーとポゼッションの起伏を作る。
  // 生成はイベント時刻の [t-PRE_ROLL, t+RESTART] に閉じる＝それより前の世界は不変。
  const RESTART = 55;

  /* ---------------- 延長の世界（#222） ----------------
     1 つの出来事の影響は、そのピリオドの中だけ。あとから出来事を足しても、影響の始まりより前は 1 点も変わらない。
     - 影響の始まり = 「24 秒前」と「直前の出来事（同じピリオドの得点・PK・シュート・コーナー）の時刻」の遅いほう。
       24 秒前のときは、あとの決まった時刻（ピリオドの始まりから 5 秒おき）へ切り上げる。直前の出来事のときは切り上げない。
     - 流れの点は、5 秒おきの決まった時刻と、出来事の時刻に打つ。値は、いちばん新しく始まった出来事の曲線から取り、
       曲線の始まりの値は、前の曲線の値にする（途中に点を足して、前の区間の形を変えないため）。
     - 値の差が大きいときは、着くのを遅らせる（始まりから「値の差 × 12 秒」より早くは着かない）。
     - 球の点には「離れる秒数」を持たせる（次の点があってもなくても、同じ離れ方にする）。 */
  const LEAD = 24, GRID = 5, SLOW = 12, LEAVE = 12;
  const flowOf = (ev) => (ev.type === "goal" ? [0.95, 90] : ev.type === "penalty" ? [ev.scored ? 0.95 : 0.6, 60]
    : ev.type === "shot" ? [0.5, 30] : ev.type === "corner" ? [0.7, 60] : null);
  const extraWorld = (seg, list, plus, last, ballAnchors, possessionKP) => {
    const N = R.noise, ps = seg.start, pe = seg.end;
    // 球: ピリオドの始まりは中央。出来事の前の点は、ピリオドの始まりより前へは打たない。
    // 置く時間は、ピリオドの終わりで切る。中央へ戻す球は、「終わりの 5 秒前」を過ぎるなら置かない
    const put = (a) => { if (a.t >= ps) ballAnchors.push({ ...a, leave: LEAVE }); };
    put({ t: ps, x: 0, y: 0, hold: 6 });
    for (const { ev, t, d, y } of list) {
      const held = (h) => Math.min(h, pe - t);
      const back = () => { if (t + RESTART <= pe - 5) put({ t: t + RESTART, x: 0, y: 0, hold: 6 }); };
      if (ev.type === "goal") {
        put({ t: t - 9, x: d * 22, y: y * 4 });
        put({ t: t - 1.2, x: d * 40, y: y * 2.2 });
        put({ t, x: d * 52.2, y, hold: held(4) });
        back();
      } else if (ev.type === "shot") {
        put({ t: t - 6, x: d * 26, y: y * 3 });
        put({ t, x: d * 44, y: y * 1.5, hold: held(2) });
      } else if (ev.type === "penalty") {
        put({ t: t - 10, x: d * 41.5, y: 0, hold: 7 });
        if (ev.scored) { put({ t, x: d * 52.2, y, hold: held(4) }); back(); }
        else put({ t, x: d * 52.0, y: y * 2.5, hold: held(2) });
      } else if (ev.type === "corner") {
        put({ t, x: d * 52.4, y: (y > 0 ? 1 : -1) * 33.8, hold: held(3) });
      }
    }
    // 流れの曲線（出来事ごと。時刻の順。同じ時刻は入れた順）
    const cur = [];
    const valueAt = (n, tt) => {
      let c = null;
      for (let i = 0; i < n; i++) if (cur[i].S <= tt) c = cur[i];
      if (!c) return 0;
      if (tt < c.A) return c.v0 + (c.peak - c.v0) * N.smooth((tt - c.S) / (c.A - c.S));
      if (tt >= c.Z) return 0;
      return c.peak * (1 - N.smooth((tt - c.A) / (c.Z - c.A)));
    };
    let prevT = null;
    for (const { ev, t } of list) {
      const f = flowOf(ev);
      if (!f) continue;
      const lead = Math.max(t - LEAD, ps);
      const S = prevT != null && prevT >= lead ? prevT : ps + Math.ceil(Math.round((lead - ps) * 1000) / (GRID * 1000)) * GRID;
      const v0 = valueAt(cur.length, S), peak = (ev.team === plus ? +1 : -1) * f[0];
      cur.push({ S, v0, peak, A: Math.max(t, S + Math.abs(peak - v0) * SLOW), T: t, Z: t + f[1] });
      prevT = t;
    }
    // ピリオドの終わりでは 0 に戻さない: 終わりの 1 秒前にそのときの値を、次のピリオドの始まりに 0 を打つ
    // （試合の終わり = 延長後半の終わりでは、0 の点も打たない）
    if (!last) possessionKP.push([pe, 0]);
    if (!cur.length) return;
    const at = new Set();
    for (const c of cur) {
      for (let n = Math.ceil(Math.round((c.S - ps) * 1000) / (GRID * 1000)); ps + n * GRID < pe - 1; n++) {
        at.add(ps + n * GRID);
        if (ps + n * GRID >= c.Z) break;
      }
      at.add(c.T);
    }
    at.add(pe - 1);
    for (const tt of at) if (tt > ps) possessionKP.push([tt, valueAt(cur.length, tt)]);
  };
  L.matchOf = (s) => {
    const G = R.generic, N = R.noise;
    const base = G.createMatch(JSON.parse(JSON.stringify(s.cfg)));   // 既定の世界（骨格・時間・方向）。写しを渡す: ✎ が試合をその場で直しても、記録に触らない（#268）
    const kA = base.teamOrder[0], kB = base.teamOrder[1];
    const H2 = base.time.h2.start, END = base.time.h2.end;
    const seed = N.seedOf((s.cfg.seed || kA + kB) + "|live");
    // #222 延長のある試合（X）だけ、記録をピリオドの印で収め、延長の世界をピリオドの中で作る。
    // X が無ければ、作り方は前のまま。
    const X = base.time.h3 && base.time.h4 ? base.time : null;

    const events = [
      { t: 0, type: "kickoff", team: kA, label: "キックオフ" },
      { t: H2, type: "halftime", label: "前半終了" },
      { t: H2, type: "kickoff", team: kB, label: "後半開始" },
    ];
    // 延長の開始の印。キックオフのチームは、延長前半が前半と同じ・延長後半が後半と同じ（モデルの決めごと）
    if (X) events.push({ t: X.h3.start, type: "halftime", label: "後半終了 — 延長へ" },
      { t: X.h3.start, type: "kickoff", team: kA, label: "延長前半開始" },
      { t: X.h4.start, type: "halftime", label: "延長前半終了" },
      { t: X.h4.start, type: "kickoff", team: kB, label: "延長後半開始" });
    const ballAnchors = [{ t: 0, x: 0, y: 0, hold: 6 }, { t: H2, x: 0, y: 0, hold: 6 }];
    const possessionKP = [[0, 0]];
    const extraEvs = [[], []];          // 延長前半・延長後半の出来事（収めた時刻つき）
    // 作る順（乱数の番号・流れの点・球の点・出来事の一覧に足す順）。延長のある試合では「ピリオド → 入れたままの時刻 → 記録の並び」。
    // 並ぶ順（収めたあとの時刻）とは分ける: 終わりを過ぎた記録は、収めると前へ移る。並ぶ順で作ると、
    // 延長の出来事を足しただけ・開き直しただけで番号が入れ替わり、本編の世界が変わる
    const made = X ? s.events.map((ev) => ({ ev, pl: place(X, ev, false) })).sort((a, b) => a.pl.i - b.pl.i || a.pl.raw - b.pl.raw)
      : s.events.map((ev) => ({ ev, pl: null }));

    // 過去を書き換えないための要: 起伏を足す前に「PRE_ROLL 秒前の現在値」で曲線を留める。
    // 留めないと、区間 [直前の点, 新しい点] が引き伸ばされて試合開始直後まで値が変わる。
    const pin = (tp) => {
      const tc = clamp(tp, 0, END);
      const v = possessionKP.length ? N.spline(possessionKP, tc)[0] : 0;
      possessionKP.push([tc, v]);
      possessionKP.sort((a, b) => a[0] - b[0]);
      return tc;
    };

    let gi = 0;
    for (const { ev, pl } of made) {
      const t = pl ? pl.t : clamp(ev.t, 0, END);
      // 作りの時刻 tm: 終わりちょうど・過ぎた本編の記録だけは、後半の終わりちょうど。流れの点は tm に打つ
      // （収めた 1 秒前に打つと、延長を選んだだけで、終わりの 60 秒より前が変わる）。
      // 向き・「分」・球の点・並ぶ順は、収めた時刻 t のまま
      const late = !!pl && pl.i === 0 && pl.raw >= END, tm = late ? END : t;
      // 延長のある試合の「分」は、収めたあとの時刻から、試合を作るたびに計算する（26'・90+4'・99' の形）。
      // 印 atEnd は、作りの時刻が t と違う記録にだけ付ける（エンジンが読む。記録には残さない。入力に同じ名前の項目があれば外す）
      events.push(pl ? { ...without(ev, ["atEnd"]), t, min: R.subs.tToLabel(base, t), ...(late ? { atEnd: true } : {}) } : { ...ev, t });
      const y = (N.hash2(seed, 601 + gi) * 2 - 1) * 3;
      if (pl && pl.i > 0) {
        const dx = own(base.dir, ev.team) ? base.dir[ev.team][R.engine.halfOf(base, t) === 1 ? "h1" : "h2"] : 1;
        extraEvs[pl.i - 1].push({ ev, t, d: dx, y });
        gi++;
        continue;
      }
      const d = own(base.dir, ev.team) ? base.dir[ev.team][t < H2 ? "h1" : "h2"] : 1;
      // 延長のある試合では、本編の終わりでも切る: 球を置く時間は後半の終わりまで・
      // 中央へ戻す球は、置く時刻が「終わりの 5 秒前」を過ぎるなら置かない
      const held = (h) => (X ? Math.min(h, END - t) : h);
      const back = !X || t + RESTART <= END - 5;
      if (ev.type === "goal") {
        ballAnchors.push({ t: Math.max(0, t - 9), x: d * 22, y: y * 4 });
        ballAnchors.push({ t: Math.max(0.5, t - 1.2), x: d * 40, y: y * 2.2 });
        ballAnchors.push({ t, x: d * 52.2, y, hold: held(4) });
        if (back) ballAnchors.push({ t: Math.min(t + RESTART, END - 5), x: 0, y: 0, hold: 6 });
        pin(tm - L.PRE_ROLL);
        possessionKP.push([Math.max(0, tm - L.PRE_ROLL / 2), (ev.team === kA ? +1 : -1) * 0.55]);
        possessionKP.push([tm, (ev.team === kA ? +1 : -1) * 0.95]);
        possessionKP.push([Math.min(tm + 90, END), 0]);
      } else if (ev.type === "shot") {
        ballAnchors.push({ t: Math.max(0, t - 6), x: d * 26, y: y * 3 });
        ballAnchors.push({ t, x: d * 44, y: y * 1.5, hold: held(2) });
        pin(tm - L.PRE_ROLL);
        possessionKP.push([Math.max(0, tm - 30), (ev.team === kA ? +1 : -1) * 0.5]);
        possessionKP.push([Math.min(tm + 30, END), 0]);
      } else if (ev.type === "penalty") {
        // ボールは PK スポット（ゴールラインから 11m）に据えられ、そこから蹴られる。
        // 決まればゴールへ、外れ/セーブなら枠付近で止まる。
        ballAnchors.push({ t: Math.max(0, t - 10), x: d * 41.5, y: 0, hold: 7 });
        if (ev.scored) {
          ballAnchors.push({ t, x: d * 52.2, y, hold: held(4) });
          if (back) ballAnchors.push({ t: Math.min(t + RESTART, END - 5), x: 0, y: 0, hold: 6 });
        } else {
          ballAnchors.push({ t, x: d * 52.0, y: y * 2.5, hold: held(2) });
        }
        pin(tm - L.PRE_ROLL);
        possessionKP.push([Math.max(0, tm - 40), (ev.team === kA ? +1 : -1) * 0.7]);
        possessionKP.push([tm, (ev.team === kA ? +1 : -1) * (ev.scored ? 0.95 : 0.6)]);
        possessionKP.push([Math.min(tm + 60, END), 0]);
      } else if (ev.type === "corner") {
        ballAnchors.push({ t, x: d * 52.4, y: (y > 0 ? 1 : -1) * 33.8, hold: held(3) });
        pin(tm - L.PRE_ROLL);
        possessionKP.push([tm, (ev.team === kA ? +1 : -1) * 0.7]);
      }
      gi++;
    }
    events.push({ t: X ? X.h4.end : END, type: "fulltime", label: "試合終了" });
    possessionKP.push([END, 0]);
    if (X) {
      // 本編の最後の球の点（置く時間の終わりがいちばん遅いもの）にも「離れる秒数」を入れる
      // （延長の点が続いても、離れ方が変わらないように）
      const endOf = (a) => a.t + (a.hold || 0);
      let lastEnd = 0;
      for (const a of ballAnchors) lastEnd = Math.max(lastEnd, endOf(a));
      for (let i = 0; i < ballAnchors.length; i++)
        if (endOf(ballAnchors[i]) === lastEnd) ballAnchors[i] = { ...ballAnchors[i], leave: LEAVE };
      // 延長の世界は、収めた時刻の順（同じなら作る順）に作る。乱数の番号は、上で作る順に決めてある
      for (const list of extraEvs) list.sort((a, b) => a.t - b.t);
      extraWorld(X.h3, extraEvs[0], kA, false, ballAnchors, possessionKP);
      extraWorld(X.h4, extraEvs[1], kA, true, ballAnchors, possessionKP);
    }
    events.sort((a, b) => a.t - b.t);
    ballAnchors.sort((a, b) => a.t - b.t);
    possessionKP.sort((a, b) => a[0] - b[0]);

    const score = { [kA]: 0, [kB]: 0 };
    // 決まった PK は得点。PK 戦の成否はここに入れない（試合のスコアではない）。
    for (const ev of events)
      if (own(score, ev.team) != null && R.engine.isGoal(ev)) score[ev.team]++;

    const subsActual = { [kA]: [], [kB]: [] };
    for (const sb of s.subs) {
      if (!own(subsActual, sb.team)) continue;
      if (!X) { subsActual[sb.team].push({ t: sb.t, min: minLabel(s, sb.t), out: sb.out, in: sb.in }); continue; }
      // 延長のある試合: 印のピリオドの中に収める。ピリオドの始まりちょうどの交代は 46'・91'・106' と書く
      const t = place(X, sb, true).t;
      const min = t === X.h2.start ? "46'" : t === X.h3.start ? "91'" : t === X.h4.start ? "106'" : R.subs.tToLabel(base, t);
      subsActual[sb.team].push({ t, min, out: sb.out, in: sb.in });
    }

    // 試合 ID は入力内容で変える。各層の控えは、試合の番号・ID・世界の番号で引く（E.cacheKey）ので、
    // 内容が変わったのに ID が同じだと**古い世界が返り続ける**（入力しても何も起きない）。
    // 名簿（cfg）も ID に含める。含めないと、チーム名や選手を変えても ID が同じままで
    // 各層のキャッシュが古い世界を返し続ける（UI 側も「変わっていない」と判断して描き直さない）。
    // #196: 入力を**まるごと**ハッシュに入れる。項目を手で並べていたため、あとから足した
    // フィールド（PK の scored / cell）がハッシュに入らず、成功と失敗で同じ ID になり
    // 古い世界が返っていた（#182 と同じ型の不具合を、同じ場所で再発させた）。
    // 手で並べる限りフィールドを足すたびに同じ穴が空くので、全体を入れる。
    let h = N.seedOf(JSON.stringify(s.cfg));
    for (const ev of s.events) h = N.seedOf(`${h}|${JSON.stringify(ev)}`);
    for (const sb of s.subs) h = N.seedOf(`${h}|s${JSON.stringify(sb)}`);
    return {
      ...base,
      // id は入力内容で変える（各層の控えは、試合の番号・ID・世界の番号で引く（E.cacheKey）。同じ ID だと古い世界が返り続ける）。
      // seedId は入力に依らず固定＝世界生成のシードは変わらない（過去が作り直されない・#177）。
      meta: { ...base.meta, id: `live-${s.cfg.seed || kA + kB}-${(h >>> 0).toString(36)}`,
        seedId: `live-${s.cfg.seed || kA + kB}`, score, live: true, calibrated: false },
      events, ballAnchors, possessionKP, subsActual,
    };
  };

  /* ---------------- ハーフタイム（#183）----------------
     前半終了は必ず起きるので、人が時計合わせで入れ直す必要は無い。
     壁時計が前半終了を越えていたら、**その瞬間の時刻ちょうど**で止めた session を返す。
     純関数（同じ入力なら同じ結果）にしてあるので、毎フレーム呼んでよい。 */
  /* ---------------- ピリオドの区切り（#183 → #202 で一般化） ----------------
     前半終了だけでなく、後半終了（延長へ入るか決める）・延長前半終了にも同じ処理が要る。
     h2 専用に書いていたものを、どのピリオド境界でも効く形へ広げた。
     ピリオドの順序は h1 → h2 → h3 → h4。 */
  const PERIODS = ["h1", "h2", "h3", "h4"];
  const periodsOf = (match) => PERIODS.filter((k) => match && match.time && match.time[k]);

  // 次に始めるピリオド（いま止まっている区切りの次）。無ければ null。
  const nextPeriod = (s, match, wallMs) => {
    const ks = periodsOf(match);
    const t = L.tAt(s, wallMs);
    for (let i = 0; i < ks.length - 1; i++) {
      // **上限も見る**。下限だけで判定すると、時計を後ろへ飛ばした（時計合わせ・延長の追加）
      // ときに「次は後半」と返してしまう。実機で発覚: 90+5:00 なのに「▶ 後半開始」が出た。
      if (t < match.time[ks[i]].end - 0.5) continue;
      if (t >= match.time[ks[i + 1]].end) continue;
      // 開始済みのピリオドなら区切りではない（h2 の印は #183 からの互換）。
      if (s.clock.some((c) => c.p === ks[i + 1] || (ks[i + 1] === "h2" && c.h2))) return null;
      return ks[i + 1];
    }
    return null;
  };

  // 走っている時計が、いま居るピリオドの終わりに達したら止める（達していなければ null）
  L.atHalfBreak = (s, match, wallMs) => {
    if (!L.isRunning(s) || !match || !match.time || !match.time.h1) return null;
    const ks = periodsOf(match);
    const t = L.tAt(s, wallMs);
    for (let i = 0; i < ks.length - 1; i++) {
      const end = match.time[ks[i]].end;
      // 次のピリオドを始めたら、その境界では二度と止めない。
      // 境界の時刻は前後で同じなので、時刻の比較だけだと開始直後にまた止まる（#183 で実機発覚）。
      if (s.clock.some((c) => c.p === ks[i + 1] || (ks[i + 1] === "h2" && c.h2))) continue;
      if (t < end || t >= match.time[ks[i + 1]].end) continue;
      const seg = s.clock[s.clock.length - 1];
      const wallAtEnd = seg.wall + (end - seg.t) * 1000;
      return { ...s, clock: [...s.clock, { wall: wallAtEnd, t: end, rate: 0 }] };
    }
    return null;
  };

  // 次のピリオドへ進む（区切りで止まっている状態から、その先頭で再開する）
  L.startSecondHalf = (s, match, wallMs) => {
    const k = nextPeriod(s, match, wallMs) || "h2";
    const t0 = match && match.time && match.time[k] ? match.time[k].start : L.tAt(s, wallMs);
    // h2 の印は #183 からの互換（保存済みのセッションが持っている）
    return { ...s, clock: [...s.clock, { wall: wallMs, t: t0, rate: 1, p: k, ...(k === "h2" ? { h2: true } : {}) }] };
  };

  // ピリオドの区切りで止まっているか（UI が「◯◯開始」を出す判断に使う）。
  // 返値は次のピリオドのキー（null なら区切りではない）。
  L.breakAt = (s, match, wallMs) => {
    if (!match || !match.time || L.isRunning(s)) return null;
    return nextPeriod(s, match, wallMs);
  };

  // 互換: 前半終了で止まっているか
  L.isAtHalfBreak = (s, match, wallMs) => L.breakAt(s, match, wallMs) === "h2";

  /* ---------------- 試合の終わりの判定（#203） ----------------
     PK 戦は「試合が終わって同点のとき」に行う。どのピリオドで終わるかは延長の有無で
     変わるので、**最後のピリオドの終端**に達したかで見る。
     返値 { atEnd, tied, score, lastPeriod } — 判断は UI が行い、ここは事実だけを返す。 */
  L.matchEnd = (s, match, wallMs) => {
    const ks = periodsOf(match);
    const last = ks[ks.length - 1];
    const end = match && match.time && match.time[last] ? match.time[last].end : null;
    const t = L.tAt(s, wallMs);
    const score = L.matchOf(s).meta.score || {};
    const vals = Object.values(score);
    return {
      atEnd: end != null && t >= end - 0.5,
      tied: vals.length === 2 && vals[0] === vals[1],
      score, lastPeriod: last,
    };
  };

  // 名簿（cfg）の差し替え。入力済みのイベント・交代・時計はそのまま持ち越す。
  // 世界は cfg から作り直されるので、チーム名や選手名を後から直しても記録は消えない。
  // #222 延長のある試合では、試合定義が変わるときに、次の 3 つも合わせる:
  //  - 延長の記録か、延長の開始の印がある間は、延長の指定を引き継ぐ（名簿だけを差し替えても、延長が消えない）
  //  - アディショナルタイムが変わったら、延長の記録・交代・時計を、ピリオドの始まりからの秒を保って動かす
  //    （本編の記録と、区切りで入れた交代は動かさない。保存した時刻を書き換えるのは、ここだけ）
  //  - 延長前半の開始の印が無く、止まった時計が、変える前の後半の終わりに届いているときだけ、
  //    時計を新しい後半の終わりちょうどに合わせる
  L.withCfg = (s, cfg) => {
    const was = !!(s.cfg && s.cfg.extra), want = !!(cfg && cfg.extra);
    if (!was && !want) return { ...s, cfg };
    if (!was) return selectExtra(s, cfg);
    if (want) return shiftExtra(s, cfg);
    if (L.extraCount(s) === 0 && !s.clock.some((c) => c.p === "h3" || c.p === "h4")) return dropExtra(s, cfg);
    return shiftExtra(s, { ...cfg, extra: true,
      ...(cfg.added3 == null && s.cfg.added3 != null ? { added3: s.cfg.added3 } : {}),
      ...(cfg.added4 == null && s.cfg.added4 != null ? { added4: s.cfg.added4 } : {}) });
  };
  // 名簿の 1 人の名前・背番号・ポジションを、記録の側で直す（#268）。確かめと断る文は G.editEntry の 1 か所のまま。
  // 直したチームの先発・主将の順・能力値も書く（書かないと、名前から作り直した能力値で動きが替わる）。種と相手のチームには触らない。
  // 背番号が替わったら、入れてある記録の番号も替える。n = 番号が替わった記録の数（蹴る順番は数えない）。
  // L.withCfg は通さない（延長のある試合で、止まった時計が合わせ直されるため）。もらった記録は書き替えない。
  L.editRoster = (s, team, no, patch) => {
    const m = R.generic.createMatch(JSON.parse(JSON.stringify(s.cfg))), r = R.generic.editEntry(m, team, no, patch);
    if (!r.ok) return { ok: false, error: r.error };
    const [side, other] = s.cfg.home.code === team ? ["home", "away"] : ["away", "home"];
    const T = m.teams[team], foe = s.cfg[other].code, to = r.newNo;
    const cfg = { ...s.cfg, [side]: { ...s.cfg[side], formation: T.phases[0].shape, xi: { ...T.phases[0].assign }, captainOrder: [...T.captainOrder],
      squad: s.cfg[side].squad.map((p, i) => {
        const { pos, name, ja, label, attrs } = T.squad[i];
        return { ...p, no: T.squad[i].no, pos, name, ja, label, attrs: { ...attrs } };
      }) } };
    if (to === no) return { ok: true, session: { ...s, cfg }, newNo: to, n: 0 };
    let n = 0;
    const swap = (x, keys) => {
      const hit = keys.filter((k) => x[k] === no);
      if (!hit.length) return x;
      n++;
      return { ...x, ...Object.fromEntries(hit.map((k) => [k, to])) };
    };
    const pkKeys = (x) => (x.team === team ? ["kicker"] : x.team === foe ? ["gk"] : []);   // PK の gk は、蹴ったチームの相手の番号
    const events = s.events.map((e) => swap(e, [...(e.team === team ? ["no", "assist"] : []), ...(e.type === "penalty" ? pkKeys(e) : [])]));
    const subs = s.subs.map((q) => swap(q, q.team === team ? ["out", "in"] : []));
    const pk = (s.pk || []).map((k) => swap(k, pkKeys(k))), order = own(s.pkOrder, team);
    return { ok: true, newNo: to, n, session: { ...s, cfg, events, subs, pk,
      ...(order ? { pkOrder: { ...s.pkOrder, [team]: order.map((x) => (x === no ? to : x)) } } : {}) } };
  };
  // 延長を選ぶ・やめる（1 つの部品。画面の入口が 2 つあっても、ここを通す）。
  // 選ぶ: それまでの記録に本編の印を付ける。後半の終わりちょうどか、過ぎて入れてあった交代は、区切りの交代にする。
  // やめる: 延長の記録があるときは、何も変えない（L.extraCount で確かめられる）。
  //         無ければ、記録の印と、時計の延長の開始の印を外し、試合定義の extra を項目ごと消す（試合の ID が元に戻る）。
  L.withExtra = (s, on) => {
    const was = !!(s.cfg && s.cfg.extra);
    if (on) return was ? s : selectExtra(s, { ...s.cfg, extra: true });
    if (!was || L.extraCount(s) > 0) return s;
    return dropExtra(s, without(s.cfg, ["extra"]));
  };
  const snapToEnd = (s, oldEnd, newEnd) => {
    if (!s.clock.length) return s;
    const last = lastSeg(s);
    if (last.rate || !(last.t >= oldEnd) || last.t === newEnd || s.clock.some((c) => c.p === "h3" || c.p === "h4")) return s;
    return { ...s, clock: [...s.clock, { wall: last.wall, t: newEnd, rate: 0 }] };
  };
  const selectExtra = (s, cfg) => {
    const end = R.generic.timeOf(s.cfg).h2.end;
    return snapToEnd({ ...s, cfg,
      events: s.events.map((e) => ({ ...e, p: "h2" })),
      subs: s.subs.map((x) => (x.t >= end ? { ...x, p: "h3", brk: true } : { ...x, p: "h2" })) },
    end, R.generic.timeOf(cfg).h2.end);
  };
  const dropExtra = (s, cfg) => ({ ...s, cfg,
    events: s.events.map((e) => without(e, ["p"])).sort((a, b) => a.t - b.t),
    subs: s.subs.map((x) => without(x, ["p", "brk"])).sort((a, b) => a.t - b.t),
    clock: s.clock.map((c) => (c.p === "h3" || c.p === "h4" || c.synced ? without(c, ["p", "synced"]) : c)) });
  const shiftExtra = (s, cfg) => {
    const T0 = R.generic.timeOf(s.cfg), T1 = R.generic.timeOf(cfg);
    const d = [0, T1.h3.start - T0.h3.start, T1.h4.start - T0.h4.start];
    if (!d[1] && !d[2]) return snapToEnd({ ...s, cfg }, T0.h2.end, T1.h2.end);
    const mv = (isSub) => (r) => {
      const i = idxOf(T0, r);
      return !d[i] || (isSub && r.brk === true) ? r : { ...r, t: ms(r.t + d[i]) };
    };
    const i3 = s.clock.findIndex((c) => c.p === "h3"), i4 = s.clock.findIndex((c) => c.p === "h4");
    const clock = s.clock.map((c, j) => {
      const i = i4 >= 0 && j >= i4 && c.t >= T0.h4.start ? 2 : i3 >= 0 && j >= i3 && c.t >= T0.h3.start ? 1 : 0;
      return d[i] ? { ...c, t: ms(c.t + d[i]) } : c;
    });
    return snapToEnd({ ...s, cfg, events: s.events.map(mv(false)), subs: s.subs.map(mv(true)), clock }, T0.h2.end, T1.h2.end);
  };

  /* ---------------- 保存・復帰（#181）----------------
     保存の仕組みは作らない。既存のバンドル（scenlib.serializeBundle）へ載せるための
     「素の値へ落とす／戻す」だけをここに置く。復帰した時計は必ず止まっている
     （読み込んだ瞬間に試合時刻が走り出すと、見ていない間の時間が進んでしまう）。 */
  L.toObj = (s) => ({ cfg: s.cfg, clock: s.clock.map((c) => ({ wall: c.wall, t: c.t, rate: c.rate, ...(c.h2 ? { h2: true } : {}), ...(c.p ? { p: c.p } : {}), ...(c.synced ? { synced: true } : {}) })),
    events: s.events.map((e) => ({ ...e })), subs: s.subs.map((x) => ({ ...x })),
    pk: (s.pk || []).map((r) => ({ ...r })),
    ...(s.pkOrder ? { pkOrder: JSON.parse(JSON.stringify(s.pkOrder)) } : {}) });

  // 失敗の返し方は従来どおり null（名簿が無いときと同じ）。理由は RPDX.inputs.live(o) が返す。
  L.fromObj = (o, wallMs) => {
    if (!o || !o.cfg) return null;
    if (!R.inputs || !R.inputs.live(o).ok) return null;     // SEC-01: 形が合わない記録は戻さない
    // #222 延長のある試合で、全部に印がある一覧は、保存した並びのまま読む（あとで「ピリオド、収めたあとの時刻」に並べる）。
    // 入れたままの時刻で並べ直すと、同じ時刻に置かれる記録の順が替わり、開き直しただけで世界と交代が変わる。
    // 印の無い記録が 1 つでもある一覧（前の版の記録）と、延長の無い試合は、前のとおり時刻で並べる
    const T = extraTime(o.cfg);
    const inOrder = (list) => { const l = (list || []).map((r) => ({ ...r })); return T && l.every(hasP) ? l : l.sort((a, b) => a.t - b.t); };
    const s = { cfg: o.cfg, clock: [], events: inOrder(o.events), subs: inOrder(o.subs),
      pk: (o.pk || []).map((r) => ({ ...r })),
      ...(o.pkOrder ? { pkOrder: JSON.parse(JSON.stringify(o.pkOrder)) } : {}) };
    // 保存時点の試合時刻を求め、その時刻で「停止」の 1 区間だけを持たせる
    const saved = { ...s, clock: (o.clock || []).map((c) => ({ ...c })) };
    const at = (o.clock && o.clock.length) ? L.tAt(saved, o.savedAt ?? Date.now()) : 0;
    // どのピリオドまで開始したかを引き継ぐ（復帰後にまた区切りで止まらないように）。
    // #202: h2 だけでなく延長（h3/h4）の印も引き継ぐ。落とすと復帰のたびに
    // 「延長前半終了」へ戻り、同じ区切りで何度も止まる。
    const wasH2 = (o.clock || []).some((c) => c.h2);
    const started = [...new Set((o.clock || []).map((c) => c.p).filter(Boolean))];
    const last = started.length ? started[started.length - 1] : null;
    s.clock = [{ wall: wallMs ?? Date.now(), t: at, rate: 0,
      ...(wasH2 ? { h2: true } : {}), ...(last ? { p: last } : {}) }];
    // 途中のピリオドの印も残す（h4 まで進んでいたら h2・h3 も開始済み）
    for (const k of started.slice(0, -1)) s.clock.unshift({ wall: s.clock[0].wall, t: at, rate: 0, p: k });
    return T ? loadExtra(s, o, T) : s;
  };
  // #222 延長のある記録を読み込んだあとの合わせ（読み込みのときに 1 回だけ決める）
  const loadExtra = (s, o, T) => {
    // 印の無い記録（前の版の記録）: 区切りちょうどの出来事は前のピリオド・区切りちょうどの交代は区切りの交代。
    // 区切りを過ぎた時刻は、時刻で決めて動かさない。延長の記録の時刻は、ミリ秒で丸める
    const fix = (r) => (r.p === "h3" || r.p === "h4") && r.brk !== true && Number.isFinite(r.t) ? { ...r, t: ms(r.t) } : r;
    const events = s.events.map((e) => fix(hasP(e) ? e
      : { ...e, p: e.t === T.h3.start ? "h2" : e.t === T.h4.start ? "h3" : PK3[byTime(T, e.t)] }));
    const subs = s.subs.map((x) => fix(hasP(x) ? x
      : x.t === T.h3.start ? { ...x, p: "h3", brk: true } : x.t === T.h4.start ? { ...x, p: "h4", brk: true }
      : { ...x, p: PK3[byTime(T, x.t)] }));
    // 時計: 「時計合わせで付けた」の目印を落とさない（そのピリオドの印が、全部時計合わせのものなら）
    const saved = o.clock || [];
    let clock = s.clock.map((c) => (c.p && (c.p === "h3" || c.p === "h4") && !saved.some((q) => q.p === c.p && !q.synced)
      ? { ...c, synced: true } : c));
    // 保存したときに動いていたか
    const w = o.savedAt ?? Date.now();
    let seg = saved[0];
    for (const c of saved) if (c.wall <= w) seg = c; else break;
    const running = !!(seg && seg.rate && w >= saved[0].wall);
    // 時計が区切りを過ぎているのに、開始の印が無いとき:
    //  - 動いたまま保存したもの（自動で止まる直前）は、そのピリオドの終わりちょうどに合わせる
    //  - 止まっていて、延長前半の開始の印も延長の記録も無いものは、後半の終わりちょうどに合わせる
    //  - ほか（時計合わせで進めたもの）は、越えた区切りの開始の印を付ける
    let t = clock.length ? clock[clock.length - 1].t : 0;
    const wall = clock.length ? clock[clock.length - 1].wall : 0;
    const has = (k) => clock.some((c) => c.p === k);
    const add = [];
    if (t > T.h3.start && !has("h3")) {
      if (running || L.extraCount({ events, subs }) === 0) t = T.h3.start;
      else add.push("h3");
    }
    if (t > T.h4.start && !has("h4")) {
      if (running) t = T.h4.start;
      else add.push("h4");
    }
    if (clock.length && t !== clock[clock.length - 1].t) clock = clock.map((c) => ({ ...c, t }));
    for (const k of add) clock.push({ wall, t, rate: 0, p: k, synced: true });
    return { ...s, clock, events: sortPlaced(T, events, false), subs: sortPlaced(T, subs, true) };
  };

  // 壁時計の「いま」を 1 回で取る。呼ぶたびに試合と控えを作り直す（1 回 約 20ms・控えは消すまで増える）ので、
  // 毎フレームは呼ばない
  L.stateAt = (s, wallMs) => {
    const match = L.matchOf(s);
    const E = R.engine;
    const t = clamp(L.tAt(s, wallMs), 0, E.playedRange(match).t1);     // 延長があれば、最後のピリオドの終わりまで進む
    const scenario = E.actualScenario(match);
    return { t, match, scenario, state: E.stateAt(match, scenario, t), running: L.isRunning(s) };
  };
})();
