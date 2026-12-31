import { RPDX } from "./load.mjs";
const E = RPDX.engine, D = RPDX.danger;
// 球がゴールに着く時刻 = 記録の前後 3 秒で、球が、攻める側のゴールの際（|x| ≥ 52）で、柱の間（|y| ≤ 3.66）へ初めて入った時刻。
// 収録の「ネット」の点は x = ±52.2 前後で、線の 52.5 には届かない。見つからなければ null
// 画面の球（`stateAt`。足元へ引き寄せたあと）ではなく、引き寄せる前の球（`ballAt`）で見る（#219）
export const arrival = (m, g) => {
  const dir = m.dir[g.team][E.halfOf(m, g.t) === 1 ? "h1" : "h2"];
  for (let i = -30; i <= 30; i++) {
    const b = E.ballAt(m, null, g.t + i / 10);
    if (b.x * dir >= 52 && Math.abs(b.y) <= 3.66) return g.t + i / 10;
  }
  return null;
};
// 記録の 12 秒前から 1 秒おき ＋ 着いた瞬間、の危険度の最大
export const peakToArrival = (m, g) => {
  const end = arrival(m, g);
  if (end === null) return null;
  let p = D.indexAt(m, null, end, { includeGK: false })[g.team].total;
  for (let t = g.t - 12; t < end; t++) p = Math.max(p, D.indexAt(m, null, t, { includeGK: false })[g.team].total);
  return p;
};
