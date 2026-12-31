// #208・#266 ライブ・編集・試合の切り替え: 前の試合の持ち物が残らないこと・ライブを閉じると開く前に戻ることを、画面の部品を通して確かめる。
// ui.mjs をそのまま（終わりに、見るための窓を 1 つ足して）、小さい偽の画面の上で動かす。偽の画面は本物のひな形から組み立てる:
//   class は本物の集まり・中身を替えると中の id も消える・disabled のボタンは押せない・見えない物と消えた物にはフォーカスが残らない。
// 危険度の曲線・結果の計算・描画は、中身の要らない偽物に替える（この試験が見るのは、画面の出入りだけ）。
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { RPDX, MATCHES } from "./load.mjs";
import { here, L, G, E, S, SCN, UI, wall, tick, LIVE_LS, SCEN_LS, boot, col, BRA, ARG, FIN, customCfg, custom, recorded, inPk, pickTeam, kick, choose, who } from "./uibench.mjs";

/* ------------------------------ 確かめ（ui.mjs の文を受け取り、合わない所の一覧を返す） ------------------------------ */
const PINS = JSON.parse(readFileSync(join(here, "uimodes.pins.json"), "utf8"));
const STAY = "⚠ 試合は替えていません。ライブの記録を、端末に保存できていないためです。替えるなら、先にライブの帯の「✕ 終了」を押してください（保存できていない記録は消えます）";
const WARN = "⚠ 端末に保存できていません。閉じると、保存できていない記録は消えます";
const ENDED = "ライブを終了しました", KEPT = "。記録は端末に残っています。「🔴 ライブ」→「続きから」で戻れます", HELD = "。保存されていたデータは、端末に残っています。ライブを開くと選べます", MISSED = "（いま入れた記録は、残っていません）";
const LOST = "（端末に保存できなかった記録は、残っていません）", RESUME = "（記録は「続きから」で戻せます）";
const NO_EDIT = "ライブ中は編集できません。ライブの帯の「✕ 終了」で閉じると使えます";
const names = (m) => m.teamOrder.map((k) => m.teams[k].name).join(" × ");
// 分析の途中: 25 分・仮定 2 つ（1 つ目は、布陣を変えた物。どちらを選ぶかは pick）・名簿の札と目線と画角は、始めと違う値
const studied = (b, pick = "甲") => {
  const m = b.App.match, [a] = m.teamOrder;
  b.App.t = 1500;
  for (const label of ["甲", "乙"]) {
    const sc = S.fromActual(m, label);
    if (label === "甲") { const r = S.withFormation(m, sc, a, 0, "532"); assert.ok(r.validation.ok); r.scenario.label = "甲"; b.App.scenario = null; b.p.refreshScenario(r.scenario); }
    else { b.App.scenario = null; b.p.refreshScenario(sc); }
  }
  b.press(b.all("#rosterTabs button")[0]); b.press(b.all("#zoneViewBtns button")[1]); b.press('#viewbar [data-cam="goal"]');
  b.chip(pick); b.toasts();
  return b;
};
// 画面と値の、いまの様子
const look = (b) => ({ id: b.App.match.meta.id, t: b.App.t, label: b.App.scenario && b.App.scenario.label, list: b.App.scenarios.map((x) => x.label), tab: b.App.rosterTab, zone: b.App.zoneView, cam: b.App.camPreset,
  chips: b.$("#scenarioChips").outer, tabs: b.$("#rosterTabs").outer, plist: b.$("#plist").outer, zones: b.$("#zoneViewBtns").outer, phases: b.$("#fmPhases").outer, subs: b.$("#subList").outer, sel: b.$("#matchSel").value,
  cams: b.all("#viewbar .cam").filter((x) => x.classList.contains("on")).map((x) => x.dataset.cam), outcome: b.$("#outcomePanel").style.display });
// 陣形の数の見本（#314）。数を渡して、自分で並べる
const rowsOf = (m, k, n) => { const p = m.teams[k].phases[0]; return Array.from({ length: n }, (_, i) => ({ from: i * 25, shape: p.shape, assign: { ...p.assign } })); };
const crowded = (n) => { const m = MATCHES[BRA], sc = S.fromActual(m, "陣形の数"); for (const k of m.teamOrder) sc.subs[k] = []; sc.lineup = { BRA: { phases: rowsOf(m, "BRA", n) } }; return sc; };
const same = (K, got, want, what) => { for (const k of Object.keys(want)) K.eq(got[k], want[k], `${what}・${k}`); };
const gone = (K, b, what) => {
  K.eq([b.p.liveState.session, b.shown("#liveBar"), b.document.body.classList.contains("live-on"), b.$("#btnEdit").getAttribute("aria-disabled")], [null, false, false, null], `${what}: ライブが残っていない`);
};
const CHECKS = {
  // 1・2 ライブを開いて、得点を 1 つ入れて閉じる
  back(src) {
    const K = col();
    for (const [what, open, pick] of [["収録", (x) => recorded(x), "甲"], ["収録・実試合", (x) => recorded(x), "実試合"], ["自作", (x) => custom(boot(x), customCfg({ name: "赤組", code: "RED" }, { name: "白組", code: "WHT" })), "乙"]]) {
      const b = studied(open(src), pick), m = b.App.match, sc = b.App.scenario, list = b.App.scenarios, before = look(b);
      b.press("#btnLive");
      K.ok(b.App.match !== m && b.App.match.meta.live, `${what}: ライブの試合になる`);
      b.press("#liveStart"); b.wait(60); b.goal(); b.wait(30);
      b.press(b.all("#rosterTabs button")[1]); b.press(b.all("#zoneViewBtns button")[2]); b.press('#viewbar [data-cam="fly"]');   // ライブの間に、どれも替える
      if (what === "収録") { b.press("#livePk"); b.press('#pkKind [data-pkkind="match"]'); b.press("#livePk"); b.press("#livePk"); K.eq(b.cams.at(-1), "pk", "試合中の PK の画角"); }
      if (sc) delete sc.outcome;   // 結果の計算が終わる前に開いた形
      b.press("#liveExit");
      if (sc) K.ok(sc.outcome && !b.text("#outcomeBody").includes("再計算中"), `${what}: 戻った仮定の結果を、計算し直す`);
      K.ok(b.App.match === m && b.App.scenario === sc && b.App.scenarios === list, `${what}: 試合と仮定は、同じ物体に戻る`);
      same(K, look(b), before, what);
      gone(K, b, what);
      K.eq([b.cams.at(-1), b.App.playing, b.text("#btnPlay")], ["goal", false, "▶ 再生"], `${what}: 最後に頼んだ画角・止まっている`);
      K.eq(b.toasts(), [`${ENDED}。${names(m)} の 25:00 に戻りました${RESUME}`], `${what}: 知らせ`);
    }
    return K.bad;
  },
  // 3 編集の途中から
  edit(src) {
    const K = col(), b = studied(recorded(src));
    b.press("#btnEdit");
    const p0 = b.App.editFrame.players.find((x) => x.onPitch); b.App.editSel = p0;
    const x0 = p0.x; b.p.nudgeSel(0.5, 0); const frame = b.App.editFrame, xy = [p0.x, p0.y];
    b.press("#btnLive");
    K.eq([b.App.editFrame, b.renderer.editMode, b.shown("#editBar"), b.document.body.classList.contains("live-on"), b.document.body.classList.contains("edit-on")], [null, false, false, true, false], "ライブの間は、編集が閉じている");
    K.eq(b.step(), "描けた", "編集の途中でライブを開いたあとの 1 コマ");
    K.ok(b.log().endsWith("。編集の続きには、「✕ 終了」で閉じると戻ります（別の試合へ替えると、戻りません）"), `開いたときの案内: ${b.log()}`);
    b.press("#liveExit");
    K.ok(b.App.editFrame === frame && b.renderer.editMode && b.shown("#editBar"), "編集の続きに戻る");
    K.eq([b.document.body.classList.contains("live-on"), b.document.body.classList.contains("edit-on"), b.$("#btnEdit").classList.contains("on"), b.App.t, b.cams.at(-1)], [false, true, true, 1500, "tactical"], "印・時刻・俯瞰");
    K.eq(b.step(), "描けた", "編集の続きに戻ったあとの 1 コマ");
    const p1 = b.App.editFrame?.players.find((x) => x.team === p0.team && x.no === p0.no);
    K.eq([p1?.x, p1?.y, b.$("#editUndo").disabled], [...xy, false], "動かした位置と、「元に戻す」");
    if (!b.$("#editUndo").disabled) b.press("#editUndo");
    K.eq(b.App.editFrame?.players.find((x) => x.team === p0.team && x.no === p0.no)?.x, x0, "「元に戻す」で、動かす前へ");
    b.press("#btnEdit");
    K.eq([b.App.editFrame, b.document.body.classList.contains("edit-on")], [null, false], "もう 1 度押すと終わる");
    return K.bad;
  },
  // 4 編集を開いたまま、試合を替える
  editSwitch(src) {
    const K = col();
    const off = (b, what) => { K.eq([b.App.editFrame, b.App.editSel, b.App.editHist, b.renderer.editMode, b.shown("#editBar"), b.$("#btnEdit").classList.contains("on")], [null, null, null, false, false, false], what); b.p.lastInspect = 0; K.eq(b.step(), "描けた", `${what}へ替えたあとの 1 コマ`); };
    let b = recorded(src); b.App.t = 1500; b.press("#btnEdit"); b.list(ARG); off(b, "チームの違う試合");
    b = boot(src); b.App.t = 1500; b.press("#btnEdit"); custom(b, customCfg({ name: "赤組" })); off(b, "同じ記号のチームの試合");
    return K.bad;
  },
  // 5 ライブ中に、別の試合へ替える（一覧・既定に戻る・取り込み）
  leave(src) {
    const K = col();
    const bundle = SCN.serializeBundle(MATCHES[ARG], S.fromActual(MATCHES[ARG], "丙"), null);
    const WAYS = {
      一覧: { go: (b) => b.list(ARG), to: ARG, said: (b) => b.log(), more: "試合を切替" },
      既定に戻る: { go: (b) => { b.press("#btnCustom"); b.press("#customBack"); }, to: G.templateMatch().meta.id, said: (b) => b.text("#customErr"), more: "既定のテンプレ" },
      取り込み: { go: (b) => b.file(bundle), to: ARG, said: (b) => b.text("#bundleMsg"), more: "シナリオを取り込みました" },
    };
    const live = (o) => { const b = recorded(src, o); b.press("#btnLive"); b.toasts(); return b; };
    const old = (() => { const b = live({}); b.press("#liveStart"); b.goal(1); return b.saved(); })();   // 前のライブの保存
    for (const [way, w] of Object.entries(WAYS)) {
      const moved = (b, text, what) => { K.eq(b.App.match.meta.id, w.to, `${way}・${what}: 替わる`); gone(K, b, `${way}・${what}`); const t = b.toasts(); K.ok(t.includes(text), `${way}・${what}: 知らせ「${text}」が無い: ${t}`); K.ok(t.some((x) => x.startsWith(w.more)), `${way}・${what}: 替えた知らせ`); return b.kinds[t.indexOf(text)]; };
      const stays = (b, what) => {
        const m = b.App.match, s = b.p.liveState.session, saved = b.saved();
        w.go(b);
        K.ok(b.App.match === m && b.p.liveState.session === s && b.shown("#liveBar"), `${way}・${what}: 替わらない`);
        K.eq([w.said(b), b.toasts(), b.saved(), b.$("#matchSel").value], [STAY, [], saved, "__cur__"], `${way}・${what}: 断る文の場所`);
      };
      let b = live({ store: new Map([[LIVE_LS, old]]) });
      w.go(b); moved(b, ENDED, "記録なし"); K.eq(b.saved(), old, `${way}・記録なし: 前の自動保存が変わらない`);
      // 記録が在る。最後の入力の 5 分あとに替える
      b = live({}); b.press("#liveStart"); b.wait(600); b.goal(); const id = b.App.match.meta.id; b.wait(300);
      w.go(b); moved(b, ENDED + KEPT, "書けた");
      const o = JSON.parse(b.saved() ?? "{}");
      K.eq([o.match, o.customMatch?.home?.name, o.live?.events?.length], [id, "チームA", 1], `${way}・書けた: 保存の中身は、ライブの試合の物`);
      const again = boot(src, { store: b.store }); again.press("#btnLive"); again.press("#liveResume");
      K.ok(again.log().includes("（15:00・停止中）"), `${way}・書けた: 時計が 5 分進んで残る: ${again.log()}`);
      for (const fail of ["set", "all"]) { b = live({}); b.fail = fail; b.press("#liveStart"); b.goal(); stays(b, `書けない（${fail}）`); }
      // 途中から書けなくなる
      b = live({}); b.press("#liveStart"); b.goal(); K.ok(!b.text("#liveState").includes(WARN), "書けている間は出さない");
      b.fail = "set"; b.goal(1); K.ok(b.text("#liveState").includes(WARN), `${way}: 書けなくなったら、帯にずっと出す: ${b.text("#liveState")}`); stays(b, "途中から");
      b.fail = ""; w.go(b); moved(b, ENDED + KEPT, "また書けるようになった");
      // 断った保存が在る
      b = live({ store: new Map([[LIVE_LS, "{"]]) }); w.go(b); K.eq(moved(b, ENDED + HELD, "断った保存"), "info", `${way}・断った保存: 失った記録は無い`); K.eq(b.saved(), "{", `${way}: 断った保存は変わらない`);
      // 記録を入れたあとで、「続きから」の保存が読めなかった（扱いを選ぶまで、書かない・替えるのは止めない）
      b = live({}); b.press("#liveStart"); b.goal(); b.press("#liveStart"); b.store.set(LIVE_LS, "{"); b.press("#liveResume"); K.ok(b.p.holds.live, "断った保存の選択が出る"); w.go(b); K.eq(moved(b, ENDED + MISSED + HELD, "記録のあとの断った保存"), "error", `${way}・記録のあとの断った保存: 長く残す知らせにする`); K.eq(b.saved(), "{", `${way}: 記録のあとの断った保存も変わらない`);
      // 記録の無いライブは、書けない端末でも替えられる
      b = live({}); b.fail = "set"; w.go(b); moved(b, ENDED, "記録なし・書けない端末");
    }
    // 替えてよいかを聞いたときは書けて、終わりの保存だけが書けなかった
    { const x = live({}); x.press("#liveStart"); x.goal(); let n = 0; x.store.set = (k, v) => { if (k === LIVE_LS && n++) throw new Error("書けない"); return Map.prototype.set.call(x.store, k, v); };
      x.list(ARG); const t = x.toasts(), i = t.indexOf(ENDED + LOST); K.eq([n, i >= 0, x.kinds[i]], [2, true, "error"], `終わりの保存だけ書けない: ${t}`); }
    // 窓に残った「先に ✕ 終了」は、ライブが終わったら消す（読めないファイルの訳は残す）
    { const x = live({}); x.press("#liveStart"); x.goal(); x.fail = "set"; WAYS.既定に戻る.go(x); WAYS.取り込み.go(x); const said = () => [x.text("#customErr"), x.text("#bundleMsg")];
      K.eq(said(), [STAY, STAY], "断った訳が、窓の 2 か所に出る"); x.press("#liveExit"); K.eq(said(), ["", ""], "✕ のあとは、断った訳が残らない");
      x.press("#btnLive"); x.file("{"); const why = x.text("#bundleMsg"); K.ok(why && why !== STAY, `読めないファイルの訳: ${why}`); x.press("#liveExit"); K.eq(said(), ["", why], "ほかの断る訳は残す"); }
    // 端末から戻すときに替えられなくても、「破棄して続ける」の箱を出さない
    const b = live({ store: new Map([[SCEN_LS, bundle]]) }); b.press("#liveStart"); b.fail = "set"; b.goal(); b.press("#btnCustom"); b.press("#bundleRestore");
    K.eq([b.text("#bundleMsg"), b.shown("#bundleHold"), b.p.holds.scenario], [STAY, false, null], "端末から戻す");
    return K.bad;
  },
  // 5・11 の続き 断る訳は、見える所まで送る（帯や窓の外に在ると、何も起きなかったように見える）。ほかの知らせでは送らない
  sent(src) {
    const K = col(), one = (id, text) => [[id, { block: "nearest" }, text, "__cur__"]];
    const bundle = SCN.serializeBundle(MATCHES[ARG], S.fromActual(MATCHES[ARG], "丙"), null);
    const WAYS = {
      一覧: [(b) => b.list(ARG), "liveLog"], 既定に戻る: [(b) => { b.press("#btnCustom"); b.press("#customBack"); }, "customErr"],
      取り込み: [(b) => { b.press("#btnCustom"); b.file(bundle); }, "bundleMsg"], 端末から復元: [(b) => { b.press("#btnCustom"); b.press("#bundleRestore"); }, "bundleMsg"],
    };
    for (const [way, [go, id]] of Object.entries(WAYS)) for (const fail of ["set", ""]) {
      const b = recorded(src, { store: new Map([[SCEN_LS, bundle]]) }); b.press("#btnLive"); b.fail = fail; b.press("#liveStart"); b.goal(); b.goal(1); b.press("#liveUndo");
      K.eq(b.dom.sent, [], `${way}: 得点と取り消しでは送らない`);
      go(b); K.eq(b.dom.sent, fail ? one(id, STAY) : [], `${way}・${fail ? "断る" : "断らない"}`);
    }
    const b = recorded(src); b.press("#btnLive"); b.press("#btnEdit"); K.eq(b.dom.sent, one("liveLog", NO_EDIT), "ライブ中の編集");
    b.press("#liveExit"); b.press("#btnEdit"); b.press("#btnEdit"); b.press("#btnCustom"); b.file("{"); K.eq(b.dom.sent.length, 1, "ふつうの編集と、読めないファイルでは送らない");
    return K.bad;
  },
  // 5 の続き ✕ の知らせと、⚠
  exit(src) {
    const K = col(), at = ENDED + `。${names(MATCHES[BRA])} の 25:00 に戻りました`;
    const run = (o, act, want, what) => { const b = recorded(src, o); b.App.t = 1500; b.press("#btnLive"); b.toasts(); act(b); b.press("#liveExit"); K.eq(b.toasts(), [want], what); K.eq(b.kinds, [want.includes("残っていません") ? "error" : "info"], `${what}: 失ったときだけ、長く残す知らせにする`); gone(K, b, what); return b; };
    run({}, () => {}, at, "記録なし");
    run({}, (b) => { b.press("#liveStart"); b.goal(); }, at + RESUME, "書けた");
    run({}, (b) => { b.fail = "set"; b.press("#liveStart"); b.goal(); }, at + LOST, "書けない");
    K.eq(run({ store: new Map([[LIVE_LS, "{"]]) }, () => {}, at + HELD, "断った保存").saved(), "{", "断った保存は変わらない");
    K.eq(run({}, (b) => { b.press("#liveStart"); b.goal(); b.press("#liveStart"); b.store.set(LIVE_LS, "{"); b.press("#liveResume"); K.ok(b.p.holds.live, "断った保存の選択が出る"); }, at + MISSED + HELD, "記録のあとの断った保存").saved(), "{", "記録のあとの断った保存も変わらない");
    const old = run({}, (b) => { b.press("#liveStart"); b.goal(); }, at + RESUME, "前のライブ").saved();
    K.eq(run({ store: new Map([[LIVE_LS, old]]) }, (b) => K.ok(b.log().includes("入力か開始をすると、前回の記録は上書きされます"), "開いたときの案内"), at, "開いただけ").saved(), old, "開いただけなら、前の保存が変わらない");
    // 得点を入れて取り消すと、端末の得点も 0
    const u = run({}, (b) => { b.goal(); b.press("#liveUndo"); }, at, "取り消した"); K.eq(JSON.parse(u.saved()).live.events ?? [], [], "取り消した得点が、端末に残らない");
    // 開始の前に変えたアディショナルタイムも残る（空でも、ふだんの保存は書く）
    const a = recorded(src); a.press("#btnLive"); a.press("#liveAt"); a.press(a.all('#liveSubPick [aria-label="後半のアディショナルタイムを増やす"]')[0]);
    K.eq(JSON.parse(a.saved() ?? "{}").live?.cfg?.added2, 6, "開始の前の変更も書く");
    // 延長の記録が在って後半の終わりに合わせた形でも、⚠ が残る。書けたら消える
    const x = recorded(src); x.press("#btnLive"); x.p.liveState.session = L.withExtra(x.p.liveState.session, true); x.p.liveRebuild();
    const T = x.App.match.time;
    x.press("#liveStart"); x.to(T.h1.end + 1); x.press("#liveHalf"); x.to(T.h2.end + 1); x.press("#liveHalf"); x.to(T.h3.start + 60); x.goal(); x.press("#liveStart");
    x.p.liveState.session = L.withClock(x.p.liveState.session, "sync", wall, T.h2.end); x.fail = "set"; x.press(x.$("#liveTeams").children[0]); x.press("#liveSync"); x.p.liveSave(); x.press(x.$("#liveTeams").children[1]);
    K.eq(x.text("#liveState"), `停止中（延長の記録があるので、延長はやめられません） ${WARN}`, "延長の記録が在る形");
    x.fail = ""; x.p.liveSave(); K.eq(x.text("#liveState"), "停止中（延長の記録があるので、延長はやめられません）", "書けたら消える");
    return K.bad;
  },
  // 5 の続き 作り直しが途中で止まった記録は、書かない
  broken(src) {
    const K = col();
    const stuck = () => { const b = recorded(src); b.press("#btnLive"); b.press("#liveStart"); b.goal(); b.toasts(); b.breakBuild = 1; assert.throws(() => b.goal(1), /作り直しが止まった/); return b; };
    let b = stuck(), kept = b.saved();
    const still = (what) => K.eq(b.saved(), kept, `${what}: 端末の保存が変わらない`);
    b.press("#liveStart"); still("一時停止"); K.ok(b.text("#liveState").includes(WARN), "書けていないと出す");
    b.press("#liveSync"); b.press(b.all("#liveSubPick button").find((x) => x.textContent === "+5分")); still("時計合わせ");
    b.press("#livePk"); b.press("#pkOrderAdd"); still("順番"); b.press("#pkGrid .cell"); b.press("#pkOk"); still("PK 戦の記録"); b.press("#livePk");
    const m = b.App.match; b.list(ARG); K.ok(b.App.match === m && b.log() === STAY, "別の試合へは替えない"); still("試合の切り替え");
    b.press("#liveExit"); still("✕"); K.eq(b.App.match.meta.id, BRA, "✕ で開く前に戻る"); b.toasts();
    b.list(ARG); K.eq([b.App.match.meta.id, b.toasts().length], [ARG, 1], "閉じたあとは、ふつうに替えられる");
    b = stuck(); kept = b.saved(); b.wait(5); b.press("#liveUndo"); K.ok(b.saved() !== kept && !b.text("#liveState").includes(WARN), "作り直せたら、また書ける");
    return K.bad;
  },
  // 6 ライブ中に、開く前の試合を選ぶ
  backByList(src) {
    const K = col();
    for (const [what, open, go] of [["一覧", () => recorded(src), (b) => b.list(BRA)], ["既定に戻る", () => boot(src), (b) => { b.press("#btnCustom"); b.press("#customBack"); }], ["一覧のひな形", () => boot(src), (b) => b.list("__tpl__")]]) {
      const b = studied(open()), m = b.App.match, before = look(b);
      b.press("#btnLive"); b.press("#liveStart"); b.goal(); b.toasts();
      b.fail = "set"; go(b); K.ok(b.App.match !== m && b.p.liveState.session, `${what}: 書けない端末では替えない`); b.fail = ""; b.toasts();
      go(b);
      K.ok(b.App.match === m, `${what}: 開く前の試合`); same(K, look(b), before, what); gone(K, b, what);
      K.eq(b.toasts(), [`${ENDED}。${names(m)} の 25:00 に戻りました${RESUME}`], `${what}: 知らせは 1 つ`);
    }
    return K.bad;
  },
  // 7 ライブのまま、名簿の差し替え・続きから・延長
  stay(src) {
    const K = col(), b = studied(recorded(src)), m = b.App.match;
    b.press("#btnLive"); b.press("#liveStart"); b.goal();
    const back = b.p.liveState.back;
    const on = (what) => K.ok(b.p.liveState.session && b.p.liveState.back === back && back && back.match === m && b.shown("#liveBar") && !b.shown("#liveSubPick") && !b.$("#liveSubPick").hasChildNodes(), `${what}: ライブのまま・控えも同じ・小さい欄は閉じる`);
    b.press("#liveSync"); custom(b, customCfg({ name: "赤組", code: "RED" })); on("名簿の差し替え"); K.eq(b.App.match.teams.RED?.name, "赤組", "名簿が替わる");
    b.press("#liveSync"); b.press("#liveStart"); b.press("#liveResume"); on("続きから");
    b.p.liveState.session = L.withExtra(b.p.liveState.session, true); b.p.liveRebuild(); on("延長");
    b.press("#livePk"); b.press("#pkGrid .cell"); b.press("#pkOk");
    K.eq([b.p.pkState.mode, b.document.body.classList.contains("pk-mode"), b.p.liveState.session.pk.length], [true, true, 1], "PK の全画面で記録しても、全画面のまま");
    b.press("#liveExit"); K.ok(b.App.match === m && b.App.t === 1500, "閉じると、始めの試合");
    // 開始の前に名前を付けても、開いていた小さい欄を残さない
    const c = recorded(src); c.press("#btnLive"); c.press("#liveSync"); c.$("#liveHomeName").value = "青組"; c.press("#liveNameApply"); K.ok(!c.$("#liveSubPick").hasChildNodes(), "名前を付けたあとの小さい欄");
    return K.bad;
  },
  // 8 小さい欄と、同点の案内
  rest(src) {
    const K = col(), b = recorded(src);
    b.press("#btnLive"); b.press("#liveStart"); b.event(0, "🔁 交代");
    const out = b.all("#liveSubPick button")[0]; out.click(); const inn = b.all("#liveSubPick .live-nums")[1].children[0];
    b.press("#liveExit"); b.toasts();
    const st = b.p.liveState;
    K.eq([st.session, st.team, st.endChoice, st.back, b.$("#liveTeams").dataset.built, b.$("#liveSubPick").hasChildNodes(), b.$("#liveEnd").hasChildNodes()], [null, null, null, null, "", false, false], "✕ の直後");
    const saved = b.saved(); b.press("#btnLive");
    K.eq([b.shown("#liveSubPick"), b.all("#liveSubPick button").length, b.saved() === saved], [false, 0, true], "開き直したとき");
    K.ok(!b.dom.root.contains(inn), "前のライブの交代のボタンが無い");
    // 0-0 で終わりに合わせる → 案内が出たまま ✕ → 開き直して、もう 1 度
    const tie = () => { b.press("#btnLive"); b.press("#liveStart"); const T = b.App.match.time; b.to(T.h1.end + 1); b.press("#liveHalf"); b.to(T.h2.end + 1); b.press(b.$("#liveTeams").children[0]); return [b.shown("#liveEnd"), b.all("#liveEnd button").length]; };
    b.press("#liveExit"); b.store.clear();
    K.eq(tie(), [true, 3], "同点の案内"); b.press("#liveExit"); K.eq(b.all("#liveEnd button").length, 0, "✕ のあとの案内");
    K.eq(tie(), [true, 3], "もう 1 度の同点の案内");
    b.press(b.all("#liveEnd button")[2]); K.eq([st.endChoice, b.shown("#liveEnd")], ["no", false], "「このまま終了」"); b.press("#liveExit"); K.eq(st.endChoice, null, "選んだことが残らない");
    K.eq(tie(), [true, 3], "断った次のライブの案内");
    return K.bad;
  },
  // 9 PK の全画面のまま
  pk(src) {
    const K = col();
    for (const [what, go] of [["✕", (b) => b.press("#liveExit")], ["一覧", (b) => b.list(ARG)]]) {
      const b = studied(recorded(src)); b.press("#btnLive"); b.press("#livePk"); K.ok(b.p.pkState.mode, "全画面になる");
      go(b);
      K.eq([b.document.body.classList.contains("pk-mode"), b.p.pkState.open, b.p.pkState.mode, b.shown("#pkPanel"), ["#dockL", "#dockR", "#timelineWrap", "#viewbar", "#inspector", "#editBar"].some((s) => b.$(s).inert)], [false, false, false, false, false], what);
      K.eq(b.cams.at(-1), "goal", `${what}: 画角が戻る`); gone(K, b, what);
    }
    const b = recorded(src); b.press('#viewbar [data-cam="fly"]'); b.press("#btnLive"); b.p.pkState.kind = "match"; b.press("#livePk"); b.list(ARG); K.eq(b.cams.at(-1), "fly", "試合中の PK から一覧: 画角が戻る");
    const c = recorded(src); c.press('#viewbar [data-cam="fly"]'); c.press("#btnLive"); c.p.pkState.kind = "match"; c.press("#livePk"); K.eq(c.cams.at(-1), "pk", "試合中の PK の画角");
    c.press("#livePk"); K.eq([c.cams.at(-1), c.App.camPreset], ["fly", "fly"], "「⚽ PK」で閉じる: 選んである画角に戻る"); c.list(ARG); K.eq([c.cams.at(-1), c.App.camPreset], ["fly", "fly"], "先に閉じてから一覧: 画角が残らない");
    // PK の記録のファイルを読み終わる前に閉じる: 閉じたライブが、中身の欠けた形で戻らない
    const kick = (x) => { x.press("#btnLive"); x.press("#liveStart"); x.goal(); x.press("#livePk"); return x; };
    const a = kick(recorded(src)); a.press("#pkGrid .cell"); a.press("#pkOk"); const file = SCN.serializeShootout(a.p.liveState.session, L.matchOf(a.p.liveState.session));
    const d = kick(recorded(src)); d.reads = []; d.file(file, "#pkFile"); K.eq([d.reads.length, d.p.liveState.session.pk?.length ?? 0], [1, 0], "まだ読み終わっていない"); d.reads.shift()(); K.eq(d.p.liveState.session.pk?.length, 1, "閉じていなければ、読み込める");
    const e = kick(recorded(src)); e.reads = []; e.file(file, "#pkFile"); e.press("#liveExit"); e.toasts(); const saved = e.saved(); let err = null; try { e.reads.shift()(); } catch (x) { err = x.message; }
    K.eq([err, e.p.liveState.session, e.saved() === saved, e.toasts()], [null, null, true, []], "読み終わる前に ✕"); gone(K, e, "読み終わる前に ✕"); e.press("#btnEdit"); K.ok(e.App.editFrame, "読み終わる前に ✕: 編集が開く");
    return K.bad;
  },
  // 10 得点の見直しの途中・助言・名簿の ✎
  replay(src) {
    const K = col();
    const start = (b) => { b.App.playing = true; b.App.t = 1495; b.App.speed = 1.2; b.App.replay = { endT: 1502.6, restoreT: 1500, restoreSpeed: 12, restoreCam: "goal" }; b.App.camPreset = "goal"; b.$("#replayBadge").style.display = ""; };
    let b = recorded(src); start(b); b.press("#btnLive");
    K.eq([b.App.replay, b.p.liveState.back?.t, b.App.speed, b.App.playing, b.text("#btnPlay"), b.shown("#replayBadge")], [null, 1500, 12, false, "▶ 再生", false], "ライブを開く");
    b.press("#liveExit"); K.eq([b.App.t, b.App.speed, b.cams.at(-1)], [1500, 12, "goal"], "閉じる");
    b = recorded(src); start(b); b.list(ARG); K.eq([b.App.replay, b.App.t, b.App.speed], [null, 0, 12], "試合を替える");
    b.App.playing = false; b.next(tick(200)); K.eq(b.App.t, 0, "あとで時刻が跳ばない");
    for (const [what, go] of [["ライブを開く", (x) => x.press("#btnLive")], ["試合を替える", (x) => x.list(BRA)]]) {
      b = boot(src); b.press("#plist .redit"); K.ok(b.$("#redNum"), "✎ の行");
      const box = b.document.createElement("button"); b.$("#suggestions").append(box); b.$("#subErrors").textContent = "⚠ 前の試合の理由";
      go(b); K.eq([b.$("#suggestions").hasChildNodes(), b.text("#subErrors"), b.p.rosterEdit, !!b.$("#redNum")], [false, "", null, false], `${what}: 助言・理由・✎ の行`);
    }
    return K.bad;
  },
  // 11 編集の守り
  guard(src) {
    const K = col();
    const shut = (b, what) => K.eq([b.App.editFrame, b.shown("#editBar"), b.renderer.editMode, b.log()], [null, false, false, NO_EDIT], what);
    let b = recorded(src); b.press("#btnLive"); K.eq([b.$("#btnEdit").getAttribute("aria-disabled"), b.$("#btnEdit").disabled], ["true", false], "押せるが、使えない印"); b.press("#btnEdit"); shut(b, "ボタン");
    b.press("#liveExit"); b.toasts(); b.press("#btnEdit"); K.ok(b.App.editFrame, "閉じたあとは編集できる");
    b = boot(src, { search: `?play=0&live=1&edit=1&match=${BRA}` }); b.toasts(); shut(b, "?edit=1");
    const doc = (o = {}) => { const m = MATCHES[BRA]; return JSON.stringify({ ...JSON.parse(SCN.serializeBundle(m, S.fromActual(m, "丙"), E.editFrameAt(m, E.actualScenario(m), 1500))), ...o }); };
    // 試合を名指ししない取り込み（ライブの試合のまま）
    b = boot(src); b.press("#btnLive"); { const m = b.App.match, o = JSON.parse(SCN.serializeBundle(m, S.fromActual(m, "丁"), E.editFrameAt(m, E.actualScenario(m), 1500))); delete o.match; delete o.customMatch; b.file(JSON.stringify(o)); }
    K.eq([b.App.scenario?.label, !!b.p.liveState.session], ["丁", true], "ライブのまま取り込む"); shut(b, "取り込み");
    // ライブでなければ、開いて、終われる
    const open = (x, what) => { K.eq([x.App.editFrame?.t, x.App.t, x.renderer.editMode, x.shown("#editBar"), x.$("#btnEdit").classList.contains("on"), x.App.playing, x.cams.at(-1)], [1500, 1500, true, true, true, false, "tactical"], what); if (x.renderer.editMode) x.press("#btnEdit"); K.eq([x.App.editFrame, x.shown("#editBar")], [null, false], `${what}: 終わる`); };
    b = recorded(src); b.file(doc()); open(b, "取り込みの編集フレーム");
    b = boot(src, { search: `?data=${encodeURIComponent(doc())}` }); b.toasts(); open(b, "共有リンクの編集フレーム");
    b = boot(src, { search: `?match=${BRA}` }); b.toasts(); K.eq([b.App.playing, b.text("#btnPlay")], [true, "❚❚ 停止"], "ふつうの起動は、再生が始まる");
    return K.bad;
  },
  // 12 ?live=1
  url(src) {
    const K = col(), b = boot(src, { search: `?live=1&match=${FIN}` }); b.toasts();
    K.eq([!!b.p.liveState.session, b.App.playing, b.text("#btnPlay")], [true, false, "▶ 再生"], "起動の再生が始まらない");
    b.press("#liveExit"); K.eq([b.App.match.meta.id, b.toasts()], [FIN, [`${ENDED}。${names(MATCHES[FIN])} の 00:00 に戻りました`]], "閉じると、開いていた試合");
    return K.bad;
  },
};
// 選手の編集の欄（#266）
const MOVED = "仮定か試合が替わったので、入れずに閉じました";
const openEdit = (b, team, no) => { b.p.selectPlayer(team, no); b.press("#inspEditBtn"); return b; };
const type = (b, sel, v) => { const el = b.$(sel); el.value = v; if (el.oninput) el.oninput(); };
const shutForm = (b) => !b.shown("#inspEditForm") && !b.$("#inspEditForm").hasChildNodes();
const over = (b, team, no) => b.App.scenario?.attrOverrides?.[team]?.[no] ?? null;
const bare = (sc) => { const o = JSON.parse(JSON.stringify(sc)); delete o.outcome; delete o.id; return o; };   // id は作った順の番号
// ふつうの使い方（開いて適用・リセット・退場）で、できる仮定。直す前の版で作った控え（uimodes.pins.json）と比べる
const usual = (src) => {
  const out = {}, b = recorded(src); b.App.t = 1500;
  openEdit(b, "BRA", 7); type(b, '#inspEditForm [data-attr="sta"]', "45"); type(b, "#edName", "甲野"); b.press("#edApply"); out["適用"] = bare(b.App.scenario);
  openEdit(b, "JPN", 15); type(b, '#inspEditForm [data-attr="pac"]', "88"); b.press("#edApply"); out["続けて、別の選手に適用"] = bare(b.App.scenario);
  openEdit(b, "BRA", 7); b.press("#edReset"); out["リセット"] = bare(b.App.scenario);
  openEdit(b, "JPN", 15); b.press("#edDismiss"); out["退場（自動）"] = bare(b.App.scenario);
  const c = recorded(src); c.App.t = 1500; openEdit(c, "BRA", 7); c.$("#edDismissShape").value = "10_432"; c.press("#edDismiss"); out["退場（形を選ぶ）"] = bare(c.App.scenario);
  return { out, said: [...b.toasts(), ...c.toasts()] };
};
Object.assign(CHECKS, {
  // 13 欄を開いたまま、選手・試合・仮定・名簿を替える
  form(src) {
    const K = col();
    const fresh = (id = BRA, team = "BRA", no = 7) => { const b = studied(recorded(src, { id })); openEdit(b, team, no); K.ok(b.shown("#inspEditForm"), "開く"); return b; };
    const note = (b, name) => K.eq(b.toasts().filter((x) => x.includes("適用せずに")), name ? [`${name} の編集は、適用せずに閉じました`] : [], "書きかけの知らせ");
    let b = fresh(); const name = b.$("#edName").value;
    b.p.selectPlayer("BRA", 7); K.ok(b.shown("#inspEditForm"), "同じ選手を押し直しても、閉じない");
    b.p.selectPlayer("BRA", 10); K.ok(shutForm(b), "別の選手を押すと閉じる"); note(b, null);
    openEdit(b, "BRA", 10); type(b, '#inspEditForm [data-attr="pac"]', "33"); b.press("#edApply");
    K.eq([over(b, "BRA", 7), over(b, "BRA", 10)?.pac], [null, 33], "開き直して適用すると、その選手だけに入る"); note(b, null);
    b = fresh(); type(b, '#inspEditForm [data-attr="pac"]', "33"); b.p.selectPlayer("BRA", 10); K.ok(shutForm(b), "書きかけでも閉じる"); note(b, name);
    b = fresh(); const v0 = b.$('#inspEditForm [data-attr="pac"]').value; type(b, '#inspEditForm [data-attr="pac"]', "33"); type(b, '#inspEditForm [data-attr="pac"]', v0); b.p.selectPlayer("BRA", 10); note(b, null);
    for (const [what, to, id, team, no] of [["同じチームの居る試合", FIN, ARG, "ARG", 10], ["居ない試合", ARG, BRA, "BRA", 7]]) { b = fresh(id, team, no); type(b, '#inspEditForm [data-attr="pac"]', "33"); const n = b.$("#edName").value; b.list(to); K.ok(shutForm(b), `${what}へ替えると閉じる`); note(b, n); }
    // 仮定の札の 4 か所
    for (const [what, go] of [["別の仮定の札", (x) => x.chip("乙")], ["札「実試合」", (x) => x.chip("実試合")], ["札の ✕", (x) => x.chip("甲", true)], ["実試合に戻す", (x) => x.press("#btnReset")]]) { b = fresh(); type(b, "#edName", "書きかけ"); go(b); K.ok(shutForm(b), `${what}で閉じる`); note(b, name); }
    // ほかの直しで仮定が置き換わる
    b = fresh(); b.press("#fmApply"); K.ok(shutForm(b), "布陣を変えると閉じる"); note(b, null);
    // ×・もう 1 度「選手を編集」
    b = fresh(); type(b, "#edName", "書きかけ"); b.press("#inspClose"); K.ok(shutForm(b) && b.App.selected === null && !b.shown("#inspector"), "×"); note(b, null);
    b = fresh(); type(b, "#edName", "書きかけ"); b.press("#inspEditBtn"); K.ok(shutForm(b), "もう 1 度「選手を編集」"); note(b, name);
    // リセット: 書きかけを捨てる操作なので、「適用せずに」とは出さない。仮定が無くても閉じる
    for (const [what, make] of [["仮定", fresh], ["実試合", () => openEdit(recorded(src), "BRA", 7)]]) { b = make(); type(b, "#edName", "書きかけ"); b.press("#edReset"); K.ok(shutForm(b), `${what}のリセットで閉じる`); note(b, null); }
    // 名簿の ✎ で名前を変える
    b = boot(src); const a = b.App.match.teamOrder[0]; b.press(b.all("#rosterTabs button")[0]); openEdit(b, a, 9); b.press(b.$('#plist [data-no="9"] .redit')); b.$("#redName").value = "新しい名"; b.press("#redSave");
    K.ok(shutForm(b), "名簿の ✎ で閉じる"); K.eq(b.App.match.teams[a].squad.find((q) => q.no === 9).ja, "新しい名", "名簿の名前");
    openEdit(b, a, 9); b.press("#edApply"); K.eq(b.App.scenario?.nameOverrides?.[a]?.[9] ?? null, null, "古い名前が、上書きで入らない");
    // 欄を開いたまま、ライブを開く・閉じる（#266 の受け入れ条件 4）
    b = fresh(); type(b, "#edName", "書きかけ"); b.press("#btnLive"); K.ok(shutForm(b), "ライブを開くと閉じる"); note(b, name);
    b.press("#liveExit"); K.ok(shutForm(b), "ライブを閉じても、前の選手の欄は出ない"); note(b, null);
    b = recorded(src); b.press("#btnLive"); { const k = b.App.match.teamOrder[0]; openEdit(b, k, b.App.match.teams[k].squad[0].no); } K.ok(b.shown("#inspEditForm"), "ライブ中に開く"); b.press("#liveExit"); K.ok(shutForm(b), "ライブ中に開いた欄も、閉じると残らない");
    return K.bad;
  },
  // 14 守り: 欄を閉じずに、試合・仮定・選手だけを替えて押す
  same(src) {
    const K = col();
    const CASES = { "試合（同じチームが居る）": [ARG, "ARG", 10, (b) => { b.App.match = MATCHES[FIN]; }], "試合（居ない）": [BRA, "BRA", 7, (b) => { b.App.match = MATCHES[ARG]; }], 仮定: [BRA, "BRA", 7, (b) => { b.App.scenario = b.App.scenarios[1]; }],
      "仮定（実試合へ）": [BRA, "BRA", 7, (b) => { b.App.scenario = null; }], 選手: [BRA, "BRA", 7, (b) => { b.App.selected = { team: "BRA", no: 10 }; }] };
    for (const [what, [id, team, no, swap]] of Object.entries(CASES)) for (const btn of ["#edApply", "#edReset", "#edDismiss"]) {
      const b = studied(recorded(src, { id })); openEdit(b, team, no); type(b, "#edName", "書きかけ"); swap(b);
      const before = JSON.stringify(b.App.scenarios), n = b.App.scenarios.length, sc = b.App.scenario;
      b.press(btn);
      K.ok(JSON.stringify(b.App.scenarios) === before && b.App.scenarios.length === n && b.App.scenario === sc, `${what}・${btn}: 入らない`);
      K.ok(shutForm(b), `${what}・${btn}: 閉じる`); K.eq(b.toasts(), [MOVED], `${what}・${btn}: 訳`);
    }
    const b = recorded(src); openEdit(b, "BRA", 7); type(b, '#inspEditForm [data-attr="pac"]', "33"); b.press("#edApply"); K.eq([over(b, "BRA", 7)?.pac, b.App.scenarios.length, b.toasts()], [33, 1, []], "実試合からの適用は、ふつうに入る");
    return K.bad;
  },
  // 15 退場の札・入る時刻・知らせ
  dismiss(src) {
    const K = col();
    for (const draft of [false, true]) {
      const b = recorded(src); b.App.t = 1500; openEdit(b, "BRA", 7); if (draft) type(b, "#edName", "書きかけ");
      b.App.t = 2400; b.p.lastInspect = -1e9; b.p.updateInspector(); const label = b.text("#edDismiss"); b.App.t = 2460;
      K.eq([label, b.text("#edDismissShape").startsWith("自動 (")], ["🟥 40' 退場", true], "札が進む");
      b.press("#edDismiss"); const og = b.App.scenario?.outages?.BRA?.[0], said = b.toasts();
      K.eq([og?.t, og?.no], [2400, 7], "入った時刻は、札の時刻");
      K.eq([said.length, said[0]?.startsWith("🟥 40' ") && said[0]?.includes(" 退場 — ブラジルは10人"), said[0]?.endsWith("（能力値などの書きかけは、適用していません）")], [1, true, draft], `知らせ: ${said}`);
      K.ok(shutForm(b) && !b.shown("#inspector"), "欄ごと閉じる");
    }
    // もう居ない時刻では押せない・戻れば押せる
    const b = recorded(src), s = Object.entries(b.App.match.subsActual)[0], [team, [sub]] = s; b.App.t = sub.t - 60; openEdit(b, team, sub.out);
    b.App.t = sub.t + 60; b.p.lastInspect = -1e9; b.p.updateInspector(); K.eq(b.$("#edDismiss").disabled, true, "交代で退いたあと");
    b.App.t = sub.t - 30; b.p.lastInspect = -1e9; b.p.updateInspector(); K.eq(b.$("#edDismiss").disabled, false, "退く前へ戻す");
    // 検証で断られる形（実際の退場が在るチームの、別の選手）: 2 回押しても同じ訳で、欄も書きかけも残る
    const c = recorded(src, { id: FIN }); c.App.t = 1500; openEdit(c, "ARG", 10); type(c, "#edName", "書きかけ"); const outs = () => JSON.stringify((c.App.scenario ?? E.actualScenario(c.App.match)).outages), before = outs();
    for (const nth of [1, 2]) { if (!c.$("#edDismiss")) { K.ok(false, `断られる退場・${nth} 回目: ボタンが無い`); break; } c.press("#edDismiss"); const said = c.toasts(); K.ok(said.length === 1 && said[0].includes("1件まで"), `断られる退場・${nth} 回目の訳: ${said}`);
      K.eq([c.shown("#inspEditForm"), c.$("#edName")?.value, outs(), c.App.scenarios.length], [true, "書きかけ", before, 0], `断られる退場・${nth} 回目: 欄・書きかけ・退場の数`); }
    return K.bad;
  },
  // 16 ふつうの使い方
  usual(src) {
    const K = col(), { out, said } = usual(src);
    K.eq(Object.keys(out), Object.keys(PINS), "操作の一覧");
    for (const k of Object.keys(PINS)) K.eq(out[k], PINS[k], k);
    K.eq([said.length, said.some((x) => x.includes("適用せずに")), said.every((x) => x.startsWith("🟥 25' "))], [2, false, true], `知らせ: ${said}`);
    return K.bad;
  },
  // 17 フォーカス
  focus(src) {
    const K = col(), on = (b, id, what) => K.eq(b.document.activeElement.id || b.document.activeElement.dataset?.no || b.document.activeElement.tag, id, what);
    let b = recorded(src); b.press("#btnLive"); b.press("#liveExit"); on(b, "btnLive", "✕ → 🔴 ライブ");
    b = recorded(src, { phone: true }); b.press("#tlToggle"); b.press("#btnLive"); b.$("#timelineWrap").classList.remove("open"); b.press("#liveExit"); on(b, "tlToggle", "スマホの ✕ → 📈");
    b = recorded(src); b.press("#btnLive"); b.press("#liveStart"); b.goal(); b.list(ARG); on(b, "matchSel", "一覧で替えたら、一覧のまま");
    b = recorded(src); openEdit(b, "BRA", 7); b.press("#edApply"); on(b, "inspEditBtn", "適用 → 選手を編集");
    b = recorded(src); b.press(b.all("#rosterTabs button")[0]); openEdit(b, "BRA", 7); b.press("#edDismiss"); on(b, "7", "退場 → 名簿のその選手の行");
    b = recorded(src); b.press(b.all("#rosterTabs button")[0]); openEdit(b, "BRA", 7); b.press("#inspClose"); on(b, "7", "× → 名簿のその選手の行");
    b = recorded(src, { phone: true }); openEdit(b, "JPN", 15); b.press("#edDismiss"); on(b, "toggleL", "名簿が閉じているスマホの退場 → 名簿を開くボタン");
    return K.bad;
  },
  // 18 陣形の数（#314）: 外から入る 6 つの道
  crowd(src) {
    const K = col(), WHY = "BRA.phases: 陣形の数が多すぎます（201 個。1 チーム 200 個まで）", count = (b, k = "BRA") => b.App.scenario?.lineup?.[k]?.phases.length;
    const bundle = (n) => SCN.serializeBundle(MATCHES[BRA], crowded(n), null), short = (n) => SCN.serialize(crowded(n));
    // 1・2 共有リンク（起動の知らせは、読み込み画面が消えるときに出る）
    const link = (q) => { const b = boot(src, { search: `?play=0&match=${BRA}${q}` }), box = b.$("#toasts"), put = box.append, said = []; box.append = function (...c) { said.push(...c.map((x) => x.textContent)); return put.apply(this, c); }; b.toasts(); return [b, said]; };
    const plain = look(link("")[0]);
    for (const [what, q, doc, head] of [["共有リンク data", "data", bundle, "共有リンクのデータを読み込めませんでした: "], ["共有リンク scenario", "scenario", short, "共有リンクのシナリオを読み込めませんでした: "]]) {
      const [no, said] = link(`&${q}=${encodeURIComponent(doc(201))}`);
      K.ok(said.length === 1 && said[0].includes(head) && said[0].includes(WHY), `${what}: 知らせ 1 つ: ${said}`);
      K.ok(no.text("#bundleMsg").includes(WHY), `${what}: 欄の 1 行: ${no.text("#bundleMsg")}`);
      K.ok(no.App.match === MATCHES[BRA] && !no.App.scenario?.lineup, `${what}: 中身を入れずに開く`); same(K, look(no), plain, what);
      const [yes, quiet] = link(`&${q}=${encodeURIComponent(doc(200))}`); K.eq([count(yes), quiet], [200, []], `${what}: 200 個は開く`);
    }
    // 3・4・5 ファイルを選ぶ・落とす・端末から復元
    const drop = (b, text) => { for (const f of b.$("#modalCustom").on.drop) f({ preventDefault() {}, dataTransfer: { files: [{ text, name: "x.json" }] } }); };
    for (const [what, go] of [["ファイルを選ぶ", (b, x) => b.file(x)], ["ファイルを落とす", drop], ["端末から復元", (b, x) => { b.store.set(SCEN_LS, x); b.press("#btnCustom"); b.press("#bundleRestore"); }]]) {
      let b = studied(recorded(src)); const m = b.App.match, sc = b.App.scenario, bare0 = JSON.stringify(sc), before = look(b), kept = bundle(201);
      b.store.set(SCEN_LS, "前の保存"); go(b, kept);
      K.ok(b.text("#bundleMsg").includes(`overrides.lineup.${WHY}`), `${what}: 訳: ${b.text("#bundleMsg")}`);
      K.ok(b.App.match === m && b.App.scenario === sc && JSON.stringify(sc) === bare0, `${what}: 試合と仮定は同じ物体`); same(K, look(b), before, what); K.eq(b.toasts(), [], `${what}: ほかの知らせは出ない`);
      const back = what === "端末から復元"; K.eq([b.store.get(SCEN_LS) === (back ? kept : "前の保存"), !!b.p.holds.scenario, b.shown("#bundleHold")], [true, back, back], `${what}: 端末の保存と、書き出すか破棄するか`);
      b = studied(recorded(src)); go(b, bundle(200)); K.eq([count(b), b.toasts().length, b.p.holds.scenario], [200, 1, null], `${what}: 200 個は開く`);
    }
    // 6 ライブの「続きから」
    const live = () => { const b = recorded(src); b.press("#btnLive"); b.press("#liveStart"); b.goal(); b.press("#liveStart"); b.toasts(); return b; };
    const saved = (b, n) => { const o = JSON.parse(b.saved()), [k] = b.App.match.teamOrder; o.overrides.lineup = { [k]: { phases: rowsOf(b.App.match, k, n) } }; return [JSON.stringify(o), k]; };
    let b = live(); const [bad, k] = saved(b, 201), m = b.App.match, s = b.p.liveState.session, t = b.App.t; b.store.set(LIVE_LS, bad); b.press("#liveResume");
    K.ok(b.log().includes(WHY.replace("BRA", k)), `続きから: 訳: ${b.log()}`);
    K.eq([b.App.match === m, b.p.liveState.session === s, s.events.length, b.App.t, b.saved() === bad, !!b.p.holds.live, b.shown("#liveHold")], [true, true, 1, t, true, true, true], "続きから: いまの記録・試合・時刻・端末の保存が残る");
    b = live(); const before = b.p.liveState.session; b.store.set(LIVE_LS, saved(b, 200)[0]); b.press("#liveResume");
    K.eq([b.p.liveState.session !== before, b.p.liveState.session.events.length, b.p.holds.live, b.log().startsWith("前回の続きから復帰しました")], [true, 1, null, true], `続きから: 200 個は開く: ${b.log()}`);
    return K.bad;
  },
  // 19 陣形の数（#314）: 「陣形を適用」
  full(src) {
    const K = col(), b = recorded(src), TEAM = "BRA"; b.file(SCN.serializeBundle(MATCHES[BRA], crowded(200), null)); b.press(b.all("#rosterTabs button").find((x) => x.textContent.includes(MATCHES[BRA].teams[TEAM].name)) ?? b.all("#rosterTabs button")[0]); b.toasts();
    K.eq([b.App.rosterTab, b.App.scenario?.lineup?.[TEAM]?.phases.length], [TEAM, 200], "押す前: 開いている名簿の札と、200 個のチームが同じ");
    const sc = b.App.scenario, list = [...b.App.scenarios], bare0 = JSON.stringify(sc), chips = b.$("#scenarioChips").outer;
    b.$("#fmShape").value = "442"; b.$("#fmMin").value = "89"; b.press("#fmApply");
    K.eq([b.toasts(), b.kinds], [["これ以上、陣形を足せません（1 チーム 200 個まで）。作戦盤の下の一覧で、要らない陣形を ✕ で消してください"], ["error"]], "赤い知らせは 1 つ");
    K.ok(b.App.scenario === sc && JSON.stringify(sc) === bare0, "仮定は同じ物体・中身も同じ");
    K.eq([b.App.scenarios.length, b.App.scenarios.every((x, i) => x === list[i]), b.$("#scenarioChips").outer], [list.length, true, chips], "仮定の札の数と中身");
    b.press("#btnCustom"); b.press("#bundleStore"); const c = recorded(src, { store: b.store }); c.press("#btnCustom"); c.press("#bundleRestore");
    K.eq([c.App.scenario?.lineup?.[TEAM]?.phases.length, c.p.holds.scenario], [200, null], "そのまま書き出した物が開ける");
    return K.bad;
  },
});
// 横向きのスマホの、右の欄（#297）
Object.assign(CHECKS, {
  // 20 並びが見る印: pk-open は、いつも #pkPanel の見え方と同じ・live-unsaved は、書けていない間だけ
  marks(src) {
    const K = col(), has = (b, c) => b.document.body.classList.contains(c);
    const pk = (b, want, what) => K.eq([has(b, "pk-open"), b.$("#pkPanel").style.display !== "none"], [want, want], `pk-open・${what}`);
    for (const kind of ["match", "shootout"]) {
      const open = () => { const b = recorded(src); pk(b, false, "始め"); b.press("#btnLive"); b.p.pkState.kind = kind; b.press("#livePk"); pk(b, true, `${kind} を開く`); return b; };
      let b = open(); b.press("#livePk"); pk(b, false, `${kind} を閉じる`);
      b = open(); b.press("#liveExit"); pk(b, false, `${kind}・✕ 終了`);
      b = open(); b.list(ARG); pk(b, false, `${kind}・試合を替える`);
    }
    const b = recorded(src), un = (want, what) => K.eq(has(b, "live-unsaved"), want, `live-unsaved・${what}`);
    un(false, "始め"); b.press("#btnLive"); b.press("#liveStart"); b.goal(); un(false, "書けている");
    b.fail = "set"; b.goal(1); un(true, "書けない"); b.fail = ""; b.goal(); un(false, "また書けた");
    b.fail = "set"; b.goal(); b.press("#liveExit"); b.fail = ""; b.press("#btnLive"); un(false, "書けないまま閉じて、開き直す");
    return K.bad;
  },
  // 21 絵の場所の大きさが替わったら、次の 1 コマの頭で 1 回だけ合わせる
  fit(src) {
    const K = col(), b = recorded(src), [w] = b.watch, order = [];
    K.eq([b.watch.length, w?.el.id, b.fits], [1, "gl", 1], "見張るのは #gl だけ・起動で 1 回");
    if (!w) return K.bad;
    const { resize, frame } = b.renderer; b.renderer.resize = () => { order.push("fit"); resize(); }; b.renderer.frame = (...a) => { order.push("描く"); frame(...a); };
    w.ring(); K.eq([b.step(), b.fits], ["描けた", 1], "同じ大きさで鳴っても、合わせない");
    b.dom.glWidth = 180; w.ring(); w.ring(); K.eq(b.fits, 1, "見張りの中では、合わせない"); order.length = 0;
    K.eq([b.step(), b.step(), b.fits, order], ["描けた", "描けた", 2, ["fit", "描く", "描く"]], "描く前に 1 回だけ・コマが続く");
    return K.bad;
  },
  // 22 断る訳: 横向きのスマホで、帯の知らせが読めない形のときだけ、画面の下の知らせにも出す
  refuse(src) {
    const K = col();
    for (const [way, text, go] of [["編集", NO_EDIT, (b) => b.press("#btnEdit")], ["一覧", STAY, (b) => b.list(ARG)]]) {
      const at = (land, o, want, what) => {
        const b = o.b ?? recorded(src); b.land = land;
        if (!o.b) { b.press("#btnLive"); b.press("#liveStart"); b.fail = "set"; b.goal(); }
        if (o.pk) { b.p.pkState.kind = "match"; b.press("#livePk"); }
        if (o.insp) { const k = b.App.match.teamOrder[0]; b.p.selectPlayer(k, b.App.match.teams[k].squad[0].no); }
        b.dom.logText = o.cut ? 54 : 18; b.toasts(); go(b);
        const t = b.toasts(); K.eq([b.log(), t, t.length ? b.kinds : []], [text, want ? [text] : [], want ? ["error"] : []], `${way}・${what}`);
        return b;
      };
      at(" 1", { insp: true }, true, "選手の欄が前に在る");
      at("1", { insp: true }, true, "空白の無い値");
      at(" 1", {}, false, "帯の知らせが見えている");
      at(" 1", { pk: true, cut: true }, true, "試合中の PK で、文の終わりが切れている");
      at(" 1", { pk: true }, false, "試合中の PK で、切れていない");
      at(" 1", { cut: true }, false, "ふだんの帯は、中を送って読む");
      const b = at(" 0", { insp: true }, false, "縦とパソコン・選手の欄");
      at(" 0", { pk: true, cut: true }, false, "縦とパソコン・試合中の PK");
      at(" 1", { b }, true, "同じ画面で、縦から横へ回したあと");
    }
    return K.bad;
  },
  // 23 PSY の線: 絵の場所の大きさを書くと線が消えるので、合わせたあとに描き直す（PSY を切った形で見る。入れてあると、コマの中でも描くので、見分けられない）
  psy(src) {
    const K = col(), b = recorded(src), cv = b.$("#psySpark"); let sized = 0, lines = 0, on = 0;
    // 本物と同じに、幅を書くと、描いた物が消える。線 = 点をつないで引いた、モメンタムの曲線（ほかの線より少し薄い 0.9 で引く）
    const ctx = { globalAlpha: 1, beginPath() { on = 0; }, lineTo() { on++; }, stroke() { if (on && this.globalAlpha === 0.9) lines++; } };
    for (const k of ["setTransform", "clearRect", "fillRect", "moveTo", "setLineDash", "arc", "fill"]) ctx[k] = () => {};
    Object.defineProperty(cv, "width", { set() { sized++; lines = 0; } }); cv.getContext = () => ctx;
    const turn = (w) => { b.dom.glWidth = w; b.watch[0].ring(); return b.step(); };
    b.App.options.psy = false;
    K.eq([turn(180), sized, lines], ["描けた", 1, 2], "PSY を切った形で、大きさを替えて 1 コマ: 2 チームの線が在る");
    K.eq([b.step(), sized, lines], ["描けた", 1, 2], "次のコマでは、合わせも描きもしない");
    b.p.curveStore.clear(); K.eq([turn(300), sized, lines], ["描けた", 2, 0], "曲線の計算がまだの間は、描かずに、コマが続く");
    return K.bad;
  },
  // 24 時間軸の吹き出し: 左の端は、ピッチの絵の右の端から 320px 手前まで（右の欄の後ろに入れない）・画面の左へは出ない
  tip(src) {
    const K = col(), b = recorded(src), gl = b.$("#gl");
    const left = (right, clientX) => { gl.getBoundingClientRect = () => ({ left: 0, top: 0, right, width: right, height: 200 }); for (const f of b.$("#tlCanvas").on.pointermove) f({ clientX, clientY: 500 }); return [b.$("#tlTip").style.display, b.$("#tlTip").style.left]; };
    K.eq([left(1280, 100), left(1280, 1200)], [["block", "114px"], ["block", "960px"]], "右の欄が無い: 指の 14px 右・窓の右の端で止まる");
    K.eq([left(910, 100), left(910, 800)], [["block", "114px"], ["block", "590px"]], "右の欄が在る: 欄の左の端で止まる");
    K.eq(left(300, 250), ["block", "0px"], "絵が 320px より狭い: 0 で止まる");
    return K.bad;
  },
});
const score = (b) => Object.values(E.scoreAt(b.App.match, b.App.match.time.h2.end, E.actualScenario(b.App.match)));
const listed = (b, sel) => b.all(`${sel} option`).map((x) => x.textContent);
const squad = (b, i) => b.App.match.teams[b.App.match.teamOrder[i]].squad.map((p) => `${p.no} ${p.ja}`);
const lit = (b, sel) => b.all(sel).filter((x) => x.classList.contains("on")).map((x) => x.dataset.pkkind ?? x.dataset.pkscope ?? x.dataset.pkapp ?? x.dataset.pkgk ?? x.dataset.cell);
const NONE = "選手を選ばない", FIRST = "先にチームを選んでください", ASK = "チームを選んでください";
Object.assign(CHECKS, {
  // 25 記録と取り消しで、画面の試合が替わる。PK 戦では替わらない
  rebuild(src) {
    const K = col(), b = inPk(src, 0);
    let m = b.App.match; const moved = (want, what) => { K.eq([b.App.match !== m, score(b)], [true, want], what); m = b.App.match; };
    kick(b); moved([1, 0], "A の ○"); b.wait(10); kick(b, false); moved([1, 0], "A の ✕"); b.press("#pkUndo"); moved([1, 0], "✕ の取り消し");
    b.press("#livePk"); b.wait(10); b.goal(1); moved([1, 1], "B の得点"); b.press("#livePk"); b.press("#pkUndo"); moved([1, 0], "いちばん後の B の得点が消える"); b.press("#pkUndo"); moved([0, 0], "PK の取り消し");
    b.press('#pkKind [data-pkkind="shootout"]'); kick(b); K.eq([b.App.match === m, score(b), b.p.liveState.session.pk.length], [true, [0, 0], 1], "PK 戦の記録"); b.press("#pkUndo"); K.eq([b.App.match === m, b.p.liveState.session.pk.length], [true, 0], "PK 戦の取り消し");
    return K.bad;
  },
  // 26 一覧・見出し・集計・粒のゴール・記録が、どれも選んだチーム
  team(src) {
    const K = col();
    for (const war of [0, 1]) {   // war = 先に入れた PK 戦の本数（順番のチームが入れ替わる）
      const b = inPk(src, 0), at = (i, what) => {
        const k = b.App.match.teamOrder[i];
        K.eq([listed(b, "#pkKicker"), listed(b, "#pkGk"), who(b)], [[NONE, ...squad(b, i)], squad(b, 1 - i), ["", "1"]], `${what}: 一覧と既定`);
        K.ok(b.text("#pkOrder").endsWith(` · ${b.App.match.teams[k].name}`), `${what}: 見出し ${b.text("#pkOrder")}`);
        K.ok(b.text("#pkTally").startsWith(`このチーム 全 ${i + 1} 本（`), `${what}: 集計 ${b.text("#pkTally")}`);
        K.eq([b.p.pkTeam(), b.p.pkFieldOf()?.gx, b.p.pkFieldOf()?.total], [k, b.App.match.dir[k].h1 * 52.5, i + 1], `${what}: 粒のゴール`);
      };
      if (war) { b.press('#pkKind [data-pkkind="shootout"]'); kick(b); b.press('#pkKind [data-pkkind="match"]'); }
      kick(b); b.wait(5); pickTeam(b, 1); kick(b); b.wait(5); kick(b, false);
      for (const scope of ["kicker", "team"]) { b.press(`#pkScope [data-pkscope="${scope}"]`); for (const i of [1, 0, 1]) { pickTeam(b, i); at(i, `PK 戦 ${war} 本・${scope}・${"AB"[i]}`); } }
      choose(b, "9"); const name = listed(b, "#pkKicker").find((x) => x.startsWith("9 ")); b.press(b.all("#pkGrid .cell")[0]); b.press("#pkOk");
      const ev = b.p.liveState.session.events.at(-1), t = b.App.match.teams[ev.team]; K.eq([ev.team, `${ev.kicker} ${t.squad.find((p) => p.no === ev.kicker)?.ja}`], [b.App.match.teamOrder[1], name], `PK 戦 ${war} 本: 見えた名前と、記録の名前`);
    }
    return K.bad;
  },
  // 27 チームを選んでいない: 記録せずに訳を出す
  none(src) {
    const K = col(), b = inPk(src, 0); kick(b);
    b.p.liveState.team = null; b.p.pkRefresh();
    K.ok(b.text("#pkOrder").endsWith(` · ${ASK}`), `見出し: ${b.text("#pkOrder")}`);
    K.eq([listed(b, "#pkKicker"), listed(b, "#pkGk"), who(b), b.p.pkTeam(), b.p.pkFieldOf()], [[FIRST], [FIRST], ["", ""], null, null], "一覧と粒");
    for (const scope of ["kicker", "team", "all"]) { b.press(`#pkScope [data-pkscope="${scope}"]`); K.ok(b.text("#pkTally").startsWith("記録ぜんぶ 全 1 本（"), `集計（${scope}）: ${b.text("#pkTally")}`); }
    const m = b.App.match, saved = b.saved(), s = b.p.liveState.session;
    b.press('#pkPanel [data-pkapp="L"]'); b.press('#pkPanel [data-pkgk="R"]');
    for (const ok of [true, false]) for (const gone of [false, true]) {   // gone = 名簿の差し替えで消えたチーム
      b.press(b.all("#pkGrid .cell")[4]); if (gone) b.p.liveState.team = "XXX";
      K.eq([b.press(ok ? "#pkOk" : "#pkNg"), b.p.liveState.team, b.App.match === m, b.p.liveState.session === s, b.saved() === saved], ["どちらのチームの出来事か、先に選んでください", null, true, true, true], `${ok ? "○" : "✕"}・${gone ? "消えたチーム" : "選んでいない"}`);
      const p = b.p.pkState; K.eq([p.cell, p.approach, p.gkMove, lit(b, "#pkPanel [data-pkapp]"), lit(b, "#pkPanel [data-pkgk]")], [4, "L", "R", ["L"], ["R"]], "押した物が残る");
    }
    return K.bad;
  },
  // 28 キッカーを選んでいない: 点だけが入り、だれの得点にもならない
  nobody(src) {
    const K = col(), b = inPk(src, 0), [A] = b.App.match.teamOrder, marks = () => b.App.match.teams[A].squad.filter((p) => { b.p.selectPlayer(A, p.no); b.App.t = 700; b.p.lastInspect = -1e9; b.p.updateInspector(); return b.text("#inspStat").includes("G×"); }).map((p) => p.no);
    K.eq(who(b), ["", "1"], "既定"); kick(b);
    K.eq([b.p.liveState.session.events.at(-1).kicker, score(b), marks()], [null, [1, 0], []], "選ばずに ○");
    b.wait(10); choose(b, "10"); kick(b); K.eq([score(b), marks()], [[2, 0], [10]], "10 番で ○");
    return K.bad;
  },
  // 29 押した印の光
  lights(src) {
    const K = col();
    for (const kind of ["match", "shootout"]) for (const ok of [true, false]) {
      const b = inPk(src, 0), what = `${kind}・${ok ? "○" : "✕"}`; if (kind === "shootout") b.press('#pkKind [data-pkkind="shootout"]');
      const chosen = (when) => K.eq([lit(b, "#pkKind [data-pkkind]"), lit(b, "#pkScope [data-pkscope]")], [[kind], ["team"]], `${what}・${when}: 選んでいる物の光`);
      b.press('#pkScope [data-pkscope="team"]'); b.press('#pkPanel [data-pkapp="C"]'); b.press('#pkPanel [data-pkgk="S"]'); K.eq([lit(b, "#pkPanel [data-pkapp]"), lit(b, "#pkPanel [data-pkgk]")], [["C"], ["S"]], `${what}: 押した光`);
      kick(b, ok); K.eq([lit(b, "#pkPanel [data-pkapp]"), lit(b, "#pkPanel [data-pkgk]"), lit(b, "#pkGrid .cell")], [[], [], []], `${what}: 記録のあとの光`); chosen("記録のあと");
      b.press("#livePk"); b.press("#livePk"); chosen("開いた直後");
    }
    return K.bad;
  },
  // 30 選んだ人を保つ・既定に戻す
  keep(src) {
    const K = col(), kind = (b, k) => b.press(`#pkKind [data-pkkind="${k}"]`), is = (b, want, what) => K.eq(who(b), want, what);
    let b = inPk(src, 0);
    const set = () => { choose(b, "9", "12"); is(b, ["9", "12"], "選ぶ"); };
    set(); pickTeam(b, 0); is(b, ["9", "12"], "同じチームのボタン"); kick(b); is(b, ["9", "12"], "記録のあと"); b.press("#pkUndo"); is(b, ["9", "12"], "PK の取り消しのあと"); b.press("#liveUndo"); is(b, ["9", "12"], "取り消しのあと");
    pickTeam(b, 1); is(b, ["", "1"], "チームを替える（同じ番号が両方に居る）"); pickTeam(b, 0); set(); kind(b, "shootout"); is(b, ["1", "1"], "種類を替える"); kind(b, "match"); set(); b.press("#livePk"); b.press("#livePk"); is(b, ["", "1"], "閉じて開く");
    // PK 戦
    kind(b, "shootout"); set(); pickTeam(b, 1); is(b, ["9", "12"], "PK 戦・チームのボタン"); b.press("#liveUndo"); is(b, ["9", "12"], "PK 戦・取り消し");
    b.press("#livePk"); b.press("#livePk"); is(b, ["1", "1"], "PK 戦・閉じて開く"); set(); kick(b); is(b, ["1", "1"], "PK 戦・記録のあとは次の人");
    const file = SCN.serializeShootout(b.p.liveState.session, L.matchOf(b.p.liveState.session)); set(); b.file(file, "#pkFile"); is(b, ["1", "1"], "PK 戦・同じ本数の記録を読み込む");
    // 順番の計画
    b = inPk(src, 0); kind(b, "shootout"); choose(b, "10"); b.press("#pkOrderAdd"); kind(b, "match"); is(b, ["", "1"], "計画が在っても、試合中は選ばない"); kind(b, "shootout"); is(b, ["10", "1"], "PK 戦は計画の人");
    return K.bad;
  },
  // 31 欄を開いたまま、記録や名前が替わる
  refresh(src) {
    const K = col(), b = inPk(src, 0); b.press('#pkScope [data-pkscope="team"]'); kick(b);
    K.ok(b.text("#pkTally").startsWith("このチーム 全 1 本（"), `記録のあと: ${b.text("#pkTally")}`); pickTeam(b, 0); b.press("#liveUndo"); K.ok(b.text("#pkTally").startsWith("このチームの記録はまだありません"), `取り消しのあと: ${b.text("#pkTally")}`);
    // チーム名の差し替え（開始の前だけ、名前の欄が出る）
    for (const kind of ["match", "shootout"]) {
      const c = recorded(src); c.press("#btnLive"); pickTeam(c, 0); c.press("#livePk"); if (kind === "match") c.press('#pkKind [data-pkkind="match"]');
      c.$("#liveHomeName").value = "青組"; c.press("#liveNameApply");
      if (kind === "match") { K.eq([c.text("#pkOrder").split(" · ").at(-1), listed(c, "#pkKicker")], [ASK, [FIRST]], "名前の差し替え・試合中"); pickTeam(c, 0); K.ok(c.text("#pkOrder").endsWith(" · 青組"), `選び直す: ${c.text("#pkOrder")}`); }
      else K.eq(c.text("#pkOrder"), "1 本目 · 青組", "名前の差し替え・PK 戦");
    }
    return K.bad;
  },
  // 32 PK 戦だけの物は、試合中の PK では隠す
  hide(src) {
    const K = col(), b = inPk(src, 0), ids = ["#pkScore", "#pkOrderList", "#pkOrderRow", "#pkResult"], look = () => ids.map((x) => b.shown(x));
    K.eq(look(), [false, false, false, false], "試合中"); kick(b); K.eq(look(), [false, false, false, false], "試合中・記録のあと");
    b.press('#pkKind [data-pkkind="shootout"]'); K.eq(look(), [true, true, true, true], "PK 戦に戻す");
    return K.bad;
  },
  // 33 終わりの同点の案内
  end(src) {
    const K = col(), full = (team) => { const b = inPk(src, team), T = b.App.match.time; b.to(T.h1.end + 1); b.press("#liveHalf"); b.to(T.h2.end + 1); pickTeam(b, team); return b; };
    const box = (b, want, what) => K.eq([b.shown("#liveEnd"), b.all("#liveEnd button").length, b.all("#liveEnd span")[0]?.textContent ?? ""], want ? [true, 3, `試合終了 チームA ${want} - チームB ${want} — 同点です`] : [false, 0, ""], what);
    let b = full(0); box(b, "0", "0-0"); kick(b); box(b, null, "○ で消える"); b.press("#pkUndo"); box(b, "0", "取り消しで戻る");
    kick(b); pickTeam(b, 1); kick(b); box(b, "1", "相手の ○"); const tied = b.p.liveState.session;
    b = full(0); b.p.liveState.session = { ...b.p.liveState.session, events: tied.events }; b.p.liveRebuild(); pickTeam(b, 0); box(b, "1", "出たまま、1-1 の記録に替わる");
    // 欄を「試合中のPK」・B で開いたまま「PK 戦へ」
    b = full(1); choose(b, "9", "12"); b.press(b.all("#liveEnd button")[1]);
    K.eq([b.p.pkState.kind, b.p.pkState.mode, listed(b, "#pkKicker"), who(b)], ["shootout", true, squad(b, 0), ["1", "1"]], "PK 戦へ: 順番のチームの一覧と、既定の人");
    choose(b, "9"); kick(b); const k = b.p.liveState.session.pk[0]; K.eq([k.team, k.kicker], [b.App.match.teamOrder[0], 9], "PK 戦へ: 見えた人が記録される");
    return K.bad;
  },
  // 34 欄の作り直しが途中で止まった記録は、書かない（見出しの部品を抜いて、止める）
  stuck(src) {
    const K = col(), b = inPk(src, 0); kick(b); const kept = b.saved();
    const still = (what) => K.eq(b.saved(), kept, `${what}: 端末の保存が変わらない`);
    b.$("#pkOrder").remove();
    b.p.pkState.cell = 4; assert.throws(() => b.press("#pkOk"), TypeError); still("PK の記録");
    assert.throws(() => b.press("#pkUndo"), TypeError); still("PK の取り消し");
    b.press("#liveStart"); still("一時停止");
    b.press("#liveSync"); b.press(b.all("#liveSubPick button").find((x) => x.textContent === "+5分")); still("時計合わせ");
    b.press("#livePk"); b.goal(); K.ok(b.saved() !== kept, "欄を閉じて 1 つ入れると、また書ける");
    return K.bad;
  },
  // 35 記録しても取り消しても、欄とライブは開いたまま
  open(src) {
    const K = col(), b = inPk(src, 0), still = (what) => K.eq([b.p.pkState.open, b.p.pkState.kind, b.shown("#pkPanel"), b.shown("#liveBar"), !!b.p.liveState.session, b.p.liveState.team], [true, "match", true, true, true, b.App.match.teamOrder[0]], what);
    kick(b); still("記録"); b.press("#pkUndo"); still("取り消し");
    return K.bad;
  },
  // 36 「前／次の出来事」は、試合中の PK（○ も ✕ も）に止まる。PK 戦の 1 本には止まらない
  steps(src) {
    const K = col(), walk = (b) => [["#btnNextEv", 500], ["#btnPrevEv", 700]].map(([id, from]) => { b.App.t = from; b.press(id); return b.App.t; });
    const plain = walk(inPk(src, 0)); K.ok(!plain.includes(600), `PK の前は、10 分に止まらない: ${plain}`);
    for (const ok of [true, false]) { const b = inPk(src, 0); kick(b, ok); K.eq([b.App.match.events.find((e) => e.type === "penalty")?.t, walk(b)], [600, [600, 600]], `試合中の PK ${ok ? "○" : "✕"}: 次・前`); }
    const b = inPk(src, 0); b.press('#pkKind [data-pkkind="shootout"]'); kick(b); b.press('#pkKind [data-pkkind="match"]'); K.eq([b.p.liveState.session.pk.length, walk(b)], [1, plain], "PK 戦の 1 本: 次・前");
    return K.bad;
  },
});

// 横向きのスマホで、交代・時計合わせ・アディショナルタイムの欄を、開いた直後に見える所へ出す（#333）。並びは uibench.mjs の lay
const LANDS = [[667, 375], [844, 390], [874, 402], [932, 430], [956, 440], [844, 330], [667, 320]], TIED = "同点で、試合の終わりに届きました";
const AT = "アディショナルタイムを", OPEN = { 交代: (b) => b.all("#liveEvents button").at(-1), 時計合わせ: (b) => b.$("#liveSync"), AT: (b) => b.$("#liveAt") };
// 欄の中を、見出しごとの段に分ける。end = 終わりのボタン（やめる・閉じる）
const segs = (b) => { const list = []; let end = null; for (const x of b.$("#liveSubPick").children) if (x.classList.contains("hint")) list.push({ head: x, nums: [] }); else if (x.tag === "button") end = x; else list.at(-1).nums.push(...x.children.filter((k) => k.tag === "button")); return { list, end }; };
const inBar = (b, label) => b.all("#liveBar button").find((x) => x.seen && (x.getAttribute("aria-label") ?? x.textContent) === label) ?? b.all("#liveBar button").find((x) => x.seen && x.textContent === label);
const rest = (b) => { tick(400); return b; };   // 前の押しの待ちを終わらせる
const hit = (b, el) => { rest(b); el.reach(); b.tap(el); return b; };   // 見える所まで指で送って、押す
const open = (b, how) => hit(b, OPEN[how](b));
const bar = (b, n) => { b.$("#liveLog").textContent = "あ".repeat([0, 20, 40, 70, 120][n]); b.$("#liveBar").scrollTop = 0; };   // 知らせを n 行にして、帯を上の端へ
const topOf = (el) => el.getBoundingClientRect().top;
// 記録した直後の知らせの、始めの 1 行（18px）が、帯の中に見えている
const lined = (K, b, what) => { const el = b.$("#liveLog"), r = el.getBoundingClientRect(), f = topOf(b.$("#liveBar")); K.ok(r.height >= 18 && r.top >= f && [2, 9, 16].every((y) => b.dom.fromPoint(r.left + r.width / 2, r.top + y) === el), `${what}: 知らせの始めの行が見えない（上の端 ${r.top}・高さ ${r.height}）`); };
// 控え 7 人（ひな形）か 15 人の試合で、20 分に止めたライブ
const paused = (src, spare = 7, min = 20) => {
  const c = G.template(); for (const s of ["home", "away"]) for (let no = 19; no < 12 + spare; no++) c[s].squad.push({ ...c[s].squad.at(-1), no, ja: `控え${no}` });
  const b = spare === 7 ? boot(src) : custom(boot(src), c); b.press("#btnLive"); b.press("#liveStart"); b.to(min * 60); pickTeam(b, 0); b.press("#liveStart"); b.toasts(); return b;
};
// 後半の終わりの 4 分前（93 分・同点）で止めたライブ
const late = (src) => { const b = boot(src); b.press("#btnLive"); b.press("#liveStart"); const T = b.App.match.time; b.to(T.h1.end + 1); b.press("#liveHalf"); b.to(93 * 60); pickTeam(b, 0); b.press("#liveStart"); return b.turn(844, 390); };
// いま見せる段の、見出し・番号・終わりのボタンが、送らずに見えて押せる
const reachable = (K, b, label, count, what, end = true) => { const { list, end: last } = segs(b), g = list.at(-1), v = g ? b.sees([g.head, ...g.nums, last]) : []; K.eq([g?.head.textContent.startsWith(label), g?.nums.length, `${label} ${v.slice(1, -1).filter(Boolean).length}`, v[0], v.at(-1)], [true, count, `${label} ${count}`, true, end], what); };
// 効かない = 帯の中の、見えているボタンのどれを押しても、何も替わらない
const snap = (b) => JSON.stringify([b.p.liveState.session, b.p.liveState.team, b.p.liveState.endChoice, b.saved(), b.p.pkState, b.$("#liveSubPick").outer, b.shown("#liveSubPick"), b.shown("#liveEnd"), b.shown("#liveBar"), b.log()]);
const dead = (K, b, what) => { const was = snap(b); for (const x of b.all("#liveBar button").filter((k) => k.seen && !k.disabled)) { x.click({ detail: 1 }); if (snap(b) !== was) { K.ok(false, `${what}: 「${x.textContent}」が効いた`); return; } } };
const works = (K, b, what) => { const i = b.p.liveState.team === b.App.match.teamOrder[0] ? 1 : 0; b.$("#liveTeams").children[i].click({ detail: 1 }); K.eq(b.p.liveState.team, b.App.match.teamOrder[i], `${what}: 効く`); };
// 押したあと 0・399 では効かず、400 で効く
const held = (K, b, what) => { dead(K, b, `${what}・0`); tick(399); dead(K, b, `${what}・399`); tick(1); works(K, b, `${what}・400`); };
Object.assign(CHECKS, {
  // 37 開いた直後と、退く選手を選んだ直後: 大きさ 7 つ × 控え 7・15 × 保存できる・できない × 知らせの行の数
  reach(src) {
    const K = col();
    for (const spare of [7, 15]) {
      const b = paused(src, spare);
      for (const [W, H] of LANDS) for (const fail of ["", "set"]) for (const n of H === 320 ? [1, 2, 3, 4] : [1, 4]) {
        b.turn(W, H); b.fail = fail; b.p.liveSave();
        const what = `${W}×${H}・控え ${spare}・${fail ? "保存できていない" : "保存できる"}・知らせ ${n} 行`;
        for (const [how, label, count] of [["時計合わせ", "中継の経過時間", 7], ["AT", "アディショナル", 4], ["交代", "退く選手", 11]]) {
          bar(b, n); open(b, how); reachable(K, b, label, count, `${what}・${how}`); K.eq(b.sees([b.$("#liveLog")]), [true], `${what}・${how}: 知らせが見える`);
          if (how === "交代") {
            hit(b, segs(b).list[0].nums[1]);
            const cut = H === 320 && spare === 15 && !!fail && n > 2;   // 「やめる」まで入らないのは、ここだけ
            reachable(K, b, "入る選手", spare, `${what}・2 段目`, !cut); if (cut) { b.$("#liveBar").scrollTop = 9999; K.eq(b.sees([segs(b).end]), [true], `${what}: 「やめる」は送れば押せる`); }
          }
          hit(b, segs(b).end); K.eq(b.shown("#liveSubPick"), false, `${what}・${how}: 閉じる`);
        }
      }
    }
    return K.bad;
  },
  // 38 続けて押すボタンは、知らせや頭の段の数が替わっても、指の下から動かない
  steady(src) {
    const K = col(), min = (b) => Math.round(b.now() / 60);
    const go = (b, label, value, times, what) => { rest(b); for (let i = 1; i <= times; i++) { const el = inBar(b, label), y = topOf(el), v = value(b); b.tap(el); lined(K, b, `${what}・${i} 回目`); const d1 = topOf(inBar(b, label)) - y; b.p.liveTick(); const d2 = topOf(inBar(b, label)) - y; K.eq([value(b) - v, Math.abs(d1) <= 1, Math.abs(d2) <= 1], [1, true, true], `${what}・${i} 回目（${d1}・${d2}）`); } };
    const b = paused(src), start = b.p.liveState.session;
    for (const [W, H] of LANDS) for (const fail of ["", "set"]) {
      const what = `${W}×${H}・${fail ? "途中で保存できなくなる" : "保存できる"}`; b.turn(W, H);
      for (const [how, label, value] of [["時計合わせ", "+1分", min], ["AT", `前半の${AT}増やす`, (x) => x.p.liveState.session.cfg.added1 ?? 2]]) {
        // どの組も、20 分に止めた・アディショナルタイム 2 分の記録から始める
        b.fail = ""; b.p.liveState.session = start; b.p.liveRebuild(); b.p.liveSave(); pickTeam(rest(b), 0); bar(b, 4); open(b, how); b.fail = fail; go(b, label, value, 5, `${what}・${how}`); hit(b, segs(b).end);
      }
    }
    b.fail = ""; b.p.liveSave(); b.turn(667, 375); bar(b, 4); open(b, "時計合わせ"); rest(b); { const y = topOf(inBar(b, "45分")); b.tap(inBar(b, "45分")); const d = topOf(inBar(b, "45分")) - y; K.eq([min(b), Math.abs(d) <= 1], [45, true], `「45分」（${d}）`); hit(b, segs(b).end); }
    for (const [W, H] of [[844, 390], [956, 440]]) { const c = boot(src); c.press("#btnLive"); c.turn(W, H); open(c, "時計合わせ"); go(c, "+1分", min, 1, `${W}×${H}・開始の前`); K.eq(c.shown("#liveSetup"), false, "名前の欄が消える"); }
    return K.bad;
  },
  // 39 欄を開いたまま、時計が前半の終わりに届く
  half(src) {
    const K = col(), T = (b) => b.App.match.time.h1.end;
    const run = (W, H, label, before) => { const b = boot(src); b.press("#btnLive"); b.press("#liveStart"); b.to(T(b) - before); b.turn(W, H); bar(b, 1); open(b, "時計合わせ"); rest(b); const y = topOf(inBar(b, label)); b.tap(inBar(b, label)); b.wait(0.016); K.eq([b.shown("#liveHalf"), b.log().startsWith("前半終了")], [true, true], `${W}×${H}・${label}: 区切りで止まる: ${b.log()}`); return [b, topOf(inBar(b, label)) - y]; };
    for (const [W, H] of [[844, 390], [667, 375]]) for (const [label, before] of [["+1分", 30], ["+5分", 240]]) { const [, d] = run(W, H, label, before); K.ok(Math.abs(d) <= 1, `${W}×${H}・${label}: ボタンが ${d} 動く`); }
    // 帯に送る余りが無い高さ: 打ち消せないので、待つ
    const [b, d] = run(844, 900, "+1分", 30); K.ok(Math.abs(d) > 1, `打ち消せない形になっている（${d}）`); held(K, b, "区切りで動いたあと");
    return K.bad;
  },
  // 40 欄を開いたまま、同点で試合の終わりに届く・戻る・閉じる
  tie(src) {
    const K = col();
    for (const [W, H] of [[844, 390], [667, 375]]) for (const [how, on, off] of [["時計合わせ", "+5分", "−5分"], ["AT", `後半の${AT}減らす`, `後半の${AT}増やす`]]) {
      const b = late(src).turn(W, H), what = `${W}×${H}・${how}`;
      if (how === "AT") { b.press("#liveStart"); b.to(b.App.match.time.h2.end - 30); b.press("#liveStart"); }
      open(b, how); rest(b);
      const push = (label, want, when) => { const y = topOf(inBar(b, label)), was = b.saved(); b.tap(inBar(b, label)); const d = [topOf(inBar(b, label)) - y]; b.p.liveTick(); d.push(topOf(inBar(b, label)) - y); K.eq([b.saved() !== was, d.every((x) => Math.abs(x) <= 1), b.shown("#liveEnd"), b.log() === TIED], [true, true, want, want], `${what}・${when}（${d}）${b.log()}`); };
      push(on, true, "案内が出る"); push(off, false, "案内が消える"); push(on, true, "もう 1 度出る");   // 間を空けずに押す
      b.tap(segs(b).end); K.eq([b.shown("#liveSubPick"), b.log()], [false, TIED], `${what}: 閉じる`);
      K.ok(b.sees(b.$("#liveEnd").children).every(Boolean), `${what}: 閉じると、案内の全部が見える`); held(K, b, `${what}・閉じたあと`);
      rest(b); b.press(b.all("#liveEnd button").at(-1)); K.eq([b.shown("#liveEnd"), b.log()], [false, TIED], `${what}: 「このまま終了」のあと`);
    }
    return K.bad;
  },
  // 41 押した物が、押した所に残らなければ 0.4 秒待つ。残れば待たない
  hold(src) {
    const K = col(), b = paused(src).turn(844, 390), at = (what, el, note = false) => { rest(b); el.reach(); b.tap(el); if (note) lined(K, b, what); held(K, b, what); };   // note = 記録する押し
    for (const how of Object.keys(OPEN)) { bar(b, 1); at(`${how}を開く`, OPEN[how](b)); if (how === "交代") at("退く選手を選ぶ", segs(b).list[0].nums[1]); at(`${how}を閉じる`, segs(b).end); }
    bar(b, 1); open(b, "交代"); hit(b, segs(b).list[0].nums[1]); at("入る選手を選ぶ", segs(b).list[1].nums[0], true); K.eq(b.p.liveState.session.subs.length, 1, "交代が 1 つ入る");
    for (const i of [0, 1, 2]) { const c = late(src); c.press("#liveStart"); c.to(c.App.match.time.h2.end + 1); pickTeam(c, 0); const el =c.all("#liveEnd button")[i], what = `案内の「${el.textContent}」`; hit(c, el); held(K, c, what); }
    // 得点で同点になって、案内がはじめて出る
    { const c = late(src); c.goal(0); rest(c); c.press("#liveStart"); c.to(c.App.match.time.h2.end + 1); rest(c); c.press(c.$("#liveTeams").children[1]); K.eq(c.shown("#liveEnd"), false, "1-0 では出ない"); c.$("#liveBar").scrollTop = 9999; hit(c, c.all("#liveEvents button")[0]); lined(K, c, "得点を入れた直後"); K.eq(c.shown("#liveEnd"), true, "1-1 で出る"); held(K, c, "得点で案内が出る"); }
    // 押した時刻で比べる: 399 に押して 450 に届いた押しは、効かない
    bar(b, 1); open(b, "時計合わせ"); hit(b, segs(b).end); tick(450); { const was = snap(b); for (const x of b.$("#liveTeams").children) x.click({ detail: 1, timeStamp: wall - 51 }); K.ok(snap(b) === was, "399 に押して 450 に届いた押し"); } works(K, b, "450 に押した押し");
    // もう 1 度「⏱ AT」: 送りが詰まって動く形は待つ（閉じると、帯に送る余りが無くなる大きさ）
    b.turn(956, 440); bar(b, 1); open(b, "AT"); rest(b); b.$("#liveBar").scrollTop = 20; b.tap(b.$("#liveAt")); K.eq(b.shown("#liveSubPick"), false, "もう 1 度「⏱ AT」で閉じる"); held(K, b, "もう 1 度「⏱ AT」・動く形");
    // 帯が動かない高さ: 0 でも効く。キーボードの押しも、同じに見る
    b.turn(844, 900); for (const how of ["時計合わせ", "AT"]) for (const o of [{}, { detail: 0, clientX: 0, clientY: 0 }]) { rest(b); b.tap(OPEN[how](b), o); works(K, b, `${how}を開いて動かない`); }
    rest(b); b.tap(b.$("#liveAt")); if (!b.shown("#liveSubPick")) works(K, b, "もう 1 度「⏱ AT」・動かない形"); else K.ok(false, "もう 1 度「⏱ AT」で閉じない");
    return K.bad;
  },
  // 42 試合中の PK の間に欄を閉じる: 帯の送りは 0 のまま、コースと「○」「✕」が指の下へ上がる
  pkShut(src) {
    const K = col();   // 帯の送りが 0 のまま押せるのは 844×390 だけ。667×320 は、見える所まで送ってから押す（閉じたあとは、どちらも 0）
    for (const [what, way, pick] of [["時計合わせの「閉じる」", "#liveSync"], ["AT の「閉じる」", "#liveAt"], ["「やめる」", null, (b) => segs(b).end], ["入る選手", null, (b) => segs(b).list[1].nums[0]]]) for (const fail of ["", "set"]) for (const [W, H] of [[844, 390], [667, 320]]) {
      const b = paused(src).turn(W, H), on = `${W}×${H}・${fail ? "保存できていない" : "保存できる"}・${what}`; b.fail = fail; b.p.liveSave();
      if (!way) open(b, "交代");
      for (const s of ["#livePk", '#pkKind [data-pkkind="match"]', "#pkGrid .cell"]) { rest(b); b.$(s).click(); }
      if (way) { rest(b); b.$(way).click(); reachable(K, b, way === "#liveSync" ? "中継の経過時間" : "アディショナル", way === "#liveSync" ? 7 : 4, `${on}: 開いた直後`); }
      else { rest(b); segs(b).list[0].nums[1].click(); reachable(K, b, "入る選手", 7, `${on}: 2 段目`); }
      rest(b); const el = way ? segs(b).end : pick(b); K.eq(String(b.p.pkState.cell), b.$("#pkGrid .cell").dataset.cell, `${on}: コースを選んである`); b.$("#liveBar").scrollTop = 0; el.reach(); b.tap(el); K.eq([b.shown("#liveSubPick"), b.$("#liveBar").scrollTop], [false, 0], `${on}: 閉じて、送りは 0 のまま`); held(K, b, on);
    }
    return K.bad;
  },
  // 43 試合中の PK の間: 上に残るのは、保存できていない 1 行だけ。見出しが上に隠れた形から開くと、そのすぐ下に来る
  pkTop(src) {
    const K = col(), b = paused(src).turn(667, 320);   // 番号が 2 段になり、終わりまで送ると見出しが隠れる大きさ
    for (const s of ["#livePk", '#pkKind [data-pkkind="match"]']) { rest(b); b.$(s).click(); }
    for (const fail of ["", "set"]) {
      rest(b); b.fail = fail; b.p.liveSave(); b.$("#liveLog").textContent = "知らせ"; b.$("#liveBar").scrollTop = 0; b.$("#liveSync").click(); rest(b); b.$("#liveBar").scrollTop = 9999;
      const over = topOf(segs(b).list[0].head); rest(b); b.$("#liveSync").click(); const want = fail ? b.$("#liveWarn").getBoundingClientRect().bottom : 9;
      K.ok(over < want - 1 && Math.abs(topOf(segs(b).list[0].head) - want) <= 0.5, `${fail ? "保存できていない" : "保存できる"}: 前 ${over} → ${topOf(segs(b).list[0].head)}（合わせる所 ${want}）`); hit(b, segs(b).end);
    }
    return K.bad;
  },
  // 44 欄も案内も出ていない押しは、いまのまま（押した物が残らなくても待たない）
  outside(src) {
    const K = col(), b = paused(src).turn(844, 390); b.dom.under = () => null;
    b.all("#liveEvents button")[0].click(); works(K, b, "得点 → チーム");
    b.$("#livePk").click(); b.$('#pkKind [data-pkkind="match"]').click(); K.eq([b.p.pkState.kind, b.p.pkState.mode], ["match", false], "「⚽ PK」→「試合中のPK」");
    b.all("#pkGrid .cell")[4].click(); b.$("#pkOk").click(); K.eq(b.p.liveState.session.events.length, 2, "コース → 「○」");
    return K.bad;
  },
  // 45 同点の案内が出ている間の、試合中の PK の「○」「✕」「↩ PK取消」と、記録の入れ替わり・全画面からの戻り
  tiePk(src) {
    const K = col(), first = (b) => b.document.activeElement === b.all("#liveEnd button")[0], cell = (b) => { rest(b); b.all("#pkGrid .cell")[4].click(); rest(b); };
    const begin = () => { const b = inPk(src, 0), T = b.App.match.time; b.to(T.h1.end + 1); b.press("#liveHalf"); b.to(T.h2.end + 1); pickTeam(b, 0); return rest(b.turn(844, 390)); };
    for (const stay of [false, true]) {   // stay = 押した物が、押した所に残る形か（場所の答えを決めて見る）
      const b = begin(), after = (what) => { if (stay) works(K, b, `${what}・残る`); else held(K, b, `${what}・残らない`); rest(b); if (b.p.liveState.team !== b.App.match.teamOrder[0]) b.$("#liveTeams").children[0].click(); rest(b); };
      const same = (x) => () => { const p = x.dom.pressed; return !stay ? null : p.seen ? p : x.all("#liveBar button").find((q) => q.seen && q.textContent === p.textContent) ?? null; };
      b.dom.under = same(b); K.eq(b.shown("#liveEnd"), true, "0-0 の案内");
      const kept = b.all("#liveEnd button")[0]; cell(b); b.$("#pkNg").click(); K.eq([b.shown("#liveEnd"), b.all("#liveEnd button")[0] === kept], [true, true], "「✕」: 描き直さずに残る"); after("「✕」");
      cell(b); b.$("#pkOk").click(); K.eq(b.shown("#liveEnd"), false, "「○」で消える"); after("「○」");
      b.dom.active = null; b.$("#pkUndo").click(); K.eq([b.shown("#liveEnd"), first(b)], [true, true], "取り消しで、また出る"); after("「↩ PK取消」");
      // 出たまま、1-1 の記録に入れ替わる
      const two = [0, 1].map((i) => ({ t: 600 + i, type: "goal", team: b.App.match.teamOrder[i], label: "得点" })); b.p.liveState.session = two.reduce((s, e) => L.withEvent(s, e), b.p.liveState.session); b.p.liveRebuild();
      b.dom.active = null; b.$("#liveTeams").children[0].click(); K.eq([b.text("#liveEnd").includes("チームA 1 - チームB 1"), first(b)], [true, true], `点が替わって描き直す: ${b.text("#liveEnd")}`); after("点が替わる");
      // 「PK 戦へ」→「試合中のPK」→ チーム: 前の中身のまま、また見える
      b.all("#liveEnd button")[1].click(); rest(b); b.$('#pkKind [data-pkkind="match"]').click(); K.eq(b.shown("#liveEnd"), false, "戻っただけでは出ない"); rest(b); b.dom.active = null; b.$("#liveTeams").children[0].click(); K.eq([b.shown("#liveEnd"), first(b)], [true, false], "前の中身のまま見える"); after("案内がまた見える");
      // 選ぶ欄を開いたまま、全画面から戻る（欄がまた見える分、押した物は下へ動くので、どちらの形でも待つ）
      const c = paused(src).turn(844, 390); c.dom.under = same(c); const go = (s) => { rest(c); c.$(s).click(); };
      for (const s of ["#livePk", '#pkKind [data-pkkind="match"]', "#liveSync", '#pkKind [data-pkkind="shootout"]']) go(s); K.eq(c.shown("#liveSubPick"), false, "全画面では、欄が見えない"); go('#pkKind [data-pkkind="match"]'); K.eq(c.shown("#liveSubPick"), true, "戻ると、欄が見える"); held(K, c, `全画面から戻る・${stay ? "動いた" : "残らない"}`);
    }
    return K.bad;
  },
  // 46 縦とパソコン: 帯の送りを 1 度も書かず、待ちも無い
  upright(src) {
    const K = col();
    for (const phone of [true, false]) {
      const b = boot(src, { phone }), what = phone ? "縦" : "パソコン"; if (phone) b.press("#tlToggle"); b.press("#btnLive"); b.press("#liveStart"); b.to(b.App.match.time.h1.end + 1); b.press("#liveHalf"); b.to(93 * 60); pickTeam(b, 0); b.press("#liveStart");
      const box = b.$("#liveBar"); box.scrollTop = 39; b.dom.writes = 0; b.dom.under = () => null;   // 1 段目を終わりまで送ってから選ぶ形
      const push = (el) => { const was = snap(b); el.click({ detail: 1 }); K.ok(snap(b) !== was, `${what}: 「${el.textContent}」がすぐ効く`); };
      push(OPEN.交代(b)); K.eq(segs(b).list.map((s) => s.nums.length), [11], `${what}: 1 段目`); push(segs(b).list[0].nums[1]); K.eq([segs(b).list.map((s) => s.nums.length), segs(b).end.textContent], [[11, 7], "やめる"], `${what}: 2 段目`); push(segs(b).list[1].nums[0]);
      push(b.$("#liveSync")); push(inBar(b, "+5分")); K.eq([b.shown("#liveEnd"), b.log()], [true, "時計を 98 分に合わせました"], `${what}: 同点の案内と、知らせ`); push(inBar(b, "−5分")); push(segs(b).end); push(b.$("#liveAt")); push(inBar(b, `前半の${AT}増やす`)); push(segs(b).end);
      K.eq([b.dom.writes, box.scrollTop], [0, 39], `${what}: 帯の送り`);
    }
    return K.bad;
  },
  // 47 PK 戦の全画面から「試合中のPK」に替わったときだけ、知らせる
  kindLog(src) {
    const K = col(), b = paused(src), kind = (k) => { b.$("#liveLog").textContent = "前の知らせ"; b.press(`#pkKind [data-pkkind="${k}"]`); return b.log(); }, SAY = "試合中の PK を記録します";
    b.press("#livePk"); K.eq([kind("match"), kind("match"), kind("shootout"), kind("shootout"), kind("match")], [SAY, "前の知らせ", "PK 戦モード（Esc で戻る）", "前の知らせ", SAY], "種類のボタン");
    b.press("#livePk"); b.press("#livePk"); K.eq(b.log(), SAY, "閉じて開く: 前の知らせのまま"); b.$("#liveLog").textContent = ""; b.press("#livePk"); K.eq(b.log(), "", "閉じる");
    return K.bad;
  },
  // 48 「モデル」と「試合情報」の説明が、開いている試合に合う（#278）。字は、空白を詰めて 1 字ずつ比べる
  words(src) {
    const K = col(), b = recorded(src), pack = (s) => s.replace(/\s+/g, ""), between = (s, from, to) => { const i = s.indexOf(from), j = s.indexOf(to, i); return i < 0 || j < 0 ? "見つからない" : s.slice(i + from.length, j); };
    const NOTE = "（仮定を入れない試合を、「20人」と「pace反映」で計算したとき。終わった試合を見た値で、これからの得点を言い当てるものではありません）画面の数字と線は、ならした値なので、75 に届いて見えないことが在ります（線では、収録した試合のほとんどの得点で届きません）。";
    const FACT = {
      [BRA]: "この試合の3得点すべてで、球がゴールに着くまでに CRITICAL に届くように、式の強さを決めました。",
      [ARG]: "この試合の5得点すべてで、得点の時刻までに CRITICAL に届きます。",
      "wc2026-sf-fra-esp": "この試合の2得点すべてで、得点の時刻までに CRITICAL に届きます。",
      [FIN]: "この試合の1得点（106分）で、得点の時刻までに CRITICAL に届きます。",
    };
    const see = (what, id = null) => {
      const model = pack(b.text("#modelBody")), kids = b.$("#infoBody").children, near = (head) => { const i = kids.findIndex((x) => x.tag === "h4" && x.textContent.startsWith(head)); return kids.slice(i + 1, i + 3); };
      K.eq(between(model, "CRITICAL≥75", "ポゼッション・チェーンv2"), id ? pack(` — ${FACT[id]}${NOTE}`) : "", `${what}: 危険度の式の下`);
      K.eq(between(model, "τ=0.42）で生成—", "パスは中距離"), pack(`支配率が高いチームほど、長く続けて保持しやすくなります。${id ? "チームごとの支配率は、試合の記録に近づくように調整しています（ぴったり同じにはなりません）。" : ""}`), `${what}: 続けて保持する`);
      K.ok(between(model, "本ツールの位置づけ", "ムーブメント・エンジン").endsWith("このモデルは、収録した試合の記録（成人男子のプロの試合）に合わせて作っています。比べる値は成人男子のプロのものです。高校生の目標ではありません。"), `${what}: 比べる値`);
      const [board, table] = near("スタッツ"), [pass] = near("パスネットワーク上位");
      K.eq([board.textContent, table.tag, table.className], ["得点板の「モデルの支配率」（広い画面だけに出ます）は、モデルが作ったパス回しから数えた値です。下の表の支配率とは、違うことが在ります。", "table", "stat-table"], `${what}: 支配率の断りは、表のすぐ上`);
      K.eq(pass.textContent, "最終ラインと GK の受けは、実際より大幅に少なく出ます。", `${what}: パスの断りは、見出しのすぐ下`);
    };
    see("ブラジル–日本", BRA);
    for (const id of Object.keys(FACT).slice(1)) { b.list(id); see(id, id); }
    custom(b, customCfg({ name: "赤組", code: "RED" }, { name: "白組", code: "WHT" })); K.eq(b.App.match.meta.calibrated, false, "自作になる"); see("自作");
    b.list(BRA); see("ブラジル–日本に戻す", BRA);
    // 番号が収録した試合と同じでも、収録でなければ（calibrated が false）、収録の文を出さない
    const m = MATCHES[BRA]; b.p.setMatch({ ...m, meta: { ...m.meta, calibrated: false } }); K.eq(b.App.match.meta.id, BRA, "番号が同じ写し"); see("番号が同じ、収録でない試合");
    b.list(ARG); b.list(BRA); see("もう 1 度ブラジル–日本", BRA);
    b.press("#btnLive"); b.press("#liveStart"); K.ok(b.App.match.meta.live, "ライブになる"); see("ライブ");
    return K.bad;
  },
});

/* ---- #303 計算のしかた（pace反映／幾何のみ）を替えたあとの、仮定の結果 ---- */
// 曲線の答えを待たせて動かす。終わりに、計算のしかたを必ず pace反映 へ戻す（ほかの試験と、同じ計算の部品を使うため）
const toPace = () => RPDX.danger.setGeomOnly(false), inPace = (run) => (src) => { const K = col(); try { run(K, src); } finally { toPace(); } return K.bad; };
const give = (b, ok = () => true) => { const i = b.curves.findIndex(ok); assert.ok(i >= 0, "届ける答えが在る"); b.curves.splice(i, 1)[0](); };
const giveAll = (b) => { while (b.curves.length) give(b); };
const asks = (b, label) => b.curves.filter((x) => x.label === label && x.pre).length;   // その仮定の、結果を決める曲線を頼んだ数
const body = (b) => b.text("#outcomeBody"), WAIT = "再計算中", simChip = (b) => b.text("#simChip") + (b.$("#simChip").style.padding ? "（詰）" : "");   // （詰）= 余白を詰めた。「SIM…」の間だけ詰め、得点板の幅を替えない
const list303 = (b) => b.all("#recoveryBox .suggestion").length;
// 仮定 2 つ。どちらも実試合と中身が違う（同じだと、実試合の曲線の控えが使われ、待つ形にならない）。甲は、交代の枠が残っている（提案が出る）
const twoSc = (src) => {
  const b = recorded(src), m = b.App.match, [x, y] = m.teamOrder;
  b.App.t = 1500;
  for (const [label, T] of [["甲", x], ["乙", y]]) {
    const sc = S.fromActual(m, label); if (label === "甲") sc.subs[T] = [];
    const r = S.withFormation(m, sc, T, 0, "532"); assert.ok(r.validation.ok); r.scenario.label = label; b.App.scenario = null; b.p.refreshScenario(r.scenario);
  }
  b.press(b.all("#rosterTabs button")[0]); b.chip("甲"); b.toasts();
  return b;
};
Object.assign(CHECKS, {
  // 条件 8 の乙・16・20
  mode: inPace((K, src) => {
    let b = twoSc(src);
    K.eq([!!b.$("#btnRecovery"), simChip(b)], [true, "SIM"], "替える前: 結果が出ている");
    b.press("#btnAdvise"); K.ok(b.all("#suggestions [data-adv]").length > 0, "替える前: 交代の提案が 1 つ以上在る");
    b.curves = []; b.press("#coreGeom");
    K.ok(b.curves.length > 0, "曲線を待っている");
    K.eq([body(b).includes(WAIT), !!b.$("#btnRecovery"), simChip(b)], [true, false, "SIM…（詰）"], "替えた直後: 前の結果が消え、計算中と出る");
    K.eq(b.all("#suggestions .suggestion").length, 0, "替えた直後: 交代の提案が消える");
    giveAll(b); K.eq([body(b).includes(WAIT), !!b.$("#btnRecovery"), simChip(b)], [false, true, "SIM"], "答えが届いたら、新しい結果が出る");
    b.chip("乙"); K.eq([asks(b, "乙"), body(b).includes(WAIT), !!b.$("#btnRecovery"), simChip(b)], [1, true, false, "SIM…（詰）"], "選んでいなかった札: 計算し直す間");
    giveAll(b); K.eq([!!b.$("#btnRecovery"), simChip(b)], [true, "SIM"], "選んでいなかった札: 終わったあと");
    // 「実試合」のまま出した提案も消える。66 分 = 実試合の交代と同じ窓（ほかの分では、窓の数が足りず、提案が出ない）
    toPace();
    b = recorded(src); b.press(b.all("#rosterTabs button")[0]); b.App.t = S.minuteToT(b.App.match, 66); b.press("#btnAdvise");
    K.eq([b.App.scenario, b.all("#suggestions [data-adv]").length > 0], [null, true], "「実試合」のまま、交代の提案が 1 つ以上在る");
    b.curves = []; b.press("#coreGeom"); K.eq(b.all("#suggestions .suggestion").length, 0, "「実試合」のまま替えた直後: 交代の提案が消える"); giveAll(b);
    // 計算のしかたを替えずにライブを閉じた道は、結果が在るまま計算し直す。得点板は仮定の点なので「SIM」
    toPace();
    b = twoSc(src); b.press("#btnLive"); b.curves = []; b.press("#liveExit");
    K.eq([body(b).includes(WAIT), !!b.App.scenario.outcome, simChip(b)], [true, true, "SIM"], "替えずにライブを閉じた直後");
    giveAll(b); K.eq([body(b).includes(WAIT), simChip(b)], [false, "SIM"], "替えずにライブを閉じ、終わったあと");
  }),
  // 条件 10 ライブの間に替える
  liveMode: inPace((K, src) => {
    for (const back of [false, true]) {
      toPace();
      const what = back ? "替えて戻してから閉じる" : "替えて閉じる", b = twoSc(src), [one, two] = b.App.scenarios, was = [one.outcome, two.outcome];
      b.press("#btnLive"); b.press("#coreGeom"); if (back) b.press("#corePace");
      b.curves = []; b.press("#liveExit");
      K.ok(b.App.scenario === one && b.App.scenarios[1] === two, `${what}: 仮定が戻る`);
      K.eq([asks(b, "甲") + b.curves.filter((x) => x.label === "甲" && !x.pre).length, asks(b, "甲"), body(b).includes(WAIT)], [1, back ? 0 : 1, true], `${what}: 選んでいた仮定は、閉じたときに計算し直す`);
      giveAll(b); K.ok(one.outcome && one.outcome !== was[0] && !body(b).includes(WAIT), `${what}: 選んでいた仮定に、新しい結果が付く`);
      b.chip("乙");
      K.eq([asks(b, "乙"), body(b).includes(WAIT)], back ? [0, false] : [1, true], `${what}: 選んでいなかった札の計算`);
      giveAll(b); K.eq([!!two.outcome, two.outcome === was[1]], [true, back], `${what}: 選んでいなかった札の結果`);
    }
  }),
  // 条件 15 「巻き返し案」
  recovery: inPace((K, src) => {
    let b = twoSc(src); b.press("#btnRecovery"); b.toasts();
    K.eq([b.plans, list303(b)], [1, 1], "替えなければ、一覧が出る");
    for (const [what, go] of [["計算のしかた", (x) => { x.curves = []; x.press("#coreGeom"); }], ["計算のしかた（答えも届く）", (x) => x.press("#coreGeom")], ["札", (x) => x.chip("乙")], ["実試合の札", (x) => x.chip("実試合")]]) {
      toPace();
      b = twoSc(src); b.press("#btnRecovery"); go(b);
      const before = b.$("#outcomeBody").outer; let err = null; try { b.toasts(); } catch (e) { err = e.message; }
      K.eq([err, b.plans, list303(b), b.$("#outcomeBody").outer === before], [null, 0, 0, true], `30 ミリ秒の前に、${what}を替えた`);
    }
    // 実試合の線より先に、仮定の結果が出たあと。setCore の続きで、開いた一覧が消えない
    toPace();
    b = twoSc(src); b.curves = []; b.press("#coreGeom"); b.chip("甲");
    give(b, (x) => x.label === "甲" && x.pre); b.press("#btnRecovery"); b.toasts(); K.eq(list303(b), 1, "一覧が開く");
    K.ok(b.curves.some((x) => x.label === "実試合"), "実試合の線は、まだ届いていない");
    giveAll(b); K.eq([list303(b), asks(b, "甲")], [1, 0], "実試合の線が届いても、一覧が残る");
  }),
  // 条件 18 の乙 「実試合」のまま断られる交代と、続けて合格する交代
  refused: inPace((K, src) => {
    const b = recorded(src), m = b.App.match, MIN = 66 /* 実試合の交代と同じ窓。ほかの分では、窓の数が足りず、合格する組が無い */, can = (T, o, i) => S.withSub(m, S.fromActual(m, "x"), T, { t: S.minuteToT(m, MIN), out: o.no, in: i.no }).validation;
    // 交代の決まりで断られる組（理由が 1 つ）と、合格する組を、実試合の名簿から探す
    const pairs = m.teamOrder.flatMap((T) => m.teams[T].squad.flatMap((o) => m.teams[T].squad.filter((i) => i !== o).map((i) => ({ T, o, i, v: can(T, o, i) })))), no = pairs.find((x) => x.v.errors.length === 1), yes = pairs.find((x) => x.v.ok);
    K.ok(no && yes, "断られる組と、合格する組が在る"); if (!no || !yes) return;
    const sub = ({ T, o, i }) => { b.App.pickOut = { team: T, no: o.no, ja: o.ja }; b.App.pickIn = { team: T, no: i.no, ja: i.ja }; b.$("#subMin").value = String(MIN); b.press("#subApply"); };
    const chips = b.$("#scenarioChips").outer; b.toasts(); b.curves = [];
    sub(no);
    K.eq([b.text("#subErrors").split("⚠").length - 1, b.toasts(), b.App.scenario, b.App.scenarios.length, b.$("#scenarioChips").outer === chips, b.curves.length], [1, [], null, 0, true, 0], `断られる交代: ${b.text("#subErrors")}`);
    sub(yes);
    K.eq([b.text("#subErrors"), b.App.scenarios.length, b.App.scenario && b.App.scenario === b.App.scenarios[0], b.App.scenario?.label, asks(b, "シナリオ 1")], ["", 1, true, "シナリオ 1", 1], "続けて合格する交代");
    giveAll(b); K.ok(!!b.App.scenario?.outcome, "結果が付く");
  }),
});

test("#303 計算のしかたを替えると、前の結果と交代の提案がすぐ消えて「SIM…」になり、計算が終わると新しい結果が出る", () => { assert.deepEqual(CHECKS.mode(UI), []); });
test("#303 ライブの間に計算のしかたを替えても、閉じたあと、どの仮定の結果も、いまの計算のしかたの物になる", () => { assert.deepEqual(CHECKS.liveMode(UI), []); });
test("#303 「巻き返し案」: 計算の前に札か計算のしかたを替えたら、何も書かない。開いた一覧は、あとから届く線で消えない", () => { assert.deepEqual(CHECKS.recovery(UI), []); });
test("#303 「実試合」のまま断られた交代は、仮定を残さない。続けて合格した交代で、仮定がちょうど 1 つできる", () => { assert.deepEqual(CHECKS.refused(UI), []); });
test("#278 モデルと試合情報の説明: 試合を替えるとその試合の文になり、自作とライブには収録の文が出ない", () => { assert.deepEqual(CHECKS.words(UI), []); });
test("#208 ライブ: 開いて得点を入れて閉じると、開く前の試合・時刻・仮定・名簿の札・目線・画角に、画面ごと戻る", () => { assert.deepEqual(CHECKS.back(UI), []); });
test("#208 ライブ: 編集の途中で開くと編集は閉じ、閉じると、動かした位置と「元に戻す」が続きに戻る", () => { assert.deepEqual(CHECKS.edit(UI), []); });
test("#208 試合の切り替え: 編集を開いたまま替えても、画面が止まらず、編集が残らない", () => { assert.deepEqual(CHECKS.editSwitch(UI), []); });
test("#208 ライブ: 別の試合へ替えるとライブが終わる。記録を保存できないときだけ、替えずに訳を出す（一覧・既定に戻る・取り込み）", () => { assert.deepEqual(CHECKS.leave(UI), []); });
test("#208 ライブ: 試合を替えない訳と、編集を開かない訳は、見える所まで送る。ほかの知らせでは送らない", () => { assert.deepEqual(CHECKS.sent(UI), []); });
test("#208 ライブ: 閉じたときの知らせと、保存できていない間の「⚠」が、場面のとおりに出る", () => { assert.deepEqual(CHECKS.exit(UI), []); });
test("#208 ライブ: 作り直しが途中で止まった記録は、端末の保存を上書きしない", () => { assert.deepEqual(CHECKS.broken(UI), []); });
test("#208 ライブ: 一覧か「既定に戻る」で開く前の試合を選ぶと、閉じたときと同じに戻る", () => { assert.deepEqual(CHECKS.backByList(UI), []); });
test("#208 ライブ: 名簿の差し替え・続きから・延長では終わらず、控えも替わらない", () => { assert.deepEqual(CHECKS.stay(UI), []); });
test("#208 ライブ: 閉じると、交代の小さい欄と同点の案内が、次のライブに残らない", () => { assert.deepEqual(CHECKS.rest(UI), []); });
test("#208 ライブ: PK の全画面のまま閉じても、試合を替えても、PK の画面が残らない", () => { assert.deepEqual(CHECKS.pk(UI), []); });
test("#208 試合の切り替え: 得点の見直しの途中でも、時刻が跳ばず、助言と名簿の編集の行が残らない", () => { assert.deepEqual(CHECKS.replay(UI), []); });
test("#208 編集: ライブ中は、ボタン・URL・取り込みのどれからも開かず、訳を出す。ライブでなければ、開いて終われる", () => { assert.deepEqual(CHECKS.guard(UI), []); });
test("#208 ライブ: URL から始めても再生が始まらず、閉じると、開いていた試合に戻る", () => { assert.deepEqual(CHECKS.url(UI), []); });
test("#266 選手の編集: 選手・試合・仮定・名簿を替えると欄が閉じ、書きかけが在ったときだけ知らせる", () => { assert.deepEqual(CHECKS.form(UI), []); });
test("#266 選手の編集: 開いたときの試合・仮定・選手と 1 つでも違えば、入れずに閉じて訳を出す", () => { assert.deepEqual(CHECKS.same(UI), []); });
test("#266 選手の編集: 退場は、札・入る時刻・知らせの 3 つが同じ時刻になる", () => { assert.deepEqual(CHECKS.dismiss(UI), []); });
test("#266 選手の編集: ふつうの適用・リセット・退場でできる仮定は、前の版と同じ", () => { assert.deepEqual(CHECKS.usual(UI), []); });
test("#208・#266 閉じたあとのフォーカスが、画面に見えている続きの場所へ移る", () => { assert.deepEqual(CHECKS.focus(UI), []); });
test("#314 陣形の数: 200 個を超える物は、6 つの道のどれでも訳を出して開かず、いまの試合・仮定・記録・端末の保存が変わらない。200 個は開く", () => { assert.deepEqual(CHECKS.crowd(UI), []); });
test("#314 陣形の数: 「陣形を適用」で 200 個を超えるときは、赤い知らせを 1 つ出し、仮定が変わらない", () => { assert.deepEqual(CHECKS.full(UI), []); });
test("#297 横向きの並びが見る印（試合中の PK・保存できていない）は、閉じても、試合を替えても、残らない", () => { assert.deepEqual(CHECKS.marks(UI), []); });
test("#297 絵の場所の大きさが替わったら、見張りの中でなく、次の 1 コマの頭で 1 回だけ描き直す", () => { assert.deepEqual(CHECKS.fit(UI), []); });
test("#297 ライブ中に断る訳は、横向きで帯の知らせが隠れているときだけ、画面の下の知らせにも出す", () => { assert.deepEqual(CHECKS.refuse(UI), []); });
test("#297 絵の場所の大きさを合わせたあと、PSY を切っていても、PSY の線が残る", () => { assert.deepEqual(CHECKS.psy(UI), []); });
test("#297 時間軸の吹き出しは、右の欄の後ろにも、画面の左の外にも出ない", () => { assert.deepEqual(CHECKS.tip(UI), []); });
test("#265 試合中の PK: 記録と取り消しで、得点板がその場で変わる。PK 戦では試合を作り直さない", () => { assert.deepEqual(CHECKS.rebuild(UI), []); });
test("#265 試合中の PK: キッカーと GK の一覧・見出し・集計・粒のゴール・記録が、どれも選んだチーム", () => { assert.deepEqual(CHECKS.team(UI), []); });
test("#265 試合中の PK: チームを選んでいなければ、記録せずに訳を出し、押したコース・助走・GK を残す", () => { assert.deepEqual(CHECKS.none(UI), []); });
test("#265 試合中の PK: キッカーを選ばなければ、点だけが入り、だれの得点にもならない", () => { assert.deepEqual(CHECKS.nobody(UI), []); });
test("#265 PK の欄: 助走と GK の光は記録のあとに消え、「記録する」「見る範囲」の光は残る", () => { assert.deepEqual(CHECKS.lights(UI), []); });
test("#265 PK の欄: 選んだキッカーと GK は、作り直しで残り、チーム・種類・本目が替わると既定に戻る", () => { assert.deepEqual(CHECKS.keep(UI), []); });
test("#265 PK の欄: 開いたままの取り消しと名前の差し替えで、集計と一覧が替わる", () => { assert.deepEqual(CHECKS.refresh(UI), []); });
test("#265 PK の欄: 試合中の PK では、PK 戦の点と順番を出さない", () => { assert.deepEqual(CHECKS.hide(UI), []); });
test("#265 同点の案内: 点が替わると、ボタンと点を出し直す。「PK 戦へ」で一覧が順番のチームになる", () => { assert.deepEqual(CHECKS.end(UI), []); });
test("#265 試合中の PK: 欄の作り直しが途中で止まった記録は、端末の保存を上書きしない", () => { assert.deepEqual(CHECKS.stuck(UI), []); });
test("#265 試合中の PK: 記録しても取り消しても、欄とライブが開いたまま", () => { assert.deepEqual(CHECKS.open(UI), []); });
test("#265 時間軸: 「前／次の出来事」は、試合中の PK に止まり（○ も ✕ も）、PK 戦の 1 本には止まらない", () => { assert.deepEqual(CHECKS.steps(UI), []); });
test("#333 横向きのライブ: 交代・時計合わせ・アディショナルタイムの欄は、開いた直後も、入る選手の段が出た直後も、見出し・番号・終わりのボタンを送らずに押せる", () => { assert.deepEqual(CHECKS.reach(UI), []); });
test("#333 横向きのライブ: 時計合わせとアディショナルタイムを続けて押す間、押しているボタンが動かない", () => { assert.deepEqual(CHECKS.steady(UI), []); });
test("#333 横向きのライブ: 欄を開いたまま前半の終わりに届いても、押しているボタンが動かない。打ち消せなければ 0.4 秒待つ", () => { assert.deepEqual(CHECKS.half(UI), []); });
test("#333 横向きのライブ: 欄を開いたまま同点で終わりに届くと、帯は動かさずに知らせ、閉じると案内の全部が見える", () => { assert.deepEqual(CHECKS.tie(UI), []); });
test("#333 横向きのライブ: 押した物がその場所から無くなったら、0.4 秒は帯のどのボタンも効かない。残っていれば待たない", () => { assert.deepEqual(CHECKS.hold(UI), []); });
test("#333 横向きのライブ: 試合中の PK の間に欄を閉じても、2 度押しがコースや「○」「✕」に入らない", () => { assert.deepEqual(CHECKS.pkShut(UI), []); });
test("#333 横向きのライブ: 試合中の PK の間は、保存できていない 1 行のすぐ下に、欄の見出しを合わせる", () => { assert.deepEqual(CHECKS.pkTop(UI), []); });
test("#333 横向きのライブ: 欄も案内も出ていない押しは、続けて押せる", () => { assert.deepEqual(CHECKS.outside(UI), []); });
test("#333 横向きのライブ: 同点の案内が出ている間の PK の記録・取り消し・全画面からの戻りも、同じ決まりで待つ", () => { assert.deepEqual(CHECKS.tiePk(UI), []); });
test("#333 縦とパソコンのライブ: 帯の送りを 1 度も書かず、続けて押せる", () => { assert.deepEqual(CHECKS.upright(UI), []); });
test("#333 PK の欄: PK 戦の全画面から「試合中のPK」に替わったときだけ、知らせが替わる", () => { assert.deepEqual(CHECKS.kindLog(UI), []); });
