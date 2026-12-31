// SEC-01 の登録: 表示の試験（rpdx/tools/sec-probe.mjs）が、入口ごとの見本のどの欄に印を入れ、どの欄を外すかの一覧。
// 印を入れた数・外した数が、ここと 1 つでも違えば、試験は不合格になる（増えたときも）。
// 入口の項目・見本・試験の道具を変えたら、`SEC_PROBE_ONLY=plan` に `SEC_PROBE_OUT`（明細を書く場所）を付けて数え直し、訳と一緒に、ここを直す。
// 書く数と指紋は、明細の lists に在る（画面に出る結びの行は、合計だけ）。
//
// 場所の形 … 番号・チームの記号・背番号・外から来た文字のキーを * に替えた字
// 訳 … 1 = 1 つだけで、形の確認が断る / 2 = 1 つだけで、画面と同じ経路が断る / 3 = 組み合わせで断られる / 4 = 中のキーに印が在る

const INSIDE = "中のキーに印が在る";
const NAME = "ja と name は、どちらかが要る";
const XI = "xi と、GK の pos は、どちらかが要る";
const GK = "GK の pos は、替えると GK がいなくなる";
const MATCH = "match は、替えると当てる試合が変わる";
const CUSTOM = "customMatch は、替えると当てる試合が変わる";
const CODE = "入口は、文字か数字の 1〜6 文字だけを通す";
const NUMBER = "数に替えて使うので、文字は残らない";
const SLOT = "陣形の枠は、名前が決まっている。足すことはできる";

const freeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === "object") freeze(v); return Object.freeze(o); };

// 入口 → 渡す文書 → 種類ごとの数と、並びの指紋
//   key（在るキーの名前を印に替える）と add（在るキーの隣に、印のキーを足す）: [欄の数, 入った数, 訳 1, 訳 2, 訳 3, 訳 4, 指紋]
//   val（値と数）: [欄の数, 長い印で入った数, 短い印で入った数, 訳 1, 訳 2, 訳 3, 訳 4, 指紋]
//   names: ファイル名の印の数
export const PLAN = freeze({
  e1: { docs: { d: {
    key: [546, 383, 84, 3, 36, 40, "beb8675d576868f4"],
    add: [4, 4, 0, 0, 0, 0, "c61fd68cb395e53e"],
    val: [494, 138, 3, 353, 0, 0, 0, "f836a11d87b8e99e"] } } },
  e2: { docs: { d: {
    key: [123, 83, 22, 1, 0, 17, "e3b1cdff1faf6ae4"],
    add: [5, 5, 0, 0, 0, 0, "24f21fe92d7bfd3b"],
    val: [209, 82, 0, 126, 1, 0, 0, "de0345536e9d5c46"] } } },
  e3: { docs: { d: {
    key: [47, 33, 11, 0, 0, 3, "bb5cd635587aabc6"],
    add: [3, 3, 0, 0, 0, 0, "3a4aa37a40f5f2c2"],
    val: [45, 2, 0, 43, 0, 0, 0, "41f845fe40b06355"] } } },
  e4: { docs: { d: {
    key: [12, 12, 0, 0, 0, 0, "dd50698e61c28348"],
    val: [12, 12, 0, 0, 0, 0, 0, "995c198ff8d085d6"] } } },
  e5: { docs: { d: {
    key: [543, 381, 84, 0, 38, 40, "80c210019a44ccd5"],
    add: [4, 4, 0, 0, 0, 0, "edcb3ec3d1660f3d"],
    val: [492, 136, 3, 353, 0, 0, 0, "051b5a8fa52cab37"] } } },
  e6: { names: 4, docs: { d: {
    key: [1269, 881, 211, 3, 74, 100, "e8ad19512b9c934b"],
    add: [11, 11, 0, 0, 0, 0, "1077a3f6daa3c729"],
    val: [1219, 345, 10, 864, 0, 0, 0, "aaff98301c9458e8"] } } },
  e7: { names: 3, docs: { d: {
    key: [108, 58, 47, 0, 0, 3, "f93612dab33684c1"],
    val: [101, 43, 0, 58, 0, 0, 0, "864493d99ff49726"] } } },
  e8: { docs: {
    s: {
      key: [1269, 881, 211, 3, 74, 100, "e8ad19512b9c934b"],
      add: [11, 11, 0, 0, 0, 0, "1077a3f6daa3c729"],
      val: [1219, 345, 10, 864, 0, 0, 0, "aaff98301c9458e8"] },
    l: {
      key: [1157, 805, 192, 0, 76, 84, "56433104c318f95f"],
      add: [6, 6, 0, 0, 0, 0, "ffbaad6105f586ab"],
      val: [1049, 266, 10, 773, 0, 0, 0, "ba6bd91a5c28d22a"] } } },
  e9: { docs: { d: {
    key: [227, 124, 97, 0, 0, 6, "6e4e8273be33302e"],
    val: [212, 87, 0, 125, 0, 0, 0, "b4c21f8fb63b9b58"] } } },
  e10: { docs: {
    o: { key: [6, 6, 0, 0, 0, 0, "c3166d810c062caa"] },
    t: { val: [1, 1, 0, 0, 0, 0, 0, "85aa95419b2f75af"] } } },
});

// 訳の 2・3・4 で外れてよい所: [種類, 場所の形, 訳, 外れる数, 訳の字]。
// キーの行で、終わりが * の所（外から来た文字のキー）は置けない
export const MAY_DROP = freeze({
  "e1/d": [
    ["key", "customMatch.home.squad.*.pos", 2, 1, GK],
    ["key", "customMatch.home.squad.*.ja", 3, 18, NAME],
    ["key", "customMatch.away.squad.*.pos", 2, 1, GK],
    ["key", "customMatch.away.squad.*.ja", 3, 18, NAME],
    ["key", "customMatch.home.squad.*.attrs", 4, 18, INSIDE],
    ["key", "customMatch.away.squad.*.attrs", 4, 18, INSIDE],
    ["key", "customMatch.home.kit", 4, 1, INSIDE],
    ["key", "customMatch.away.kit", 4, 1, INSIDE],
    ["key", "customMatch.events", 4, 1, INSIDE],
    ["key", "customMatch.stats", 4, 1, INSIDE],
    ["key", "customMatch", 2, 1, CUSTOM],
  ],
  "e2/d": [
    ["val", "match", 2, 1, MATCH],
    ["key", "match", 2, 1, MATCH],
    ["key", "roster.*.players", 4, 2, INSIDE],
    ["key", "overrides.lineup", 4, 1, INSIDE],
    ["key", "overrides.tweaks", 4, 1, INSIDE],
    ["key", "overrides.opponentHt", 4, 1, INSIDE],
    ["key", "overrides.attrOverrides", 4, 1, INSIDE],
    ["key", "overrides.nameOverrides", 4, 1, INSIDE],
    ["key", "overrides.editAnchors", 4, 1, INSIDE],
    ["key", "overrides.outages", 4, 1, INSIDE],
    ["key", "overrides.shockGoals", 4, 1, INSIDE],
    ["key", "overrides.editBall", 4, 1, INSIDE],
    ["key", "overrides.removeGoals", 4, 1, INSIDE],
    ["key", "overrides", 4, 1, INSIDE],
    ["key", "frame", 4, 1, INSIDE],
    ["key", "roster", 4, 1, INSIDE],
  ],
  "e3/d": [
    ["key", "u", 4, 1, INSIDE],
    ["key", "w", 4, 1, INSIDE],
    ["key", "h", 4, 1, INSIDE],
  ],
  "e5/d": [
    ["key", "home.squad.*.ja", 3, 18, NAME],
    ["key", "away.squad.*.ja", 3, 18, NAME],
    ["key", "home.xi", 3, 1, XI],
    ["key", "away.xi", 3, 1, XI],
    ["key", "home.squad.*.attrs", 4, 18, INSIDE],
    ["key", "away.squad.*.attrs", 4, 18, INSIDE],
    ["key", "home.kit", 4, 1, INSIDE],
    ["key", "away.kit", 4, 1, INSIDE],
    ["key", "events", 4, 1, INSIDE],
    ["key", "stats", 4, 1, INSIDE],
  ],
  "e6/d": [
    ["key", "live.cfg.home.squad.*.ja", 3, 18, NAME],
    ["key", "live.cfg.away.squad.*.ja", 3, 18, NAME],
    ["key", "customMatch.home.squad.*.pos", 2, 1, GK],
    ["key", "customMatch.home.squad.*.ja", 3, 18, NAME],
    ["key", "customMatch.away.squad.*.pos", 2, 1, GK],
    ["key", "customMatch.away.squad.*.ja", 3, 18, NAME],
    ["key", "live.cfg.home.xi", 3, 1, XI],
    ["key", "live.cfg.away.xi", 3, 1, XI],
    ["key", "live.cfg.home.squad.*.attrs", 4, 18, INSIDE],
    ["key", "live.cfg.away.squad.*.attrs", 4, 18, INSIDE],
    ["key", "customMatch.home.squad.*.attrs", 4, 18, INSIDE],
    ["key", "customMatch.away.squad.*.attrs", 4, 18, INSIDE],
    ["key", "live.cfg.home.kit", 4, 1, INSIDE],
    ["key", "live.cfg.away.kit", 4, 1, INSIDE],
    ["key", "customMatch.home.kit", 4, 1, INSIDE],
    ["key", "customMatch.away.kit", 4, 1, INSIDE],
    ["key", "live.cfg.events", 4, 1, INSIDE],
    ["key", "live.cfg.stats", 4, 1, INSIDE],
    ["key", "roster.*.players", 4, 2, INSIDE],
    ["key", "overrides.lineup", 4, 1, INSIDE],
    ["key", "overrides.tweaks", 4, 1, INSIDE],
    ["key", "overrides.opponentHt", 4, 1, INSIDE],
    ["key", "overrides.attrOverrides", 4, 1, INSIDE],
    ["key", "overrides.nameOverrides", 4, 1, INSIDE],
    ["key", "overrides.editAnchors", 4, 1, INSIDE],
    ["key", "overrides.outages", 4, 1, INSIDE],
    ["key", "overrides.shockGoals", 4, 1, INSIDE],
    ["key", "overrides.editBall", 4, 1, INSIDE],
    ["key", "overrides.removeGoals", 4, 1, INSIDE],
    ["key", "live.clock", 4, 1, INSIDE],
    ["key", "live.events", 4, 1, INSIDE],
    ["key", "live.subs", 4, 1, INSIDE],
    ["key", "live.pk", 4, 1, INSIDE],
    ["key", "overrides", 4, 1, INSIDE],
    ["key", "customMatch", 2, 1, CUSTOM],
    ["key", "frame", 4, 1, INSIDE],
    ["key", "live", 4, 1, INSIDE],
    ["key", "roster", 4, 1, INSIDE],
  ],
  "e7/d": [
    ["key", "teams.*.squad", 4, 2, INSIDE],
    ["key", "teams", 4, 1, INSIDE],
  ],
  "e8/s": [
    ["key", "live.cfg.home.squad.*.ja", 3, 18, NAME],
    ["key", "live.cfg.away.squad.*.ja", 3, 18, NAME],
    ["key", "customMatch.home.squad.*.pos", 2, 1, GK],
    ["key", "customMatch.home.squad.*.ja", 3, 18, NAME],
    ["key", "customMatch.away.squad.*.pos", 2, 1, GK],
    ["key", "customMatch.away.squad.*.ja", 3, 18, NAME],
    ["key", "live.cfg.home.xi", 3, 1, XI],
    ["key", "live.cfg.away.xi", 3, 1, XI],
    ["key", "live.cfg.home.squad.*.attrs", 4, 18, INSIDE],
    ["key", "live.cfg.away.squad.*.attrs", 4, 18, INSIDE],
    ["key", "customMatch.home.squad.*.attrs", 4, 18, INSIDE],
    ["key", "customMatch.away.squad.*.attrs", 4, 18, INSIDE],
    ["key", "live.cfg.home.kit", 4, 1, INSIDE],
    ["key", "live.cfg.away.kit", 4, 1, INSIDE],
    ["key", "customMatch.home.kit", 4, 1, INSIDE],
    ["key", "customMatch.away.kit", 4, 1, INSIDE],
    ["key", "live.cfg.events", 4, 1, INSIDE],
    ["key", "live.cfg.stats", 4, 1, INSIDE],
    ["key", "roster.*.players", 4, 2, INSIDE],
    ["key", "overrides.lineup", 4, 1, INSIDE],
    ["key", "overrides.tweaks", 4, 1, INSIDE],
    ["key", "overrides.opponentHt", 4, 1, INSIDE],
    ["key", "overrides.attrOverrides", 4, 1, INSIDE],
    ["key", "overrides.nameOverrides", 4, 1, INSIDE],
    ["key", "overrides.editAnchors", 4, 1, INSIDE],
    ["key", "overrides.outages", 4, 1, INSIDE],
    ["key", "overrides.shockGoals", 4, 1, INSIDE],
    ["key", "overrides.editBall", 4, 1, INSIDE],
    ["key", "overrides.removeGoals", 4, 1, INSIDE],
    ["key", "live.clock", 4, 1, INSIDE],
    ["key", "live.events", 4, 1, INSIDE],
    ["key", "live.subs", 4, 1, INSIDE],
    ["key", "live.pk", 4, 1, INSIDE],
    ["key", "overrides", 4, 1, INSIDE],
    ["key", "customMatch", 2, 1, CUSTOM],
    ["key", "frame", 4, 1, INSIDE],
    ["key", "live", 4, 1, INSIDE],
    ["key", "roster", 4, 1, INSIDE],
  ],
  "e8/l": [
    ["key", "live.cfg.home.squad.*.ja", 3, 18, NAME],
    ["key", "live.cfg.away.squad.*.ja", 3, 18, NAME],
    ["key", "customMatch.home.squad.*.ja", 3, 18, NAME],
    ["key", "customMatch.away.squad.*.ja", 3, 18, NAME],
    ["key", "live.cfg.home.xi", 3, 1, XI],
    ["key", "live.cfg.away.xi", 3, 1, XI],
    ["key", "customMatch.home.xi", 3, 1, XI],
    ["key", "customMatch.away.xi", 3, 1, XI],
    ["key", "live.cfg.home.squad.*.attrs", 4, 18, INSIDE],
    ["key", "live.cfg.away.squad.*.attrs", 4, 18, INSIDE],
    ["key", "customMatch.home.squad.*.attrs", 4, 18, INSIDE],
    ["key", "customMatch.away.squad.*.attrs", 4, 18, INSIDE],
    ["key", "live.cfg.home.kit", 4, 1, INSIDE],
    ["key", "live.cfg.away.kit", 4, 1, INSIDE],
    ["key", "customMatch.home.kit", 4, 1, INSIDE],
    ["key", "customMatch.away.kit", 4, 1, INSIDE],
    ["key", "live.cfg.events", 4, 1, INSIDE],
    ["key", "live.cfg.stats", 4, 1, INSIDE],
    ["key", "live.clock", 4, 1, INSIDE],
    ["key", "live.events", 4, 1, INSIDE],
    ["key", "live.subs", 4, 1, INSIDE],
    ["key", "live.pk", 4, 1, INSIDE],
    ["key", "overrides", 4, 1, INSIDE],
    ["key", "customMatch", 4, 1, INSIDE],
  ],
  "e9/d": [
    ["key", "*.teams.*.squad", 4, 4, INSIDE],
    ["key", "*.teams", 4, 2, INSIDE],
  ],
});

// 外から来た文字がキーになる所（終わりが * のキー）の全部。
//   in = 足した印が入口を通った数、reach = そのあと、入口が作った物のキーに残った数、
//   out = 在るキーの名前を印に替えたときに外れた数（訳 1・2・3・4）、
//   note = 訳 1 の外れか、足した印が入らない・残らないことの訳（訳 4 の外れは、中のキーに印が在るためで、note には書かない）
export const MUST_MARK = freeze({
  "e1/d": {
    "customMatch.home.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "customMatch.away.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "customMatch.stats.*.*": { in: 2, reach: 2, out: [0, 0, 0, 0] },
  },
  "e2/d": {
    "overrides.subs.*": { in: 0, reach: 0, out: [2, 0, 0, 0], note: CODE },
    "overrides.lineup.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.lineup.*.phases.*.assign.*": { in: 2, reach: 2, out: [0, 0, 0, 0] },
    "overrides.tweaks.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.tweaks.*.*": { in: 1, reach: 1, out: [0, 0, 0, 0] },
    "overrides.attrOverrides.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.attrOverrides.*.*": { in: 1, reach: 0, out: [0, 0, 0, 1], note: NUMBER },
    "overrides.nameOverrides.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.nameOverrides.*.*": { in: 1, reach: 0, out: [0, 0, 0, 1], note: NUMBER },
    "overrides.outages.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "roster.*": { in: 0, reach: 0, out: [2, 0, 0, 0], note: CODE },
  },
  "e3/d": {
    "s.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "u.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "u.*.phases.*.assign.*": { in: 2, reach: 2, out: [0, 0, 0, 0] },
    "w.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "w.*.*": { in: 1, reach: 1, out: [0, 0, 0, 0] },
    "g.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
  },
  "e5/d": {
    "home.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "away.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "stats.*.*": { in: 2, reach: 2, out: [0, 0, 0, 0] },
  },
  "e6/d": {
    "overrides.subs.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.lineup.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.lineup.*.phases.*.assign.*": { in: 2, reach: 2, out: [0, 0, 0, 0] },
    "overrides.tweaks.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.tweaks.*.*": { in: 1, reach: 1, out: [0, 0, 0, 0] },
    "overrides.attrOverrides.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.attrOverrides.*.*": { in: 1, reach: 0, out: [0, 0, 0, 1], note: NUMBER },
    "overrides.nameOverrides.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.nameOverrides.*.*": { in: 1, reach: 0, out: [0, 0, 0, 1], note: NUMBER },
    "overrides.outages.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "customMatch.home.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "customMatch.away.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "live.cfg.home.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "live.cfg.away.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "live.cfg.stats.*.*": { in: 2, reach: 2, out: [0, 0, 0, 0] },
    "live.pkOrder.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "roster.*": { in: 0, reach: 0, out: [2, 0, 0, 0], note: CODE },
  },
  "e7/d": {
    "teams.*": { in: 0, reach: 0, out: [2, 0, 0, 0], note: CODE },
    "order.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
  },
  "e8/s": {
    "overrides.subs.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.lineup.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.lineup.*.phases.*.assign.*": { in: 2, reach: 2, out: [0, 0, 0, 0] },
    "overrides.tweaks.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.tweaks.*.*": { in: 1, reach: 1, out: [0, 0, 0, 0] },
    "overrides.attrOverrides.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.attrOverrides.*.*": { in: 1, reach: 0, out: [0, 0, 0, 1], note: NUMBER },
    "overrides.nameOverrides.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "overrides.nameOverrides.*.*": { in: 1, reach: 0, out: [0, 0, 0, 1], note: NUMBER },
    "overrides.outages.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "customMatch.home.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "customMatch.away.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "live.cfg.home.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "live.cfg.away.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "live.cfg.stats.*.*": { in: 2, reach: 2, out: [0, 0, 0, 0] },
    "live.pkOrder.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "roster.*": { in: 0, reach: 0, out: [2, 0, 0, 0], note: CODE },
  },
  "e8/l": {
    "overrides.subs.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
    "customMatch.home.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "customMatch.away.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "live.cfg.home.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "live.cfg.away.xi.*": { in: 1, reach: 1, out: [11, 0, 0, 0], note: SLOT },
    "live.cfg.stats.*.*": { in: 2, reach: 2, out: [0, 0, 0, 0] },
    "live.pkOrder.*": { in: 0, reach: 0, out: [1, 0, 0, 0], note: CODE },
  },
  "e9/d": {
    "*.teams.*": { in: 0, reach: 0, out: [4, 0, 0, 0], note: CODE },
    "*.order.*": { in: 0, reach: 0, out: [2, 0, 0, 0], note: CODE },
  },
});
