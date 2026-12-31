// SEC-01・SEC-02: 表示の試験（rpdx/tools/sec-probe.mjs）が、印を入れる欄を、だまって外さないことを確かめる。
// 選び方は小さい見本で見る（ブラウザーなし）。本物の見本の計画は、表示の試験の中で見る。
import { test } from "node:test";
import assert from "node:assert/strict";
import * as P from "../tools/sec-probe.mjs";
import * as LISTS from "./secfields.mjs";

const has = (o, k) => Object.hasOwn(o, k);
const clone = (o) => structuredClone(o);

/* ---- 小さい見本 ---- */
// 外から来た文字がキーになる入れ物を 1 つずつと、決まった名前のキー 20 個。
// a と b はどちらかが要る（組み合わせ）・only は 1 つでも替えると断る・gate は画面と同じ経路だけが断る・min は 20 文字まで・num は数だけ
const plain = (from, to) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, i) => [`k${from + i}`, "x"]));
const DOC = {
  a: "x", ...plain(1, 9), b: "x", ...plain(10, 20), only: "x", gate: "x", min: "1'", num: 3,
  home: { xi: { GK: 1 } }, assign: { LB: 2 }, tweaks: { AAA: { LCB: { dx: 1 } } }, stats: [{ key: "s", AAA: "1" }],
  attrOverrides: { AAA: { 7: { pac: 80 } } }, nameOverrides: { AAA: { 7: { ja: "x" } } },
};
const teamsOk = (d) => ["tweaks", "attrOverrides", "nameOverrides"].every((k) => !has(d, k) || Object.keys(d[k]).every((x) => x.length <= 6));
const shape = (d) => (has(d, "a") || has(d, "b")) && has(d, "only") && (!has(d, "min") || String(d.min).length <= 20) && (!has(d, "num") || typeof d.num === "number")
  && (!has(d, "home") || !has(d.home, "xi") || has(d.home.xi, "GK")) && teamsOk(d);
const full = (d) => shape(d) && has(d, "gate");
const ACC = { shape, full, made: (d) => [d] };
const entry = (docs = { d: DOC }, acc = ACC, more = {}) => ({ key: "t1", docs, accept: Object.fromEntries(Object.keys(docs).map((k) => [k, acc])),
  loads: (m) => ["all", "keys", "ok"].map((k) => ({ url: JSON.stringify(m[k]) })).concat({ url: m.name.join(" ") }), ...more });
const listsOf = (e, plan) => {
  const t = P.tallyOf(e, plan), per = (f) => Object.fromEntries(Object.entries(t).map(([dk, x]) => [`t1/${dk}`, f(x)]));
  return clone({ PLAN: { t1: { ...(e.names ? { names: e.names } : {}), docs: Object.fromEntries(Object.entries(t).map(([dk, x]) => [dk, x.plan])) } },
    MAY_DROP: per((x) => x.drop.map((r) => [...r, "訳"])), MUST_MARK: per((x) => x.must) });
};
const judge = (e, plan, lists) => P.judgePlan([e], { t1: plan }, lists, { known: ["t1"] });
const endLine = (j) => P.line("印の計画", ...P.planLine(j));
// 不合格の行が出ること（表示の試験は、この行の 2 つの数が違えば終了 1 にする）
const fails = (j, re) => { assert.equal(j.ok, false); assert.match(endLine(j), / 不合格（/); assert.match(j.why.join("\n"), re); };

const E1 = entry(undefined, undefined, { names: 2 });
const BASE = P.planMarks(E1), LIST = listsOf(E1, BASE);
const outOf = (plan, ...path) => plan.dropped.filter((x) => x.path.join(".") === path.join(".")).map((x) => [x.kind, x.why]);

// 前の選び方: 断られたら半分ずつに分け、組み合わせで断られたら 16 分の 1 の塊ごと捨てる。
// あとからの足し直しは無いので、もう選んだ物（kept0）を渡されたら、そのまま返す
const chunks = (doc, picks, pass, kept0) => {
  if (kept0) return kept0;
  const halve = (l) => (!l.length || pass(P.markDoc(doc, l)) ? l : l.length === 1 ? [] : [...halve(l.slice(0, l.length >> 1)), ...halve(l.slice(l.length >> 1))]);
  let kept = halve(picks);
  if (kept.length && !pass(P.markDoc(doc, kept))) {
    const size = Math.max(1, Math.ceil(kept.length / 16));
    let acc = [];
    for (let i = 0; i < kept.length; i += size) { const next = [...acc, ...kept.slice(i, i + size)]; if (pass(P.markDoc(doc, next))) acc = next; }
    kept = acc;
  }
  return kept;
};

test("SEC: 印の選び方は、組み合わせで断られる欄だけを外し、いっしょに居た欄を捨てない", () => {
  const lost = (plan) => plan.dropped.filter((x) => x.why === 3).map((x) => x.path.join(".")).sort();
  // 形の確認だけの入口では、あとからの足し直しが動かない。選び方が塊ごと捨てると、いっしょに居た欄が外れたまま残る
  const simple = entry(undefined, { shape, made: ACC.made }, { names: 2 });
  for (const e of [simple, E1]) {
    const now = P.planMarks(e), old = P.planMarks(e, { grow: chunks });
    assert.deepEqual(now.faults, []);
    assert.deepEqual(lost(now), ["b"], "外れるのは、その 1 つだけ");
    assert.deepEqual(lost(old), ["b", "k9"], "塊ごと捨てる選び方では、同じ塊に居た欄まで外れる");
    fails(judge(e, old, listsOf(e, now)), /一覧に無い外れ key k9 3 1/);
  }
});

test("SEC: 同じ入れ物の 2 つのキーに、両方とも印が入る（仮の番号を欄ごとに変える）", () => {
  // 2 つとも残っていることだけを通す入口（名前が重なって 1 つに減ると断る）
  const doc = { box: { one: 1, two: 2 } }, acc = { shape: (d) => { const b = Object.values(d)[0]; return typeof b === "object" && Object.keys(b).length === 2; } };
  const kept = (over) => Object.values(P.planMarks(entry({ d: doc }, acc), over).ids).filter((x) => x.set === "keys").map((x) => x.path.join("."));
  assert.deepEqual(kept().sort(), ["box.one", "box.two"]);
  assert.equal(kept({ trial: () => 99999 }).length, 1, "仮の番号が全部同じだと、重なって断られる");
});

test("SEC: 外した欄の訳は 4 つで、決めた順に決まる", () => {
  assert.deepEqual(outOf(BASE, "only"), [["key", 1]], "1 = 1 つだけで、形の確認が断る");
  assert.deepEqual(outOf(BASE, "gate"), [["key", 2]], "2 = 1 つだけで、画面と同じ経路が断る");
  assert.deepEqual(outOf(BASE, "b"), [["key", 3]], "3 = 組み合わせで断られる");
  assert.deepEqual(outOf(BASE, "stats"), [["key", 4]], "4 = 中のキーに印が在る");
  // 1 と 2 は、中に印のあるキーの上でも、4 より先に決まる
  const doc = { p: { x: 1 }, q: { x: 1 } }, e = entry({ d: doc }, { shape: (d) => has(d, "p"), full: (d) => has(d, "p") && has(d, "q") });
  const plan = P.planMarks(e);
  assert.deepEqual([outOf(plan, "p"), outOf(plan, "q")], [[["key", 1]], [["key", 2]]]);
});

test("SEC: 外から来た文字のキーは、決まった名前に負けて外れない", () => {
  // 決まった名前（深い所に在る z）と枠の名前は、どちらかが要る
  const doc = { assign: { LB: 2 }, deep: { x: { y: { z: 1 } } } };
  const e = entry({ d: doc }, { shape: (d) => /"(z|LB)":/.test(JSON.stringify(d)), made: (d) => [d] });
  const plan = P.planMarks(e);
  assert.deepEqual(plan.dropped.filter((x) => x.why === 3).map((x) => x.path.join(".")), ["deep.x.y.z"]);
  const late = P.planMarks(e, { outerFirst: false });
  assert.deepEqual(late.dropped.filter((x) => x.why === 3).map((x) => x.path.join(".")), ["assign.LB"], "先頭に並べないと、枠の名前のほうが外れる");
});

test("SEC: 値の欄は、長い印・短い印・外れた訳のどれか 1 つに、1 回だけ数える", () => {
  const values = P.fieldCounts(E1).d.val, row = P.tallyOf(E1, BASE).d.plan.val;
  assert.equal(row[0], values);
  assert.equal(row.slice(1, 7).reduce((a, b) => a + b, 0), values);
  assert.deepEqual([row[2], row[3]], [1, 1], "短い印で入るのは min だけ・断られるのは num だけ");
  // 数は同じまま、長い印の欄と短い印の欄を入れ替えても、指紋で分かる
  const swapped = { ...BASE, ids: clone(BASE.ids) };
  const val = (long) => Object.values(swapped.ids).find((x) => x.set === "ok" && x.kind === "text" && x.long === long);
  const l = val(true), s = val(false);
  l.long = false; s.long = true;
  const got = P.tallyOf(E1, swapped).d.plan.val;
  assert.deepEqual(got.slice(0, 7), row.slice(0, 7));
  assert.notEqual(got[7], row[7]);
  fails(judge(E1, swapped, LIST), /val の数か指紋が/);
});

test("SEC: 印の計画は、一覧とちょうど同じときだけ合格し、外れた数を結びの行に出す", () => {
  const j = judge(E1, BASE, LIST);
  assert.deepEqual(j.why, []);
  const n = Object.values(BASE.ids).filter((x) => x.set !== "all").length;
  const lost = (w) => BASE.dropped.filter((x) => w.includes(x.why)).length;
  assert.equal(endLine(j), `sec-probe: 印の計画 ${n}/${n} 合格（外れた印 組み合わせ ${lost([3])}・上 ${lost([4])}・1 つだけで断られる ${lost([1, 2])}）`);
  assert.doesNotMatch(endLine(j), /t1|k1|xi|assign|only|gate/, "欄や入口の名前を出さない");
  // 数がそろっていても、不合格の訳が 1 つ在れば、不合格の行にする
  const bad = judge(E1, { ...BASE, faults: ["d: 試し"] }, LIST);
  assert.equal(bad.got, bad.need);
  assert.equal(endLine(bad).includes(`${n - 1}/${n} 不合格`), true);
});

test("SEC: 一覧に無い外れ・違う数・使われない行は、増えても減っても不合格", () => {
  const edit = (f) => { const l = clone(LIST); f(l); return judge(E1, BASE, l); };
  const drop = (e, plan, paths) => { const ids = clone(plan.ids), dropped = [...plan.dropped];
    for (const [id, x] of Object.entries(ids)) if (x.set !== "all" && paths.includes(x.path.join("."))) { delete ids[id]; dropped.push({ doc: x.doc, path: x.path, kind: x.kind, why: 3 }); }
    return judge(e, { ...plan, ids, dropped }, listsOf(e, plan)); };
  fails(drop(E1, BASE, ["k3"]), /一覧に無い外れ key k3 3 1/);
  // 名簿の ja を全部外す（どちらかが要るので、いまは ja が入り、name が 3 つ外れる）
  const each = (d) => !has(d, "squad") || d.squad.every((p) => has(p, "ja") || has(p, "name"));
  const team = entry({ d: { ...DOC, squad: [1, 2, 3].map(() => ({ ja: "x", name: "x" })) } }, { shape: (d) => shape(d) && each(d), made: ACC.made }, { names: 2 });
  const squad = P.planMarks(team);
  assert.deepEqual(judge(team, squad, listsOf(team, squad)).why, []);
  fails(drop(team, squad, [0, 1, 2].map((i) => `squad.${i}.ja`)), /一覧に無い外れ key squad\.\*\.ja 3 3/);
  fails(edit((l) => { l.MAY_DROP["t1/d"].find((r) => r[1] === "b")[3]++; }), /一覧に無い外れ key b 3 1[^]*使われない行 key b 3 2/);
  fails(edit((l) => { l.MAY_DROP["t1/d"].push(["key", "k9", 3, 1, "訳"]); }), /使われない行 key k9/);
  fails(edit((l) => { l.PLAN.t1.docs.d.key[1]--; }), /key の数か指紋が/);
  fails(edit((l) => { l.PLAN.t1.docs.d.key[1]++; }), /key の数か指紋が/);
  fails(edit((l) => { l.PLAN.t1.docs.d.val[7] = "0".repeat(16); }), /val の数か指紋が/);
  fails(edit((l) => { l.PLAN.t1.docs.x = {}; l.MAY_DROP["t1/x"] = [["key", "k", 3, 1, "訳"]]; }), /t1\/x/);
  fails(edit((l) => { l.PLAN.t1.names = 3; }), /ファイル名/);
  // 外した物を返さなければ、欄の数と合わない
  fails(judge(E1, { ...BASE, dropped: [] }, LIST), /欄の数と合わない/);
});

test("SEC: 外から来た文字のキーは、入った数・届いた数・外れた数のどれが違っても不合格", () => {
  const row = (l) => l.MUST_MARK["t1/d"]["assign.*"];
  assert.deepEqual(row(LIST), { in: 1, reach: 1, out: [0, 0, 0, 0] });
  assert.deepEqual(LIST.MUST_MARK["t1/d"]["attrOverrides.*.*"], { in: 1, reach: 1, out: [0, 0, 0, 1] });
  const edit = (f) => { const l = clone(LIST); f(l); return judge(E1, BASE, l); };
  for (const f of [(r) => r.in++, (r) => r.reach--, (r) => r.out[0]++]) fails(edit((l) => f(row(l))), /外から来た文字のキーの数が、一覧と違う assign\.\*/);
  for (const [box, s] of [["assign", "assign.*"], ["xi", "home.xi.*"], ["tweaks", "tweaks.*.*"], ["stats", "stats.*.*"], ["attrOverrides", "attrOverrides.*.*"], ["nameOverrides", "nameOverrides.*.*"]])
    fails(edit((l) => { delete l.MUST_MARK["t1/d"][s]; }), new RegExp(`入れ物の行が無い: ${box}`));
  // 足す印を入れない・入口のあとで消える
  fails(judge(E1, P.planMarks(E1, { add: false }), LIST), /add の数/);
  const gone = entry(undefined, { ...ACC, made: () => [{}] }, { names: 2 });
  fails(judge(gone, P.planMarks(gone), LIST), /外から来た文字のキーの数/);
});

test("SEC: 外れてよい所の一覧に、外から来た文字のキー・知らない入口・訳の無い行を置けない", () => {
  assert.deepEqual(P.listFaults(LISTS), [], "いまの一覧は決まりを守る");
  const edit = (f) => { const l = clone({ ...LISTS }); f(l); return P.listFaults(l).join("\n"); };
  assert.match(edit((l) => l.MAY_DROP["e2/d"].push(["key", "overrides.lineup.*.phases.*.assign.*", 3, 1, "訳"])), /置けない/);
  assert.match(edit((l) => { l.PLAN.e11 = { docs: {} }; }), /知らない入口の行: e11/);
  assert.match(edit((l) => { l.MAY_DROP["e11/d"] = []; }), /知らない入口の行/);
  assert.match(edit((l) => { l.MAY_DROP["e2/d"][0][4] = ""; }), /訳か数の無い行/);
  assert.match(edit((l) => { l.MAY_DROP["e2/d"][0][2] = 1; }), /訳か数の無い行/);
  // 枠の名前をそのまま書いた行は、場所の形（*）と合わないので、使われない行として落ちる
  const l = clone(LIST);
  l.MAY_DROP["t1/d"].push(["key", "assign.LB", 3, 1, "訳"]);
  fails(judge(E1, BASE, l), /使われない行 key assign\.LB/);
  assert.equal(P.shapeOf(["overrides", "lineup", "TMA", "phases", 0, "assign", "GK"]), "overrides.lineup.*.phases.*.assign.*");
  assert.equal(P.shapeOf(["customMatch", "home", "xi"]), "customMatch.home.xi", "入れ物の名前は、決まった項目");
});

test("SEC: 入口の確認が厳しくなる・値の欄が断られる・受け付けが例外を投げると不合格", () => {
  const run = (acc) => { const e = entry(undefined, { ...ACC, ...acc }, { names: 2 }); return judge(e, P.planMarks(e), LIST); };
  const strict = (f) => ({ shape: (d) => shape(d) && f(d), full: (d) => full(d) && f(d) });
  fails(run(strict((d) => has(d, "k5"))), /key の数か指紋が/);
  fails(run(strict((d) => d.k5 === undefined || d.k5 === "x")), /val の数か指紋が/);
  fails(run({ full: (d) => { if (!has(d, "gate")) throw new Error("x"); return full(d); } }), /受け付けが例外を投げた/);
  fails(run({ shape: () => false, full: () => false }), /印を入れる前の文書が通らない/);
});

test("SEC: 番号を振ったあとの、本当に渡す文書が通らなければ不合格", () => {
  // 5 桁の番号だけを通す入口。仮の番号は 5 桁なので、選ぶ段では 1 つも断られない
  const only5 = (d) => !/q\d{1,4}z/.test(JSON.stringify(d));
  const e = entry({ d: { a: "x", b: "y" } }, { shape: only5 }), plan = P.planMarks(e);
  assert.deepEqual(plan.dropped, []);
  assert.deepEqual(plan.faults, ["d: 本当に渡す文書が通らない（keys）", "d: 本当に渡す文書が通らない（ok）"]);
  assert.equal(judge(e, plan, listsOf(e, plan)).ok, false);
  // 本当の番号でだけ例外が出る入口（足した印の無い文書でも、不合格として残る）
  const boom = (d) => { if (!only5(d)) throw new Error("x"); return true; };
  assert.deepEqual(P.planMarks(entry({ d: { a: "x", b: "y" } }, { shape: boom })).faults, ["d: 本当に渡す文書で例外が出た"]);
  // 番号が 5 桁になったら不合格（仮の番号より短いことが、長さの確かめの前提）。この文書が使う番号は 4 つで、残りはファイル名
  const many = (names) => P.planMarks(entry({ d: { a: "x" } }, { shape: () => true }, { names })).faults;
  assert.deepEqual(many(9995), [], "9,999 まではよい");
  assert.deepEqual(many(9996), ["印の番号が 5 桁になった"]);
});

test("SEC: 渡す手順が印を落とす・ファイル名の印が足りないと不合格", () => {
  const run = (loads) => { const e = { ...E1, loads }; return judge(e, BASE, LIST); };
  assert.equal(run(E1.loads).ok, true);
  assert.equal(run((m) => [{ url: ["all", "keys", "ok"].map((k) => encodeURIComponent(encodeURIComponent(JSON.stringify(m[k])))).join("&") + m.name }]).ok, true, "URL の中の形でも数えられる");
  assert.equal(run((m) => [{ url: ["all", "keys", "ok"].map((k) => encodeURIComponent(JSON.stringify(m[k]))).join("&") + m.name }]).ok, true);
  fails(run((m) => E1.loads({ ...m, ok: { d: { ...m.ok.d, min: "" } } })), /渡す手順が印を落とした min/);
  fails(run((m) => E1.loads({ ...m, keys: m.ok })), /渡す手順が印を落とした/);
  fails(run((m) => E1.loads({ ...m, name: m.name.slice(1) })), /渡す手順が印を落とした/);
  fails(judge(E1, { ...BASE, name: BASE.name.slice(1) }, LIST), /ファイル名の印の数/);
});

test("SEC: 書き間違えた入口や構成の名前を、0/0 で合格にしない", () => {
  assert.deepEqual(P.unknownNames(["plan", "A", "cov"], ["e1", "e10"]), []);
  assert.deepEqual(P.unknownNames(["plna"], ["e11"]), ["plna", "e11"]);
  fails(P.judgePlan([], {}, LISTS, { unknown: ["e11"] }), /知らない名前: e11/);
  fails(P.judgePlan([], {}, LISTS), /見る入口が無い/);
});

/* ---- 本物の見本（作るのは 1 回。替えた見本だけ、もう 1 回） ---- */
const SMP = P.buildSamples();
const ENTS = P.entries(SMP);

test("SEC: 渡さない欄は決めた 1 つだけで、ライブの入口は、終わりに名簿の窓の印を見る", () => {
  assert.deepEqual(ENTS.flatMap((e) => (e.unsent || []).map((x) => `${e.key}/${x}`)), ["e4/d/play"],
    "増やすと、その欄の印が画面に届かなくても合格する。増やすときは、届かない訳を道具に書き、ここも直す");
  // ライブの保存を渡す入口の、手順の終わり。XI に足した印 2 つ（7 と 8）が、名簿の窓の字に在るかを、作り物の画面で見る
  const doc = { s: {}, l: {} }, add = (team) => ({ doc: "l", kind: "add", path: ["live", "cfg", team, "xi", "GK"] });
  const last = (ids) => ENTS.find((e) => e.key === "e8").loads({ all: doc, keys: doc, ok: doc, name: [], ids })[0].acts.at(-1);
  const run = (act, roster) => {
    const box = { value: "前の字" }, state = { open: false };
    const modal = { classList: { contains: () => state.open, remove: () => { state.open = false; } } };
    const parts = { "#customJson": box, "#modalCustom": modal, "#liveEditRoster": { click: () => { box.value = roster; state.open = true; } } };
    const page = { querySelector: (s) => parts[s] ?? null, querySelectorAll: () => (state.open ? [modal] : []) };
    let error = "";
    try { new Function("document", `return ${act};`)(page); } catch (e) { error = e.message; }
    return [error, box.value, state.open];
  };
  const both = last({ 7: add("home"), 8: add("away") });
  assert.match(both, /#liveEditRoster/);
  assert.deepEqual(run(both, P.spot(7) + P.spot(8)), ["", "前の字", false], "2 つとも在れば通り、窓の字は戻って閉じる");
  assert.deepEqual(run(both, P.spot(7)), ["no roster marks", "前の字", false], "1 つでも無ければ、手順の失敗");
  assert.deepEqual(run(last({ 7: add("home") }), P.spot(7)), ["no roster marks", "前の字", false], "足した印が 2 つ無いときも");
});

test("SEC: 見本に、延長の前半と後半の得点・区切りの交代・時計合わせの印が在り、時計が止まっている", () => {
  const live = SMP.liveSaved.live;
  for (const k of ["h3", "h4"]) assert.ok(live.events.some((e) => e.type === "goal" && e.p === k), k);
  assert.ok(live.subs.some((s) => s.brk === true), "brk");
  assert.ok(live.clock.some((c) => c.synced === true), "synced");
  assert.equal(live.clock.at(-1).rate, 0);
  const back = globalThis.RPDX.live.fromObj(live);
  assert.ok(back.clock.at(-1).t > 6300 && back.clock.at(-1).t < 7200, "開き直しても、延長後半の途中");
  assert.equal(P.ACCEPT.live.full(SMP.liveSaved), true);
  assert.deepEqual(P.fieldsOf(live).filter((f) => ["brk", "synced"].includes(f.path.at(-1))).map((f) => f.kind), ["key", "key", "key"], "印を入れるキーとして数える");
});

test("SEC: 見本から操作を 1 つ抜くと、欄の数が一覧と合わない", () => {
  assert.deepEqual(P.countsDiffer(ENTS, LISTS.PLAN), []);
  // 1 つ目の試合から微調整・2 つ目から退場・3 つ目から外的失点を、1 つずつ抜く
  const out = { 1: "tweak", 2: "outage", 3: "shock" };
  const less = P.countsDiffer(P.entries(P.buildSamples({ alter: (name, nth) => (out[nth] === name ? null : undefined) })), LISTS.PLAN);
  for (const e of ["e3/d", "e2/d", "e6/d", "e8/s"]) assert.ok(less.includes(`${e}: key の欄の数`), e);
  const ov = SMP.bundle.overrides;
  assert.deepEqual(Object.keys(ov).sort(), ["attrOverrides", "editAnchors", "editBall", "editFrom", "lineup", "nameOverrides", "opponentHt", "outages", "removeGoals", "shockGoals", "subs", "tweaks"]);
});

test("SEC: 見本の操作が断られたら、とばさずに例外で止まる", () => {
  const refused = (r) => ({ ...r, validation: { ...r.validation, ok: false } });
  assert.throws(() => P.buildSamples({ alter: (name) => (name === "sub" ? refused : undefined) }), /見本の操作が断られた: sub/);
});

test("SEC: 足した印は、在るキーを変えずに入口を通る。背番号とチームの記号では、文字が残らない", () => {
  const mark = P.spot(12345), add = (doc, ...path) => P.markDoc(doc, [{ path, kind: "add", text: mark }]);
  const marked = (o) => JSON.stringify(o, (k, v) => (v && typeof v === "object" && !Array.isArray(v) ? { ...v, __keys: Object.keys(v) } : v)).includes("q12345z");
  // XI: 隣に足す。値は同じ
  const cfg = add(SMP.cfg, "home", "xi", "GK");
  assert.deepEqual(Object.keys(cfg.home.xi).filter((k) => k !== mark), Object.keys(SMP.cfg.home.xi));
  assert.equal(cfg.home.xi[mark], SMP.cfg.home.xi.GK);
  const [match] = P.ACCEPT.cfg.made(cfg);
  assert.ok(Object.hasOwn(match.teams[cfg.home.code].phases[0].assign, mark), "XI は、作った試合に残る");
  assert.equal(P.ACCEPT.cfg.full(P.markDoc(SMP.cfg, [{ path: ["home", "xi", "GK"], kind: "key", text: mark }])), false, "替えると断られる");
  // 背番号: 通るが、数に替わる
  const [team] = Object.keys(SMP.dataBundle.overrides.nameOverrides);
  for (const box of ["attrOverrides", "nameOverrides"]) {
    const no = Object.keys(SMP.dataBundle.overrides[box][team])[0], made = P.ACCEPT.bundle.made(add(SMP.dataBundle, "overrides", box, team, no));
    assert.equal(made.length >= 2, true, "通る");
    assert.equal(made.some(marked), false, "文字は残らない");
  }
  // 文書の中の値の印と一緒に入れても、通って、同じになる。足した側の中身は、印を入れる前の値
  const [no] = Object.keys(SMP.dataBundle.overrides.nameOverrides[team]), at = ["overrides", "nameOverrides", team, no], inner = P.spot(12346);
  const names = P.markDoc(SMP.dataBundle, [{ path: [...at, "ja"], kind: "text", text: inner }, { path: at, kind: "add", text: mark }]);
  assert.equal(names.overrides.nameOverrides[team][no].ja, inner);
  assert.deepEqual(names.overrides.nameOverrides[team][mark], SMP.dataBundle.overrides.nameOverrides[team][no]);
  assert.equal(P.ACCEPT.bundle.full(names, SMP.dataBundle), true);
  assert.equal(P.ACCEPT.bundle.made(names, SMP.dataBundle).some(marked), false);
  const named = P.markDoc(SMP.cfg, [{ path: ["home", "squad", 0, "name"], kind: "text", text: inner }, { path: ["home", "xi", "GK"], kind: "add", text: mark }]);
  assert.ok(Object.hasOwn(P.ACCEPT.cfg.made(named)[0].teams[named.home.code].phases[0].assign, mark), "XI も同じ");
  // チームの記号: 足しても断られる
  assert.equal(P.ACCEPT.bundle.shape(add(SMP.dataBundle, "overrides", "tweaks", team)), false);
});

test("SEC: 仮定だけの URL は、形で断られる文書を例外にせずに断り、組み合わせの外れとして数える", () => {
  const A = P.ACCEPT.scenario, doc = SMP.scenario;
  assert.equal(A.full(doc), true);
  assert.equal(A.full({ ...doc, l: 5 }), false, "形で断る（例外にしない）");
  // 名前 l と、外的失点の並び q は、どちらかが要る、という決まりを 1 つ足す
  const e = { ...entry({ d: doc }), accept: { d: { ...A, shape: (d) => A.shape(d) && (has(d, "l") || has(d, "q")) } } };
  const plan = P.planMarks(e);
  assert.deepEqual(plan.faults, []);
  assert.deepEqual(plan.dropped.filter((x) => x.why === 3).length, 1);
});

test("SEC: いちばん欄の多い入口は e8（全画面を回すページの下限を持つ入口）", () => {
  const w = P.widestOf(ENTS);
  assert.equal(w.key, "e8");
  assert.equal(typeof w.seenAll, "number");
});
