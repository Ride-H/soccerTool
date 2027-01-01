/* =========================================================================
   RPDX.app — アプリケーション層
   HUD / タイムライン / 配置エディタ / 交代シム / シナリオ結果 / モーダル
   ========================================================================= */
(() => {
  const R = globalThis.RPDX;
  const E = R.engine, D = R.danger, S = R.subs, G = R.generic, F = R.formations, SIM = R.sim, PSY = R.psy;
  const DUEL = R.duel, PHYS = R.physio, UQ = R.uq, SCN = R.scenlib;
  // 画面へ書く口は RPDX.markup だけ（SEC-01）。外から来た文字は markup が文字として変換する。
  const { markup, EMPTY, putMarkup, putText, putStyle, cssColor, cssNum } = R.markup;
  const $ = (s) => document.querySelector(s);
  // チームの記号を含む id で引くとき（記号は外から来るので、選択子では必ず CSS.escape を通す）
  const $id = (id) => document.querySelector("#" + CSS.escape(id));
  const clamp = R.noise.clamp;
  // 収録試合の一覧は名前で引く。一覧そのものが持つ名前だけを通す（Object.hasOwn・SEC-01）
  const hasMatch = (id) => !!R.data.MATCHES && typeof id === "string" && Object.hasOwn(R.data.MATCHES, id);
  // 画面にあるカメラのプリセット名（URL の ?cam= の許可リスト）
  const CAM_NAMES = () => [...document.querySelectorAll("#viewbar .cam")].map(b => b.dataset.cam);
  // エンジンの控えを消す（SEC-01）。控えは、試合の番号・ID・世界の番号で引く（E.cacheKey）。テンプレート由来の試合（同じ ID）を
  // 候補で解析する前と、断ったあとに必ず呼ぶ。clearCaches を持つ部品はすべて回す（部品が増えても漏れない）。試合を差し替えるとき（setMatch）も同じ範囲。
  const dropEngineCaches = () => {
    for (const k of Object.keys(R)) { const m = R[k]; if (m && m !== R.app && typeof m.clearCaches === "function") m.clearCaches(); }
  };
  // 断った理由（入口の部品が返す日本語の短い文）を 1 行にする
  const errText = (list) => {
    const a = Array.isArray(list) ? list.map(String) : [];
    if (!a.length) return "形が合いません";
    return a.slice(0, 5).join(" / ") + (a.length > 5 ? ` ほか ${a.length - 5} 件` : "");
  };
  const hex2rgb = (h) => {
    const v = parseInt(h.slice(1), 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
  };

  const SERIES = { plus: "#BA8608", plusBright: "#FFC61A", minus: "#4A7DFF", minusBright: "#7FA6FF" };
  const STATUS = { OK: "ok", WARNING: "warn", CRITICAL: "crit" };
  const GOLD = "#E7CD96";

  const App = (R.app = {
    match: R.data.MATCH,
    scenario: null, scenarios: [],
    // 仮定ごとの「前に計算が終わったときの点数」（#216）。シナリオの物体で引く（題や並びの順番は変わるため）。
    // シナリオの中には持たせない — 中身を足すと、計算の控えの鍵が変わる
    shownScore: new WeakMap(),
    computing: null,   // いま結果を計算している仮定（#216）。終わるまで、選手の欄の代謝は「…」で待つ
    computingGeom: null,   // その計算の、計算のしかた（true = 幾何のみ・#303）
    outcomeGeom: new WeakMap(),   // 仮定 → 結果を付けたときの計算のしかた（#303）。これも、シナリオの中には持たせない
    t: 0, playing: false, speed: 12,
    options: {
      labels: true, trails: true, includeGK: false,
      fieldMode: "particles",     // particles | surface | off
      zones: true, solidPlayers: false,
      speedLabels: true, psy: true,
      kitNumbers: true, goalReplay: true,   // #134: 描画リアル感v1（背番号・ゴールリプレイ）
    },
    replay: null,   // #134: ゴール・スロー・リプレイ制御 {endT, restoreT, restoreSpeed, restoreCam}
    zoneView: "BOTH",
    camPreset: "broadcast",   // #134: 現在のカメラプリセット（リプレイ後の復帰先）
    selected: null, hover: null,
    editFrame: null, editSel: null, editHist: null,   // #133: 編集アンドゥ/リドゥ履歴
    rosterTab: null,
    pickOut: null, pickIn: null,
    editorSel: null, editorDrag: null,
    lastIx: null, lastField: null, lastZone: null,
    lastPsy: null, lastPsySel: null, speedMap: new Map(), sprintSet: new Set(),
    hotZone: null,
  });

  const teamOrder = () => App.match.teamOrder || Object.keys(App.match.teams);
  const seriesColor = (k, bright) => {
    const plus = App.match.possessionPlus || teamOrder()[0];
    return k === plus ? (bright ? SERIES.plusBright : SERIES.plus) : (bright ? SERIES.minusBright : SERIES.minus);
  };
  // style 属性・CSSOM へ入れる色は cssColor だけ（内部の定数も通す・SEC-01）
  const seriesCss = (k, bright) => cssColor(seriesColor(k, bright), bright ? "#7FA6FF" : "#4A7DFF");
  const goldCss = cssColor(GOLD, "#E7CD96");
  // キットの色は欄ごとに既定色を持つ（地と背番号が同じ色にならないように）
  const KIT_DEF = { shirt: "#5C6C8C", number: "#F4F6FA", gk: "#7E57C2", gkNumber: "#EDE7F6" };
  const kitCss = (kit, part) => cssColor(kit && kit[part], KIT_DEF[part]);
  // 知らせの種類（色は app.css の class が付ける）。チームの色は系列の明るい色と同じ並び
  const teamKind = (k) => (k === (App.match.possessionPlus || teamOrder()[0]) ? "amber" : "blue");
  const fmtDist = (m) => (m >= 1000 ? (m / 1000).toFixed(2) + "km" : Math.round(m) + "m");

  /* ------------------------------ 旗 ------------------------------ */
  const drawFlag = (cv, code, color) => {
    const g = cv.getContext("2d");
    g.clearRect(0, 0, 52, 36);
    if (code === "JPN") {
      g.fillStyle = "#F4F6FA"; g.fillRect(0, 0, 52, 36);
      g.fillStyle = "#BC002D"; g.beginPath(); g.arc(26, 18, 10.5, 0, 7); g.fill();
    } else if (code === "ARG") {
      g.fillStyle = "#74ACDF"; g.fillRect(0, 0, 52, 36);
      g.fillStyle = "#F4F6FA"; g.fillRect(0, 12, 52, 12);
      g.fillStyle = "#F6B40E"; g.beginPath(); g.arc(26, 18, 4.6, 0, 7); g.fill();
      g.strokeStyle = "#F6B40E"; g.lineWidth = 1;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        g.beginPath(); g.moveTo(26 + Math.cos(a) * 5.5, 18 + Math.sin(a) * 5.5);
        g.lineTo(26 + Math.cos(a) * 7.5, 18 + Math.sin(a) * 7.5); g.stroke();
      }
    } else if (code === "EGY") {
      g.fillStyle = "#CE1126"; g.fillRect(0, 0, 52, 12);
      g.fillStyle = "#F4F6FA"; g.fillRect(0, 12, 52, 12);
      g.fillStyle = "#0A0A0A"; g.fillRect(0, 24, 52, 12);
      g.fillStyle = "#C09300"; g.beginPath();
      g.moveTo(26, 13.5); g.lineTo(29.5, 22.5); g.lineTo(26, 21); g.lineTo(22.5, 22.5); g.closePath(); g.fill();
    } else if (code === "BRA") {
      g.fillStyle = "#009C3B"; g.fillRect(0, 0, 52, 36);
      g.fillStyle = "#FFDF00"; g.beginPath();
      g.moveTo(26, 4); g.lineTo(48, 18); g.lineTo(26, 32); g.lineTo(4, 18); g.closePath(); g.fill();
      g.fillStyle = "#002776"; g.beginPath(); g.arc(26, 18, 7.5, 0, 7); g.fill();
    } else {
      g.fillStyle = color || "#888"; g.fillRect(0, 0, 52, 36);
      g.fillStyle = "rgba(255,255,255,.85)";
      g.font = "800 15px sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
      g.fillText(code.slice(0, 3), 26, 19);
    }
  };

  /* --------------------------- シナリオ管理 --------------------------- */
  const activeScenario = () => App.scenario || E.actualScenario(App.match);
  const isSim = () => App.scenario && !App.scenario.actual;
  // 作って返すだけ。一覧に足して選ぶのは、確かめに合格したあとの replaceScenario（断られた操作が、空の仮定を残さない・#303）
  const forkIfActual = () => (isSim() ? App.scenario : S.fromActual(App.match, `シナリオ ${App.scenarios.length + 1}`));
  // 選んでいるシナリオを、新しい物体に置き換える（並びの位置と、前に知らせた点数を引き継ぐ）。
  // 使っているシナリオの中身は書き換えない — 計算の控えは、奥のほうへの書き込みに気づけない（#216）。
  // 編集は const next = S.fork(…) で写してから next に書き、ここか refreshScenario で置き換える。
  const replaceScenario = (nextSc) => {
    const i = App.scenarios.indexOf(App.scenario);
    if (i >= 0) App.scenarios[i] = nextSc; else App.scenarios.push(nextSc);
    if (App.shownScore.has(App.scenario)) App.shownScore.set(nextSc, App.shownScore.get(App.scenario));
    App.scenario = nextSc;
  };
  // シナリオ編集の共通適用: 差替→UI再構築→結果再計算
  const refreshScenario = (nextSc) => {
    closeInspEdit();   // 開いたままだと、「適用」が別の仮定に入る（#266）
    replaceScenario(nextSc);
    buildScenarioChips(); buildSubList(); buildRoster(); drawEditor();
    computeOutcome(nextSc);
  };
  // 結果が使えるか = 在って、いまの計算のしかたで付けた物（#303）。計算し直すかは、結果の有無だけで決めず、ここで見る
  const outcomeReady = (sc) => !!sc.outcome && App.outcomeGeom.get(sc) === D.isGeomOnly();
  const dropOutcome = (sc) => { sc.outcome = null; };   // 空にするのは、ここだけ（直下の項目なので、計算の控えの鍵が気づく）
  const computeOutcome = (sc) => {
    const geom = D.isGeomOnly(), had = outcomeReady(sc);
    if (!had) dropOutcome(sc);   // 前の計算のしかたの結果を、計算中に出さない
    renderOutcome("計算中");
    App.computing = sc; App.computingGeom = geom;   // 曲線が控えにあると下の計算はその場で終わるので、頼む前に付ける
    // 1) 正準曲線（GK除外20人）で結果を確定 → 2) 表示曲線を再計算
    ensureCurveFor(sc, { includeGK: false }, () => {
      if (App.computing === sc && App.computingGeom === geom) App.computing = null;   // 結果を付けずに戻るときも外す。次の計算の印は外さない
      if (App.scenario !== sc) return;
      if (geom !== D.isGeomOnly()) { resumeOutcome(sc); return; }   // 途中で計算のしかたが替わった。付けずに、いまのしかたで計算し直す
      if (had || !outcomeReady(sc)) {   // 同じ答えが 2 つ来たら、付け直さない
        const oc = SIM.attach(App.match, sc, { includeGK: false });
        App.outcomeGeom.set(sc, geom);
        renderOutcome();
        // 前に計算が終わったときの、この仮定の点数（初めてなら実試合の点数）と違うときだけ知らせる。
        // 名前だけの編集のように、点数が同じなら出さない（#216）
        const [a, b] = teamOrder();
        const was = oc && (App.shownScore.get(sc) || oc.actualScore);
        if (oc) App.shownScore.set(sc, oc.score);
        if (oc && (oc.score[a] !== was[a] || oc.score[b] !== was[b])) {
          toast(`結果が変化 — ${App.match.teams[a].name} ${oc.score[a]}–${oc.score[b]} ${App.match.teams[b].name}（実試合 ${oc.actualScore[a]}–${oc.actualScore[b]}）`, "gold");
        }
      }
      // outcome付与後の世界の正準曲線（PSYレイヤーが参照）+ 表示曲線
      ensureCurveFor(sc, { includeGK: false }, () => {});
      ensureCurveFor(sc, { includeGK: App.options.includeGK }, () => {});
    });
  };
  // 計算のしかたを替えたあとの続き（#303）。もう同じ計算を頼んでいれば、頼まない。
  // 札は、ここを通さず、いつも頼み直す（計算が倒れて答えが来なくても、押し直せば抜けられるように）
  const resumeOutcome = (sc) => {
    if (outcomeReady(sc)) ensureCurveFor(sc, { includeGK: App.options.includeGK }, () => {});   // 結果の欄は描き直さない（開いた一覧が消えるため）
    else if (App.computing !== sc || App.computingGeom !== D.isGeomOnly()) computeOutcome(sc);
  };

  /* ----------------------------- 曲線計算 ----------------------------- */
  const curveStore = new Map();
  // 鍵は計算層のもの（試合・シナリオの中身すべて・刻み・GK・幾何のみモード）をそのまま使う（#216）
  const curveKeyOf = (sc, opts) => D.curveKeyOf(App.match, sc, 8, opts);

  /* Web Worker オフロード（#38）: core script タグ（DOM非依存の計算層）のテキストから
     Blob Worker を生成し、危険度曲線をメインスレッド外で計算する。
     Worker 不可（CSP/file制限/エラー）時は従来のチャンク計算へ自動フォールバック。
     シナリオは中身（結果も）をそのまま写して渡す — 項目を手で並べないので、増えても漏れない（#243） */
  let dWorker = null, dwSeq = 0, dwFailed = false;
  const dwCbs = new Map();
  const workerCurve = (match, sc, opts, onDone) => {
    // file:// では Blob Worker が origin=null で拒否される環境があるため最初から使わない（メインスレッド計算へ）
    if (dwFailed || typeof Worker === "undefined" || location.protocol === "file:") return false;
    try {
      if (!dWorker) {
        const core = document.getElementById("rpdx-core");
        if (!core || !core.textContent.includes("R.danger")) return false;
        const glue = `
self.onmessage = (e) => {
  const { id, matchId, scen, opts, geomOnly } = e.data;
  try {
    const R = globalThis.RPDX;
    const m = R.data.MATCHES[matchId];
    if (!m) throw new Error("計算役の名簿に無い試合");
    if (R.danger.isGeomOnly() !== !!geomOnly) R.danger.setGeomOnly(!!geomOnly);
    const scenario = scen || R.engine.actualScenario(m);
    const pts = R.danger.curve(m, scenario, opts);
    postMessage({ id, pts });
  } catch (err) { postMessage({ id, error: String(err && err.message || err) }); }
};`;
        // 計算役は blob: からだけ作る（Trusted Types が使えるときは方針 rpdx を通す・SEC-02）
        dWorker = new Worker(R.markup.workerURL(URL.createObjectURL(
          new Blob([core.textContent + glue], { type: "text/javascript" }))));
        dWorker.onmessage = (e) => {
          const cb = dwCbs.get(e.data.id);
          dwCbs.delete(e.data.id);
          if (e.data.error) { console.warn("worker curve error:", e.data.error); cb && cb(null); }
          else cb && cb(e.data.pts);
        };
        dWorker.onerror = (e) => {
          console.warn("curve worker failed — チャンク計算へフォールバック", e.message || "");
          dwFailed = true;
          for (const cb of dwCbs.values()) cb(null);
          dwCbs.clear();
          try { dWorker.terminate(); } catch {}
          dWorker = null;
        };
      }
      const id = ++dwSeq;
      dwCbs.set(id, onDone);
      dWorker.postMessage({
        id, matchId: match.meta.id,
        scen: sc.actual ? null : sc,
        opts: { step: opts.step || 8, includeGK: !!opts.includeGK },
        geomOnly: D.isGeomOnly(),
      });
      return true;
    } catch (e) {
      console.warn("worker unavailable:", e && e.message);
      dwFailed = true;
      return false;
    }
  };

  const ensureCurveFor = (scenario, opts, cb) => {
    const key = curveKeyOf(scenario, opts);
    if (curveStore.has(key)) { cb && cb(); return; }
    // 始めの試合と始めの写しで最後まで計算し、始めの鍵で控える（#216）。計算役の答えを待つ間に
    // 結果が付いたり、試合が差し替わったりしても、別の世界の曲線をこの鍵に入れない。
    // 計算のしかたも、鍵と同じ、頼んだときの物を渡す（待つ間に替わっても、別のしかたの曲線をこの鍵に入れない・#304）
    const match = App.match, sc = { ...scenario }, geom = D.isGeomOnly();
    const finish = (pts) => {
      curveStore.set(key, pts);
      $("#curveStatus").textContent = "";
      cb && cb();
    };
    const fallback = () => D.curveAsync(match, sc, { step: 8, includeGK: opts.includeGK, geomOnly: geom },
      (p) => { $("#curveStatus").textContent = `D²曲線 ${Math.round(p * 100)}%`; },
      finish);
    $("#curveStatus").textContent = "D²曲線 計算中…";
    // 無応答フォールバック: Worker が2.5秒応答しなければチャンク計算へ切替
    //（ヘッドレス仮想時間や環境制限で Worker が進まないケースの保険。
    //  二重完了は done ガードで抑止 — 結果は決定論なのでどちらでも同一値）
    let done = false;
    const once = (fn) => (arg) => { if (done) return; done = true; fn(arg); };
    const finishOnce = once(finish);
    const fallbackOnce = once(fallback);
    const sent = workerCurve(match, sc, { step: 8, includeGK: opts.includeGK },
      (pts) => { if (pts) finishOnce(pts); else fallbackOnce(); });
    if (!sent) { fallbackOnce(); return; }
    setTimeout(() => fallbackOnce(), 2500);
  };
  const actualCurve = () => curveStore.get(curveKeyOf(E.actualScenario(App.match), { includeGK: App.options.includeGK }));
  const activeCurve = () => curveStore.get(curveKeyOf(activeScenario(), { includeGK: App.options.includeGK }));
  // PSY は正準曲線（step8・GK除外）を参照する — キャッシュ済みの時だけ呼ぶ（同期再計算のヒッチ防止）
  const psyReady = () => curveStore.has(curveKeyOf(activeScenario(), { includeGK: false }));

  /* ------------------------------ 起動 ------------------------------ */
  // URLパラメータ: ?t=秒 &cam=broadcast|tactical|goal|pitch|fly &play=0|1 &speed=n
  const urlq = new URLSearchParams(location.search);

  /* ------ 国際化 i18n v1（#42・静的クロームのみ・?lang=en で英語）------
     動的な解析文言（フェーズ名・リスタート種別・危険度説明等）は日本語のまま=部分対応。 */
  const I18N = {
    en: {
      "放送": "Broadcast", "俯瞰": "Tactical", "ゴール裏": "Goal line", "PK": "Penalty", "追従": "Follow", "自由飛行": "Free-fly",
      "危険場": "Danger", "ゾーン": "Zones", "軌跡": "Trails", "番号": "Numbers", "速度": "Speed",
      "背番号": "Kit №", "リプレイ": "Replay", "品質": "Quality",
      "試合情報": "Match Info", "モデル": "Model", "カスタム": "Custom",
      "再生": "Play", "停止": "Pause", "前": "Prev", "次": "Next", "ライブ": "Live",
      "選手": "Players", "配置": "Formation", "交代": "Subs", "シナリオ結果": "Scenario Result",
      "陣形を適用": "Apply", "分": "min", "現在": "Now", "交代を追加": "Add sub", "クリア": "Clear",
      "微調整を解除": "Reset tweaks", "実試合に戻す": "Reset to actual",
      "算定モジュール": "Modules", "ゾーニング視点": "Zoning View", "脅威寄与 TOP": "Top Threats", "危険度": "Index",
      "モデルの支配率": "MODEL POSS.",
    },
  };
  const LANG = urlq.get("lang") === "en" ? "en" : "ja";
  const t = (ja) => (LANG !== "ja" && I18N[LANG] && I18N[LANG][ja]) || ja;
  const applyI18n = () => {
    if (LANG === "ja") return;
    document.documentElement.lang = LANG;
    document.querySelectorAll("[data-i18n]").forEach(el => { el.textContent = t(el.dataset.i18n); });
  };

  let renderer, tlCtx, fitDue = false;   // fitDue = 絵の場所の大きさが替わった印（見張りが付け、loop の頭で使う）
  const fit = () => { renderer.resize(); fitTimeline(); fitEditor(); fitPsy(); };
  const boot = () => {
    $("#appVer") && ($("#appVer").textContent = "v" + (R.VERSION || "?"));   // バージョン表示
    // #152: 品質ティア確定（?tier= > 端末保存 > 自動判定・迷ったら軽量）— レンダラ生成前
    R.quality && R.quality.init();
    // #154: 旧カプセル描画への切り戻しフラグ（移行期のデバッグ用・VIS-02 完了後に撤去）
    App.options.figCapsule = urlq.get("fig") === "capsule";
    // 試合レジストリ切替（?match=<id>）— レンダラ生成前に確定させる。
    // #92b: 既定起動は「未較正テンプレ（自チーム起点）」。収録実試合は ?match=<id>／スイッチャで選択。
    // URL の引数は許可リストと Object.hasOwn で確かめる（一覧そのものが持つ名前だけを通す・SEC-01）
    const mq = urlq.get("match");
    if (mq && mq !== "template" && mq !== TPL_ID && hasMatch(mq)) App.match = R.data.MATCHES[mq];
    else App.match = getTemplateMatch();
    // #91残: ?data= バンドルに customMatch があれば起動試合をそれで確定（レンダラ生成前）。
    // 反映の順番（SEC-01）: 形を確かめる → 控えを消す → 候補の試合で解析 → 合格のときだけ差し替える。
    let bootScenario = null, bootFrame = null;
    const bootNotes = [];
    if (urlq.has("data")) {
      const reject = (why) => { console.warn("data param invalid:", why); bootNotes.push("共有リンクのデータを読み込めませんでした: " + why); };
      try {
        const ob = JSON.parse(decodeURIComponent(urlq.get("data")));
        const shape = R.inputs.bundle(ob);
        if (!shape.ok) reject(errText(shape.errors));
        else {
          dropEngineCaches();
          let cand = App.match;
          if (ob.customMatch) cand = G.createMatch(ob.customMatch);
          else if (typeof ob.match === "string" && hasMatch(ob.match)) cand = R.data.MATCHES[ob.match];
          const r = SCN.parseBundle(cand, ob);
          if (r.error) reject(r.error);
          else if (!r.validation || !r.validation.ok) reject(errText(r.validation && r.validation.errors));
          else { App.match = cand; bootScenario = r.scenario; bootFrame = r.frame || null; }
        }
      } catch (e) { reject(String(e && e.message || e)); }
      if (!bootScenario) dropEngineCaches();   // 断ったら控えを消し直す（候補の値を残さない）
    }
    try {
      renderer = R.render3d.create($("#gl"), App.match);
      App.renderer = renderer;   // #188: 画角の受け入れ確認（api.project）から触れるようにする
    } catch (err) {
      // WebGL2 未対応環境（iOS の Files/Quick Look プレビュー等）: 固まらせず原因と導線を表示
      const l = $("#loading");
      if (l) {
        l.style.display = "flex";
        // 飾りは固定の markup、例外の文だけ文字として入れる（SEC-01）
        putMarkup(l, markup`<div style="max-width:330px;text-align:center;padding:22px;color:#e6ecf8;font:14px/1.75 system-ui,-apple-system,sans-serif"><div style="font-size:30px;font-weight:200;letter-spacing:.22em;margin-bottom:14px">RPD<span style="color:#E7CD96">–X</span></div><b>3D表示（WebGL2）を初期化できませんでした。</b><br>この開き方（iOS の「ファイル」プレビュー等）は 3D に対応していません。<br><br><b>Safari で URL から</b>開いてください。オフライン常用は「ホーム画面に追加」を推奨。<div class="load-err" style="color:#7f8ea6;margin-top:12px;font-size:11px;font-family:monospace"></div></div>`, "loadfail");
        putText(l.querySelector(".load-err"), String(err && err.message || err), "loaderr");
      }
      return;
    }
    App.rosterTab = teamOrder()[1] || teamOrder()[0]; // 既定: 日本
    window.addEventListener("resize", fit);
    fit();
    // ピッチの絵の場所は、窓が同じでも、横向きの右の欄の開け閉めで替わる（#297）。ここでは印だけを付け、描き直すのは loop の頭
    // （見張りの中で描き直すと、画面に出る前に絵が消える）。比べ方は renderer.resize と同じ
    new ResizeObserver(() => {
      const cv = $("#gl"), px = (n) => Math.round(n * renderer.dpr);
      if (px(cv.clientWidth) !== cv.width || px(cv.clientHeight) !== cv.height) fitDue = true;
    }).observe($("#gl"));
    buildStatic();
    applyI18n();
    if (urlq.has("t")) App.t = clamp(+urlq.get("t") || 0, 0, E.playedRange(App.match).t1);
    if (urlq.has("speed")) App.speed = +urlq.get("speed") || 12;
    // カメラは画面にあるプリセットの名前だけ
    const camQ = urlq.get("cam");
    if (camQ && CAM_NAMES().includes(camQ)) {
      App.camPreset = camQ;
      renderer.setPreset(camQ, true);
      document.querySelectorAll("#viewbar .cam").forEach(x => x.classList.toggle("on", x.dataset.cam === camQ));
    }
    if (urlq.has("sel")) {
      // チームは試合にある記号だけ・背番号は名簿にいる整数だけ
      const [tm, no] = urlq.get("sel").split(":");
      const n = Number(no);
      if (Object.hasOwn(App.match.teams, tm) && Number.isInteger(n) && App.match.teams[tm].squad.some(p => p.no === n)) selectPlayer(tm, n);
    }
    if (urlq.has("scenario")) {
      // #34: 直列化シナリオの深いリンク（scenlib 形式 JSON）— 検証NG時は適用せず理由を知らせる
      try {
        const { scenario, validation } = SCN.parse(App.match, decodeURIComponent(urlq.get("scenario")));
        if (validation.ok) refreshScenario(scenario);
        else { console.warn("scenario param invalid:", validation.errors); bootNotes.push("共有リンクのシナリオを読み込めませんでした: " + errText(validation.errors)); }
      } catch (e) { console.warn("scenario param parse error", e); bootNotes.push("共有リンクのシナリオを読み込めませんでした: " + String(e && e.message || e)); }
    }
    // #91: 統合バンドル JSON の深いリンク（端末内のみ）。上で全体を確かめて合格したものだけ
    if (bootScenario) { refreshScenario(bootScenario); if (bootFrame) openFrame(bootFrame); }
    // 起動時に断った知らせは、読み込み画面を消したときに出す（読み込み画面の下に隠さない）。出すのは 1 回だけ。
    // 知らせは時間で消えるので、カスタム試合の画面の保存の欄（#bundleMsg）にも 1 行残す。
    const flushBootNotes = () => {
      const list = bootNotes.splice(0);
      for (const msg of list) toast(msg, "error");
      if (list.length) bMsg("⚠ " + list.join(" / "), true);
    };
    if (urlq.get("demo") === "sim") {
      // 検証/デモ用: 66' 鎌田→久保 のwhat-ifシナリオを自動生成
      let sc = S.fromActual(App.match, "久保投入 66'");
      sc.subs.JPN = sc.subs.JPN.filter(s => s.out !== 15);
      const r = S.withSub(App.match, sc, "JPN", { t: 2880 + 21 * 60, out: 15, in: 8 });
      if (r.validation.ok) refreshScenario(r.scenario);
    } else if (urlq.get("demo") === "blitz") {
      // 検証/デモ用: 日本を4-4-2へ（開始から）→ 決定論で同点に追いつく結果変化
      let sc = S.fromActual(App.match, "日本4-4-2");
      const r = S.withFormation(App.match, sc, "JPN", 0, "442");
      if (r.validation.ok) refreshScenario(r.scenario);
    }
    // 視点は「中立」か試合にあるチームの記号だけ・場の表示は決まった 3 種だけ
    const zq = urlq.get("zone");
    if (zq && (zq === "BOTH" || Object.hasOwn(App.match.teams, zq))) { App.zoneView = zq; buildZoneViewBtns(); }
    const fq = urlq.get("field");
    const fm = fq && FIELD_MODES.find(m => m[0] === fq);
    if (fm) { App.options.fieldMode = fm[0]; $("#fieldModeLbl").textContent = fm[1]; }
    if (urlq.get("zones") === "0") { App.options.zones = false; $("#togZones").classList.remove("on"); }
    // 起動の再生。編集中か、ライブ中（?live=1）なら始めない（#208）
    const bootPlay = () => setPlaying(urlq.get("play") !== "0" && !App.editFrame && !liveState.session);
    ensureCurveFor(E.actualScenario(App.match), { includeGK: false }, () => {
      $("#loadFill").style.width = "100%";
      setTimeout(() => {
        $("#loading").style.display = "none";
        flushBootNotes();
        bootPlay();
      }, 250);
    });
    // 保険: どんな環境（file:// 等で曲線計算が詰まる等）でもローディングで固まらないよう強制解除
    setTimeout(() => {
      const l = $("#loading");
      if (l && l.style.display !== "none") { l.style.display = "none"; bootPlay(); }
      flushBootNotes();
    }, 4500);
    // 事前計算の進捗をローディングにも反映
    const origStatus = $("#curveStatus");
    const obs = new MutationObserver(() => {
      const m = origStatus.textContent.match(/(\d+)%/);
      if (m) { putStyle($("#loadFill"), "width", cssNum(+m[1], "%"), "loadfill"); $("#loadMsg").textContent = `D²-Field v2 曲線を事前計算中… ${m[1]}%`; }
    });
    obs.observe(origStatus, { childList: true });
    startWhenReady();
  };

  const buildStatic = () => {
    const [a, b] = teamOrder();
    drawFlag($("#flagA"), a, App.match.teams[a].color);
    drawFlag($("#flagB"), b, App.match.teams[b].color);
    $("#nameA").textContent = App.match.teams[a].nameEn || a;
    $("#nameB").textContent = App.match.teams[b].nameEn || b;
    document.title = `RPD-X | ${App.match.teams[a].name} × ${App.match.teams[b].name} — D²-Field 戦術解析`;
    buildRosterTabs();
    buildRoster();
    buildEditorStatic();
    buildScenarioChips();
    buildSubList();
    buildKikenTiles();
    buildPsyPanel();
    buildMatchSel();
    buildShockTeamSel();
    // #92: 未較正（汎用推定）試合は明示。収録実試合（calibrated未設定）では非表示。
    const cc = $("#calibChip");
    if (cc) cc.style.display = App.match.meta.calibrated === false ? "" : "none";
    buildZoneViewBtns();
    buildInfoModal();
    buildModelModal();
    renderOutcome();
    putMarkup($("#tlLegend"), markup`${teamOrder().map(k =>
      markup`<span><i class="sw" style="background:${seriesCss(k)}"></i>${App.match.teams[k].name} 危険度</span>`
    )}<span><i class="sw" style="background:transparent;border-top:2px dashed ${goldCss}"></i>シナリオ</span><span title="ピンの来歴: ○=公式記録のイベント / ◆=SIMが生成したイベント（モデル）">○記録 ◆SIM生成</span>`, "tllegend");
    putMarkup($("#fieldLegend"), markup`<span><i class="sw" style="background:linear-gradient(90deg,#FF9D2E,#FF3B2E)"></i>${App.match.teams[teamOrder()[0]].name}の脅威</span><span><i class="sw" style="background:linear-gradient(90deg,#3F8CFF,#7FE7FF)"></i>${App.match.teams[teamOrder()[1]].name}の脅威</span>`, "fieldlegend");
  };

  /* --------------------------- ロスター UI --------------------------- */
  const buildRosterTabs = () => {
    const wrap = $("#rosterTabs");
    wrap.replaceChildren();
    for (const k of teamOrder()) {
      const b = document.createElement("button");
      b.className = "btn" + (App.rosterTab === k ? " on" : "");
      b.textContent = App.match.teams[k].name;
      b.onclick = () => {
        App.rosterTab = k; App.editorSel = null;
        buildRosterTabs(); buildRoster(); drawEditor(); renderSuggestions(null);
      };
      wrap.appendChild(b);
    }
  };

  const rosterState = (team, no, t) => {
    const sc = activeScenario();
    const pr = E.presenceOf(App.match, sc, team, no);
    if (!pr) return { s: "bench", label: "ベンチ" };
    if (t < pr.from) return { s: "willon", label: S.tToLabel(App.match, pr.from) + " IN" };
    if (t >= pr.to && pr.to < E.playedRange(App.match).t1) return { s: "used", label: S.tToLabel(App.match, pr.to) + " OUT" };
    return { s: "on", label: "出場中" };
  };

  // #92b: 未較正（テンプレ/カスタム）試合のみ、左リストで背番号・名前を直接編集できる。
  let rosterEdit = null;   // { team, no } 編集中の行
  const rosterEditable = () => App.match.meta.calibrated === false;

  const commitRosterEdit = (team, oldNo) => {
    const numEl = $("#redNum"), nameEl = $("#redName"), posEl = $("#redPos");
    if (!numEl || !nameEl) return;
    const live = !!liveState.session;   // ライブの試合は記録から作り直すので、直しは記録の名簿にも書く（#268）
    let patch = {
      no: numEl.value === "" ? null : +numEl.value,
      name: nameEl.value,
      pos: posEl ? posEl.value : undefined,
    };
    if (live) patch = liveRosterDiff(team, oldNo, patch);
    if (!patch) { rosterEdit = null; buildRoster(); return; }   // 変わる物が無い。欄を閉じるだけ
    const kept = live ? liveRosterFix(team, oldNo, patch) : null;
    const r = kept && !kept.ok ? kept : G.editEntry(App.match, team, oldNo, patch);
    if (!r.ok) { if (live) liveTell(r.error, "error"); else toast(r.error, "error"); return; }   // ✎ の欄と書いた字は残す
    if (live) liveState.session = kept.session;   // 記録の側と画面の側が、両方とも通ってから替える
    closeInspEdit();   // 欄に残った前の名前が、上書きで入らないように閉じる（#266）
    const newNo = r.newNo;
    // 選んでいる仮定も新しい物体に置き換える（#216）。順番は「写す → 書く → 置き換える → 控えを消す → 計算を 1 回」。
    // refreshScenario は使わない（控えを消す前の曲線で、計算が 1 回余分に走る）。前の計算が途中なら、その結果は捨てられる。
    if (isSim()) {
      const next = S.fork(App.match, App.scenario);
      if (newNo !== oldNo) {
        // scenario 級上書き・交代の参照も再マップ（golden安全: 未較正試合のみ）
        for (const key of ["attrOverrides", "nameOverrides"]) {
          if (next[key]?.[team]?.[oldNo] != null) { next[key][team][newNo] = next[key][team][oldNo]; delete next[key][team][oldNo]; }
        }
        const swap = (no) => (no === oldNo ? newNo : no);
        next.subs[team] = next.subs[team].map((s) => ({ ...s, out: swap(s.out), in: swap(s.in) }));
      }
      replaceScenario(next);
    }
    if (newNo !== oldNo) {
      if (App.selected && App.selected.team === team && App.selected.no === oldNo) App.selected.no = newNo;
      if (App.pickOut && App.pickOut.team === team && App.pickOut.no === oldNo) App.pickOut.no = newNo;
      if (App.pickIn && App.pickIn.team === team && App.pickIn.no === oldNo) App.pickIn.no = newNo;
    }
    // 背番号・ポジション（GKスワップ含む）・名前はXI/識別/属性に影響 → 全キャッシュを更新
    dropEngineCaches(); curveStore.clear(); trailCache.clear();
    rosterEdit = null;
    buildStatic();
    drawEditor();
    updateSubSlots();
    // 危険度カーブ・シナリオ結果は curveStore 由来 → クリア後に必ず再計算する（setCore と同じ正準パターン）
    ensureCurveFor(E.actualScenario(App.match), { includeGK: false }, () => {
      ensureCurveFor(E.actualScenario(App.match), { includeGK: App.options.includeGK }, () => {});
      if (isSim()) computeOutcome(App.scenario); else renderOutcome();
    });
    if (live) liveRosterDone(team, oldNo, patch, kept);
    else toast("ロスターを更新（未較正・端末内のみ）", "gold");
  };

  const buildRoster = () => {
    const team = App.rosterTab, T = App.match.teams[team];
    const list = $("#plist");
    list.replaceChildren();
    const kit = T.kit;
    const editable = rosterEditable();
    const sorted = [...T.squad].sort((x, y) => {
      const sx = rosterState(team, x.no, App.t).s, sy = rosterState(team, y.no, App.t).s;
      const ord = { on: 0, willon: 1, bench: 2, used: 3 };
      return (ord[sx] - ord[sy]) || (x.no - y.no);
    });
    for (const p of sorted) {
      const st = rosterState(team, p.no, App.t);
      const row = document.createElement("div");
      row.className = "prow";
      row.dataset.no = p.no;
      const isGK = p.pos === "GK";
      // 編集中の行: 背番号・名前の入力欄（未較正のみ）
      if (rosterEdit && rosterEdit.team === team && rosterEdit.no === p.no) {
        row.classList.add("editing");
        // 名前は属性の中でも markup が変換する（手作りの変換はしない＝二重にしない・SEC-01）
        putMarkup(row, markup`<input id="redNum" class="numin" type="number" min="1" max="99" value="${p.no}" style="width:44px" aria-label="背番号"><select id="redPos" class="sel" style="width:50px" aria-label="ポジション">${["GK", "DF", "MF", "FW"].map(o => p.pos === o ? markup`<option value="${o}" selected>${o}</option>` : markup`<option value="${o}">${o}</option>`)}</select><input id="redName" type="text" value="${p.ja || ""}" style="flex:1;min-width:0" aria-label="選手名"><button class="btn" id="redSave" aria-label="保存">✓</button><button class="btn" id="redCancel" aria-label="取消">✕</button>`, "redit");
        list.appendChild(row);
        $("#redSave").onclick = (e) => { e.stopPropagation(); commitRosterEdit(team, p.no); };
        $("#redCancel").onclick = (e) => { e.stopPropagation(); rosterEdit = null; buildRoster(); };
        $("#redName").onkeydown = (e) => { if (e.key === "Enter") commitRosterEdit(team, p.no); if (e.key === "Escape") { rosterEdit = null; buildRoster(); } };
        continue;
      }
      const yellow = App.match.events.some(e => e.type === "yellow" && e.team === team && e.no === p.no && e.t <= App.t);
      putMarkup(row, markup`<span class="dot ${st.s === "on" ? "on" : st.s === "used" ? "used" : "off"}"></span><span class="pnum" style="background:${kitCss(kit, isGK ? "gk" : "shirt")};color:${kitCss(kit, isGK ? "gkNumber" : "number")}">${p.no}</span><span class="pname">${p.ja}${p.captain ? " ©" : ""}${yellow ? markup`<span class="ycard" title="警告"></span>` : EMPTY}</span><span class="ppos">${p.pos}</span><span class="pstat">${st.label}</span>${editable ? markup`<button class="redit" title="背番号・名前を編集" aria-label="背番号・名前を編集（未較正）">✎</button>` : EMPTY}`, "prow");
      row.onclick = () => onRosterClick(team, p, st);
      if (editable) {
        const eb = row.querySelector(".redit");
        if (eb) eb.onclick = (e) => { e.stopPropagation(); rosterEdit = { team, no: p.no }; buildRoster(); };
      }
      if (App.selected && App.selected.team === team && App.selected.no === p.no) row.classList.add("sel");
      if (App.pickOut && App.pickOut.team === team && App.pickOut.no === p.no) row.classList.add("pick-out");
      if (App.pickIn && App.pickIn.team === team && App.pickIn.no === p.no) row.classList.add("pick-in");
      list.appendChild(row);
    }
  };

  const onRosterClick = (team, p, st) => {
    // 配置エディタでスロット選択中: ベンチ選手クリック = 先発差替
    if (App.editorSel && st.s === "bench" && team === App.rosterTab && p.pos !== "GK") {
      const sc = forkIfActual();
      const r = S.withStarter(App.match, sc, team, App.editorSel, p.no);
      if (!r.validation.ok) { toast(r.validation.errors[0], "error"); return; }
      App.editorSel = null;
      refreshScenario(r.scenario);
      toast(`先発差替 — ${p.ja}`, "gold");
      return;
    }
    selectPlayer(team, p.no);
    if (st.s === "on") { App.pickOut = { team, no: p.no, ja: p.ja }; }
    else if (st.s === "bench") { App.pickIn = { team, no: p.no, ja: p.ja }; }
    updateSubSlots();
    buildRoster();
  };

  const updateSubSlots = () => {
    const so = $("#slotOut"), si = $("#slotIn");
    if (App.pickOut) { so.textContent = `OUT #${App.pickOut.no} ${App.pickOut.ja}`; so.classList.add("filled"); }
    else { so.textContent = "OUT — ピッチ上の選手をクリック"; so.classList.remove("filled"); }
    if (App.pickIn) { si.textContent = `IN #${App.pickIn.no} ${App.pickIn.ja}`; si.classList.add("filled"); }
    else { si.textContent = "IN — ベンチの選手をクリック"; si.classList.remove("filled"); }
  };

  /* --------------------------- 配置エディタ --------------------------- */
  const buildEditorStatic = () => {
    const sel = $("#fmShape");
    // #81: 10人シェイプ（10_*）は退場リシェイプ専用 — 手動の陣形変更（11人前提）からは除外
    putMarkup(sel, markup`${Object.keys(F.SHAPES).filter(k => !k.startsWith("10_")).map(k =>
      markup`<option value="${k}">${F.SHAPE_LABELS?.[k] || k}</option>`)}`, "fmshape");
  };
  const fitEditor = () => {
    const cv = $("#fmPitch");
    if (!cv) return;
    const w = cv.clientWidth || 292;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(w * 0.82 * dpr);
    const g = cv.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawEditor();
  };

  // スロット表示座標（攻撃方向=上）
  const edXY = (cv, xNorm, yNorm) => {
    const W = cv.clientWidth || 292, H = (cv.clientHeight || 234);
    const px = W / 2 - yNorm * (W / 2 - 26);
    const py = H - 20 - xNorm * (H - 40);
    return [px, py];
  };

  const editorPhase = () => {
    const sc = activeScenario();
    const team = App.rosterTab;
    const roster = E.rosterAt(App.match, sc, team, App.t);
    return { sc, team, roster, shape: F.SHAPES[roster.shape] };
  };

  const drawEditor = () => {
    const cv = $("#fmPitch");
    if (!cv || !cv.getContext || !App.rosterTab) return;
    const g = cv.getContext("2d");
    const W = cv.clientWidth || 292, H = cv.clientHeight || 234;
    g.clearRect(0, 0, W, H);
    // ピッチ
    g.fillStyle = "#081209"; g.fillRect(0, 0, W, H);
    g.strokeStyle = "rgba(196,212,240,.18)"; g.lineWidth = 1;
    g.strokeRect(10, 8, W - 20, H - 16);
    g.beginPath(); g.moveTo(10, H / 2); g.lineTo(W - 10, H / 2); g.stroke();
    g.beginPath(); g.arc(W / 2, H / 2, 22, 0, 7); g.stroke();
    // ゴール口（上=攻撃方向）
    g.strokeStyle = "rgba(231,205,150,.5)";
    g.strokeRect(W / 2 - 26, 8, 52, 14);
    g.strokeStyle = "rgba(196,212,240,.18)";
    g.strokeRect(W / 2 - 26, H - 22, 52, 14);
    g.font = "600 8px ui-monospace, monospace";
    g.fillStyle = "rgba(231,205,150,.6)";
    g.textAlign = "center";
    g.fillText("ATTACK ↑", W / 2, 30);

    const { sc, team, roster, shape } = editorPhase();
    const T = App.match.teams[team];
    for (const slot of shape) {
      const no = roster.assign[slot.id];
      if (no == null) continue;
      const p = T.squad.find(q => q.no === no);
      let tw = E.tweakOf(sc, team, slot.id) || { dx: 0, dy: 0 };
      if (App.editorDrag && App.editorDrag.slotId === slot.id && App.editorDrag.tw) tw = App.editorDrag.tw;
      const [px, py] = edXY(cv, clamp(slot.x + tw.dx, 0.02, 0.98), clamp(slot.y + tw.dy, -1, 1));
      const isGK = slot.role === "GK";
      const selHere = App.editorSel === slot.id;
      // ゾーン微調整の跡
      if (tw.dx || tw.dy) {
        const [bx, by] = edXY(cv, slot.x, slot.y);
        g.strokeStyle = "rgba(231,205,150,.35)";
        g.setLineDash([2, 3]);
        g.beginPath(); g.moveTo(bx, by); g.lineTo(px, py); g.stroke();
        g.setLineDash([]);
      }
      g.beginPath(); g.arc(px, py, 10, 0, 7);
      g.fillStyle = isGK ? T.kit.gk : T.kit.shirt; g.fill();
      g.lineWidth = selHere ? 2.5 : 1;
      g.strokeStyle = selHere ? GOLD : "rgba(8,12,20,.7)";
      g.stroke();
      g.fillStyle = isGK ? T.kit.gkNumber : T.kit.number;
      g.font = "800 9.5px ui-monospace, monospace";
      g.textBaseline = "middle";
      g.fillText(String(no), px, py + 0.5);
      g.textBaseline = "alphabetic";
      g.fillStyle = selHere ? GOLD : "rgba(236,241,250,.82)";
      g.font = "600 8px -apple-system, 'Hiragino Sans', sans-serif";
      g.fillText((p?.label || p?.ja || "").slice(0, 5), px, py + 20);
    }
    // フェーズリスト
    const phases = E.phasesOf(App.match, sc, team);
    const overridden = !!(sc.lineup && sc.lineup[team]);
    putMarkup($("#fmPhases"), markup`${phases.map(ph => markup`
      <div class="phrow">
        <span class="min">${ph.from <= 0 ? "開始" : S.tToLabel(App.match, ph.from)}</span>
        <span>${F.SHAPE_LABELS?.[ph.shape] || ph.shape}</span>
        <span style="color:var(--faint)">${overridden ? "編集済" : "実試合"}</span>
        ${overridden && ph.from > 0 ? markup`<button class="x" data-phdel="${ph.from}" title="このフェーズを削除">✕</button>` : EMPTY}
      </div>`)}`, "fmphases");
    $("#fmPhases").querySelectorAll("[data-phdel]").forEach(b => {
      b.onclick = () => {
        const sc2 = forkIfActual();
        const r = S.withoutPhase(App.match, sc2, team, +b.dataset.phdel);
        if (!r.validation.ok) { toast(r.validation.errors[0], "error"); return; }
        refreshScenario(r.scenario);
      };
    });
  };

  // エディタ操作: ドラッグ=微調整 / クリック2回=入替
  (() => {
    const cv = $("#fmPitch");
    const hitSlot = (mx, my) => {
      const { sc, team, roster, shape } = editorPhase();
      let best = null, bd = 16;
      for (const slot of shape) {
        if (roster.assign[slot.id] == null) continue;
        const tw = E.tweakOf(sc, team, slot.id) || { dx: 0, dy: 0 };
        const [px, py] = edXY(cv, clamp(slot.x + tw.dx, 0.02, 0.98), clamp(slot.y + tw.dy, -1, 1));
        const d = Math.hypot(mx - px, my - py);
        if (d < bd) { bd = d; best = slot; }
      }
      return best;
    };
    const rel = (e) => {
      const r = cv.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    cv.addEventListener("pointerdown", (e) => {
      const [mx, my] = rel(e);
      const slot = hitSlot(mx, my);
      if (!slot) { App.editorSel = null; drawEditor(); return; }
      cv.setPointerCapture(e.pointerId);
      const { sc, team } = editorPhase();
      const base = E.tweakOf(sc, team, slot.id) || { dx: 0, dy: 0 };
      App.editorDrag = { slotId: slot.id, x0: mx, y0: my, base, tw: null };
    });
    cv.addEventListener("pointermove", (e) => {
      const dr = App.editorDrag;
      if (!dr) return;
      const [mx, my] = rel(e);
      if (!dr.tw && Math.hypot(mx - dr.x0, my - dr.y0) < 6) return;
      const W = cv.clientWidth || 292, H = cv.clientHeight || 234;
      dr.tw = {
        dx: clamp(dr.base.dx - (my - dr.y0) / (H - 40), -S.TWEAK_X, S.TWEAK_X),
        dy: clamp(dr.base.dy - (mx - dr.x0) / (W / 2 - 26), -S.TWEAK_Y, S.TWEAK_Y),
      };
      drawEditor();
    });
    cv.addEventListener("pointerup", () => {
      const dr = App.editorDrag;
      App.editorDrag = null;
      if (!dr) return;
      const team = App.rosterTab;
      if (dr.tw) {
        // ドラッグ確定 → 微調整を適用
        const sc = forkIfActual();
        const r = S.withTweak(App.match, sc, team, dr.slotId, dr.tw.dx, dr.tw.dy);
        if (!r.validation.ok) { toast(r.validation.errors[0], "error"); drawEditor(); return; }
        refreshScenario(r.scenario);
        return;
      }
      // クリック: 選択 → 2つ目で入替
      if (App.editorSel && App.editorSel !== dr.slotId) {
        const sc = forkIfActual();
        const r = S.withSlotSwap(App.match, sc, team, App.t, App.editorSel, dr.slotId);
        App.editorSel = null;
        if (!r.validation.ok) { toast(r.validation.errors[0], "error"); drawEditor(); return; }
        refreshScenario(r.scenario);
        toast("配置を入替", "gold");
      } else {
        App.editorSel = App.editorSel === dr.slotId ? null : dr.slotId;
        drawEditor();
      }
    });
  })();

  $("#fmApply").onclick = () => {
    const team = App.rosterTab;
    const shape = $("#fmShape").value;
    const min = parseInt($("#fmMin").value, 10) || 0;
    const sc = forkIfActual();
    const r = S.withFormation(App.match, sc, team, min, shape);
    if (!r.validation.ok) { toast(r.validation.errors[0], "error"); return; }
    refreshScenario(r.scenario);
    toast(`${App.match.teams[team].name} → ${F.SHAPE_LABELS?.[shape] || shape}（${min <= 1 ? "開始" : min + "'"}）`, "gold");
  };
  $("#fmClearTweaks").onclick = () => {
    if (!isSim() || !App.scenario.tweaks?.[App.rosterTab]) return;
    const next = S.fork(App.match, App.scenario);
    delete next.tweaks[App.rosterTab];
    refreshScenario(next);
    toast("微調整を解除", "gold");
  };
  $("#fmReset").onclick = () => {
    if (!isSim()) return;
    const r = S.clearLineup(App.match, App.scenario, App.rosterTab);
    App.editorSel = null;
    refreshScenario(r.scenario);
    toast(`${App.match.teams[App.rosterTab].name}の布陣を実試合に戻しました`, "gold");
  };

  /* --------------------------- 交代適用 --------------------------- */
  const applySub = (team, out, inn, t) => {
    const sc = forkIfActual();
    const r = S.withSub(App.match, sc, team, { t, out, in: inn });
    if (!r.validation.ok) {
      putMarkup($("#subErrors"), markup`${r.validation.errors.map((e, i) => markup`${i ? markup`<br>` : EMPTY}⚠ ${e}`)}`, "suberr");
      return false;
    }
    $("#subErrors").textContent = "";
    App.pickOut = null; App.pickIn = null;
    updateSubSlots();
    refreshScenario(r.scenario);
    const pOut = App.match.teams[team].squad.find(q => q.no === out);
    const pIn = App.match.teams[team].squad.find(q => q.no === inn);
    toast(`${S.tToLabel(App.match, t)} ${pOut.ja} → ${pIn.ja}`, teamKind(team));
    return true;
  };

  $("#subApply").onclick = () => {
    if (!App.pickOut || !App.pickIn) { $("#subErrors").textContent = "⚠ OUTとINの両方を選択してください"; return; }
    if (App.pickOut.team !== App.pickIn.team) { $("#subErrors").textContent = "⚠ OUTとINは同一チームから選択してください"; return; }
    const min = parseInt($("#subMin").value, 10) || 60;
    applySub(App.pickOut.team, App.pickOut.no, App.pickIn.no, S.minuteToT(App.match, min));
  };
  $("#subNow").onclick = () => { $("#subMin").value = S.tToMinute(App.match, App.t); };
  $("#subClear").onclick = () => { App.pickOut = null; App.pickIn = null; $("#subErrors").textContent = ""; updateSubSlots(); buildRoster(); };
  $("#btnReset").onclick = () => {
    closeInspEdit();
    App.scenario = null; App.editorSel = null;
    buildScenarioChips(); buildSubList(); buildRoster(); drawEditor(); renderSuggestions(null); renderOutcome();
    toast("実試合データに戻しました", "info");
  };

  // #80: 外的失点（仮定）の注入
  const buildShockTeamSel = () => {
    const sel = $("#shockTeam");
    if (sel) putMarkup(sel, markup`${teamOrder().map(k => markup`<option value="${k}">${App.match.teams[k].name}</option>`)}`, "shockteam");
  };
  $("#shockAdd") && ($("#shockAdd").onclick = () => {
    const team = $("#shockTeam").value, min = +$("#shockMin").value, kind = $("#shockKind").value;
    const sc = forkIfActual();
    const r = S.withShockGoal(App.match, sc, { t: S.minuteToT(App.match, min), team, kind });
    if (!r.validation.ok) { toast(r.validation.errors[0], "error"); return; }
    refreshScenario(r.scenario);
    toast(kind === "manual"
      ? `🧾 スコアを記帳 +1（${App.match.teams[team].name}・${min}'）— 実記録は不変（what-if）`
      : `⚡ 仮定の外的失点を注入（${App.match.teams[team].name}・${min}'）— 実試合への断定ではありません`, "gold");
  });
  // #128: 減点（記録/生成ゴールの手動取消）
  $("#removeAdd") && ($("#removeAdd").onclick = () => {
    const team = $("#shockTeam").value, min = +$("#removeMin").value;
    const sc = forkIfActual();
    const r = S.withRemoveGoal(App.match, sc, { team, t: S.minuteToT(App.match, min) });
    if (!r.validation.ok) { toast(r.validation.errors[0], "error"); return; }
    refreshScenario(r.scenario);
    toast(`➖ ${App.match.teams[team].name} の ${min}' 前後のゴールを取消（what-if・実記録は不変）`, "gold");
  });

  $("#btnAdvise").onclick = () => {
    const sc = activeScenario();
    const adv = S.advise(App.match, sc, App.t, App.rosterTab, { includeGK: App.options.includeGK });
    renderSuggestions(adv);
  };
  const renderSuggestions = (adv) => {
    const box = $("#suggestions");
    if (!adv) { box.replaceChildren(); return; }
    if (adv.suggestions.length === 0) {
      putMarkup(box, markup`<div class="suggestion"><div class="why">交代枠が残っていないか、有効な候補がありません（残枠 ${adv.context.remaining}）</div></div>`, "advnone");
      return;
    }
    // 提案の一覧と文脈の行を 1 回で書く（後から差し込まない）
    putMarkup(box, markup`${adv.suggestions.map((s, i) => markup`
      <div class="suggestion">
        <div class="head"><span class="eyebrow">#${i + 1}</span> OUT ${s.outJa} → IN ${s.inJa}
          <button class="btn" style="margin-left:auto;padding:3px 9px" data-adv="${i}">適用</button></div>
        <div class="why">${s.reason}</div>
      </div>`)}<div class="why" style="margin-top:6px;color:var(--faint)">文脈: 被危険度${Math.round(adv.context.oppDanger)} / 自危険度${Math.round(adv.context.ownDanger)} / 残枠${adv.context.remaining} — 全提案は規則検証済み</div>`, "advice");
    box.querySelectorAll("[data-adv]").forEach(btn => {
      btn.onclick = () => {
        const s = adv.suggestions[+btn.dataset.adv];
        applySub(App.rosterTab, s.out, s.in, App.t);
        renderSuggestions(null);
      };
    });
  };

  const buildScenarioChips = () => {
    const wrap = $("#scenarioChips");
    wrap.replaceChildren();
    const mk = (label, active, onclick, removable, sc) => {
      const c = document.createElement("span");
      c.className = "chip" + (active ? " active" : "");
      c.textContent = label;
      c.onclick = onclick;
      if (removable) {
        const x = document.createElement("b");
        x.textContent = " ✕";
        x.style.cursor = "pointer";
        x.onclick = (e) => {
          e.stopPropagation();
          closeInspEdit();
          App.scenarios = App.scenarios.filter(s => s !== sc);
          if (App.scenario === sc) App.scenario = null;
          buildScenarioChips(); buildSubList(); buildRoster(); drawEditor(); renderOutcome();
        };
        c.appendChild(x);
      }
      wrap.appendChild(c);
    };
    mk("実試合", !isSim(), () => {
      closeInspEdit();
      App.scenario = null;
      buildScenarioChips(); buildSubList(); buildRoster(); drawEditor(); renderOutcome();
    }, false);
    for (const sc of App.scenarios) {
      mk(sc.label, App.scenario === sc, () => {
        closeInspEdit();
        App.scenario = sc;
        buildScenarioChips(); buildSubList(); buildRoster(); drawEditor();
        if (!outcomeReady(sc)) computeOutcome(sc);
        else {
          if (App.computing === sc) App.computing = null;   // 答えが来なかった計算の印を外す（残ると、代謝が「…」のまま・#303）
          ensureCurveFor(sc, { includeGK: App.options.includeGK }, () => {}); renderOutcome();
        }
      }, true, sc);
    }
    $("#simChip").style.display = isSim() ? "" : "none";
  };

  const buildSubList = () => {
    const sc = activeScenario();
    const rows = [];
    for (const k of teamOrder()) {
      const T = App.match.teams[k];
      for (let i = 0; i < (sc.subs[k] || []).length; i++) {
        const s = sc.subs[k][i];
        const o = T.squad.find(p => p.no === s.out), n = T.squad.find(p => p.no === s.in);
        rows.push({ t: s.t, k, i, body: markup`<span class="min num">${s.min || S.tToLabel(App.match, s.t)}</span><span class="pnum" style="background:${kitCss(T.kit, "shirt")};color:${kitCss(T.kit, "number")};width:20px;height:16px;font-size:9.5px;border-radius:3px;display:inline-flex;align-items:center;justify-content:center">${[...k][0]}</span><span style="flex:1">${o?.ja ?? s.out} → <b>${n?.ja ?? s.in}</b></span>` });
      }
      // #81: 退場（数的不利）行 — 赤カードで明示・✕で取り消し
      for (let i = 0; i < ((sc.outages && sc.outages[k]) || []).length; i++) {
        const og = sc.outages[k][i];
        const p = T.squad.find(q => q.no === og.no);
        rows.push({ t: og.t, k, i, outage: true, body: markup`<span class="min num">${S.tToLabel(App.match, og.t)}</span><span style="width:14px;height:18px;background:#C33;border-radius:2px;display:inline-block;box-shadow:0 0 0 1px rgba(255,255,255,.25)" title="退場"></span><span style="flex:1"><b>${p?.ja ?? og.no}</b> 退場（${og.kind === "injury-no-sub" ? "負傷・枠なし" : "レッド"}）→ 10人</span>` });
      }
    }
    // #123: 配置編集の履歴行 — 時刻グループごとに表示・✕で該当時刻のみ取り消し
    {
      const groups = new Map();
      for (const a of (sc.editAnchors || [])) {
        const gk = Math.round(a.t);
        const g = groups.get(gk) || { n: 0, ball: false };
        g.n++; groups.set(gk, g);
      }
      for (const b2 of (sc.editBall || [])) {                     // #127: ボール編集も同グループへ
        const gk = Math.round(b2.t);
        const g = groups.get(gk) || { n: 0, ball: false };
        g.ball = true; groups.set(gk, g);
      }
      for (const [gt, g] of [...groups.entries()].sort((x, y) => x[0] - y[0])) {
        const what = g.n ? `${g.n}人${g.ball ? "＋ボール" : ""}` : "ボール";
        rows.push({ t: gt, k: "E", i: gt, edit: true, body: markup`<span class="min num">${S.tToLabel(App.match, gt)}</span><span title="配置編集">✏</span><span style="flex:1">配置編集（${what}）— この時刻を通過</span>` });
      }
    }
    // #80: 外的失点（仮定）行 — ⚡で明示・✕で取り消し
    const SHOCK_JA = { "manual": "手動記帳", "ref-penalty": "誤審PK", "ref-offside-missed": "オフサイド見逃し", "deflection": "デフレクション",
      "keeper-error": "GKミス", "set-piece": "セットピース混戦", "own-goal": "オウンゴール" };
    for (let i = 0; i < (sc.shockGoals || []).length; i++) {
      const sg = sc.shockGoals[i];
      const T = App.match.teams[sg.team];
      const manual = sg.kind === "manual";
      rows.push({ t: sg.t, k: sg.team, i, shock: true, body: markup`<span class="min num">${S.tToLabel(App.match, sg.t)}</span><span title="${manual ? "スコア修正（記帳）" : "外的失点（仮定）"}">${manual ? "🧾" : "⚡"}</span><span style="flex:1"><b>${T?.name ?? sg.team}</b> に${manual ? "得点を記帳" : "仮定ゴール"}（${Object.hasOwn(SHOCK_JA, sg.kind) ? SHOCK_JA[sg.kind] : sg.kind}）</span>` });
    }
    // #128: 減点行 — ➖ で明示・✕で取り消し
    for (let i = 0; i < (sc.removeGoals || []).length; i++) {
      const rg = sc.removeGoals[i];
      const T = App.match.teams[rg.team];
      rows.push({ t: rg.t, k: rg.team, i, rmgoal: true, body: markup`<span class="min num">${S.tToLabel(App.match, rg.t)}</span><span title="ゴール取消（what-if）">➖</span><span style="flex:1"><b>${T?.name ?? rg.team}</b> のゴールを取消（手動・実記録は不変）</span>` });
    }
    rows.sort((a, b) => a.t - b.t);
    putMarkup($("#subList"), markup`${rows.map(r =>
      markup`<div class="srow">${r.body}${isSim() ? markup`<button class="btn" style="padding:1px 7px;font-size:10px" data-del="${r.outage ? "o" : r.shock ? "q" : r.rmgoal ? "r" : r.edit ? "e" : "s"}:${r.k}:${r.i}">✕</button>` : EMPTY}</div>`
    )}`, "sublist");
    if (isSim()) {
      $("#subList").querySelectorAll("[data-del]").forEach(btn => {
        btn.onclick = () => {
          const [kind, k, i] = btn.dataset.del.split(":");
          const r = kind === "o" ? S.withoutOutage(App.match, App.scenario, k, +i)
            : kind === "q" ? S.withoutShockGoal(App.match, App.scenario, +i)
            : kind === "r" ? S.withoutRemoveGoal(App.match, App.scenario, +i)
            : kind === "e" ? globalThis.RPDX.scenlib.withoutEditGroup(App.match, App.scenario, +i)
            : S.withoutSub(App.match, App.scenario, k, +i);
          refreshScenario(r.scenario);
        };
      });
    }
  };

  /* --------------------------- シナリオ結果 --------------------------- */
  const renderOutcome = (busy) => {
    const panel = $("#outcomePanel");
    if (!isSim()) { panel.style.display = "none"; return; }
    panel.style.display = "";
    const body = $("#outcomeBody");
    const oc = App.scenario.outcome;
    $("#simChip").textContent = oc ? "SIM" : "SIM…";   // 結果が無い間、得点板は実試合の点（#303）
    $("#simChip").style.padding = oc ? "" : "2px calc(9px - .52em)";   // 「…」の分だけ余白を詰め、得点板の幅を替えない（#303）
    if (busy || !oc) {
      putMarkup(body, markup`<div class="hint">危険度曲線から結果を再計算中…</div>`, "outbusy");
      return;
    }
    const [a, b] = teamOrder();
    const changed = oc.removed.length + oc.added.length > 0;
    const evRows = [];
    for (const r of oc.removed) {
      const T = App.match.teams[r.team];
      const p = T.squad.find(q => q.no === r.no);
      evRows.push(markup`<div class="ev del"><span class="min">${r.min || ""}</span>
        <span><span class="txt">${T.name} ${p?.ja ?? r.no} のゴール</span><br><span class="why">消滅 — ${r.reason}</span></span></div>`);
    }
    for (const g of oc.added) {
      const T = App.match.teams[g.team];
      const p = g.no != null ? T.squad.find(q => q.no === g.no) : null;
      const who = g.shock ? markup`<b>仮定ゴール</b>（得点者は特定しない）` : markup`<b>${p?.ja ?? g.no}</b> のゴール`;
      evRows.push(markup`<div class="ev add"><span class="min">${g.min}</span>
        <span>${T.name} ${who}${g.shock ? " ⚡" : ""}<br><span class="why">${g.detail}</span></span></div>`);
    }
    putMarkup(body, markup`
      <div class="scoreline">
        <span class="simscore num">${oc.score[a]}<span style="color:var(--gold)"> – </span>${oc.score[b]}</span>
        <span class="arrow">←</span>
        <span class="act num">実試合 ${oc.actualScore[a]}–${oc.actualScore[b]}</span>
        ${changed ? EMPTY : markup`<span class="chip" style="margin-left:auto">結果不変</span>`}
      </div>
      ${evRows}
      <div class="delta">
        ${teamOrder().map(k => markup`
          <div class="d">
            <div class="k">${App.match.teams[k].nameEn || k} 機会創出Δ</div>
            <div class="v" style="color:${seriesCss(k, true)}">${oc.teamDelta[k].deltaPct >= 0 ? "+" : ""}${oc.teamDelta[k].deltaPct}%</div>
          </div>`)}
      </div>
      <div class="hint">同じ版・同じ計算のしかたなら、同じシナリオは同じ結果になります。判定は危険度プロセス曲線（20人・GK除外）に基づく。<br>
      これは「起こり得た未来」の<b>予測ではなく</b>、モデル規則による決定論的<b>再構成</b>です。
      実ゴールの再現はアンカー（記録準拠の再現指定）に基づくため、What-if の説明は因果の発見ではありません。</div>
      ${oc.score[a] !== oc.score[b] ? markup`<div style="margin-top:8px"><button class="btn gold" id="btnRecovery">巻き返し案を比較（ビハインド側・モデル比較）</button></div><div id="recoveryBox"></div>` : EMPTY}`, "outcome");
    // #80(B): 巻き返しシナリオ・ビルダー
    const rbtn = $("#btnRecovery");
    if (rbtn) rbtn.onclick = () => {
      rbtn.disabled = true; rbtn.textContent = "計算中…";
      const sc = App.scenario, geom = D.isGeomOnly();
      setTimeout(() => {
        const box = $("#recoveryBox");
        if (!box || App.scenario !== sc || D.isGeomOnly() !== geom) return;   // 待つ間に、札か計算のしかたが替わった（#303）
        const res = globalThis.RPDX.scenlib.recoveryPlans(App.match, App.scenario);
        if (!res.trailer || !res.plans.length) { putMarkup(box, markup`<div class="hint">有効な巻き返し候補がありません</div>`, "recnone"); rbtn.style.display = "none"; return; }
        const [ta, tb] = teamOrder();
        putMarkup(box, markup`${res.plans.map((pl, i) => markup`
          <div class="suggestion">
            <div class="head"><span class="eyebrow">#${i + 1}</span> ${pl.label}
              <span class="num" style="margin-left:auto">${pl.score[ta]}–${pl.score[tb]}</span>
              <button class="btn" style="margin-left:8px;padding:3px 9px" data-rec="${i}">適用</button></div>
            <div class="why">目的関数 ${pl.objective}（Δ攻撃 ${pl.atkGainPct >= 0 ? "+" : ""}${pl.atkGainPct}% / 被リスク +${pl.riskPct}%）— 断定ではなくモデル上の比較</div>
          </div>`)}`, "recovery");
        box.querySelectorAll("[data-rec]").forEach(bn => bn.onclick = () => {
          const pl = res.plans[+bn.dataset.rec];
          pl.scenario.label = pl.label;
          refreshScenario(pl.scenario);
          toast(`巻き返し案を適用 — ${pl.label}`, "gold");
        });
        rbtn.style.display = "none";
      }, 30);
    };
  };

  /* --------------------------- D²ダッシュボード --------------------------- */
  const MODJA = {
    SDI: "空間支配侵蝕", CPR: "保持者圧迫余裕", PLV: "パスレーン開通",
    OVL: "局所数的優位（人数）", TPA: "持続圧力（時間）", TRV: "侵攻速度（時間）",
  };
  const buildKikenTiles = () => {
    putMarkup($("#kikenTiles"), markup`${teamOrder().map(k => markup`
      <div class="kiken-tile" style="margin-top:6px">
        <span class="val num" id="kv-${k}" style="color:${seriesCss(k, true)}">0</span>
        <div><div class="lbl">${App.match.teams[k].name}の攻撃脅威</div><span class="chip ok" id="kc-${k}">OK</span></div>
      </div>`)}`, "kiken");
    putMarkup($("#modBars"), markup`${teamOrder().map(k => markup`
      <div style="margin-top:8px">
        <div class="eyebrow" style="color:${seriesCss(k, true)}">${App.match.teams[k].nameEn || k}</div>
        ${D.MODULES.map(m => markup`
          <div class="modbar" title="${MODJA[m]}">
            <span class="k">${m}</span>
            <div class="track"><div class="fill" id="mb-${k}-${m}" style="background:${seriesCss(k)}"></div></div>
            <span class="v num" id="mv-${k}-${m}">0</span>
          </div>`)}
      </div>`)}`, "modbars");
  };

  /* --------------------------- PSY パネル --------------------------- */
  let psyCtx = null;
  const fitPsy = () => {
    const cv = $("#psySpark");
    if (!cv) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round((cv.clientWidth || 292) * dpr);
    cv.height = Math.round(54 * dpr);
    psyCtx = cv.getContext("2d");
    psyCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (psyReady()) drawPsySpark();   // 大きさを書くと線が消える。PSY を切っている間は、ほかに描き直す所が無い
  };
  const buildPsyPanel = () => {
    putMarkup($("#psyMomo"), markup`${teamOrder().map(k => markup`
      <div class="momo-row" title="心理モメンタム（イベント連鎖・忘却付き / テニス解析の移植）">
        <span class="tag" style="color:${seriesCss(k, true)}">${k}</span>
        <div class="momo-track"><div class="momo-zero"></div><div class="momo-fill" id="momo-${k}"></div></div>
        <span class="mv num" id="momoV-${k}">0</span>
      </div>`)}`, "psymomo");
    putMarkup($("#psyTeams"), markup`${teamOrder().map(k => markup`
      <div class="psy-team">
        <div class="eyebrow" style="color:${seriesCss(k, true)}">${App.match.teams[k].nameEn || k} — 出場11人平均</div>
        <div class="psy-mini">
          <div class="cell"><div class="k">集中</div><div class="v num" id="psy-${k}-cn">—</div></div>
          <div class="cell"><div class="k">覚醒</div><div class="v num" id="psy-${k}-ar">—</div></div>
          <div class="cell"><div class="k">精神疲労</div><div class="v num" id="psy-${k}-mf">—</div></div>
          <div class="cell"><div class="k">HRV%</div><div class="v num" id="psy-${k}-hrv">—</div></div>
        </div>
      </div>`)}`, "psyteams");
    $("#psyHint").textContent = PSY.DISCLAIMER;
  };
  const updatePsyPanel = (psy) => {
    for (const k of teamOrder()) {
      const m = psy[k].momentum;                       // [-1.2, 1.2]
      const fill = $id(`momo-${k}`);
      const w = Math.min(Math.abs(m) / 1.2, 1) * 50;
      putStyle(fill, "left", cssNum(m >= 0 ? 50 : 50 - w, "%"), "momoleft");
      putStyle(fill, "width", cssNum(w, "%"), "momowidth");
      putStyle(fill, "background-color", seriesCss(k, true), "momocolor");
      $id(`momoV-${k}`).textContent = (m >= 0 ? "+" : "") + m.toFixed(2);
      $id(`psy-${k}-cn`).textContent = Math.round(psy[k].cn);
      $id(`psy-${k}-ar`).textContent = Math.round(psy[k].ar);
      $id(`psy-${k}-mf`).textContent = Math.round(psy[k].mf);
      $id(`psy-${k}-hrv`).textContent = Math.round(psy[k].hrv);
    }
    drawPsySpark();
  };
  const drawPsySpark = () => {
    if (!psyCtx) return;
    const cv = $("#psySpark");
    const W = cv.clientWidth || 292, H = 54;
    const g = psyCtx;
    const range = E.playedRange(App.match);
    const pts = PSY.momentumCurve(App.match, activeScenario(), 12);
    g.clearRect(0, 0, W, H);
    g.fillStyle = "rgba(5,9,17,.55)";
    g.fillRect(0, 0, W, H);
    const X = (t) => (t / range.t1) * W;
    const Y = (m) => H / 2 - (m / 1.2) * (H / 2 - 5);
    // ゼロ線 + HT
    g.strokeStyle = "rgba(196,212,240,.22)";
    g.beginPath(); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
    g.strokeStyle = "rgba(196,212,240,.3)"; g.setLineDash([2, 3]);
    g.beginPath(); g.moveTo(X(App.match.time.h1.end), 3); g.lineTo(X(App.match.time.h1.end), H - 3); g.stroke();
    g.setLineDash([]);
    // ゴールピン
    for (const ev of E.eventsOf(App.match, activeScenario())) {
      if (!E.isGoal(ev)) continue;
      g.fillStyle = seriesColor(ev.team, true);
      g.beginPath(); g.arc(X(ev.t), ev.team === teamOrder()[0] ? 6 : H - 6, 2.2, 0, 7); g.fill();
    }
    // モメンタム曲線
    for (const k of teamOrder()) {
      g.strokeStyle = seriesColor(k, true); g.lineWidth = 1.5; g.globalAlpha = 0.9;
      g.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const x = X(pts[i].t), y = Y(pts[i].v[k]);
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
    // 再生ヘッド
    g.strokeStyle = GOLD;
    g.beginPath(); g.moveTo(X(App.t), 2); g.lineTo(X(App.t), H - 2); g.stroke();
  };

  /* --------------------------- 試合スイッチャ --------------------------- */
  // #92: テンプレ試合はレジストリに常時登録せず（収録2試合の golden/テスト不変）、
  //   ここでオンデマンド生成してキャッシュする。自チーム運用の「未較正の起点」。
  let templateMatchCache = null;
  const getTemplateMatch = () => (templateMatchCache ??= G.templateMatch());
  const TPL_ID = "__tpl__";

  const buildMatchSel = () => {
    const sel = $("#matchSel");
    const reg = R.data.MATCHES || { [App.match.meta.id]: App.match };
    const ids = Object.keys(reg);
    const isTpl = App.match.meta.calibrated === false;
    sel.style.display = "";
    const opts = ids.map(id => {
      const m = reg[id];
      const [a, b] = m.teamOrder || Object.keys(m.teams);
      const label = `${m.teams[a].name} ${m.meta.score[a]}–${m.meta.score[b]} ${m.teams[b].name}`;
      return m === App.match ? markup`<option value="${id}" selected>${label}</option>` : markup`<option value="${id}">${label}</option>`;
    });
    const inReg = ids.includes(App.match.meta.id) || App.match === templateMatchCache;
    if (!inReg) opts.push(markup`<option value="__cur__" selected>📄 取込カスタム（${App.match.teams[App.match.teamOrder[0]].name}×${App.match.teams[App.match.teamOrder[1]].name}）</option>`);
    opts.push(isTpl && inReg
      ? markup`<option value="${TPL_ID}" selected>🧪 テンプレ試合（未較正・自チーム起点）</option>`
      : markup`<option value="${TPL_ID}">🧪 テンプレ試合（未較正・自チーム起点）</option>`);
    putMarkup(sel, markup`${opts}`, "matchsel");
    sel.onchange = () => {
      if (sel.value === "__cur__") return;   // 現在の取込カスタム（何もしない）
      const m = sel.value === TPL_ID ? getTemplateMatch() : Object.hasOwn(reg, sel.value) ? reg[sel.value] : null;
      if (m && m !== App.match) {
        if (!liveMayLeave()) { buildMatchSel(); liveRefuse(LIVE_STAY); return; }   // 選びを、いまの試合に戻す
        if (liveState.back && m === liveState.back.match) { liveExit(); return; }   // 開く前の試合なら、開く前の様子へ戻る（#208）
        setMatch(m);
        toast(`試合を切替 — ${m.meta.competition} ${m.meta.stage}`, "gold");
      }
    };
  };

  const buildZoneViewBtns = () => {
    const wrap = $("#zoneViewBtns");
    const opts = [["BOTH", "中立"], ...teamOrder().map(k => [k, App.match.teams[k].name + "目線"])];
    wrap.replaceChildren();
    for (const [v, label] of opts) {
      const b = document.createElement("button");
      b.className = "btn" + (App.zoneView === v ? " on" : "");
      b.textContent = label;
      b.onclick = () => { App.zoneView = v; buildZoneViewBtns(); };
      wrap.appendChild(b);
    }
  };

  const updateDashboard = (ix) => {
    let worst = null;
    for (const k of teamOrder()) {
      const v = ix[k];
      $id(`kv-${k}`).textContent = Math.round(v.total);
      const chip = $id(`kc-${k}`);
      chip.className = "chip " + STATUS[v.status];
      chip.textContent = v.status;
      for (const m of D.MODULES) {
        putStyle($id(`mb-${k}-${m}`), "width", cssNum(clamp(v.mods[m], 0, 100), "%"), "modbar");
        $id(`mv-${k}-${m}`).textContent = Math.round(v.mods[m]);
      }
      if (!worst || v.total > worst.total) worst = { ...v, team: k };
    }
    // ステータス帯
    const stCls = STATUS[worst.status];
    // #81: 数的状況バッジ（10 vs 11 等）— outages 発生中のみ表示
    let numBadge = EMPTY;
    {
      const sc = activeScenario();
      if (sc.outages) {
        const [a, b] = teamOrder();
        const na = Object.keys(E.rosterAt(App.match, sc, a, App.t).assign).length;
        const nb = Object.keys(E.rosterAt(App.match, sc, b, App.t).assign).length;
        if (na !== nb) numBadge = markup`<span class="chip warn" title="数的不利（what-if）">${na} vs ${nb}</span> `;
      }
    }
    putMarkup($("#sbText"), markup`${numBadge}<span class="chip ${stCls}">${worst.status}</span> ${worst.status === "OK"
        ? "構造安定 — D²-Field 平常域"
        : `${App.match.teams[worst.team].name}の攻撃脅威 ${Math.round(worst.total)} — ${worst.status === "CRITICAL" ? "失点危険域" : "警戒域"}`}`, "sbtext");
    // 寄与TOP
    const rows = [];
    for (const k of teamOrder()) for (const c of ix[k].contrib.slice(0, 3)) rows.push({ ...c, team: k });
    rows.sort((a, b) => b.val - a.val);
    putMarkup($("#contribList"), markup`${rows.slice(0, 5).map(c => {
      const T = App.match.teams[c.team];
      const p = T.squad.find(q => q.no === c.no);
      return markup`<div class="contrib-row">
        <span class="pnum" style="background:${kitCss(T.kit, "shirt")};color:${kitCss(T.kit, "number")};width:22px;height:18px;border-radius:4px;display:inline-flex;align-items:center;justify-content:center;font-family:var(--mono);font-weight:800">${c.no}</span>
        <span style="width:74px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${p?.ja ?? c.no}</span>
        <div class="track"><div style="height:100%;width:${cssNum(clamp(c.val, 0, 1) * 100, "%")};background:${seriesCss(c.team)}"></div></div>
        <span class="num" style="font-family:var(--mono);color:var(--muted);width:26px;text-align:right">${(c.val * 100).toFixed(0)}</span>
      </div>`;
    })}`, "contrib");
  };

  /* ----------------------------- インスペクタ ----------------------------- */
  const selectPlayer = (team, no) => {
    if (inspEdit && (inspEdit.team !== team || inspEdit.no !== no)) closeInspEdit();   // 前の選手に「適用」させない（#266）
    App.selected = { team, no };
    const T = App.match.teams[team];
    const p = T.squad.find(q => q.no === no);
    const isGK = p.pos === "GK";
    $("#inspNum").textContent = p.no;
    putStyle($("#inspNum"), "background-color", kitCss(T.kit, isGK ? "gk" : "shirt"), "inspbg");
    putStyle($("#inspNum"), "color", kitCss(T.kit, isGK ? "gkNumber" : "number"), "inspfg");
    const nmOv = E.nameOverrideOf(App.match, activeScenario(), team, no);
    const dispJa = (nmOv && (nmOv.ja || nmOv.name)) || p.ja;
    $("#inspName").textContent = dispJa + (p.captain ? " ©" : "") + (nmOv || E.attrsOf(App.match, activeScenario(), team, no) !== p.attrs ? "" : "");
    $("#inspSub").textContent = `${(nmOv && nmOv.name) || p.name} · ${p.pos} · ${p.club} · ${p.caps}キャップ${p.goals ? ` ${p.goals}G` : ""}`;
    const A = E.attrsOf(App.match, activeScenario(), team, no);
    putMarkup($("#inspAttrs"), markup`${[["速度", A.pac], ["持久", A.sta], ["守備", A.def], ["攻撃", A.att], ["技術", A.tec], ["空中", A.aer]]
      .map(([k, v]) => markup`<div class="attr"><span>${k}</span><div class="track"><div class="fill" style="width:${cssNum(v, "%")};background:${seriesCss(team)}"></div></div><span class="num">${v}</span></div>`)}`, "inspattrs");
    $("#inspector").classList.add("open");
    updateInspector(true);
  };
  // #89: 能力値・名前の編集（シナリオ級上書き → 結果再計算）
  // 開いている編集の欄（#266）: 開いたときの試合・仮定（実試合なら null）・選手と、書きかけの印、退場の時刻
  let inspEdit = null;
  // 欄を閉じて空にする。書きかけが在ったときだけ、入れなかったことを知らせる
  const closeInspEdit = () => {
    const was = inspEdit, f = $("#inspEditForm");
    inspEdit = null;
    if (!was) return;
    const inside = f.contains(document.activeElement);
    f.style.display = "none"; f.replaceChildren();
    if (was.draft) toast(`${was.name} の編集は、適用せずに閉じました`, "info");
    if (inside) $("#inspEditBtn").focus();   // #42: 消えた欄の中に、フォーカスを残さない
  };
  // 押したときの試合・仮定・選手が、開いたときと同じか。1 つでも違えば、入れずに閉じる
  const inspEditSame = () => {
    const was = inspEdit, s = App.selected;
    if (was && was.match === App.match && was.scenario === App.scenario && s && s.team === was.team && s.no === was.no) return true;
    if (was) was.draft = false;
    closeInspEdit();
    toast("仮定か試合が替わったので、入れずに閉じました", "error");
    return false;
  };
  const canDismissAt = (team, no, t) => {
    const pres = E.presenceOf(App.match, activeScenario(), team, no);
    return !!pres && t >= pres.from && t < pres.to && App.match.teams[team].squad.find(q => q.no === no)?.pos !== "GK";
  };
  const dismissLabel = (t) => `🟥 ${S.tToLabel(App.match, t)} 退場`;
  const autoShapeLabel = (team, t) => `自動 (${F.SHAPE_LABELS[F.tenManShapeFor(E.rosterAt(App.match, activeScenario(), team, t).shape)]})`;
  // 退場の札・入れる時刻・「自動」の形を、いまの時刻へ一緒に進める（updateInspector から 0.5 秒ごと）
  const tickInspEdit = () => {
    const b = inspEdit && $("#edDismiss");
    if (!b) return;
    const { team, no } = inspEdit, can = canDismissAt(team, no, App.t);
    b.disabled = !can;   // もう居ない時刻では押せない
    if (!can) return;
    inspEdit.dismissT = App.t;
    b.textContent = dismissLabel(App.t);
    const auto = $("#edDismissShape option");
    if (auto) auto.textContent = autoShapeLabel(team, App.t);
  };
  // 選手の欄ごと閉じる。中にフォーカスが在ったら、名簿のその選手の行（見えなければ、名簿を開くボタン）へ移す
  const closeInspector = (inside, team, no) => {
    $("#inspector").classList.remove("open");
    if (!inside) return;
    const row = App.rosterTab === team ? $(`#plist [data-no="${CSS.escape(String(no))}"]`) : null;
    if (row) row.tabIndex = -1;
    focusSeen(row, $("#toggleL"), $("#rosterTabs button"));
  };
  const ATTR_KEYS = [["pac","速度"],["sta","持久"],["def","守備"],["att","攻撃"],["tec","技術"],["aer","空中"]];
  const buildInspEdit = () => {
    const sel = App.selected; if (!sel) return;
    const A = E.attrsOf(App.match, activeScenario(), sel.team, sel.no);
    const nm = E.nameOverrideOf(App.match, activeScenario(), sel.team, sel.no);
    const p = App.match.teams[sel.team].squad.find(q => q.no === sel.no);
    const rows = ATTR_KEYS.map(([k, lbl]) =>
      markup`<label style="display:flex;align-items:center;gap:6px;font-size:11px;margin:2px 0">${lbl}
       <input type="range" min="20" max="99" value="${A[k]}" data-attr="${k}" style="flex:1">
       <span class="num" data-num="${k}" style="width:24px;text-align:right">${A[k]}</span></label>`);
    // #81: 退場（数的不利 what-if）— 在場中・非GKのみ・現在時刻で発生
    const canDismiss = canDismissAt(sel.team, sel.no, App.t);
    inspEdit = { match: App.match, scenario: App.scenario, team: sel.team, no: sel.no, name: (nm && nm.ja) || p.ja, draft: false, dismissT: App.t };
    putMarkup($("#inspEditForm"), markup`<label style="display:block;font-size:11px">名前<input type="text" id="edName" value="${(nm && nm.ja) || p.ja}" style="width:100%"></label>${rows}<div style="display:flex;gap:6px;margin-top:6px"><button class="btn" id="edApply">適用</button><button class="btn" id="edReset">リセット</button></div>${canDismiss ? markup`<div style="display:flex;gap:6px;margin-top:6px;align-items:center">
           <button class="btn danger" id="edDismiss" title="この時刻に退場（what-if）— チームは10人に">${dismissLabel(inspEdit.dismissT)}</button>
           <select class="sel" id="edDismissShape" title="10人リシェイプ" style="flex:1">
             <option value="">${autoShapeLabel(sel.team, inspEdit.dismissT)}</option>
             ${["10_441","10_432","10_531"].map(k => markup`<option value="${k}">${F.SHAPE_LABELS[k]}</option>`)}
           </select></div>` : EMPTY}<div class="chip est" style="margin-top:4px">能力値=モデル推定・編集はwhat-if（記録は不変）。危険度の重みが変わります。持久を変えたときと、得点が変わったときは、選手の動きも変わります。</div>`, "inspedit");
    $("#inspEditForm").querySelectorAll("input[type=range]").forEach(r =>
      r.oninput = () => { $("#inspEditForm").querySelector(`[data-num="${CSS.escape(r.dataset.attr)}"]`).textContent = r.value; draft(); });
    // 書きかけ = 欄の値が、開いたときと違う
    const values = () => [$("#edName").value, ...[...$("#inspEditForm").querySelectorAll("input[type=range]")].map(r => r.value)].join("\n");
    const first = values(), draft = () => { if (inspEdit) inspEdit.draft = values() !== first; };
    $("#edName").oninput = draft;
    $("#edApply").onclick = () => {
      if (!inspEditSame()) return;
      const newName = $("#edName").value.trim();
      const nameOv = newName && newName !== p.ja ? { ja: newName, name: newName, label: newName } : null;
      if (nameOv) {
        // 名前の編集も入口と同じ部品で確かめる。書き出すバンドルの形で確かめるので、
        // 「書き出したものを読み戻せない」シナリオを作らない（SEC-01）。シナリオを変える前に確かめる。
        const cur = activeScenario();
        const probe = { ...cur, nameOverrides: { ...(cur.nameOverrides || {}), [sel.team]: { ...((cur.nameOverrides || {})[sel.team] || {}), [sel.no]: nameOv } } };
        const chk = R.inputs.bundle(JSON.parse(SCN.serializeBundle(App.match, probe, null)));
        if (!chk.ok) { toast("⚠ この名前は使えません: " + errText(chk.errors), "error"); return; }
      }
      const next = S.fork(App.match, forkIfActual());   // 使っている物体へは書かず、写しに書く（#216）
      const ov = {};
      $("#inspEditForm").querySelectorAll("input[type=range]").forEach(r => ov[r.dataset.attr] = +r.value);
      (next.attrOverrides ??= {})[sel.team] ??= {}; next.attrOverrides[sel.team][sel.no] = ov;
      if (nameOv) { (next.nameOverrides ??= {})[sel.team] ??= {}; next.nameOverrides[sel.team][sel.no] = nameOv; }
      inspEdit.draft = false;   // 値は読み取った。閉じるときに「適用せずに」と出さない
      refreshScenario(next);    // 欄は、この中で閉じる
      selectPlayer(sel.team, sel.no);
    };
    $("#edReset").onclick = () => {
      if (!inspEditSame()) return;
      inspEdit.draft = false;
      if (App.scenario) {
        const next = S.fork(App.match, App.scenario);   // 適用と同じく、写しから消す（#216）
        if (next.attrOverrides && next.attrOverrides[sel.team]) delete next.attrOverrides[sel.team][sel.no];
        if (next.nameOverrides && next.nameOverrides[sel.team]) delete next.nameOverrides[sel.team][sel.no];
        refreshScenario(next);
      }
      closeInspEdit();
      selectPlayer(sel.team, sel.no);
    };
    // #81: 退場 what-if の適用
    $("#edDismiss") && ($("#edDismiss").onclick = () => {
      if (!inspEditSame()) return;
      const { dismissT, draft: unsent } = inspEdit, inside = $("#inspector").contains(document.activeElement);
      const sc = forkIfActual();
      const reshape = $("#edDismissShape").value || undefined;
      const r = S.withOutage(App.match, sc, sel.team, { t: dismissT, no: sel.no, kind: "red-card", ...(reshape ? { reshape } : {}) });
      if (!r.validation.ok) { inspEdit.scenario = App.scenario; toast(r.validation.errors[0], "error"); return; }
      inspEdit.draft = false;
      refreshScenario(r.scenario);   // 欄は、この中で閉じる
      const T = App.match.teams[sel.team];
      toast(`🟥 ${S.tToLabel(App.match, dismissT)} ${p.ja} 退場 — ${T.name}は10人（${r.dropped ? `後続の交代${r.dropped}件を取り下げ・` : ""}what-if）${unsent ? "（能力値などの書きかけは、適用していません）" : ""}`, "red");
      closeInspector(inside, sel.team, sel.no);
    });
  };
  $("#inspEditBtn") && ($("#inspEditBtn").onclick = () => {
    const f = $("#inspEditForm");
    if (f.style.display === "none") { buildInspEdit(); f.style.display = "block"; }
    else closeInspEdit();
  });
  $("#inspClose").onclick = () => { const was = App.selected, inside = $("#inspector").contains(document.activeElement); if (inspEdit) inspEdit.draft = false; closeInspEdit(); App.selected = null; buildRoster(); closeInspector(inside, was?.team, was?.no); };

  let lastInspect = 0;
  let metAsked = null;   // 代謝の計算を最後に頼んだ「世界と選手」の鍵（#216）
  const updateInspector = (force) => {
    if (!App.selected) return;
    if (!force && performance.now() - lastInspect < 500) return;
    lastInspect = performance.now();
    tickInspEdit();
    const { team, no } = App.selected;
    const dist = E.distanceCovered(App.match, activeScenario(), team, no, App.t);
    $("#inspDist").textContent = fmtDist(dist);
    const fat = E.fatigueOf(App.match, activeScenario(), team, no, App.t);
    $("#inspFat").textContent = Math.round(fat * 100) + "%";
    const c = App.lastIx?.[team]?.contrib.find(q => q.no === no);
    $("#inspThreat").textContent = c ? (c.val * 100).toFixed(0) : "—";
    const st = rosterState(team, no, App.t);
    const evs = E.eventsOf(App.match, activeScenario());
    const goals = evs.filter(e => E.isGoal(e) && e.team === team && E.scorerOf(e) === no && e.t <= App.t).length;
    const yellow = App.match.events.some(e => e.type === "yellow" && e.team === team && e.no === no && e.t <= App.t);
    putMarkup($("#inspStat"), markup`${st.label}${goals ? ` · G×${goals}` : ""}${yellow ? markup` · <span class="ycard"></span>` : EMPTY}`, "inspstat");
    // PSY（正準曲線が用意できてから — 決定論・非予測のヒューリスティック推定）
    const ps = psyReady() ? PSY.playerAt(App.match, activeScenario(), team, no, App.t) : null;
    App.lastPsySel = ps;
    $("#inspCn").textContent = ps ? Math.round(ps.cn) : "—";
    $("#inspAr").textContent = ps ? Math.round(ps.ar) : "—";
    $("#inspMf").textContent = ps ? Math.round(ps.mf) + "%" : "—";
    $("#inspHrv").textContent = ps ? Math.round(ps.hrv) + "%" : "—";
    // 代謝負荷サマリ（#21 physio — チャンク計算・キャッシュ命中時は即時）。頼むのも書くのも、ここだけ（#216）。
    // 世界か選手が変わったときだけ計算し直す。実試合は null で引く（E.actualScenario は呼ぶたびに新しい物体になる）
    const putMet = (met, spr) => { $("#inspMet").textContent = met; $("#inspSpr").textContent = spr; };
    const metKey = () => App.selected && `${E.cacheKey(App.match, isSim() ? App.scenario : null)}|${App.selected.team}|${App.selected.no}`;
    if ((App.computing && App.computing === App.scenario) || (isSim() && !outcomeReady(App.scenario))) { metAsked = null; putMet("…", "…"); return; }   // 結果が付く前の世界では計算しない
    const key = metKey();
    if (key === metAsked || !$("#inspector").classList.contains("open")) return;
    metAsked = key;   // 控えにあると答えはその場で返るので、頼む前に覚える
    putMet("…", "…");
    PHYS.summaryAsync(App.match, activeScenario(), team, no, (s) => {
      // 待つ間に世界か選手が変わっていたら捨てる。同じ所へ戻ったときに頼み直せるように、覚えた鍵も空にする
      if (key !== metAsked || key !== metKey()) { if (key === metAsked) metAsked = null; return; }
      if (!s) { putMet("—", "—"); return; }
      putMet(`${s.avgP.toFixed(1)} W/kg · ${Math.round(s.loadKJ)} kJ/kg`, `${s.sprints}回 / ${Math.round(s.hsr)}m`);
    });
  };

  /* ----------------------------- タイムライン ----------------------------- */
  const trailCache = new Map();   // 軌跡メモ（鍵は E.cacheKey。試合の差し替えと名簿の編集では、使わなくなるので消す）
  let tlLastSig = null;           // 再描画スキップ用（停止中に毎フレーム描かない）
  const fitTimeline = () => {
    const cv = $("#tlCanvas");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(cv.clientWidth * dpr);
    cv.height = Math.round(cv.clientHeight * dpr);
    tlCtx = cv.getContext("2d");
    tlCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    tlLastSig = null;
  };

  // 記号マーカー（絵文字を使わない）
  const drawMarker = (g, kind, x, y, color) => {
    g.save();
    if (kind === "goal") {
      g.beginPath(); g.arc(x, y, 3.6, 0, 7);
      g.fillStyle = "#F2F5F9"; g.fill();
      g.lineWidth = 1.6; g.strokeStyle = color; g.stroke();
    } else if (kind === "simgoal") {
      g.translate(x, y); g.rotate(Math.PI / 4);
      g.fillStyle = GOLD;
      g.fillRect(-3.2, -3.2, 6.4, 6.4);
      g.strokeStyle = "rgba(8,12,20,.8)"; g.lineWidth = 1; g.strokeRect(-3.2, -3.2, 6.4, 6.4);
    } else if (kind === "ghost") {
      g.beginPath(); g.arc(x, y, 3.4, 0, 7);
      g.strokeStyle = "rgba(148,162,189,.55)"; g.lineWidth = 1.3; g.stroke();
      g.strokeStyle = "rgba(255,122,110,.9)"; g.lineWidth = 1.4;
      g.beginPath(); g.moveTo(x - 4.5, y - 4.5); g.lineTo(x + 4.5, y + 4.5); g.stroke();
      g.beginPath(); g.moveTo(x + 4.5, y - 4.5); g.lineTo(x - 4.5, y + 4.5); g.stroke();
    } else if (kind === "yellow") {
      g.fillStyle = "#FFC61A";
      g.fillRect(x - 1.8, y - 4.5, 3.6, 9);
    } else if (kind === "red") {
      g.fillStyle = "#E5484D";
      g.fillRect(x - 1.8, y - 4.5, 3.6, 9);
    } else if (kind === "save") {
      g.translate(x, y); g.rotate(Math.PI / 4);
      g.strokeStyle = "#7FA6FF"; g.lineWidth = 1.5;
      g.strokeRect(-2.8, -2.8, 5.6, 5.6);
    } else if (kind === "sub") {
      g.strokeStyle = color; g.lineWidth = 1.5; g.lineCap = "round";
      g.beginPath(); g.moveTo(x - 3.5, y - 1.2); g.lineTo(x + 3.5, y - 1.2); g.lineTo(x + 1.2, y - 3.8); g.stroke();
      g.beginPath(); g.moveTo(x + 3.5, y + 1.6); g.lineTo(x - 3.5, y + 1.6); g.lineTo(x - 1.2, y + 4.2); g.stroke();
    }
    g.restore();
  };

  const drawTimeline = () => {
    if (!tlCtx) return;
    // 内容が変わらないフレームは描かない（停止中のCPU/GPU節約）
    const sc0 = activeScenario();
    const sig = `${App.t.toFixed(2)}|${E.cacheKey(App.match, sc0)}|` +
      `${actualCurve() ? 1 : 0}${activeCurve() ? 1 : 0}`;
    if (sig === tlLastSig) return;
    tlLastSig = sig;
    const cv = $("#tlCanvas");
    const W = cv.clientWidth, H = cv.clientHeight;
    const g = tlCtx;
    const range = E.playedRange(App.match);
    const X = (t) => (t / range.t1) * W;
    const Y = (v) => H - 8 - (v / 100) * (H - 26);
    g.clearRect(0, 0, W, H);
    g.fillStyle = "rgba(5,9,17,.7)";
    g.fillRect(0, 0, W, H);

    // 15分グリッド + HT
    g.strokeStyle = "rgba(196,212,240,.1)"; g.lineWidth = 1;
    g.fillStyle = "rgba(92,108,140,.9)"; g.font = "9px ui-monospace, Menlo, monospace";
    for (let min = 15; min * 60 < range.t1; min += 15) {
      const t = min <= 45 ? min * 60 : App.match.time.h2.start + (min - 45) * 60;
      if (t > range.t1) break;
      g.beginPath(); g.moveTo(X(t), 14); g.lineTo(X(t), H - 8); g.stroke();
      g.fillText(`${min}'`, X(t) + 3, H - 11);
    }
    const htX = X(App.match.time.h1.end);
    g.strokeStyle = "rgba(196,212,240,.35)";
    g.setLineDash([2, 3]);
    g.beginPath(); g.moveTo(htX, 6); g.lineTo(htX, H - 6); g.stroke();
    g.setLineDash([]);
    g.fillStyle = "rgba(148,162,189,.9)";
    g.fillText("HT", htX + 3, 12);

    // フェーズ帯（#32）: 上端3pxに局面を色分け（保持チーム色の濃淡・set-piece=白系）
    if (globalThis.RPDX.tactics) {
      const strip = globalThis.RPDX.tactics.phaseStrip(App.match, sc0, Math.min(300, W >> 1));
      const PHC = {
        "set-piece": "rgba(230,236,248,.75)", "transition": "rgba(255,160,64,.8)",
        "build-up": "rgba(110,130,170,.55)", "progression": "rgba(120,170,255,.6)",
        "finishing": "rgba(255,90,90,.8)",
      };
      const teamTint = (team) => team === App.match.possessionPlus ? 1 : 0.55;
      const x0 = X(range.t0), x1 = X(range.t1);
      const bw = (x1 - x0) / strip.length;
      for (let i = 0; i < strip.length; i++) {
        const s = strip[i];
        g.globalAlpha = s.team ? teamTint(s.team) : 0.4;
        g.fillStyle = PHC[s.phase] || "rgba(120,120,120,.4)";
        g.fillRect(x0 + i * bw, 2, Math.ceil(bw), 3);
      }
      g.globalAlpha = 1;
    }

    // 閾値ガイド
    for (const [v, lbl] of [[D.WARN_AT, "WARN 45"], [D.CRIT_AT, "CRIT 75"]]) {
      g.strokeStyle = "rgba(196,212,240,.2)"; g.setLineDash([4, 4]);
      g.beginPath(); g.moveTo(0, Y(v)); g.lineTo(W, Y(v)); g.stroke();
      g.setLineDash([]);
      g.fillStyle = "rgba(148,162,189,.7)";
      g.fillText(lbl, W - 52, Y(v) - 3);
    }

    // 曲線
    const act = actualCurve();
    const cur = activeCurve();
    const smoothV = (pts, i, key) => {
      let s = 0, n = 0;
      for (let j = Math.max(0, i - 2); j <= Math.min(pts.length - 1, i + 2); j++) { s += pts[j].v[key]; n++; }
      return s / n;
    };
    const drawCurve = (pts, key, color, dashed, alpha, fill) => {
      if (!pts) return;
      if (fill) {
        g.globalAlpha = alpha * 0.14; g.fillStyle = color;
        g.beginPath();
        g.moveTo(X(pts[0].t), Y(0));
        for (let i = 0; i < pts.length; i++) g.lineTo(X(pts[i].t), Y(smoothV(pts, i, key)));
        g.lineTo(X(pts[pts.length - 1].t), Y(0));
        g.closePath(); g.fill();
        g.globalAlpha = 1;
      }
      g.strokeStyle = color; g.globalAlpha = alpha; g.lineWidth = dashed ? 1.6 : 2;
      if (dashed) g.setLineDash([5, 4]);
      g.beginPath();
      for (let i = 0; i < pts.length; i++) {
        const x = X(pts[i].t), y = Y(smoothV(pts, i, key));
        i ? g.lineTo(x, y) : g.moveTo(x, y);
      }
      g.stroke();
      g.setLineDash([]); g.globalAlpha = 1;
    };
    const simActive = isSim() && cur && cur !== act;
    for (const k of teamOrder()) {
      drawCurve(act, k, seriesColor(k), false, simActive ? 0.3 : 0.9, !simActive);
      if (simActive) drawCurve(cur, k, seriesColor(k, true), true, 0.95);
    }

    // イベントピン（シナリオ実効イベント + 消滅ゴーストピン）
    const sc = activeScenario();
    const evs = E.eventsOf(App.match, sc);
    const pins = [];
    for (const ev of evs) {
      if (ev.type === "goal") pins.push({ t: ev.t, kind: ev.sim ? "simgoal" : "goal", c: seriesColor(ev.team, true) });
      else if (ev.type === "yellow") pins.push({ t: ev.t, kind: "yellow" });
      else if (ev.type === "red") pins.push({ t: ev.t, kind: "red" });
      else if (ev.type === "save") pins.push({ t: ev.t, kind: "save" });
      // #196: 試合中の PK。決まればゴールと同じ印、外れ/セーブは save と同じ印で出す
      else if (ev.type === "penalty")
        pins.push({ t: ev.t, kind: ev.scored ? "goal" : "save", c: seriesColor(ev.team, true) });
    }
    if (sc.outcome) for (const r of sc.outcome.removed) pins.push({ t: r.t, kind: "ghost" });
    for (const k of teamOrder()) for (const s of (sc.subs[k] || []))
      pins.push({ t: s.t, kind: "sub", c: seriesColor(k, true) });
    for (const p of pins) {
      const x = X(p.t);
      g.strokeStyle = "rgba(230,238,250,.18)";
      g.beginPath(); g.moveTo(x, 16); g.lineTo(x, H - 8); g.stroke();
      drawMarker(g, p.kind, x, 9, p.c || "#94A2BD");
    }

    // 再生ヘッド（ゴールド）
    const px = X(App.t);
    g.fillStyle = "rgba(231,205,150,.08)";
    g.fillRect(0, 0, px, H);
    g.strokeStyle = GOLD; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(px, 0); g.lineTo(px, H); g.stroke();
    g.fillStyle = GOLD;
    g.beginPath(); g.arc(px, H - 8, 3.6, 0, 7); g.fill();
  };

  // スクラブ + ツールチップ
  (() => {
    const cv = $("#tlCanvas");
    let scrubbing = false;
    const toT = (e) => {
      const r = cv.getBoundingClientRect();
      return clamp((e.clientX - r.left) / r.width, 0, 1) * E.playedRange(App.match).t1;
    };
    cv.addEventListener("pointerdown", (e) => { scrubbing = true; cv.setPointerCapture(e.pointerId); seek(toT(e)); });
    cv.addEventListener("pointermove", (e) => {
      if (scrubbing) seek(toT(e));
      const tip = $("#tlTip");
      const t = toT(e);
      const cur = activeCurve() || actualCurve();
      const parts = [markup`<b>${E.clockAt(App.match, t).disp}</b>`];
      if (cur) {
        const i = clamp(Math.round(t / 8), 0, cur.length - 1);
        for (const k of teamOrder()) parts.push(markup`<br><span style="color:${seriesCss(k, true)}">${k}</span> 危険度 ${Math.round(cur[i].v[k])}`);
      }
      const evs = E.eventsOf(App.match, activeScenario());
      const near = evs.filter(ev => Math.abs(ev.t - t) < 60 && ev.label);
      if (near.length) parts.push(markup`<br><span style="color:var(--muted)">${near[0].min || ""} ${near[0].label}${near[0].sim ? "〔SIM生成〕" : "〔記録〕"}</span>`);
      putMarkup(tip, markup`${parts}`, "tltip");
      tip.style.display = "block";
      const edge = Math.min(window.innerWidth, $("#gl").getBoundingClientRect().right);   // 右の欄の後ろに入れない
      putStyle(tip, "left", cssNum(Math.max(0, Math.min(e.clientX + 14, edge - 320)), "px"), "tltipx");
      putStyle(tip, "top", cssNum(e.clientY - 64, "px"), "tltipy");
    });
    cv.addEventListener("pointerup", () => { scrubbing = false; });
    cv.addEventListener("pointerleave", () => { $("#tlTip").style.display = "none"; });
  })();

  /* --------------------------- 再生コントロール --------------------------- */
  const SPEEDS = [1, 4, 12, 30, 60];
  const buildSpeed = () => {
    const grp = $("#speedGrp");
    grp.replaceChildren();
    for (const s of SPEEDS) {
      const b = document.createElement("button");
      b.textContent = "×" + s;
      b.className = App.speed === s ? "on" : "";
      b.onclick = () => { App.speed = s; buildSpeed(); };
      grp.appendChild(b);
    }
  };
  buildSpeed();
  const setPlaying = (p) => {
    App.playing = p;
    $("#btnPlay").textContent = p ? "❚❚ " + t("停止") : "▶ " + t("再生");
  };
  // 利用者が時刻を動かす操作は、全部ここを通る。先にスローを終えるので、選んだ時刻から、元の速さと視点で続く（#292）
  const seek = (t) => { endGoalReplay(); App.t = clamp(t, 0, E.playedRange(App.match).t1); };
  // 人が「▶ 再生／❚❚ 停止」か空白のキーを押したとき。跳ぶのは人が押した時だけなので、setPlaying の中には入れない（起動の再生も setPlaying を通る）
  const togglePlay = () => {
    if (!App.playing && !liveState.session && App.t >= E.playedRange(App.match).t1) seek(0);   // 終わりで押したら、始めから（#296）
    setPlaying(!App.playing);
  };
  $("#btnPlay").onclick = togglePlay;
  const evTimes = () => E.eventsOf(App.match, activeScenario())
    .filter(e => ["goal", "penalty", "yellow", "red", "save", "kickoff", "halftime"].includes(e.type)).map(e => e.t);
  $("#btnPrevEv").onclick = () => {
    const ts = evTimes().filter(t => t < App.t - 2);
    seek(ts.length ? Math.max(...ts) : 0);
  };
  $("#btnNextEv").onclick = () => {
    const ts = evTimes().filter(t => t > App.t + 2);
    seek(ts.length ? Math.min(...ts) : E.playedRange(App.match).t1);
  };

  /* ------------------------------ トースト ------------------------------ */
  // 知らせ: 文は文字として、色は種類（class）で付ける（SEC-01）。
  // 種類: info（通常）・error・gold・amber/blue（チームの色＝系列の明るい色）・red（退場）
  const TOAST_KINDS = ["info", "error", "gold", "amber", "blue", "red"];
  // 同時に出すのは 3 件まで。超えたらエラーでない古いものから消す（全部エラーのときだけ古いエラーを消す）。
  // 同じ文が出ている間は足さずに時間を延ばす。回数を添えるのはエラーだけ
  // （試合の出来事の知らせに「2 回目」が付くと、退場や 2 点目と読めるため）。
  // 続けて断られても、知らせが積み重なって画面を覆わないようにする。
  const TOAST_MAX = 3;
  const toastsShown = [];   // 出ている知らせ（古い順）: { text, kind, el, count, n, timer }
  const toastDrop = (t, fade) => {
    const i = toastsShown.indexOf(t);
    if (i >= 0) toastsShown.splice(i, 1);
    clearTimeout(t.timer);
    if (!fade) { t.el.remove(); return; }
    t.el.style.opacity = "0"; t.el.style.transition = "opacity .4s";
    setTimeout(() => t.el.remove(), 450);
  };
  // 失敗の知らせは、読み切れるよう長めに残す
  const toastArm = (t) => { clearTimeout(t.timer); t.timer = setTimeout(() => toastDrop(t, true), t.kind === "error" ? 10000 : 3800); };
  const toast = (text, kind) => {
    const k = TOAST_KINDS.includes(kind) ? kind : "info";
    const s = String(text);
    const same = toastsShown.find((t) => t.text === s && t.kind === k);
    if (same) {
      if (k === "error") {
        same.n++;
        same.count.textContent = `（${same.n} 回目）`;
        same.count.hidden = false;
      }
      toastArm(same);
      return;
    }
    while (toastsShown.length >= TOAST_MAX) toastDrop(toastsShown.find((t) => t.kind !== "error") || toastsShown[0], false);
    const d = document.createElement("div");
    d.className = "toast";
    const dot = document.createElement("span");
    dot.className = "tdot k-" + k;
    // 文と回数の印を 1 つの流れに置く。回数が付いても文の幅は縮まず、印は文の後ろに続くか次の行へ回る
    const body = document.createElement("span");
    body.className = "tbody";
    const msg = document.createElement("span");
    putText(msg, s, "toast");
    const count = document.createElement("span");
    count.className = "tcount";
    count.hidden = true;
    body.append(msg, count);
    d.append(dot, body);
    // 失敗の知らせは読み上げる（印は足す前に付ける）
    if (k === "error") d.setAttribute("role", "alert");
    $("#toasts").appendChild(d);
    const t = { text: s, kind: k, el: d, count, n: 1, timer: 0 };
    toastsShown.push(t);
    toastArm(t);
  };
  // #134: ゴール・スロー・リプレイ — 得点通過時に ~5秒巻き戻してスローでゴール裏カメラ再生。
  // 既存 stateAt/アンカーのみ参照＝結果・再現性は不変（純カメラ+時刻演出）。編集フレーム中/多重発火は抑止。
  const maybeGoalReplay = (ev) => {
    if (!App.options.goalReplay || !App.playing || App.replay || App.editFrame) return;
    const st = E.stateAt(App.match, activeScenario(), ev.t);
    const side = st.ball.x >= 0 ? 1 : -1;
    App.replay = { endT: Math.min(ev.t + 2.6, E.playedRange(App.match).t1), restoreT: App.t, restoreSpeed: App.speed, restoreCam: App.camPreset || "broadcast" };
    App.t = Math.max(0, ev.t - 5);      // 巻き戻し（大ジャンプ＝checkCrossings は t1-t0<=0 で発火せず）
    App.speed = 1.2;                     // スロー（通常12x → 1.2x）
    renderer.replayCam(side, false);
    const badge = $("#replayBadge"); if (badge) badge.style.display = "";
  };
  const endGoalReplay = () => {
    if (!App.replay) return;
    App.t = App.replay.restoreT; App.speed = App.replay.restoreSpeed;
    renderer.setPreset(App.replay.restoreCam, false);
    App.replay = null;
    const badge = $("#replayBadge"); if (badge) badge.style.display = "none";
  };
  // 試合の出来事の知らせの文と種類（得点・警告・退場・セーブ・PK・区切り）。ほかの種類は null。
  // label は表示だけの欄で、手で書いた試合やライブの書き方では省かれうる。文字の label があれば
  // 今までと同じ文にし、無いとき（文字でないときも）は種類と時刻（あればチーム名）で組み立てる。
  const eventNote = (ev) => {
    const label = typeof ev.label === "string" && ev.label !== "" ? ev.label : null;
    const teams = App.match.teams;
    const team = typeof ev.team === "string" && Object.hasOwn(teams, ev.team) ? (teams[ev.team]?.name ?? "") : "";
    const tail = team === "" ? "" : ` ${team}`;
    const when = () => ev.min || E.clockAt(App.match, ev.t).disp;
    if (ev.type === "goal") return { kind: ev.sim ? "gold" : teamKind(ev.team),
      text: label ? `GOAL ${ev.min || ""} ${label.replace(/^GOAL(〔SIM〕)? /, "")}` : `GOAL ${when()}${tail}` };
    if (ev.type === "yellow") return { kind: "amber",
      text: label ? `警告 ${ev.min || ""} ${label.replace("警告 ", "")}` : `警告 ${when()}${tail}` };
    if (ev.type === "red") return { kind: "red",
      text: label ? `退場 ${ev.min || ""} ${label.replace(/^退場 /, "")}` : `退場 ${when()}${tail}` };
    if (ev.type === "save") return { kind: "blue", text: label || `セーブ ${when()}${tail}` };
    if (ev.type === "penalty") return { kind: ev.scored ? teamKind(ev.team) : "blue",
      text: `PK ${label ? ev.min || "" : when()} ${ev.scored ? "成功" : "失敗"}${label ? " " + label : tail}` };
    if (ev.type === "halftime") return { kind: "info", text: label || `区切り ${when()}` };
    if (ev.type === "fulltime") return { kind: "info", text: label || `試合終了 ${when()}` };
    return null;
  };
  const checkCrossings = (t0, t1) => {
    if (t1 - t0 <= 0 || t1 - t0 > App.speed * 0.6 + 2) return;
    const sc = activeScenario();
    for (const ev of E.eventsOf(App.match, sc)) {
      if (ev.t > t0 && ev.t <= t1) {
        const note = eventNote(ev);
        if (note) toast(note.text, note.kind);
        if (ev.type === "goal") maybeGoalReplay(ev);   // #134: ゴール・スロー・リプレイ（純カメラ演出・SIM不変）
      }
    }
    for (const k of teamOrder()) for (const s of (sc.subs[k] || [])) {
      if (s.t > t0 && s.t <= t1) {
        const T = App.match.teams[k];
        const o = T.squad.find(p => p.no === s.out), n = T.squad.find(p => p.no === s.in);
        toast(`交代 ${T.name} ${o?.ja} → ${n?.ja}`, teamKind(k));
        buildRoster();
      }
    }
  };

  /* ------------------------------ モーダル ------------------------------ */
  document.querySelectorAll("[data-close]").forEach(b => b.onclick = () => $id(b.dataset.close).classList.remove("open"));
  document.querySelectorAll(".modal-back").forEach(m => m.addEventListener("pointerdown", (e) => { if (e.target === m) m.classList.remove("open"); }));
  $("#btnInfo").onclick = () => $("#modalInfo").classList.add("open");
  $("#btnModel").onclick = () => $("#modalModel").classList.add("open");
  $("#btnCustom").onclick = () => {
    if (!$("#customJson").value) $("#customJson").value = JSON.stringify(G.template(), null, 2);
    $("#modalCustom").classList.add("open");
  };

  const buildInfoModal = () => {
    const m = App.match, [a, b] = teamOrder();
    const xiRows = (k) => {
      const T = m.teams[k];
      const shape = F.SHAPES[T.phases[0].shape];
      return shape.map(s => {
        const p = T.squad.find(q => q.no === T.phases[0].assign[s.id]);
        return markup`<span class="chip" style="margin:2px 3px 2px 0">${p.no} ${p.ja}</span>`;
      });
    };
    // #92c: 出典表示を較正状態・シナリオ状態に整合させる（未較正/what-if で実記録の断定を出さない）
    const cal = m.meta.calibrated !== false;            // 収録実試合か（テンプレ/カスタムは false）
    const sim = isSim();                                // what-if シナリオが有効か
    const provNote = !cal
      ? markup`<div class="chip est" style="margin:6px 0">この試合は<b>モデル生成（未較正・実測非依存）</b>。数値は決定論モデルの汎用推定で、公式記録の出典はありません。能力値・名前・背番号・配置は編集可（自チーム起点）。</div>`
      : (sim ? markup`<div class="chip warn" style="margin:6px 0">現在 <b>what-if シナリオ</b>表示中 — 下記の記録・スコア・出典は<b>収録実試合</b>のもので、現在のシナリオ結果ではありません（シナリオ結果は右下「結果」パネル）。</div>` : EMPTY);
    const motmP = m.meta.motm && Object.hasOwn(m.teams, m.meta.motm.team) ? m.teams[m.meta.motm.team].squad.find(p => p.no === m.meta.motm.no) : null;
    putMarkup($("#infoBody"), markup`
      <h4>${m.meta.competition} ${m.meta.stage}</h4>
      <div style="color:var(--muted)">${m.meta.date} ${m.meta.kickoffLocal || ""} · ${m.meta.venue} · 観衆 ${m.meta.attendance.toLocaleString()}名 · 主審 ${m.meta.referee}</div>
      <div style="font-size:21px;font-weight:300;margin:8px 0;letter-spacing:.04em">${m.teams[a].name} ${m.meta.score[a]} – ${m.meta.score[b]} ${m.teams[b].name}${cal ? EMPTY : markup` <span class="chip est" style="vertical-align:middle">モデル生成</span>`}</div>
      ${provNote}
      ${motmP ? markup`<div class="chip warn">MOM ${motmP.ja}</div>` : EMPTY}
      <h4>スタメン${cal ? "（FIFA公式記録）" : "（モデル生成・未較正）"}</h4>
      <div><b style="color:${seriesCss(a, true)}">${m.teams[a].name}</b>（${m.teams[a].phases[0].shape} / ${m.teams[a].coach}）</div>
      <div style="margin:4px 0 8px">${xiRows(a)}</div>
      <div><b style="color:${seriesCss(b, true)}">${m.teams[b].name}</b>（${m.teams[b].phases[0].shape} / ${m.teams[b].coach}）</div>
      <div style="margin:4px 0 8px">${xiRows(b)}</div>
      <h4>スタッツ${cal ? "（実測 — 各行に出典 / プロバイダにより差があり得ます）" : "（モデル推定・未較正 — 実測の出典はありません）"}</h4>
      <div style="color:var(--muted);font-size:11px">得点板の「モデルの支配率」（広い画面だけに出ます）は、モデルが作ったパス回しから数えた値です。下の表の支配率とは、違うことが在ります。</div>
      <table class="stat-table">${(m.stats || []).map(s => markup`<tr><td class="a">${s[a] ?? s.BRA}</td><td class="k">${s.key}${cal && s.src ? markup`<div class="statsrc">出典: ${s.src}</div>` : EMPTY}</td><td class="b">${s[b] ?? s.JPN}</td></tr>`)}</table>
      <h4>パスネットワーク上位（モデル推定 — 保持チェーン由来・実パス記録ではない）</h4>
      <div style="color:var(--muted);font-size:11px">最終ラインと GK の受けは、実際より大幅に少なく出ます。</div>
      ${(() => {
        const range = E.playedRange(m);
        const net = E.passNetwork(m, E.actualScenario(m), range.t1);
        return teamOrder().map(k => {
          const T = net[k];
          const nameOf = (no) => m.teams[k].squad.find(q => q.no === no)?.label ?? no;
          const pairs = T.pairs.slice(0, 4).map(pr => markup`<span class="chip" style="margin:2px 3px 2px 0">${pr.a} ${nameOf(pr.a)} ⇄ ${pr.b} ${nameOf(pr.b)} ×${pr.n}</span>`);
          const cent = T.central.slice(0, 3).map(c => `${c.no} ${nameOf(c.no)} ${(c.c * 100).toFixed(0)}%`).join(" · ");
          return markup`<div style="margin:4px 0 8px"><b style="color:${seriesCss(k, true)}">${m.teams[k].name}</b>（推定パス${T.total}本）<br>${pairs}<br><span style="color:var(--muted);font-size:11px">次数中心性: ${cent}</span></div>`;
        });
      })()}
      <h4>相手分析体制の脆弱性プロファイル（モデル仮定 — 実在体制への断定ではない）</h4>
      ${(() => {
        const O = globalThis.RPDX.opponent;
        const declared = teamOrder().map(k => [k, O.setupOf(m, k)]).filter(([, s]) => s);
        const row = (label, p, setup) => {
          const sat = O.htSaturation(m, E.actualScenario(m), setup);   // #60: 前半の処理飽和
          return markup`<tr><td class="k">${label}</td><td>収集${p.budget.collect.toFixed(1)}分 / 会議${p.budget.meeting.toFixed(1)}分 / <b>共有 実質${sat.shareEff.toFixed(1)}分</b></td><td title="前半の情報フロー圧/処理能力">${Math.round(sat.meanSat * 100)}%</td>${["delay", "sway", "sysDep", "overall"].map(x => markup`<td title="${p.labels[x]}">${O.stars(p.scores[x])}</td>`)}</tr>`;
        };
        const head = markup`<tr><td class="k"></td><td>HT15分の配分</td><td>飽和</td><td>遅延</td><td>ブレ</td><td>依存</td><td><b>総合</b></td></tr>`;
        const body = declared.length
          ? declared.map(([k, s]) => row(m.teams[k].name + "（宣言値）", O.profile(s), s))
          : Object.values(O.ARCHETYPES).map(a2 => row(a2.label, O.profile(a2), a2));
        return markup`<table class="stat-table" style="font-size:11px">${head}${body}</table>
        <div style="color:var(--muted);font-size:11px;margin-top:2px">${declared.length ? "パック宣言の体制パラメータによる評価" : "本試合パックは体制未宣言 — 3類型アーキタイプの一般比較を表示"}。ハーフタイム（15分）の意思決定脆弱性を体制パラメータ（人数・段数・ツール/属人依存）から決定論算出。飽和=前半の情報フロー圧IFL(t)×体制の生成率÷処理能力の平均（#60）。</div>`;
      })()}
      <h4>実効フォーメーション & 形（モデル推定・現在時刻のスナップショット）</h4>
      ${(() => {
        const T2 = globalThis.RPDX.tactics, sc = E.actualScenario(m), t = App.t;
        const vor = T2.voronoiShare(m, sc, t);
        const row = (k) => {
          const s = T2.shapeMetrics(m, sc, k, t);
          return markup`<tr><td class="k"><b style="color:${seriesCss(k, true)}">${m.teams[k].name}</b></td><td>${s.effShape}</td><td>${s.width.toFixed(0)}</td><td>${s.depth.toFixed(0)}</td><td>${Math.round(s.area)}</td><td>${s.lineGap.toFixed(1)}</td><td>${Math.round(vor[k] * 100)}%</td></tr>`;
        };
        const head = markup`<tr><td class="k"></td><td>実効ライン</td><td>幅m</td><td>縦m</td><td>凸包m²</td><td>ライン間m</td><td>占有</td></tr>`;
        return markup`<table class="stat-table" style="font-size:11px">${head}${teamOrder().map(row)}</table>
        <div style="color:var(--muted);font-size:11px;margin-top:2px">現在時刻 ${E.clockAt(m, t).disp} の合成配置から中立に算出（宣言陣形ではなく実際の並び）。凸包面積=小さいほどコンパクト。占有=Voronoi近似の空間支配率。位置・結果には影響しない読み取り専用の解釈。</div>`;
      })()}
      <h4>守備構造 v1（#117 — モデル推定・読み取り専用）</h4>
      <div id="defStructBox"><button class="btn" id="btnDefStruct">計算して表示（現在のシナリオ・数秒）</button>
        <div style="color:var(--muted);font-size:11px;margin-top:2px">被CPR/被PLV/被OVL/被TRV（相手に許した量）と非保持時ブロック（GK除外・ボール相対）。実測ではなくモデル推定上の観察です。</div></div>
      <h4>イベント（クリックでジャンプ）</h4>
      ${m.events.filter(e => e.label && e.type !== "kickoff").map(e =>
        markup`<div style="cursor:pointer;padding:2px 0" data-jump="${e.t}"><span class="mono" style="color:var(--muted)">${e.min || E.clockAt(m, e.t).disp}</span> ${e.label}</div>`)}
      <h4>データ出典</h4>
      <div style="color:var(--muted);font-size:11.5px">${cal
        ? markup`背番号・XI・交代・警告・得点・スタッツは本試合の<b>公式記録</b>（FIFA Tactical Line-up / Match Report・Wikipedia・ESPN 照合）に基づく。選手座標・能力値は実スタッツと実況記述に整合するよう較正した決定論モデル。`
        : markup`本試合は<b>モデル生成（未較正・実測非依存）</b>。すべての数値は選手情報のみから決定論生成した汎用推定で、<b>公式記録の出典はありません</b>。自チームの構成に合わせて能力値・名前・背番号・配置を編集し、JSON で往復共有できます。`}${m.meta.note ? " " + m.meta.note : ""}</div>
      <div style="color:var(--faint);font-size:11px;margin-top:8px;font-family:var(--mono)">RPD-X v${R.VERSION || "?"}</div>`, "info");
    $("#infoBody").querySelectorAll("[data-jump]").forEach(d => d.onclick = () => {
      seek(+d.dataset.jump - 8);
      $("#modalInfo").classList.remove("open");
    });
    // #117: 守備構造 v1 — オンデマンド計算（シナリオ追従・重い走査はクリック時のみ）
    const dbtn = $("#btnDefStruct");
    if (dbtn) dbtn.onclick = () => {
      dbtn.disabled = true; dbtn.textContent = "計算中…";
      setTimeout(() => {
        const T2 = globalThis.RPDX.tactics, sc = activeScenario();
        const prof = T2.defenseProfile(m, sc);
        const rows = teamOrder().map(k => {
          const c = prof.conceded[k];
          const blk = T2.defenseBlock(m, sc, k) || {};
          return markup`<tr><td class="k"><b style="color:${seriesCss(k, true)}">${m.teams[k].name}</b></td>
            <td>${c.CPR}</td><td>${c.PLV}</td><td>${c.OVL}</td><td>${c.TRV}</td><td>${c.total}</td>
            <td>${blk.lineHeight ?? "—"}</td><td>${blk.width ?? "—"}×${blk.depth ?? "—"}</td><td>${blk.slideGap ?? "—"}</td><td>${blk.centralClosure ?? "—"}</td></tr>`;
        });
        putMarkup($("#defStructBox"), markup`
          <table class="stat-table" style="font-size:11px">
            <tr><td class="k"></td><td>被CPR</td><td>被PLV</td><td>被OVL</td><td>被TRV</td><td>被KIKEN</td><td>ライン高m</td><td>幅×縦m</td><td>スライド差m</td><td>中央閉鎖</td></tr>
            ${rows}</table>
          <div style="color:var(--muted);font-size:11px;margin-top:2px">被○○=相手に許した量（小さいほど消せている）。ブロックは非保持時のみ・GK除外。中央閉鎖=ボール→自ゴール中央3レーンの遮断率（def編集で変化=#106接続）。モデル推定上の観察であり実測・断定ではありません。</div>`, "defstruct");
      }, 30);
    };
  };

  // #278 危険度の式と、収録した試合の得点との関係。試合ごとに見た事が違うので、id で引く（載せていない試合では、何も出さない）。
  // 文と得点の数は danger.test.mjs が実際の値と比べる。試合を足すときは、確かめてから 1 行足す
  const CRIT_FACT = {
    "wc2026-r32-bra-jpn": "この試合の3得点すべてで、球がゴールに着くまでに CRITICAL に届くように、式の強さを決めました。",
    "wc2026-r16-arg-egy": "この試合の5得点すべてで、得点の時刻までに CRITICAL に届きます。",
    "wc2026-sf-fra-esp": "この試合の2得点すべてで、得点の時刻までに CRITICAL に届きます。",
    "wc2026-final-esp-arg": "この試合の1得点（106分）で、得点の時刻までに CRITICAL に届きます。",
  };
  const CRIT_NOTE = "（仮定を入れない試合を、「20人」と「pace反映」で計算したとき。終わった試合を見た値で、これからの得点を言い当てるものではありません）画面の数字と線は、ならした値なので、75 に届いて見えないことが在ります（線では、収録した試合のほとんどの得点で届きません）。";
  // 警報の評価の回（#305）。計算のしかたか試合が替わるか、もう 1 度押されたら進み、前の回は、何も書かずに止まる
  const UQ_IDLE = "未実行（ボタンで評価 — 曲線未計算の試合は先に計算します）";
  let uqRun = 0;
  const resetUQ = () => { uqRun++; $("#uqOut").textContent = UQ_IDLE; };
  const buildModelModal = () => {
    const meta = App.match.meta, cal = meta.calibrated !== false;   // 収録した試合か（buildInfoModal と同じ見分け方）
    const fact = cal && Object.hasOwn(CRIT_FACT, meta.id) ? CRIT_FACT[meta.id] + CRIT_NOTE : "";
    putMarkup($("#modelBody"), markup`
      <h4>D²-Field v2 — 距離だけでなく、人数と時間も語る</h4>
      v1は「20人の相対距離」だけで危険度を合成していました。v2はそこに<b>人数</b>（局所数的優位・最終ライン欠員）と
      <b>時間</b>(持続圧力の減衰積分・ボールの侵攻速度)を加えた6モジュール構造です。
      既定は<b>GK除外20人=チャンス創出度</b>。トグルで<b>22人=得点期待度</b>に切替できます。
      <h4>6モジュール</h4>
      <div class="formula">T(x,y)   = exp(−(d_goal/24)^1.7) × 角度開口(ゴールマウス7.32m)
── 空間・距離 ──────────────────────────
[SDI] 空間支配侵蝕   = Σ ctrl(cell)·T(cell) / Σ T(cell)
[CPR] 保持者圧迫余裕 = T(ball) × (1 − e^(−d_最近守備²/49)) × 保持度
[PLV] パスレーン開通 = max_受け手 [Π(1−e^(−d_lane²/9)) × T(受け手) × 余裕]
── 人数 ───────────────────────────
[OVL] 局所数的優位   = σ(1.15·(nAtk−nDef)@ball16m)·0.55
                     + 最終ライン欠員 clamp((2.8−cover)/2.8)·0.45
── 時間 ───────────────────────────
[TPA] 持続圧力       = Σ_32s 0.85^k · 圧力原値(t−4k)   （波状攻撃で蓄積）
[TRV] 侵攻速度       = clamp(v_ゴール接近/7.5) × T(ball)   （カウンターで急伸）

KIKEN = 100 × clamp((.18·SDI+.15·CPR+.13·PLV+.22·OVL+.20·TPA+.12·TRV)^0.66 × 1.60)</div>
      <div><span class="chip warn">WARNING ≥ 45</span> <span class="chip crit" style="margin-left:6px">CRITICAL ≥ 75</span>${fact ? ` — ${fact}` : ""}</div>
      <h4>ポゼッション・チェーン v2</h4>
      ボールは<b>保持チームの選手の足元</b>に付きます。保持者列は<b>持続性マルコフ</b>
      （k_keep = 1−τ(1−π), τ=0.42）で生成 — 支配率が高いチームほど、長く続けて保持しやすくなります。
      ${cal ? "チームごとの支配率は、試合の記録に近づくように調整しています（ぴったり同じにはなりません）。" : ""}
      パスは中距離カーネル・自己再抽選なし、<b>奪取は前保持者の近傍</b>（タックル収束アンカー付き）。
      さらに<b>スローイン/コーナー/ゴールキック</b>（1試合~60回）を決定論挿入し、テイカーが
      ライン際・コーナーアークへ移動して再開します。<b>記録イベント（得点・シュート・セーブ）の
      直前窓では保持チームを記録へ拘束</b>（アンカーと同じ記録優先の原則）。
      金色リングが現在の保持者、ステータス帯がリスタート種別を示します。
      <h4>結果再構成（What-if Outcome）</h4>
      交代・布陣は<b>試合結果そのもの</b>を変えます:
      (1) 得点者/アシスト者がピッチ外なら実ゴールは消滅
      (2) 直前の攻撃危険度が実試合比55%未満に落ちても消滅
      (3) 危険度増分の積分から決定論ポアソンで追加ゴールが発生。
      すべて乱数なし — 同じ版・同じ計算のしかた（pace反映／幾何のみ）なら、同じシナリオは同じ結末になります。
      <b>これは予測ではありません</b>: モデル規則による決定論的な再構成であり、実ゴール再現は
      アンカー（記録準拠の再現指定）に基づくため、その説明は因果の発見ではありません。
      <h4>支配核と「幾何のみ」モード</h4>
      空間支配のガウス核は既定で σ = 5.5 + pace/100×3（paceは<b>モデル推定能力値</b>）。
      「幾何のみ（等能力）」に替えると、この半径だけが全員同じ（σ=7.0）になり、能力値の「速度」が半径に効かなくなります。
      選手の疲れや、交代のおすすめなど、ほかの計算には能力値が残ります。切替は算定モジュールのパネルです。
      替えると、この半径を使う危険度と、そこから決まる PSY・シナリオの結果も計算し直します（選んでいないシナリオは、選んだときに）。
      <h4>保持シーケンス蓄積 / 意思決定負荷（推定）</h4>
      TPA（32秒減衰）より長い「攻撃の流れ」を見るため、同一チーム連続保持の危険度積分
      （pt·分）を表示します。保持者の意思決定負荷は 開通レーン数 × 最近接プレッサー距離 ×
      守備密度の幾何ヒューリスティック — <b>ターンオーバー確率などの予測値ではありません</b>。
      <h4>本ツールの位置づけ</h4>
      公式記録の可視化と、決定論モデルによる<b>解釈支援（教育・分析検討用）</b>です。
      予測・ベッティング・スカウティング用途の製品ではなく、選手・審判・チームの実際の
      心理状態や能力を断定するものでもありません。
      このモデルは、収録した試合の記録（成人男子のプロの試合）に合わせて作っています。
      比べる値は成人男子のプロのものです。高校生の目標ではありません。
      <h4>ムーブメント・エンジン</h4>
      位置は<b>純関数 f(t)</b> — 帯域制限ノイズ＋攻守モーフ＋イベントアンカー＋チェーン調整の合成です。
      同じ試合・同じ仮定なら、ほぼ同じ場面になります。先に見た時刻によって、選手や球の場所がずれることが在ります。
      選手の速さは、9.9m/s を超えないように作っています。ただし、攻守の勢いが変わるとき・寄せる選手が入れ替わるとき・交代の前後などで、超えることが在ります。
      <h4>交代 — ロジック不可侵</h4>
      仮定で足す交代の決まり（5人・3窓。延長のある試合は 6人・4窓。HT非カウント・再入場禁止・GK同士）は、<b>バリデータ層</b>が確かめます。
      ライブで記録した交代は、確かめずにそのまま入ります。ピッチの人数は、1 チーム 11 人です。
      10 人になるのは、仮定で入れた退場、交代の枠を使い切ったあとの負傷、収録した決勝の退場のときです。ライブで記録した退場では、いまは減りません。
      AI提案も布陣エディタも手動編集もこの層を必ず通過します。
      <h4>PSY レイヤー v1 — 心理生理（推定・非予測）</h4>
      テニス解析のアルゴリズムをサッカーへ移植した<b>読み取り専用の解釈レイヤー</b>です。
      位置・イベント・結果には一切影響しません。
      <div class="formula">モメンタム M(t) = Σ_ev w(ev)·±·e^(−Δt/300s)   （忘却係数付きイベント連鎖の連続化）
覚醒 AR   = 基線48 + Σ活性化インパルス·(1−0.4·MF) + 接戦×終盤 + 現在危険度 − 12·MF
精神疲労 MF = time-on-task + 被危険度曝露の減衰積分(τ25分) + 0.22·身体疲労 + 文脈(警告/失点/ビハインド)
集中力 CN  = 100·e^(−(AR−60)²/2σ²)·(1−0.45·MF)·(1−0.15·身体疲労)   （Yerkes-Dodson 逆U字）
自律神経   = 交感 SNS=0.30+0.55·AR/100+0.18·MF ⇄ 副交感 / HRVプロキシ=(1−SNS)(1−0.4·MF) 安静比%</div>
      <b>重要</b>: これは生体計測ではなく、決定論ヒューリスティックによる<b>解釈支援</b>です。
      心理状態の断定・予測ではありません。効果量は文献の定性形状のみ借用し、実試合への適合最適化は行っていません。
      出典: テニス・モメンタム連鎖（PMC11687916）/ HRVと試合プレッシャー / Yerkes-Dodson / 精神疲労とHRV反応性低下。
      <h4>検証</h4>
      自動の試験で、背番号・先発・交代の決まり・時計・選手の速さ・同じ結果になることなどを見ています。
      見ているのは、決めた時刻と場面だけです。約束のうち、守れていないと分かっている物は、公開の文書「要件表」（docs/REQUIREMENTS.md）に書いています。
      <h4>検証を実行 — UQ（区間つきの断定・Issue #19）</h4>
      <div>D²-Field の「得点の30秒前から数秒あとまでに CRITICAL に届くか」を<b>全収録試合</b>で評価し、Wilson 90%信頼区間つきで表示します。</div>
      <div style="margin:8px 0"><button class="btn gold" id="btnRunUQ">全収録試合で警報性能を評価</button></div>
      <div class="formula" id="uqOut"></div>`, "model");
    resetUQ();   // 欄を作り直した。前の試合で始めた評価も止める
    $("#btnRunUQ").onclick = () => {
      const out = $("#uqOut"), run = ++uqRun;
      const matches = Object.values(R.data.MATCHES || { [App.match.meta.id]: App.match });
      out.textContent = "危険度曲線を準備中…";
      const prep = (i) => {
        if (run !== uqRun) return;   // 前の回
        if (i >= matches.length) {
          const r = UQ.evaluate(matches);
          out.textContent = `計算のしかた: ${$(D.isGeomOnly() ? "#coreGeom" : "#corePace").textContent}\n` + UQ.reportText(r) +
            "\n得点の前後のピーク: " + r.rows.map(x => `${x.match.slice(-7)} ${x.min} ${Math.round(x.peak)}`).join(" / ");
          return;
        }
        D.curveAsync(matches[i], E.actualScenario(matches[i]), { step: 8, includeGK: false },
          (p) => { if (run === uqRun) out.textContent = `曲線計算中 ${i + 1}/${matches.length} — ${Math.round(p * 100)}%`; },
          () => prep(i + 1));
      };
      prep(0);
    };
  };

  $("#customTemplate").onclick = () => { $("#customJson").value = JSON.stringify(G.template(), null, 2); };
  $("#customLoad").onclick = () => {
    let cfg;
    try { cfg = JSON.parse($("#customJson").value); }
    catch (err) { $("#customErr").textContent = "⚠ JSON 解析に失敗: " + err.message; return; }
    // 形を先に確かめる（SEC-01）。断ったら理由を出し、いまの試合はそのまま
    const shape = R.inputs.matchCfg(cfg);
    if (!shape.ok) { $("#customErr").textContent = "⚠ " + errText(shape.errors); return; }
    // ライブの保存データを断ったまま選んでいないときは、ライブの名簿を変えない（上書きの元になる）
    if (liveState.session && holds.live) { $("#customErr").textContent = "⚠ 先にライブの帯で、保存されていたデータの扱いを選んでください"; return; }
    try {
      const m = G.createMatch(cfg);
      // ライブ中なら、入力済みの記録を保ったまま名簿だけ差し替える（#182）
      if (liveState.session) {
        liveState.session = R.live.withCfg(liveState.session, cfg);
        liveState.team = null;
        clearLivePick();   // 前の名簿の番号が並んだ欄を残さない（#208）
        liveRebuild(); liveSave(); liveRenderBar();
      } else setMatch(m);
      $("#customErr").textContent = "";
      $("#modalCustom").classList.remove("open");
      toast("カスタム試合を読み込みました（モデル生成）", "blue");
    } catch (err) {
      $("#customErr").textContent = "⚠ " + err.message;
    }
  };
  $("#customBack").onclick = () => {
    if (!liveMayLeave()) { $("#customErr").textContent = LIVE_STAY; $("#customErr").scrollIntoView({ block: "nearest" }); return; }
    $("#customErr").textContent = "";
    $("#modalCustom").classList.remove("open");
    if (liveState.back && liveState.back.match === getTemplateMatch()) { liveExit(); return; }   // 開く前がひな形なら、開く前の様子へ戻る（#208）
    setMatch(getTemplateMatch());
    toast("既定のテンプレ（チームA×チームB）に戻しました", "blue");
  };

  /* ---- 書き出しの口（1 つだけ） ----
     渡された文字列を 1 バイトも変えずに 1 つのファイルとして落とす。いまの状態を直列化した文字列も、
     端末に保存されていた元の文字列も、ここを通す（断ったデータを失わない・SEC-01）。 */
  const downloadText = (text, filename) => {
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  };

  /* ---- 断ったデータを失わない（SEC-01） ----
     端末に保存されていたデータを断ったら、常に見える場所に「元のデータを書き出す」「破棄して続ける」を出す。
     選ぶまで、その保存枠へ書く操作を止める（自動で消さない・上書きしない）。保存キーは増やさない。
       scenario … カスタム試合の画面（#bundleMsg の横）。選ぶまで「端末に保存」を押せない
       live ……… ライブの帯（#liveEnd と同じ形）。選ぶまで開始と出来事の入力を押せない・停止中を出す
       pk ………… PK の記録の画面（#pkHist の上）。選ぶまで「記録に残す」を押せない */
  const holds = { scenario: null, live: null, pk: null };
  const applyHolds = () => {
    const bs = $("#bundleStore");
    if (bs) bs.disabled = !!holds.scenario;
    const bar = $("#liveBar");
    if (!bar) return;
    bar.classList.toggle("held", !!holds.live);
    for (const el of bar.querySelectorAll("button, input, select")) {
      if (el.id === "liveExit" || el.closest(".hold-box")) continue;
      el.disabled = !!holds.live || (el.id === "pkKeep" && !!holds.pk);
    }
  };
  // 対になっていないサロゲートを含むか。書き出しは UTF-8 なので、その文字は置き換わる（知らせるだけ・元の文字列は変えない）
  const wellFormed = (s) => typeof s !== "string" || (typeof s.isWellFormed === "function" ? s.isWellFormed()
    : !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s));
  // 箱の文。元のデータに対になっていない文字があるときだけ、書き出すと置き換わることを足す
  const holdText = (why, note, raw) => `${why}。${note}`
    + (wellFormed(raw) ? "" : "。元のデータに対になっていない文字があるため、書き出すと一部の文字は置き換わります");
  const showHold = (slot, box, { why, note, raw, file, discard, onRelease }) => {
    if (!box) return;
    holds[slot] = { raw, why };
    box.replaceChildren();
    box.style.display = "";                        // 先に見える状態にしてから文を入れる（読み上げを確実にする）
    const msg = document.createElement("span");
    msg.className = "hold-msg";
    msg.setAttribute("role", "alert");            // #42: 出したことを読み上げる
    putText(msg, holdText(why, note, raw), "holdmsg");
    const exp = document.createElement("button");
    exp.className = "btn";
    exp.textContent = "元のデータを書き出す";
    exp.setAttribute("aria-label", "保存されていた元のデータを、そのまま書き出す");
    const del = document.createElement("button");
    del.className = "btn danger";
    del.textContent = "破棄して続ける";
    del.setAttribute("aria-label", "保存されていたデータを消して続ける");
    const release = (how) => {
      holds[slot] = null;
      box.style.display = "none";
      box.replaceChildren();
      applyHolds();
      if (onRelease) onRelease(how);
    };
    exp.onclick = () => {
      try { downloadText(raw, file); }
      catch (e) { putText(msg, "⚠ 書き出し失敗: " + (e && e.message), "holderr"); return; }
      release("export");
    };
    del.onclick = () => {
      try { discard(); } catch { /* 消せない端末でも先へ進める（次の保存で上書きされる） */ }
      release("discard");
    };
    box.append(msg, exp, del);
    applyHolds();
    exp.focus();                                   // #42: 出したらフォーカスを移す
  };

  /* ---- #91: シナリオ JSON 往復（端末内のみ・送信/蓄積なし・golden安全） ---- */
  const bMsg = (t, err) => { const el = $("#bundleMsg"); if (el) { putText(el, t, "bmsg"); el.classList.toggle("err", !!err); } };
  // 返す値: true = 取り込んだ／false = 断った（データが読めない）／null = ライブの記録を保存できないので、試合を替えなかった
  const applyBundle = (text, src) => {
    // 反映の順番（SEC-01）: 1) 文書全体を形だけ確かめる 2) エンジンの控えを消す 3) 候補の試合で解析する
    //   4) 合格なら試合を差し替える。不合格なら控えを消し直し、いまの試合と利用者の作業はそのまま残す。
    //   試合を差し替える関数はシナリオの一覧・時刻・選択・視点を初期化するので、合格するまで呼ばない。
    let obj;
    try { obj = typeof text === "string" ? JSON.parse(text) : text; }
    catch (e) { bMsg("⚠ JSON 解析に失敗: " + (e && e.message), true); return false; }
    const shape = R.inputs.bundle(obj);
    if (!shape.ok) { bMsg("⚠ 取り込めない形です: " + errText(shape.errors), true); return false; }
    const swaps = !!obj.customMatch || (typeof obj.match === "string" && hasMatch(obj.match) && obj.match !== App.match.meta.id);
    if (swaps && !liveMayLeave()) { bMsg(LIVE_STAY, true); $("#bundleMsg").scrollIntoView({ block: "nearest" }); return null; }
    dropEngineCaches();
    const fail = (msg) => { dropEngineCaches(); bMsg(msg, true); return false; };
    // #91残: バンドルは自己完結 — customMatch があれば未較正試合を候補として再構築する。
    //   収録試合IDのバンドルなら該当試合を候補にする（別試合へ誤適用しない）。
    let cand = App.match;
    if (obj && obj.customMatch) {
      try { cand = G.createMatch(obj.customMatch); }
      catch (e) { return fail("⚠ カスタム試合の再構築に失敗: " + (e && e.message)); }
    } else if (obj && typeof obj.match === "string" && hasMatch(obj.match) && obj.match !== App.match.meta.id) {
      cand = R.data.MATCHES[obj.match];
    }
    let r;
    try { r = SCN.parseBundle(cand, obj); }
    catch (e) { return fail("⚠ 解析に失敗: " + (e && e.message)); }
    if (r.error) return fail("⚠ " + r.error);
    if (!r.validation || !r.validation.ok) return fail("⚠ 検証NG: " + errText(r.validation && r.validation.errors));
    if (cand !== App.match) setMatch(cand);
    refreshScenario(r.scenario);
    if (r.frame) openFrame(r.frame);
    $("#modalCustom").classList.remove("open");
    toast("シナリオを取り込みました（端末内）" + (src ? "・" + src : ""), "blue");
    return true;
  };
  const readBundleFile = (file) => {
    if (!file) return;
    const rd = new FileReader();
    rd.onload = () => applyBundle(rd.result, file.name);
    rd.onerror = () => bMsg("⚠ ファイル読込に失敗", true);
    rd.readAsText(file);
  };
  $("#bundleExport") && ($("#bundleExport").onclick = () => {
    const json = SCN.serializeBundle(App.match, activeScenario(), App.editFrame || null, { live: liveState.session });
    try {
      downloadText(json, "rpdx-scenario.json");
      bMsg("書き出し完了（" + json.length + "B）— 端末内のみ");
    } catch (e) { bMsg("⚠ 書き出し失敗: " + (e && e.message), true); }
  });
  $("#bundleFile") && ($("#bundleFile").onchange = (e) => { readBundleFile(e.target.files && e.target.files[0]); e.target.value = ""; });
  // ドラッグ&ドロップ（モーダル全体）
  const cm = $("#modalCustom");
  if (cm) {
    cm.addEventListener("dragover", (e) => { e.preventDefault(); });
    cm.addEventListener("drop", (e) => {
      e.preventDefault();
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) readBundleFile(f);
    });
  }
  // localStorage（任意・端末内のみ・サーバ非経由）
  const LS_KEY = "rpdx.scenario.v1";
  $("#bundleStore") && ($("#bundleStore").onclick = () => {
    if (holds.scenario) return;   // 断ったデータの扱いを選ぶまで上書きしない
    try {
      localStorage.setItem(LS_KEY, SCN.serializeBundle(App.match, activeScenario(), App.editFrame || null, { live: liveState.session }));
      bMsg("この端末に保存しました（localStorage・送信なし）");
    } catch (e) { bMsg("⚠ 端末保存に失敗: " + (e && e.message), true); }
  });
  $("#bundleRestore") && ($("#bundleRestore").onclick = () => {
    let text = null;
    try { text = localStorage.getItem(LS_KEY); } catch { /* 読めない端末 */ }
    if (!text) { bMsg("⚠ 端末に保存されたシナリオがありません", true); return; }
    if (applyBundle(text, "端末") !== false) return;
    // 断った: 端末の保存は消さない。選ぶまで「端末に保存」で上書きさせない（理由は #bundleMsg）
    showHold("scenario", $("#bundleHold"), {
      why: "端末に保存されていたシナリオを読み込めませんでした（理由は上）",
      note: "「元のデータを書き出す」か「破棄して続ける」を選ぶまで「端末に保存」は押せません",
      raw: text, file: "rpdx-scenario-saved.json",
      discard: () => localStorage.removeItem(LS_KEY),
      onRelease: (how) => {
        bMsg(how === "export" ? "元のデータを書き出しました。「端末に保存」で上書きできます" : "保存されていたシナリオを破棄しました");
        const bs = $("#bundleStore"); if (bs) bs.focus();
      },
    });
  });

  /* --------------------------- ライブ実況（#180） ---------------------------
     中継や自チームの試合を見ながら、数タップで危険度と戦術助言を出すモード。
     世界の生成は RPDX.live（純関数のセッション）に任せ、ここは画面と入力だけを持つ。
     再構築は「入力があったとき」だけ（毎フレーム作り直すと重いうえ、キャッシュも効かない）。 */
  const LIVE_EVENTS = [
    { k: "goal", label: "⚽ 得点", type: "goal" },
    { k: "shot", label: "🎯 シュート", type: "shot" },
    { k: "corner", label: "🚩 CK", type: "corner" },
    { k: "yellow", label: "🟨 警告", type: "yellow" },
    { k: "red", label: "🟥 退場", type: "red" },
    { k: "sub", label: "🔁 交代", type: "sub" },
  ];
  // endChoice = 同点の案内で選んだこと／back = 開く前の様子（#208。閉じると戻る）
  // saved = 最後の保存が書けたか（false の間は、帯にずっと知らせる）／rebuilt = 作り直しが終わりまで行ったか
  // rosterDue = ✎ の直しを、まだ端末に書いていない（下ろすのは、書けたとき・開いたとき・「続きから」で戻せたときだけ）。rosterTold = その訳の長い文を、もう出した（#268）
  const liveState = { session: null, team: null, lastBuilt: null, endChoice: null, back: null, saved: null, rebuilt: false, rosterDue: false, rosterTold: false };

  const liveTimeNow = () => (liveState.session ? R.live.tAt(liveState.session, Date.now()) : 0);

  /* ライブの知らせの文（#222）。時刻は、入力の時刻ではなく、試合に置かれた時刻から出す。
     記録の知らせ（得点など・交代・試合中の PK）と取り消しの知らせは、どれも liveRecord を通す。 */
  // a にあって b に無い記録 1 件（足した記録・消えた記録）。無ければ null
  const liveOnly = (a, b) => {
    const sub = a.subs.find((x) => !b.subs.includes(x)), ev = a.events.find((x) => !b.events.includes(x));
    return sub ? { rec: sub, isSub: true } : ev ? { rec: ev, isSub: false } : null;
  };
  // 記録 1 件の名前と時刻。その 1 件だけのセッションを試合にして、置かれた時刻を読む（選手の位置は計算しない）。
  // 区切りで入れた交代は、時刻の代わりに「延長の開始から」「延長後半の開始から」と書く
  const liveRecord = (s, { rec, isSub }) => {
    const m = R.live.matchOf({ ...s, events: isSub ? [] : [{ ...rec, shown: true }], subs: isSub ? [rec] : [] });
    // 読み込んだ記録には、チームの無いもの・いまの名簿に無いチームのものがある（そのときは、チームの名前を書かない）
    const name = typeof rec.team === "string" && Object.hasOwn(m.teams, rec.team) ? m.teams[rec.team].name ?? rec.team : "";
    const at = isSub ? Object.values(m.subsActual).flat()[0] : m.events.find((e) => e.shown);
    const atBreak = isSub && rec.brk === true && m.time[rec.p] ? { h3: "延長の開始から", h4: "延長後半の開始から" }[rec.p] : null;
    const kind = rec.type === "penalty" ? `PK ${rec.scored ? "成功" : "失敗"}` : LIVE_EVENTS.find((e) => e.type === rec.type)?.label ?? "出来事";
    return { what: isSub ? `${name} #${rec.out} → #${rec.in} の交代`.trim() : name ? `${name} の ${kind}` : kind, when: atBreak ?? E.clockAt(m, at ? at.t : rec.t).disp };
  };
  // 記録の知らせ。「▶ 延長前半開始」「▶ 延長後半開始」が出ている間に入れ、終わったピリオドの最後に入った得点などは、そう書く。
  // 記録の印で見分ける（アディショナルタイムを減らして、止めた時計が終わりを過ぎていると、ボタンが出ていても、次のピリオドの記録になる）
  const liveNoteAdd = (before, after) => {
    const it = liveOnly(after, before), { what, when } = liveRecord(after, it);
    const next = it.isSub ? null : R.live.breakAt(after, App.match, Date.now());
    if (next === "h3" && it.rec.p === "h2") return `${what} を、後半の最後（${when}）に記録しました。延長の出来事は「▶ 延長前半開始」を押してから入れてください`;
    if (next === "h4" && it.rec.p === "h3") return `${what} を、延長前半の最後（${when}）に記録しました。延長後半の出来事は「▶ 延長後半開始」を押してから入れてください`;
    return `${what}（${when}）を記録`;
  };
  // 取り消しの知らせ。消えるのは「試合の中でいちばん後の記録」なので、何が消えたかを必ず出す
  const liveNoteUndo = (before, after) => {
    const it = liveOnly(before, after);
    if (!it) return "取り消す記録がありません";
    const { what, when } = liveRecord(before, it);
    return `${what}（${when}）を取り消しました`;
  };
  // 区切りで自動で止まったときの案内（次に始めるピリオドごと）
  const LIVE_BREAK = {
    h2: "前半終了です。ハーフタイムの入力もできます。「後半開始」で再開してください",
    h3: "後半終了です。区切りの間の入力もできます。「▶ 延長前半開始」で再開してください",
    h4: "延長前半終了です。区切りの間の入力もできます。「▶ 延長後半開始」で再開してください",
  };

  // 自動保存: 形式は既存のバンドルそのまま。手動保存（#bundleStore）を上書きしないよう
  // スロットだけ分ける。ライブは試合中に画面を閉じられるので、入力のたびに書く。
  const LIVE_LS = "rpdx.live.autosave.v1";
  // 返す値は、書けたか（#208）。作り直しが途中で止まった記録は書かない — 前の保存を残し、「続きから」で止まる前へ戻れるようにする
  const liveSave = () => {
    if (!liveState.session) return false;
    if (holds.live) return false;   // 断った自動保存は、扱いを選ぶまで上書きしない（SEC-01）
    const before = liveState.saved;
    liveState.saved = false;
    if (liveState.rebuilt) try {
      localStorage.setItem(LIVE_LS, R.scenlib.serializeBundle(App.match, E.actualScenario(App.match), null, { live: liveState.session }));
      liveState.saved = true; liveState.rosterDue = false;
    } catch { /* 保存不可の端末でも動作は続ける */ }
    if (liveState.saved !== before) liveUnsaved();
    return liveState.saved;
  }, liveUnsaved = () => {   // 書けていない間は、帯の「停止中」などの後ろに、ずっと足して出す（liveRenderBar の終わりでも呼ぶ）
    const el = $("#liveState"), note = " ⚠ 端末に保存できていません。閉じると、保存できていない記録は消えます";
    const base = (el.textContent || "").split(note)[0];
    el.textContent = liveState.saved === false ? base + note : base;
    document.body.classList.toggle("live-unsaved", liveState.saved === false);   // 横向きのスマホでは、右の欄のいちばん上にも 1 行出す（#297）
  };
  // 横向きのスマホの並びか（--land は app.css。向きが替わるので、毎回読む）
  const liveLand = () => getComputedStyle(document.documentElement).getPropertyValue("--land").trim() === "1";
  // ライブ中に断った訳を、帯に書いて、見える所まで送る。横向きのスマホでは、選手の欄が帯の前に在る間と、
  // 試合中の PK で文の終わりが切れている間は、画面の下の知らせでも出す
  const liveRefuse = (text) => {
    const log = $("#liveLog");
    liveLog(text);
    const cut = pkState.open && log.scrollHeight > log.clientHeight;
    if (liveLand() && ($("#inspector").classList.contains("open") || cut)) toast(text, "error");
    log.scrollIntoView({ block: "nearest" });
  };
  const liveHasSaved = () => { try { return !!localStorage.getItem(LIVE_LS); } catch { return false; } };
  /* ---- ライブ中の、名簿の ✎（#268） ---- */
  // 帯と画面の下に、同じ文を 1 回ずつ出し、帯の知らせを見える所まで送る（名簿の引き出しと帯が重なる幅でも、どちらかで読める）
  const liveTell = (text, kind) => { liveLog(text); toast(text, kind); $("#liveLog").scrollIntoView({ block: "nearest" }); };
  // 書いた字のうち、いまの値から変わる物だけ。空の番号と空の名前は「変えない」。1 つも無ければ null
  const liveRosterDiff = (team, no, raw) => {
    const p = App.match.teams[team].squad.find((q) => q.no === no), name = raw.name.trim(), out = {};
    if (raw.no != null && Math.trunc(raw.no) !== no) out.no = Math.trunc(raw.no);
    if (name && name !== (p.ja || "").trim()) out.name = name;
    if (raw.pos != null && raw.pos !== p.pos) out.pos = raw.pos;
    return Object.keys(out).length ? out : null;
  };
  // 記録の側を直した物（まだ入れ替えない）。断った保存の扱いを選んでいない間は断る
  const liveRosterFix = (team, no, patch) => (holds.live
    ? { ok: false, error: "⚠ 先にライブの帯で、保存されていたデータの扱いを選んでください" }
    : R.live.editRoster(liveState.session, team, no, patch));
  // 直したあと: 小さい欄を閉じ、PK の欄を合わせ、端末に書いてよければ書いて、知らせる。
  // 書くのは、このライブがもう書けているか、端末にライブの保存が無いときだけ（前のライブの記録を、✎ だけで上書きしない）
  const liveRosterDone = (team, no, patch, { newNo, n }) => {
    clearLivePick();
    pkRefresh({ team, from: no, to: newNo });
    const p = App.match.teams[team].squad.find((q) => q.no === newNo), said = [];
    if (patch.name != null) said.push(`名前を「${p.ja}」に直しました`);
    if (patch.no != null) said.push(`背番号を ${no} → ${newNo} に直しました`);
    if (n) said.push(`入れてある記録 ${n} 件の番号も替えました`);
    if (patch.pos != null) said.push(`${p.ja}のポジションを ${p.pos} に直しました`);
    let kind = "gold";
    liveState.rosterDue = true;   // 書けたら、liveSave が下ろす
    const fresh = liveState.saved === null;
    if (liveState.saved !== true && liveHasSaved()) {
      kind = fresh && liveState.rosterTold ? "info" : "error";
      said.push(!fresh ? "⚠ 端末には、まだ保存できていません" : liveState.rosterTold
        ? "この直しも未保存です（開始か入力で、前の記録は上書きされます）"
        : "端末に前のライブの記録が在るので、この直しは「▶ 開始」か最初の入力のときに保存します（そのとき、前の記録は上書きされます）。その前に「✕ 終了」で閉じるか、「続きから」を押すと、この直しは残りません");
      if (fresh) liveState.rosterTold = true;
    } else if (!liveSave()) { kind = "error"; said.push("⚠ 端末には、まだ保存できていません"); }
    liveRenderBar();   // 書けると「続きから」が出る
    liveTell(said.join("。"), kind);
  };
  // 前回の続き。反映の順番（SEC-01）どおり、全体を確かめてから差し替える。失敗は握りつぶさず、
  // 断った保存は消さずにライブの帯で「書き出す／破棄して続ける」を選ばせる（選ぶまで入力を止める）。
  // 断った自動保存を止めて選択を出す（書き出す／破棄して続ける）。保存は消さない
  const liveHoldSaved = (text, why) => {
    liveLog("⚠ 保存されていたライブを読み込めませんでした: " + why);
    const wrap = $("#liveSubPick");
    if (wrap) { wrap.style.display = "none"; wrap.replaceChildren(); }
    showHold("live", $("#liveHold"), {
      why: "保存されていたライブを読み込めませんでした（" + why + "）",
      note: "選ぶまでライブは停止中で、開始と出来事の入力はできません",
      raw: text, file: "rpdx-live-saved.json",
      discard: () => localStorage.removeItem(LIVE_LS),
      onRelease: (how) => {
        liveRenderBar();
        liveLog(how === "export" ? "元のデータを書き出しました。入力すると自動保存で上書きされます" : "保存されていたライブを破棄しました");
        const st = $("#liveStart"); if (st) st.focus();
      },
    });
    liveRenderBar();
  };
  // 自動保存の形だけを確かめる（エンジンは呼ばない）。読めなければ理由、読めれば null
  const liveSavedShape = (text) => {
    let obj;
    try { obj = JSON.parse(text); } catch { return { why: "JSON として読めません" }; }
    const shape = R.inputs.bundle(obj);
    if (!shape.ok) return { why: errText(shape.errors) };
    if (!obj || !obj.live) return { why: "ライブの記録が入っていません" };
    return { obj };
  };
  const liveRestore = () => {
    let text = null;
    try { text = localStorage.getItem(LIVE_LS); } catch { /* 読めない端末 */ }
    if (!text) { liveLog("この端末に保存されたライブはありません"); return false; }
    const reject = (why) => { dropEngineCaches(); liveHoldSaved(text, why); return false; };
    const chk = liveSavedShape(text);
    if (chk.why) return reject(chk.why);
    const obj = chk.obj;
    dropEngineCaches();
    let cand = App.match;
    if (obj.customMatch) {
      try { cand = G.createMatch(obj.customMatch); }
      catch (e) { return reject("名簿を作れません: " + (e && e.message)); }
    }
    let r;
    try { r = SCN.parseBundle(cand, obj); }
    catch (e) { return reject(String(e && e.message || e)); }
    if (!r || r.error) return reject((r && r.error) || "読み取りに失敗しました");
    if (!r.live) return reject("ライブの記録が入っていません");
    try { R.live.matchOf(r.live); }               // 差し替える前に、世界を作れることを確かめる
    catch (e) { return reject("記録から試合を作れません: " + (e && e.message)); }
    liveState.session = r.live;
    liveState.team = null;
    clearLivePick();
    liveRebuild();
    liveState.saved = true; liveState.rosterDue = false; liveState.rosterTold = false;   // 端末の記録と同じ物。帯の ⚠ より先に戻す（#268）
    liveRenderBar();
    liveLog(`前回の続きから復帰しました（${E.clockAt(App.match, R.live.tAt(liveState.session, Date.now())).disp}・停止中）`);
    return true;
  };

  const liveRebuild = () => {
    liveState.rebuilt = false;        // 途中で止まったら false のまま（liveSave が書かない）
    const m = R.live.matchOf(liveState.session);
    liveState.lastBuilt = m;
    setMatch(m, { live: true });
    App.playing = false;              // 時刻は壁時計が決めるので、通常の再生は使わない
    pkRefresh();                      // 開いている PK の欄に、古い集計や名前を残さない（#265）
    liveState.rebuilt = true;
  };

  const liveLog = (msg) => { const el = $("#liveLog"); if (el) el.textContent = msg; };

  // 現在の試合から cfg を復元する（カスタム試合はバンドルと同じ形で書き出せる）。
  // 収録試合（較正済み）はライブの土台にしない — 公式記録を上書きしたように見えるため。
  const liveCfgFromMatch = (m) => {
    if (!m || m.meta.calibrated !== false) return null;
    try {
      const b = JSON.parse(R.scenlib.serializeBundle(m, E.actualScenario(m), null));
      return b.customMatch || null;
    } catch { return null; }
  };

  // チーム名だけを差し替えた cfg を作る（既存の createMatch 経路をそのまま通す）
  const liveRenameCfg = (cfg, home, away) => {
    const out = JSON.parse(JSON.stringify(cfg));
    const put = (side, name) => {
      if (!name) return;
      out[side].name = name;
      out[side].nameEn = name;
      out[side].code = (name.replace(/[^A-Za-z0-9ぁ-んァ-ヶ一-龠]/g, "").slice(0, 3) || out[side].code).toUpperCase();
    };
    put("home", home); put("away", away);
    if (out.home.code === out.away.code) out.away.code = out.away.code + "2";
    return out;
  };

  // #202・#222: 延長を選ぶ・やめる（画面の入口は 2 つ。どちらもここを通す）。入力済みの記録は live.withExtra が保持する。
  // 時計が動いたまま選んだときは、先に止める（止まった時計だけが後半の終わりに合う。動いたままだと、知らせも次のコマで消える）
  const liveSetExtra = (on) => {
    const now = Date.now(), s = liveState.session;
    liveState.session = R.live.withExtra(on && R.live.isRunning(s) ? R.live.withClock(s, "pause", now) : s, on);
    liveRebuild(); liveSave(); liveRenderBar();
  };

  // #203: 試合終了の分岐。判断材料は live.matchEnd（事実）だけを見て、決めるのはここ。
  const liveRenderEnd = () => {
    const box = $("#liveEnd");
    if (!box || !liveState.session) return;
    const end = R.live.matchEnd(liveState.session, App.match, Date.now());
    const m = App.match;
    const hasExtra = !!(m.time && m.time.h3);
    // 出す条件: 最後のピリオドの終端に達していて、同点で、まだ断られていない
    const show = end.atEnd && end.tied && liveState.endChoice !== "no" && !pkState.mode;
    if (!show) { clearLiveEnd(); return; }
    box.style.display = "";
    const k = `${hasExtra ? "pk" : "ex"}|${Object.values(end.score).join("-")}`;
    if (box.dataset.k === k) return;   // 種類も点も同じなら描き直さない
    box.dataset.k = k;
    box.replaceChildren();
    const label = document.createElement("span");
    label.className = "eyebrow";
    const nm = Object.keys(end.score).map((k) => `${m.teams[k]?.name ?? k} ${end.score[k]}`).join(" - ");
    label.textContent = `${hasExtra ? "延長終了" : "試合終了"} ${nm} — 同点です`;
    box.appendChild(label);
    const add = (text, aria, fn) => {
      const b = document.createElement("button");
      b.className = "btn pk-b"; b.textContent = text; b.setAttribute("aria-label", aria);
      b.onclick = fn; box.appendChild(b); return b;
    };
    let first;
    if (!hasExtra) {
      // 90 分終了で同点 → まず延長をやるか
      first = add("延長を行う", "延長戦を行う", () => {
        liveState.endChoice = null;
        liveSetExtra(true);
        liveLog("延長を行います。「▶ 延長前半開始」で再開してください。一覧の「分」は、90+4' のような書き方に変わります");
      });
      add("PK 戦へ", "延長を行わず PK 戦へ進む", () => { liveState.endChoice = "pk"; pkGoShootout(); });
    } else {
      // 延長も終わって同点 → PK 戦へ
      first = add("PK 戦へ", "PK 戦へ進む", () => { liveState.endChoice = "pk"; pkGoShootout(); });
    }
    add("このまま終了", "選択せずに終了する", () => { liveState.endChoice = "no"; liveRenderEnd(); });
    if (first) first.focus();   // #42: キーボードで選べるようにフォーカスを移す
  }, clearLiveEnd = () => {   // 案内を閉じて空にする。鍵も消す（残すと、次に出すときに、ボタンの無い枠になる）
    const box = $("#liveEnd");
    box.style.display = "none"; box.replaceChildren(); box.dataset.k = "";
  };

  // PK 戦モードへ入る（記録の種類も PK 戦へ揃える）
  const pkGoShootout = () => {
    pkState.kind = "shootout";
    $("#liveEnd").style.display = "none";
    if (!pkState.open) pkOpen(true);
    else { pkEnterMode(); pkReset(); pkState.who = ""; pkFillWho(); pkRenderTally(); }   // 種類のボタンと同じに、一覧を作り直す
    liveRenderTallySafe();
  };
  const liveRenderTallySafe = () => { try { pkRenderTally(); } catch { /* パネル未構築 */ } };

  const liveRenderBar = () => {
    const bar = $("#liveBar");
    if (!bar) return;
    bar.style.display = liveState.session ? "" : "none";
    // #105: 下部シートが出ている間は ⚙📈 トグルを上へ逃がす（CSS 側が body.live-on を見る）
    document.body.classList.toggle("live-on", !!liveState.session);
    if (!liveState.session) return;
    // ライブ中は編集できない。押すと訳が出るように、disabled ではなく aria-disabled にする（#208）
    $("#btnEdit").setAttribute("aria-disabled", "true");
    const running = R.live.isRunning(liveState.session);
    bar.classList.toggle("running", running);
    $("#liveStart").textContent = running ? "❚❚ 一時停止" : "▶ 開始";
    // 断った自動保存の扱いを選ぶまでは、停止中であることを常に出す（SEC-01）
    $("#liveState").textContent = holds.live ? "停止中（保存データの扱いを選ぶまで入力できません）" : running ? "進行中" : "停止中";
    $("#liveResume").style.display = (!running && liveHasSaved()) ? "" : "none";
      // #203: 試合が終わって同点なら、延長するか／PK 戦へ進むかをその場で選ばせる。
    // 一度断られたら聞き直さない（liveState.endChoice に覚える）。
    liveRenderEnd();
    // #202: 区切りは前半終了だけではない。次に始めるピリオドで文言を変える。
    const nextP = R.live.breakAt(liveState.session, App.match, Date.now());
    const PLAB = { h2: "▶ 後半開始", h3: "▶ 延長前半開始", h4: "▶ 延長後半開始" };
    $("#liveHalf").style.display = nextP ? "" : "none";
    if (nextP) $("#liveHalf").textContent = PLAB[nextP] || "▶ 次へ";
    // 後半終了で止まっていて、まだ延長を決めていないときだけ「延長」を出す
    const m0 = App.match, atFT = !nextP && !R.live.isRunning(liveState.session)
      && m0.time && Math.abs(R.live.tAt(liveState.session, Date.now()) - m0.time.h2.end) < 0.5;
    const ex = $("#liveExtra");
    if (ex) {
      // #222: 延長の記録がある間は「延長をやめる」を出さず、理由を出す（読めなかった保存の知らせがあれば、そちらが先）
      const here = atFT || nextP === "h3";
      const held = !!liveState.session.cfg.extra && R.live.extraCount(liveState.session) > 0;
      ex.style.display = here && !held ? "" : "none";
      ex.textContent = liveState.session.cfg.extra ? "延長をやめる" : "＋ 延長を行う";
      if (here && held && !holds.live) $("#liveState").textContent = "停止中（延長の記録があるので、延長はやめられません）";
    }
    bar.classList.toggle("half", !!nextP);
    // 名簿の設定は試合開始前だけ出す（始まったら入力に集中させる）
    const started = liveState.session.clock.length > 0;
    $("#liveSetup").style.display = started ? "none" : "";
    // チーム選択（どちらの出来事かを先に選ぶ＝入力は 2 タップで完了）
    const tg = $("#liveTeams");
    const teamsKey = teamOrder().join("|") + "|" + App.match.meta.id;
    if (tg.dataset.built !== teamsKey) {
      tg.replaceChildren();
      for (const k of teamOrder()) {
        const b = document.createElement("button");
        b.className = "btn" + (liveState.team === k ? " on" : "");
        b.textContent = App.match.teams[k].name || k;
        b.onclick = () => { liveState.team = k; liveRenderBar(); pkRefresh(); };
        tg.appendChild(b);
      }
      tg.dataset.built = teamsKey;
    } else {
      [...tg.children].forEach((b, i) => b.classList.toggle("on", teamOrder()[i] === liveState.team));
    }
    const eg = $("#liveEvents");
    if (!eg.dataset.built) {
      for (const ev of LIVE_EVENTS) {
        const b = document.createElement("button");
        b.className = "btn"; b.textContent = ev.label;
        b.onclick = () => liveAdd(ev);
        eg.appendChild(b);
      }
      eg.dataset.built = "1";
    }
    applyHolds();   // 作り直したボタンにも「選ぶまで押せない」を反映する
    liveUnsaved();
  };

  /* ---- 横向きのスマホで、選ぶ欄（交代・時計合わせ・アディショナルタイム）を見える所に出す（#333） ----
     縦とパソコンでは、下のどれも何もしない（--land が 1 のときだけ働く）。 */
  const livePress = { free: 0, e: null };      // free = この時刻より前の押しは効かせない。ほかは、いまの押しの控え
  const liveWait = () => { livePress.free = performance.now() + 400; };   // 2 度押しの間違いを防ぐ長さ。400 は見込みの数
  const livePickOpen = () => $("#liveSubPick").offsetHeight > 0 || $("#liveEnd").offsetHeight > 0;
  const liveName = (b) => b.getAttribute("aria-label") || b.textContent;
  const LIVE_TIED = "同点で、試合の終わりに届きました";
  // 欄を、見える所まで送る。head = いま見せる段の見出し。入り切らなければ、見出しを上の端に合わせる（終わりのボタンより番号が先）
  const livePickShow = (head) => {
    const box = $("#liveSubPick");
    if (!liveLand() || !box.offsetHeight) return;   // 見えていない欄（PK 戦の全画面）では、何もしない
    const bar = $("#liveBar"), pad = parseFloat(getComputedStyle(bar).paddingTop), y0 = bar.getBoundingClientRect().top + bar.clientTop;
    // 送ったあとも上に残る物（保存できていない 1 行・知らせ）の、下の端。いまの場所ではなく、上の端に付いた形で数える
    const top = y0 + Math.max(0, ...["#liveWarn", "#liveLog"].map((s) => { const el = $(s), c = getComputedStyle(el);
      return el.offsetHeight && c.position === "sticky" ? pad + parseFloat(c.top) + el.offsetHeight : 0; }));
    const h = head.getBoundingClientRect().top - top, over = box.getBoundingClientRect().bottom - (y0 + bar.clientHeight);
    bar.scrollTop += h < 0 ? h : Math.min(Math.max(0, over), h);   // 切り上げも切り捨てもしない
  };
  // 続けて押すボタンを、指の下から動かさない（知らせや頭の段の数が替わった分を、帯の送りで打ち消す）
  const livePickKeep = (fn) => {
    const nums = () => $("#liveSubPick .live-nums");
    if (!liveLand() || !nums() || !nums().offsetHeight) { fn(); return; }
    const bar = $("#liveBar"), a = nums().getBoundingClientRect().top, off = () => (nums() ? nums().getBoundingClientRect().top - a : 0);
    fn();
    // 同点の案内は欄の下に出るので、送らずに知らせで伝える。戻って案内が消えたら、その知らせも消す
    if ($("#liveEnd").offsetHeight) liveLog(LIVE_TIED); else if ($("#liveLog").textContent === LIVE_TIED) liveLog("");
    bar.scrollTop += off();
    if (Math.abs(off()) > 1) liveWait();   // 送りの端に当たって、打ち消し切れなかった
  };

  // 交代は「誰と誰か」が要るので、番号を押して選ぶ 2 段の入力にする。
  // 数字入力（prompt）はスタンドで使えないので、押せる大きさのボタンで並べる。
  const livePickSub = () => {
    const wrap = $("#liveSubPick");
    const t = liveTimeNow();
    const team = liveState.team;
    const on = E.stateAt(App.match, E.actualScenario(App.match), t).players
      .filter((p) => p.team === team && p.onPitch).map((p) => p.no).sort((a, b) => a - b);
    const bench = App.match.teams[team].squad.map((p) => p.no).filter((n) => !on.includes(n)).sort((a, b) => a - b);
    let out = null;
    const draw = () => {
      wrap.replaceChildren();
      let head = null;   // いま見せる段の見出し（終わりの段）
      const row = (title, nums, fn, sel) => {
        const h = head = document.createElement("div"); h.className = "hint"; h.textContent = title; wrap.appendChild(h);
        const g = document.createElement("div"); g.className = "live-nums";
        for (const n of nums) {
          const b = document.createElement("button");
          b.className = "btn" + (sel === n ? " on" : ""); b.textContent = n;
          b.onclick = () => fn(n);
          g.appendChild(b);
        }
        wrap.appendChild(g);
      };
      row("退く選手（out）", on, (n) => { out = n; draw(); }, out);
      if (out != null) row("入る選手（in）", bench, (n) => {
        const before = liveState.session;
        liveState.session = R.live.withSub(before, { t, team, out, in: n });
        wrap.style.display = "none"; wrap.replaceChildren();
        liveRebuild(); liveSave(); liveRenderBar();
        liveLog(liveNoteAdd(before, liveState.session));
      }, null);
      const cancel = document.createElement("button");
      cancel.className = "btn"; cancel.textContent = "やめる";
      cancel.onclick = () => { wrap.style.display = "none"; wrap.replaceChildren(); };
      wrap.appendChild(cancel);
      livePickShow(head);
    };
    wrap.style.display = "";
    draw();
  };

  const liveAdd = (ev) => {
    if (!liveState.session) return;
    if (liveState.team && !App.match.teams[liveState.team]) liveState.team = null;   // 名簿差し替えで消えた
    if (!liveState.team) { liveLog("どちらのチームの出来事か、先に選んでください"); return; }
    if (ev.type === "sub") { livePickSub(); return; }
    const t = liveTimeNow(), before = liveState.session;
    liveState.session = R.live.withEvent(before, { t, type: ev.type, team: liveState.team, label: ev.label });
    liveRebuild();
    liveSave();
    liveLog(liveNoteAdd(before, liveState.session));
    liveRenderBar();
  };

  /* ---- 入る前の様子を控えて戻す（#208） ----
     試合を替える入口は setMatch の 1 つ。前の試合の持ち物は、そこから呼ぶ leaveModes が必ず片付ける。
     ライブだけは、閉じたときに戻れるよう、開く前の様子を liveState.back に控える。 */
  const LIVE_STAY = "⚠ 試合は替えていません。ライブの記録を、端末に保存できていないためです。替えるなら、先にライブの帯の「✕ 終了」を押してください（保存できていない記録は消えます）";
  // 記録が在る = 時計・出来事・交代・PK のどれかが空でない。無ければ、閉じるときに書かない（前のライブの保存を、空で上書きしない）
  const liveHasRecord = () => [liveState.session.clock, liveState.session.events, liveState.session.subs, liveState.session.pk].some((x) => (x || []).length > 0);
  // 別の試合へ替えてよいか。記録が在るのに書けないときだけ、替えない（一覧・既定に戻る・取り込みが、setMatch の前に聞く）
  const liveMayLeave = () => !liveState.session || !!holds.live || !liveHasRecord() || liveSave();
  // 交代・時計合わせ・アディショナルタイムの小さい欄を閉じて空にする
  const clearLivePick = () => { const w = $("#liveSubPick"); w.style.display = "none"; w.replaceChildren(); };
  // 記録を書いてから、ライブの持ち物を空にする（App.match を替える前に呼ぶ）。返す値は、知らせに要ること
  const endLive = () => {
    const held = !!holds.live, record = liveHasRecord(), saved = !held && record && liveSave();
    const edited = liveState.rosterDue;   // ✎ の直しが、書かれずに消える（書いたあとに見る。#268）
    liveState.session = null; liveState.team = null; liveState.endChoice = null; liveState.back = null;
    clearLivePick(); clearLiveEnd();
    for (const id of ["#customErr", "#bundleMsg"]) if ($(id).textContent === LIVE_STAY) $(id).textContent = "";   // 「先に ✕ 終了」は、終わったら嘘になる（ほかの断る文は残す）
    $("#liveTeams").dataset.built = "";
    $("#liveBar").style.display = "none";
    document.body.classList.remove("live-on");
    $("#btnEdit").removeAttribute("aria-disabled");
    return { held, record, saved, edited };
  };
  // PK の画面とライブを閉じる。ライブでなければ何もしない（null）
  const closeLive = () => {
    if (!liveState.session) return null;
    const inside = $("#liveBar").contains(document.activeElement);
    if (pkState.open) pkOpen(false);
    return { ...endLive(), inside };
  };
  const LIVE_HELD = "。保存されていたデータは、端末に残っています。ライブを開くと選べます";
  // 閉じたあとの知らせとフォーカス。帯はもう無いので、画面の下の知らせで出す
  const afterLive = (end, text) => {
    const lost = end.record && !end.saved;   // 記録を失った知らせは、読み切れるように長く残す
    toast(text + (end.held && end.record ? "（いま入れた記録は、残っていません）" : "")
      + (end.edited ? "。✎ の直しは、保存していません" : "") + (end.held ? LIVE_HELD : ""), lost || end.edited ? "error" : "info");
    if (end.inside) focusSeen($("#btnLive"), $("#tlToggle"));
  };

  const liveEnter = () => {
    // 控える前に見直しを終える（控えの時刻・速さ・画角が、見直しの物にならないように）
    if (App.replay) endGoalReplay();
    const editing = !!App.editFrame;
    if (!liveState.session) liveState.back = { match: App.match, t: App.t, scenario: App.scenario, scenarios: App.scenarios,
      rosterTab: App.rosterTab, zoneView: App.zoneView, cam: App.camPreset, frame: App.editFrame, hist: App.editHist };
    setPlaying(false);
    const left = clearAdvice();
    liveState.endChoice = null; liveState.saved = null; liveState.rosterDue = false; liveState.rosterTold = false;
    // 既にカスタム試合（未較正）を開いているなら、その名簿をそのまま土台にする。
    // ライブ用に別の名簿を作らせない（#182: 既存のカスタム試合の経路を使う）。
    const cfg = liveCfgFromMatch(App.match) || G.template();
    liveState.session = R.live.create(cfg);
    liveState.team = null;
    liveRebuild();
    liveRenderBar();
    // 前回の自動保存が読めない形なら、開始の前に選択を出す（開始すると自動保存が黙って上書きするため・SEC-01）
    let saved = null;
    try { saved = localStorage.getItem(LIVE_LS); } catch { /* 読めない端末 */ }
    // 選ばずに終了して入り直したときは、理由を出し直して選択へ戻す（止めたまま黙らない）
    if (holds.live) {
      liveLog("⚠ " + holds.live.why + "。「元のデータを書き出す」か「破棄して続ける」を選んでください");
      const first = $("#liveHold button"); if (first) first.focus();
      return;
    }
    const bad = saved ? liveSavedShape(saved).why : null;
    if (bad) { liveHoldSaved(saved, bad); return; }
    liveLog((left ? left + "。" : "") + (liveHasSaved()
      ? "チームを選んで開始してください（前回の続きは「続きから」で戻せます。入力か開始をすると、前回の記録は上書きされます）"
      : "チームを選び、開始を押してから、起きたことをタップしてください")
      + (editing ? "。編集の続きには、「✕ 終了」で閉じると戻ります（別の試合へ替えると、戻りません）" : ""));
    if (left) $("#liveLog").scrollIntoView({ block: "nearest" });   // 書きかけを閉じた 1 文を足したときだけ送る（#268）
  };

  // 閉じる。開く前の試合・時刻・仮定・名簿の札・目線・画角・編集の続きに戻る
  const liveExit = () => {
    const back = liveState.back, end = closeLive();
    if (!end) return;
    setMatch(back.match, { restore: back });
    if (back.frame) setEditMode(true, { frame: back.frame, hist: back.hist });
    setPlaying(false);
    const [a, b] = teamOrder().map((k) => App.match.teams[k].name);
    afterLive(end, `ライブを終了しました。${a} × ${b} の ${E.clockAt(App.match, App.t).disp} に戻りました`
      + (end.held || !end.record ? "" : end.saved ? "（記録は「続きから」で戻せます）" : "（端末に保存できなかった記録は、残っていません）"));
  };

  /* ---------------- PK コース記録（#189） ----------------
     規律は docs/RESPONSIBLE_ANALYSIS.md §6。表示は「これまでに記録された本数」だけで、
     確率も次の 1 本の予想も出さない。保存はライブセッションに載せる（保存経路を増やさない）。 */
  const pkState = { open: false, approach: null, gkMove: null, cell: null,
    approachAt: 0, gkMoveAt: 0, kickAt: 0, scope: "kicker",
    kind: "shootout", mode: false,   // scope: kicker|team|all ／ kind: shootout|match ／ mode: 全画面か
    who: "" };                       // キッカーと GK の一覧を作ったときの、種類・チーム・本目（同じ間は、選んだ人を保つ。空にすると既定に戻る）

  const pkTeamKeys = () => Object.keys(liveState.session ? R.live.matchOf(liveState.session).teams : {});
  // どちらのチームの PK か（#265）。試合中の PK は選んだチーム（選んでいなければ null。PK 戦の順番には落とさない）、PK 戦は順番のチーム
  const pkTeam = () => (pkState.kind === "match" ? liveState.team : R.live.pkStanding(liveState.session, pkTeamKeys()).team);

  const pkReset = () => {
    pkState.approach = null; pkState.gkMove = null; pkState.cell = null;
    pkState.approachAt = 0; pkState.gkMoveAt = 0; pkState.kickAt = 0;
    // 助走と GK の光だけを消す。「記録する」「見る範囲」の光は、いま選んでいる物の印なので残す
    for (const el of document.querySelectorAll("#pkPanel [data-pkapp], #pkPanel [data-pkgk]")) el.classList.remove("on");
  };

  // swap = ✎ で背番号を直したとき { team, from, to }。選んでいた人の古い番号を、直したチームの側だけ読み替える（#268）
  const pkFillWho = (swap = null) => {
    if (!liveState.session) return;
    const m = R.live.matchOf(liveState.session);
    const keys = pkTeamKeys(), team = pkTeam(), inMatch = pkState.kind === "match";
    const st = R.live.pkStanding(liveState.session, keys);
    const kick = team ? m.teams[team].squad : [], gks = team ? m.teams[keys.find((k) => k !== team)].squad : [];
    const none = team ? (inMatch ? "選手を選ばない" : null) : "先にチームを選んでください";   // 値が空の、先頭の 1 項目
    const opt = (sq, first) => markup`${first ? markup`<option value="">${first}</option>` : EMPTY}${sq.map((p) => markup`<option value="${p.no}">${p.no} ${p.ja ?? ""}</option>`)}`;
    const who = [pkState.kind, team, inMatch ? "" : st.n].join("|");
    const now = (no, mine) => (swap && mine && no === String(swap.from) ? String(swap.to) : no);
    const [kicker, gk] = pkState.who === who ? [now($("#pkKicker").value, swap?.team === team), now($("#pkGk").value, swap?.team !== team)] : ["", ""];
    const has = (sq, no) => sq.some((p) => String(p.no) === no);
    pkState.who = who;
    putMarkup($("#pkKicker"), opt(kick, none), "pkkicker");
    putMarkup($("#pkGk"), opt(gks, team ? null : none), "pkgk");
    // GK は既定で背番号 1（居なければ先頭）
    if (has(gks, gk)) $("#pkGk").value = gk;
    else if (has(gks, "1")) $("#pkGk").value = "1";
    // 順番の計画があれば、その本目の予定選手を選んでおく（#191）。試合中の PK では使わない
    const planned = inMatch ? null : R.live.pkPlanned(liveState.session, team, st.taken[team] + 1);
    if (has(kick, kicker)) $("#pkKicker").value = kicker;
    else if (planned != null && has(kick, String(planned))) $("#pkKicker").value = String(planned);
  };
  // 欄が開いているときだけ、一覧と集計を作り直す
  const pkRefresh = (swap = null) => { if (pkState.open) { pkFillWho(swap); pkRenderTally(); } };

  // 蹴る順番は記録とは別に持つ。順番を変えても記録済みの本は 1 本も動かない（#191）。
  const pkRenderOrder = () => {
    if (!liveState.session) return;
    const keys = pkTeamKeys();
    const st = R.live.pkStanding(liveState.session, keys);
    const m = R.live.matchOf(liveState.session);
    const list = (liveState.session.pkOrder || {})[st.team] || [];
    const name = (no) => { const q = m.teams[st.team]?.squad.find((x) => x.no === no); return q ? `${no} ${q.ja ?? ""}`.trim() : String(no); };
    $("#pkOrderList").textContent = list.length
      ? `${m.teams[st.team]?.name ?? st.team} の順番: ${list.map((n, i) => `${i + 1}) ${name(n)}`).join(" / ")}`
      : "順番は未設定（キッカーはその都度選べます）";
  };

  const pkRenderResult = () => {
    if (!liveState.session) return;
    const keys = pkTeamKeys();
    const r = R.live.pkResult(liveState.session, keys);
    const m = R.live.matchOf(liveState.session);
    const nm = (k) => m.teams[k]?.name ?? k;
    $("#pkResult").textContent = r.decided
      ? `決着: ${nm(r.winner)} の勝ち（${r.reason}・${keys.map((k) => `${nm(k)} ${r.score[k]}`).join(" - ")}）`
      : r.phase === "sudden"
        ? `サドンデス（${keys.map((k) => `${nm(k)} ${r.score[k]}`).join(" - ")}）`
        : `${R.live.PK_REGULAR} 本ずつ（${keys.map((k) => `${nm(k)} ${r.score[k]} / ${r.taken[k]}本`).join(" · ")}）`;
  };

  // 絞り込みは 1 か所で決める。格子とゴールの粒子が別々の集計を見ていると読み違える。
  const pkFilter = () => {
    const team = pkTeam();
    if (pkState.scope === "all" || !team) return {};
    if (pkState.scope === "team") return { team };
    return { team, kicker: +$("#pkKicker").value || null };
  };

  const pkRenderTally = () => {
    if (!liveState.session) return;
    const keys = pkTeamKeys();
    const st = R.live.pkStanding(liveState.session, keys);
    const m = R.live.matchOf(liveState.session);
    const team = pkTeam(), filter = pkFilter();
    $("#pkOrder").textContent = pkState.kind === "match"
      ? `試合中の PK · ${E.clockAt(m, R.live.tAt(liveState.session, Date.now())).disp} · ${team ? m.teams[team]?.name ?? "" : "チームを選んでください"}`
      : `${st.n} 本目 · ${m.teams[team]?.name ?? team}`;
    for (const el of document.querySelectorAll("#pkKind [data-pkkind]"))
      el.classList.toggle("on", el.dataset.pkkind === pkState.kind);
    // PK 戦だけの物（順番・決着・点）は、試合中の PK では隠す
    for (const id of ["#pkOrderRow", "#pkOrderList", "#pkResult", "#pkScore"]) $(id).style.display = pkState.kind === "match" ? "none" : "";
    $("#pkScore").textContent = keys.map((k) => `${m.teams[k]?.name ?? k} ${st.score[k] ?? 0}`).join(" - ");
    const t = R.live.pkTally(liveState.session, { ...filter, source: pkState.kind });
    // 各セルに「本数」を出す。割合は出さない（§6: 確率を表示しない）
    for (const el of document.querySelectorAll("#pkGrid .cell")) {
      const c = +el.dataset.cell;
      el.querySelector(".cnt").textContent = t.cells[c] ? `${t.cells[c]}本` : "—";
      el.classList.toggle("on", pkState.cell === c);
    }
    // 母数を必ず併記する（§6）。割合には直さない。
    const all = R.live.pkTally(liveState.session, { source: "both" });
    const label = !filter.team ? "記録ぜんぶ" : filter.kicker ? "このキッカー" : "このチーム";   // 実際に数えた範囲を書く
    const mine = t.total ? `${label} 全 ${t.total} 本（決まった ${t.scored} 本）` : `${label}の記録はまだありません`;
    $("#pkTally").textContent = `${mine} ／ 記録ぜんぶで 全 ${all.total} 本（決まった ${all.scored} 本）`;
    for (const el of document.querySelectorAll("#pkScope [data-pkscope]"))
      el.classList.toggle("on", el.dataset.pkscope === pkState.scope);
    pkRenderOrder(); pkRenderResult();
    const f = pkFieldOf();
    // 凡例は危険度と別物であることを明示する（同じ見た目で別の意味の色が混ざると誤読する）
    $("#pkLegend").textContent = f
      ? `ゴールの青緑の粒＝これまでに記録された本数（母数 ${f.total} 本）。危険度の色とは別物です。`
      : "記録が入ると、ゴールに本数ぶんの粒が出ます。";
  };

  const pkBuildGrid = () => {
    const g = $("#pkGrid");
    if (g.dataset.built) return;
    const label = ["左下", "中下", "右下", "左中", "中央", "右中", "左上", "中上", "右上"];
    // 上段が画面の上に来るように、行を上から並べる（セル番号は 0=低左）
    const cells = [];
    for (let r = R.live.PK_ROWS - 1; r >= 0; r--)
      for (let c = 0; c < R.live.PK_COLS; c++) {
        const i = r * R.live.PK_COLS + c;
        cells.push(markup`<button class="cell" data-cell="${i}" aria-label="コース ${label[i]}">${label[i]}<span class="cnt">—</span></button>`);
      }
    putMarkup(g, markup`${cells}`, "pkgrid");
    g.dataset.built = "1";
    for (const el of document.querySelectorAll("#pkGrid .cell")) el.onclick = () => {
      pkState.cell = +el.dataset.cell;
      pkState.kickAt = Date.now();          // コースを押した時刻＝蹴った瞬間として扱う
      pkRenderTally();
    };
  };

  const pkCommit = (scored) => {
    if (!liveState.session) return;
    if (pkState.cell == null) { liveLog("コースをタップしてから ○ / ✕ を押してください"); return; }
    const inMatch = pkState.kind === "match";
    if (inMatch) {   // ほかの出来事（liveAdd）と同じに断る。押したコース・助走・GK は残す（#265）
      if (liveState.team && !App.match.teams[liveState.team]) liveState.team = null;   // 名簿差し替えで消えた
      if (!liveState.team) { liveLog("どちらのチームの出来事か、先に選んでください"); return; }
    }
    const team = pkTeam();
    const common = {
      kicker: +$("#pkKicker").value || null, gk: +$("#pkGk").value || null,
      approach: pkState.approach, gkMove: pkState.gkMove, cell: pkState.cell, scored,
      approachAt: pkState.approachAt, gkMoveAt: pkState.gkMoveAt, kickAt: pkState.kickAt,
    };
    let note = `記録しました（${scored ? "○" : "✕"}）`;
    if (inMatch) {
      // 試合中の PK は試合時間を持ち、得点・シュートと同列に試合の記録へ入る。
      // チームは順番ではなく「いま選んでいるチーム」（同じチームに連続で与えられ得る）。
      // 試合時刻はライブの時計を正とする（App.t は分析側のスクラブでも動くため）
      const t = R.live.tAt(liveState.session, Date.now()), before = liveState.session;
      liveState.session = R.live.withPenalty(before, { ...common, t, team });
      note = liveNoteAdd(before, liveState.session);
    } else {
      liveState.session = R.live.withPk(liveState.session, { ...common, team });
    }
    // 「蹴る何秒前に GK が動いたか」は記録から後で出せる（結果だけでは残らない情報）
    const lead = pkState.gkMoveAt && pkState.kickAt ? ((pkState.kickAt - pkState.gkMoveAt) / 1000).toFixed(1) : null;
    pkReset();
    if (inMatch) { liveRebuild(); liveSave(); liveRenderBar(); }   // 得点板に入るので、ほかの出来事と同じに試合を作り直す（#265）
    else { liveSave(); pkFillWho(); pkRenderTally(); }             // PK 戦は、試合の世界に入らない
    liveLog(`${note}${lead ? ` — GK は蹴る ${lead} 秒前に動いた` : ""}`);
  };

  // #199: 蓄積の読み書き。端末内のみ・外部送信なし（§6）。
  const PK_LS = "rpdx.shootouts.v1";
  // 蓄積は SCN.pkStoreView / pkStoreAppend だけで読み書きする（SEC-01）。合わない記録は表示からだけ除いて
  // 件数を知らせ、足すときは加工していない元の配列へ足して書き戻す（除いた記録も 1 バイトも変えない）。
  let pkOverwriteOk = null;   // 配列でない保存を書き出したあと、置き換えてよいと選ばれた「元の文字列」
  const pkStoreRaw = () => { try { return localStorage.getItem(PK_LS); } catch { return null; } };
  const pkStoreLoad = () => {
    const raw = pkStoreRaw();
    if (raw == null) return { raw, entries: [], rejected: 0, broken: null };
    const v = SCN.pkStoreView(raw) || {};
    const rejected = Array.isArray(v.rejected) ? v.rejected.length : (Number(v.rejected) || 0);
    const broken = v.parseError ? "JSON として読めません" : v.notArray ? "記録の一覧（配列）ではありません" : null;
    return { raw, entries: Array.isArray(v.entries) ? v.entries : [], rejected, broken };
  };
  // 壊れた・将来の形式の保存は、選ぶまで「記録に残す」を止める（#pkHist の上に出す）。止めたら true
  const pkHoldIfBroken = (st) => {
    if (!st.broken || st.raw === pkOverwriteOk) return false;
    if (!holds.pk) showHold("pk", $("#pkHold"), {
      why: "端末の PK の記録を読み込めませんでした（" + st.broken + "）",
      note: "選ぶまで「記録に残す」は押せません",
      raw: st.raw, file: "rpdx-shootouts-saved.json",
      discard: () => localStorage.removeItem(PK_LS),
      onRelease: (how) => {
        if (how === "export") pkOverwriteOk = st.raw;
        liveLog(how === "export" ? "元の記録を書き出しました。「記録に残す」で新しい記録に置き換わります" : "保存されていた PK の記録を破棄しました");
        if ($("#pkHist").style.display !== "none") pkRenderHistory();
        const k = $("#pkKeep"); if (k) k.focus();
      },
    });
    return true;
  };

  // 選手ごとの記録。**本数と母数だけ**を出し、順位は付けない（§6）。
  const pkRenderHistory = () => {
    const box = $("#pkHist");
    const st = pkStoreLoad();
    if (st.broken) {
      box.textContent = pkHoldIfBroken(st)
        ? "端末の PK の記録を読み込めないため、表示できません。"
        : "保存されていた記録は書き出し済みです。「記録に残す」を押すと新しい記録に置き換わります。";
      return;
    }
    const docs = st.entries;
    const rows = R.live.pkAccumulate(docs);
    const skipped = st.rejected ? `形の合わない記録 ${st.rejected} 件は表示から除いています（端末の保存はそのまま残しています）。` : "";
    if (!rows.length) {
      box.textContent = "まだ記録がありません。PK 戦のあと「記録に残す」を押すと、ここに溜まります。" + (skipped ? " " + skipped : "");
      return;
    }
    const label = ["左下", "中下", "右下", "左中", "中央", "右中", "左上", "中上", "右上"];
    const line = (e) => {
      const top = e.cells.map((n, i) => ({ n, i })).filter((x) => x.n > 0)
        .map((x) => `${label[x.i]} ${x.n}本`).join("・");
      return `${e.name}（${e.team}${e.no != null ? " #" + e.no : ""}）— 全 ${e.total} 本 / 決まった ${e.scored} 本 / PK戦 ${e.shootouts} 回${top ? " ／ " + top : ""}`;
    };
    putMarkup(box, markup`<div>この端末の記録 ${docs.length} 件から（並びはチーム名→選手名。良し悪しの順ではありません）</div>${skipped ? markup`<div>${skipped}</div>` : EMPTY}${rows.map((e) => markup`<div>${line(e)}</div>`)}<div style="margin-top:4px">同じ名前を同じ選手として数えます。名前を変えると別人になります。</div>`, "pkhist");
  };

  // #190: ゴールマウスへ流す「記録された本数」。割合・確率は作らない（§6）。
  // 見ているゴールは、記録している側が攻める方向で決める。
  const pkFieldOf = () => {
    if (!pkState.open || !liveState.session) return null;
    const team = pkTeam();
    if (!team) return null;   // どちらのゴールか決まらない
    const t = R.live.pkTally(liveState.session, { ...pkFilter(), source: pkState.kind });
    if (!t.total) return null;
    const m = R.live.matchOf(liveState.session);
    const half = E.halfOf(m, App.t);
    const dir = m.dir[team][half === 1 ? "h1" : "h2"];
    return { gx: dir * 52.5, cells: t.cells, total: t.total, scored: t.scored,
      cols: R.live.PK_COLS, rows: R.live.PK_ROWS, gw: R.live.PK_GOAL_W, gh: R.live.PK_GOAL_H };
  };

  // #197: PK 戦は分析画面と目的が違うので全画面モードにする。
  // 入るときに預かるもの（抜けたら戻す）: 試合時刻・カメラ・フォーカス。
  const pkSaved = { t: null, cam: null, focus: null, playing: false };

  // モード中は隠したパネルをタブ順から外す（#42: キーボード操作・フォーカス可視化）。
  // display:none だけだとフォーカスが body へ飛び、キーボード利用者が迷子になる。
  const PK_HIDDEN = ["#dockL", "#dockR", "#timelineWrap", "#viewbar", "#inspector", "#editBar"];
  const pkInert = (on) => {
    for (const sel of PK_HIDDEN) { const el = $(sel); if (el) el.inert = on; }
  };

  const pkEnterMode = () => {
    if (pkState.mode) return;
    pkState.mode = true;
    pkSaved.t = App.t; pkSaved.cam = App.camPreset || "broadcast";
    pkSaved.focus = document.activeElement; pkSaved.playing = App.playing;
    setPlaying(false);
    // PK 戦は試合が終わったあとの出来事。時刻を終端へ置く（前半 00:00 のままにしない）
    App.t = E.playedRange(App.match).t1;
    document.body.classList.add("pk-mode");
    pkInert(true);
    if (renderer) renderer.setPreset("pk");
    App.camPreset = "pk";
    document.querySelectorAll("#viewbar .cam").forEach((x) => x.classList.toggle("on", x.dataset.cam === "pk"));
    const first = $("#pkGrid") && $("#pkGrid").querySelector(".cell");
    if (first) first.focus();
    liveLog("PK 戦モード（Esc で戻る）");
  };

  const pkExitMode = () => {
    if (!pkState.mode) return;
    pkState.mode = false;
    document.body.classList.remove("pk-mode");
    pkInert(false);
    if (pkSaved.t != null) App.t = pkSaved.t;
    if (renderer && pkSaved.cam) renderer.setPreset(pkSaved.cam);
    App.camPreset = pkSaved.cam;
    document.querySelectorAll("#viewbar .cam").forEach((x) => x.classList.toggle("on", x.dataset.cam === pkSaved.cam));
    if (pkSaved.focus && pkSaved.focus.focus) pkSaved.focus.focus();
    if (pkSaved.playing) setPlaying(true);
  };

  const pkOpen = (on) => {
    pkState.open = on;
    $("#pkPanel").style.display = on ? "block" : "none";
    document.body.classList.toggle("pk-open", on);   // 横向きのスマホの並びが見る印。いつも #pkPanel の見え方と同じにする（#297）
    $("#liveEvents").style.display = on ? "none" : "";
    // 試合中の PK は、画角だけを替えている。閉じたら、選んである画角へ戻す（全画面の分は pkExitMode が戻す）
    if (!on) { if (pkState.mode) pkExitMode(); else if (renderer) renderer.setPreset(App.camPreset); return; }
    pkState.who = "";
    pkBuildGrid(); pkReset(); pkFillWho(); pkRenderTally();
    // PK 戦のときだけ全画面。試合中の PK は試合を見ながら記録するので分析画面のまま。
    if (pkState.kind === "shootout") pkEnterMode();
    else if (renderer) renderer.setPreset("pk");
    pkHoldIfBroken(pkStoreLoad());   // 蓄積が読めないなら、押す前に選択を出しておく（SEC-01）
  };

  const bindPk = () => {
    $("#livePk").onclick = () => pkOpen(!pkState.open);
    $("#pkUndo").onclick = () => {
      const before = liveState.session, inMatch = pkState.kind === "match";
      liveState.session = inMatch ? R.live.undo(before) : R.live.undoPk(before);
      if (inMatch) liveRebuild();
      if (liveState.session !== before) liveSave();   // 取り消す物が無ければ書かない（前のライブの保存を、空で上書きしない。#268）
      if (inMatch) liveRenderBar(); else { pkFillWho(); pkRenderTally(); }
      // PK 戦の記録は試合の時刻を持たないので、時刻は出さない
      liveLog(inMatch ? liveNoteUndo(before, liveState.session) : (before.pk || []).length ? "直前の PK 記録を取り消しました" : "取り消す記録がありません");
    };
    $("#pkKicker").onchange = () => pkRenderTally();
    $("#pkOrderAdd").onclick = () => {
      const keys = pkTeamKeys();
      const st = R.live.pkStanding(liveState.session, keys);
      const no = +$("#pkKicker").value;
      if (!no) return;
      const cur = (liveState.session.pkOrder || {})[st.team] || [];
      liveState.session = R.live.withPkOrder(liveState.session, st.team, [...cur, no]);
      liveSave(); pkRenderTally();
      liveLog(`${st.team} の順番に ${no} を足しました`);
    };
    $("#pkOrderClear").onclick = () => {
      const before = liveState.session, st = R.live.pkStanding(before, pkTeamKeys());
      liveState.session = R.live.withPkOrder(before, st.team, []);
      if (liveState.session !== before) liveSave();
      pkRenderTally();
      liveLog("蹴る順番をクリアしました");
    };
    for (const el of document.querySelectorAll("#pkPanel [data-pkapp]")) el.onclick = () => {
      pkState.approach = el.dataset.pkapp; pkState.approachAt = Date.now();
      for (const o of document.querySelectorAll("#pkPanel [data-pkapp]")) o.classList.toggle("on", o === el);
    };
    for (const el of document.querySelectorAll("#pkPanel [data-pkgk]")) el.onclick = () => {
      pkState.gkMove = el.dataset.pkgk; pkState.gkMoveAt = Date.now();
      for (const o of document.querySelectorAll("#pkPanel [data-pkgk]")) o.classList.toggle("on", o === el);
    };
    for (const el of document.querySelectorAll("#pkScope [data-pkscope]"))
      el.onclick = () => { pkState.scope = el.dataset.pkscope; pkRenderTally(); };
    for (const el of document.querySelectorAll("#pkKind [data-pkkind]"))
      el.onclick = () => {
        pkState.kind = el.dataset.pkkind;
        if (pkState.kind === "match" && pkState.mode) liveLog("試合中の PK を記録します");   // 全画面から替わったときだけ（「Esc で戻る」を残さない）
        if (pkState.kind === "shootout") pkEnterMode(); else pkExitMode();
        pkReset(); pkState.who = ""; pkFillWho(); pkRenderTally();
      };
    // #198: 書き出しの機構は既存と同じ（Blob で落とす）。増やすのは文書の種類だけ。
    // #181「保存の仕組みは既にある。新しい保存機構を足してはいけない」に従う。
    $("#pkExport").onclick = () => {
      if (!liveState.session) return;
      const n = (liveState.session.pk || []).length;
      if (!n) { liveLog("書き出す PK 戦の記録がありません"); return; }
      const json = SCN.serializeShootout(liveState.session, R.live.matchOf(liveState.session));
      try {
        downloadText(json, "rpdx-shootout.json");
        liveLog(`PK 戦を書き出しました（${n} 本・端末内のみ）`);
      } catch (e) { liveLog("⚠ 書き出し失敗: " + (e && e.message)); }
    };
    $("#pkImport").onclick = () => $("#pkFile").click();
    $("#pkFile").onchange = (e) => {
      const f = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        if (!liveState.session) return;   // 読み終わる前にライブを閉じた
        const r = SCN.parseShootout(rd.result);
        if (r.error) { liveLog("⚠ 読み込み失敗: " + r.error); return; }
        // 記録だけを差し替える（試合・イベント・交代には触らない）
        liveState.session = { ...liveState.session, pk: r.shootout.kicks.map((k) => ({ ...k })),
          ...(Object.keys(r.shootout.order).length ? { pkOrder: r.shootout.order } : {}) };
        liveSave(); pkState.who = ""; pkFillWho(); pkRenderTally();
        const names = Object.values(r.shootout.teams).map((t) => t.name).join(" vs ");
        liveLog(`PK 戦を読み込みました（${r.shootout.kicks.length} 本・${names}）`);
      };
      rd.onerror = () => liveLog("⚠ ファイル読込に失敗");
      rd.readAsText(f);
    };
    // #199: 蓄積の箱は 1 つ。中身は #198 の PK 戦の文書そのもの（新しい形式は作らない）。
    $("#pkKeep").onclick = () => {
      if (!liveState.session || holds.pk) return;
      const n = (liveState.session.pk || []).length;
      if (!n) { liveLog("残す PK 戦の記録がありません"); return; }
      const doc = JSON.parse(SCN.serializeShootout(liveState.session, R.live.matchOf(liveState.session)));
      const st = pkStoreLoad();
      if (pkHoldIfBroken(st)) { liveLog("⚠ 端末の PK の記録を読み込めないため、残せません。「元のデータを書き出す」か「破棄して続ける」を選んでください"); return; }
      // 足すのは加工していない元の文字列へ。壊れた保存は書き出し済みのときだけ新しく始める
      const next = SCN.pkStoreAppend(st.broken ? "[]" : (st.raw ?? "[]"), doc);
      if (next == null) { liveLog("⚠ 記録を足せませんでした"); return; }
      try { localStorage.setItem(PK_LS, next); } catch { liveLog("⚠ 端末に保存できませんでした"); return; }
      pkOverwriteOk = null;
      const after = pkStoreLoad();
      liveLog(`記録に残しました（この端末に ${after.entries.length + after.rejected} 件・送信なし）`);
      if ($("#pkHist").style.display !== "none") pkRenderHistory();
    };
    $("#pkHistory").onclick = () => {
      const box = $("#pkHist");
      const on = box.style.display === "none";
      box.style.display = on ? "block" : "none";
      if (on) pkRenderHistory();
    };
    $("#pkOk").onclick = () => pkCommit(true);
    $("#pkNg").onclick = () => pkCommit(false);
  };

  const bindLive = () => {
    bindPk();
    const btn = $("#btnLive");
    if (btn) btn.onclick = () => (liveState.session ? liveExit() : liveEnter());
    $("#liveStart").onclick = () => {
      const running = R.live.isRunning(liveState.session);
      liveState.session = R.live.withClock(liveState.session, running ? "pause" : (liveState.session.clock.length ? "resume" : "start"), Date.now());
      liveSave(); liveRenderBar();
    };
    // 時計合わせは画面内で完結させる（スマホで prompt は押しにくく、
    // 自動検証でも画面が止まるため使わない）
    // #201: アディショナルタイム。実際のロスタイムは試合終盤に発表されるので、
    // 試合中に変えられる必要がある。既存の #liveSubPick へ小パネルを出す流儀に合わせる。
    $("#liveAt").onclick = () => {
      const wrap = $("#liveSubPick");
      const draw = () => {
        const m = R.live.matchOf(liveState.session);
        const cur = { a1: m.time.h1.added, a2: m.time.h2.added };
        wrap.replaceChildren();
        const h = document.createElement("div"); h.className = "hint";
        h.textContent = `アディショナルタイム（いま 前半+${cur.a1} / 後半+${cur.a2} 分・終端 ${E.clockAt(m, E.playedRange(m).t1).disp}）`;
        wrap.appendChild(h);
        for (const [key, label, now] of [["added1", "前半", cur.a1], ["added2", "後半", cur.a2]]) {
          const g = document.createElement("div"); g.className = "live-nums";
          const lab = document.createElement("span"); lab.className = "eyebrow";
          lab.textContent = `${label} +${now} 分`; g.appendChild(lab);
          for (const d of [-1, +1]) {
            const b = document.createElement("button");
            b.className = "btn"; b.textContent = d > 0 ? "＋1分" : "−1分";
            b.setAttribute("aria-label", `${label}のアディショナルタイムを${d > 0 ? "増やす" : "減らす"}`);
            b.onclick = () => {
              const old = liveState.session.cfg[key] ?? (key === "added1" ? 2 : 5), v = clamp(old + d, 0, 30);
              // cfg の差し替えで終端が動く。入力済みの記録は live.withCfg が保持する。
              liveState.session = R.live.withCfg(liveState.session, { ...liveState.session.cfg, [key]: v });
              livePickKeep(() => {
                liveRebuild(); liveSave(); liveRenderBar(); draw();
                // #222: 後半の終わりの区切りで後半を延ばすと、時計も新しい終わりへ動く。「▶ 開始」だけではすぐ止まるので、続け方を知らせる
                if (key === "added2" && v > old && R.live.breakAt(liveState.session, App.match, Date.now()) === "h3")
                  liveLog("後半を続けるときは、「時計合わせ」で戻してから「▶ 開始」を押してください");
              });
            };
            g.appendChild(b);
          }
          wrap.appendChild(g);
        }
        const close = document.createElement("button");
        close.className = "btn"; close.textContent = "閉じる";
        close.setAttribute("aria-label", "アディショナルタイムの設定を閉じる");
        close.onclick = () => { wrap.style.display = "none"; wrap.replaceChildren(); };
        wrap.appendChild(close);
      };
      wrap.style.display = wrap.style.display === "none" || !wrap.hasChildNodes() ? "block" : "none";
      if (wrap.style.display === "block") { draw(); livePickShow(wrap.firstChild); }
    };

    $("#liveSync").onclick = () => {
      const wrap = $("#liveSubPick");
      const draw = () => {
        const cur = Math.round(liveTimeNow() / 60);
        wrap.replaceChildren();
        const h = document.createElement("div"); h.className = "hint";
        h.textContent = `中継の経過時間に合わせる（いま ${cur} 分）`;
        wrap.appendChild(h);
        const g = document.createElement("div"); g.className = "live-nums";
        const step = (d, label) => {
          const b = document.createElement("button");
          b.className = "btn"; b.textContent = label;
          b.onclick = () => {
            const v = Math.max(0, Math.min(130, cur + d));
            liveState.session = R.live.withClock(liveState.session, "sync", Date.now(), v * 60);
            livePickKeep(() => { liveSave(); liveLog(`時計を ${v} 分に合わせました`); draw(); liveRenderBar(); });
          };
          g.appendChild(b);
        };
        step(-5, "−5分"); step(-1, "−1分"); step(1, "+1分"); step(5, "+5分");
        for (const m2 of [0, 45, 90]) {
          const b = document.createElement("button");
          b.className = "btn"; b.textContent = m2 + "分";
          b.onclick = () => {
            liveState.session = R.live.withClock(liveState.session, "sync", Date.now(), m2 * 60);
            livePickKeep(() => { liveSave(); liveLog(`時計を ${m2} 分に合わせました`); draw(); liveRenderBar(); });
          };
          g.appendChild(b);
        }
        wrap.appendChild(g);
        const done = document.createElement("button");
        done.className = "btn"; done.textContent = "閉じる";
        done.onclick = () => { wrap.style.display = "none"; wrap.replaceChildren(); };
        wrap.appendChild(done);
      };
      wrap.style.display = ""; draw(); livePickShow(wrap.firstChild);
    };
    $("#liveResume").onclick = () => liveRestore();
    $("#liveNameApply").onclick = () => {
      if (!liveState.session) return;
      const home = $("#liveHomeName").value.trim(), away = $("#liveAwayName").value.trim();
      if (!home && !away) { liveLog("チーム名を入れてください（片方だけでも大丈夫です）"); return; }
      // 名前を変えた名簿も入口と同じ部品で確かめる（自動保存を読み戻せない名簿を作らない・SEC-01）
      const cfg = liveRenameCfg(liveState.session.cfg, home, away);
      const chk = R.inputs.matchCfg(cfg);
      if (!chk.ok) { liveLog("⚠ この名前は使えません: " + errText(chk.errors)); return; }
      liveState.session = R.live.withCfg(liveState.session, cfg);
      liveState.team = null;
      const pick = $("#liveSubPick"); pick.style.display = "none"; pick.replaceChildren();   // 前のチームの番号が並んだ欄を残さない（#208）
      liveRebuild(); liveSave(); liveRenderBar();
      liveLog(`${teamOrder().map((k) => App.match.teams[k].name).join(" × ")} で記録します`);
    };
    // 選手名・背番号・ポジションは既存のロスター編集（✎）とカスタム試合の経路を使う
    $("#liveEditRoster").onclick = () => {
      $("#customJson").value = JSON.stringify(liveState.session ? liveState.session.cfg : G.template(), null, 2);
      $("#modalCustom").classList.add("open");
      liveLog("編集して「この試合を読み込む」を押すと、その名簿でライブを続けます");
    };
    $("#liveUndo").onclick = () => {
      const before = liveState.session;
      liveState.session = R.live.undo(before);
      liveRebuild(); if (liveState.session !== before) liveSave();
      liveRenderBar(); liveLog(liveNoteUndo(before, liveState.session));
    };
    $("#liveHalf").onclick = () => {
      const nextP = R.live.breakAt(liveState.session, App.match, Date.now());
      liveState.session = R.live.startSecondHalf(liveState.session, App.match, Date.now());
      liveSave(); liveRenderBar();
      liveLog({ h2: "後半開始です", h3: "延長前半開始です", h4: "延長後半開始です" }[nextP] || "再開しました");
    };
    // #202: 後半終了の時点で延長へ入るかを選ぶ。
    $("#liveExtra") && ($("#liveExtra").onclick = () => {
      const on = !liveState.session.cfg.extra;
      liveSetExtra(on);
      liveLog(on ? "延長を行います（120分まで）。一覧の「分」は、90+4' のような書き方に変わります" : "延長を行いません");
    });
    $("#liveExit").onclick = liveExit;
    // 横向きのスマホ: 選ぶ欄か同点の案内が見えている押しで、押した物がその場所から無くなったら、少しの間、帯のボタンを止める（#333）。
    // 先に受ける側: 待ちの間なら止める。そうでなければ、押した物・名前・場所を覚える
    const bar = $("#liveBar");
    bar.addEventListener("click", (e) => {
      livePress.e = null;
      if (!liveLand()) return;
      if (e.timeStamp < livePress.free) { e.stopPropagation(); e.preventDefault(); return; }
      const b = e.target.closest("button"); if (!b) return;
      const r = b.getBoundingClientRect(), finger = e.detail > 0;   // 指でない押し（キーボードなど）は、ボタンの真ん中で見る
      livePress.b = b; livePress.name = liveName(b); livePress.top = r.top; livePress.open = livePickOpen();
      livePress.x = finger ? e.clientX : r.left + r.width / 2; livePress.y = finger ? e.clientY : r.top + r.height / 2;
      livePress.e = e;
    }, true);
    // あとに受ける側: 処理が全部終わってから、同じ所に同じ物が残っているかを見る。残っていなければ待つ
    bar.addEventListener("click", (e) => {
      const p = livePress; if (p.e !== e || !(p.open || livePickOpen())) return;
      const hit = document.elementFromPoint(p.x, p.y), b = hit && hit.closest("button");
      if (!(b && (b === p.b || liveName(b) === p.name) && Math.abs(b.getBoundingClientRect().top - p.top) <= 1)) liveWait();
    });
  };

  // 毎フレーム: 壁時計から試合時刻を進める（世界の作り直しはしない）
  const liveTick = () => {
    if (!liveState.session) return;
    // #183 区切りに達したら自動で止める（人が時計合わせで入れ直さなくてよい）。案内は、次に始めるピリオドで出し分ける（#222）
    const brk = R.live.atHalfBreak(liveState.session, App.match, Date.now());
    if (brk) {
      liveState.session = brk;
      livePickKeep(() => {
        liveSave(); liveRenderBar();
        liveLog(LIVE_BREAK[R.live.breakAt(brk, App.match, Date.now())]);
      });
    }
    const range = E.playedRange(App.match);
    // #197: PK 戦は試合が終わったあとの出来事なので、試合時刻は終端で止める。
    // ここで上書きすると、モードに入って終端へ置いた時刻が毎フレーム巻き戻る。
    App.t = pkState.mode ? range.t1 : clamp(liveTimeNow(), 0, range.t1);
    const el = $("#liveClock");
    if (el) el.textContent = E.clockAt(App.match, App.t).disp;
  };

  // 画面に見えている始めの 1 つへ、フォーカスを移す（閉じた引き出しは、画面の横の外に在る）
  const focusSeen = (...els) => {
    const el = els.find((x) => { const r = x && x.getBoundingClientRect(); return !!r && r.width > 0 && r.right > 0 && r.left < window.innerWidth; });
    if (el) el.focus({ preventScroll: true });
  };
  // 名簿の ✎ に書きかけが在れば、閉じたことを書く文（無ければ空）。空にしただけでも書きかけ。
  // 欄が画面に無い・チームか選手が見つからないときは、空を返す（ここで止まると、「✕ 終了」と試合の切り替えが途中で止まる）
  const rosterDraft = () => {
    const [num, pos, name] = ["#redNum", "#redPos", "#redName"].map((id) => $(id));
    if (!rosterEdit || !num || !pos || !name) return "";
    const { team, no } = rosterEdit;
    const p = Object.hasOwn(App.match.teams, team) ? App.match.teams[team].squad.find((q) => q.no === no) : null;
    if (!p || (num.value === String(p.no) && pos.value === p.pos && name.value.trim() === (p.ja || "").trim())) return "";
    return `${p.ja || `${p.no}番`}の名簿の直しは、保存せずに閉じました`;
  };
  // 交代の助言と、名簿の ✎ の行を片付ける。書きかけを閉じたら 1 行出し、その文を返す（無ければ空。#268）
  const clearAdvice = () => {
    const left = rosterDraft();
    renderSuggestions(null); $("#subErrors").textContent = ""; rosterEdit = null;
    if (left) toast(left, "error");
    return left;
  };
  // 前の試合の持ち物を片付ける（#208）。live = ライブの作り直しのとき。閉じたライブが在れば、知らせに要ることを返す
  const leaveModes = ({ live }) => {
    setEditMode(false);
    closeInspEdit();
    if (live) return null;
    clearAdvice();
    return closeLive();
  };
  // 試合を替える入口は、ここ 1 つ。live を付けるのは liveRebuild だけ・restore（開く前の様子）を付けるのは liveExit だけ。
  // 値を入れ終えてから、1 回だけ描く
  const setMatch = (m, { live = false, restore = null } = {}) => {
    if (App.replay) endGoalReplay();   // 先に終える（残すと、終わりに前の試合の時刻へ跳ぶ）
    const ended = leaveModes({ live });
    App.match = m;
    App.scenario = restore ? restore.scenario : null; App.scenarios = restore ? restore.scenarios : [];
    App.t = restore ? restore.t : 0; App.selected = null; App.pickOut = null; App.pickIn = null;
    App.editorSel = null; App.editorDrag = null;
    App.lastIx = null; App.lastField = null; App.lastZone = null;
    App.lastPsy = null; App.lastPsySel = null; App.hotZone = null;
    App.speedMap.clear(); App.sprintSet.clear();
    App.zoneView = restore ? restore.zoneView : "BOTH";
    App.rosterTab = restore ? restore.rosterTab : teamOrder()[1] || teamOrder()[0];
    dropEngineCaches(); curveStore.clear(); trailCache.clear();
    App.tackle = null;
    renderer.setMatch(m);
    if (restore) {
      App.camPreset = restore.cam;
      renderer.setPreset(restore.cam);
      document.querySelectorAll("#viewbar .cam").forEach(x => x.classList.toggle("on", x.dataset.cam === restore.cam));
    }
    buildStatic();
    updateSubSlots();
    drawEditor();
    $("#inspector").classList.remove("open");
    ensureCurveFor(E.actualScenario(m), { includeGK: false }, () => {});
    if (isSim()) computeOutcome(App.scenario);
    if (ended) afterLive(ended, "ライブを終了しました" + (ended.held || !ended.record ? "" : ended.saved
      ? "。記録は端末に残っています。「🔴 ライブ」→「続きから」で戻れます" : "（端末に保存できなかった記録は、残っていません）"));
  };

  /* ------------------------------ 3D操作 ------------------------------ */
  $("#gl").addEventListener("click", (e) => {
    if (App.editFrame) return;   // #82: 編集中は選択でなく座標編集（下の pointer handlers）
    const st = E.stateAt(App.match, activeScenario(), App.t);
    const r = renderer.pick(e.clientX, e.clientY, st);
    if (r.moved > 6) return;
    if (r.hit) selectPlayer(r.hit.team, r.hit.no);
  });
  document.querySelectorAll("#viewbar .cam").forEach(b => {
    b.onclick = () => {
      document.querySelectorAll("#viewbar .cam").forEach(x => x.classList.remove("on"));
      b.classList.add("on");
      App.camPreset = b.dataset.cam;   // #134: リプレイ後の復帰先として記憶
      renderer.setPreset(b.dataset.cam);
    };
  });

  /* -------- #82: 停止フレームの手動編集（選手・ボール・審判の座標） -------- */
  // 開く入口は全部ここを通る（ボタン・?edit=1・取り込み・共有リンク・ライブを閉じたあと）。frame / hist = 続きから開く。
  // 返す値は、頼んだとおりになったか。ライブ中は開かず、訳を出す（#208）
  const setEditMode = (on, { frame = null, hist = null } = {}) => {
    if (on && liveState.session) { liveRefuse("ライブ中は編集できません。ライブの帯の「✕ 終了」で閉じると使えます"); return false; }
    if (on) {
      setPlaying(false);
      seek(App.t);   // 見えているコマの時刻のまま、スローだけを終える（残すと、次のコマで視点と時刻が戻る・#292）
      App.editFrame = frame || E.editFrameAt(App.match, activeScenario(), App.t);
      App.editSel = null;
      renderer.editMode = true;
      renderer.setPreset("tactical");                 // 俯瞰＝タップ精度が最良
      document.querySelectorAll("#viewbar .cam").forEach(x => x.classList.toggle("on", x.dataset.cam === "tactical"));
      if (hist) { App.editHist = hist; updateEditButtons(); } else resetEditHist();   // #133: 履歴を初期化
      renderEditAnalysis();
    } else {
      App.editFrame = null; App.editSel = null; App.editHist = null;
      renderer.editMode = false;
    }
    $("#btnEdit") && $("#btnEdit").classList.toggle("on", on);
    $("#editBar") && $("#editBar").classList.toggle("open", on);
    document.body.classList.toggle("edit-on", on);
    return true;
  };
  // 外から来た編集フレームを開く。時刻も、そのフレームの時刻に合わせる
  const openFrame = (frame) => {
    if (setEditMode(true, { frame })) App.t = clamp(frame.t, 0, E.playedRange(App.match).t1);
  };
  const renderEditAnalysis = () => {
    const el = $("#editAnalysis");
    if (!el || !App.editFrame) return;
    try {
      const a = globalThis.RPDX.tactics.frameAnalysis(App.match, App.editFrame,
        { team: teamOrder()[1] || teamOrder()[0], includeGK: App.options.includeGK });
      const tips = a.suggestions.map((s, i) => (i + 1) + ". " + s.text).join("　／　");
      el.textContent = "方向的解析（モデル推定・位置系）: " + tips;
    } catch (e) { el.textContent = "解析エラー"; console.warn(e); }
  };
  $("#btnEdit") && ($("#btnEdit").onclick = () => setEditMode(!App.editFrame));
  $("#editExit") && ($("#editExit").onclick = () => setEditMode(false));
  $("#editRef") && ($("#editRef").onclick = () => { if (App.editFrame) App.editFrame.referees.push({ x: 0, y: 0 }); });
  $("#editReplay") && ($("#editReplay").onclick = () => {
    if (!App.editFrame) return;
    const r = globalThis.RPDX.scenlib.scenarioFromFrame(App.match, App.editFrame, activeScenario());
    if (!r.validation.ok) { console.warn("re-synth invalid", r.validation.errors); return; }
    const tFrom = App.editFrame.t;
    setEditMode(false);
    refreshScenario(r.scenario);
    App.t = tFrom;
    $("#curveStatus") && ($("#curveStatus").textContent = "編集フレームから再合成（" + r.moved + "点）");
  });
  $("#editSave") && ($("#editSave").onclick = () => {
    if (!App.editFrame) return;
    const json = SCN.serializeFrame(App.editFrame);
    try { downloadText(json, "rpdx-frame.json"); } catch (e) { console.warn("save failed", e); }
    $("#curveStatus") && ($("#curveStatus").textContent = "フレーム保存 (" + json.length + "B)");
  });
  // #133: 整列/アンドゥ ツール（遅延アロー＝下方で定義される const を参照するため TDZ を回避）
  $("#editUndo") && ($("#editUndo").onclick = () => undoEdit());
  $("#editRedo") && ($("#editRedo").onclick = () => redoEdit());
  $("#editMirror") && ($("#editMirror").onclick = () => mirrorTeam());
  $("#editAlign") && ($("#editAlign").onclick = () => alignBackline());

  // 編集ドラッグ: pick半径内の最寄りエンティティ（選手/ボール/審判）をタップ→選択→地面交点へ移動。
  // #133: 選択は永続（ドラッグ後も保持＝ナッジ/整列の対象）・タッチは半径拡大・履歴でアンドゥ/リドゥ。
  const glcv = $("#gl");
  // タッチ端末は掴み半径を広げる（画面倍率連動の近似）。マウスは従来精度。
  const grabRadius = () => (window.matchMedia && window.matchMedia("(pointer:coarse)").matches ? 5.5 : 3.7);
  const editNearest = (g) => {
    if (!App.editFrame || !g) return null;
    let best = null, bd = grabRadius();
    for (const p of App.editFrame.players) {
      if (!p.onPitch) continue;
      const d = Math.hypot(p.x - g.x, p.y - g.y);
      if (d < bd) { bd = d; best = p; }
    }
    const b = App.editFrame.ball;
    if (b) { const d = Math.hypot(b.x - g.x, b.y - g.y); if (d < bd + 0.8) { bd = d; best = b; } }  // ボールは少し掴みやすく
    for (const rf of App.editFrame.referees) {
      const d = Math.hypot(rf.x - g.x, rf.y - g.y);
      if (d < bd) { bd = d; best = rf; }
    }
    return best;
  };
  // 選択エンティティの記述（renderer ハイライト用）
  const editSelDesc = () => {
    const s = App.editSel; if (!s || !App.editFrame) return null;
    if (s === App.editFrame.ball) return { kind: "ball" };
    if (App.editFrame.players.includes(s)) return { kind: "player", team: s.team, no: s.no };
    const ri = App.editFrame.referees.indexOf(s);
    if (ri >= 0) return { kind: "ref", idx: ri };
    return null;
  };
  // ---- 編集履歴（アンドゥ/リドゥ・#133）: 位置スナップショットのスタック ----
  const snapFrame = () => {
    if (!App.editFrame) return null;
    return {
      players: App.editFrame.players.map(p => [p.team, p.no, p.x, p.y]),
      ball: [App.editFrame.ball.x, App.editFrame.ball.y],
      refs: App.editFrame.referees.map(r => [r.x, r.y]),
    };
  };
  const applySnap = (s) => {
    if (!s || !App.editFrame) return;
    for (const [team, no, x, y] of s.players) {
      const p = App.editFrame.players.find(q => q.team === team && q.no === no);
      if (p) { p.x = x; p.y = y; }
    }
    App.editFrame.ball.x = s.ball[0]; App.editFrame.ball.y = s.ball[1];
    s.refs.forEach((r, i) => { if (App.editFrame.referees[i]) { App.editFrame.referees[i].x = r[0]; App.editFrame.referees[i].y = r[1]; } });
    App.editFrame.edited = true;
    renderEditAnalysis();
    updateEditButtons();
  };
  const resetEditHist = () => { App.editHist = { stack: [snapFrame()], idx: 0 }; updateEditButtons(); };
  const pushEditHist = () => {
    if (!App.editHist) { resetEditHist(); return; }
    const h = App.editHist;
    h.stack = h.stack.slice(0, h.idx + 1);   // リドゥ枝を破棄
    h.stack.push(snapFrame());
    if (h.stack.length > 40) h.stack.shift(); else h.idx++;
    updateEditButtons();
  };
  const undoEdit = () => { const h = App.editHist; if (!h || h.idx <= 0) return; h.idx--; applySnap(h.stack[h.idx]); };
  const redoEdit = () => { const h = App.editHist; if (!h || h.idx >= h.stack.length - 1) return; h.idx++; applySnap(h.stack[h.idx]); };
  const updateEditButtons = () => {
    const h = App.editHist;
    const u = $("#editUndo"), r = $("#editRedo");
    if (u) u.disabled = !h || h.idx <= 0;
    if (r) r.disabled = !h || h.idx >= h.stack.length - 1;
  };

  // ---- 整列ツール（#133）: 選択選手のチームに対する幾何ヘルパ。結果は editFrame 位置＝editAnchors に落ちる ----
  const selTeamOutfield = () => {
    const d = editSelDesc();
    const team = d && d.kind === "player" ? d.team : (App.editSel && App.editSel.team) || teamOrder()[0];
    return App.editFrame.players.filter(p => p.onPitch && p.team === team && p.role !== "GK");
  };
  const mirrorTeam = () => {                      // 左右（幅方向 y）ミラー
    if (!App.editFrame) return;
    for (const p of selTeamOutfield()) p.y = -p.y;
    App.editFrame.edited = true; pushEditHist(); renderEditAnalysis();
  };
  const alignBackline = () => {                   // 最終ライン（自ゴール側の低位3人）を平均 x へ一直線
    if (!App.editFrame) return;
    const half = App.editFrame.half || 1;
    const ps = selTeamOutfield();
    if (ps.length < 3) return;
    const team = ps[0].team;
    const dir = (App.match.dir && App.match.dir[team]) ? App.match.dir[team][half === 1 ? "h1" : "h2"] : 1;
    const sorted = [...ps].sort((a, b) => dir * a.x - dir * b.x);   // 自ゴール側から昇順
    const back = sorted.slice(0, Math.min(4, sorted.length));
    const avg = back.reduce((s, p) => s + p.x, 0) / back.length;
    for (const p of back) p.x = avg;
    App.editFrame.edited = true; pushEditHist(); renderEditAnalysis();
  };
  const nudgeSel = (dx, dy) => {
    if (!App.editFrame || !App.editSel) return;
    App.editSel.x = clamp(App.editSel.x + dx, -52.5, 52.5);
    App.editSel.y = clamp(App.editSel.y + dy, -34, 34);
    App.editFrame.edited = true; pushEditHist(); renderEditAnalysis();
  };

  let editDragging = false, editDragMoved = false;
  glcv.addEventListener("pointerdown", (e) => {
    if (!App.editFrame) return;
    const g = renderer.groundAt(e.clientX, e.clientY);
    const hit = editNearest(g);
    if (hit) { App.editSel = hit; editDragging = true; editDragMoved = false; try { glcv.setPointerCapture(e.pointerId); } catch (_) {} }
    else { App.editSel = null; }   // 空タップで選択解除
    updateEditButtons();
  });
  glcv.addEventListener("pointermove", (e) => {
    if (!App.editFrame || !App.editSel || !editDragging) return;
    const g = renderer.groundAt(e.clientX, e.clientY);
    if (!g) return;
    App.editSel.x = g.x; App.editSel.y = g.y;
    App.editFrame.edited = true; editDragMoved = true;
  });
  glcv.addEventListener("pointerup", () => {
    if (editDragging && editDragMoved) { pushEditHist(); renderEditAnalysis(); }
    editDragging = false;   // 選択は保持（ナッジ/整列の対象）
  });
  if (urlq.get("edit") === "1") setTimeout(() => setEditMode(true), 60);   // ヘッドレス検証用
  const FIELD_MODES = [["particles", "粒子"], ["surface", "面"], ["off", "OFF"]];
  const cycleFieldMode = () => {
    const i = FIELD_MODES.findIndex(m => m[0] === App.options.fieldMode);
    const next = FIELD_MODES[(i + 1) % FIELD_MODES.length];
    App.options.fieldMode = next[0];
    $("#fieldModeLbl").textContent = next[1];
    $("#togField").classList.toggle("on", next[0] !== "off");
  };
  $("#togField").onclick = cycleFieldMode;
  // #134: 表示オプションの端末内保存（localStorage・送信なし）— 重い/演出系トグルを跨セッションで維持。
  const LS_OPT = "rpdx_opts_v1";
  const PERSIST_OPTS = ["kitNumbers", "goalReplay", "labels", "speedLabels", "psy", "trails"];
  const saveOpts = () => {
    try {
      const o = {}; for (const k of PERSIST_OPTS) o[k] = App.options[k];
      localStorage.setItem(LS_OPT, JSON.stringify(o));
    } catch { /* localStorage 不可でも無視 */ }
  };
  const loadOpts = () => {
    try {
      const o = JSON.parse(localStorage.getItem(LS_OPT) || "{}");
      for (const k of PERSIST_OPTS) if (typeof o[k] === "boolean") App.options[k] = o[k];
    } catch { /* ignore */ }
  };
  loadOpts();
  const bindTog = (id, key) => {
    const el = $(id); if (!el) return;
    el.classList.toggle("on", App.options[key]);   // 保存値を初期表示へ反映
    el.onclick = () => {
      App.options[key] = !App.options[key];
      el.classList.toggle("on", App.options[key]);
      saveOpts();
    };
  };
  bindTog("#togZones", "zones");
  bindTog("#togTrail", "trails");
  bindTog("#togLabel", "labels");
  bindTog("#togSpeed", "speedLabels");
  bindTog("#togPsy", "psy");
  bindTog("#togNum", "kitNumbers");
  bindTog("#togReplay", "goalReplay");
  // #152: 品質ティア表示＋手動オーバーライド（自動→シネマ→軽量→自動・端末内保存のみ）
  if (R.quality && $("#togTier")) {
    const TIER_JA = { cinematic: "シネマ", lightweight: "軽量" };
    const updTier = () => {
      const st = R.quality.state();
      $("#tierLbl").textContent = (st.source === "override" ? "" : "自動·") + (TIER_JA[st.tier] || st.tier) +
        (st.level > 0 ? "↓" + st.level : "");
      $("#togTier").classList.toggle("on", st.source === "override");
    };
    $("#togTier").onclick = () => {
      const st = R.quality.state();
      const next = st.source !== "override" ? "cinematic" : (st.tier === "cinematic" ? "lightweight" : "auto");
      R.quality.setOverride(next);
      try {
        if (next === "auto") localStorage.removeItem("rpdx_tier_v1");
        else localStorage.setItem("rpdx_tier_v1", next);
      } catch (_) { /* localStorage 不可でも動作 */ }
      updTier();
    };
    R.quality.onChange(updTier);
    updTier();
  }
  const setGK = (inc) => {
    App.options.includeGK = inc;
    $("#gk20").classList.toggle("on", !inc);
    $("#gk22").classList.toggle("on", inc);
    renderEditAnalysis();   // 編集中なら、「方向的解析」を、いまの人数で書き直す（#313）
    ensureCurveFor(E.actualScenario(App.match), { includeGK: inc }, () => {});
    if (isSim()) ensureCurveFor(App.scenario, { includeGK: inc }, () => {});
  };
  $("#gk20").onclick = () => setGK(false);
  $("#gk22").onclick = () => setGK(true);
  // 支配核モード（Issue #13: pace属性依存の分離 — 幾何のみ=全員一律σ）
  const setCore = (geom) => {
    if (D.isGeomOnly() === geom) return;
    D.setGeomOnly(geom);                  // danger内部キャッシュは自動クリア
    PSY.clearCaches();
    curveStore.clear();
    if (isSim()) { dropOutcome(App.scenario); renderOutcome(); }   // 前の計算のしかたの点と動きを、すぐ外す（#303）
    renderSuggestions(null);   // 前の計算のしかたで並べた「交代の提案」も消す
    resetUQ();   // 「モデル解説」の評価も、未実行に戻す（#305）
    renderEditAnalysis();   // 編集中なら、「方向的解析」を、いまの計算のしかたで書き直す（#313）
    $("#corePace").classList.toggle("on", !geom);
    $("#coreGeom").classList.toggle("on", geom);
    ensureCurveFor(E.actualScenario(App.match), { includeGK: false }, () => {
      ensureCurveFor(E.actualScenario(App.match), { includeGK: App.options.includeGK }, () => {});
      if (isSim()) resumeOutcome(App.scenario);
    });
    toast(geom ? "支配核: 半径だけ全員同じ（ほかの計算は能力値のまま）" : "支配核: pace反映（モデル推定属性）", "gold");
  };
  $("#corePace").onclick = () => setCore(false);
  $("#coreGeom").onclick = () => setCore(true);
  $("#toggleL").onclick = () => $("#dockL").classList.toggle("shown");
  $("#toggleR").onclick = () => $("#dockR").classList.toggle("shown");
  // #105: モバイルはビューバー/タイムラインを既定で畳み、⚙/📈 で開閉（ピッチ全体を基本に・下部は排他）
  $("#viewToggle") && ($("#viewToggle").onclick = () => {
    $("#viewbar").classList.toggle("open");
    $("#timelineWrap").classList.remove("open");
  });
  $("#tlToggle") && ($("#tlToggle").onclick = () => {
    const open = $("#timelineWrap").classList.toggle("open");
    $("#viewbar").classList.remove("open");
    if (open) fitTimeline();
  });

  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT" || e.target.tagName === "TEXTAREA") return;
    // #133: 編集モードのアンドゥ/リドゥ・ナッジ（矢印は時刻スクラブより優先）
    if (App.editFrame) {
      const z = (e.ctrlKey || e.metaKey) && e.code === "KeyZ";
      if (z && e.shiftKey) { e.preventDefault(); redoEdit(); return; }
      if (z) { e.preventDefault(); undoEdit(); return; }
      if (App.editSel && e.code.startsWith("Arrow")) {
        e.preventDefault();
        const s = e.shiftKey ? 1.0 : 0.5;     // Shift で 1m・既定 0.5m
        if (e.code === "ArrowLeft") nudgeSel(0, -s);
        else if (e.code === "ArrowRight") nudgeSel(0, s);
        else if (e.code === "ArrowUp") nudgeSel(s, 0);
        else if (e.code === "ArrowDown") nudgeSel(-s, 0);
        return;
      }
    }
    if (e.code === "Space") { e.preventDefault(); togglePlay(); }
    else if (e.code === "ArrowRight") seek(App.t + 15);
    else if (e.code === "ArrowLeft") seek(App.t - 15);
    else if (e.code === "KeyH") cycleFieldMode();
    else if (e.code === "KeyZ") $("#togZones").click();
    else if (e.code === "KeyT") $("#togTrail").click();
    else if (e.code === "KeyL") $("#togLabel").click();
    else if (e.code === "KeyV") $("#togSpeed").click();
    else if (e.code === "KeyP") $("#togPsy").click();
    else if (e.code === "KeyG") setGK(!App.options.includeGK);
    else if (e.code.startsWith("Digit")) {
      const i = +e.code.slice(5) - 1;
      const cams = document.querySelectorAll("#viewbar .cam");
      if (cams[i]) cams[i].click();
    } else if (e.key === "Escape" && pkState.mode) { pkOpen(false); e.preventDefault(); }
    else if (e.key === "?") document.body.classList.toggle("showkeys");
  });

  /* ------------------------------ メインループ ------------------------------ */
  let lastNow = performance.now(), lastHUD = 0, lastRosterMin = -1;
  const maxFrames = +(urlq.get("shotframes") || 0) || Infinity; // ヘッドレス検証用
  const govOn = !!R.quality && maxFrames === Infinity && urlq.get("gov") !== "0";  // #152
  let frameCount = 0, curveReadyAt = -1;
  const loop = (nowReal) => {
    if (fitDue) { fitDue = false; fit(); }   // #297: 絵の場所の大きさが替わっていたら、描く前に 1 回だけ合わせる
    // #153: ショットモード（shotframes指定時）は合成クロック＝フレーム番号×16.6ms。
    // ドライバや実行環境のタイミングに依らずフレーム列が決定論になる
    // （ゲイト位相・カメラ慣性・パルス位相・HUD更新タイミングまで同一）。
    const now = maxFrames !== Infinity ? frameCount * (1000 / 60) : nowReal;
    if (maxFrames !== Infinity && frameCount === 0) lastNow = now - 1000 / 60;
    const rawMs = now - lastNow;                       // #152: 未クランプのフレーム所要（守衛の標本）
    const dt = Math.min(rawMs / 1000, 0.1);
    lastNow = now;
    // 正準曲線の準備完了を検知したら即HUD更新（ヘッドレスでPSY/曲線が確実に載る）
    if (curveReadyAt < 0 && curveStore.has(curveKeyOf(E.actualScenario(App.match), { includeGK: false }))) {
      curveReadyAt = frameCount;
      lastHUD = 0;
    }
    liveTick();                                        // #180 ライブ中は壁時計が時刻を決める
    const range = E.playedRange(App.match);
    const t0 = App.t;
    if (App.playing) {
      App.t = Math.min(App.t + dt * App.speed, range.t1);
      if (App.t >= range.t1) setPlaying(false);
      checkCrossings(t0, App.t);
      // #134: リプレイ終了 → 元の時刻・速度・カメラへ復帰
      if (App.replay && App.t >= App.replay.endT) endGoalReplay();
    } else if (App.replay) {
      endGoalReplay();   // 停止したらリプレイも解除
    }

    const sc = activeScenario();
    const state = App.editFrame || E.stateAt(App.match, sc, App.t);

    // HUD 更新（8Hz）
    if (now - lastHUD > 125) {
      lastHUD = now;
      const ix = D.indexSmooth(App.match, sc, App.t, { includeGK: App.options.includeGK });
      App.lastIx = ix;
      if (App.options.fieldMode !== "off") App.lastField = D.fieldAt(App.match, state, { includeGK: App.options.includeGK });
      if (App.options.zones) App.lastZone = D.zoneField(App.match, state);
      updateDashboard(ix);
      const [a, b] = teamOrder();
      $("#scoreA").textContent = state.score[a];
      $("#scoreB").textContent = state.score[b];
      $("#clock").textContent = state.clock.disp;
      // ピリオド表記は clock.half（1..4）を使う。state.half は方向用に延長を1/2へ写像するため表示に使わない（#141）
      $("#halfLbl").textContent = ["", "前半", "後半", "延長前半", "延長後半"][state.clock.half] || "後半";
      // 累積支配率（ポゼッション・チェーン）
      const poss = E.possessionStats(App.match, sc, App.t);
      const pa = Math.round((poss[a] || 0.5) * 100);
      putStyle($("#possA"), "width", cssNum(pa, "%"), "possa");
      $("#possAv").textContent = pa;
      $("#possBv").textContent = 100 - pa;
      // 現在の保持者（リスタート中は種別を明示）
      const cr = state.carrier;
      const RESTART_JA = { throwin: "スローイン", corner: "コーナーキック", goalkick: "ゴールキック", kickoff: "キックオフ" };
      if (cr && cr.restart && App.t <= cr.tf + cr.rdelay + 0.5) {
        const p = App.match.teams[cr.team].squad.find(q => q.no === cr.no);
        $("#carrierChip").textContent = `${RESTART_JA[cr.restart]} — ${App.match.teams[cr.team].name} ${cr.no} ${p?.label ?? ""}`;
      } else if (cr && cr.mode === "hold") {
        const p = App.match.teams[cr.team].squad.find(q => q.no === cr.no);
        $("#carrierChip").textContent = `保持 ${App.match.teams[cr.team].name} ${cr.no} ${p?.label ?? ""}`;
      } else if (cr && cr.mode === "flight") {
        $("#carrierChip").textContent = cr.restart ? `${RESTART_JA[cr.restart]}へ` : "パス進行中";
      } else {
        $("#carrierChip").textContent = "";
      }
      updateInspector();
      const min = Math.floor(App.t / 30);
      if (min !== lastRosterMin) { lastRosterMin = min; buildRoster(); }

      // PSY（正準曲線キャッシュ後のみ — 決定論・読み取り専用）
      if (App.options.psy && psyReady()) {
        App.lastPsy = PSY.teamAt(App.match, sc, App.t);
        updatePsyPanel(App.lastPsy);
      }
      // 保持者の意思決定負荷（#9 — 幾何のみ・非予測）
      const dd = App.options.psy ? PSY.decisionAt(App.match, sc, App.t, state) : null;
      if (dd) {
        const p = App.match.teams[dd.team].squad.find(q => q.no === dd.no);
        putMarkup($("#psyDD"), markup`保持者の意思決定負荷（推定）: <b style="color:${seriesCss(dd.team, true)}">${Math.round(dd.dd)}</b> — ${p?.label ?? dd.no} · 開通レーン${dd.options} · 最近接${dd.presserDist.toFixed(1)}m`, "psydd");
      } else {
        $("#psyDD").textContent = "";
      }
      // タックル/接触（#22 — 描画のスタンブル演出が消費）
      App.tackle = DUEL.tackleAt(App.match, sc, App.t);
      // 保持シーケンス蓄積（#14）
      if (psyReady()) {
        const sq = D.seqAccumAt(App.match, sc, App.t, { includeGK: false });
        putMarkup($("#seqInfo"), sq
          ? markup`保持シーケンス: <b style="color:${seriesCss(sq.team, true)}">${App.match.teams[sq.team].name}</b> ${sq.passes}本目 · <span class="num">${E.clockAt(App.match, sq.t0).disp}</span>開始 · 危険度蓄積 <b class="num">${sq.accum.toFixed(1)}</b> pt·分`
          : EMPTY, "seqinfo");
      }
      // 選手速度（8Hzで値を更新・描画は毎フレームの位置に追従）
      App.speedMap.clear(); App.sprintSet.clear();
      if (App.options.speedLabels) {
        for (const p of state.players) {
          if (!p.onPitch || p.entering) continue;      // 入場走り込み中は対象外
          const v = E.speedKmh(App.match, sc, p.team, p.no, App.t);
          const key = p.team + ":" + p.no;
          App.speedMap.set(key, v);
          // ヒステリシス（無状態・決定論）: 現在≥20 かつ 0.8秒前≥17 で疾走
          // （第2サンプルは疾走候補のみ計算 — 不要な位置評価を95%削減）
          if (v >= 20 && E.speedKmh(App.match, sc, p.team, p.no, App.t - 0.8) >= 17) {
            App.sprintSet.add(key);
          }
        }
      }
      // 危険ホットゾーン矩形（WARNING以上のチームの脅威極大セル）
      App.hotZone = null;
      if (App.lastField && App.lastIx) {
        const f = App.lastField;
        let team = null, total = 0;
        for (const k of teamOrder()) {
          const v = App.lastIx[k].total;
          if (v >= D.WARN_AT && v > total) { total = v; team = k; }
        }
        if (team) {
          const sign = team === f.plus ? 1 : -1;
          let best = -1, bi = 0;
          for (let i = 0; i < f.grid.length; i++) {
            const v = f.grid[i] * sign;
            if (v > best) { best = v; bi = i; }
          }
          if (best > 0.02) {
            const ci = bi % f.nx, cj = (bi / f.nx) | 0;
            App.hotZone = {
              x: -52.5 + ((ci + 0.5) / f.nx) * 105,
              y: -34 + ((cj + 0.5) / f.ny) * 68,
              w: (105 / f.nx) * 3.4, h: (68 / f.ny) * 3.4,
              color: hex2rgb(seriesColor(team, true)),
              alpha: 0.16 + 0.3 * clamp((total - D.WARN_AT) / (100 - D.WARN_AT)),
            };
          }
        }
      }
    }

    // 3D シーン
    const contribMap = new Map();
    if (App.lastIx) {
      for (const k of teamOrder()) for (const c of App.lastIx[k].contrib) contribMap.set(k + c.no, c.val);
    }
    let ballTrail = null, playerTrail = null;
    if (App.options.trails) {
      // 軌跡は0.42s/0.62s格子に量子化してメモ化 — 毎フレームの純関数再評価を排除
      const sk = E.cacheKey(App.match, sc);
      if (trailCache.size > 30000) trailCache.clear();
      ballTrail = [];
      for (let i = 16; i >= 1; i--) {
        const q = Math.max(0, Math.round((App.t - i * 0.42) / 0.42));
        const key = "b|" + sk + "|" + q;
        let pt = trailCache.get(key);
        if (!pt) { pt = E.ballAt(App.match, sc, q * 0.42); trailCache.set(key, pt); }
        ballTrail.push(pt);
      }
      if (App.selected) {
        const pr = E.presenceOf(App.match, sc, App.selected.team, App.selected.no);
        if (pr && App.t > pr.from && App.t <= pr.to) {
          playerTrail = [];
          for (let i = 22; i >= 1; i--) {
            const q = Math.round(Math.max(pr.from + 0.1, App.t - i * 0.62) / 0.62);
            const key = "p|" + sk + "|" + App.selected.team + App.selected.no + "|" + q;
            let pt = trailCache.get(key);
            if (!pt) {
              pt = E.stateFrozenPos(App.match, sc, App.selected.team, App.selected.no,
                Math.max(pr.from + 0.1, q * 0.62));
              trailCache.set(key, pt);
            }
            playerTrail.push(pt);
          }
          const col = seriesColor(App.selected.team, true);
          const v = parseInt(col.slice(1), 16);
          playerTrail.color = [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
        }
      }
    }
    // 速度ラベル（値は8Hz更新・位置は現フレームの選手に追従）
    let speedLabels = null;
    if (App.options.speedLabels && App.speedMap.size) {
      speedLabels = [];
      const selKey = App.selected ? App.selected.team + ":" + App.selected.no : null;
      for (const p of state.players) {
        if (!p.onPitch) continue;
        const key = p.team + ":" + p.no;
        const isSel = key === selKey;
        if (!isSel && !App.sprintSet.has(key)) continue;
        speedLabels.push({
          x: p.x, y: p.y, team: p.team, no: p.no,
          kmh: Math.round(App.speedMap.get(key) || 0),
          name: p.name, withName: isSel, sel: isSel,
        });
      }
      speedLabels.sort((a, b) => (b.sel - a.sel) || (b.kmh - a.kmh));
      speedLabels = speedLabels.slice(0, 5);
    }
    // PSY オーラ（選択選手の覚醒状態を色相で — 低:青 / 至適:金 / 過覚醒:赤）
    let psyAura = null;
    if (App.options.psy && App.selected && App.lastPsySel && App.lastPsySel.on) {
      const p = state.players.find(q => q.onPitch && q.team === App.selected.team && q.no === App.selected.no);
      if (p) {
        const ar = App.lastPsySel.ar;
        const cLow = [0.31, 0.49, 1], cOpt = [0.91, 0.8, 0.59], cHi = [1, 0.35, 0.28];
        const u = clamp((ar - 30) / 45);
        const v = clamp((ar - 72) / 22);
        const col = [
          cLow[0] + (cOpt[0] - cLow[0]) * u + (cHi[0] - cOpt[0]) * v,
          cLow[1] + (cOpt[1] - cLow[1]) * u + (cHi[1] - cOpt[1]) * v,
          cLow[2] + (cOpt[2] - cLow[2]) * u + (cHi[2] - cOpt[2]) * v,
        ];
        psyAura = { x: p.x, y: p.y, color: col, k: ar / 100, mf: App.lastPsySel.mf / 100 };
      }
    }
    // パスライン（フライト中: 出し手→受け手の点線・カットは赤系 — sample解析映像準拠）
    let passLine = null;
    const crF = state.carrier;
    if (crF && crF.mode === "flight" && crF.from) {
      const a = state.players.find(p => p.onPitch && p.team === crF.from.team && p.no === crF.from.no);
      const b = state.players.find(p => p.onPitch && p.team === crF.team && p.no === crF.no);
      if (a && b) passLine = { x1: a.x, y1: a.y, x2: b.x, y2: b.y, u: crF.u, cut: crF.from.team !== crF.team };
    }
    // 接触・シールド演出（描画のみ — データ不変）
    let tackleFx = null;
    if (App.tackle) {
      const u = 1 - (App.t - App.tackle.t0) / 1.3;
      if (u > 0 && u <= 1) tackleFx = { loserKey: App.tackle.loser.team + ":" + App.tackle.loser.no, u };
    }
    let shieldFx = null;
    const sh = DUEL.shieldAt(state);
    if (sh) {
      const pr = state.players.find(q => q.onPitch && q.team === sh.presser.team && q.no === sh.presser.no);
      if (pr) shieldFx = { holderKey: sh.holder.team + ":" + sh.holder.no, px: pr.x, pz: -pr.y };
    }
    // 空中戦（コーナークロス）— 勝者/敗者のジャンプ・ヘッド演出（描画のみ）
    let aerialFx = null;
    const aer = DUEL.aerialAt(state);
    if (aer) {
      aerialFx = {
        winnerKey: aer.winner.team + ":" + aer.winner.no,
        loserKey: aer.loser.team + ":" + aer.loser.no,
        jumpH: Math.sin(Math.PI * (1 - aer.u)),   // 踏切→頂点→着地の弧
      };
    }
    renderer.frame(now / 1000, dt, {
      // #179: 人型の歩容は「試合時間で何 m 進んだか」で決まる。壁時計の dt を渡すと
      // 再生倍率のぶんだけ速度入力が水増しされ、×12 では常に全力疾走のまま脚だけ追いつかない
      // （＝滑る）。カメラの慣性は壁時計のままでよいので、別の値として渡す。
      dtMatch: App.t - t0,
      state,
      field: App.options.fieldMode !== "off" ? App.lastField : null,
      zone: App.options.zones ? App.lastZone : null,
      zoneView: App.zoneView,
      options: App.options,
      selected: App.selected,
      hover: App.hover,
      pkField: pkFieldOf(),                                // #190: PK コースの記録本数
      editMode: !!App.editFrame, editSel: editSelDesc(),   // #133: 掴み対象のハイライト・ボールアフォーダンス
      contribMap, ballTrail, playerTrail,
      speedLabels, psyAura,
      hotZone: App.hotZone,
      tackle: tackleFx, shield: shieldFx, passLine, aerial: aerialFx,
    });
    drawTimeline();
    // #152: 滑らかさ守衛 — ヘッドレス検証（shotframes）と ?gov=0 では凍結（決定論スクショ保護）
    if (govOn) R.quality.tick(rawMs, now / 1000);
    if (++frameCount < maxFrames) requestAnimationFrame(loop);
    else if (maxFrames !== Infinity) globalThis.__RPDX_SHOT_DONE = frameCount;   // #153: 視覚回帰の描画完了シグナル
  };
  // ヘッドレス（shotframes指定時）: 正準曲線の完了を待ってから描画開始
  // — 仮想時間を計算に集中させ、全フレームにPSY/曲線が確実に載る
  // #153: 開始直前にカメラをプリセットへ即時スナップ（起動中の実時間で進んだ追従イージングを
  // 破棄し、以後の仮想時間フレーム列を決定論化する）
  const startLoop = () => {
    if (maxFrames !== Infinity && renderer) renderer.setPreset(App.camPreset || "broadcast", true);
    bindLive();                                        // #180 ライブ実況の操作を繋ぐ
    if (urlq.get("live") === "1") liveEnter();         // ?live=1 で直接ライブへ（検証・ブックマーク用）
    requestAnimationFrame(loop);
  };
  const startWhenReady = () => {
    if (maxFrames === Infinity) { startLoop(); return; }
    const ready = () => curveStore.has(curveKeyOf(E.actualScenario(App.match), { includeGK: false }));
    const wait = () => (ready() ? startLoop() : setTimeout(wait, 40));
    wait();
  };

  /* boot */
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
