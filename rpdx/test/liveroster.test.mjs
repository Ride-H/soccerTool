// #268 ライブ中に ✎ で直した名前・背番号・ポジションが、次の出来事のあとも残ること。
// 前半 = 部品（live.mjs・generic.mjs）。後半 = 画面（uibench.mjs の台で、ui.mjs をそのまま動かす。Date.now は、ずっと偽の時計）。
// 名簿は 2 つで見る: 先発（xi）の在る物（ひな形か自作の試合を開いた形から始めたライブ）と、無い物（収録の試合から始めたライブ）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { RPDX } from "./load.mjs";
import { L, G, E, SCN, UI, LIVE_LS, boot, col, ARG, customCfg, custom, recorded, pickTeam, choose, who } from "./uibench.mjs";

const A = "TMA", B = "TMB";
const copy = (x) => JSON.parse(JSON.stringify(x));
const LISTS = { "先発の在る名簿": () => {
  const c = JSON.parse(SCN.serializeBundle(G.templateMatch(), E.actualScenario(G.templateMatch()), null)).customMatch;
  c.home.captainOrder = [9, 10];   // 主将の順も在る形
  return c;
}, "先発の無い名簿": () => G.template() };
const man = (m, team, no) => m.teams[team].squad.find((p) => p.no === no);
const rows = (cfg, side) => cfg[side].squad;
// 直して、通ったことを見て、新しい記録を返す
const fix = (s, team, no, patch) => { const r = L.editRoster(s, team, no, patch); assert.equal(r.ok, true, r.error); return r.session; };
const goal = (s, t, more = {}) => L.withEvent(s, { t, type: "goal", team: A, ...more });
const freeze = (x) => { if (x && typeof x === "object" && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(freeze); } return x; };
// 選手の位置（出ている人だけ）
const spots = (m, times) => times.map((t) => E.stateAt(m, E.actualScenario(m), t).players.filter((p) => p.onPitch).map((p) => [p.team, p.x, p.y]));

/* ------------------------------ 部品 ------------------------------ */
for (const [what, list] of Object.entries(LISTS)) {
  test(`#268 名簿の直し: 名前は、得点・シュート・交代・PK・取り消し・アディショナルタイム・延長のあとも残る（${what}）`, () => {
    let s = fix(L.create(list()), A, 9, { name: "山田" });
    const seen = (label) => { const m = L.matchOf(s); assert.equal(man(m, A, 9).ja, "山田", label); assert.ok(!JSON.stringify(m.teams).includes("プレイヤーA9"), `${label}: 始めの名前が 0`); };
    seen("直したすぐ");
    for (const [label, go] of [["得点", (x) => goal(x, 300)], ["シュート", (x) => L.withEvent(x, { t: 400, type: "shot", team: B })], ["交代", (x) => L.withSub(x, { t: 500, team: A, out: 8, in: 14 })],
      ["PK", (x) => L.withPenalty(x, { t: 600, team: A, kicker: 9, scored: true })], ["取り消し", (x) => L.undo(x)], ["アディショナルタイム", (x) => L.withCfg(x, { ...x.cfg, added2: 7 })], ["延長", (x) => L.withExtra(x, true)]]) { s = go(s); seen(label); }
  });

  test(`#268 名簿の直し: 先発・GK・控えの背番号と、GK への変更のあとも、次の出来事が入り、保存して「続きから」で同じ試合（${what}）`, () => {
    for (const [label, no, patch] of [["控えの番号", 9, { no: 99 }], ["GK の番号", 1, { no: 31 }], ["先発の番号と名前", 18, { no: 77, name: "鈴木" }], ["控えの選手を GK に", 4, { pos: "GK" }]]) {
      const s = goal(fix(L.create(list()), A, no, patch), 600), m = L.matchOf(s), to = patch.no ?? no;
      const p = man(m, A, to);
      assert.ok(p, `${label}: 新しい番号で居る`);
      if (patch.name) assert.equal(p.ja, patch.name, label);
      if (patch.pos) assert.deepEqual([p.pos, m.teams[A].phases[0].assign.GK, m.teams[A].squad.filter((q) => q.pos === "GK").length], ["GK", no, 1], label);
      const doc = JSON.parse(SCN.serializeBundle(m, E.actualScenario(m), null, { live: s }));
      assert.equal(RPDX.inputs.bundle(doc).ok, true, `${label}: 形の確かめを通る`);
      const back = SCN.parseBundle(G.createMatch(doc.customMatch), doc);
      assert.ok(back.live, `${label}: ${back.error}`);
      assert.equal(L.matchOf(back.live).meta.id, m.meta.id, `${label}: 戻しても同じ試合`);
    }
  });

  test(`#268 名簿の直し: 名前とポジションを直しても、位置・能力値・先発は 1 つも変わらない（${what}）`, () => {
    const s = goal(L.create(list()), 600), m0 = L.matchOf(s), times = [30, 590, 640, 1500], p0 = spots(m0, times);
    // 9 番は控え、18 番と相手の 8 番は先発
    assert.deepEqual([[A, 9], [A, 18], [B, 8]].map(([team, no]) => Object.values(m0.teams[team].phases[0].assign).includes(no)), [false, true, true]);
    for (const [label, team, no, patch] of [["控えの名前", A, 9, { name: "山田" }], ["先発の名前", A, 18, { name: "鈴木" }], ["ポジション", B, 8, { pos: "DF" }]]) {
      const s1 = fix(s, team, no, patch), m1 = L.matchOf(s1);
      assert.deepEqual(m1.teams[team].squad.map((p) => p.attrs), m0.teams[team].squad.map((p) => p.attrs), `${label}: 能力値`);
      assert.deepEqual([m1.teams[team].phases, m1.teams[team].captainOrder], [m0.teams[team].phases, m0.teams[team].captainOrder], `${label}: 先発・主将`);
      assert.deepEqual(spots(m1, times), p0, `${label}: 位置`);
      const side = team === A ? "home" : "away", other = team === A ? "away" : "home";
      assert.deepEqual([s1.cfg.seed, s1.cfg[other], "seed" in s1.cfg], [s.cfg.seed, s.cfg[other], "seed" in s.cfg], `${label}: 種と相手のチームには触らない`);
      assert.deepEqual(rows(s1.cfg, side).map((p) => Object.keys(p.attrs).length), rows(s.cfg, side).map(() => 6), `${label}: 能力値を 6 つとも書く`);
    }
  });

  test(`#268 名簿の直し: その場で直した試合と、記録から作り直した試合が同じ。前の記録は 1 字も変わらない（${what}）`, () => {
    // 記録 = アシストの付いた得点・自分のチームの PK・交代
    const s = L.withSub(L.withPenalty(goal(L.create(list()), 600, { no: 9, assist: 10 }), { t: 900, team: A, kicker: 9, scored: true }), { t: 1200, team: A, out: 9, in: 14 });
    const before = JSON.stringify(s), part = (m) => copy({ teams: m.teams, events: m.events, subsActual: m.subsActual, stats: m.stats, score: m.meta.score });
    for (const [label, no, patch] of [["名前", 9, { name: "山田" }], ["ポジション", 9, { pos: "FW" }], ["GK の交換", 4, { pos: "GK" }], ["得点した人の背番号", 9, { no: 99 }], ["アシストした人の背番号", 10, { no: 88 }], ["GK の背番号", 1, { no: 31 }]]) {
      const live = L.matchOf(s), r = L.editRoster(s, A, no, patch), kept = JSON.stringify(r.session);
      assert.equal(G.editEntry(live, A, no, patch).ok, true, label);
      const made = L.matchOf(r.session);
      // GK の交換では先発が替わる。チームの強さの目安（スタッツの表の 2 行）は、その場の直しでは出し直さず、次に作り直すときに合う（ライブの外の ✎ と同じ）
      const [now, then] = [part(live), part(made)];
      if (label === "GK の交換") { delete now.stats; delete then.stats; }
      assert.deepEqual(now, then, label);
      assert.deepEqual(spots(live, [640, 1300]), spots(made, [640, 1300]), `${label}: 位置`);
      assert.equal(JSON.stringify(s), before, `${label}: 前の記録`);
      // 作り直した試合をその場で直しても、記録には触らない
      assert.equal(G.editEntry(made, A, 3, { no: 66, name: "別の人" }).ok, true, label);
      assert.equal(JSON.stringify(r.session), kept, `${label}: 直したあとの記録`);
    }
  });
}

test("#268 記録を替える部品は、もらった記録を書き替えない。中身が変わったら別の物体を返す", () => {
  const base = L.withPkOrder(L.withPk(L.withPenalty(L.withSub(goal(L.withClock(L.create(LISTS["先発の在る名簿"]()), "start", 1000), 600, { no: 9 }), { t: 700, team: A, out: 9, in: 14 }), { t: 800, team: B, kicker: 9, gk: 1, scored: true }), { team: A, kicker: 9, gk: 1, cell: 4, scored: true }), A, [9]);
  // 凍らせた記録と、凍らせない記録の両方で見る（製品の側は、凍った物への代入を、例外にせず黙って捨てる）
  for (const [name, s0, hold] of [["延長なし", base, freeze], ["延長あり", L.withExtra(base, true), freeze], ["延長なし", base, (x) => x]]) {
    const s = hold(copy(s0)), text = JSON.stringify(s), m = L.matchOf(s);
    for (const [label, go] of Object.entries({
      start: () => L.withClock(s, "start", 5000), pause: () => L.withClock(s, "pause", 5000), resume: () => L.withClock(s, "resume", 5000), sync: () => L.withClock(s, "sync", 5000, 1500),
      withEvent: () => goal(s, 900), withSub: () => L.withSub(s, { t: 900, team: B, out: 9, in: 14 }), undo: () => L.undo(s), withPenalty: () => L.withPenalty(s, { t: 900, team: A, scored: false }),
      withPk: () => L.withPk(s, { team: B, cell: 0, scored: false }), undoPk: () => L.undoPk(s), withPkOrder: () => L.withPkOrder(s, A, [9, 10]), "順番を空に": () => L.withPkOrder(s, A, []),
      withCfg: () => L.withCfg(s, { ...s.cfg, added2: 8 }), withExtra: () => L.withExtra(s, name === "延長なし"), startSecondHalf: () => L.startSecondHalf(s, m, 5000),
      "editRoster（名前）": () => fix(s, A, 9, { name: "山田" }), "editRoster（番号）": () => fix(s, A, 9, { no: 99 }), "editRoster（相手の GK）": () => fix(s, B, 1, { no: 31 }),
    })) {
      const out = go();
      assert.equal(JSON.stringify(s), text, `${name}・${label}: もらった記録`);
      if (JSON.stringify(out) !== text) assert.notEqual(out, s, `${name}・${label}: 別の物体`);
    }
  }
});

test("#268 背番号の直し: 入れてある記録の番号も、同じ選手に付いたまま替わる。相手チームの同じ番号は動かない", () => {
  let s = L.create(G.template());
  s = goal(s, 100, { no: 9, assist: 10 }); s = goal(s, 200, { no: 10, assist: 9 }); s = L.withEvent(s, { t: 300, type: "goal", team: B, no: 9, assist: 1 });
  s = L.withPenalty(s, { t: 400, team: A, kicker: 9, gk: 1, scored: true }); s = L.withPenalty(s, { t: 500, team: B, kicker: 9, gk: 1, scored: false });
  s = L.withSub(s, { t: 600, team: A, out: 9, in: 14 }); s = L.withSub(s, { t: 700, team: B, out: 9, in: 14 });
  s = L.withPk(s, { team: A, kicker: 9, gk: 1, cell: 4, scored: true }); s = L.withPk(s, { team: B, kicker: 9, gk: 1, cell: 4, scored: true });
  s = L.withPkOrder(L.withPkOrder(s, A, [9, 10, 1]), B, [9, 1]);
  const view = (x) => ({ ev: x.events.map((e) => [e.team, e.no ?? e.kicker, e.assist ?? e.gk]), sub: x.subs.map((q) => [q.team, q.out, q.in]), pk: x.pk.map((k) => [k.team, k.kicker, k.gk]), order: x.pkOrder });
  const base = view(s);
  const run = (team, no, to) => { const r = L.editRoster(s, team, no, { no: to }); assert.deepEqual([r.ok, r.newNo], [true, to]); return [view(r.session), r.n]; };
  assert.deepEqual(run(A, 9, 99), [{ ev: [[A, 99, 10], [A, 10, 99], [B, 9, 1], [A, 99, 1], [B, 9, 1]], sub: [[A, 99, 14], [B, 9, 14]], pk: [[A, 99, 1], [B, 9, 1]], order: { [A]: [99, 10, 1], [B]: [9, 1] } }, 5], "蹴る側の 9 番");
  assert.deepEqual(run(A, 1, 31), [{ ...base, ev: [[A, 9, 10], [A, 10, 9], [B, 9, 1], [A, 9, 1], [B, 9, 31]], pk: [[A, 9, 1], [B, 9, 31]], order: { [A]: [9, 10, 31], [B]: [9, 1] } }, 2], "ホームの GK は、相手の PK の gk");
  assert.deepEqual(run(B, 1, 31), [{ ...base, ev: [[A, 9, 10], [A, 10, 9], [B, 9, 31], [A, 9, 31], [B, 9, 1]], pk: [[A, 9, 31], [B, 9, 1]], order: { [A]: [9, 10, 1], [B]: [9, 31] } }, 3], "アウェーの GK");
  assert.deepEqual(run(B, 14, 15 + 60), [{ ...base, sub: [[A, 9, 14], [B, 9, 75]] }, 1], "入った選手");
  const r = L.editRoster(s, A, 9, { name: "山田" });
  assert.deepEqual([view(r.session), r.n, r.newNo], [base, 0, 9], "名前だけなら、番号は動かない");
  const bad = L.editRoster(s, A, 9, { no: 10 });
  assert.deepEqual([bad.ok, bad.error, bad.session], [false, "背番号が重複しています", undefined], "断るときは、訳だけを返す");
});

test("#268 名簿の直し: 延長のある試合の、終わりを過ぎて止まった時計を、合わせ直さない", () => {
  const s0 = L.withExtra(L.create(LISTS["先発の在る名簿"]()), true), end = G.timeOf(s0.cfg).h2.end;
  const s = L.withClock(L.withClock(s0, "start", 0), "pause", (end + 90) * 1000);
  assert.ok(L.tAt(s, 1e12) > end, "後半の終わりを過ぎて止まっている");
  for (const patch of [{ name: "山田" }, { no: 99 }]) assert.equal(JSON.stringify(fix(s, A, 9, patch).clock), JSON.stringify(s.clock));
});

test("#268 蹴る順番: 空の順番を空にするときは、同じ記録をそのまま返す", () => {
  const s = L.create(G.template()), one = L.withPkOrder(s, A, [9]), none = L.withPkOrder(one, A, []);
  assert.ok(L.withPkOrder(s, A, []) === s && L.withPkOrder(one, B, []) === one && L.withPkOrder(none, A, []) === none, "空 → 空");
  assert.ok(none !== one && none.pkOrder[A].length === 0 && L.withPkOrder(none, A, [9]) !== none, "変わるときは、別の物体");
  assert.throws(() => L.withPkOrder(s, "", []), /team が必要/); assert.throws(() => L.withPkOrder(s, A, null), /配列/);
});

/* ------------------------------ 画面 ------------------------------ */
const LONG = "端末に前のライブの記録が在るので、この直しは「▶ 開始」か最初の入力のときに保存します（そのとき、前の記録は上書きされます）。その前に「✕ 終了」で閉じるか、「続きから」を押すと、この直しは残りません";
const SHORT = "この直しも未保存です（開始か入力で、前の記録は上書きされます）", WARN = "⚠ 端末には、まだ保存できていません", BAR = "⚠ 端末に保存できていません";
const NOPE = "。✎ の直しは、保存していません", HELD = "。保存されていたデータは、端末に残っています。ライブを開くと選べます";
const HOLD = "⚠ 先にライブの帯で、保存されていたデータの扱いを選んでください", DUP = "背番号が重複しています";
const DROP = (n) => `${n}の名簿の直しは、保存せずに閉じました`, NAMED = (n) => `名前を「${n}」に直しました`;
// 名簿の i 番目のチームの、no 番の ✎ を開く
const pen = (b, i, no) => { b.press(b.all("#rosterTabs button")[i]); b.press(b.$(`#plist [data-no="${no}"] .redit`)); return b; };
const write = (b, { no, name, pos } = {}) => { if (no != null) b.$("#redNum").value = no; if (name != null) b.$("#redName").value = name; if (pos != null) b.$("#redPos").value = pos; return b; };
// ✎ で直して ✓。返す物 = 帯の文・画面の下の文・種類
const mend = (b, i, no, v) => { write(pen(b, i, no), v).press("#redSave"); const t = b.toasts(); return [b.log(), t, b.kinds]; };
const told = (text, kind) => [text, [text], [kind]];
const opened = (src, o = {}) => { const b = (o.from ?? boot)(src, o); b.press("#btnLive"); b.toasts(); return b; };
const begun = (src, o) => { const b = opened(src, o); b.press("#liveStart"); b.wait(60); return b; };
const session = (b) => b.p.liveState.session;
const cfgMan = (b, no, side = "home") => rows(session(b).cfg, side).find((p) => p.no === no);
const inStore = (b) => (b.saved() ? JSON.parse(b.saved()).live : null);
const storeMan = (b, no) => { const s = inStore(b); return s ? rows(s.cfg, "home").find((p) => p.no === no) : undefined; };
const listed = (b, no) => b.$(`#plist [data-no="${no}"] .pname`)?.textContent;
const older = (() => { let text = null; return (src) => (text ??= (() => { const b = begun(src); b.goal(1); b.press("#liveExit"); return b.saved(); })()); })();   // 前のライブの保存
const withOld = (src) => new Map([[LIVE_LS, older(src)]]);
const FROM = { ひな形から: boot, 収録から: recorded };

const CHECKS = {
  // 5・1・1c 次の出来事・閉じて「続きから」のあとも残る
  stay(src) {
    const K = col();
    for (const [what, from] of Object.entries(FROM)) for (const [label, no, v] of [["控えの名前", 9, { name: "山田" }], ["控えの番号", 9, { no: "99" }], ["GK の番号", 1, { no: "31" }], ["先発の番号と名前", 18, { no: "77", name: "鈴木" }], ["GK への変更", 4, { pos: "GK" }]]) {
      const b = begun(src, { from }), to = +(v.no ?? no), on = (when) => {
        const p = man(b.App.match, A, to), tab = b.all("#rosterTabs button")[0]; b.press(tab);
        K.eq([p?.ja, p?.pos], [v.name ?? `プレイヤーA${no}`, v.pos ?? p?.pos], `${what}・${label}・${when}: 試合`); K.ok(listed(b, to)?.startsWith(v.name ?? `プレイヤーA${no}`), `${what}・${label}・${when}: 名簿の字 ${listed(b, to)}`);
        if (v.no) K.eq(man(b.App.match, A, no)?.no, undefined, `${what}・${label}・${when}: 前の番号`);
      };
      mend(b, 0, no, v); on("直したすぐ");
      let err = null; try { b.goal(1); } catch (e) { err = e.message; }
      K.eq(err, null, `${what}・${label}: 次の得点が入る`); if (err) continue;
      on("得点"); b.press("#liveUndo"); on("取り消し"); b.goal(0);
      if (label === "控えの名前") {
        b.event(0, "🔁 交代"); b.press(b.all("#liveSubPick button").find((x) => x.textContent === "8")); b.press(b.all("#liveSubPick .live-nums")[1].children[0]); on("交代");
        b.press("#livePk"); b.press('#pkKind [data-pkkind="match"]'); b.press("#pkGrid .cell"); b.press("#pkOk"); on("PK"); b.press("#pkUndo"); on("PK取消"); b.press("#livePk");
        b.press("#liveAt"); b.press(b.all('#liveSubPick [aria-label="後半のアディショナルタイムを増やす"]')[0]); on("アディショナルタイム");
      }
      b.press("#liveExit"); b.toasts(); b.press("#btnLive"); b.press("#liveResume"); K.ok(b.log().startsWith("前回の続きから復帰しました"), `${what}・${label}: 続きから: ${b.log()}`); on("続きから");
    }
    return K.bad;
  },
  // 5 直しても、名簿の札・選んだ選手・帯の時計はそのまま。小さい欄は閉じ、PK の一覧の番号が替わる
  around(src) {
    const K = col(), b = begun(src); pickTeam(b, 0); b.press("#livePk"); b.press('#pkKind [data-pkkind="match"]'); b.press("#liveSync"); K.ok(b.shown("#liveSubPick"), "小さい欄が開いている");
    b.press(b.all("#rosterTabs button")[0]); b.p.selectPlayer(A, 9); const m = b.App.match, clock = JSON.stringify(session(b).clock);
    mend(b, 0, 9, { no: "99", name: "山田" });
    K.eq([b.App.rosterTab, b.App.selected, b.App.match === m, JSON.stringify(session(b).clock) === clock], [A, { team: A, no: 99 }, true, true], "名簿の札・選んだ選手・試合・時計");
    K.eq([b.shown("#liveSubPick"), b.$("#liveSubPick").hasChildNodes(), b.p.pkState.open], [false, false, true], "小さい欄・PK の欄");
    const nums = b.all("#pkKicker option").map((x) => x.textContent); K.ok(nums.includes("99 山田") && !nums.some((x) => x.startsWith("9 ")), `PK の一覧: ${nums}`);
    return K.bad;
  },
  // 5・B1 断る: 番号の重なり・GK が居なくなる・断った保存の間・画面の試合の側だけで断る形
  refuse(src) {
    const K = col();
    const shut = (b, i, no, v, text, what) => {
      const s = session(b), json = JSON.stringify(s), saved = b.saved(), m = JSON.stringify(b.App.match.teams), mark = JSON.stringify({ ...b.p.liveState, session: 0, back: 0, lastBuilt: 0 });
      K.eq(mend(b, i, no, v), told(text, "error"), `${what}: 訳`);
      K.eq([session(b) === s, JSON.stringify(session(b)) === json, b.saved() === saved, JSON.stringify(b.App.match.teams) === m, JSON.stringify({ ...b.p.liveState, session: 0, back: 0, lastBuilt: 0 }) === mark], [true, true, true, true, true], `${what}: 記録・保存・試合・印が変わらない`);
      K.eq([b.$("#redNum")?.value, b.$("#redName")?.value, b.$("#redPos")?.value], [v.no ?? String(no), v.name ?? man(b.App.match, i ? B : A, no).ja, v.pos ?? man(b.App.match, i ? B : A, no).pos], `${what}: ✎ の字が残る`);
    };
    shut(begun(src), 0, 9, { no: "10", name: "山田" }, DUP, "番号の重なり");
    shut(begun(src), 1, 1, { pos: "DF" }, "各チームに GK が1人必要です（先に別の選手を GK にしてください）", "GK が居なくなる");
    let b = opened(src, { store: new Map([[LIVE_LS, "{"]]) }); K.ok(b.p.holds.live, "断った保存の選択が出ている"); shut(b, 0, 9, { name: "山田" }, HOLD, "断った保存の間");
    // 画面の試合と記録の名簿が違う形: 記録の側は通り、画面の側が断る。記録だけが替わらない
    b = begun(src); b.p.liveState.session = L.editRoster?.(session(b), A, 10, { no: 98 }).session ?? session(b); K.eq(!!cfgMan(b, 98), true, "記録の側だけ 98 番"); shut(b, 0, 9, { no: "10" }, DUP, "画面の側だけで断る");
    return K.bad;
  },
  // B1・B2 書いた・書かなかった（1 回目・2 回目）・書けなかった、の知らせ
  said(src) {
    const K = col();
    let b = begun(src); K.eq(mend(b, 0, 9, { name: "山田" }), told(NAMED("山田"), "gold"), "書けた");
    b = begun(src); b.fail = "set"; K.eq(mend(b, 0, 9, { name: "山田" }), told(`${NAMED("山田")}。${WARN}`, "error"), "書けなかった"); K.ok(b.text("#liveState").includes(BAR), "帯の ⚠");
    b = opened(src, { store: withOld(src) }); const old = b.saved();
    K.eq(mend(b, 0, 9, { name: "山田" }), told(`${NAMED("山田")}。${LONG}`, "error"), "書かなかった・1 回目");
    K.eq(mend(b, 0, 10, { name: "鈴木" }), told(`${NAMED("鈴木")}。${SHORT}`, "info"), "書かなかった・2 回目");
    K.eq([b.saved() === old, b.text("#liveState").includes(BAR)], [true, false], "端末の字が変わらず、帯の ⚠ も出ない");
    b.press("#liveExit"); b.press("#btnLive"); b.toasts(); K.eq(mend(b, 0, 9, { name: "佐藤" }), told(`${NAMED("佐藤")}。${LONG}`, "error"), "開き直すと、また長い文から");
    // 最初の入力で、一緒に書かれる
    b.press("#liveStart"); K.eq([b.saved() === old, storeMan(b, 9)?.ja], [false, "佐藤"], "開始で一緒に書く");
    K.eq(mend(b, 0, 10, { name: "鈴木" }), told(NAMED("鈴木"), "gold"), "書けたあとは、ふつうの知らせ");
    // ライブの外は、いまのまま
    b = boot(src); const said = mend(b, 0, 9, { name: "山田" }); K.eq(said.slice(1), [["ロスターを更新（未較正・端末内のみ）"], ["gold"]], "ライブの外"); K.eq(b.saved(), undefined, "ライブの外では、ライブの保存を書かない");
    write(pen(b, 0, 9), { no: "10" }).press("#redSave"); K.eq([b.toasts(), b.kinds, b.log()], [[DUP], ["error"], ""], "ライブの外の断り");
    return K.bad;
  },
  // B3 1 つの文に、変わった物だけを、名前 → 背番号 → ポジションの順。記録の件数
  words(src) {
    const K = col(), pk = { scored: true, cell: 4 };
    const run = (make, i, no, v, want, what) => { const b = begun(src); b.p.liveState.session = make(session(b)); b.p.liveRebuild(); K.eq(mend(b, i, no, v), told(want, "gold"), what); };
    const num = (n) => `背番号を 9 → 99 に直しました${n ? `。入れてある記録 ${n} 件の番号も替えました` : ""}`, both = { no: "99", name: "山田" };
    run((s) => s, 0, 9, both, `${NAMED("山田")}。${num(0)}`, "0 件");
    run((s) => goal(s, 30, { no: 9 }), 0, 9, both, `${NAMED("山田")}。${num(1)}`, "1 件");
    run((s) => L.withPenalty(L.withSub(goal(s, 30, { no: 9 }), { t: 40, team: A, out: 9, in: 14 }), { t: 35, team: A, kicker: 9, ...pk }), 0, 9, both, `${NAMED("山田")}。${num(3)}`, "得点・交代・PK の 3 件");
    run((s) => goal(s, 30, { no: 9, assist: 9 }), 0, 9, { no: "99" }, num(1), "得点とアシストが同じ人の 1 件");
    run((s) => L.withPenalty(s, { t: 35, team: B, kicker: 5, gk: 9, ...pk }), 0, 9, { no: "99" }, num(1), "相手の PK の GK としてだけ替わる 1 件");
    run((s) => L.withPk(s, { team: A, kicker: 9, gk: 1, ...pk }), 0, 9, { no: "99" }, num(1), "PK 戦の 1 本の 1 件");
    run((s) => L.withPkOrder(s, A, [9]), 0, 9, { no: "99" }, num(0), "蹴る順番だけに居る人の 0 件");
    run((s) => goal(s, 30, { no: 9 }), 0, 9, { ...both, pos: "FW" }, `${NAMED("山田")}。${num(1)}。山田のポジションを FW に直しました`, "3 つを一度に");
    run((s) => s, 0, 9, { pos: "FW" }, "プレイヤーA9のポジションを FW に直しました", "ポジションだけ");
    return K.bad;
  },
  // B4 何も変えない ✓ と、番号だけの直し
  nothing(src) {
    const K = col();
    for (const [what, make] of [["書けている", () => { const b = begun(src); b.wait(30); return b; }], ["端末に保存が無い", () => opened(src)], ["断った保存の間", () => opened(src, { store: new Map([[LIVE_LS, "{"]]) })]])
      for (const [label, v] of [["そのまま", {}], ["名前を空に", { name: "" }], ["番号を空に", { no: "" }], ["9.5", { no: "9.5" }], ["前後に空白", { name: " プレイヤーA9 " }]]) {
        const b = make(), s = session(b), saved = b.saved(), log = b.log(), mark = JSON.stringify({ ...b.p.liveState, session: 0, back: 0, lastBuilt: 0 });
        K.eq(mend(b, 0, 9, v), [log, [], []], `${what}・${label}: 知らせが無い`);
        K.eq([!!b.$("#redNum"), b.p.rosterEdit, session(b) === s, b.saved() === saved, JSON.stringify({ ...b.p.liveState, session: 0, back: 0, lastBuilt: 0 }) === mark], [false, null, true, true, true], `${what}・${label}: 欄が閉じ、記録・保存・印が変わらない`);
      }
    const b = begun(src); mend(b, 0, 9, { no: "99" }); const p = man(b.App.match, A, 99), q = cfgMan(b, 99);
    K.eq([p?.name, p?.label, p?.ja], ["Player A9", "A9", "プレイヤーA9"], "番号だけの直し: 画面の試合の名前"); K.eq([q?.name, q?.label, q?.ja], ["Player A9", "A9", "プレイヤーA9"], "番号だけの直し: 記録の名前");
    return K.bad;
  },
  // B5 字のまま出る
  plain(src) {
    const K = col(), X = `<b id="x268">&amp;"'`, cfg = customCfg(); cfg.home.squad[8].ja = X;
    const clean = (b, what) => K.eq(!!b.$("#x268"), false,`${what}: 部品にならない`);
    let b = custom(boot(src), cfg); write(pen(b, 0, 9), { no: "99" }); b.press("#btnLive");
    K.eq(b.toasts(), [DROP(X)], "書きかけの 1 行"); K.ok(b.log().startsWith(`${DROP(X)}。`), `ライブを開いた帯: ${b.log()}`); clean(b, "書きかけ");
    K.eq(mend(b, 0, 9, { pos: "FW" }), told(`${X}のポジションを FW に直しました`, "gold"), "ポジションの直し"); clean(b, "ポジションの直し");
    b = begun(src); pickTeam(b, 0); b.press("#livePk"); b.press('#pkKind [data-pkkind="match"]');
    K.eq(mend(b, 0, 9, { name: X }), told(NAMED(X), "gold"), "✎ で入れた名前"); K.eq(listed(b, 9), X, "名簿"); K.ok(b.all("#pkKicker option").some((x) => x.textContent === `9 ${X}`), "PK の一覧"); clean(b, "✎ で入れた名前");
    b.press("#livePk"); b.goal(1); b.press(b.all("#rosterTabs button")[0]); K.eq(listed(b, 9), X, "次の出来事のあとの名簿"); clean(b, "次の出来事のあと");
    return K.bad;
  },
  // B6 帯の知らせを、見える所まで送る
  sent(src) {
    const K = col(), one = (text, sel = "__cur__") => [["liveLog", { block: "nearest" }, text, sel]];
    const b = begun(src); K.eq(b.dom.sent, [], "ふつうに開いたときは送らない");
    mend(b, 0, 9, { name: "山田" }); K.eq(b.dom.sent, one(NAMED("山田")), "直し"); b.dom.sent.length = 0;
    mend(b, 0, 9, { no: "10" }); K.eq(b.dom.sent, one(DUP), "断り"); b.dom.sent.length = 0;
    const c = boot(src); mend(c, 0, 9, { name: "山田" }); write(pen(c, 0, 9), { no: "10" }).press("#redSave"); K.eq(c.dom.sent, [], "ライブの外の ✎");
    const d = write(pen(boot(src), 0, 9), { name: "書きかけ" }); d.press("#btnLive"); K.eq(d.dom.sent.map((x) => x.slice(0, 3)), [["liveLog", { block: "nearest" }, d.log()]], "書きかけを足して開いたとき"); K.ok(d.log().startsWith(`${DROP("プレイヤーA9")}。`), `送るのは、書いたあと: ${d.log()}`);
    return K.bad;
  },
  // A1〜A3 ✎ の書きかけを閉じたときの 1 行
  draft(src) {
    const K = col(), N = "プレイヤーA9";
    const WAYS = { 試合を替える: { make: () => boot(src), go: (b) => b.list(ARG) }, ライブを開く: { make: () => boot(src), go: (b) => b.press("#btnLive") }, ライブを閉じる: { make: () => begun(src), go: (b) => b.press("#liveExit") }, "ライブ中に、試合を替える": { make: () => begun(src), go: (b) => b.list(ARG) } };
    for (const [way, w] of Object.entries(WAYS)) {
      for (const [label, v] of [["番号", { no: "99" }], ["ポジション", { pos: "FW" }], ["名前", { name: "書きかけ" }], ["名前を空に", { name: "" }], ["番号を空に", { no: "" }]]) {
        const b = write(pen(w.make(), 0, 9), v); b.toasts(); w.go(b); const t = b.toasts(), i = t.indexOf(DROP(N));
        K.eq([t.filter((x) => x.includes("名簿の直しは")).length, b.kinds[i], b.p.rosterEdit], [1, "error", null], `${way}・${label}: 1 回出る: ${t}`);
        if (way === "試合を替える") K.eq(t.filter((x) => x.startsWith("ライブを終了")), [], `${way}・${label}: ライブを閉じた知らせは出ない`);
        if (way === "ライブを開く") K.ok(b.log().startsWith(`${DROP(N)}。チームを選`), `帯の文の始め: ${b.log()}`);
      }
      const quiet = (label, act) => { const b = w.make(); pen(b, 0, 9); act(b); b.toasts(); w.go(b); K.eq([b.toasts().filter((x) => x.includes("名簿の直しは")), b.log().includes("名簿の直しは")], [[], false], `${way}・${label}: 出ない`); };
      quiet("開いただけ", () => {}); quiet("名前の前後に空白だけ", (b) => write(b, { name: `  ${N} ` })); quiet("✓ のあと", (b) => { write(b, { name: "山田" }); b.press("#redSave"); });
      quiet("✕ のあと", (b) => { write(b, { name: "山田" }); b.press("#redCancel"); }); quiet("Esc のあと", (b) => { write(b, { name: "山田" }); b.$("#redName").onkeydown({ key: "Escape" }); });
    }
    // 欄が画面に無い形: 例外も知らせも出ず、閉じる・替わる
    let b = begun(src); write(pen(b, 0, 9), { name: "書きかけ" }); b.goal(1); b.toasts(); K.eq([!!b.p.rosterEdit, !!b.$("#redNum")], [true, false], "出来事のあと: 行だけが残る形");
    b.press("#liveExit"); K.eq([session(b), b.toasts().filter((x) => x.includes("名簿の直しは"))], [null, []], "出来事を入れて ✕");
    b = write(pen(boot(src), 0, 9), { name: "書きかけ" }); b.press(b.all("#rosterTabs button")[1]); b.list(ARG); K.eq([b.App.match.meta.id, b.toasts().filter((x) => x.includes("名簿の直しは"))], [ARG, []], "名簿の札を替えて、別の試合へ");
    // 名前の無い選手は番号で・断った保存の選択を出す道では、画面の下だけ
    b = opened(src, { store: new Map([[LIVE_LS, "{"]]) }); b.press("#liveExit"); b.toasts(); write(pen(b, 0, 9), { name: "書きかけ" }); b.press("#btnLive"); K.eq([b.toasts(), b.log().includes("名簿の直しは"), b.p.holds.live != null], [[DROP(N)], false, true], "断った保存の選択を出す道");
    // 替えるのを断ったときは、片付けないので出ない
    b = begun(src); b.fail = "set"; write(pen(b, 0, 9), { name: "書きかけ" }); b.toasts(); b.list(ARG); K.eq([b.toasts(), b.$("#redName")?.value], [[], "書きかけ"], "替えるのを断ったとき");
    return K.bad;
  },
  // C1〜C3 端末に書くか
  store(src) {
    const K = col();
    // C1 書けなかったあと、端末には古い保存が在る → 書かない
    let b = opened(src, { store: withOld(src) }); const old = b.saved(); b.fail = "set"; b.press("#liveStart"); K.ok(b.text("#liveState").includes(BAR), "開始で ⚠"); b.fail = "";
    K.eq(mend(b, 0, 9, { name: "山田" }), told(`${NAMED("山田")}。${WARN}`, "error"), "C1: ⚠ の文"); K.eq([b.saved() === old, b.text("#liveState").includes(BAR)], [true, true], "C1: 端末の字・帯の ⚠");
    // C2 書けなかったあと、端末に保存が無い → 書きに行く
    b = opened(src); b.fail = "set"; b.press("#liveStart"); K.eq(mend(b, 0, 9, { name: "山田" }), told(`${NAMED("山田")}。${WARN}`, "error"), "C2: まだ書けない"); b.fail = "";
    K.eq(mend(b, 0, 10, { name: "鈴木" }), told(NAMED("鈴木"), "gold"), "C2: 書けるように戻った"); K.eq([b.text("#liveState").includes(BAR), storeMan(b, 9)?.ja, storeMan(b, 10)?.ja], [false, "山田", "鈴木"], "C2: ⚠ が消え、2 つとも端末に在る");
    // C3 ✎ が自分で書く
    b = begun(src); mend(b, 0, 9, { name: "山田" }); K.eq(storeMan(b, 9)?.ja, "山田", "C3: 開始のあと、ほかの入力をせずに");
    b.press("#liveStart"); b.press("#liveResume"); K.eq(mend(b, 0, 10, { name: "鈴木" }), told(NAMED("鈴木"), "gold"), "C3: 続きから → ✎"); K.eq([storeMan(b, 9)?.ja, storeMan(b, 10)?.ja], ["山田", "鈴木"], "C3: 続きからのあとも書く");
    b = opened(src, { store: withOld(src) }); b.press("#liveResume"); K.eq(mend(b, 0, 9, { name: "山田" }), told(NAMED("山田"), "gold"), "C3: 開いてすぐ続きから → ✎"); K.eq(storeMan(b, 9)?.ja, "山田", "C3: 開いてすぐ続きから → 端末に在る");
    b = opened(src); K.ok(!b.shown("#liveResume"), "保存が無い間は「続きから」が出ない"); K.eq(mend(b, 0, 9, { name: "山田" }), told(NAMED("山田"), "gold"), "C3: 保存なしで開いて ✎"); K.eq([storeMan(b, 9)?.ja, b.shown("#liveResume")], ["山田", true], "C3: 端末に現れ、「続きから」も出る");
    b.press("#liveExit"); b.press("#btnLive"); b.press("#liveResume"); K.eq(man(b.App.match, A, 9).ja, "山田", "C3: ✕ → 続きから");
    // 前のライブの「書けた」が、次のライブに残らない
    b = begun(src); b.goal(0); b.press("#liveExit"); const kept = b.saved(); b.press("#btnLive"); b.toasts(); K.eq(mend(b, 0, 9, { name: "山田" })[0], `${NAMED("山田")}。${LONG}`, "開き直して ✎: 知らせ"); K.ok(b.saved() === kept, "開き直して ✎: 端末の字");
    return K.bad;
  },
  // 5 取り消す物が無い入力では、前のライブの保存を上書きしない
  empty(src) {
    const K = col();
    for (const edit of [false, true]) {
      const press = (label, go) => { const b = opened(src, { store: withOld(src) }), old = b.saved(); if (edit) mend(b, 0, 9, { name: "山田" }); go(b); K.ok(b.saved() === old, `${edit ? "✎ のあとの" : ""}${label}: 端末の字が変わらない`); };
      press("↩ 取消", (b) => K.eq(b.press("#liveUndo"), "取り消す記録がありません", "取消の知らせ"));
      press("PK取消（PK 戦）", (b) => { b.press("#livePk"); K.eq(b.press("#pkUndo"), "取り消す記録がありません", "PK 戦の PK取消の知らせ"); });
      press("PK取消（試合中）", (b) => { b.press("#livePk"); b.press('#pkKind [data-pkkind="match"]'); K.eq(b.press("#pkUndo"), "取り消す記録がありません", "試合中の PK取消の知らせ"); });
      press("順番のクリア", (b) => { b.press("#livePk"); K.eq(b.press("#pkOrderClear"), "蹴る順番をクリアしました", "クリアの知らせ"); });
    }
    // 消す物が在れば書く
    const b = opened(src); b.goal(0); b.press("#liveUndo"); K.eq(inStore(b).events, [], "得点の取り消しは書く"); b.press("#livePk"); b.press("#pkOrderAdd"); K.eq(Object.values(inStore(b).pkOrder), [[1]], "順番を足す"); b.press("#pkOrderClear"); K.eq(Object.values(inStore(b).pkOrder), [[]], "順番のクリアは書く");
    b.press("#pkGrid .cell"); b.press("#pkOk"); K.eq(inStore(b).pk.length, 1, "PK 戦の記録"); b.press("#pkUndo"); K.eq(inStore(b).pk, [], "PK 戦の取り消しは書く");
    return K.bad;
  },
  // D1〜D6 「✎ の直しは、保存していません」
  mark(src) {
    const K = col(), closed = (b, what, want, kind = "error") => { const t = b.toasts(), i = t.findIndex((x) => x.startsWith("ライブを終了しました")); K.eq([t[i]?.includes(NOPE), b.kinds[i]], [want, kind], `${what}: ${t[i]}`); return t[i] ?? ""; };
    const stuck = () => { const b = opened(src, { store: withOld(src) }); b.fail = "set"; b.press("#liveStart"); b.fail = ""; mend(b, 0, 9, { name: "山田" }); b.fail = "set"; return b; };
    let b = stuck(); b.press("#liveExit"); closed(b, "D1 ✕", true);
    b = stuck(); { const m = b.App.match; b.list(ARG); K.ok(b.App.match === m && b.log().startsWith("⚠ 試合は替えていません") && cfgMan(b, 9).ja === "山田", "D1 別の試合へ: 替わらない"); b.press("#liveExit"); closed(b, "D1 断られたあとの ✕", true); }
    for (const [way, go] of [["✕", (x) => x.press("#liveExit")], ["別の試合へ", (x) => x.list(ARG)]]) {
      b = opened(src); b.fail = "set"; mend(b, 0, 9, { name: "山田" }); go(b); closed(b, `D1 記録が無い・書けない端末・${way}`, true);
      b = opened(src, { store: withOld(src) }); mend(b, 0, 9, { name: "山田" }); go(b); closed(b, `D2 記録が無い・前の保存が在る・${way}`, true); K.eq(b.saved(), older(src), `D2・${way}: 前の保存が残る`);
    }
    b = begun(src); b.goal(0); b.fail = "set"; mend(b, 0, 9, { name: "山田" }); b.fail = ""; b.press("#liveExit"); closed(b, "D3 閉じるときに書けた", false, "info"); b.press("#btnLive"); b.press("#liveResume"); K.eq(man(b.App.match, A, 9).ja, "山田", "D3: 続きから");
    b = opened(src, { store: withOld(src) }); mend(b, 0, 9, { name: "山田" }); b.press("#liveExit"); closed(b, "D4 1 回目", true); b.press("#btnLive"); b.press("#liveExit"); closed(b, "D4 開き直して ✕", false, "info");
    // D5 印が付いたあと「続きから」で入れ替わったら、直しは無い
    const marked = () => { const x = opened(src, { store: withOld(src) }), before = JSON.stringify({ ...x.p.liveState, session: 0, back: 0, lastBuilt: 0 }); mend(x, 0, 9, { name: "山田" }); K.ok(JSON.stringify({ ...x.p.liveState, session: 0, back: 0, lastBuilt: 0 }) !== before, "印が付く"); return x; };
    b = marked(); b.press("#liveResume"); b.fail = "set"; b.press("#liveExit"); closed(b, "D5 続きから → 書けない ✕", false);
    // D6 「続きから」が断られたら、直しも印も残る
    b = marked(); b.store.set(LIVE_LS, "{"); const flags = () => { const { saved, session: _s, back: _b, lastBuilt: _l, ...rest } = b.p.liveState; return JSON.stringify([saved, rest.endChoice, rest.rebuilt, Object.keys(rest).filter((k) => rest[k] === true), b.document.body.classList.contains("live-unsaved")]); }, was = flags();
    b.press("#liveResume"); K.ok(b.p.holds.live, "D6: 断られる"); K.eq(flags(), was, "D6: 断られたあとの ⚠・saved・印"); b.press("#liveExit"); K.ok(closed(b, "D6 断られて ✕", true).endsWith(NOPE + HELD), "D6: 並び");
    // 直していなければ、文も種類も前のまま
    b = begun(src); b.goal(0); b.press("#liveExit"); closed(b, "直していない", false, "info");
    return K.bad;
  },
  // D7 書けない間に「続きから」で戻した直後は、⚠ が無い（書けていない得点は、前の保存に替わって消える。#263）
  resumed(src) {
    const K = col(), b = begun(src), warned = () => [b.text("#liveState").includes(BAR), b.document.body.classList.contains("live-unsaved")];
    b.goal(0); b.fail = "set"; b.goal(1); b.press("#liveStart"); b.fail = ""; K.eq(warned(), [true, true], "押す直前に ⚠ が在る");
    b.press("#liveResume"); K.eq([warned(), b.p.liveState.saved], [[false, false], true], "戻した直後");
    return K.bad;
  },
  // E1・E2 PK の欄で選んでいた人
  pk(src) {
    const K = col(), open = (k, g) => { const b = begun(src); pickTeam(b, 0); b.press("#livePk"); b.press('#pkKind [data-pkkind="match"]'); choose(b, k, g); K.eq(who(b), [k, g], "選んだ形"); return b; };
    let b = open("9", "12"); mend(b, 0, 9, { no: "99" }); K.eq(who(b), ["99", "12"], "蹴る側の 9 番を直す"); mend(b, 1, 12, { no: "88" }); K.eq(who(b), ["99", "88"], "守る側の 12 番を直す"); mend(b, 0, 10, { no: "77" }); K.eq(who(b), ["99", "88"], "選んでいない人を直す");
    b = open("9", "9"); mend(b, 0, 9, { no: "99" }); K.eq(who(b), ["99", "9"], "同じ番号・蹴る側だけ"); b = open("9", "9"); mend(b, 1, 9, { no: "99" }); K.eq(who(b), ["9", "99"], "同じ番号・守る側だけ");
    b = begun(src); b.press("#livePk"); K.eq([b.p.pkState.mode, b.all("#plist .redit").some((x) => x.seen)], [true, false], "PK 戦の全画面では、名簿の ✎ を押せない");
    return K.bad;
  },
};
test("#268 ライブ中の ✎: 直した名前・背番号・ポジションが、次の出来事・取り消し・閉じて「続きから」のあとも残る", () => { assert.deepEqual(CHECKS.stay(UI), []); });
test("#268 ライブ中の ✎: 直しても、名簿の札と選んだ選手が残る。交代の小さい欄は閉じ、PK の一覧の番号が替わる", () => { assert.deepEqual(CHECKS.around(UI), []); });
test("#268 ライブ中の ✎: 断られた直しでは、訳が 2 か所に出て、書いた字が残り、記録も試合も変わらない", () => { assert.deepEqual(CHECKS.refuse(UI), []); });
test("#268 ライブ中の ✎: 知らせは、帯と画面の下に同じ文が 1 回ずつ。端末に書かなかったときは、そのことも書く", () => { assert.deepEqual(CHECKS.said(UI), []); });
test("#268 ライブ中の ✎: 変わった物だけを 1 つの文にし、番号を替えた記録の件数を書く", () => { assert.deepEqual(CHECKS.words(UI), []); });
test("#268 ライブ中の ✎: 何も変えない ✓ は、欄を閉じるだけ。番号だけの直しで、名前は変わらない", () => { assert.deepEqual(CHECKS.nothing(UI), []); });
test("#268 ライブ中の ✎: 名前の字は、どこでも書いたとおりの字で出る", () => { assert.deepEqual(CHECKS.plain(UI), []); });
test("#268 ライブ中の ✎: 帯の知らせを、書いたあとに見える所まで送る。ふつうに開いたときと、ライブの外では送らない", () => { assert.deepEqual(CHECKS.sent(UI), []); });
test("#268 名簿の ✎: 書きかけのまま、試合を替える・ライブを開く・閉じると 1 行出る。書きかけが無ければ出ない", () => { assert.deepEqual(CHECKS.draft(UI), []); });
test("#268 ライブ中の ✎: 端末の前のライブの記録は、開始か最初の入力まで上書きしない。このライブが書けていれば、✎ だけで書く", () => { assert.deepEqual(CHECKS.store(UI), []); });
test("#268 ライブ: 取り消す物が無い「取消」「PK取消」「クリア」では、前のライブの保存が変わらない", () => { assert.deepEqual(CHECKS.empty(UI), []); });
test("#268 ライブ: ✎ の直しを保存しないまま閉じたときだけ、そのことを書く", () => { assert.deepEqual(CHECKS.mark(UI), []); });
test("#268 ライブ: 「続きから」で戻した直後に、「⚠ 端末に保存できていません」が残らない", () => { assert.deepEqual(CHECKS.resumed(UI), []); });
test("#268 PK の欄: 選んでいたキッカーか GK の背番号を ✎ で直しても、同じ人が選ばれたまま", () => { assert.deepEqual(CHECKS.pk(UI), []); });
