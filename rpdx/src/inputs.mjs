/* =========================================================================
   RPDX.inputs — 外から来るデータの形の確認（SEC-01）
   ---------------------------------------------------------------------------
   試合定義・バンドル・シナリオ・ライブの記録・PK 戦の文書は、URL・ファイル・端末内の保存・
   貼り付けから入ってくる。ここは「通すか断るか」だけを決める純粋な関数の集まり。
   - 値は書き換えない（空白の除去・正規化・大文字化・切り詰めはしない。選手の種と試合 ID が変わるため）。
   - エンジンは呼ばない（エンジンの控えは、試合の番号・ID・世界の番号で引く（E.cacheKey）。差し替えの前に呼ぶと古い値を返す）。
     陣形・種類の一覧だけは、呼ばれた時点で formations / subs / opponent から読み、
     その一覧が自分で持っている名前かを確かめる（Object.hasOwn）。
   - 知らない項目は通す（読み飛ばす）。画面に出るときは出口で無害化される。
   - 返り値は { ok, errors }。errors は画面に出せる短い日本語。
   エンジンの 5 つの入口（generic.createMatch・scenlib.parse・scenlib.parseBundle・
   live.fromObj・scenlib.parseShootout）が必ずここを通す。
   ========================================================================= */
(() => {
  const R = (globalThis.RPDX ??= {});

  const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  // 制御文字（タブ・改行・復帰は通す）
  const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/;
  const cps = (s) => { let n = 0; for (const _ of s) n++; return n; };      // コードポイントで数える
  const NAME_MAX = 100, FREE_MAX = 500, MIN_MAX = 20;
  const PHASES_MAX = 200;                                        // 1 チームの陣形の数（始めの陣形を含む。#314）
  const HEX6 = /^#[0-9A-Fa-f]{6}$/;
  const CODE = /^[\p{L}\p{N}]{1,6}$/u;
  const EV_TYPES = new Set(["kickoff", "halftime", "fulltime", "goal", "shot", "corner", "yellow", "red",
    "save", "foul", "penalty", "throwin", "goalkick", "sub"]);
  const BREAK_TYPES = new Set(["halftime", "fulltime"]);       // 区切りの出来事はチームを持たない
  const POS = new Set(["GK", "DF", "MF", "FW"]);
  const PK_SIDE = new Set(["L", "C", "R"]), PK_GK = new Set(["L", "C", "R", "S"]);
  const PERIODS = new Set(["h1", "h2", "h3", "h4"]);
  const OUTAGE_KINDS = new Set(["red-card", "injury-no-sub"]);
  const ATTR_KEYS = ["pac", "sta", "def", "att", "tec", "aer"];
  const PK_CELLS = 9;
  const MAX_SHOWN = 8;                                           // 画面に出す件数（残りは件数だけ）

  // 項目の場所の表示。外から来たキーは、短い文字と数字のときだけそのまま見せる。
  const seg = (k) => (typeof k === "number" ? `[${k}]`
    : (typeof k === "string" && /^[\p{L}\p{N}_-]{1,16}$/u.test(k) ? `.${k}` : ".…"));
  const at = (p, k) => (p ? p + seg(k) : seg(k).replace(/^\./, ""));

  const mk = () => {
    const errors = [];
    const e = (p, msg) => errors.push(`${p || "全体"}: ${msg}`);

    /* ---- 値の規則 ---- */
    const color = (p, v) => {                                     // 無しは既定値
      if (v == null) return;
      if (typeof v !== "string" || !HEX6.test(v)) e(p, "色は # と 16 進 6 桁で書いてください");
    };
    const code = (p, v) => {
      if (typeof v !== "string" || !CODE.test(v)) return e(p, "チームの記号は文字か数字の 1〜6 文字です");
      if (v === "BOTH") e(p, "チームの記号に BOTH は使えません");
    };
    const no = (p, v, nullable) => {
      if (v == null && nullable) return;
      if (!(Number.isInteger(v) && v >= 1 && v <= 99)) e(p, "背番号は 1〜99 の整数です");
    };
    const fin = (p, v) => {                                       // 無しを許す
      if (v == null) return;
      if (typeof v !== "number" || !Number.isFinite(v)) e(p, "数ではありません");
    };
    // 時刻と数の欄は有限の数か null（null は計算で 0 になり、以前から読めていた）＝ fin。
    // 欄が無いと計算で数でなくなり、位置・危険度・PSY が NaN になるか落ちる所は、欄も要る＝ need
    const need = (p, o, k) => { if (!Object.hasOwn(o, k)) e(at(p, k), "ありません"); else fin(at(p, k), o[k]); };
    const needAt = (p, arr, i) => { if (i >= arr.length) e(at(p, i), "ありません"); else fin(at(p, i), arr[i]); };
    // 画面にそのまま描く位置（編集フレーム）。null も不可
    const coord = (p, v) => { if (typeof v !== "number" || !Number.isFinite(v)) e(p, "数ではありません"); };
    const text = (p, v, max) => {                                 // 無しを許す。空文字は通す
      if (v == null) return;
      if (typeof v !== "string") return e(p, "文字列ではありません");
      if (CTRL.test(v)) e(p, "使えない制御文字が入っています");
      if (cps(v) > max) e(p, `${max} 文字を超えています`);
    };
    const seed = (p, v) => {                                      // 長さの上限は置かない
      if (v == null) return;
      if (typeof v !== "string") return e(p, "文字列ではありません");
      if (CTRL.test(v)) e(p, "使えない制御文字が入っています");
    };
    const oneOf = (p, v, set, nullable) => {
      if (v == null && nullable) return;
      if (!(typeof v === "string" && set.has(v))) e(p, "決まった値ではありません");
    };
    // 陣形は、陣形の一覧が自分で持っている名前か（一覧が無ければ例外になり、下の run が断る）
    const shape = (p, v, nullable) => {
      if (v == null && nullable) return;
      if (!(typeof v === "string" && Object.hasOwn(R.formations.SHAPES, v))) e(p, "決まった値ではありません");
    };
    const list = (p, v, required) => {                            // 配列（無しは空として扱う）
      if (v == null) { if (required) e(p, "ありません"); return []; }
      if (!Array.isArray(v)) { e(p, "配列ではありません"); return []; }
      return v;
    };
    const box = (p, v) => {                                       // 配列ではない普通のオブジェクト
      if (v == null) return null;
      if (!isObj(v)) { e(p, "オブジェクトではありません"); return null; }
      return v;
    };
    // チームで引く入れ物: キーはチームの記号の形
    const teamBox = (p, v, each) => {
      const o = box(p, v);
      if (o) for (const k of Object.keys(o)) { code(at(p, k), k); each(at(p, k), o[k]); }
    };

    /* ---- 試合定義（generic.createMatch の cfg） ---- */
    const player = (p, q) => {
      if (!isObj(q)) return e(p, "オブジェクトではありません");
      no(at(p, "no"), q.no);
      oneOf(at(p, "pos"), q.pos, POS, true);
      for (const k of ["name", "ja", "label", "club"]) text(at(p, k), q[k], NAME_MAX);
      // 表示名は ja、無ければ name から作る（どちらも無いと試合の作成で落ちる）
      if (typeof (q.ja || q.name) !== "string") e(at(p, "name"), "name か ja が要ります");
      if (isObj(q.attrs)) for (const k of ATTR_KEYS) fin(at(at(p, "attrs"), k), q.attrs[k]);
    };
    const team = (p, T) => {
      if (!isObj(T)) return e(p, "チームがありません");
      code(at(p, "code"), T.code);
      for (const k of ["name", "nameEn", "coach"]) text(at(p, k), T[k], NAME_MAX);
      shape(at(p, "formation"), T.formation, true);
      color(at(p, "color"), T.color); color(at(p, "colorDeep"), T.colorDeep);
      const kit = box(at(p, "kit"), T.kit);
      if (kit) for (const k of ["shirt", "shorts", "number", "gk", "gkNumber"]) color(at(at(p, "kit"), k), kit[k]);
      list(at(p, "captainOrder"), T.captainOrder).forEach((n, i) => no(at(at(p, "captainOrder"), i), n));
      const squad = list(at(p, "squad"), T.squad, true);
      squad.forEach((q, i) => player(at(at(p, "squad"), i), q));
      // 陣形（無ければ既定の 442。試合の作成と同じ）の枠が、すべて埋まること。
      // 欠けた枠は、試合情報の XI の表と試合の作成で落ちる（以前から）。
      const f = T.formation || "442";
      const slots = typeof f === "string" && Object.hasOwn(R.formations.SHAPES, f) ? R.formations.SHAPES[f] : [];
      const xi = box(at(p, "xi"), T.xi);
      if (xi) {
        // XI を書くときは、枠をすべて持ち、背番号は名簿にいる選手であること
        const q = at(p, "xi");
        for (const k of Object.keys(xi)) no(at(q, k), xi[k]);
        const nos = new Set(squad.map((x) => isObj(x) ? x.no : undefined));
        for (const sl of slots) {
          if (!Object.hasOwn(xi, sl.id)) e(at(q, sl.id), "陣形の枠がありません");
          else if (!nos.has(xi[sl.id])) e(at(q, sl.id), "名簿にいない背番号です");
        }
      } else if (T.xi == null && slots.length) {
        // XI を書かないときは、試合の作成が名簿から選ぶ（GK の枠は pos が GK の選手、ほかの枠はそれ以外の選手）。
        // 選びきれる人数がいること。エンジンは呼ばず、名簿と陣形の枠を数えるだけ
        const players = squad.filter(isObj);
        const gk = players.filter((x) => x.pos === "GK").length;
        const gkSlots = slots.filter((sl) => sl.role === "GK").length;
        if (gk < gkSlots) e(at(p, "squad"), `GK（pos が GK）の選手が ${gkSlots} 人以上要ります（XI を書かないとき）`);
        if (players.length - gk < slots.length - gkSlots) e(at(p, "squad"), `GK 以外の選手が ${slots.length - gkSlots} 人以上要ります（XI を書かないとき）`);
      }
    };
    const event = (p, ev) => {
      if (!isObj(ev)) return e(p, "オブジェクトではありません");
      // 時刻の欄はすべての種類で要る（欠けると、得点・シュート・コーナー・PK は世界の計算が落ち、
      // ほかの種類も記録の時計の表示が数でなくなる。以前から）
      need(p, ev, "t");
      oneOf(at(p, "type"), ev.type, EV_TYPES);
      if (ev.team == null) { if (!BREAK_TYPES.has(ev.type)) e(at(p, "team"), "チームがありません"); }
      else code(at(p, "team"), ev.team);                          // いまのチームにあるかは問わない
      no(at(p, "no"), ev.no, true); no(at(p, "assist"), ev.assist, true);
      text(at(p, "label"), ev.label, FREE_MAX); text(at(p, "detail"), ev.detail, FREE_MAX);
      text(at(p, "min"), ev.min, MIN_MAX);
      if (ev.type === "penalty") pkFields(p, ev, true);
    };
    const pkFields = (p, r, inMatch) => {
      no(at(p, "kicker"), r.kicker, true); no(at(p, "gk"), r.gk, true);
      // 助走側・GK の動きは「見ていない」を空で残す（null も空文字も通す）
      if (r.approach !== "") oneOf(at(p, "approach"), r.approach, PK_SIDE, true);
      if (r.gkMove !== "") oneOf(at(p, "gkMove"), r.gkMove, PK_GK, true);
      if (!(r.cell == null && inMatch) && !(Number.isInteger(r.cell) && r.cell >= 0 && r.cell < PK_CELLS))
        e(at(p, "cell"), "コースの升目は 0〜8 です");
      for (const k of ["approachAt", "gkMoveAt", "kickAt"]) fin(at(p, k), r[k]);   // 入力の時刻（無しを許す）
    };
    const pkRecord = (p, r, scoredRequired) => {                  // PK 戦の 1 本
      if (!isObj(r)) return e(p, "オブジェクトではありません");
      if (r.team == null) e(at(p, "team"), "チームがありません"); else code(at(p, "team"), r.team);
      pkFields(p, r, false);
      if (r.scored == null ? scoredRequired : typeof r.scored !== "boolean") e(at(p, "scored"), "成否は true か false です");
    };
    const cfg = (p, c) => {
      if (!isObj(c)) return e(p, "試合定義がありません");
      seed(at(p, "seed"), c.seed);
      for (const k of ["competition", "stage", "venue", "referee", "date"]) text(at(p, k), c[k], FREE_MAX);
      for (const k of ["added1", "added2", "added3", "added4", "attendance"]) fin(at(p, k), c[k]);
      team(at(p, "home"), c.home); team(at(p, "away"), c.away);
      if (isObj(c.home) && isObj(c.away) && typeof c.home.code === "string" && c.home.code === c.away.code)
        e(p, "両チームの記号が同じです");
      list(at(p, "events"), c.events).forEach((ev, i) => event(at(at(p, "events"), i), ev));
      // マッチパックの欄（ボール・選手の目印、ポゼッションの波形）。書く側は出さないが、試合の作成は読む
      // 項目はオブジェクト（null は読み込みで落ちる）。ボールの目印は t・x・y の欄も要る（欠けると位置が NaN）。
      // 選手の目印は欠けても読めていたので、数の形だけを見る
      const anchors = (k, f) => list(at(p, k), c[k]).forEach((a, i) => {
        const q = at(at(p, k), i);
        if (!isObj(a)) return e(q, "オブジェクトではありません");
        f(q, a);
      });
      anchors("ballAnchors", (q, a) => { for (const n of ["t", "x", "y"]) need(q, a, n); fin(at(q, "hold"), a.hold); });
      anchors("playerAnchors", (q, a) => { for (const n of ["t", "x", "y", "sigma", "sigmaL", "sigmaR"]) fin(at(q, n), a[n]); });
      const kp = list(at(p, "possessionKP"), c.possessionKP);
      if (Array.isArray(c.possessionKP) && !kp.length) e(at(p, "possessionKP"), "ありません");
      kp.forEach((x, i) => {
        const q = at(at(p, "possessionKP"), i);
        if (!Array.isArray(x)) return e(q, "配列ではありません");
        needAt(q, x, 0); needAt(q, x, 1);
      });
      list(at(p, "stats"), c.stats).forEach((row, i) => {
        const q = at(at(p, "stats"), i);
        if (!isObj(row)) return e(q, "オブジェクトではありません");
        for (const k of Object.keys(row)) {
          const v = row[k];
          if (typeof v === "number") fin(at(q, k), v); else text(at(q, k), v, FREE_MAX);   // 有限の数か自由文
        }
      });
    };

    /* ---- シナリオの上書き（バンドルの overrides と ?scenario= で共通） ---- */
    const lineup = (p, v) => teamBox(p, v, (q, x) => {
      if (!isObj(x)) return e(q, "オブジェクトではありません");
      // 陣形の区切りは 1 つ以上（空の並びは検証で落ちる。以前から）
      const phases = list(at(q, "phases"), x.phases, true);
      if (Array.isArray(x.phases) && !x.phases.length) e(at(q, "phases"), "ありません");
      // 多すぎる物は、中身を 1 つずつ見る前に断る（#314）
      if (phases.length > PHASES_MAX) return e(at(q, "phases"), `陣形の数が多すぎます（${phases.length} 個。1 チーム ${PHASES_MAX} 個まで）`);
      phases.forEach((ph, i) => {
        const r = at(at(q, "phases"), i);
        if (!isObj(ph)) return e(r, "オブジェクトではありません");
        fin(at(r, "from"), ph.from);
        shape(at(r, "shape"), ph.shape);
        const a = box(at(r, "assign"), ph.assign);
        if (!a) return e(at(r, "assign"), "ありません");
        for (const k of Object.keys(a)) no(at(at(r, "assign"), k), a[k]);
      });
    });
    // 配置の微調整: チームと枠の中身はオブジェクトで、dx と dy の欄が両方要る（null の入れ物や欠けた欄は
    // 位置の計算で落ちる。以前から）。dx・dy の値の null は 0 として読めていたので通す
    const tweaks = (p, v) => teamBox(p, v, (q, x) => {
      if (!isObj(x)) return e(q, "オブジェクトではありません");
      for (const k of Object.keys(x)) {
        const r = at(q, k), tw = x[k];
        if (!isObj(tw)) { e(r, "オブジェクトではありません"); continue; }
        for (const d of ["dx", "dy"]) {
          if (!Object.hasOwn(tw, d)) e(at(r, d), "ありません");
          fin(at(r, d), tw[d]);
        }
      }
    });
    const opponentHt = (p, v) => {
      const o = box(p, v);
      if (!o) return;
      if (o.team != null) code(at(p, "team"), o.team);
      for (const k of ["staff", "stages", "toolShare", "fieldShare"]) fin(at(p, k), o[k]);   // 数の欄（無しを許す）
      // 体制の型は、知らない名前なら計算側が既定に落とす（画面には出ない）ので、文字列であることだけを見る
      text(at(p, "archetype"), o.archetype, FREE_MAX);
    };
    const subPair = (p, out, inn) => { no(at(p, "out"), out); no(at(p, "in"), inn); };

    /* ---- ライブの記録（live.toObj の形） ---- */
    const live = (p, o) => {
      if (!isObj(o)) return e(p, "ライブの記録ではありません");
      cfg(at(p, "cfg"), o.cfg);
      fin(at(p, "savedAt"), o.savedAt);              // 復元のとき、保存時点の試合時刻を求めるのに使う
      list(at(p, "clock"), o.clock).forEach((c, i) => {
        const q = at(at(p, "clock"), i);
        if (!isObj(c)) return e(q, "オブジェクトではありません");
        need(q, c, "wall"); need(q, c, "t"); fin(at(q, "rate"), c.rate);
        oneOf(at(q, "p"), c.p, PERIODS, true);
        // #222 「時計合わせで付けた開始の印」の目印。無いか true（無いときは「開始」のボタンで付けた印と読む）
        if (c.synced != null && c.synced !== true) e(at(q, "synced"), "true ではありません");
      });
      // #222 ピリオドの印 p は、ライブの出来事と交代だけで見る（試合定義の中の出来事の p は、前のとおり読み飛ばす）
      list(at(p, "events"), o.events).forEach((ev, i) => {
        const q = at(at(p, "events"), i);
        event(q, ev);
        if (isObj(ev)) oneOf(at(q, "p"), ev.p, PERIODS, true);
      });
      list(at(p, "subs"), o.subs).forEach((s, i) => {
        const q = at(at(p, "subs"), i);
        if (!isObj(s)) return e(q, "オブジェクトではありません");
        fin(at(q, "t"), s.t);
        if (s.team == null) e(at(q, "team"), "チームがありません"); else code(at(q, "team"), s.team);
        subPair(q, s.out, s.in);
        oneOf(at(q, "p"), s.p, PERIODS, true);
        // 区切りで入れた交代の印。無いか true
        if (s.brk != null && s.brk !== true) e(at(q, "brk"), "true ではありません");
      });
      list(at(p, "pk"), o.pk).forEach((r, i) => pkRecord(at(at(p, "pk"), i), r, false));
      teamBox(at(p, "pkOrder"), o.pkOrder, (q, arr) => list(q, arr, true).forEach((n, i) => no(at(q, i), n)));
    };

    /* ---- バンドル（scenlib.serializeBundle の形） ---- */
    const bundle = (o) => {
      if (!isObj(o)) return e("", "オブジェクトではありません");
      text("label", o.label, FREE_MAX);
      seed("match", o.match);                                     // 試合 ID（種を含むので長さの上限は置かない）
      if (o.customMatch != null) cfg("customMatch", o.customMatch);
      const ov = box("overrides", o.overrides);
      if (ov) {
        teamBox("overrides.subs", ov.subs, (q, arr) => list(q, arr).forEach((s, i) => {
          const r = at(q, i);
          if (Array.isArray(s)) { needAt(r, s, 0); subPair(r, s[1], s[2]); }
          else if (isObj(s)) { need(r, s, "t"); subPair(r, s.out, s.in); }
          else e(r, "交代の形ではありません");
        }));
        lineup("overrides.lineup", ov.lineup);
        tweaks("overrides.tweaks", ov.tweaks);
        opponentHt("overrides.opponentHt", ov.opponentHt);
        // 能力値の上書きは、読み込み側が数でない値を無視し値域に収める（#91 で決めた動き）ので、入れ物だけを見る。
        // チームの中身は null も不可（読み込みで落ちる。以前から。背番号ごとの null は読めていた）
        const byTeam = (q, byNo) => (isObj(byNo) ? byNo : (e(q, "オブジェクトではありません"), null));
        teamBox("overrides.attrOverrides", ov.attrOverrides, byTeam);
        teamBox("overrides.nameOverrides", ov.nameOverrides, (q, byNo) => {
          const b = byTeam(q, byNo);
          if (b) for (const n of Object.keys(b)) if (isObj(b[n])) for (const k of ["name", "ja", "label"]) text(at(at(q, n), k), b[n][k], NAME_MAX);
        });
        teamBox("overrides.outages", ov.outages, (q, arr) => list(q, arr).forEach((x, i) => {
          const r = at(q, i);
          if (!isObj(x)) return e(r, "オブジェクトではありません");
          need(r, x, "t");
          no(at(r, "no"), x.no);
          oneOf(at(r, "kind"), x.kind, OUTAGE_KINDS, true);
          shape(at(r, "reshape"), x.reshape, true);
        }));
        // オブジェクトでない項目と知らないチームは読み込み側が読み飛ばす
        list("overrides.shockGoals", ov.shockGoals).forEach((x, i) => {
          const r = at("overrides.shockGoals", i);
          if (isObj(x)) { fin(at(r, "t"), x.t); oneOf(at(r, "kind"), x.kind, new Set(R.subs.SHOCK_KINDS), true); }
        });
        list("overrides.removeGoals", ov.removeGoals).forEach((x, i) => { if (isObj(x)) fin(at(at("overrides.removeGoals", i), "t"), x.t); });
        // 編集の目印。先頭の 1 件は、editFrom が無いときに開始時刻として読むのでオブジェクトが要る。
        // チームのある目印は x・y の欄も要る（欠けると位置が NaN。チームの無い目印は読み飛ばされる）
        fin("overrides.editFrom", ov.editFrom);
        list("overrides.editAnchors", ov.editAnchors).forEach((a, i) => {
          const r = at("overrides.editAnchors", i);
          if (!isObj(a)) { if (i === 0 && ov.editFrom == null) e(r, "オブジェクトではありません"); return; }
          if (a.team != null) { need(r, a, "x"); need(r, a, "y"); } else { fin(at(r, "x"), a.x); fin(at(r, "y"), a.y); }
          for (const n of ["t", "sigma", "sigmaL", "sigmaR"]) fin(at(r, n), a[n]);
        });
        // ボールの編集は全件を読む。項目はオブジェクトで x・y の欄が要る（null の項目は落ち、欠けた欄は位置が NaN。
        // 以前から）。時刻は欠けても読めていた
        list("overrides.editBall", ov.editBall).forEach((b, i) => {
          const r = at("overrides.editBall", i);
          if (!isObj(b)) return e(r, "オブジェクトではありません");
          need(r, b, "x"); need(r, b, "y"); fin(at(r, "t"), b.t);
        });
      }
      teamBox("roster", o.roster, (q, r) => {
        if (!isObj(r)) return e(q, "オブジェクトではありません");
        text(at(q, "name"), r.name, NAME_MAX);
        list(at(q, "players"), r.players).forEach((pl, i) => {
          if (!isObj(pl)) return;                                 // 読み込み側が読み飛ばす
          const r2 = at(at(q, "players"), i);
          no(at(r2, "no"), pl.no, true);
          for (const k of ["name", "ja", "label"]) text(at(r2, k), pl[k], NAME_MAX);
        });
      });
      // 編集フレームの選手は、試合にいる選手と突き合わせ、合わないものは読み飛ばされる（画面に出ない）
      // 編集フレームは画面にそのまま描く。時刻は無しを許す（0 として読む）。
      // 選手 [team, no, x, y] は、選手を指すなら x・y の欄が要る（null は 0 として読めていた）。
      // ボール [x, y] は有限の数だけ（null は編集の反映で落ちる。以前から）。審判 [x, y] は欄が要る
      const fr = box("frame", o.frame);
      if (fr) {
        fin("frame.t", fr.t);
        list("frame.p", fr.p).forEach((x, i) => {
          const r = at("frame.p", i);
          if (!Array.isArray(x)) return e(r, "配列ではありません");
          if (x.length >= 2) { needAt(r, x, 2); needAt(r, x, 3); }
        });
        if (fr.b != null) { if (!Array.isArray(fr.b)) e("frame.b", "配列ではありません"); else { coord("frame.b[0]", fr.b[0]); coord("frame.b[1]", fr.b[1]); } }
        list("frame.r", fr.r).forEach((x, i) => {
          const r = at("frame.r", i);
          if (!Array.isArray(x)) return e(r, "配列ではありません");
          needAt(r, x, 0); needAt(r, x, 1);
        });
      }
      if (o.live != null) live("live", o.live);
    };

    /* ---- ?scenario= の文字列（scenlib.serialize の形） ---- */
    const scenario = (o) => {
      if (!isObj(o)) return e("", "オブジェクトではありません");
      text("l", o.l, FREE_MAX);
      teamBox("s", o.s, (q, arr) => list(q, arr).forEach((x, i) => {
        if (!Array.isArray(x)) return e(at(q, i), "配列ではありません");
        needAt(at(q, i), x, 0);
        subPair(at(q, i), x[1], x[2]);
      }));
      lineup("u", o.u);
      tweaks("w", o.w);
      opponentHt("h", o.h);
      // チームごとの退場・負傷は配列（null は読み込みで落ちる。以前から。バンドルの outages は null も読めていた）
      teamBox("g", o.g, (q, arr) => list(q, arr, true).forEach((x, i) => {
        const r = at(q, i);
        if (!Array.isArray(x)) return e(r, "配列ではありません");
        needAt(r, x, 0);
        no(at(r, 1), x[1]);
        oneOf(at(r, 2), x[2], OUTAGE_KINDS, true);
        shape(at(r, 3), x[3], true);
      }));
      list("q", o.q).forEach((x, i) => {
        const r = at("q", i);
        if (!Array.isArray(x)) return e(r, "配列ではありません");
        needAt(r, x, 0);
        code(at(r, 1), x[1]);
        oneOf(at(r, 2), x[2], new Set(R.subs.SHOCK_KINDS), true);
      });
      list("eb", o.eb).forEach((x, i) => {
        const r = at("eb", i);
        if (!Array.isArray(x)) return e(r, "配列ではありません");
        fin(at(r, 0), x[0]); needAt(r, x, 1); needAt(r, x, 2);    // [t, x, y]（x・y が欠けると位置が NaN）
      });
      list("rg", o.rg).forEach((x, i) => {
        if (!Array.isArray(x)) return e(at("rg", i), "配列ではありません");
        code(at(at("rg", i), 0), x[0]);
        fin(at(at("rg", i), 1), x[1]);                            // [team, t]
      });
    };

    /* ---- PK 戦の文書（scenlib.serializeShootout の形）。端末内の蓄積の 1 件も同じ形 ---- */
    const shootout = (o) => {
      if (!isObj(o)) return e("", "オブジェクトではありません");
      if (o.kind !== "rpdx-shootout") e("kind", "PK 戦の記録ではありません");
      text("label", o.label, FREE_MAX);
      teamBox("teams", o.teams, (q, t) => {
        if (!isObj(t)) return e(q, "オブジェクトではありません");
        text(at(q, "name"), t.name, NAME_MAX);
        list(at(q, "squad"), t.squad).forEach((pl, i) => {
          const r = at(at(q, "squad"), i);
          if (!isObj(pl)) return e(r, "オブジェクトではありません");
          no(at(r, "no"), pl.no); text(at(r, "ja"), pl.ja, NAME_MAX);
        });
      });
      list("kicks", o.kicks, true).forEach((r, i) => pkRecord(at("kicks", i), r, true));
      teamBox("order", o.order, (q, arr) => list(q, arr, true).forEach((n, i) => no(at(q, i), n)));
    };

    return { errors, cfg, bundle, scenario, live, shootout, text };
  };

  // どの階層にも `__proto__` という項目名を置かせない（入れ物の原型の書き換えを防ぐ）。
  // 深さの制限は入れない（別の Issue）。再帰せずに手で積むので、深い入れ子でも止まらない。
  const protoKeys = (doc, errors) => {
    const stack = [doc], seen = new Set();
    while (stack.length) {
      const v = stack.pop();
      if (v === null || typeof v !== "object" || seen.has(v)) continue;
      seen.add(v);
      for (const k of Object.keys(v)) {
        if (k === "__proto__") { errors.push("使えない項目名（__proto__）が入っています"); return; }
        stack.push(v[k]);
      }
    }
  };

  // 確かめるのはオブジェクトだけ。文字列を JSON として読むのは、文字列を受け取る入口の側
  // （scenlib の parse・parseBundle・parseShootout）だけにする（確かめた物と使う物を同じにする）
  const run = (fn) => (o) => {
    try {
      const c = mk();
      protoKeys(o, c.errors);
      fn(c, o);
      const errs = c.errors;
      const shown = errs.slice(0, MAX_SHOWN);
      if (errs.length > MAX_SHOWN) shown.push(`ほか ${errs.length - MAX_SHOWN} 件`);
      return { ok: errs.length === 0, errors: shown };
    } catch {
      return { ok: false, errors: ["入力の形を確かめられませんでした"] };   // 確かめられないものは通さない
    }
  };

  R.inputs = {
    matchCfg: run((c, o) => c.cfg("", o)),
    bundle: run((c, o) => c.bundle(o)),
    scenario: run((c, o) => c.scenario(o)),
    live: run((c, o) => c.live("", o)),
    shootout: run((c, o) => c.shootout(o)),
    pkEntry: run((c, o) => c.shootout(o)),
    // 名前 1 つ（名簿の編集・ライブの名前変更）。文字列・制御文字なし・100 文字まで。
    name: (v) => {
      const c = mk();
      if (v == null) c.errors.push("名前: ありません"); else c.text("名前", v, NAME_MAX);
      return { ok: c.errors.length === 0, errors: c.errors };
    },
    LIMITS: Object.freeze({ name: NAME_MAX, free: FREE_MAX, minute: MIN_MAX, phases: PHASES_MAX }),
  };
})();
