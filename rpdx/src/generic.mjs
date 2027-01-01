/* =========================================================================
   RPDX.generic — 汎用試合ファクトリ
   ---------------------------------------------------------------------------
   過去データが無くても「選手情報（背番号・氏名・ポジション、任意で能力値）」
   だけから RPDX 互換の試合オブジェクトを決定論生成する。
   - 能力値未指定 → ポジション基準値 + 名前ハッシュの個体差
   - イベント未指定 → チーム強度から得点期待を算定し、決定論的に
     得点・ポゼッション波形・ボールアンカーを合成
   生成物は実試合と同じエンジン/危険度/交代シミュレーションで動作する。
   ========================================================================= */
(() => {
  const R = (globalThis.RPDX ??= {});
  const G = (R.generic = {});
  const N = R.noise, F = R.formations;
  const clamp = N.clamp;
  // チームなどを外から来た名前で引くときは、自分で持っている項目だけを見る（原型の項目を拾わない）
  const own = (o, k) => (o != null && Object.hasOwn(o, k) ? o[k] : undefined);
  const KIT_KEYS = ["shirt", "shorts", "number", "gk", "gkNumber"];

  const BASE_ATTRS = {
    GK: [58, 70, 82, 28, 64, 82],
    DF: [72, 78, 82, 54, 72, 78],
    MF: [77, 82, 68, 76, 80, 62],
    FW: [83, 80, 52, 83, 77, 72],
  };

  const jitter = (seed, i, span = 7) => Math.round((N.hash2(seed, i) * 2 - 1) * span);

  G.normalizePlayer = (p, teamSeed, idx) => {
    const base = BASE_ATTRS[p.pos] || BASE_ATTRS.MF;
    const s = N.seedOf(teamSeed + p.name + p.no);
    const attrs = p.attrs || {};
    return {
      no: p.no, pos: p.pos, name: p.name,
      ja: p.ja || p.name, label: p.label || (p.ja || p.name).slice(0, 6),
      born: p.born || 1998, club: p.club || "-", caps: p.caps || 0, goals: p.goals || 0,
      captain: !!p.captain,
      attrs: {
        pac: clamp(attrs.pac ?? base[0] + jitter(s, 1), 40, 99),
        sta: clamp(attrs.sta ?? base[1] + jitter(s, 2), 40, 99),
        def: clamp(attrs.def ?? base[2] + jitter(s, 3), 20, 99),
        att: clamp(attrs.att ?? base[3] + jitter(s, 4), 20, 99),
        tec: clamp(attrs.tec ?? base[4] + jitter(s, 5), 40, 99),
        aer: clamp(attrs.aer ?? base[5] + jitter(s, 6), 30, 99),
      },
    };
  };

  // XI 自動選抜: シェイプの各スロットに役割適合×総合力で貪欲割当
  G.autoXI = (squad, shape) => {
    const shapeSlots = F.SHAPES[shape];
    const pool = [...squad];
    const assign = {};
    const overall = (p) => (p.attrs.pac + p.attrs.sta + p.attrs.def + p.attrs.att + p.attrs.tec + p.attrs.aer) / 6;
    for (const slot of shapeSlots) {
      let best = null, bestScore = -1;
      for (const p of pool) {
        const aff = F.roleAffinity(slot.tags, R.subs ? R.subs.tagsOfPos(p) : [p.pos === "GK" ? "GK" : "CM"]);
        if (slot.role === "GK" && p.pos !== "GK") continue;
        if (slot.role !== "GK" && p.pos === "GK") continue;
        const sc = aff * 60 + overall(p) * 0.55;
        if (aff >= 0.3 && sc > bestScore) { bestScore = sc; best = p; }
      }
      if (!best) { best = pool.find(p => (slot.role === "GK") === (p.pos === "GK")); }
      if (best) { assign[slot.id] = best.no; pool.splice(pool.indexOf(best), 1); }
    }
    return assign;
  };

  const teamStrength = (team) => {
    const xi = Object.values(team.phases[0].assign).map(no => team.squad.find(p => p.no === no));
    return xi.reduce((s, p) => s + p.attrs.att * 0.38 + p.attrs.tec * 0.32 + p.attrs.pac * 0.3, 0) / xi.length;
  };

  /* ---- 決定論ポアソン: strength差 → 得点数 ---- */
  const detPoisson = (lambda, u) => {
    let k = 0, p = Math.exp(-lambda), cum = p;
    while (u > cum && k < 6) { k++; p *= lambda / k; cum += p; }
    return k;
  };

  // ピリオドの時刻（#222）。ライブの記録（live.mjs）も同じ部品で時刻を決める。値は前と同じ。
  G.timeOf = (cfg) => {
    const h1Added = cfg.added1 ?? 2, h2Added = cfg.added2 ?? 5;
    const time = {
      h1: { start: 0, end: 2700 + h1Added * 60, clock0: 0, added: h1Added },
      h2: { start: 2700 + h1Added * 60, end: 2700 + h1Added * 60 + 2700 + h2Added * 60, clock0: 2700, added: h2Added },
    };
    // #202 延長（15 分ハーフ）。エンジン側は #141 で h3/h4 に一般対応済みなので、
    // ここで作れば clockAt（105+X / 120+X）・playedRange・タイムラインがそのまま動く。
    // 未指定なら従来と完全に同じ（キーごと生えない）。
    if (cfg.extra) {
      const a3 = cfg.added3 ?? 1, a4 = cfg.added4 ?? 2;
      const h3s = time.h2.end;
      const h3e = h3s + 900 + a3 * 60;
      time.h3 = { start: h3s, end: h3e, clock0: 5400, added: a3 };
      time.h4 = { start: h3e, end: h3e + 900 + a4 * 60, clock0: 6300, added: a4 };
    }
    return time;
  };

  G.createMatch = (cfg) => {
    // SEC-01: 外から来た試合定義は、形を確かめてから使う（URL・ファイル・貼り付け・端末内の保存）。
    // 確かめる部品が無いときも通さない。
    const chk = R.inputs ? R.inputs.matchCfg(cfg) : { ok: false, errors: ["確認の部品がありません"] };
    if (!chk.ok) throw new Error("入力の形が正しくありません: " + chk.errors.join(" / "));
    const seed = N.seedOf(cfg.seed || (cfg.home.code + cfg.away.code));
    const mk = (side, tcfg, fallbackColor) => {
      const squad = tcfg.squad.map((p, i) => G.normalizePlayer(p, tcfg.code, i));
      const shape = tcfg.formation || "442";
      const kitDefault = { shirt: tcfg.color || fallbackColor, shorts: "#20242C", number: "#0D1117", gk: "#7E57C2", gkNumber: "#EDE7F6" };
      // キットの色が一部だけのときは、足りない色を既定値で埋める（種には入らない）。
      // 全部あるときは元の入れ物のまま使う（書き出しのバイト列を変えない）。
      let kit = tcfg.kit || kitDefault;
      if (tcfg.kit && KIT_KEYS.some((k) => tcfg.kit[k] == null)) {
        kit = { ...tcfg.kit };
        for (const k of KIT_KEYS) if (kit[k] == null) kit[k] = kitDefault[k];
      }
      const team = {
        code: tcfg.code, name: tcfg.name || tcfg.code, nameEn: tcfg.nameEn || tcfg.code,
        coach: tcfg.coach || "-",
        color: tcfg.color || fallbackColor, colorDeep: tcfg.colorDeep || "#101826",
        kit,
        squad, phases: [], captainOrder: tcfg.captainOrder || squad.filter(p => p.captain).map(p => p.no),
      };
      team.phases = [{ from: 0, shape, assign: tcfg.xi || G.autoXI(squad, shape) }];
      return team;
    };
    const A = mk("home", cfg.home, "#E5533D");
    const B = mk("away", cfg.away, "#4FA3FF");
    const kA = A.code, kB = B.code;

    const time = G.timeOf(cfg);
    const H2 = time.h2.start;

    const sA = teamStrength(A), sB = teamStrength(B);
    const bias = clamp((sA - sB) / 26, -0.55, 0.55);   // ポゼッション偏り

    // ---- 得点の決定論合成 ----
    const events = [{ t: 0, type: "kickoff", team: kA, label: "キックオフ" },
      { t: H2, type: "halftime", label: "前半終了" }, { t: H2, type: "kickoff", team: kB, label: "後半開始" }];
    const ballAnchors = [{ t: 0, x: 0, y: 0, hold: 6 }, { t: H2, x: 0, y: 0, hold: 6 }];
    const possessionKP = [[0, bias * 0.3]];
    const dir = { [kA]: { h1: +1, h2: -1 }, [kB]: { h1: -1, h2: +1 } };

    if (!cfg.events) {
      const gA = detPoisson(clamp(1.15 + (sA - sB) / 14, 0.25, 3.4), N.hash2(seed, 11));
      const gB = detPoisson(clamp(1.05 + (sB - sA) / 14, 0.2, 3.2), N.hash2(seed, 23));
      const goals = [];
      for (let i = 0; i < gA; i++) goals.push({ team: kA, u: N.hash2(seed, 101 + i) });
      for (let i = 0; i < gB; i++) goals.push({ team: kB, u: N.hash2(seed, 301 + i) });
      goals.sort((a, b) => a.u - b.u);
      let gi = 0;
      for (const g of goals) {
        const min = 6 + Math.floor(g.u * 82);                   // 6'..88'
        const t = min <= 45 ? min * 60 : H2 + (min - 45) * 60;
        const team = g.team === kA ? A : B;
        const d = dir[g.team][t < H2 ? "h1" : "h2"];
        // 得点者: 攻撃値重み付き決定論選択
        const xi = Object.entries(team.phases[0].assign)
          .map(([slot, no]) => ({ slot, p: team.squad.find(q => q.no === no) }))
          .filter(e => e.slot !== "GK");
        let wsum = 0; const ws = xi.map(e => { const w = Math.pow(e.p.attrs.att / 100, 3) + (e.slot.includes("S") || e.slot.includes("F") ? 0.25 : 0.02); wsum += w; return w; });
        let u = N.hash2(seed, 501 + gi) * wsum, scorer = xi[0].p;
        for (let i = 0; i < xi.length; i++) { u -= ws[i]; if (u <= 0) { scorer = xi[i].p; break; } }
        const gy = (N.hash2(seed, 601 + gi) * 2 - 1) * 3;
        events.push({
          t, type: "goal", team: g.team, no: scorer.no, assist: null,
          min: min <= 45 ? `${min}'` : `${min}'`,
          label: `GOAL ${scorer.ja}`, detail: "モデル生成イベント",
        });
        ballAnchors.push({ t: t - 9, x: d * 22, y: gy * 4 });
        ballAnchors.push({ t: t - 1.2, x: d * 40, y: gy * 2.2 });
        ballAnchors.push({ t: t, x: d * 52.2, y: gy, hold: 4 });
        ballAnchors.push({ t: Math.min(t + 55, time.h2.end - 5), x: 0, y: 0, hold: 6 });
        possessionKP.push([t - 60, (g.team === kA ? +1 : -1) * 0.55 + bias * 0.2]);
        possessionKP.push([t, (g.team === kA ? +1 : -1) * 0.95]);
        possessionKP.push([t + 90, bias * 0.3]);
        gi++;
      }
      possessionKP.push([time.h2.end, bias * 0.35]);
      possessionKP.sort((a, b) => a[0] - b[0]);
      // #222 延長つきの自作の試合: 延長の 2 つの開始の印と中央の球を足し、終わりの印を最後のピリオドの終わりに置く。
      // 球の点か流れの点を自分で渡した試合と、延長なしの試合は、前のまま。
      if (time.h3 && !cfg.ballAnchors && !cfg.possessionKP) {
        events.push({ t: time.h3.start, type: "halftime", label: "後半終了 — 延長へ" },
          { t: time.h3.start, type: "kickoff", team: kA, label: "延長前半開始" },
          { t: time.h4.start, type: "halftime", label: "延長前半終了" },
          { t: time.h4.start, type: "kickoff", team: kB, label: "延長後半開始" },
          { t: time.h4.end, type: "fulltime", label: "試合終了" });
        ballAnchors.push({ t: time.h3.start, x: 0, y: 0, hold: 6 }, { t: time.h4.start, x: 0, y: 0, hold: 6 });
      } else events.push({ t: time.h2.end, type: "fulltime", label: "試合終了" });
    }

    // 点は、試合に入れる出来事から、得点板と同じ部品で数える（#270）。出来事を書いた試合では、得点板が届かない「終わりより後」の物は数えない
    const score = { [kA]: 0, [kB]: 0 }, end = cfg.events ? (time.h4 || time.h2).end : Infinity;
    for (const ev of cfg.events || events) if (own(score, ev.team) != null && ev.t <= end && R.engine.isGoal(ev)) score[ev.team]++;

    return {
      meta: {
        id: `custom-${cfg.seed || kA + kB}`,
        competition: cfg.competition || "カスタム・マッチ（モデル生成）",
        stage: cfg.stage || "シミュレーション", date: cfg.date || "-",
        venue: cfg.venue || "仮想スタジアム", attendance: cfg.attendance || 0,
        referee: cfg.referee || "-", score,
        note: "選手情報のみから決定論生成（RPDX.generic）",
        // #92: 実測に非依存の汎用推定＝未較正。UI はこのフラグで「未較正」を明示する。
        // 収録実試合パック（data_match*.mjs）は本フラグを持たない＝較正済み扱い。
        calibrated: false,
      },
      time, dir, kickoffBy: { h1: kA, h2: kB },
      possessionPlus: kA, teamOrder: [kA, kB],
      teams: { [kA]: A, [kB]: B },
      subsActual: { [kA]: [], [kB]: [] },
      events: cfg.events || events,
      possessionKP: cfg.possessionKP || possessionKP,
      ballAnchors: cfg.ballAnchors || ballAnchors,
      playerAnchors: cfg.playerAnchors || [],
      stats: cfg.stats || [
        { key: "推定支配率", [kA]: `${Math.round(50 + bias * 40)}%`, [kB]: `${Math.round(50 - bias * 40)}%` },
        { key: "チーム強度（モデル）", [kA]: sA.toFixed(1), [kB]: sB.toFixed(1) },
      ],
    };
  };

  // #92: 編集可能テンプレート試合（実測なしの起点）。generic の薄い活用で、
  //   自チーム運用の土台を1コールで生成。id は安定・「未較正」を meta で明示。
  //   チーム名は既定「チームA / チームB」、選手名は「プレイヤーA1.. / プレイヤーB1..」の中立ラベル。
  //   ※ レジストリ（R.data.MATCHES）には常時登録しない（収録2試合の golden/テスト不変）。
  //     UI が ?match=template / ピッカー / 既定起動でオンデマンド生成する。
  //   ※ G.template()（「カスタム試合」モーダルの初期値）と同一定義を共有＝両者は完全にリンクする。
  G.templateMatch = () => G.createMatch(G.template());

  // #92b: ロスター項目（背番号・名前）の直接編集。**未較正（calibrated=false）試合のみ許可**。
  //   背番号は選手の識別キー＝XI割当・主将順・交代の参照を一括で再マップする（重複/範囲を検証）。
  //   収録実試合（較正済み）は公式記録・golden 保護のため拒否する。scenario 級上書きの再マップは呼び出し側。
  G.editEntry = (match, team, no, patch) => {
    if (match.meta.calibrated !== false) return { ok: false, error: "較正済み（収録）試合は編集できません" };
    const T = own(match.teams, team);
    if (!T) return { ok: false, error: "チームが見つかりません" };
    const p = T.squad.find(q => q.no === no);
    if (!p) return { ok: false, error: "選手が見つかりません" };
    // 先に全検証（部分適用を防ぐ — 番号重複で名前だけ変わる等を排除）
    if (patch.no != null && Math.trunc(patch.no) !== no) {
      const cand = Math.trunc(patch.no);
      if (!(cand >= 1 && cand <= 99)) return { ok: false, error: "背番号は 1〜99" };
      if (T.squad.some(q => q.no === cand)) return { ok: false, error: "背番号が重複しています" };
    }
    if (patch.pos != null && String(patch.pos) !== p.pos && !["GK", "DF", "MF", "FW"].includes(String(patch.pos)))
      return { ok: false, error: "ポジションは GK/DF/MF/FW" };
    // SEC-01: 名前は読み込みと同じ規則で確かめる（書き出したものを読み込みで断らないため）
    if (patch.name != null) {
      const nm = String(patch.name).trim();
      const chk = !nm ? { ok: true } : R.inputs ? R.inputs.name(nm) : { ok: false };
      if (!chk.ok) return { ok: false, error: "名前は 100 文字まで・制御文字は使えません" };
    }
    if (patch.pos === "GK" && p.pos !== "GK") { /* スワップは下で処理 */ }
    else if (p.pos === "GK" && patch.pos != null && patch.pos !== "GK"
      && T.squad.filter(q => q.pos === "GK").length <= 1)
      return { ok: false, error: "各チームに GK が1人必要です（先に別の選手を GK にしてください）" };
    if (patch.name != null) {
      const nm = String(patch.name).trim();
      if (nm) { p.ja = nm; p.name = nm; p.label = nm.slice(0, 6); }
    }
    // ポジション編集（GK は各チーム1人の不変式を保つ・自動スワップ）
    if (patch.pos != null && String(patch.pos) !== p.pos) {
      const newPos = String(patch.pos);
      if (!["GK", "DF", "MF", "FW"].includes(newPos)) return { ok: false, error: "ポジションは GK/DF/MF/FW" };
      if (newPos === "GK") {
        // p を GK へ昇格。既存 GK を DF に降格し、XI の GK スロットを p にスワップ（1人維持）。
        for (const q of T.squad) if (q.pos === "GK") q.pos = "DF";
        p.pos = "GK";
        for (const ph of T.phases) {
          const gkSlot = ((F.SHAPES[ph.shape] || []).find(s => s.role === "GK") || {}).id || "GK";
          const gkNo = ph.assign[gkSlot];                                   // 現 GK スロット占有者
          const pSlot = Object.keys(ph.assign).find(sl => ph.assign[sl] === p.no);
          ph.assign[gkSlot] = p.no;                                         // p を GK スロットへ
          if (pSlot && pSlot !== gkSlot) ph.assign[pSlot] = gkNo;           // 旧GKは p の外野スロットへ（スワップ）
          // p がベンチだった場合: 旧GKは XI から外れ、p が先発GK になる
        }
      } else if (p.pos === "GK") {
        // 唯一の GK を外野化しようとした → 阻止（先に別選手を GK にする運用）
        if (T.squad.filter(q => q.pos === "GK").length <= 1)
          return { ok: false, error: "各チームに GK が1人必要です（先に別の選手を GK にしてください）" };
        p.pos = newPos;
      } else {
        p.pos = newPos;   // 外野 ↔ 外野（コスメ＋役割適合のみ・危険度/位置は不変）
      }
    }
    let newNo = no;
    if (patch.no != null && Math.trunc(patch.no) !== no) {
      newNo = Math.trunc(patch.no);
      if (!(newNo >= 1 && newNo <= 99)) return { ok: false, error: "背番号は 1〜99" };
      if (T.squad.some(q => q.no === newNo)) return { ok: false, error: "背番号が重複しています" };
      p.no = newNo;
      for (const ph of T.phases) for (const s of Object.keys(ph.assign)) if (ph.assign[s] === no) ph.assign[s] = newNo;
      if (T.captainOrder) T.captainOrder = T.captainOrder.map(n => (n === no ? newNo : n));
      for (const s of (own(match.subsActual, team) || [])) { if (s.out === no) s.out = newNo; if (s.in === no) s.in = newNo; }
      for (const ev of (match.events || [])) {
        if (ev.team === team && ev.no === no) ev.no = newNo;
        if (ev.type === "penalty" && ev.team === team && ev.kicker === no) ev.kicker = newNo;   // #265 PK は蹴った人を kicker に持つ
        if (ev.team === team && ev.assist === no) ev.assist = newNo;   // #268（#270 の提案 2）
      }
    }
    // 試合をその場で書き換えたので、控えの鍵に入る「試合の番号」を替える（#216）。前の名簿で作った控えは引かれなくなる
    if (R.engine && R.engine.renewMatchNo) R.engine.renewMatchNo(match);
    return { ok: true, newNo };
  };

  // 正典テンプレート（#92: 既定起動の試合・UI「カスタム試合」の初期値・両者で共有）。
  //   チーム名「チームA / チームB」、選手「プレイヤーA1.. / プレイヤーB1..」の中立ラベル。
  G.template = () => {
    const mkSquad = (side) => Array.from({ length: 18 }, (_, i) => ({
      no: i + 1, pos: i === 0 ? "GK" : i < 6 ? "DF" : i < 12 ? "MF" : "FW",
      name: `Player ${side}${i + 1}`, ja: `プレイヤー${side}${i + 1}`, label: `${side}${i + 1}`,
    }));
    return {
      seed: "template-generic",
      competition: "テンプレート・マッチ（未較正・自チーム起点）",
      stage: "汎用推定", venue: "テンプレート",
      home: { code: "TMA", name: "チームA", nameEn: "Team A", formation: "433", color: "#E5533D", squad: mkSquad("A") },
      away: { code: "TMB", name: "チームB", nameEn: "Team B", formation: "442", color: "#4FA3FF", squad: mkSquad("B") },
    };
  };
})();
