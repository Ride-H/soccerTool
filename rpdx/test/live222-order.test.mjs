// #222 並ぶ順・延長を選ぶ前と後・鎖の区間・区切りの瞬間の跳び（決まった番号の見本。作り方は live222-order.mjs）。
// 番号は、種を変えた大きい組（毎回は回さない。回した記録は、開発の証拠に残す）で、直した行を戻すと落ちた物から選んだ。
// 見本ごとに、いまの形で合うことと、直した行を 1 つ戻すと落ちること（見る力）を、毎回見る。
import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SRC_ORDER } from "./load.mjs";
import { freshMaker, loadCtx } from "./live222.mjs";
import { selectGap, swapCheck, lateCheck, linkedCheck, jumpOf, chainDiff, lateGap } from "./live222-order.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const fresh = freshMaker(join(here, "..", "src"), SRC_ORDER);
const L = "live.mjs", E = "engine.mjs", LIMIT = 0.001;
const back = (file, pairs) => { const mk = () => fresh({ [file]: pairs }); mk(); return mk; };      // 差し替える文が 1 か所に見つからなければ、ここで例外になる
const FORMS = {
  "作る順を使わず、記録の並びのまま作る": back(L, [[".sort((a, b) => a.pl.i - b.pl.i || a.pl.raw - b.pl.raw)", ""]]),
  "読み込みで、印の在る記録も時刻の順に並べ直す": back(L, [["return T && l.every(hasP) ? l : l.sort((a, b) => a.t - b.t);", "return l.sort((a, b) => a.t - b.t);"]]),
  "同じ時刻の交代を、名前の順で当てる": back(E, [["(a.t >= same && a.kind === \"sub\" && b.kind === \"sub\" ? 0 : a.kind === \"sub\" ? -1 : 1)", "(a.kind === \"sub\" ? -1 : 1)"]]),
  "当てる順の境目を外す": back(E, [["same = LX ? LX.h2.end - E.PLACE_BACK : Infinity;", "same = LX ? -Infinity : Infinity;"]]),
  "流れの点を、置いた時刻（終わりの 1 秒前）で作る": back(L, [["tm = late ? END : t;", "tm = t;"]]),
  "後半の終わりの 1 秒前にも、流れの点を打つ": back(L, [["    possessionKP.push([END, 0]);\n    if (X) {\n", "    if (X) { const kp = possessionKP.slice().sort((a, b) => a[0] - b[0]); possessionKP.push([END - 1, kp[kp.length - 1][1]]); }\n    possessionKP.push([END, 0]);\n    if (X) {\n"]]),
  "旗の壁を、延長つきの試合かで決める": back(E, [["if (LX && ev.t >= LX.h3.start && Math.abs(spot.x) > 52", "if (LX && Math.abs(spot.x) > 52"]]),
  "勢いの先読みと後読みを、区切りで止めない": back(E, [["if (T) { a = Math.max(a, spanLo(T, t)); b = Math.min(b, spanHi(T, t)); }", ""]]),
  "幅の始まりを、置いた時刻から数える": back(E, [["const te = ev.atEnd === true ? madeAt(match, ev) : ev.t;       // 幅の始まりだけ、作りの時刻から数える", "const te = ev.t;"]]),
  "集まりの中心を、置いた時刻で読む": back(E, [["let w = N.gauss(t, te + 4, 7);", "let w = N.gauss(t, ev.t + 4, 7);"]]),
  "集まりの乱数を、置いた時刻で読む": back(E, [["const seedy = N.hash2(N.seedOf(team + no), te | 0) * 2 - 1;", "const seedy = N.hash2(N.seedOf(team + no), ev.t | 0) * 2 - 1;"]]),
};

/* ---- 延長を選ぶ前と後。組ごとに 2 つ ---- */
const SELECT = [[1, [0, 1]], [2, [1137, 1240]], [3, [2200, 2201]], [4, [2600, 2624]], [5, [3098, 3099]]];
const off = (mk, n, mode) => selectGap(mk, n).filter((r) => (!mode || r.mode === mode) && !(r.worst <= LIMIT)).map((r) => `番号 ${r.n}・${r.mode}: ${r.worst.toFixed(4)} m（${r.when} 秒）`);
test("#222 延長を選ぶ前と後で、後半の終わりの 60 秒より前が変わらない（5 つの組から 2 つずつ）", () => {
  assert.deepEqual(SELECT.flatMap(([, l]) => l).flatMap((n) => off(fresh, n)), []);
});
for (const [form, seeds, mode] of [["流れの点を、置いた時刻（終わりの 1 秒前）で作る", SELECT[0][1]], ["後半の終わりの 1 秒前にも、流れの点を打つ", SELECT[1][1]], ["当てる順の境目を外す", SELECT[2][1]],
  ["作る順を使わず、記録の並びのまま作る", SELECT[3][1], "開き直し"], ["旗の壁を、延長つきの試合かで決める", SELECT[4][1]]])
  test(`#222 戻すと落ちる（延長を選ぶ前と後）: ${form}`, () => { assert.deepEqual(seeds.filter((n) => off(FORMS[form], n, mode).length === 0), []); });

/* ---- 並ぶ順。種類が 1 回ずつ出る 5 通りずつと、交代 2 つの 6 通り（場所 3 × ホーム／アウェイ） ---- */
const SWAP = [42, 88, 139, 185, 36], LATE = [240, 288, 336, 384, 232], LINK = [0, 1, 2, 3, 4, 5];
test("#222 後半の終わりの前後の記録で延長を選んでも、足す前と後・保存して開き直す前と後が同じ", () => { assert.deepEqual(SWAP.flatMap((n) => swapCheck(fresh, n)), []); });
test("#222 後半の終わりを過ぎた記録と、止めている間の記録は、保存して開き直しても、並び・ID・世界が同じ", () => { assert.deepEqual(LATE.flatMap((n) => lateCheck(fresh, n)), []); });
test("#222 同じ時刻の交代 2 つ（a→b・b→c）は、入れた順に当てる。保存して開き直しても同じ", () => { assert.deepEqual(LINK.flatMap((n) => linkedCheck(fresh, n)), []); });
for (const [form, f, seeds] of [["作る順を使わず、記録の並びのまま作る", swapCheck, SWAP], ["読み込みで、印の在る記録も時刻の順に並べ直す", lateCheck, LATE],
  ["読み込みで、印の在る記録も時刻の順に並べ直す", linkedCheck, [0, 3]], ["同じ時刻の交代を、名前の順で当てる", linkedCheck, LINK]])
  test(`#222 戻すと落ちる（並ぶ順・${{ swapCheck: "終わりの前後の記録", lateCheck: "過ぎた記録", linkedCheck: "交代 2 つ" }[f.name]}）: ${form}`, () => {
    assert.deepEqual(seeds.filter((n) => f(FORMS[form], n).length === 0), [], "戻しても落ちない番号がある（見る力が無い）");
  });

/* ---- 区切りの瞬間の跳び: 終わりの直前に入れた同じ記録より、0.01m を超えて大きくならない（並べる値 = live222-pins.json の jump。[GK のほか, GK]） ---- */
const JUMP = loadCtx(here, fresh()).pins.jump;
const jumped = (mk) => Object.entries(JUMP).flatMap(([key, [field, gk]]) => {
  const [n, kind] = key.split(" "), r = jumpOf(mk, Number(n), kind);
  return !(r.field <= field + 0.01) || !(r.gk <= gk + 0.01) || (kind === "shot" && !(r.field <= 0.1)) ? [`番号 ${key}: GK のほか ${r.field.toFixed(4)}（並べる値 ${field}）・GK ${r.gk.toFixed(4)}（${gk}）`] : [];
});
test("#222 終わりちょうど・過ぎた記録で、後半の終わりの瞬間の跳びが、直前に入れた同じ記録より大きくならない", () => {
  assert.deepEqual(Object.keys(JUMP).map((k) => k.split(" ")[1]).sort(), ["corner", "goal", "pen+", "pen-", "shot"]);
  assert.deepEqual(jumped(fresh), []);
});
test("#222 戻すと落ちる（区切りの瞬間の跳び。対照のシュートのほかの 4 種類）: 勢いの先読みと後読みを、区切りで止めない", () => {
  const fell = jumped(FORMS["勢いの先読みと後読みを、区切りで止めない"]);
  assert.deepEqual(Object.keys(JUMP).filter((k) => !k.endsWith(" shot") && !fell.some((x) => x.startsWith(`番号 ${k}: `))), []);
});

/* ---- 鎖の区間: 延長を選んでも、終わりの記録の影響が始まるより前の区間が変わらない ---- */
const CHAIN = [["幅の始まりを、置いた時刻から数える", [9, 24]], ["幅の始まりを、置いた時刻から数える", [55, 157]], ["集まりの中心を、置いた時刻で読む", [5, 11]], ["集まりの乱数を、置いた時刻で読む", [5, 11]]];
test("#222 延長を選んでも、だれがいつ球を持つかの区間が変わらない", () => {
  for (const n of new Set(CHAIN.flatMap((x) => x[1]))) { const r = chainDiff(fresh, n); assert.ok(r.seen > 0 && r.bad === 0, `番号 ${n}: 区間 ${r.seen} のうち ${r.bad} が違う`); }
});
for (const [form, seeds] of CHAIN) test(`#222 戻すと落ちる（鎖の区間・番号 ${seeds.join("・")}）: ${form}`, () => { assert.deepEqual(seeds.filter((n) => chainDiff(FORMS[form], n).bad === 0), []); });

/* ---- 区切りの近くの記録 1 つで、文を戻すと世界が変わること（その文が効いていること） ---- */
const NOHI = back(E, [["r <= ev.t + 130 && r < hi)", "r <= ev.t + 130)"]]);
test("#222 得点のあとの再開は、同じピリオドの中から選ぶ（その決まりを外すと、終わりの近くの得点で世界が変わる）", () => {
  const ts = (end) => Array.from({ length: 61 }, (_, i) => end - 30 + i);
  for (const n of [0, 1, 200, 202]) assert.ok(lateGap(fresh, NOHI, n, ts) > LIMIT, `番号 ${n}: 外しても、世界が変わらない`);
  assert.ok(lateGap(fresh, NOHI, 400, ts) <= LIMIT, "対照（決まった PK）が変わった");
});
// いまの積む順では、旗の点が先に選ばれるので、範囲を外しても変わらない。積む順を逆にした世界で見る
const REV = ["    list.sort((a, b) => a.t - b.t);\n    trackCache.set(key, list);", "    list.reverse(); list.sort((a, b) => a.t - b.t);\n    trackCache.set(key, list);"];
const NEAR = ["const cb = (LX ? trackPosNear(match, scenario, ev.t + 1, spanLo(LX, ev.t), spanHi(LX, ev.t)) : trackPosNear(match, scenario, ev.t + 1)) || ballS;", "const cb = trackPosNear(match, scenario, ev.t + 1) || ballS;"];
const REVERSED = back(E, [REV]), REVERSED_ANY = back(E, [REV, NEAR]);
test("#222 コーナーの集まる先は、同じピリオドの球の点から選ぶ（その決まりを外すと、終わりの直前のコーナーで集まる先が変わる）", () => {
  for (const n of [500, 501, 550, 551]) assert.ok(lateGap(REVERSED, REVERSED_ANY, n, (end) => [end - 4]) > LIMIT, `番号 ${n}: 外しても、集まる先が変わらない`);
});
