/* =========================================================================
   RPDX.subs — 交代ルールエンジン / 布陣・配置編集 / 戦術アドバイザ / シナリオ管理
   ---------------------------------------------------------------------------
   ■ 不可侵レイヤ validatePlan: FIFA競技規則（5人・3窓・HT非カウント・
     再入場禁止・GK保証・ベンチ限定）を全交代プランに強制。
     シナリオが布陣（lineup）を上書きしている場合はそのスタメンを基準に検証。
   ■ 布陣編集: withFormation（分指定の陣形変更）/ withStarter（スタメン差替）/
     withSlotSwap（配置入替）/ withTweak（スロット微調整 — 正規化座標オフセット）。
     すべて不変編集で新シナリオを返し、規則検証を通す。
   ■ TacticalSubAdvisor: 疲労 × 危険度文脈 × スコア文脈 × 役割適合 ×
     警告リスクから (OUT, IN, 分) を採点する独自関数。出力は全て検証済み。
   ========================================================================= */
(() => {
  const R = (globalThis.RPDX ??= {});
  const S = (R.subs = {});
  const E = R.engine, D = R.danger, F = R.formations;
  const clamp = R.noise.clamp;

  S.MAX_SUBS = 5;
  S.MAX_WINDOWS = 3;
  S.TWEAK_X = 0.14;   // 配置微調整の可動域（正規化: x=105m基準）
  S.TWEAK_Y = 0.40;   // y=±31m基準

  /* ------------------------- 分 ⇄ 実プレー秒 ------------------------- */
  S.minuteToT = (match, min) => {
    const h1 = match.time.h1, h2 = match.time.h2, h3 = match.time.h3, h4 = match.time.h4;
    if (min <= 45) return clamp(min * 60, 0, h1.end);
    if (min <= 45 + h1.added) return clamp(2700 + (min - 45) * 60, 0, h1.end); // 45+X
    if (!h3 || min <= 90 + (h2.added || 0)) return clamp(h2.start + (min - 45) * 60, h2.start, h2.end);
    // 延長（#141）: 91..105 → h3 / 106.. → h4
    if (!h4 || min <= 105 + (h3.added || 0)) return clamp(h3.start + (min - 90) * 60, h3.start, h3.end);
    return clamp(h4.start + (min - 105) * 60, h4.start, h4.end);
  };
  S.tToMinute = (match, t) => {
    const c = E.clockAt(match, t);
    return Math.max(1, Math.ceil(c.clock / 60)); // 66:00 → 66'（公式記録の慣習）
  };
  const PERIOD_BASE = [0, 2700, 5400, 6300, 7200];
  const PERIOD_MIN = [0, 45, 90, 105, 120];
  S.tToLabel = (match, t) => {
    const c = E.clockAt(match, t);
    const base = PERIOD_BASE[c.half];
    if (c.clock > base) return `${PERIOD_MIN[c.half]}+${Math.floor((c.clock - base - 0.001) / 60) + 1}'`;
    return `${Math.max(1, Math.ceil(c.clock / 60))}'`;
  };

  /* --------------------------- 検証（不可侵） --------------------------- */
  // lineup: シナリオの布陣上書き（省略時 match 既定）。スタメンはここから解決。
  S.validatePlan = (match, plan /* {TEAM:[{t,out,in}]} */, lineup) => {
    const errors = [];
    const info = {};
    for (const team of E.teamKeys(match)) {
      const T = match.teams[team];
      const squadNos = new Set(T.squad.map(p => p.no));
      const phases = (lineup && lineup[team] && lineup[team].phases) || T.phases;
      const starters = new Set(Object.values(phases[0].assign));
      const subs = [...(plan[team] || [])].sort((a, b) => a.t - b.t);
      const err = (m) => errors.push(`[${T.name}] ${m}`);

      // #141: 延長のある試合（time.h3 あり）は 6人・4窓（延長窓≤1）— 競技規則準拠。
      //   通常試合は従来どおり 5人・3窓（挙動ビット不変）。
      const hasET = !!match.time.h3;
      const maxSubs = hasET ? S.MAX_SUBS + 1 : S.MAX_SUBS;
      if (starters.size !== 11) err(`スタメン ${starters.size}人 ≠ 11`);
      if (subs.length > maxSubs) err(`交代人数 ${subs.length} が上限${maxSubs}を超過`);

      // 交代窓: 同時刻グループ = 1窓。HT（t==h2.start）・延長ブレーク（t==h3/h4.start）はカウント外
      const breakTs = [match.time.h2.start];
      if (match.time.h3) breakTs.push(match.time.h3.start);
      if (match.time.h4) breakTs.push(match.time.h4.start);
      const windows = new Set(), etWindows = new Set();
      for (const s of subs) {
        if (breakTs.includes(s.t)) continue;
        windows.add(Math.round(s.t));
        if (hasET && s.t >= match.time.h3.start) etWindows.add(Math.round(s.t));
      }
      const regWindows = windows.size - etWindows.size;
      if (regWindows > S.MAX_WINDOWS) err(`交代窓 ${regWindows} が上限${S.MAX_WINDOWS}を超過（HTは非カウント）`);
      if (etWindows.size > 1) err(`延長の交代窓 ${etWindows.size} が上限1を超過（ブレークは非カウント）`);

      const range = E.playedRange(match);
      const onPitch = new Set(starters);
      const used = new Set(starters);
      const isGK = (no) => T.squad.find(p => p.no === no)?.pos === "GK";
      for (const s of subs) {
        const pOut = T.squad.find(p => p.no === s.out), pIn = T.squad.find(p => p.no === s.in);
        if (!squadNos.has(s.out) || !pOut) { err(`#${s.out} はスカッド外（OUT指定不可）`); continue; }
        if (!squadNos.has(s.in) || !pIn) { err(`#${s.in} はスカッド外（IN指定不可）`); continue; }
        if (s.t < range.t0 || s.t > range.t1) err(`${pIn.ja} 投入時刻がタイムライン外`);
        if (!onPitch.has(s.out)) err(`${pOut.ja} はその時点でピッチ上にいない（OUT不可）`);
        if (used.has(s.in)) err(`${pIn.ja} は既に出場済み — 再入場は禁止`);
        if (isGK(s.out) !== isGK(s.in)) err(`GK交代はGK同士に限定（${pOut.ja} ⇄ ${pIn.ja} は不正）`);
        onPitch.delete(s.out); onPitch.add(s.in); used.add(s.in);
      }
      if (onPitch.size !== 11) err(`最終人数 ${onPitch.size} ≠ 11`);
      let gkCount = 0; for (const no of onPitch) if (isGK(no)) gkCount++;
      if (gkCount !== 1) err(`GK人数 ${gkCount} ≠ 1`);
      info[team] = { count: subs.length, windows: windows.size, remaining: maxSubs - subs.length };
    }
    return { ok: errors.length === 0, errors, info };
  };
  // #81: outages（退場/交代枠なし負傷）の検証 — その時点で在場・非GK・チーム毎に1件（v1）・
  //   退場後にその選手を OUT 指定する交代は不可。actual/未指定シナリオは従来どおり厳密11人。
  const validateOutages = (match, scenario, errors) => {
    const outs = scenario.outages;
    if (!outs) return;
    const range = E.playedRange(match);
    for (const team of Object.keys(outs)) {
      const T = match.teams[team];
      if (!T) { errors.push(`[outage] 未知チーム ${team}`); continue; }
      const list = outs[team] || [];
      if (list.length > 1) errors.push(`[${T.name}] 数的不利は v1 ではチーム毎に1件まで`);
      for (const o of list) {
        const p = T.squad.find(q => q.no === o.no);
        if (!p) { errors.push(`[${T.name}] #${o.no} はスカッド外（退場指定不可）`); continue; }
        if (p.pos === "GK") { errors.push(`[${T.name}] GKの退場は v1 非対応（${p.ja}）`); continue; }
        if (o.t < range.t0 || o.t > range.t1) errors.push(`[${T.name}] ${p.ja} の退場時刻がタイムライン外`);
        // その時点で在場か（スタメン or 投入済み・未交代退出）— subs のみで判定（outage 自身は除く）
        const starters = new Set(Object.values(((scenario.lineup && scenario.lineup[team]) || T).phases[0].assign));
        let on = starters.has(o.no) ? range.t0 : null, off = null;
        for (const s of (scenario.subs[team] || [])) {
          if (s.in === o.no) on = s.t;
          if (s.out === o.no) off = s.t;
        }
        if (on == null || on > o.t || (off != null && off <= o.t))
          errors.push(`[${T.name}] ${p.ja} は退場時刻にピッチ上にいない`);
        // 退場後の交代で OUT 指定は不可（既にいない）
        for (const s of (scenario.subs[team] || []))
          if (s.out === o.no && s.t > o.t) errors.push(`[${T.name}] ${p.ja} は退場済み — 以降の交代OUT不可`);
        if (o.reshape && !F.SHAPES[o.reshape]) errors.push(`[${T.name}] 未知の10人シェイプ ${o.reshape}`);
      }
    }
  };
  // #80: 外的失点（仮説）の検証 — kind 既知・時刻内・チーム毎≤2（v1）
  const SHOCK_KINDS = ["manual", "ref-penalty", "ref-offside-missed", "deflection", "keeper-error", "set-piece", "own-goal"];   // #128: manual=手動記帳
  const validateShockGoals = (match, scenario, errors) => {
    const list = scenario.shockGoals;
    if (!list) return;
    const range = E.playedRange(match);
    const perTeam = {};
    for (const sg of list) {
      const T = match.teams[sg.team];
      if (!T) { errors.push(`[shock] 未知チーム ${sg.team}`); continue; }
      if (!SHOCK_KINDS.includes(sg.kind)) errors.push(`[${T.name}] 未知の外的失点種別 ${sg.kind}`);
      if (sg.t < range.t0 + 30 || sg.t > range.t1 - 30) errors.push(`[${T.name}] 外的失点の時刻がタイムライン外`);
      perTeam[sg.team] = (perTeam[sg.team] || 0) + 1;
      if (perTeam[sg.team] > 5) errors.push(`[${T.name}] スコア修正（追加）はチーム毎5件まで`);
    }
  };
  // #128: 減点（記録/生成ゴールの手動取消）の検証 — 対象ゴール実在・チーム毎5件まで・重複不可
  const validateRemoveGoals = (match, scenario, errors) => {
    const list = scenario.removeGoals;
    if (!list) return;
    const perTeam = {}, used = new Set();
    for (const rg of list) {
      const T = match.teams[rg.team];
      if (!T) { errors.push(`[remove] 未知チーム ${rg.team}`); continue; }
      const hit = match.events.find(ev => ev.type === "goal" && ev.team === rg.team && Math.abs(ev.t - rg.t) <= 60);
      if (!hit) { errors.push(`[${T.name}] 指定時刻±60秒に取消対象のゴールがありません`); continue; }
      if (used.has(hit.t)) errors.push(`[${T.name}] 同じゴールを重複して取消指定`);
      used.add(hit.t);
      perTeam[rg.team] = (perTeam[rg.team] || 0) + 1;
      if (perTeam[rg.team] > 5) errors.push(`[${T.name}] スコア修正（減点）はチーム毎5件まで`);
    }
  };
  S.SHOCK_KINDS = SHOCK_KINDS;
  S.validateScenario = (match, scenario) => {
    const v = S.validatePlan(match, scenario.subs, scenario.lineup);
    validateOutages(match, scenario, v.errors);
    validateShockGoals(match, scenario, v.errors);
    validateRemoveGoals(match, scenario, v.errors);
    v.ok = v.errors.length === 0;
    return v;
  };

  // #80: 不変編集 — 外的失点（仮説）の注入・削除
  S.withShockGoal = (match, scenario, shock /* {t,team,kind} */) => {
    const next = S.fork(match, scenario);
    next.shockGoals = [...(next.shockGoals || []), { kind: "deflection", ...shock }].sort((a, b) => a.t - b.t);
    return { scenario: next, validation: S.validateScenario(match, next) };
  };
  // #128: 減点の追加・削除
  S.withRemoveGoal = (match, scenario, rg /* {team,t} */) => {
    const next = S.fork(match, scenario);
    next.removeGoals = [...(next.removeGoals || []), { team: rg.team, t: rg.t }].sort((a, b) => a.t - b.t);
    return { scenario: next, validation: S.validateScenario(match, next) };
  };
  S.withoutRemoveGoal = (match, scenario, idx) => {
    const next = S.fork(match, scenario);
    if (next.removeGoals) {
      next.removeGoals = next.removeGoals.filter((_, i) => i !== idx);
      if (!next.removeGoals.length) delete next.removeGoals;
    }
    return { scenario: next, validation: S.validateScenario(match, next) };
  };
  S.withoutShockGoal = (match, scenario, idx) => {
    const next = S.fork(match, scenario);
    if (next.shockGoals) {
      next.shockGoals = next.shockGoals.filter((_, i) => i !== idx);
      if (!next.shockGoals.length) delete next.shockGoals;
    }
    return { scenario: next, validation: S.validateScenario(match, next) };
  };

  // #81: 不変編集 — 退場/負傷（交代なし離脱）の追加・削除
  S.withOutage = (match, scenario, team, outage /* {t,no,kind,reshape?} */) => {
    const next = S.fork(match, scenario);
    const o = { kind: "red-card", ...outage };
    // 退場者をその後 OUT する交代は自動で取り下げ（現実にも起こり得ない・件数を返す）
    const beforeN = next.subs[team].length;
    next.subs[team] = next.subs[team].filter(s => !(s.out === o.no && s.t > o.t));
    const dropped = beforeN - next.subs[team].length;
    if (!next.outages) next.outages = {};
    next.outages[team] = [...(next.outages[team] || []), o].sort((a, b) => a.t - b.t);
    return { scenario: next, validation: S.validateScenario(match, next), dropped };
  };
  S.withoutOutage = (match, scenario, team, idx) => {
    const next = S.fork(match, scenario);
    if (next.outages && next.outages[team]) {
      next.outages[team] = next.outages[team].filter((_, i) => i !== idx);
      if (!next.outages[team].length) delete next.outages[team];
      if (!Object.keys(next.outages).length) delete next.outages;
    }
    return { scenario: next, validation: S.validateScenario(match, next) };
  };

  /* --------------------------- シナリオ管理 --------------------------- */
  let seq = 0;
  const cloneLineup = (lineup) => {
    if (!lineup) return null;
    const out = {};
    for (const k of Object.keys(lineup)) {
      out[k] = { phases: lineup[k].phases.map(ph => ({ from: ph.from, shape: ph.shape, assign: { ...ph.assign } })) };
    }
    return out;
  };
  const cloneTweaks = (tweaks) => {
    if (!tweaks) return null;
    const out = {};
    for (const k of Object.keys(tweaks)) {
      out[k] = {};
      for (const slot of Object.keys(tweaks[k])) out[k][slot] = { ...tweaks[k][slot] };
    }
    return out;
  };
  S.createScenario = (match, label, base) => {
    base = base || {};
    const srcSubs = base.subs || base;   // 旧署名（subs直渡し）互換
    const subs = {};
    for (const k of E.teamKeys(match)) subs[k] = (srcSubs[k] || []).map(s => ({ ...s }));
    const sc = {
      id: `sim-${++seq}`, label: label || `シナリオ ${seq}`, actual: false,
      subs, lineup: cloneLineup(base.lineup), tweaks: cloneTweaks(base.tweaks),
      outcome: null,   // sim.mjs が決定論付与
    };
    // #81: 数的不利（退場/交代枠なし負傷）— team別 [{t,no,kind,reshape?}]。未指定は付与しない（golden安全）
    if (base.outages) {
      sc.outages = {};
      for (const k of Object.keys(base.outages)) sc.outages[k] = base.outages[k].map(o => ({ ...o }));
    }
    // #80: 外的失点/スコア修正 [{t,team,kind}] — 未指定は付与しない（golden安全）
    if (base.shockGoals) sc.shockGoals = base.shockGoals.map(g => ({ ...g }));
    // #128: 減点 / #127: ボール編集
    if (base.removeGoals) sc.removeGoals = base.removeGoals.map(g => ({ ...g }));
    if (base.editBall) sc.editBall = base.editBall.map(b2 => ({ ...b2 }));
    // #89/#83/#61: シナリオ級拡張も fork で引き継ぐ（従来は脱落＝交代等の追加編集で能力値上書きが消えるバグ）
    if (base.attrOverrides) {
      sc.attrOverrides = {};
      for (const k of Object.keys(base.attrOverrides)) {
        sc.attrOverrides[k] = {};
        for (const no of Object.keys(base.attrOverrides[k])) sc.attrOverrides[k][no] = { ...base.attrOverrides[k][no] };
      }
    }
    if (base.nameOverrides) {
      sc.nameOverrides = {};
      for (const k of Object.keys(base.nameOverrides)) {
        sc.nameOverrides[k] = {};
        for (const no of Object.keys(base.nameOverrides[k])) sc.nameOverrides[k][no] = { ...base.nameOverrides[k][no] };
      }
    }
    if (base.editAnchors && base.editAnchors.length) {
      sc.editAnchors = base.editAnchors.map(a2 => ({ ...a2 }));
      if (base.editFrom != null) sc.editFrom = base.editFrom;
    }
    if (base.opponentHt) sc.opponentHt = { ...base.opponentHt };
    return sc;
  };
  S.fromActual = (match, label) => {
    const subs = {};
    for (const k of E.teamKeys(match)) subs[k] = (match.subsActual[k] || []).map(s => ({ t: s.t, out: s.out, in: s.in }));
    const base = { subs };
    // #141: 実試合の退場も what-if の出発点に引き継ぐ（取り消しは編集で可能）
    if (match.outagesActual) {
      base.outages = {};
      for (const k of Object.keys(match.outagesActual)) base.outages[k] = match.outagesActual[k].map(o => ({ ...o }));
    }
    return S.createScenario(match, label, base);
  };
  S.fork = (match, scenario, label) =>
    S.createScenario(match, label || scenario.label, scenario);

  // 不変編集: 交代の追加/削除
  S.withSub = (match, scenario, team, sub) => {
    const next = S.fork(match, scenario);
    next.subs[team] = [...next.subs[team], { ...sub }].sort((a, b) => a.t - b.t);
    return { scenario: next, validation: S.validateScenario(match, next) };
  };
  S.withoutSub = (match, scenario, team, idx) => {
    const next = S.fork(match, scenario);
    next.subs[team] = next.subs[team].filter((_, i) => i !== idx);
    return { scenario: next, validation: S.validateScenario(match, next) };
  };

  /* --------------------------- 布陣・配置編集 --------------------------- */
  const ensureLineup = (match, scenario, team) => {
    if (!scenario.lineup) scenario.lineup = {};
    if (!scenario.lineup[team]) {
      scenario.lineup[team] = {
        phases: E.phasesOf(match, { subs: scenario.subs, lineup: null }, team)
          .map(ph => ({ from: ph.from, shape: ph.shape, assign: { ...ph.assign } })),
      };
    }
    return scenario.lineup[team];
  };

  // 陣形変更: 分 min から shape へ。現時点の11人を役割適合で新スロットへ自動再配置。
  // min 以降の既存フェーズは破棄（そこからはユーザーの指揮）。min<=1 は初期陣形を差替。
  S.withFormation = (match, scenario, team, min, shape) => {
    if (!F.SHAPES[shape]) return { scenario, validation: { ok: false, errors: [`未知の陣形 ${shape}`], info: {} } };
    // #81: 手動の陣形変更は11人シェイプのみ（10_* は退場リシェイプ専用）
    if (F.SHAPES[shape].length !== 11) return { scenario, validation: { ok: false, errors: [`${shape} は11人シェイプではありません`], info: {} } };
    const next = S.fork(match, scenario);
    const lu = ensureLineup(match, next, team);
    const t = Math.max(0, S.minuteToT(match, min));
    // #314: 足したあとに残る数で見る（t 以降は消えるので）。読み込みで断る数と同じ値を使う — 開けない物を作らせない
    const most = R.inputs.LIMITS.phases;
    if (t > 1 && lu.phases.filter(ph => ph.from < t).length + 1 > most) return { scenario, validation: { ok: false, errors: [`これ以上、陣形を足せません（1 チーム ${most} 個まで）。作戦盤の下の一覧で、要らない陣形を ✕ で消してください`], info: {} } };
    const roster = E.rosterAt(match, next, team, Math.max(t, 0.01));
    const T = match.teams[team];
    // 現在の11人 → 新シェイプへ役割適合の貪欲割当
    const slots = F.SHAPES[shape];
    const pool = Object.entries(roster.assign).map(([slotId, no]) => {
      const curSlot = F.SHAPES[roster.shape].find(s => s.id === slotId);
      const p = T.squad.find(q => q.no === no);
      return { no, tags: curSlot ? curSlot.tags : S.tagsOfPos(p), p };
    });
    const assign = {};
    for (const slot of slots) {
      let best = null, bestScore = -1;
      for (const c of pool) {
        const isGKp = c.p.pos === "GK";
        if ((slot.role === "GK") !== isGKp) continue;
        const aff = Math.max(F.roleAffinity(slot.tags, c.tags), F.roleAffinity(slot.tags, S.tagsOfPos(c.p)));
        const attr = slot.role === "ST" || slot.role === "W" || slot.role === "AM"
          ? c.p.attrs.att : slot.role === "CB" || slot.role === "DM" ? c.p.attrs.def : (c.p.attrs.sta + c.p.attrs.tec) / 2;
        const sc = aff * 100 + attr * 0.3;
        if (sc > bestScore) { bestScore = sc; best = c; }
      }
      if (!best) best = pool[0];
      if (best) { assign[slot.id] = best.no; pool.splice(pool.indexOf(best), 1); }
    }
    if (t <= 1) {
      // 初期陣形の差替 — 以降の実試合フェーズは解除（ユーザーが指揮を執る）
      lu.phases = [{ from: 0, shape, assign }];
    } else {
      lu.phases = lu.phases.filter(ph => ph.from < t);
      lu.phases.push({ from: t, shape, assign });
    }
    return { scenario: next, validation: S.validateScenario(match, next) };
  };

  // フェーズ削除（from>0 のユーザーフェーズ）
  S.withoutPhase = (match, scenario, team, from) => {
    const next = S.fork(match, scenario);
    const lu = ensureLineup(match, next, team);
    lu.phases = lu.phases.filter(ph => ph.from === 0 || ph.from !== from);
    return { scenario: next, validation: S.validateScenario(match, next) };
  };

  // スタメン差替: phase0 の slotId に選手 no（既に他スロットにいる場合は入替）
  S.withStarter = (match, scenario, team, slotId, no) => {
    const next = S.fork(match, scenario);
    const lu = ensureLineup(match, next, team);
    const a = lu.phases[0].assign;
    const prevNo = a[slotId];
    const otherSlot = Object.keys(a).find(k => a[k] === no);
    if (otherSlot) a[otherSlot] = prevNo;   // 入替
    a[slotId] = no;
    return { scenario: next, validation: S.validateScenario(match, next) };
  };

  // 配置入替: 現行フェーズ（時刻t）の2スロットの担当を入替
  S.withSlotSwap = (match, scenario, team, t, slotA, slotB) => {
    const next = S.fork(match, scenario);
    const lu = ensureLineup(match, next, team);
    let i = 0;
    lu.phases.forEach((ph, j) => { if (ph.from <= t) i = j; });
    // #246: 段の名前と違う選手が立っている段は、見えている並び（退場の前の物）を段に書いてから入れ替える。
    // 段の古い名前どうしを入れ替えても、画面は変わらないため
    const now = E.phaseRoster(match, next, team, i);
    if (now.fixed) lu.phases[i].assign = now.assign;
    const a = lu.phases[i].assign;
    if (a[slotA] == null || a[slotB] == null) {
      return { scenario, validation: { ok: false, errors: ["スロットが不正"], info: {} } };
    }
    [a[slotA], a[slotB]] = [a[slotB], a[slotA]];
    return { scenario: next, validation: S.validateScenario(match, next) };
  };

  // 配置微調整: 正規化オフセット（可動域クランプ）。null で解除。
  S.withTweak = (match, scenario, team, slotId, dx, dy) => {
    const next = S.fork(match, scenario);
    if (!next.tweaks) next.tweaks = {};
    if (!next.tweaks[team]) next.tweaks[team] = {};
    if (dx == null && dy == null) delete next.tweaks[team][slotId];
    else next.tweaks[team][slotId] = {
      dx: clamp(dx || 0, -S.TWEAK_X, S.TWEAK_X),
      dy: clamp(dy || 0, -S.TWEAK_Y, S.TWEAK_Y),
    };
    return { scenario: next, validation: S.validateScenario(match, next) };
  };

  S.clearLineup = (match, scenario, team) => {
    const next = S.fork(match, scenario);
    if (next.lineup) delete next.lineup[team];
    if (next.tweaks) delete next.tweaks[team];
    if (next.lineup && Object.keys(next.lineup).length === 0) next.lineup = null;
    if (next.tweaks && Object.keys(next.tweaks).length === 0) next.tweaks = null;
    return { scenario: next, validation: S.validateScenario(match, next) };
  };

  /* ----------------------- TacticalSubAdvisor ----------------------- */
  // 独自採点関数: 文脈（危険度トレンド・スコア・疲労・警告・役割適合）
  S.advise = (match, scenario, t, team, opts = {}) => {
    const T = match.teams[team];
    const opp = E.oppOf(match, team);
    const score = E.scoreAt(match, t, scenario);
    const diff = score[team] - score[opp];

    // 直近10分の危険度トレンド（受け/攻め）
    let oppDanger = 0, ownDanger = 0, n = 0;
    for (let tt = Math.max(0, t - 600); tt <= t; tt += 120) {
      const ix = D.indexAt(match, scenario, tt, opts);
      oppDanger += ix[opp].total; ownDanger += ix[team].total; n++;
    }
    oppDanger /= n; ownDanger /= n;

    // ニーズ算定: 守備補強 vs 攻撃補強（0..1）
    const needDef = clamp(oppDanger / 70 + (diff > 0 ? 0.25 : 0) - (diff < 0 ? 0.2 : 0));
    const needAtk = clamp((diff < 0 ? 0.55 : diff === 0 ? 0.35 : 0.1) + clamp((40 - ownDanger) / 80));

    const roster = E.rosterAt(match, scenario, team, t);
    const shape = F.SHAPES[roster.shape];
    const yellows = new Set(match.events.filter(e => e.type === "yellow" && e.team === team && e.t <= t).map(e => e.no));

    const validation0 = S.validateScenario(match, scenario);
    const remaining = validation0.info[team].remaining;
    if (remaining <= 0) return { suggestions: [], context: { needDef, needAtk, oppDanger, ownDanger, diff, remaining } };

    // 使用済み選手（IN済/OUT済/スタメン）
    const used = new Set(Object.values(E.phasesOf(match, scenario, team)[0].assign));
    for (const s of scenario.subs[team]) { used.add(s.in); }
    const outCandidates = [];
    for (const slot of shape) {
      const no = roster.assign[slot.id];
      if (no == null || slot.role === "GK") continue;
      const p = T.squad.find(q => q.no === no);
      const fat = E.fatigueOf(match, scenario, team, no, t);
      const yRisk = yellows.has(no) ? 0.7 : 0;
      // 役割ミスマッチ: 守備が必要なのに守備値の低い前線 等
      const mismatch = needDef * (1 - p.attrs.def / 100) * (slot.role === "W" || slot.role === "ST" || slot.role === "AM" ? 0.6 : 0.2)
        + needAtk * (1 - p.attrs.att / 100) * (slot.role === "ST" || slot.role === "W" ? 0.5 : 0.1);
      outCandidates.push({ no, p, slot, score: fat * 0.5 + yRisk * 0.22 + mismatch * 0.28, fat, yRisk });
    }
    outCandidates.sort((a, b) => b.score - a.score);

    const bench = T.squad.filter(p => !used.has(p.no) && p.pos !== "GK" &&
      !scenario.subs[team].some(s => s.out === p.no));

    const sugg = [];
    for (const oc of outCandidates.slice(0, 5)) {
      for (const b of bench) {
        const aff = F.roleAffinity(oc.slot.tags, tagsOfPos(b));
        if (aff < 0.3) continue;
        const attrFit = needDef * (b.attrs.def / 100) * 0.6 + needAtk * ((b.attrs.att + b.attrs.pac) / 200) * 0.7
          + (1 - needDef - needAtk < 0 ? 0 : 0.15) * (b.attrs.tec / 100);
        const fresh = 1 - E.fatigueOf(match, scenario, team, b.no, t);
        const total = oc.score * 0.42 + aff * 0.2 + attrFit * 0.26 + fresh * 0.12;
        // 規則検証（不可侵レイヤ通過必須）
        const trial = S.withSub(match, scenario, team, { t: t, out: oc.no, in: b.no });
        if (!trial.validation.ok) continue;
        sugg.push({
          out: oc.no, in: b.no, t, score: total,
          outJa: oc.p.ja, inJa: b.ja,
          reason: buildReason(oc, b, needDef, needAtk, diff),
        });
      }
    }
    sugg.sort((a, b) => b.score - a.score);
    // 同一OUT/同一INの重複を除いた上位
    const seen = new Set(), top = [];
    for (const s of sugg) {
      const k1 = `o${s.out}`, k2 = `i${s.in}`;
      if (seen.has(k1) || seen.has(k2)) continue;
      seen.add(k1); seen.add(k2); top.push(s);
      if (top.length >= 3) break;
    }
    return { suggestions: top, context: { needDef, needAtk, oppDanger, ownDanger, diff, remaining } };
  };

  // #81 で実体を formations.tagsOfPos へ共有化（engine の10人再割当でも使用）— 挙動は同一
  const tagsOfPos = (p) => F.tagsOfPos(p);
  S.tagsOfPos = tagsOfPos;

  const buildReason = (oc, b, needDef, needAtk, diff) => {
    const parts = [];
    if (oc.fat > 0.55) parts.push(`${oc.p.ja}の推定疲労 ${Math.round(oc.fat * 100)}%`);
    if (oc.yRisk > 0) parts.push(`警告リスク管理`);
    if (needDef > 0.5) parts.push(`被危険度上昇局面 — 守備値${b.attrs.def}で封鎖`);
    if (needAtk > 0.45) parts.push(diff < 0 ? `ビハインド — 攻撃値${b.attrs.att}/速度${b.attrs.pac}で打開` : `速度${b.attrs.pac}でカウンターの出口を確保`);
    if (b.attrs.aer >= 84) parts.push(`空中戦${b.attrs.aer}`);
    if (parts.length === 0) parts.push(`役割適合とフレッシュネス`);
    return parts.join("・");
  };
})();
