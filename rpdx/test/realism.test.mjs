// リアリズム回帰 — 佐野ゴールのスプリント再現・プレッシャー距離・リスタートの受け手
import { test } from "node:test";
import assert from "node:assert/strict";
import { RPDX, MATCH, MATCHES } from "./load.mjs";

const E = RPDX.engine;
const act = (m) => E.actualScenario(m);
const m1s = (mm, ss = 0) => mm * 60 + ss;

test("realism: 得点後 — 全員が自陣へ帰陣してからキックオフ", () => {
  const sc = act(MATCH);
  for (const g of MATCH.events.filter(e => e.type === "goal")) {
    const rt = MATCH.ballAnchors.find(a => a.x === 0 && a.y === 0 && a.t > g.t && a.t < g.t + 130);
    assert.ok(rt, `${g.min} 再開アンカー`);
    const st = E.stateAt(MATCH, sc, rt.t + 1);
    let okN = 0, n = 0;
    for (const p of st.players) {
      if (!p.onPitch || p.entering) continue;
      const dir = MATCH.dir[p.team][st.half === 1 ? "h1" : "h2"];
      n++;
      if (dir > 0 ? p.x <= 1.5 : p.x >= -1.5) okN++;    // 自陣（1.5m許容）
    }
    assert.ok(okN >= n - 2, `${g.min} 自陣帰還 ${okN}/${n}`);
  }
});

test("realism: 佐野ゴール — BRAビルドアップ→佐野のパスカット→独走保持", () => {
  const sc = act(MATCH);
  assert.equal(E.carrierAt(MATCH, sc, m1s(28, 34)).team, "BRA", "カット前はBRA保持");
  for (const ss of [42, 45, 48, 51]) {
    const c = E.carrierAt(MATCH, sc, m1s(28, ss));
    assert.equal(c.team + c.no, "JPN24", `28:${ss} は佐野が保持`);
  }
  let cut = null;
  for (let t = m1s(28, 38); t <= m1s(28, 44); t += 0.25) {
    const d = RPDX.duel.tackleAt(MATCH, sc, t);
    if (d && d.winner.team === "JPN" && d.winner.no === 24) { cut = d; break; }
  }
  assert.ok(cut, "カットが接触（インターセプト）として検出される");
});

test("realism: 佐野ゴール — ドリブル中ボールが足元2.2m以内（離れない）", () => {
  const sc = act(MATCH);
  for (let t = m1s(28, 43); t <= m1s(28, 51.5); t += 0.5) {
    const st = E.stateAt(MATCH, sc, t);
    const sano = st.players.find(p => p.onPitch && p.team === "JPN" && p.no === 24);
    const d = Math.hypot(sano.x - st.ball.x, sano.y - st.ball.y);
    assert.ok(d < 2.2, `t=${t} ボール距離 ${d.toFixed(2)}m`);
  }
});

test("realism: 佐野ゴール — 伊東が右を並走・前田が左に張る", () => {
  const sc = act(MATCH);
  const ito = E.stateFrozenPos(MATCH, sc, "JPN", 14, 1732);
  const maeda = E.stateFrozenPos(MATCH, sc, "JPN", 11, 1732);
  assert.ok(ito.x < -26 && ito.y > 4, `伊東 (${ito.x.toFixed(1)}, ${ito.y.toFixed(1)})`);
  assert.ok(maeda.x < -26 && maeda.y < -4, `前田 (${maeda.x.toFixed(1)}, ${maeda.y.toFixed(1)})`);
});

test("realism: 集団サージ — カウンターで最終ライン撤退・前線押上げが同時に起きる", () => {
  const sc = act(MATCH);
  const meanX = (t, team, roles) => {
    const st = E.stateAt(MATCH, sc, t);
    const ps = st.players.filter(p => p.onPitch && p.team === team && roles.includes(p.role));
    return ps.reduce((s, p) => s + p.x, 0) / ps.length;
  };
  // KP 1690:-0.3 → 1733:-1.0 の急流（日本のカウンター）
  const braDef0 = meanX(1692, "BRA", ["CB", "FB"]);
  const braDef1 = meanX(1714, "BRA", ["CB", "FB"]);
  assert.ok(braDef1 < braDef0 - 2, `BRA最終ライン撤退 ${braDef0.toFixed(1)} → ${braDef1.toFixed(1)}`);
  const jpnFw0 = meanX(1692, "JPN", ["ST", "W"]);
  const jpnFw1 = meanX(1714, "JPN", ["ST", "W"]);
  assert.ok(jpnFw1 < jpnFw0 - 2, `JPN前線押上げ ${jpnFw0.toFixed(1)} → ${jpnFw1.toFixed(1)}`);
});

test("realism: チェーン・コーナーでボックスが密集（攻3+守4）", () => {
  for (const m of Object.values(MATCHES)) {
    const sc = act(m);
    const range = E.playedRange(m);
    let checked = 0;
    for (let t = range.t0 + 5; t < range.t1 && checked < 2; t += 2) {
      const c = E.carrierAt(m, sc, t);
      if (!c || c.restart !== "corner" || c.mode !== "hold") continue;
      const tC = c.seg.tf + c.seg.rdelay * 0.85;
      if (Math.abs(t - tC) > 2.5) continue;
      const st = E.stateAt(m, sc, tC);
      const gx = Math.sign(c.seg.rx) * 52.5;
      let atk = 0, def = 0;
      for (const p of st.players) {
        if (!p.onPitch) continue;
        if (Math.abs(p.x - gx) < 18 && Math.abs(p.y) < 20.2) {
          if (p.team === c.team) atk++; else def++;
        }
      }
      assert.ok(atk >= 3, `${m.meta.id} corner攻撃側 ${atk}`);
      assert.ok(def >= 4, `${m.meta.id} corner守備側 ${def}`);
      checked++;
      t = c.seg.t1 + 5;
    }
    assert.ok(checked >= 1, `${m.meta.id} コーナー密集検証 ${checked}件`);
  }
});

test("realism: 45分の直接FK — 守備側の壁が形成される", () => {
  const sc = act(MATCH);
  const ev = MATCH.events.find(e => e.type === "yellow" && e.no === 15);   // 45' 鎌田（BRAのFK）
  const spot = { x: 20, y: -14 };
  const d = Math.hypot(52.5 - spot.x, spot.y);
  const ux = (52.5 - spot.x) / d, uy = -spot.y / d;
  const wx = spot.x + ux * 9.15, wy = spot.y + uy * 9.15;
  const st = E.stateAt(MATCH, sc, ev.t + 9);
  let wall = 0;
  for (const p of st.players) {
    if (!p.onPitch || p.team !== "JPN") continue;
    if (Math.hypot(p.x - wx, p.y - wy) < 4.5) wall++;
  }
  assert.ok(wall >= 2, `壁 ${wall}人（地点${wx.toFixed(1)},${wy.toFixed(1)}）`);
});

test("realism: 佐野29'ゴール — 独走がスプリント速度（≥20km/h）で再現される", () => {
  const sc = act(MATCH);
  let peak = 0;
  for (let t = 1726; t <= 1732.5; t += 0.25) {
    peak = Math.max(peak, E.speedKmh(MATCH, sc, "JPN", 24, t));
  }
  assert.ok(peak >= 20 && peak < 35.7, `佐野ピーク ${peak.toFixed(1)}km/h`);
});

test("realism: 佐野29'ゴール — カゼミーロが帰陣チェイス（≥13km/h）・終端で佐野の背後", () => {
  const sc = act(MATCH);
  let peak = 0;
  for (let t = 1726; t <= 1732.5; t += 0.25) {
    peak = Math.max(peak, E.speedKmh(MATCH, sc, "BRA", 5, t));
  }
  assert.ok(peak >= 13, `カゼミーロ・チェイス ${peak.toFixed(1)}km/h`);
  // シュート時点: 佐野が前・カゼミーロが後方（抜き去りの構図）
  const sano = E.stateFrozenPos(MATCH, sc, "JPN", 24, 1732);
  const case5 = E.stateFrozenPos(MATCH, sc, "BRA", 5, 1732);
  assert.ok(sano.x < case5.x - 3, `佐野${sano.x.toFixed(1)} < カゼミーロ${case5.x.toFixed(1)}−3`);
});

for (const m of Object.values(MATCHES)) {
  const id = m.meta.id;

  test(`realism[${id}]: プレッシャー — オープンプレー保持者への最近接守備者は中央値2〜6m`, () => {
    const sc = act(m);
    const range = E.playedRange(m);
    const ds = [];
    for (let t = range.t0 + 60; t < range.t1; t += 17) {
      const st = E.stateAt(m, sc, t);
      const c = st.carrier;
      if (!c || c.mode !== "hold" || c.u < 0.85) continue;
      if (c.restart || st.ball.free < 0.9) continue;
      const holder = st.players.find(p => p.onPitch && p.team === c.team && p.no === c.no);
      if (!holder) continue;
      let dn = 1e9;
      for (const p of st.players) {
        if (!p.onPitch || p.team === c.team || p.role === "GK") continue;
        dn = Math.min(dn, Math.hypot(p.x - holder.x, p.y - holder.y));
      }
      ds.push(dn);
    }
    ds.sort((a, b) => a - b);
    const med = ds[ds.length >> 1];
    assert.ok(ds.length > 80, `サンプル ${ds.length}`);
    assert.ok(med >= 1.5 && med <= 6, `プレス距離中央値 ${med.toFixed(2)}m`);
  });

  test(`realism[${id}]: スローイン/GKの次の保持は同チームの別選手（自己パスに見えない）`, () => {
    const sc = act(m);
    const range = E.playedRange(m);
    let ok = 0, all = 0;
    let prev = null;
    for (let t = range.t0 + 5; t < range.t1; t += 1) {
      const c = E.carrierAt(m, sc, t);
      if (!c) { prev = null; continue; }
      const segKey = c.seg.t0;
      if (prev && prev.segKey !== segKey) {
        if (prev.restart === "throwin" || prev.restart === "goalkick") {
          all++;
          if (c.team === prev.team && c.no !== prev.no) ok++;
        }
      }
      prev = { segKey, team: c.team, no: c.no, restart: c.restart };
    }
    assert.ok(all >= 20, `リスタート後継 ${all}`);
    // 記録イベント拘束窓（ゴール/FK等）と重なった場合のみ例外を許容
    assert.ok(ok / all >= 0.9, `同チーム別選手率 ${ok}/${all}`);
  });

  test(`realism[${id}]: コーナーの次の保持者はゴール前（クロスの絵になる）`, () => {
    const sc = act(m);
    const range = E.playedRange(m);
    let near = 0, all = 0;
    let prev = null;
    for (let t = range.t0 + 5; t < range.t1; t += 1) {
      const c = E.carrierAt(m, sc, t);
      if (!c) { prev = null; continue; }
      const segKey = c.seg.t0;
      if (prev && prev.segKey !== segKey && prev.restart === "corner") {
        all++;
        const p = E.stateFrozenPos(m, sc, c.team, c.no, c.seg.tf + 0.1);
        const gx = Math.sign(prev.rx) * 52.5;
        if (Math.hypot(p.x - gx, p.y) < 30) near++;
      }
      prev = { segKey, restart: c.restart, rx: c.seg.rx };
    }
    if (all >= 3) assert.ok(near / all >= 0.6, `ゴール前受け ${near}/${all}`);
  });
}

/* ================= #28 相互分離（社会力の斥力・重なり解消） ================= */

// --- #239 間隔の部品: ここから ---
const STEP = 0.5;          // 秒。見る刻み
const NEAR = 0.25;         // m。これ未満を「割る」と言う
const LATER = 0.0001;      // 秒。持ち手が替わるちょうどの時刻だけ位置がずれる（#223）ので、少しあとも見る

// 時刻 1 つを見る関数を作る。除く時刻なら null（位置は計算しない）
// 組の数 n・いちばん近い距離 min・0.5m 未満の組 n05・数でない距離 bad を返す
const pairsOf = (m, api = E) => {
  const sc = api.actualScenario(m), range = api.playedRange(m);
  const goals = m.events.filter(e => e.type === "goal").map(e => e.t);
  // 交代直後45sはフェーズブレンド（新旧スロットのlerp混合）— 分離の視野外なので除外。
  // #141: 退場のリシェイプ（10人化）も同型の45sブレンド窓なので同様に除外する。
  const subTs = [];
  for (const team of api.teamKeys(m)) {
    for (const sub of (sc.subs && sc.subs[team]) || []) subTs.push(sub.t);
    for (const o of api.outagesOf(m, sc, team)) subTs.push(o.t);
  }
  return (t) => {
    if (t < range.t0 + 30 || t >= range.t1) return null;
    if (goals.some(g => t >= g && t <= g + 45)) return null;
    if (subTs.some(st2 => t >= st2 && t <= st2 + 46)) return null;
    const st = api.stateAt(m, sc, t);
    const ps = st.players.filter(p => p.onPitch && !p.entering);
    const cKey = st.carrier && st.carrier.mode === "hold" ? st.carrier.team + ":" + st.carrier.no : null;
    let n = 0, min = 99, n05 = 0, bad = 0;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], b = ps[j];
      if (cKey && (a.team + ":" + a.no === cKey || b.team + ":" + b.no === cKey)) continue;
      // GKペアは除外: GKは実ボール微調整（後段）が分離の視野外 + ゴール前混雑は正当な近接
      if (a.role === "GK" || b.role === "GK") continue;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      n++;
      if (!Number.isFinite(d)) bad++;
      if (d < 0.5) n05++;
      if (d < min) min = d;
    }
    return { n, min, n05, bad };
  };
};

// 0.25m 未満が本物かを確かめる: 控えを消し、その時刻と 0.0001 秒あとの両方が 0.25m 未満のときだけ close
// 控えを消す = それまでに何を見たかの違いを除く。0.0001 秒あと = #223 のずれを除く（控えを消しても残るため）
const confirmAt = (look, clear, t) => {
  clear();
  const now = look(t), next = look(t + LATER);
  return { now, next, bad: (now ? now.bad : 0) + (next ? next.bad : 0), close: !!now && !!next && now.min < NEAR && next.min < NEAR };
};
// --- #239 間隔の部品: ここまで ---

test("#28 separation: ランダムな重なりが解消（保持者ペア・祝祭除外で最小距離≥0.25m）", () => {
  for (const m of Object.values(MATCHES)) {
    const look = pairsOf(m), range = E.playedRange(m);
    let n05 = 0, minD = 99, n = 0, bad = 0;
    for (let t = range.t0 + 30; t < range.t1; t += 7) {
      const r = look(t);
      if (!r) continue;
      n += r.n; n05 += r.n05; bad += r.bad; minD = Math.min(minD, r.min);
    }
    assert.equal(bad, 0, `${m.meta.id} 数でない距離 ${bad}（測れていない）`);
    assert.ok(n > 100000, `サンプル ${n}`);
    assert.ok(minD >= 0.25, `${m.meta.id} 最小ペア距離 ${minD.toFixed(2)}m（導入前は~0.02m）`);
    assert.ok(n05 <= 12, `${m.meta.id} d<0.5m ペア ${n05}（導入前は29）`);
  }
});

/* ---------- #239 間隔を 0.5 秒刻みで見る（要件 PHY-05） ---------- */
// 上の試験は 7 秒おきなので、その間に近づいた瞬間を見ない。0.5 秒刻みでは、いま 0.25m を割る試合が在る（#178）。
// いま割る試合の一覧 =「試合の ID: 割る時刻の見本」。見本は早く見つける手がかりで、合否は決めない。
// 割る試合が増えたときも、割らなくなったのに一覧に残っているときも、下の試験が落ちる。
const CLOSE_PAIRS = {
  // 開発版 277a101（2027-01-01）で測った時刻
  "wc2026-r32-bra-jpn": 3350,
  "wc2026-r16-arg-egy": 640,
  "wc2026-final-esp-arg": 8011,
  "wc2026-sf-fra-esp": 5537,
};
const ENOUGH = 1400000;    // 組。終わりまで見て割らなかったときに、これより少なければ「割らない」と言わない（上の試験の 10 万 × 刻みの比 14）

// 1 試合を見て「割る」「割らない」「測れていない」のどれかを返す。look = 時刻 1 つを見る関数・clear = 控えを消す関数・hints = 見本の時刻
// 数でない距離が 1 つでも在れば、近い組が在っても「測れていない」
const judge = ({ t0, t1 }, look, clear, hints = []) => {
  const out = { seen: 0, n: 0, bad: 0, unsure: [], hint: "" };
  const unsure = (t) => { if (!out.unsure.includes(t)) out.unsure.push(t); };
  const closeAt = (t, c) => ({ ...out, state: "割る", t, min: c.now.min });
  const unmeasured = () => ({ ...out, state: "測れていない" });
  for (const h of hints) {
    const c = Number.isFinite(h) && Number.isInteger((h - t0) / STEP) ? confirmAt(look, clear, h) : null;
    if (c && c.bad) { out.bad += c.bad; return unmeasured(); }
    if (!c || !c.now) { out.hint = `見本が使えない（${h} 秒）`; continue; }           // 除く時刻・始まりの 30 秒・終わり以後も、ここ
    if (c.close) return closeAt(h, c);
    if (c.now.min < NEAR) unsure(h);
    out.hint = `見本の時刻では割らない（${h} 秒）`;
  }
  clear();                                                                          // 前に見た物の控えを残さない
  for (let t = t0; t < t1; t += STEP) {
    const r = look(t);
    if (!r) continue;
    out.seen++; out.n += r.n; out.bad += r.bad;
    if (r.bad) return unmeasured();
    if (!(r.min < NEAR)) continue;
    const c = confirmAt(look, clear, t);
    out.bad += c.bad;
    if (c.bad) return unmeasured();
    if (c.close) return closeAt(t, c);
    unsure(t);                                                                      // 「割らない」には数えない
  }
  return out.n >= ENOUGH && !out.unsure.length ? { ...out, state: "割らない" } : unmeasured();
};

// 届いていない（か、測れていない）試合の名前。下の 2 本とも、この関数の返した名前を見る
const notReached = (rows) => rows.filter((r) => r.state !== "割らない").map((r) => r.id);
// 一覧と合わない所の文（空なら合格）
const closeProblems = (rows, list) => {
  const names = notReached(rows), bad = [];
  for (const r of rows) {
    const listed = Object.hasOwn(list, r.id), short = names.includes(r.id);
    if (r.state === "測れていない") {
      bad.push(`${r.id}: 測れていない（見た組 ${r.n}・数でない距離 ${r.bad}・確かめられなかった時刻 ${r.unsure.length}${r.unsure.length ? ` = ${r.unsure.join("・")} 秒（#223）` : ""}）。一覧には足さない`);
    } else if (short && !listed) {
      bad.push(`${r.id}: 0.25m を割る（${r.t} 秒で ${r.min?.toFixed(4)}m。見つけた時刻の値で、試合の最小ではない）。`
        + "足した試合なら、docs/MATCH_PACKS.md の「5. テスト」の順で見直し、rpdx/test/realism.test.mjs の CLOSE_PAIRS に、次の「貼る行」を貼る"
        + `／前から在る試合なら足さず、動きを見直す。貼る行 → "${r.id}": ${r.t},`);
    } else if (!short && listed) {
      bad.push(`${r.id}: 0.25m を割らなくなった。一覧・todo の印・要件 PHY-05 の 3 つを直す（todo の印と要件は、収録した全試合が届いたときだけ）。`
        + "動きを間隔のために直したのでなければ、抽選で消えただけのことが在る。一覧から外す前に、種を替えた値を見る（#221）");
    }
  }
  for (const id of Object.keys(list)) if (!rows.some((r) => r.id === id)) bad.push(`${id}: 見ていない試合が、一覧に在る`);
  return bad;
};

let closeMemo = null;                                                               // 下の 2 本で同じ計算を使う
const closeRows = () => (closeMemo ??= Object.values(MATCHES).map((m) => {
  const id = m.meta.id;
  return { id, ...judge(E.playedRange(m), pairsOf(m), () => E.clearCaches(), Object.hasOwn(CLOSE_PAIRS, id) ? [CLOSE_PAIRS[id]] : []) };
}));

// 上の判定が働いているかを、作り物で見る（答えは手で数えた）
const checkCloseJudge = () => {
  /* 作り物の選手と試合 */
  const P = (team, no, x, y, o = {}) => ({ team, no, x, y, role: "CM", onPitch: true, entering: 0, ...o });
  const squad = (o = {}) => [
    P("A", 1, 0, 0.1, { role: "GK" }), P("A", 2, 0, 0), P("A", 3, o.gap ?? 0.4, 0), P("A", 4, 20, 0), P("A", 5, 30, 30, { onPitch: false }),
    P("B", 1, 20.1, 0, { role: "GK" }), P("B", 2, 20, 0.3), P("B", 4, o.nan ? NaN : 30, 30), P("B", 5, 30, 30, { entering: 0.5 }),
  ];
  const A4 = (mode) => ({ team: "A", no: 4, mode });
  // 作り物の試合: 100〜1000 秒・得点 200 秒・交代 A 300 秒と B 400 秒・退場 A 500 秒と B 600 秒（700 秒の警告は除かない）
  const calls = [];
  const fake = (state) => pairsOf({ meta: { id: "m" }, events: [{ type: "goal", t: 200 }, { type: "yellow", t: 700 }] }, {
    actualScenario: () => ({ subs: { A: [{ t: 300 }], B: [{ t: 400 }] } }), playedRange: () => ({ t0: 100, t1: 1000 }), teamKeys: () => ["A", "B"],
    outagesOf: (m, sc, team) => [{ t: team === "A" ? 500 : 600 }], stateAt: (m, sc, t) => { calls.push(t); return state(t); },
  });

  /* 時刻の端: ちょうどと、0.5 秒あと（か前） */
  const far = fake(() => ({ players: squad({ gap: 3 }), carrier: A4("hold") }));
  for (const t of [130, 199.5, 245.5, 299.5, 346.5, 446.5, 546.5, 646.5, 700, 999.5]) assert.ok(far(t), `${t} 秒は見る`);
  calls.length = 0;
  for (const t of [100, 129.5, 200, 245, 300, 346, 400, 446, 500, 546, 600, 646, 1000, 1000.5]) assert.equal(far(t), null, `${t} 秒は除く`);
  assert.deepEqual(calls, [], "除く時刻では、位置を計算しない");

  /* 組: 除く組は入らず、除いてはいけない組は入る */
  const pairs = (carrier, o) => fake(() => ({ players: squad(o), carrier }))(150);
  assert.deepEqual(pairs(A4("hold")), { n: 6, min: 0.4, n05: 1, bad: 0 }, "持つ選手・GK・入場の途中・ピッチの外の組は入らず、同じチームの 2 人と、相手の同じ番号の選手は入る");
  assert.deepEqual(pairs(A4("flight")), { n: 10, min: 0.3, n05: 2, bad: 0 }, "パスが飛ぶ間は、受け手の組も入る");
  assert.deepEqual(pairs(null), { n: 10, min: 0.3, n05: 2, bad: 0 }, "持つ選手が居ない");
  assert.deepEqual(pairs(A4("hold"), { nan: true }), { n: 6, min: 0.4, n05: 1, bad: 3 }, "数でない距離を数える");

  /* 刻み: 1,800 個 − 始まり 60 − 得点 91 − 交代と退場 93 × 4 = 1,277 個 */
  calls.length = 0;                                                                 // 組で見た 4 回を、下の数に入れない
  const many = (look) => (t) => { const r = look(t); return r && { ...r, n: ENOUGH }; };   // 組の数だけを足りる形にする
  const R = { t0: 100, t1: 1000 }, none = () => {};
  const whole = judge(R, many(far), none);
  assert.deepEqual([whole.state, whole.seen, calls.length], ["割らない", 1277, 1277], "見た時刻の数");

  /* 見本: 使えない見本の時刻だけが近い → 使わずに終わりまで見る */
  const nearAt = (h, o = {}) => many(fake((t) => ({ players: squad(Object.is(t, h) || Math.abs(t - h) < 0.001 ? { gap: 0.1, ...o } : { gap: 3 }), carrier: A4("hold") })));
  for (const [h, why] of [[NaN, "数でない"], [110, "始まりから 30 秒より前"], [1000, "終わりちょうど"], [1000.5, "終わりのあと"], [800.25, "刻みに乗らない"], [220, "除く時刻"]]) {
    const r = judge(R, nearAt(h), none, [h]);
    assert.deepEqual([r.state, r.seen, r.hint], ["割らない", 1277, `見本が使えない（${h} 秒）`], `見本: ${why}`);
  }
  const good = judge(R, nearAt(800), none, [800]), old = judge(R, nearAt(800), none, [150]);
  assert.deepEqual([good.state, good.t, good.min, good.seen, good.hint], ["割る", 800, 0.1, 0, ""], "使える見本なら、その時刻だけを見る");
  assert.deepEqual([old.state, old.t, old.hint], ["割る", 800, "見本の時刻では割らない（150 秒）"], "見本がはずれても、続きを見て見つける");

  /* 数でない距離: 近い組が在っても「測れていない」 */
  for (const hints of [[], [800]]) {
    const r = judge(R, nearAt(800, { nan: true }), none, hints);
    assert.deepEqual([r.state, r.bad > 0], ["測れていない", true], `0.1m の組と、数でない組（見本 ${hints.length}）`);
  }

  /* 線・組の不足・確かめ */
  const S = { t0: 0, t1: 100 }, sees = (min, n = ENOUGH, bad = 0) => ({ n, min, n05: 0, bad }), by = (f) => judge(S, (t) => sees(f(t)), none);
  assert.equal(by(() => 0.25).state, "割らない", "ちょうど 0.25m");
  assert.equal(judge(S, () => sees(0.25), none, [50]).state, "割らない", "ちょうど 0.25m（見本の時刻でも）");
  assert.equal(by(() => 0.2499).state, "割る", "0.2499m");
  assert.equal(by((t) => (t >= 100 ? 0.1 : 3)).state, "割らない", "終わりちょうどは見ない");
  assert.equal(judge(S, () => sees(3, ENOUGH / 200), none).state, "割らない", "組が、ちょうど足りる");
  assert.equal(judge(S, () => sees(3, ENOUGH / 200 - 1), none).state, "測れていない", "組が足りない");
  assert.equal(judge(S, (t) => sees(3, ENOUGH, t === 50 ? 1 : 0), none).state, "測れていない", "近い組が無くても、数でない距離が 1 つ在る");
  const around = (t, at) => Math.abs(t - at) < 0.001;
  const real = by((t) => (around(t, 50) ? 0.1 : 3)), edge = by((t) => (t === 50 ? 0.1 : 3)), both = by((t) => (t === 50 || around(t, 60) ? 0.1 : 3));
  assert.deepEqual([real.state, real.t, real.unsure], ["割る", 50, []], "その時刻も、0.0001 秒あとも近い");
  assert.deepEqual([edge.state, edge.unsure], ["測れていない", [50]], "0.0001 秒あとは遠い");
  assert.deepEqual([both.state, both.t, both.unsure], ["割る", 60, [50]], "確かめられない時刻のあとに、本当に割る時刻が在る");
  const hinted = judge(S, (t) => sees(t === 50 ? 0.1 : 3), none, [50]);
  assert.deepEqual([hinted.state, hinted.unsure], ["測れていない", [50]], "見本が確かめられない時刻でも、同じ");
  assert.equal(judge(S, (t) => sees(around(t, 50) ? 0.1 : 3, ENOUGH, t > 50 && t < 50.4 ? 1 : 0), none).state, "測れていない", "0.0001 秒あとだけに、数でない距離が在る");
  // 控え: 消してから 3 回目より後に見ると近く見える作り物（消せば遠い）／始めから控えが残っている作り物
  let since = 0, dirty = true;
  const stale = judge(S, (t) => sees(++since > 2 && around(t, 50) ? 0.1 : 3), () => { since = 0; });
  assert.deepEqual([stale.state, stale.unsure], ["測れていない", [50]], "控えを消すと遠い");
  assert.equal(judge(S, () => sees(dirty ? 0.1 : 3), () => { dirty = false; }).state, "割らない", "前に見た物の控えは、見る前に消す");

  /* 選ぶ関数・一覧・落ちた文 */
  const rows = [{ id: "a", state: "割る", t: 50, min: 0.1 }, { id: "b", state: "割らない" }, { id: "c", state: "測れていない", n: 7, bad: 1, unsure: [50, 60] }];
  assert.deepEqual(notReached(rows), ["a", "c"], "届いていない名前");
  assert.deepEqual(closeProblems(rows.slice(0, 2), { a: 50 }), [], "一覧と同じ");
  const says = (list, words) => { const got = closeProblems(rows, list); assert.equal(got.length, words.length, `文が ${words.length} つのはず（${words.flat().join("・")}）。出た文: ${got.join("／")}`); words.forEach((w, i) => w.forEach((x) => assert.ok(got[i].includes(x), `${got[i]} に「${x}」`))); return got; };
  const unsure = ["c: 測れていない", "見た組 7・数でない距離 1・確かめられなかった時刻 2 = 50・60 秒（#223）", "一覧には足さない"];
  says({}, [["a: 0.25m を割る（50 秒で 0.1000m", "試合の最小ではない", "docs/MATCH_PACKS.md の「5. テスト」", "rpdx/test/realism.test.mjs の CLOSE_PAIRS", "前から在る試合なら足さず", '貼る行 → "a": 50,'], unsure]);
  const got = says({ a: 50, b: 60, c: 70, d: 80 }, [["b: 0.25m を割らなくなった", "一覧・todo の印・要件 PHY-05 の 3 つを直す", "種を替えた値を見る"], unsure, ["d: 見ていない試合が、一覧に在る"]]);
  assert.ok(got.every((x) => !x.includes("貼る行")), "足してはいけないときは、貼る行を出さない");
};

test("#239 間隔: 0.5 秒刻みで 0.25m を割る試合が、いま届いていない試合の一覧と同じ", (ctx) => {
  const rows = closeRows();
  for (const r of rows) {
    ctx.diagnostic(`間隔 ${r.id}: ${r.state}${r.state === "割る" ? `（${r.t} 秒で ${r.min.toFixed(4)}m。見つけた時刻の値）` : ""}・見本のほかに見た時刻 ${r.seen}・確かめられなかった時刻 ${r.unsure.length}${r.unsure.length ? `（${r.unsure.join("・")} 秒）` : ""}`
      + (r.hint ? `／★ ${r.hint}${r.state === "割る" ? `。CLOSE_PAIRS の時刻を直す → "${r.id}": ${r.t},` : ""}` : ""));
  }
  checkCloseJudge();
  assert.deepEqual(closeProblems(rows, CLOSE_PAIRS), []);
});

test("#239 満たしたとき（間隔）: 収録した全試合で、0.5 秒刻みの最小の間隔が 0.25m 以上", { todo: "直るまで落ちるのが予定どおり（#178）" }, () => {
  assert.deepEqual(notReached(closeRows()), []);
});

test("#28 separation: 決定論・変位上限0.8m・遠いペアには作用しない", () => {
  const m = MATCH, sc = E.actualScenario(m);
  for (const t of [700, 2500, 4600]) {
    const a = E.stateAt(m, sc, t).players.map(p => [p.no, p.team, p.x, p.y]);
    E.clearCaches();
    const b = E.stateAt(m, sc, t).players.map(p => [p.no, p.team, p.x, p.y]);
    assert.deepEqual(a, b, `決定論 @${t}`);
  }
});

/* ================= #30 意図的オフボールラン（オーバーラップ / 裏抜け） ================= */

test("#30 runs: 攻勢×ボールサイドで FB/WB が押し上がる（オーバーラップの非対称性）", () => {
  let onDepth = 0, onN = 0, offDepth = 0, offN = 0;
  for (const m of Object.values(MATCHES)) {
    const sc = E.actualScenario(m), range = E.playedRange(m);
    for (let t = range.t0 + 60; t < range.t1; t += 9) {
      const st = E.stateAt(m, sc, t);
      const bs = E.ballSlowAt(m, t);
      for (const team of E.teamKeys(m)) {
        const dir = m.dir[team][st.half === 1 ? "h1" : "h2"];
        const P = E.possessionAt(m, t) * E.attackSign(m, team);
        const prog = (dir * bs.x + 52.5) / 105;
        if (P < 0.15 || prog < 0.62) continue;            // 攻勢×前進局面のみ
        const fbs = st.players.filter(p => p.onPitch && p.team === team && (p.role === "FB" || p.role === "WB"));
        for (const p of fbs) {
          const sameSide = (p.y * bs.y) > 0 && Math.abs(bs.y) > 8;
          const depth = dir * p.x;
          if (sameSide) { onDepth += depth; onN++; } else { offDepth += depth; offN++; }
        }
      }
    }
  }
  assert.ok(onN > 30 && offN > 30, `サンプル on=${onN} off=${offN}`);
  assert.ok(onDepth / onN > offDepth / offN + 1.0,
    `ボールサイドFB深度 ${(onDepth / onN).toFixed(1)}m > 逆サイド ${(offDepth / offN).toFixed(1)}m +1m`);
});

test("#30 runs: 攻勢時に前線がオフサイド境界へ近づく（裏抜けの脅威）・境界は破らない", () => {
  for (const m of Object.values(MATCHES)) {
    const sc = E.actualScenario(m), range = E.playedRange(m);
    const gapAtk = [], gapDef = [];
    for (let t = range.t0 + 60; t < range.t1; t += 9) {
      const st = E.stateAt(m, sc, t);
      const bs = E.ballSlowAt(m, t);
      for (const team of E.teamKeys(m)) {
        const dir = m.dir[team][st.half === 1 ? "h1" : "h2"];
        const P = E.possessionAt(m, t) * E.attackSign(m, team);
        const prog = (dir * bs.x + 52.5) / 105;
        const off = E.offsideLineAt(m, sc, team, t);
        const fwds = st.players.filter(p => p.onPitch && p.team === team && ["ST", "W"].includes(p.role));
        if (!fwds.length) continue;
        const maxDepth = Math.max(...fwds.map(p => dir * p.x));
        const gap = off.offsideDepth - maxDepth;          // 小さいほど境界に近い
        if (P > 0.15 && prog > 0.6) gapAtk.push(gap);
        else if (P < -0.15) gapDef.push(gap);
      }
    }
    const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
    assert.ok(gapAtk.length > 20 && gapDef.length > 20, `${m.meta.id} サンプル atk=${gapAtk.length} def=${gapDef.length}`);
    assert.ok(mean(gapAtk) < mean(gapDef),
      `${m.meta.id} 攻勢時ギャップ ${mean(gapAtk).toFixed(1)}m < 守勢時 ${mean(gapDef).toFixed(1)}m`);
  }
});

/* ================= #44 スタミナ→行動フィードバック ================= */

test("#44 fatigue: フル出場選手の平均速度が終盤に低下（8〜45%・全チーム）", () => {
  for (const m of Object.values(MATCHES)) {
    const sc = E.actualScenario(m), range = E.playedRange(m);
    for (const team of E.teamKeys(m)) {
      const full = [];
      for (const p of m.teams[team].squad) {
        const pr = E.presenceOf(m, sc, team, p.no);
        if (pr && pr.from <= range.t0 + 1 && pr.to >= range.t1 - 1 && p.pos !== "GK") full.push(p.no);
      }
      assert.ok(full.length >= 3, `${m.meta.id} ${team} フル出場 ${full.length}人`);
      let e = 0, eN = 0, l = 0, lN = 0;
      for (const no of full) {
        for (let t = range.t0 + 120; t < range.t0 + 1000; t += 20) { e += E.speedKmh(m, sc, team, no, t); eN++; }
        for (let t = range.t1 - 1000; t < range.t1 - 30; t += 20) { l += E.speedKmh(m, sc, team, no, t); lN++; }
      }
      const decline = 1 - (l / lN) / (e / eN);
      assert.ok(decline > 0.08 && decline < 0.45,
        `${m.meta.id} ${team} 終盤速度低下率 ${(decline * 100).toFixed(1)}%（疲労→行動FB）`);
    }
  }
});

test("#44 fatigue: 疲労は presence 起点 — 途中出場選手は入場直後フレッシュ（低疲労）", () => {
  const m = MATCH, sc = E.actualScenario(m);
  // 66' マルティネッリ(BRA22) 投入: 入場5分後の疲労 < フル出場カゼミーロ(BRA5)の同時刻疲労
  const t = m.time.h2.start + (66 - 45) * 60 + 300;
  const fSub = E.fatigueOf(m, sc, "BRA", 22, t);
  const fFull = E.fatigueOf(m, sc, "BRA", 8, t);   // B.ギマランイス（フル出場）
  assert.ok(fSub < fFull * 0.45, `sub ${fSub.toFixed(3)} << full ${fFull.toFixed(3)}`);
});
