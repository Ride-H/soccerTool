// リプレイ評価（replay-eval.mjs）の合否の決め方だけを置く。エンジンも画面も読まない（試験から、そのまま呼べるように）。

const OVER = 0.05;          // 既知の値から、これを超えて高ければ不合格・低ければ知らせる [m/s]
const KIND = "speed";       // 既知になれるのは、速度の違反だけ

const asc = (a) => [...a].sort((x, y) => x - y);

// 時刻 t に居るはずの番号（小さい順）。先発に、交代と退場を時刻の順に当てる。同じ時刻は、交代が先・交代どうしは一覧の並びのまま。
// エンジンの名簿（rosterAt）は使わない。名簿そのものの誤りを見つけるため
export const wantNos = (match, team, t) => {
  const steps = [
    ...(match.subsActual?.[team] || []).map((s) => ({ t: s.t, off: s.out, on: s.in })),
    ...(match.outagesActual?.[team] || []).map((o) => ({ t: o.t, off: o.no })),
  ].filter((s) => s.t <= t).sort((a, b) => a.t - b.t);   // 並べ替えは安定（同じ時刻は、上に書いた順のまま）
  let nos = Object.values(match.teams[team].phases[0].assign);
  for (const s of steps) {
    nos = nos.filter((n) => n !== s.off);
    if (s.on !== undefined) nos.push(s.on);
  }
  return asc(nos);
};

// 画面に居る番号と、居るはずの番号の違いを字で返す（同じなら空）。同じ番号が 2 人居る形も見るので、重なりは消さない
export const diffNos = (seen, want) => {
  const has = asc(seen), need = asc(want);
  if (has.length === need.length && has.every((n, i) => n === need[i])) return "";
  const uniq = [...new Set(has)];
  return [
    ...need.filter((n) => !has.includes(n)).map((n) => `#${n} が居ない`),
    ...uniq.filter((n) => !need.includes(n)).map((n) => `#${n} が余分`),
    ...uniq.map((n) => [n, has.filter((m) => m === n).length]).filter(([, c]) => c > 1).map(([n, c]) => `#${n} が ${c} 人`),
  ].join("・");
};

// 一覧（replay-known.mjs）の名指しの形
export const atOf = (g) => `${g.team}#${g.no}@${g.t}`;
export const rowOf = (at, v) => `{ at: "${at}", v: ${+v.toFixed(2)} }`;

// 違反の全部を分ける。fresh = 新しい・known = 既知・worse = 既知の値より高い・gone = 一覧に在るのに出ない・lower = 既知だが値が下がった（知らせるだけ）
export const judge = (ng, rows, useLedger) => {
  const fresh = [], known = [], worse = [], lower = [], left = new Set(useLedger ? rows : []);
  for (const g of ng) {
    const row = useLedger && g.kind === KIND ? rows.find((r) => r.at === atOf(g)) : undefined;
    if (!row) { fresh.push(g); continue; }
    left.delete(row);
    if (!(g.v <= row.v + OVER)) { worse.push({ ...g, was: row.v }); continue; }   // `v` を書き忘れた行も、既知にしない
    known.push({ ...g, issue: row.issue });
    if (g.v < row.v - OVER) lower.push({ ...g, was: row.v });
  }
  const gone = [...left];
  return { fresh, known, worse, gone, lower, bad: [...fresh, ...worse, ...gone] };
};

// 一覧に書く行の候補（速度の違反だけ）
export const rowsToWrite = (j) => [...j.fresh, ...j.worse].filter((g) => g.kind === KIND).map((g) => rowOf(atOf(g), g.v));

// 出すときだけ切る。切った数を必ず書く
export const show = (list, max = 8) => (list.length > max ? [...list.slice(0, max), `ほか ${list.length - max} 件`] : [...list]);

// 終了の番号は 0 か 1 だけ（件数にすると、256 件で 0 に戻る）。1 試合も見ていなければ 1
export const exitOf = (bads) => (bads.length > 0 && bads.every((n) => n === 0) ? 0 : 1);

// 刻み [秒] を読む。使えない字なら訳を返す
export const dtOf = (s, name = "dt", max = 1) => {
  const dt = String(s).trim() === "" ? NaN : Number(s);
  return dt > 0 && dt <= max ? { dt } : { why: `刻み（--${name}）は、0 より大きく ${max} 以下の数で書く: 「${s}」` };
};
