// SEC-01 の登録: 画面へ書く所と、外から読む所の一覧（保存キーの一覧と同じ登録制）。
// コードに足したら、ここにも足す。足さないと secscan.test.mjs が落ちる。
// ブラウザーの試験（rpdx/tools/sec-probe.mjs）も、この一覧で呼び出しの位置ごとの実行を数える。

// 画面へ書く所（ui.mjs）。名前 → 種類（markup: putMarkup / text: putText / style: putStyle）
export const WRITE_SITES = Object.freeze({
  loadfail: "markup", loaderr: "text", loadfill: "style",
  tllegend: "markup", fieldlegend: "markup", redit: "markup", prow: "markup",
  fmshape: "markup", fmphases: "markup", suberr: "markup", shockteam: "markup",
  advnone: "markup", advice: "markup", sublist: "markup", outbusy: "markup", outcome: "markup",
  recnone: "markup", recovery: "markup", kiken: "markup", modbars: "markup",
  psymomo: "markup", psyteams: "markup", momoleft: "style", momowidth: "style", momocolor: "style",
  matchsel: "markup", modbar: "style", sbtext: "markup", contrib: "markup",
  inspbg: "style", inspfg: "style", inspattrs: "markup", inspedit: "markup", inspstat: "markup",
  tltip: "markup", tltipx: "style", tltipy: "style", toast: "text",
  info: "markup", defstruct: "markup", model: "markup",
  holdmsg: "text", holderr: "text", bmsg: "text",
  pkkicker: "markup", pkgk: "markup", pkgrid: "markup", pkhist: "markup",
  possa: "style", psydd: "markup", seqinfo: "markup",
});

// 起動時に通らない所（理由つき。足すたびにレビューする）。実行率の門はこれを除いて 100%
export const COVERAGE_EXCEPTIONS = Object.freeze({
  loadfail: "WebGL2 が使えない端末でだけ通る（試験のブラウザーでは WebGL2 が使える）",
  loaderr: "同上",
  recnone: "点差があるのに巻き返し案が 1 つも出ないときだけ通る。画面の操作でこの条件を作れない（攻撃的シフトがほぼ必ず出る）。中身は固定の文字だけで、値を含まない",
});

// 外から読む所。key は行の中の一意な文字の並び、via はその値が通る確認
//   内部 … アプリ自身が直前に作った値の写し（外から来ていない）
export const EXTERNAL_READS = Object.freeze([
  // 共有リンクと URL の引数
  { file: "ui.mjs", key: "const urlq = new URLSearchParams(location.search)", via: "URL_PARAMS の各規則" },
  { file: "ui.mjs", key: 'JSON.parse(decodeURIComponent(urlq.get("data")))', via: "inputs.bundle" },
  { file: "ui.mjs", key: 'SCN.parse(App.match, decodeURIComponent(urlq.get("scenario")))', via: "SCN.parse（inputs.scenario）" },
  // 画面からの入力・ファイル・端末内の保存
  { file: "ui.mjs", key: 'JSON.parse($("#customJson").value)', via: "inputs.matchCfg" },
  { file: "ui.mjs", key: 'obj = typeof text === "string" ? JSON.parse(text) : text', via: "inputs.bundle（applyBundle）" },
  { file: "ui.mjs", key: "rd.onload = () => applyBundle(rd.result, file.name)", via: "inputs.bundle（applyBundle）" },
  { file: "ui.mjs", key: "text = localStorage.getItem(LS_KEY)", via: "inputs.bundle（applyBundle）" },
  { file: "ui.mjs", key: "try { obj = JSON.parse(text); } catch { return { why:", via: "inputs.bundle（liveSavedShape）" },
  { file: "ui.mjs", key: "return !!localStorage.getItem(LIVE_LS)", via: "有無だけ（中身は読まない）" },
  { file: "ui.mjs", key: "text = localStorage.getItem(LIVE_LS)", via: "inputs.bundle（liveSavedShape）" },
  { file: "ui.mjs", key: "saved = localStorage.getItem(LIVE_LS)", via: "inputs.bundle（liveSavedShape）" },
  { file: "ui.mjs", key: "return localStorage.getItem(PK_LS)", via: "SCN.pkStoreView（inputs.pkEntry）" },
  { file: "ui.mjs", key: "const r = SCN.parseShootout(rd.result)", via: "SCN.parseShootout（inputs.shootout）" },
  { file: "ui.mjs", key: 'JSON.parse(localStorage.getItem(LS_OPT) || "{}")', via: "PERSIST_OPTS の真偽値だけ" },
  // アプリ自身が作った値の写し
  { file: "ui.mjs", key: "JSON.parse(SCN.serializeBundle(App.match, probe, null))", via: "内部（そのあと inputs.bundle）" },
  { file: "ui.mjs", key: "JSON.parse(R.scenlib.serializeBundle(m, E.actualScenario(m), null))", via: "内部" },
  { file: "ui.mjs", key: "JSON.parse(JSON.stringify(cfg))", via: "内部（そのあと inputs.matchCfg）" },
  { file: "ui.mjs", key: "JSON.parse(SCN.serializeShootout(liveState.session", via: "内部" },
  // 画質と描画の切り替え
  { file: "quality.mjs", key: "new g.URLSearchParams(g.location.search)", via: "cinematic / lightweight の一致だけ" },
  { file: "quality.mjs", key: 'g.localStorage.getItem("rpdx_tier_v1")', via: "cinematic / lightweight の一致だけ" },
  { file: "render3d.mjs", key: 'new URLSearchParams(location.search).get("post")', via: '"0" との一致だけ' },
]);

// URL の引数（ui.mjs の urlq.get / urlq.has）。名前 → 規則
export const URL_PARAMS = Object.freeze({
  lang: '"en" との一致だけ', fig: '"capsule" との一致だけ', match: "試合の一覧を Object.hasOwn で引く",
  data: "inputs.bundle", t: "数にして範囲へ収める", speed: "数にする", cam: "画面にあるプリセットの名前だけ",
  sel: "名簿にいる整数の背番号だけ", scenario: "SCN.parse", demo: "固定の名前との一致だけ",
  zone: '"BOTH" か Object.hasOwn', field: "決まった 3 種だけ", zones: '"0" との一致だけ',
  play: '"0" との一致だけ', edit: '"1" との一致だけ', shotframes: "数にする", gov: '"0" との一致だけ',
  live: '"1" との一致だけ',
});
