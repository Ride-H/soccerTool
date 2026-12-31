// #292 時刻を動かす入口: 得点のスローの途中で時刻を動かしたら、先にスローを終え、選んだ時刻から、元の速さ・元の視点で続ける。
// 台は uibench.mjs（ui.mjs をそのまま、小さい偽の画面の上で動かす）。スローは手で置かず、得点の少し前から再生して、本当に始めさせる。
import { test } from "node:test";
import assert from "node:assert/strict";
import { MATCHES } from "./load.mjs";
import { UI, boot, col, recorded, custom, customCfg, BRA, ARG, FIN } from "./uibench.mjs";

const M = MATCHES[BRA], END = M.time.h2.end, STEP = 0.1;   // STEP = 台の 1 コマで進む秒（loop が 0.1 秒で頭打ちにする）
const at = (type, no) => M.events.find((e) => e.type === type && e.no === no).t;
const GOAL = at("goal", 24), BEFORE = at("yellow", 5), LATER = at("yellow", 25);   // 日本の 1 点目・その前の警告・終わり近くの警告
const near = (a, b) => Math.abs(a - b) < 1e-6;

/* ------------------------------ 動かす ------------------------------ */
const canvas = (b, kind, x) => { for (const f of b.$("#tlCanvas").on[kind]) f({ clientX: x, clientY: 0, pointerId: 1 }); };   // 台の時間軸は、左 0・幅 100
const touch = (b, x) => { canvas(b, "pointerdown", x); canvas(b, "pointerup", x); };
const row = (b, t) => { b.press("#btnInfo"); const r = b.all("#infoBody [data-jump]").find((d) => +d.dataset.jump === t); assert.ok(r, `試合情報に ${t} 秒の行が在る`); return r; };
const run = (b, n) => { for (let i = 0; i < n; i++) assert.equal(b.step(), "描けた"); };
// 選んだ画角は「ゴール裏」。得点の 4 秒前から再生し、スローに入った所で返す。before = 入る直前の時刻
const slow = (src, { speed = 12, held = false } = {}) => {
  const b = recorded(src);
  b.press('#viewbar [data-cam="goal"]'); b.press(b.all("#speedGrp button").find((x) => x.textContent === `×${speed}`));
  b.App.t = GOAL - 4;
  if (held) canvas(b, "pointerdown", ((GOAL - 4) / END) * 100);   // 時間軸を押さえたまま
  b.press("#btnPlay");
  for (let i = 0; i < 60 && !b.App.replay; i++) { b.before = b.App.t; run(b, 1); }
  assert.deepEqual(look(b), [true, 1.2, "replay", true, true, "❚❚ 停止"], "スローに入った（入らなければ、この試験は何も見ていない）");
  run(b, 3);
  return b;
};
// スローか・速さ・いちばん後に頼んだ画角・札・再生中か・ボタンの字
const look = (b) => [!!b.App.replay, b.App.speed, b.cams.at(-1), b.shown("#replayBadge"), b.App.playing, b.text("#btnPlay")];
const NORMAL = [false, 12, "goal", false, true, "❚❚ 停止"], STOPPED = [false, 12, "goal", false, false, "▶ 再生"];

// 時刻を動かす入口。[名前, 動かし方, 行くはずの時刻（seen = 押したときに見えていた時刻）]
const ENTRIES = [
  ["前", (b) => b.press("#btnPrevEv"), () => BEFORE],
  ["次", (b) => b.press("#btnNextEv"), () => GOAL],   // スローの始めは、得点より前の時刻を見ている
  ["時間軸の前のほう", (b) => touch(b, 10), () => END * 0.1],
  ["時間軸の後ろのほう", (b) => touch(b, 60), () => END * 0.6],
  ["←", (b) => b.key("ArrowLeft"), (seen) => seen - 15],
  ["→", (b) => b.key("ArrowRight"), (seen) => seen + 15],
  ["試合情報のイベントの行", (b) => b.press(row(b, LATER)), () => LATER - 8],
];

/* ------------------------------ 確かめ（ui.mjs の文を受け取り、合わない所の一覧を返す） ------------------------------ */
const CHECKS = {
  // 元の速さ・元の視点・札なし。再生は続く
  back(src) {
    const K = col();
    for (const [what, act] of ENTRIES) { const b = slow(src); act(b); K.eq(look(b), NORMAL, what); }
    const b = slow(src, { held: true }); canvas(b, "pointermove", 10); K.eq(look(b), NORMAL, "時間軸をなぞる");
    return K.bad;
  },
  // 押した所へ行き、そこから元の速さで進む
  place(src) {
    const K = col(), go = (what, b, act, want) => {
      const t = want(b.App.t); act(b); K.ok(near(b.App.t, t), `${what}: 押した直後 ${b.App.t} ≠ ${t}`);
      run(b, 3); K.ok(near(b.App.t, t + 3 * STEP * 12), `${what}: 3 コマあと ${b.App.t} ≠ ${t + 3 * STEP * 12}`);
    };
    for (const [what, act, want] of ENTRIES) go(what, slow(src), act, want);
    go("時間軸をなぞる", slow(src, { held: true }), (b) => canvas(b, "pointermove", 10), () => END * 0.1);
    return K.bad;
  },
  // 止めたすぐあと（次のコマの前）に動かすと、止まったまま、押した所に居る
  paused(src) {
    const K = col();
    for (const [what, act, want] of ENTRIES) {
      const b = slow(src), t = want(b.App.t); b.press("#btnPlay"); act(b); run(b, 3);
      K.eq(look(b), STOPPED, what); K.ok(near(b.App.t, t), `${what}: ${b.App.t} ≠ ${t}`);
    }
    return K.bad;
  },
  // 何も押さなければ、終わりに、元の時刻・速さ・視点へ戻る
  alone(src) {
    const K = col();
    for (const speed of [12, 30]) {
      const b = slow(src, { speed }), t = b.before + STEP * speed;
      for (let i = 0; i < 200 && b.App.replay; i++) run(b, 1);
      K.eq(look(b), [false, speed, "goal", false, true, "❚❚ 停止"], `×${speed}`); K.ok(near(b.App.t, t), `×${speed}: ${b.App.t} ≠ ${t}`);
      run(b, 2); K.ok(near(b.App.t, t + 2 * STEP * speed), `×${speed}: 続きから進む`);
    }
    return K.bad;
  },
  // 停止・試合の切り替え
  leave(src) {
    const K = col(); let b = slow(src); const t = b.before + STEP * 12;
    b.press("#btnPlay"); run(b, 1); K.eq(look(b), STOPPED, "停止"); K.ok(near(b.App.t, t), `停止: 得点の所へ戻る ${b.App.t} ≠ ${t}`);
    b = slow(src); b.list(ARG); K.eq([b.App.t, ...look(b).slice(0, 4)], [0, ...NORMAL.slice(0, 4)], "試合を替える");
    return K.bad;
  },
  // 編集を始める: 見えていたコマを開き、俯瞰のまま。次のコマでも、時刻と視点が動かない
  edit(src) {
    const K = col(), b = slow(src), seen = b.App.t, want = [false, 12, "tactical", false, false, "▶ 再生"];
    b.press("#btnEdit"); K.eq([b.App.editFrame.t, b.App.t], [seen, seen], "開いた直後の時刻"); K.eq(look(b), want, "開いた直後");
    run(b, 2); K.eq([b.App.editFrame.t, b.App.t], [seen, seen], "2 コマあとの時刻"); K.eq(look(b), want, "2 コマあと");
    return K.bad;
  },
  // スローでないとき: 視点も速さも触らない（自分で動かしたカメラを、時刻を動かすたびに戻さない）
  plain(src) {
    const K = col();
    for (const [what, act] of ENTRIES) {
      const b = recorded(src); b.App.t = GOAL - 4; b.App.speed = 30; const n = b.cams.length; act(b); run(b, 1);
      K.eq([b.cams.length - n, b.App.speed, b.App.playing], [0, 30, false], what);
    }
    return K.bad;
  },
  // 0 から試合の終わりの間に収まる
  range(src) {
    const K = col(), b = recorded(src), go = (what, from, act, want) => { b.App.t = from; act(); K.eq(b.App.t, want, what); };
    go("← 始まりの近く", 5, () => b.key("ArrowLeft"), 0); go("→ 終わりの近く", END - 5, () => b.key("ArrowRight"), END);
    go("時間軸の左の外", 900, () => touch(b, -20), 0); go("時間軸の右の外", 900, () => touch(b, 150), END);
    const s = slow(src); touch(s, 150); run(s, 2); K.eq([s.App.t, ...look(s)], [END, ...STOPPED], "スローの途中に、時間軸の右の外");   // 終わりで止まる（得点の所へ戻らない）
    const r = row(b, LATER); r.dataset.jump = "3"; go("始まって 3 秒の行", 900, () => b.press(r), 0);
    return K.bad;
  },
};

test("#292 スローの途中で時刻を動かすと、元の速さと元の視点に戻り、札が消える（前・次・時間軸・矢印・イベントの行）", () => { assert.deepEqual(CHECKS.back(UI), []); });
test("#292 スローの途中で時刻を動かすと、前へも後ろへも押した所へ行き、そこから元の速さで進む", () => { assert.deepEqual(CHECKS.place(UI), []); });
test("#292 スローを止めたすぐあとに時刻を動かすと、止まったまま、押した所に居る", () => { assert.deepEqual(CHECKS.paused(UI), []); });
test("#292 スローの間に何も押さなければ、元の時刻・速さ・視点に戻って進む", () => { assert.deepEqual(CHECKS.alone(UI), []); });
test("#292 スローの途中で停止しても、試合を替えても、札・速さ・視点が残らない", () => { assert.deepEqual(CHECKS.leave(UI), []); });
test("#292 スローの途中で編集を始めると、見えていたコマを俯瞰で開き、次のコマでも時刻と視点が動かない", () => { assert.deepEqual(CHECKS.edit(UI), []); });
test("#292 スローでないときに時刻を動かしても、視点と速さは変わらない", () => { assert.deepEqual(CHECKS.plain(UI), []); });
test("#292 時刻を動かす入口は、どれも 0 から試合の終わりの間に収まる", () => { assert.deepEqual(CHECKS.range(UI), []); });

/* ------------------------------ 時刻を書く所の一覧 ------------------------------ */
// 時刻（App.t）に書いてよい所。利用者が時刻を動かす操作は、どれも seek を通す。
// ここに無い所が出たら、まず seek を通せないかを見る。足すのは、スローが始まりえない所か、先に終えている所だけ。
const WRITERS = {
  seek: "入口", boot: "URL の t（開いたときだけ）", loop: "再生で進む", setMatch: "試合を替える（先にスローを終える）",
  maybeGoalReplay: "スローの始め", endGoalReplay: "スローの終わり", liveTick: "ライブの時計", pkEnterMode: "PK 戦に入る", pkExitMode: "PK 戦から戻る",
  openFrame: "編集のファイルを開く（編集を始めるときに、スローを終えている）", "#editReplay": "編集からの作り直し（編集の間は、スローが始まらない）",
};
const WRITE = /\bApp\.t\s*(?:=(?!=)|(?:\*\*|&&|\|\||\?\?|[-+*/%])=|\+\+|--)|(?:\+\+|--)\s*App\.t\b/g;
// 書いている所の持ち主 = その行から上へ見て、始めに出る、字下げ 2 つの定義か部品
const ownerOf = (lines, i) => {
  for (; i >= 0; i--) {
    const m = /^  (?:(?:const|let|function) (\w+)|\$\("(#[\w-]+)"\)|(window\.addEventListener\("\w+")|(\(\(\) =>))/.exec(lines[i]);
    if (m) return m[1] ?? m[2] ?? m[3] ?? m[4];
  }
  return "（持ち主なし）";
};
// 一覧に無い所（行の番号つき）と、一覧に在るのに無くなった所。持ち主は見立てなので、行の番号のほうを見る
const offList = (re, names) => {
  const left = [...names], lines = UI.split("\n");
  const odd = lines.flatMap((l, i) => [...l.matchAll(re)].map(() => [ownerOf(lines, i), i + 1])).filter(([n]) => { const k = left.indexOf(n); if (k >= 0) left.splice(k, 1); return k < 0; });
  return [...odd.map(([n, i]) => `${i} 行目: 一覧に無い所（${n} の中か、すぐ下）`), ...left.map((n) => `${n}: 書く所が無くなった`)];
};
test("#292 時刻を書く所は、決めた所だけ（利用者が動かす操作は seek を通す）", () => {
  assert.deepEqual(offList(WRITE, Object.keys(WRITERS)), []);
  // 別の書き方で、上の数え方をすり抜けない
  for (const [what, re] of [["App[…] への書き込み", /\bApp\s*\[[^\]]*\]\s*=(?!=)/], ["まとめて書く", /Object\.assign\(\s*App\s*,/], ["App の別の名前", /=\s*App\s*[;,)]/]]) assert.doesNotMatch(UI, re, what);
});

/* ------------------------------ #296 試合の終わりで「▶ 再生」を押すと、始めから ------------------------------ */
const TOGGLES = [["「▶ 再生」のボタン", (b) => b.press("#btnPlay")], ["空白のキー", (b) => b.key("Space")]];
const now = (b) => [b.App.t, b.App.playing, b.text("#btnPlay")];
const endOf = (b) => { const T = b.App.match.time; return (T.h4 || T.h3 || T.h2).end; };
const ON = "❚❚ 停止", OFF = "▶ 再生";
// 終わりの 1 秒前から再生し、着いて止まった所で返す（時刻を終わりに置くだけにせず、本当に着かせる）
const finish = (b) => {
  b.App.t = endOf(b) - 1; b.press("#btnPlay");
  for (let i = 0; i < 20 && b.App.playing; i++) run(b, 1);
  assert.deepEqual(now(b), [endOf(b), false, OFF], "終わりに着いて止まった（着かなければ、この試験は何も見ていない）");
  return b;
};
const AT_END = {
  // 延長なし・延長あり・自作の試合で、2 つの入口とも、始めから進む
  restart(src) {
    const K = col();
    for (const [game, open] of [["延長なし", () => recorded(src)], ["延長あり", () => recorded(src, { id: FIN })], ["自作", () => custom(recorded(src), customCfg())]])
      for (const [how, act] of TOGGLES) {
        const b = finish(open()); act(b); K.eq(now(b), [0, true, ON], `${game}・${how}: 押した直後`);
        run(b, 3); K.ok(near(b.App.t, 3 * STEP * 12) && b.App.playing, `${game}・${how}: 3 コマあと ${now(b)}`);
      }
    return K.bad;
  },
  // 終わりに着いても、自分からは戻らない。終わりへ跳んだすぐあと（次のコマの前）に停止を押しても、終わりに居る
  stay(src) {
    const K = col(); let b = finish(recorded(src)); run(b, 10); K.eq(now(b), [END, false, OFF], "着いてから 10 コマ");
    for (const [how, act] of TOGGLES) {
      b = recorded(src); b.App.t = 900; b.press("#btnPlay"); run(b, 1); touch(b, 150); act(b); K.eq(now(b), [END, false, OFF], `${how}: 終わりへ跳んで、すぐ停止`);
    }
    return K.bad;
  },
  // 終わりより先の時刻の URL を開いただけでは、始めへ跳ばない
  url(src) {
    const K = col(), b = boot(src, { search: `?match=${BRA}&t=99999` }); b.toasts();   // 起動の終わりの待ちを進める（ここで、起動の再生が始まる）
    K.eq(now(b), [END, true, ON], "起動の再生が始まった直後"); run(b, 5); K.eq(now(b), [END, false, OFF], "5 コマあと");
    return K.bad;
  },
  // 途中では、いままでどおり（前半と後半）
  middle(src) {
    const K = col();
    for (const t of [900, 4000]) for (const [how, act] of TOGGLES) {
      const b = recorded(src), what = `${t} 秒・${how}`; b.App.t = t; act(b); K.eq(now(b), [t, true, ON], `${what}: 再生`);
      run(b, 3); const u = b.App.t; K.ok(near(u, t + 3 * STEP * 12), `${what}: 進む ${u}`); act(b); run(b, 2); K.eq(now(b), [u, false, OFF], `${what}: 停止`);
      act(b); K.eq(now(b), [u, true, ON], `${what}: 続きから`);
    }
    return K.bad;
  },
  // ライブの間は、試合の終わりで押しても、時刻は時計のまま
  live(src) {
    const K = col();
    for (const [how, act] of TOGGLES) {
      const b = recorded(src); b.press("#btnLive"); b.press("#liveStart"); const T = b.App.match.time; b.to(T.h1.end + 1); b.press("#liveHalf"); b.to(T.h2.end + 30);
      K.eq(b.App.t, T.h2.end, `${how}: 時計が終わりに居る`); act(b); K.eq(b.App.t, T.h2.end, `${how}: 押した直後`); run(b, 2); K.eq(b.App.t, T.h2.end, `${how}: 2 コマあと`);
    }
    return K.bad;
  },
};
test("#296 試合の終わりで「▶ 再生」か空白のキーを押すと、始めから再生する（延長なし・延長あり・自作の試合）", () => { assert.deepEqual(AT_END.restart(UI), []); });
test("#296 終わりに着いたら止まったままで、自分からは始めに戻らない", () => { assert.deepEqual(AT_END.stay(UI), []); });
test("#296 終わりの時刻の URL を開いただけでは、始めに戻らない", () => { assert.deepEqual(AT_END.url(UI), []); });
test("#296 途中の再生と停止では、時刻が跳ばない", () => { assert.deepEqual(AT_END.middle(UI), []); });
test("#296 ライブの間は、終わりで押しても時刻が時計のまま", () => { assert.deepEqual(AT_END.live(UI), []); });

// 再生と停止を替えてよい所。人が押す操作は togglePlay を通す（通さないと、終わりで押しても進まない）
const PLAYERS = ["togglePlay", "setPlaying", "boot", "loop", "setEditMode", "liveRebuild", "liveEnter", "liveExit", "pkEnterMode", "pkExitMode"];
test("#296 再生と停止を替える所は、決めた所だけ（人が押す操作は togglePlay を通す）", () => {
  const SET = /\bsetPlaying\s*\(|\bApp\.playing\s*(?:=(?!=)|(?:&&|\|\||\?\?|[&|^])=)/g;
  assert.deepEqual(offList(SET, PLAYERS), []);
  assert.doesNotMatch(UI, /=\s*setPlaying\s*[;,)]/, "setPlaying を、別の名前や押した時の関数にしない");
});
