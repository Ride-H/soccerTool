// 要件レジストリ — 「このツールが約束していること」と「それを何が検証しているか」の対応表。
//
// なぜ必要か: README や Issue に書いた約束が、実際にはどのテストでも見られていない、という
// 抜けが起きる。画面キャプチャ（視覚回帰）は"描けているか"しか見ないので、約束の大半は
// 数値の検査でしか担保できない。ここに約束を列挙し、検証手段を紐づけ、
// `node rpdx/tools/trace.mjs` が「検証手段の無い要件」「消えた/改名されたテストを指す要件」を
// 検出する。要件を足したら必ず検証手段も足す（片方だけの追加は門が落とす）。
//
// check の種類:
//   test   … node --test の 1 テスト（file + name の部分一致で実在を確認）
//   tool   … rpdx/tools 配下の実行物（非ゼロ終了で失敗するもの）
//   visual … rpdx/test/visual/smoke.mjs のシナリオ（描画の回帰）
//   manual … 人の目視でしか確認できないもの（理由を必ず書く。数を増やさない）
//   todo   … まだ無い試験（what に「何を見るか」を書く）。未充足の plan だけに書ける
// status:
//   held    … 検証手段が見ている範囲では守れていて、破れている例は見つかっていない
//   open    … 約束の全部か一部が、守れていないと分かっている（対応 Issue あり）
//   waived  … 意図的に検証しない（理由必須）
// 欄:
//   gap    … open に必須。何が・どれだけ・いつの版で破れているか。公開の表に「いま破れている所」と出る
//   issue  … open に必須。いま破っている Issue の番号（1 つか、[218, 178] のような並び）。
//            held の issue は、もとになった Issue
//   checks … いま見ている試験や道具。open でも残す（破れたままでも通る試験は、plan でなくこちら）
//   plan   … open に必須（1 つか並び）。満たしたときに見る物。直らなければ落ちる物を、issue の番号の 1 つずつに書く
//   limit  … held に書ける。見ている範囲の断り。公開の表に「確かめ方の注意」と出る（note は出ない）
// 守れていないと分かった約束は、文を弱めて held に残さず、open に替えて gap を書く。
// 直したら、その番号と、番号の付いた plan を消し、gap からその文を消す（見る試験は checks へ足す）。
// 最後の 1 つなら held に戻し、gap と plan の欄ごと消す（残っていれば、道具が NG にする）。issue は、もとの Issue として残してよい。
// どの行を直しても、docs/REQUIREMENTS.md の表を `node rpdx/tools/trace.mjs --md` の出力に替える（試験が見ている）。

// PHY-01（上限の値）と OPS-05（どの刻みで見るか）で同じ
const SPEED_ISSUES = [178, 218, 257, 259, 299, 302, 336];
const SPEED_PLAN = [
  { kind: "todo", what: "0.05 秒刻みで、収録 4 試合の全部の時刻・全員（入退場の途中の選手と、ピリオドの境目を除く）を見て、超過 0（分かっている超過の一覧 KNOWN_JUMPS を使わない。#178・#218）" },
  { kind: "todo", what: "シュートやコーナーのすぐあとに警告を入れたライブの試合と、警告の 4〜17 秒あとに相手の PK を入れたライブの試合で、警告のあとの 20 秒（その間に得点が在るときは、得点の瞬間まで）に超過 0（#257）" },
  { kind: "todo", what: "延長のある試合で、どの区切りの前後にも超過 0（#259）" },
  { kind: "todo", what: "得点者の番号が入った自作の試合で、得点のあとに超過 0（#299）" },
  { kind: "todo", what: "もしもの試合で、途中で陣形を変えた瞬間の前後に超過 0（#302）" },
  { kind: "todo", what: "延長の始まりの近くの得点を取り消しても、延長に入る瞬間に 1m を超えて動く選手が 0 人（#336）" },
];
// UX-01 と LIVE-07 で同じ
const REACH_NOTE = "その画面を開いた目的に要る操作（閉じるを含む）は、スクロールせずに見えている大きさで 44px 以上（一覧の中は、スクロールして届けばよい）";

export const REQUIREMENTS = [
  /* ---------------- 決定論・世界の一貫性 ---------------- */
  {
    id: "DET-01", area: "engine", status: "open", issue: [223, 226],
    text: "純関数 f(t): どの時刻を叩いても同一世界（スクラブ・ジャンプ・順序非依存）",
    gap: "同じ時刻でも、それまでにどの計算をしたかで、位置がずれることがある。"
      + "ボールは、動き出してから約 1 秒の間に最大 3.6m（収録した 4 試合）、"
      + "選手は、ボールの持ち手が替わるちょうどその時刻だけ、最大 14.6m（収録した 4 試合と、もしもの試合 4 つ。開発版 2026-12-26）。"
      + "選手のずれは、再生中にはほぼ見えず、その時刻で止めたときに出ることがある見込み（画面では未確認）。"
      + "選手の走行距離は、先に遅い時刻を数えていると、同じ時刻の値が変わる。端数の在る同じ時刻を 2 度数えるだけでも変わる（差は 1 秒ぶんの動きまで。コードの読み。画面では未確認）",
    source: "README#エンジン保証",
    checks: [
      { kind: "test", file: "engine.test.mjs", name: "決定論: 同一時刻の二重評価が完全一致" },
      { kind: "test", file: "property.test.mjs", name: "生成シナリオ空間で決定論" },
      { kind: "test", file: "property.test.mjs", name: "スクラブ順序非依存" },
      // #216 計算の控えの鍵（前に何を見たかで、値が変わらない）
      { kind: "test", file: "cachekey.test.mjs", name: "結果が付く前に描いた時刻を、付いたあとに描き直しても、別に作った世界と同じ位置" },
      { kind: "test", file: "cachekey-exit.test.mjs", name: "中身が同じ別の物体で幾何のみモードを替えても、前のモードの結果が出ない" },
      { kind: "test", file: "cachekey-app.test.mjs", name: "短い印が同じになる別の編集でも、曲線が混ざらない" },
      // #243 計算役を通しても、画面の側の計算と同じ世界
      { kind: "test", file: "workercurve.test.mjs", name: "仮定を渡して返った危険度の線が、画面の側の計算と全部の点で同じ" },
      // #304 計算の途中で計算のしかたを替えても、始めの計算のしかたの値だけ
      { kind: "test", file: "cachekey.test.mjs", name: "#304 曲線の計算の途中でモードを替えても、始めのモードの値だけで、そのモードの鍵に入る" },
      { kind: "test", file: "cachekey-app.test.mjs", name: "#304 画面層: 計算役が答えない・誤りを返す・倒れるのどれでも、代わりの計算は、頼んだときの計算のしかたで行い、その鍵にだけ入る" },
      { kind: "test", file: "firstcall.test.mjs", name: "保持者の並びが、最初に呼ぶ関数で変わらない" },
      // #308 パスのつながりの控えは、渡した時刻ちょうどで引く
      { kind: "test", file: "insight.test.mjs", name: "#308 パスのつながりの数が、先に数えた時刻で変わらない" },
    ],
    plan: [
      { kind: "todo", what: "公開の関数を総当たりに先に呼んでも、控えが消えたあとでも、位置・ラインの高さ・オフサイドの線が同じ（#223）" },
      { kind: "todo", what: "選手の走行距離が、どの順で・何度数えても（端数の在る同じ時刻を 2 度も）、控えの無いときと同じ（#226）" },
    ],
    note: "ボール保持者の並びは、どの公開関数を最初に呼んでも同じ（firstcall の試験が、公開の関数を総当たりで見ている）。"
      + "残りの条件は位置と、ラインの高さ・オフサイドの線の値で、流れの生成中に計算した最終ラインの値が、ふつうの鍵で控えに残るため、"
      + "控えが消えたかどうかで変わりうる。"
      + "選手は「ちょうどその時刻だけ」= 5cm の線で見た値（0.1 ミリ秒後からは最大 1.3cm）。"
      + "もしもの試合は、1 試合に 1 つの仮定で測った（ボールの約 1 秒の値は、もしもの試合では測っていない）",
  },
  {
    id: "DET-02", area: "engine", status: "held",
    text: "乱数を使わない（描画層に Math.random を残さない・位相とテクスチャはシード化）",
    source: "README#決定論契約",
    checks: [
      { kind: "test", file: "visualgate.test.mjs", name: "決定論契約: 描画層（app/*.mjs）に Math.random を残さない" },
      { kind: "test", file: "visualgate.test.mjs", name: "決定論契約: 位相・テクスチャがシード化されている" },
    ],
  },
  {
    id: "DET-03", area: "engine", status: "held",
    text: "世界状態ダイジェストが golden と一致（意図しない挙動変化の検出）",
    source: "README#エンジン保証",
    checks: [{ kind: "test", file: "golden.test.mjs", name: "golden: 世界状態ダイジェストがスナップショットと一致" }],
  },

  /* ---------------- 物理・保存則 ---------------- */
  {
    id: "PHY-01", area: "engine", status: "open", issue: SPEED_ISSUES,
    text: "選手の速度上限 ≤9.9m/s を構成的に保証",
    gap: "0.05 秒刻みで見ると、収録 4 試合に、9.9m/s を超えるコマが 3,756 在る（開発版 2026-12-22）。"
      + "ライブの試合では、シュートのすぐあとに警告を入れたときの壁で、超えることがある（最大 18.0m/s。開発版 2026-12-25）。"
      + "延長のある試合では、出来事を入れなくても、延長の開始の 13〜2 秒前に、超えることがある（最大 13.9m/s。開発版 2026-12-25）。"
      + "自作の試合では、得点者が、得点のあとに超えることがある（最大 19.6m/s。開発版 2026-12-26）。"
      + "もしもの試合では、途中で陣形を変えた瞬間（最大 3.6m。開発版 2026-12-26）と、"
      + "延長の始まりの近くの得点を取り消したときの、延長に入る瞬間（最大 5.3m。開発版 2026-12-30）に、選手が一度に動くことがある",
    source: "README#エンジン保証",
    checks: [
      { kind: "test", file: "engine.test.mjs", name: "速度上限: 全選手 9.9m/s 以下" },
      { kind: "test", file: "property.test.mjs", name: "生成シナリオ空間で速度上限" },
      // #226 位置だけでなく、画面に出す速さも（陣地の入れ替えを動きに数えない）
      { kind: "test", file: "periodspeed.test.mjs", name: "表示の速さ: どのピリオドの始まりでも、出ている全員が 9.9m/s 以下" },
    ],
    plan: SPEED_PLAN,
  },
  {
    id: "PHY-02", area: "engine", status: "open", issue: [284, 288, 291, 319, 330],
    text: "ピッチの顔ぶれは、いつも先発・交代・退場のとおり（1 チーム 11 人。退場のあとは、その分だけ少ない）・GK は各 1 人（GK を野手に替えた記録では、記録のとおり）・全員ピッチ内・支配率の合計 100%",
    gap: "同じ分に A→B と B→C をつないで組むと、ピッチには B が残り、名簿では C が出場中になる（ライブのハーフタイムでも同じ。#288）。"
      + "交代を 1 つ消すか、先発を替えてから布陣を実試合に戻すかして、残った交代が成り立たなくなっても、知らせずに進み、名簿で出場中の選手がピッチに居ないことがある（計算とコードの読み。画面では未確認。#284・#319）。"
      + "「実試合」に戻してから背番号を替えると、作ってある仮定の交代が効かず、ピッチの顔ぶれが交代の一覧と違う。自作の試合で、陣形を変えた仮定の先発の背番号を替えると、その選手がピッチから消えて 10 人になる見込み（コードの読み。画面では未確認。どちらも #291）。"
      + "ライブで記録した退場では、人数が 11 人のまま減らない（#330。どれも開発版 2026-12-26〜27）",
    source: "README#エンジン保証",
    checks: [
      { kind: "test", file: "engine.test.mjs", name: "常時11人×2チーム・全員ピッチ内" },
      { kind: "test", file: "property.test.mjs", name: "生成シナリオ空間で保存則" },
      { kind: "test", file: "rostermembers.test.mjs", name: "先発 ＋ 残っている交代 − 退場 と同じ" },
    ],
    plan: [
      { kind: "todo", what: "同じ分につないだ交代（A→B・B→C）のあと、ピッチも名簿も C だけが出場中（もしもの試合と、ライブのハーフタイム。#288）" },
      { kind: "todo", what: "交代を 1 つ消したあとと、布陣を実試合に戻したあとに、ピッチと名簿の顔ぶれが同じ。成り立たない交代が残るなら、知らせが出る（#284・#319）" },
      { kind: "todo", what: "背番号を替えたあとも、作ってある仮定の全部（陣形を変えた物を含む）で、替える前と同じ選手が同じ枠に居て、ピッチの人数も、選手の一覧の「出場中」も、替える前と同じ（#291）" },
      { kind: "todo", what: "ライブで退場を記録したあと、ピッチの人数を、エンジンの名簿とは別に数えて、その分だけ少ない（#330）" },
    ],
  },
  {
    id: "PHY-03", area: "engine", status: "open", issue: 219,
    text: "ボールは瞬間移動しない（0.1s で ≤5m）・チェーン境界でも C0 連続",
    gap: "画面に描くボールは、保持する選手の足元へ引き寄せるときに、0.1 秒で最大 8.7m 動くことがある。5m を超えるのは、収録 4 試合で 38 回（開発版 2026-12-22）。"
      + "いまの試験が見ているのは、引き寄せる前のボール",
    plan: { kind: "todo", what: "画面のボール（stateAt().ball）で、収録 4 試合とも、0.1 秒の動きが 5m 以下（ピリオドの境目を除く）" },
    source: "README#ボール物理",
    checks: [
      { kind: "test", file: "ballphysics.test.mjs", name: "ballAt: 全走査で 0.1s ステップ移動 ≤ 5m" },
      { kind: "test", file: "ballphysics.test.mjs", name: "リスタート解放はセグメント終端までに完了し境界がC0連続" },
    ],
  },
  {
    id: "PHY-04", area: "engine", status: "held",
    text: "ボールのバウンドとマグヌス曲がりが決定論・端点（アンカー時刻）を保存",
    source: "README#ボール物理",
    checks: [
      { kind: "test", file: "ballphysics.test.mjs", name: "bounceHeight: 端点で接地・頂点が h・反発でピークが e² 減衰" },
      { kind: "test", file: "ballphysics.test.mjs", name: "端点（アンカー時刻）でマグヌス曲がりは0" },
      { kind: "test", file: "branchsweep.test.mjs", name: "engine.ballBounceHeight: 全区間で 0.11m 以上" },
    ],
  },
  {
    id: "PHY-05", area: "engine", status: "open", issue: 178,
    text: "選手同士がすり抜けない（最小ペア距離を保つ相互分離）",
    gap: "0.5 秒刻みで見ると、収録 4 試合とも、選手の間が 0.25m を割る瞬間が在る（最小 0.061m。開発版 2027-01-01）",
    source: "README#相互分離",
    checks: [
      { kind: "test", file: "realism.test.mjs", name: "#28 separation: ランダムな重なりが解消" },
      { kind: "test", file: "realism.test.mjs", name: "#239 間隔: 0.5 秒刻みで 0.25m を割る試合が、いま届いていない試合の一覧と同じ" },
    ],
    plan: { kind: "test", file: "realism.test.mjs", name: "#239 満たしたとき（間隔）: 収録した全試合で、0.5 秒刻みの最小の間隔が 0.25m 以上" },
    note: "試験は 2 つ。7 秒刻みの試験は、0.25m を割ったら落ちる。0.5 秒刻みの試験は、いま 0.25m を割っている試合の一覧と同じかを見て、割る時刻を 1 つ見つけたら、その試合は終える（gap の最小は、全部の時刻を別に測った値）。"
      + "どちらも、試合の始まりの 30 秒・球を持つ選手・GK・入場の途中の選手・得点のあと 45 秒・交代か退場のあと 46 秒は除いている",
  },

  /* ---------------- 記録との整合（再現性） ---------------- */
  {
    id: "REC-01", area: "data", status: "open", issue: 227,
    text: "背番号・XI・交代・警告・得点が公式記録どおり（収録全試合）",
    gap: "警告が、公式の記録より 3 枚少ない（準決勝 フランス–スペインで 2 枚・決勝 スペイン–アルゼンチンで 1 枚。開発版 2026-12-22）。ブラジル–日本の警告は合っている",
    source: "README#収録試合",
    checks: [
      { kind: "test", file: "data.test.mjs", name: "" },
      { kind: "test", file: "packs.test.mjs", name: "" },
    ],
    plan: { kind: "todo", what: "4 試合の警告の枚数と選手が、公式の記録と同じ" },
  },
  {
    id: "REC-02", area: "engine", status: "held",
    text: "収録した 4 試合の、再現した得点のすべてで、危険度（「20人」・「pace反映」で計算した値）が CRITICAL へ到達する（較正に使ったのは、ブラジル–日本だけ）。見る終わりは、ブラジル–日本とアルゼンチン–エジプトは球がゴールに着くまで、フランス–スペインと決勝は記録の時刻まで",
    source: "README#エンジン保証",
    checks: [
      { kind: "test", file: "danger.test.mjs", name: "較正: 実試合の3失点は、球がゴールに着くまでに CRITICAL" },
      { kind: "test", file: "insight.test.mjs", name: "全ゴールで、球が着くまでに CRITICAL 到達" },
      { kind: "test", file: "espfra.test.mjs", name: "両ゴール直前30秒に CRITICAL" },
      { kind: "test", file: "esparg.test.mjs", name: "106'ゴール直前30秒に CRITICAL" },
    ],
    limit: "見ているのは、記録のとおりに再現した 11 得点だけで、再現していないシュートの前に警報が出る、という意味ではない（#234）。"
      + "「20人」は、GK を除いて計算した値。画面の数字と線は、ならした値なので、75 に届いて見えないことが在る",
  },
  {
    id: "REC-03", area: "engine", status: "held",
    text: "収録した 4 試合の支配率（画面に出る値）が、試合の記録の表の支配率（ESPN など）と ±3 ポイント以内",
    source: "README#収録試合",
    checks: [{ kind: "test", file: "chain.test.mjs", name: "支配率較正" }],
    limit: "決まった種の 1 回の値。種を変えると数ポイント動く。比べる相手の選び方は #221",
  },
  {
    id: "REC-04", area: "engine", status: "open", issue: 342,
    text: "収録した試合の、記録に在る得点の前の球の点（シュート地点か、その前の点）の近くに、得点者が居る（イベントと座標の整合）",
    source: "README#エンジン保証",
    gap: "アルゼンチン–エジプトの 90+2 分の得点で、得点者が、記録に在る得点の前の球の点（得点の 5 秒前）から 7.23m 離れていて、決めた近さ（7m）に届かない（開発版 2026-12-31。画面では未確認）。ほかの 10 得点は、7m より近い。"
      + "同じ選手に、記録した位置が数秒おきに 2 つ在ると、2 つ目へも引かれて、1 つ目の位置に着かないため。"
      + "11 得点のうち 5 つ（アルゼンチン–エジプトの 15・67・79・90+2 分と、フランス–スペインの 58 分）は、得点の 5〜10 秒前の点で見る。打った点は、記録に無い。残る 6 つは、シュート地点で見る。"
      + "いまの試験が見ているのは、ブラジル–日本の 3 得点だけ。ライブと自作の試合は見ていない",
    checks: [{ kind: "test", file: "engine.test.mjs", name: "ゴール再現: 得点者がシュート地点に到達している" }],
    plan: { kind: "todo", what: "収録 4 試合の 11 得点の全部で、記録に在る得点の前の球の点から 7m より近くに、得点者が居る" },
  },

  /* ---------------- 戦術・守備の妥当性 ---------------- */
  {
    id: "TAC-01", area: "engine", status: "held",
    text: "最終ラインが 1 枚として同期し、局面で上下する",
    source: "README#協調ラインコントロール",
    checks: [
      { kind: "test", file: "offsideline.test.mjs", name: "最終ラインが合意 x へ同期" },
      { kind: "test", file: "offsideline.test.mjs", name: "ラインは局面で上下" },
    ],
  },
  {
    id: "TAC-02", area: "engine", status: "open", issue: 224,
    text: "オフサイド境界・判定が規則どおり（2nd-last 守備者×ボール）",
    gap: "画面のボールの 0.5m 手前の場所は、規則では必ずオフサイドにならないのに、オフサイドの位置と判定されることがある（収録 4 試合で、ボールを持っている間を 9 秒おきに 2352 回見て、76 回。その場所に選手が居たかは見ていない。開発版 2027-01-01）。"
      + "画面のボールでなく、陣形を動かすためのゆっくり動く点で見ているため。"
      + "ここで見た判定の答えは、いまの画面には出ない（同じ境目を、選手が裏へ抜ける走りの目安に使っている）",
    plan: { kind: "todo", what: "画面のボールと選手の位置で見て、ボールの手前の点と自陣の点がオフサイドの位置と判定されず、相手陣で、ボールと後ろから 2 人目の両方より先に居る選手が、オフサイドの位置と判定される。「編集」の解析の境目（frameOffside）も、自陣に入らない（#224）" },
    source: "README#協調ラインコントロール",
    checks: [{ kind: "test", file: "offsideline.test.mjs", name: "offsideLineAt/isOffsidePos の整合" }],
  },
  {
    id: "TAC-03", area: "engine", status: "open", issue: 231,
    text: "協調プレスが点灯し、最近接守備者が寄せる・2 番手がパスレーンを消す",
    gap: "チームごとに見ると、収録 4 試合の 8 チームのうち 3 チーム（日本・エジプト・決勝のアルゼンチン）は、連動したプレス（「協調プレス」と同じ物）の合図が、守っている時間の 2% に届かない（0.0〜0.5%。開発版 2027-01-01）。"
      + "守っている時間は、相手がボールを持つ間と、相手のパスが飛んでいる間で、スローインなどの再開は除く。"
      + "値は、ボールの回り方の抽選を 9 通りに替えた平均。2% は試験の下の線で、実際の試合の目安ではない",
    plan: { kind: "test", file: "pressing.test.mjs", name: "#239 満たしたとき（連動プレス）: 収録した試合のどのチームも、守る時間の 2% 以上で点く（抽選を替えた 9 つの平均）" },
    source: "README#階層プレッシング",
    checks: [
      { kind: "test", file: "pressing.test.mjs", name: "trigger: 決定論・点灯率2〜20%" },
      { kind: "test", file: "pressing.test.mjs", name: "トリガ点灯中は最近接守備者が平均≤5.5mまで寄せる" },
      { kind: "test", file: "pressing.test.mjs", name: "cover shadow" },
      { kind: "test", file: "pressing.test.mjs", name: "#239 連動プレス: 守る時間の 2% に届かないチームが、いま届いていないチームの一覧と同じ（抽選を替えた 9 つの平均）" },
    ],
    note: "「点灯率2〜20%」の試験は、両チームの合計を、相手がボールを持つ間だけで割った値なので、チームごとの値とは比べられない。9 通り = 収録の抽選と、ボールの回り方だけを替えた 8 通り",
  },
  {
    id: "TAC-04", area: "engine", status: "open", issue: 229,
    text: "GK が角度を圧縮し、至近の脅威ほど前へ出る（自ゴール半径内・ボールを追い越さない）",
    gap: "ピッチ全体では、GK は、ボールが遠いほどゴールラインへ下がり、実際の GK と向きが逆（ボールの遠さと GK の高さの相関が −0.21〜−0.65。公開の位置データの GK は +0.57〜+0.86。開発版 2026-12-22）。"
      + "ゴール前（ボールが自ゴールから 20m 以内）だけで近いほど前へ出るかは、いまの試験が使うボールの側の標本が足りず、分かっていない。"
      + "「角度を圧縮」と「ボールを追い越さない」は、画面に出ない、ゆっくり動くボールで見ている",
    plan: [
      { kind: "todo", what: "収録 4 試合の全部の GK で、ボールが遠いほど前へ出る（遠さと高さの相関がプラス）" },
      { kind: "todo", what: "画面に出るボールが自ゴールから 20m 以内のときだけを、足りる標本で見て、近いほど前へ出る" },
    ],
    source: "README#GK守備幾何",
    checks: [
      { kind: "test", file: "gk.test.mjs", name: "GKは常に自ゴール半径内・ボールを追い越さない" },
      { kind: "test", file: "gk.test.mjs", name: "角度圧縮" },
      { kind: "test", file: "gk.test.mjs", name: "至近ほど飛び出す" },
    ],
  },
  {
    id: "TAC-05", area: "engine", status: "held",
    text: "疲労が終盤の平均速度を落とし、交代した選手との差が出る",
    source: "README#スタミナ→行動フィードバック",
    checks: [
      { kind: "test", file: "engine.test.mjs", name: "疲労モデル: 出場時間とともに増加・交代INはフレッシュ" },
      { kind: "test", file: "realism.test.mjs", name: "フル出場選手の平均速度が終盤に低下" },
      { kind: "test", file: "realism.test.mjs", name: "途中出場選手は入場直後フレッシュ" },
    ],
  },
  {
    id: "TAC-06", area: "engine", status: "open", issue: 220,
    text: "自陣 30m 以内を相手が持つとき、非GK 7 人以上がボールより後方にいる",
    gap: "7 人という線は、ボールがもっと前に在るときの数で、この場面の基準として合わない。人数は、画面に出ない、ゆっくり動くボールの深さで数えている。"
      + "画面のボールで数えると、ボールが自ゴールから 10〜30m のとき、中央値 4 人で、7 人に届かない（開発版 2026-12-22）",
    plan: { kind: "todo", what: "この場面に合う人数の線を、画面のボールの深さで見る" },
    source: "issue#136",
    checks: [{ kind: "test", file: "shape.test.mjs", name: "ブロック復帰: 押し込まれた時" }],
    note: "5〜7 人 → 7〜8 人（いまの線では、判定した 6 チーム全て合格）。ブロックの高さをボールの深さから決める"
      + "（中盤のみ・前線は出口として残す）。BRA は押し込まれた局面が 9 件しか無く判定対象外。"
      + "**旧文言「前線が ≤45m まで下がる」は誤り**で、45m は最終ライン高さの数字だった",
  },
  {
    id: "TAC-07", area: "engine", status: "open", issue: [137, 220],
    text: "ミドルブロックの厚みが 18–35m、ライン間距離が 6–16m に収まる",
    gap: "厚みが範囲に入るのは、判定できた 8 のうち 1。ライン間は 12.8〜23.8m で、上限の 16m を超えるチームが在る（開発版 2026-12-22）。"
      + "厚みの範囲の数字そのものも、実際の試合の位置データと合わない（#220）",
    source: "issue#137",
    plan: [
      { kind: "test", file: "shape.test.mjs", name: "shape-gate v1: 全試合の形状帯" },
      { kind: "todo", what: "実際の試合と合う範囲の数字で、全試合の厚みとライン間が範囲に入る（#220）" },
    ],
    note: "いまの範囲の出典は縦コンパクトネス 30–35m 以内・ユニット間 8–12m。shape-gate v1 の試験は、いまは飛ばしている",
  },
  {
    id: "TAC-08", area: "engine", status: "open", issue: [138, 220],
    text: "最終ライン高さが試合平均 22–55m、攻撃時 35–55m に入る",
    gap: "最終ラインの高さの試合平均は 14.2〜34.9m で、8 チームのうち 3 チームが下限の 22m に届かない（開発版 2026-08-05）。"
      + "攻撃時の範囲の数字も、実際の試合の位置データと合わない（#220）",
    source: "issue#138",
    plan: [
      { kind: "test", file: "shape.test.mjs", name: "shape-gate v1: 全試合の形状帯" },
      { kind: "todo", what: "実際の試合と合う範囲の数字で、全試合の最終ラインの高さ（試合平均と攻撃時）が範囲に入る（#220）" },
    ],
    note: "攻撃時は 35.3〜41.8m で、いまの範囲では全チーム合格（開発版 2026-08-05）。"
      + "いまの範囲の出典はローブロック 22–28m・ミドル 35–45m・ハイプレス 52–55m",
  },

  {
    id: "TAC-10", area: "engine", status: "open", issue: 220,
    text: "形状の基準値はすべて出典を持ち、局面の窓と出典の窓が一致している",
    gap: "「7 人以上がボールより後方」の線の出典は、ボールがもっと前に在るときの数字で、使っている場面（自陣 30m 以内）と合わない（開発版 2026-12-22）",
    plan: { kind: "todo", what: "基準の 1 つずつに、出典の場面と、使う場面が同じことを見る" },
    source: "issue#135",
    checks: [
      { kind: "test", file: "shape.test.mjs", name: "帯の定義: すべての基準値に出典" },
      { kind: "tool", cmd: "rpdx/tools/shape-probe.mjs" },
    ],
    note: "出典なしの数字を基準にすると実装がその数字へ歪む。旧「守備時の前線 ≤45m」は"
      + "最終ライン高さの数字の誤用で、実サッカーに無い形を正解にしていた",
  },
  {
    id: "TAC-11", area: "engine", status: "open", issue: 220,
    text: "「守備時に何人がボールより後方へ戻るか」をボール深さ別に測れている（全員は戻らない）",
    gap: "ボールの深さは、画面に出ない、ゆっくり動くボールで測っている。このボールが自ゴールから 30m 以内のとき、画面のボールも 30m 以内なのは、試合によって 47〜71%。"
      + "画面のボールで数えると、10〜30m で中央値 4 人で、いまの数え方と人数が違う（開発版 2026-12-22）",
    plan: { kind: "todo", what: "画面のボールの深さ別に、後方の人数を数える" },
    source: "issue#135",
    checks: [{ kind: "test", file: "shape.test.mjs", name: "後方人数: ボール深さ別に測れていて" }],
    note: "1 つの数字に潰すと「全員戻る／誰も戻らない」の二択しか設計できない。#136 の設計材料",
  },

  /* ---------------- 読み取り専用レイヤー ---------------- */
  {
    id: "RO-01", area: "layers", status: "held",
    text: "解釈レイヤー（危険度/PSY/戦術/守備）は世界状態を書き換えない",
    source: "README#レイヤー契約",
    checks: [
      { kind: "test", file: "layers.test.mjs", name: "" },
      { kind: "test", file: "defense.test.mjs", name: "読み取り専用・決定論: 呼び出し前後で世界不変" },
    ],
  },
  {
    id: "RO-02", area: "danger", status: "held",
    text: "危険度 6 モジュールが [0,100] に収まり、単調性（距離・ゴール距離）を持つ。持続圧力は区切りを越えて持ち越さず、画面の値と蓄積は、決めた式の足し直しと一致する",
    source: "README#危険度",
    checks: [
      { kind: "test", file: "danger.test.mjs", name: "v2モジュール: 6モジュール" },
      { kind: "test", file: "danger.test.mjs", name: "距離-危険度: 守備者が近づくほど危険度が下がる" },
      { kind: "test", file: "danger.test.mjs", name: "脅威面 T(x,y): ゴール距離に単調" },
      // #248 決めた式どおりに計算しているか
      { kind: "test", file: "esparg.test.mjs", name: "持続圧力は、後半・延長前半・延長後半の始まりより前の時刻を 1 度も読まない" },
      { kind: "test", file: "danger.test.mjs", name: "画面の値: その時刻・2.5 秒前・5 秒前の、3 つの平均と一致する" },
      { kind: "test", file: "insight.test.mjs", name: "#14 蓄積: 保持の始まりから、8 秒おきの危険度を足し直した値と一致する" },
    ],
    limit: "区切りを越えないのは、1 つの時刻で計算した「持続圧力」だけ。画面の数字・棒・段は、その時刻・2.5 秒前・5 秒前の値の平均なので、後半・延長の始まりから 5 秒の間は、前のピリオドの終わりの値が混ざる。"
      + "「侵攻速度」は、1 つの時刻の計算でも、始まりから 2.8 秒の間は、前のピリオドの球と比べる（#300）",
  },
  {
    id: "RO-03", area: "ux", status: "open", issue: [217, 255, 269, 274, 309],
    text: "編集（シナリオ what-if）は元の記録を書き換えない・保存/再読込で復元できる",
    gap: "収録した試合の記録と、残したファイルの中身は変わらない。「シナリオを書き出す」と「端末に保存」の形は、編集ごと戻る。"
      + "ただし、ライブの試合と、出来事を自分で書いた自作の試合は別で、読み戻すと、入れた出来事が消え、自動で作った出来事の別の試合になる（自作の試合の分は、コードの読みと計算。#269）。"
      + "ほかにも、戻らないか、残せない形が見つかっている: "
      + "① `?scenario=` の URL とバッチのファイルには、能力値・名前・選手の配置の編集が入らない（#255）。"
      + "② 「編集」の帯の「保存」で作った配置だけのファイル（rpdx-frame.json）を取り込むと、配置は使われず、実際の交代が無い別の仮定が開く（#309）。"
      + "③ 1280×800 の画面では、その「保存」と「この配置から再生」が得点板に隠れて押せない（#274）。"
      + "また、仮定で交代の時刻を数秒ずらすだけで、その仮定の中では、ずらした時刻より前の動きも作り直される（#217。どれも開発版 2026-12-22〜26）",
    plan: [
      { kind: "todo", what: "仮定を文字列にして読み戻しても、編集が全部残る（#255）" },
      { kind: "todo", what: "ライブの試合と、出来事を自分で書いた自作の試合を書き出して読み戻すと、出来事が書き出す前と同じか、戻せない訳が出る（#269）" },
      { kind: "todo", what: "配置だけのファイルを取り込むと、同じ配置が戻るか、訳を出して断る（#309）" },
      { kind: "todo", what: "編集を開いた形で、「保存」と「この配置から再生」が、スマホとパソコンの幅で押せる（#274）" },
      { kind: "todo", what: "仮定の、変えた時刻より前が、実試合と同じ（#217）" },
    ],
    source: "README#編集",
    checks: [
      { kind: "test", file: "editframe.test.mjs", name: "" },
      { kind: "test", file: "bundle.test.mjs", name: "" },
      { kind: "test", file: "subsedit.test.mjs", name: "ショック得点: 追加してから取り消すと元のシナリオへ戻る" },
    ],
  },

  /* ---------------- 描画・キャラクター ---------------- */
  {
    id: "VIS-01", area: "render", status: "open", issue: 211,
    text: "主要カメラ（放送/戦術/追従/シネマ）が破綻せず描画される",
    gap: "縦のスマホ（390×844）の既定のカメラでは、ピッチの長さの 31% しか映らず、22 人のうち平均 15 人が画面の外に居る（開発版 2026-08-07）",
    plan: [
      { kind: "todo", what: "縦の画面（幅 320・360・390）の既定のカメラで、横に見えるピッチが、全長 105m の 90% を下回らない" },
      { kind: "todo", what: "390×844 で前半を通して再生し、画面の外に居る選手の数の平均が、決めた線以下（線は、直したあとの値を見る前に、#211 で決める）" },
    ],
    source: "README#視覚回帰",
    checks: [
      { kind: "visual", scenario: "broadcast_t1732" },
      { kind: "visual", scenario: "tactical_t1732" },
      { kind: "visual", scenario: "follow_t1732" },
      { kind: "visual", scenario: "cinematic_shadow_t1732" },
    ],
  },
  {
    id: "VIS-02", area: "render", status: "held",
    text: "選手は 1 枚の連続メッシュ（25 ボーン）で、関節で表面が連続する",
    source: "README#人型選手",
    checks: [
      { kind: "test", file: "skinmesh.test.mjs", name: "" },
      { kind: "test", file: "chargait.test.mjs", name: "骨格: ボーンの親子と名前表が整合する" },
    ],
  },
  {
    id: "VIS-03", area: "render", status: "held",
    text: "骨格の体節比が人体標準に収まる（頭身・関節高さ・四肢長）",
    source: "character-lab issue#11",
    checks: [{ kind: "test", file: "chargait.test.mjs", name: "比率: 関節高さと体節長が人体の標準比に収まる" }],
  },
  {
    id: "VIS-04", area: "render", status: "held",
    text: "接地: 足が地面に乗り、沈まない/浮かない（どの歩容・どの速度でも）",
    source: "character-lab issue#04",
    checks: [
      { kind: "test", file: "chargait.test.mjs", name: "接地: 足は地面に乗り、ロールしても沈まない/浮かない" },
      { kind: "test", file: "chargait.test.mjs", name: "プラント: 接地足は footPlace の目標に厳密に居る" },
    ],
  },
  {
    id: "VIS-05", area: "render", status: "held",
    text: "素肌は顔・腕・手・腿で同じ材質（膝下だけソックス）",
    source: "指摘 2026-07-28",
    checks: [{ kind: "test", file: "charmesh.test.mjs", name: "" }, { kind: "test", file: "chargait.test.mjs", name: "肌: 顔/腕/手/腿が同じ素肌 ID・膝下だけソックス" }],
    note: "AO のばらつき上限は共有コアの造形監査（character-lab 側 D13）でも見ているが、"
      + "検証手段はこのリポジトリの中で完結させる（外部リポジトリへの参照は門が拒否する）",
  },
  {
    id: "VIS-06", area: "render", status: "held",
    text: "品質ティアが端末性能で自動決定され、重いフレームが続くと段階的に軽くなる",
    source: "README#品質ティア",
    checks: [
      { kind: "test", file: "quality2.test.mjs", name: "init(): 環境をブラウザから収集する" },
      { kind: "test", file: "quality2.test.mjs", name: "tick(): 初期化前は何もしない・重い/軽いフレームで段階が上下する" },
      { kind: "test", file: "quality.test.mjs", name: "#152 ガバナ実効: tick が flags を書き換え" },
    ],
  },

  /* ---------------- 配布・運用 ---------------- */
  {
    id: "OPS-01", area: "build", status: "held",
    text: "単一 HTML・依存ゼロでビルドできる（外部 CDN を参照しない）",
    source: "README#配布",
    checks: [
      { kind: "test", file: "build.test.mjs", name: "#38 build: rpdx-core タグ = 計算層のみ（DOM非依存）・app 層は core の後" },
      { kind: "test", file: "build.test.mjs", name: "#212 build: 壊れたソースとひな形は、決めた段で、場所を出して止まる" },
      { kind: "test", file: "build.test.mjs", name: "#212 build: いまのソースは止まらず、検査は出来る物を変えない" },
      { kind: "test", file: "build.test.mjs", name: "#212 build: ファイルの最後の ; が抜けても、次のファイルとつながらない" },
      { kind: "test", file: "build.test.mjs", name: "#212 build: 誤りを画面に出す見張りは、計算より前の独立したタグだけに在る" },
      { kind: "test", file: "build.test.mjs", name: "#212 build: 見張りは、誤りの文・版・行と桁を帯に出し、読み込みの画面の文を替える" },
      { kind: "test", file: "build.test.mjs", name: "#212 build: 誤りの行が取れない形でも、場所を出して止まる" },
      { kind: "test", file: "build.test.mjs", name: "#212 build: 検査で止まったら、前に出来た dist を書き替えない" },
    ],
    note: "ソースか束ねた物に構文の誤りが在れば、場所を出して止まる。前に出来た dist は書き替えない",
  },
  {
    id: "OPS-02", area: "build", status: "held",
    text: "ロジック層のカバレッジが行 99% / 分岐 90% / 関数 98% を下回らない",
    source: "指摘 2026-07-30",
    checks: [{ kind: "tool", cmd: "rpdx/tools/coverage.sh" }],
  },
  {
    id: "OPS-03", area: "build", status: "held",
    text: "収録試合のリプレイが実時間で破綻しない（危険度・保持・助言が連続で NaN を出さない）",
    source: "指摘 2026-07-31",
    checks: [
      { kind: "tool", cmd: "rpdx/tools/replay-eval.mjs" },
      { kind: "test", file: "replayeval.test.mjs", name: "CI がリプレイ評価を 1 回だけ、そのままのコマンドで動かす" },
    ],
    limit: "見るのは収録 4 試合だけ（仮定の試合とライブは見ない）。0.25 秒ごとに見るのは、選手とボールの座標の欠け・選手の場外・出場している番号と GK の人数・選手の速さ。"
      + "危険度と助言は、もっと粗く 6 秒ごと（得点の前の危険度だけは、記録の 14 秒前から 1 秒あとまでを 1 秒ごと）。"
      + "合否に入らず、出すだけの物は、保持（替わった回数）・計算の速さ（実時間の何倍か）・ボールの速さ・隊形の帯。"
      + "刻みより短い飛び、入る途中の選手の場外と速さ、前後半などの替わり目の速さは見ない",
  },

  {
    id: "OPS-04", area: "engine", status: "open", issue: [178, 302],
    text: "交代・退場でスロットが割り当て直されても、ピッチに残る選手が瞬間移動しない",
    gap: "交代か退場の前後で、ピッチに残る選手が一瞬だけ 10.0〜21.2m/s で動く所が、収録 4 試合に 16 組在る（交代 12・退場 4。速さは、試験の一覧 KNOWN_JUMPS に書いてある値）。",
    plan: { kind: "todo", what: "0.05 秒刻みで、交代と退場の前後に超過 0（一覧 KNOWN_JUMPS が空。#178・#302）" },
    source: "issue#173",
    checks: [
      { kind: "test", file: "outage.test.mjs", name: "退場後の交代はスロットのスワップだけ" },
      { kind: "test", file: "outage.test.mjs", name: "退場の瞬間もシェイプ切替のブレンドが効く" },
      { kind: "tool", cmd: "rpdx/tools/replay-eval.mjs" },
      { kind: "test", file: "replayeval.test.mjs", name: "名指しに無い組は、速さに関わらず新しい違反" },
    ],
    note: "交代と退場は、時刻順に当てる（全部の交代を当ててから退場で並べ直すと、あとの交代が割り当てを引き直す）",
  },
  {
    id: "OPS-05", area: "engine", status: "open", issue: SPEED_ISSUES,
    text: "選手の速度上限 9.9m/s を、どの局面でも 1 フレームも超えない（0.25 秒刻みの全走査）",
    gap: "0.25 秒刻みで、分かっている超過が 2 件残る（最大 11.04m/s。開発版 2026-12-23）。0.05 秒刻みでは、収録 4 試合に 3,756 コマ在る（開発版 2026-12-22）。"
      + "ライブ・自作・もしもの試合の分は、PHY-01 の欄と同じ",
    source: "issue#178",
    checks: [
      { kind: "test", file: "property.test.mjs", name: "名簿変更の前後で位置が飛ばない" },
      { kind: "tool", cmd: "rpdx/tools/replay-eval.mjs" },
    ],
    plan: SPEED_PLAN,
    note: "property の試験は、名簿が変わる時刻の前後 3 秒を 0.05 秒刻みで見て、残る超過が、分かっている 16 組（KNOWN_JUMPS）と過不足なく同じことを見ている。"
      + "ほかの時刻は、収録 4 試合の 0.25 秒刻みで見える超過だけを、リプレイ評価が見る（分かっている 2 件のほかが出たら落ちる）。"
      + "0.05 秒刻みでだけ見える超過が、ほかの時刻で増えても落ちない",
  },
  {
    id: "OPS-06", area: "engine", status: "held",
    text: "形状の判定は 3 値（帯の中／帯の外／測れていない）で、標本不足が「基準内」に化けない",
    source: "issue#175",
    checks: [
      { kind: "test", file: "shape.test.mjs", name: "標本不足で判定できない組み合わせが増えていない" },
      { kind: "tool", cmd: "rpdx/tools/shape-probe.mjs" },
    ],
    note: "判定できない組み合わせは許可リストと完全一致を要求する。増えたら（＝検査が静かに消えたら）落ちる",
  },

  /* ---------------- ライブ実況（中継と並走） ---------------- */
  {
    id: "LIVE-01", area: "engine", status: "held",
    text: "ライブの時計は壁時計の純関数（開始・中断・再開・中継への同期が決定論）",
    source: "指摘 2026-07-31",
    checks: [{ kind: "test", file: "live.test.mjs", name: "時計: 開始・一時停止・再開・中継への同期が壁時計の純関数" }],
  },
  {
    id: "LIVE-02", area: "engine", status: "open", issue: [257, 258, 260, 288, 310, 315, 316],
    text: "入力（得点・シュート・CK・交代）が世界と解釈レイヤーへ反映される・試合の中でいちばん後の記録を 1 つずつ取り消せる",
    gap: "前半の終わりで止まっている間に入れた得点が、後半の 0 秒の得点になり、逆のゴールに入る（得点の数は正しい。#260）。"
      + "シュートは、1 つだけ入れたときでも、その瞬間に、打った側の選手がゴールの近くに居ないことがある（#310）。"
      + "コーナーは、1 つだけ入れたときでも、ける選手が球のそばに居らず、「保持」が相手のことがある（#316）。"
      + "続けて入れると、得点の瞬間に、「保持」が相手のまま（#315）・得点した側の選手がゴールの近くに居ない（ライブの延長。#258）・"
      + "コーナーの集まりが逆のゴール前にできる（#257）ことがある。"
      + "同じ分に A→B と B→C とつないで入れた交代は、2 つ目が効かない（つながっていない交代は、続けて入れても効く。#288。どれも開発版 2026-12-25〜26）",
    plan: [
      { kind: "todo", what: "前半の終わりで止まっている間に入れた得点が、前半の得点になり、前半に攻めるゴールに入る（#260）" },
      { kind: "todo", what: "得点とシュートの瞬間に、記録した側の選手がゴールの近くに居る（1 つだけの記録と、続けた記録。#258・#310）" },
      { kind: "todo", what: "得点とコーナーの瞬間に、記録した側が保持し、コーナーでは、ける選手が球のそばに居る（#315・#316）" },
      { kind: "todo", what: "コーナーの集まりが、コーナーのあった側のゴールの前にできる（#257）" },
      { kind: "todo", what: "ハーフタイムに同じ分でつないだ交代が、入れた順に効く（#288）" },
    ],
    source: "指摘 2026-07-31",
    checks: [
      { kind: "test", file: "live.test.mjs", name: "反映: 入力した得点はスコア・イベント・危険度に効く" },
      { kind: "test", file: "live.test.mjs", name: "交代: 入力した交代が名簿へ反映される" },
      { kind: "test", file: "live.test.mjs", name: "入力: イベントと交代は時刻順に保たれ" },
      { kind: "test", file: "live222.test.mjs" },
      { kind: "test", file: "live222-order.test.mjs", name: "同じ時刻の交代 2 つ（a→b・b→c）は、入れた順に当てる" },
      { kind: "test", file: "pkgoal.test.mjs" },
    ],
    note: "取り消すのは、最後に入れた記録とは限らない。延長のある試合では「ピリオド、収めたあとの時刻」の順でいちばん後のもの（#222）",
  },
  {
    id: "LIVE-03", area: "engine", status: "open", issue: 242,
    text: "ライブで出来事を入力しても、既に見た過去（入力時刻 − PRE_ROLL より前）の軌道を変えない",
    gap: "前半と後半では、コーナーのあとに次の出来事を入れると、その間の選手と球が作り直される（選手は最大 82m ずれる。開発版 2026-12-22）",
    plan: { kind: "todo", what: "前半と後半で、コーナーのあとに次の出来事を入れても、入れた時刻の 60 秒より前が変わらない" },
    source: "issue#177",
    checks: [
      { kind: "test", file: "live.test.mjs", name: "因果: 入力しても PRE_ROLL 秒より前の世界は 1mm も変わらない" },
      { kind: "test", file: "live222-past.test.mjs", name: "あとから足しても、60 秒より前は変わらない" },
    ],
    note: "チェーンの抽選シードを「その時刻までに起きたこと」だけから作る。収録パックは較正済みの成果物なので"
      + "従来のシナリオ全体ハッシュのまま（世界は bit 不変・golden 安全）"
      + "。延長（#222）は、出来事の影響をピリオドの中で閉じ、あとから足しても前の点が動かない形で作る（測った範囲で変わった組は 0。計算の上では、まれに 2 秒ほど足りないことがありうる）",
  },

  {
    id: "LIVE-04", area: "ux", status: "held",
    text: "ライブ実況モードに入る/出る手段があり、出ると、開く前の試合・時刻・仮定・編集に戻る。ライブ中であることが画面から一目で分かる",
    source: "issue#180・issue#208",
    checks: [
      { kind: "test", file: "liveui.test.mjs", name: "ライブモードの開始と終了" },
      { kind: "test", file: "uimodes.test.mjs", name: "開いて得点を入れて閉じると、開く前の試合・時刻・仮定・名簿の札・目線・画角に、画面ごと戻る" },
      { kind: "test", file: "uimodes.test.mjs", name: "編集の途中で開くと編集は閉じ、閉じると、動かした位置と「元に戻す」が続きに戻る" },
      { kind: "test", file: "uimodes.test.mjs", name: "一覧か「既定に戻る」で開く前の試合を選ぶと、閉じたときと同じに戻る" },
    ],
    limit: "「一目で分かる」は、ライブの間だけ、ライブの帯と画面の印が出ることまでを見ている。見分けやすさは見ていない",
  },
  {
    id: "LIVE-11", area: "ux", status: "held", issue: 208,
    text: "試合を替えたとき、前の試合の編集・選手の編集の欄・ライブ・PK の画面が残らない",
    source: "issue#208",
    checks: [
      { kind: "test", file: "uimodes.test.mjs", name: "編集を開いたまま替えても、画面が止まらず、編集が残らない" },
      { kind: "test", file: "uimodes.test.mjs", name: "選手・試合・仮定・名簿を替えると欄が閉じ、書きかけが在ったときだけ知らせる" },
      { kind: "test", file: "uimodes.test.mjs", name: "別の試合へ替えるとライブが終わる。記録を保存できないときだけ、替えずに訳を出す" },
      { kind: "test", file: "uimodes.test.mjs", name: "PK の全画面のまま閉じても、試合を替えても、PK の画面が残らない" },
    ],
  },
  {
    id: "UX-13", area: "ux", status: "held", issue: 266,
    text: "選手の編集は、開いたときの選手と仮定だけに入り、退場の札と入る時刻が同じ",
    source: "issue#266",
    checks: [
      { kind: "test", file: "uimodes.test.mjs", name: "開いたときの試合・仮定・選手と 1 つでも違えば、入れずに閉じて訳を出す" },
      { kind: "test", file: "uimodes.test.mjs", name: "退場は、札・入る時刻・知らせの 3 つが同じ時刻になる" },
    ],
  },
  {
    id: "UX-15", area: "ux", status: "held", issue: 297,
    text: "横向きのスマホで選手の欄かライブを開いても、ピッチが残りの幅に見え、試合中の PK のチーム・コース・結果を送らずに押せる",
    source: "issue#297",
    checks: [
      { kind: "test", file: "uicontract.test.mjs", name: "右の欄（選手の欄・ライブの操作）の幅と、残した幅に収める物の場所" },
      { kind: "test", file: "uicontract.test.mjs", name: "ライブの帯の中（知らせ・保存できていない 1 行・試合中の PK の並び）" },
      { kind: "tool", cmd: "rpdx/tools/ui-probe.mjs" },
    ],
  },
  {
    id: "UX-16", area: "ux", status: "held", issue: 333,
    text: "横向きのスマホで、ライブの交代・時計合わせ・アディショナルタイムの欄が、開いた直後に送らずに押せる。縦とパソコンの並びと動きは替わらない（知らせの字だけ替わる）",
    source: "issue#333",
    checks: [
      { kind: "test", file: "uimodes.test.mjs", name: "#333 横向きのライブ: 交代・時計合わせ・アディショナルタイムの欄は、開いた直後も、入る選手の段が出た直後も、見出し・番号・終わりのボタンを送らずに押せる" },
      { kind: "test", file: "uimodes.test.mjs", name: "#333 横向きのライブ: 押した物がその場所から無くなったら、0.4 秒は帯のどのボタンも効かない。残っていれば待たない" },
      { kind: "test", file: "uimodes.test.mjs", name: "#333 縦とパソコンのライブ: 帯の送りを 1 度も書かず、続けて押せる" },
      { kind: "tool", cmd: "rpdx/tools/ui-probe.mjs" },
    ],
  },
  {
    id: "UX-17", area: "ux", status: "held", issue: 337,
    text: "スマホの並びでは、名簿と短い交代の一覧の上から指で送っても、引き出しが動く",
    source: "issue#337",
    checks: [
      { kind: "test", file: "uicontract.test.mjs", name: "#337 スマホの並びでは、名簿と交代の一覧の上からの送りを引き出しへ渡し、ほかの幅では一覧の中で止める" },
      { kind: "tool", cmd: "rpdx/tools/ui-probe.mjs" },
    ],
  },
  {
    id: "UX-18", area: "ux", status: "held", issue: 303,
    text: "計算のしかたを替えると、どの仮定の結果も、選んだときに、いまの計算のしかたの値になる",
    source: "issue#303",
    checks: [
      { kind: "test", file: "cachekey-app.test.mjs", name: "#303 選んでいなかった仮定の得点・機会創出Δ・選手の位置が、始めからその計算のしかたで作った値と同じ（戻したときも）" },
      { kind: "test", file: "cachekey-app.test.mjs", name: "#303 計算の途中で替えたら、前の計算のしかたの答えでは結果を付けず、いまの計算のしかたで 1 回だけ頼み直す" },
      { kind: "test", file: "uimodes.test.mjs", name: "#303 ライブの間に計算のしかたを替えても、閉じたあと、どの仮定の結果も、いまの計算のしかたの物になる" },
    ],
  },
  {
    id: "LIVE-05", area: "ux", status: "held",
    text: "中継に合わせて時計を操作できる（開始・一時停止・再開・時刻合わせ）",
    source: "issue#180",
    checks: [{ kind: "test", file: "liveui.test.mjs", name: "時計の操作が session へ反映される" }],
  },
  {
    id: "LIVE-06", area: "ux", status: "open", issue: 261,
    text: "得点・シュート・CK・交代・カードをその場で入力でき、試合の中でいちばん後の記録を取り消せる（何を消したかが画面に出る）",
    gap: "縦のスマホ（390×844）とパソコン（1280×800）の画面では、アディショナルタイムか試合中の PK の欄を開いている間、記録の知らせが、操作の帯の見える範囲の下に隠れて、全部は読めない。"
      + "取り消しの知らせも同じ場所に出る。記録そのものは正しく入る。横向きのスマホは直っている（開発版 2026-12-25）",
    plan: { kind: "todo", what: "390×844 と 1280×800 で、どの欄を開いていても、記録と取り消しの知らせの文が、帯を動かさずに全部見える" },
    source: "issue#180",
    checks: [
      { kind: "test", file: "liveui.test.mjs", name: "イベント入力と取り消し" },
      { kind: "test", file: "live222-ui.test.mjs", name: "取り消しの知らせに、消えた記録の種類・チーム・時刻が出る" },
    ],
  },
  {
    id: "LIVE-07", area: "ux", status: "open", issue: [209, 261, 279],
    text: "ライブ操作の標的は 44px 以上・他の要素に覆われない・文字は 11px 以上・コントラスト AA",
    gap: "390×844 では、アディショナルタイムの欄の「閉じる」が約 13px しか見えない。試合中の PK の欄を閉じる「⚽ PK」は、390×844 でも 1280×800 でも、見える範囲の外に在る（帯の中を動かすと出る。横向きのスマホは直っている。#261）。"
      + "ライブの画面の文字の一部は、背景との比が計算で 2.89〜4.20 で、基準の 4.5 に届かない（PK のます目の本数・「進行中」などの小見出し。#279）。"
      + "検査は、濃淡の付いた背景の上の文字の比を読み誤る（#209。開発版 2026-12-25）",
    source: "issue#180",
    checks: [{ kind: "tool", cmd: "rpdx/tools/ui-probe.mjs" }],
    plan: [
      { kind: "todo", what: "390×844 と 1280×800 で、どの欄を開いていても、欄を閉じるボタンが、帯を動かさずに押せる（#261）" },
      { kind: "todo", what: "押す物のほかの文字（ます目の本数・小見出しなど）も、背景との比を見る（#279）" },
      { kind: "todo", what: "濃淡の付いた背景の上の文字の比を、正しく読む（#209）" },
    ],
    note: "目視だけに頼らず実測する。標的の重なりは elementFromPoint で検査（大きさだけ見ても覆われていたら押せない）。" + REACH_NOTE,
  },

  {
    id: "LIVE-08", area: "ux", status: "open", issue: 269,
    text: "ライブの入力は既存のバンドルへ載って保存・復帰・共有できる（専用の保存機構を作らない）",
    gap: "ライブの試合を書き出して（端末に保存して・`?data=` で渡して）読み戻すと、入れた記録が画面に出ず、自動で作った得点の別の試合になる。"
      + "記録はファイルの中に残る。ライブの「続きから」では、記録ごと戻る（開発版 2026-12-25）",
    plan: { kind: "todo", what: "ライブの記録が入った試合を、ファイル・端末の保存・`?data=` の 3 つの道で読み戻すと、得点・出来事・交代が、書き出す前と同じ" },
    source: "issue#181",
    checks: [
      { kind: "test", file: "liveui.test.mjs", name: "保存・復帰: 既存のバンドルへ載せて往復し、世界が bit 一致する" },
      { kind: "test", file: "liveui.test.mjs", name: "保存・復帰: 従来のバンドル（live なし）は今までどおり読める" },
      { kind: "test", file: "liveui.test.mjs", name: "保存・復帰: 時計の続きから再開できる" },
    ],
    note: "復帰した時計は必ず停止状態（読み込んだ瞬間に試合時刻が走り出さない）",
  },

  {
    id: "OPS-07", area: "ux", status: "held",
    text: "画面層は prompt/confirm/alert を使わず、端末内へ書くキーは登録制（保存機構を重複させない）",
    source: "指摘 2026-08-01",
    checks: [
      { kind: "test", file: "uicontract.test.mjs", name: "prompt/confirm/alert を使わない" },
      { kind: "test", file: "uicontract.test.mjs", name: "端末内へ書くキーは登録済みのものだけ" },
      { kind: "test", file: "uicontract.test.mjs", name: "操作要素には説明" },
    ],
    note: "prompt 等はスマホで使えずヘッドレス検証も止まる。保存キーの登録制は「既存の仕組みで足りないか」を一度考えさせるため",
  },

  {
    id: "LIVE-09", area: "ux", status: "open", issue: 263,
    text: "ライブは自チームの名簿で記録できる（名簿の作成・編集は既存のカスタム試合の経路を使う）。✎ で直した名前・背番号・ポジションは、次の出来事のあとも残る",
    gap: "名前を入れて始めたライブの途中で「カスタム」の試合を読み込むと、得点かシュートが在れば画面が止まる。コーナー・警告・退場だけなら、その記録がどちらのチームの物でもなくなる。"
      + "「▶ 開始」の前に得点を入れ、そのあと名前を入れて「この名簿ではじめる」を押すと、得点板が 1-0 から 0-0 に変わる（開発版 2026-12-25）",
    plan: [
      { kind: "todo", what: "名前を入れたライブの途中で「カスタム」の試合を読み込んでも、止まらず、名前と記録がそのまま残る" },
      { kind: "todo", what: "「▶ 開始」の前に入れた記録が、「この名簿ではじめる」のあとも、同じチームの記録として残る" },
    ],
    source: "issue#182",
    checks: [
      { kind: "test", file: "liveui.test.mjs", name: "名簿: cfg を差し替えても入力した記録は残る" },
      { kind: "test", file: "liveui.test.mjs", name: "名簿: 収録試合はライブの土台にしない" },
      { kind: "test", file: "liveroster.test.mjs", name: "#268 ライブ中の ✎: 直した名前・背番号・ポジションが、次の出来事・取り消し・閉じて「続きから」のあとも残る" },
      { kind: "test", file: "liveroster.test.mjs", name: "#268 背番号の直し: 入れてある記録の番号も、同じ選手に付いたまま替わる。相手チームの同じ番号は動かない" },
      { kind: "tool", cmd: "rpdx/tools/ui-probe.mjs" },
    ],
    note: "ライブ専用の名簿エディタは作らない。チーム名だけ画面から入れ、詳細は既存のカスタム試合とロスターの ✎ を使う",
  },

  {
    id: "LIVE-10", area: "ux", status: "held",
    text: "ライブは前半終了で自動的に止まり、「後半開始」で後半の先頭から進む（手動の時計合わせは従来どおり）",
    source: "issue#183",
    checks: [
      { kind: "test", file: "liveui.test.mjs", name: "ハーフタイム: 前半終了で自動的に止まり、後半開始で先頭から進む" },
      { kind: "test", file: "liveui.test.mjs", name: "ハーフタイム: 後半開始のあとは二度と自動停止しない" },
    ],
    note: "h1.end と h2.start は同じ時刻なので、時刻の比較だけで判断すると後半開始の直後にまた止まる（実機で発覚）",
  },

  {
    id: "TAC-09", area: "engine", status: "open", issue: 184,
    text: "GK の 90 分換算走行距離が実サッカーの範囲（3,000〜6,000m）に入る",
    gap: "GK の 90 分換算の走行距離は 943〜3,171m で、下限の 3,000m に届かない GK が居る（開発版 2026-08-05）",
    source: "issue#184",
    checks: [{ kind: "test", file: "gk.test.mjs", name: "GK: 歩き回りで走行距離が増える" }],
    plan: { kind: "todo", what: "収録 4 試合の全部の GK で、90 分換算の走行距離が 3,000〜6,000m" },
    note: "いまの試験は、歩き回りで距離が増えたこと（900m より上）を見ていて、3,000m は見ていない",
  },

  {
    id: "UX-03", area: "ux", status: "held", issue: 188,
    text: "PK カメラで、キッカー・GK・ゴールマウス左右端・クロスバー・ボールが 1 画面に入る",
    source: "issue#188",
    checks: [{ kind: "visual", scenario: "S5: PK カメラに要素が収まる" }],
    note: "縦画角は固定なので縦長の画面では横が切れる（実測 390×844 でポストが x=±1.15）。"
      + "ゴール幅 + 余白が横に収まる距離まで引くよう、アスペクトに応じて距離を決める。"
      + "判定は画素ではなく正規化デバイス座標（api.project）— 画素は GPU 差で揺れるうえ"
      + "「入っているか」を直接は測れない",
  },
  {
    id: "UX-04", area: "ux", status: "held", issue: 189,
    text: "PK を 1 本ずつ記録できる（蹴る前の観測・コース・○×）。保存はライブセッションに載せる",
    source: "issue#189",
    checks: [
      { kind: "test", file: "live.test.mjs", name: "PK: 1 本ずつ記録され、入力順に並び" },
      { kind: "test", file: "live.test.mjs", name: "PK: 保存と復元で記録が往復する" },
      { kind: "test", file: "live.test.mjs", name: "PK: 取り消しは PK の列だけを戻す" },
      { kind: "tool", cmd: "rpdx/tools/ui-probe.mjs" },
    ],
    note: "蹴る前の観測（助走側・GK の早い動き）を時刻つきで残す。結果だけでは「GK が早く倒れるか」"
      + "が後から見られない。集計は本数と母数のみ（§6: 確率を出さない）",
  },
  {
    id: "UX-05", area: "ux", status: "held", issue: 190,
    text: "PK コースの記録本数をゴールマウス上に表示し、凡例と配色を危険度と分ける",
    source: "issue#190",
    checks: [
      { kind: "test", file: "live.test.mjs", name: "PK: セルごとの本数が 0 と 1 で区別でき" },
      { kind: "test", file: "uicontract.test.mjs", name: "画面文言の「予測」「確率」は必ず否定とセット" },
      { kind: "tool", cmd: "rpdx/tools/ui-probe.mjs" },
    ],
    note: "既存の粒子場を再利用。粒の数＝本数（明るさではなく数で示すので 0 本には 1 粒も出ない）。"
      + "色は青緑で危険度（距離×人数×時間）と分け、凡例に「危険度の色とは別物」と母数を出す。"
      + "確率を出さないため Wilson 区間・標本数閾値は不要（#187 §6 の設計上の効き）",
  },
  {
    id: "UX-06", area: "ux", status: "held", issue: 191,
    text: "PK 戦の進行（5 本ずつ・打ち切り・サドンデス）と蹴る順番を、位置エンジンに載せずに扱う",
    source: "issue#191",
    checks: [
      { kind: "test", file: "live.test.mjs", name: "PK戦: 残り本数で追いつけなくなったら" },
      { kind: "test", file: "live.test.mjs", name: "PK戦: 5 本ずつで同点ならサドンデスへ入り" },
      { kind: "test", file: "live.test.mjs", name: "PK戦: 順番を変えても記録済みの本は" },
    ],
    note: "engine.mjs の差分ゼロ。エンジンは 22 人の連続な f(t)、PK 戦は 2 人の逐次離散イベントで"
      + "構造が違う（#179・#137 で、構造に合わないものを載せると較正済みレイヤーが壊れることを実測）。"
      + "成否の予測はしない — 記録から数えた結果だけを持つ",
  },
  {
    id: "OPS-08", area: "ops", status: "held", issue: 193,
    text: "視覚回帰の golden は 3D レンダリングだけを比較し、UI の変更で再ベースラインを要求しない",
    source: "issue#193",
    checks: [{ kind: "visual", scenario: "golden 差分（許容内）" }],
    note: "画面に出ているパネル類の矩形を実測して比較から外す。実測: マスク前 8〜10% → 後 0.90〜1.43%"
      + "（環境差の大半は UI の文字描画だった）。基準線が下がったぶん許容を 20% → 5% に締めた。"
      + "UI の変更（ボタンの余白）では落ちず、3D の退行（芝の色）では 78% で落ちることを注入で確認",
  },
  {
    id: "TAC-12", area: "engine", status: "held", issue: 196,
    text: "試合中の PK と PK 戦を別のデータとして持つ（互いの集計・順番・危険度を汚さない）",
    source: "issue#196",
    checks: [
      { kind: "test", file: "live.test.mjs", name: "試合中の PK: 試合時間を持ち、同じチームに連続で" },
      { kind: "test", file: "live.test.mjs", name: "PK 戦と試合中の PK が互いの集計・順番を汚さない" },
      { kind: "test", file: "live.test.mjs", name: "試合中の PK: 危険度に効く／PK 戦は効かない" },
      { kind: "test", file: "live.test.mjs", name: "試合 ID: 入力のどの項目を変えても世界が作り直される" },
      { kind: "test", file: "live222-ui.test.mjs", name: "試合中の PK の記録と取り消しは、作り直し → 保存 → 帯の順に 1 回ずつ" },
      { kind: "test", file: "uimodes.test.mjs", name: "試合中の PK: 記録と取り消しで、得点板がその場で変わる" },
      { kind: "test", file: "uimodes.test.mjs", name: "試合中の PK: キッカーと GK の一覧・見出し・集計・粒のゴール・記録が、どれも選んだチーム" },
    ],
    note: "決まった試合中の PK は、得点板に 1 点として入る。PK 戦の点は入らない（#265）。"
      + "試合中の PK は試合時間 t を持ち同じチームに連続で与えられ得る／PK 戦は順番 n で交互。"
      + "調査で「試合中の PK を表す型が存在しない」ことが分かり、既存の pk は実質 PK 戦のデータだった。"
      + "実装中に試合 ID のハッシュが項目を手で並べており scored/cell が漏れる不具合（#182 と同じ型）を"
      + "踏んだため、入力をまるごとハッシュに入れるよう変えた",
  },
  {
    id: "TAC-13", area: "engine", status: "held", issue: 214,
    text: "守備ブロックの読み出し（ライン高・中央閉鎖）は、どのピリオドでも自ゴールの側から測る",
    source: "issue#214",
    checks: [
      { kind: "test", file: "defense.test.mjs", name: "守備ブロックの高さ: どのピリオドでも、キーパーの居る側から測った高さと同じ" },
      { kind: "test", file: "defense.test.mjs", name: "向きの約束: 決勝の 106 分の得点の球は、守る側のキーパーの居る側に在る" },
      { kind: "test", file: "defense.test.mjs", name: "守備ブロックの値: 決勝は延長後半も自ゴールから・延長の無い 3 試合は前と同じ" },
      { kind: "test", file: "defense.test.mjs", name: "上の確かめが働いている: 向きの直しを戻すと落ち" },
    ],
    note: "延長後半は前半と同じ向きなので、「後半の始まりより後か」だけで決めると逆のゴールから測る。"
      + "向きは E.halfOf で決める。選手と球の動きには関わらない（読み取りだけ）",
  },
  {
    id: "UX-07", area: "ux", status: "held", issue: 197,
    text: "PK 戦は全画面モードで、危険度・タイムラインを消し、試合時刻を終端に置く",
    source: "issue#197",
    checks: [
      { kind: "tool", cmd: "rpdx/tools/ui-probe.mjs" },
      { kind: "test", file: "uiprobe.test.mjs", name: "#262 PK 戦: 危険度の欄と時間軸が残るか、試合時刻が終わりでなければ、指摘に出る" },
    ],
    limit: "危険度と時間軸の欄が消えることを、本物の画面で見るのは、幅の広い画面（1280×800 など）で ui-probe を動かしたときだけ。"
      + "スマホの大きさでは、2 つとも PK 戦に入る前から閉じているので、消えることは見ていない（残れば落ちることは、作り物の画面の試験で見る）。試合時刻は、どの大きさでも見る",
    note: "入るときに試合時刻・カメラ・フォーカス・再生状態を預かり、抜けたら戻す。"
      + "隠したパネルは inert でタブ順から外す（#42: display:none だけだとフォーカスが body へ飛ぶ）。"
      + "Esc で抜けられる。**品質ティア（#152）には触らない** — 消すのはモードの判断であり描画予算の"
      + "判断ではない。実測: 格子と ○× が 320/360/390px でスクロールなしに収まる",
  },
  {
    id: "UX-08", area: "ux", status: "held", issue: 201,
    text: "アディショナルタイムを試合中に入力でき、終端と保存へ反映される",
    source: "issue#201",
    checks: [
      { kind: "test", file: "live.test.mjs", name: "AT: 変更すると終端が動き、入力済みの記録は" },
      { kind: "test", file: "bundle.test.mjs", name: "バンドル: アディショナルタイムが往復する" },
    ],
    note: "実際のロスタイムは試合終盤に発表されるので、試合中に変えられる必要がある。"
      + "着手時に「バンドルの customMatch に added が無く、往復で既定値へ戻る」潜在バグを発見して同時に修正"
      + "（実測 終端 6180 → 5820 秒）。記録は live.withCfg が保持する",
  },
  {
    id: "UX-09", area: "ux", status: "held", issue: 202,
    text: "自作の試合で延長戦を行える（後半終了で選び、延長前半・延長後半へ進む）。ライブの延長で入れた出来事は、時計どおりの時刻・「分」・攻める向きで記録される",
    source: "issue#202",
    checks: [
      { kind: "test", file: "live.test.mjs", name: "延長: 未指定なら従来どおり" },
      { kind: "test", file: "live.test.mjs", name: "延長: 後半終了で止まり、延長前半・延長後半へ順に進む" },
      { kind: "test", file: "live.test.mjs", name: "延長: 途中で延長を足しても記録が失われず" },
      { kind: "test", file: "bundle.test.mjs", name: "バンドル: 延長の有無と延長の AT が往復する" },
      { kind: "test", file: "live222.test.mjs" },
      { kind: "test", file: "live222-order.test.mjs", name: "延長を選ぶ前と後で、後半の終わりの 60 秒より前が変わらない" },
    ],
    note: "エンジンは #141 で h3/h4 に一般対応済みだったので、生成経路とピリオド進行だけを足した。"
      + "#183 のハーフタイム処理（h2 専用）を、どのピリオド境界でも効く形へ一般化。"
      + "復帰時に開始済みピリオドの印を引き継がないと、同じ区切りで何度も止まる"
      + "。#222: 記録にピリオドの印を持たせ、延長の記録がすべて 90:00 に入る不具合を直した。延長を選ぶと、後半の最後の約 60 秒の動きと「分」の書き方は変わる",
  },
  {
    id: "UX-10", area: "ux", status: "open", issue: 240,
    text: "試合が終わって同点なら、延長するか／PK 戦へ進むかをその場で選べ、選ぶと PK 戦モードへ移る",
    gap: "同点で終わりの時刻に達しただけでは、選ぶボタンが出ない。ほかのボタンを 1 回押すと出る（開発版 2026-12-22）",
    plan: { kind: "todo", what: "延長なしの試合でも、延長のあとでも、同点で終わりに達し、何も押さずに待つと、選ぶボタンが出る（実際のブラウザー）" },
    source: "issue#203",
    checks: [
      { kind: "test", file: "live.test.mjs", name: "終端: 最後のピリオドの終端と同点かを返す" },
      { kind: "test", file: "live.test.mjs", name: "区切り: 時計を先へ飛ばしても" },
      { kind: "tool", cmd: "rpdx/tools/ui-probe.mjs" },
    ],
    note: "live.matchEnd は事実（終端か・同点か・スコア）だけを返し、決めるのは UI。"
      + "prompt/confirm は使わず画面内の操作で選ばせる。最初の選択肢へフォーカスを移す（#42）。"
      + "一度断られたら聞き直さない。実機で「時計を先へ飛ばすと次のピリオドを取り違える」不具合"
      + "（下限だけで判定していた）を発見して修正",
  },
  {
    id: "UX-11", area: "ux", status: "held", issue: 198,
    text: "PK 戦を単独の JSON として書き出し・読み込みでき、チーム名と選手名を同梱する",
    source: "issue#198",
    checks: [
      { kind: "test", file: "bundle.test.mjs", name: "PK 戦: 単独 JSON で往復し、チーム名と選手名を同梱する" },
      { kind: "test", file: "bundle.test.mjs", name: "PK 戦: 別の文書や壊れた記録を受け付けない" },
      { kind: "test", file: "bundle.test.mjs", name: "PK 戦: 試合のバンドルは従来どおり読める" },
    ],
    note: "書き出しの機構は既存と同じ（Blob）。増やすのは文書の種類（kind: rpdx-shootout）だけ"
      + "（#181「保存の仕組みは既にある。新しい保存機構を足してはいけない」）。"
      + "試合データを持たない相手にも渡せるよう自己完結させる（customMatch と同じ考え方）",
  },
  {
    id: "UX-12", area: "ux", status: "held", issue: 199,
    text: "複数の PK 戦をまたいで選手ごとに本数を数える（順位付けをしない・端末内のみ）",
    source: "issue#199",
    checks: [
      { kind: "test", file: "live.test.mjs", name: "蓄積: 複数の PK 戦をまたいで選手ごとに合算する" },
      { kind: "test", file: "live.test.mjs", name: "蓄積: 同一性はチーム名＋選手名" },
      { kind: "test", file: "uicontract.test.mjs", name: "端末内へ書くキーは登録済みのものだけ" },
    ],
    note: "蓄積の単位は #198 の PK 戦の文書そのもの（新しい形式は作らない）。保存箱は 1 つで"
      + "見え方を導出する。安定した選手 ID が無い（チーム名・選手名・背番号はすべて編集可能）ため、"
      + "チーム名＋選手名で紐づけ「名前を変えると別人」と画面に明示する。自動の名寄せは、"
      + "別人を合算したときに気づけないので採らない。並びはチーム名→選手名（§6: 順位付けをしない）",
  },
  {
    id: "UX-19", area: "ux", status: "held", issue: 292,
    text: "得点のスローの途中で時刻を動かすと、動かした先から、元の速さと視点で続く。編集を始めると、見えていたコマのまま俯瞰で開く",
    source: "issue#292",
    checks: [
      { kind: "test", file: "uiseek.test.mjs", name: "#292 スローの途中で時刻を動かすと、元の速さと元の視点に戻り、札が消える（前・次・時間軸・矢印・イベントの行）" },
      { kind: "test", file: "uiseek.test.mjs", name: "#292 スローの途中で時刻を動かすと、前へも後ろへも押した所へ行き、そこから元の速さで進む" },
      { kind: "test", file: "uiseek.test.mjs", name: "#292 スローを止めたすぐあとに時刻を動かすと、止まったまま、押した所に居る" },
      { kind: "test", file: "uiseek.test.mjs", name: "#292 スローの間に何も押さなければ、元の時刻・速さ・視点に戻って進む" },
      { kind: "test", file: "uiseek.test.mjs", name: "#292 スローの途中で停止しても、試合を替えても、札・速さ・視点が残らない" },
      { kind: "test", file: "uiseek.test.mjs", name: "#292 スローの途中で編集を始めると、見えていたコマを俯瞰で開き、次のコマでも時刻と視点が動かない" },
      { kind: "test", file: "uiseek.test.mjs", name: "#292 時刻を書く所は、決めた所だけ（利用者が動かす操作は seek を通す）" },
    ],
  },
  {
    id: "UX-20", area: "ux", status: "held", issue: 296,
    text: "試合の終わりで「▶ 再生」か空白のキーを押すと、始めから再生する。終わりに着いただけ・終わりの時刻の URL を開いただけでは戻らない。ライブの間は、押しても時刻は時計のまま",
    source: "issue#296",
    checks: [
      { kind: "test", file: "uiseek.test.mjs", name: "#296 試合の終わりで「▶ 再生」か空白のキーを押すと、始めから再生する（延長なし・延長あり・自作の試合）" },
      { kind: "test", file: "uiseek.test.mjs", name: "#296 終わりに着いたら止まったままで、自分からは始めに戻らない" },
      { kind: "test", file: "uiseek.test.mjs", name: "#296 終わりの時刻の URL を開いただけでは、始めに戻らない" },
      { kind: "test", file: "uiseek.test.mjs", name: "#296 ライブの間は、終わりで押しても時刻が時計のまま" },
      { kind: "test", file: "uiseek.test.mjs", name: "#296 再生と停止を替える所は、決めた所だけ（人が押す操作は togglePlay を通す）" },
    ],
  },
  {
    id: "POL-01", area: "docs", status: "held", issue: 187,
    text: "PK コース記録は事実（記録）層として扱い、確率・次の 1 本・順位付けを表示しない",
    source: "issue#187",
    checks: [
      { kind: "test", file: "uicontract.test.mjs", name: "統治文書に PK コース記録の特則がある" },
      { kind: "test", file: "uicontract.test.mjs", name: "画面文言の「予測」「確率」は必ず否定とセット" },
      { kind: "test", file: "uicontract.test.mjs", name: "「傾向がある」「次は」の断定を画面文言に入れない" },
    ],
    note: "確率を出さない設計にすることで、少ない標本から確率を作る問題が構造的に発生しない"
      + "（1 試合で PK は 5 本、同じ選手なら 1 本）",
  },
  {
    id: "POL-02", area: "docs", status: "held", issue: 187,
    text: "記録してよい場と、データ取得の適法性の責任範囲を README と統治文書に明示する",
    source: "issue#187",
    checks: [{ kind: "test", file: "uicontract.test.mjs", name: "統治文書に PK コース記録の特則がある" }],
    note: "公式戦・練習試合など観戦が認められている場のみ。他チームの練習の偵察は対象外。"
      + "取得の適法性は利用者の責任で、本ツールは責任を負わない",
  },

  /* ---------------- 外から来るデータの扱い ---------------- */
  {
    id: "SEC-01", area: "security", status: "held",
    text: "外から来た文字は文字として表示し、処理として動かさない",
    source: "README#シナリオの JSON 往復（不正 JSON は安全に拒否）",
    checks: [
      { kind: "test", file: "markup.test.mjs", name: "文字の位置では 5 つの記号（& < > と 2 種の引用符）をすべて変換する" },
      { kind: "test", file: "markup.test.mjs", name: "putMarkup は印付きの値だけを書き、ただの文字列や同じ形の物は断る" },
      { kind: "test", file: "markup.test.mjs", name: "style 属性の中には cssColor / cssNum の値だけを入れられる" },
      { kind: "test", file: "secscan.test.mjs", name: "HTML という並びは、書き込み口の中の 3 か所だけ" },
      { kind: "test", file: "secscan.test.mjs", name: "画面へ書く所が一覧（WRITE_SITES）と一致する" },
      { kind: "test", file: "secscan.test.mjs", name: "外から読む所が一覧（EXTERNAL_READS）と一致し、通る確認が書いてある" },
      { kind: "test", file: "inputs.test.mjs", name: "アプリが書き出したもの（書く側の関数から作った、省いた形・空の形を含む）を 1 件も断らない" },
      { kind: "test", file: "inputs.test.mjs", name: "PK の蓄積: 合わない記録は表示からだけ除き、足すときは元の文字列を 1 バイトも変えない" },
      { kind: "test", file: "inputs.test.mjs", name: "陣形の数は 1 チーム 200 個まで: 超える文書は、どちらの形・どちらのチームでも、数の入った訳 1 つで断る" },
      { kind: "test", file: "subsedit.test.mjs", name: "陣形を足す: 200 個の仮定の後ろに足すと、数の入った訳で断り、もらった仮定をそのまま返す。足したあとに 200 個までなら通る" },
      { kind: "test", file: "markup.test.mjs", name: "書いてよい要素は決まった 14 種だけで、注釈や宣言も書けない" },
      { kind: "test", file: "markup.test.mjs", name: "固定部分の最後が < なら例外にする" },
      { kind: "test", file: "secscan.test.mjs", name: "書き込み口と style は、決まった名前と決まった形でだけ使う" },
      { kind: "test", file: "secscan.test.mjs", name: "外とのやり取りの口は決まった所だけで、数も決まっている" },
      { kind: "tool", cmd: "rpdx/tools/sec-probe.mjs" },
      { kind: "test", file: "secprobe-ci.test.mjs" },
      { kind: "test", file: "secfields.test.mjs" },
      { kind: "test", file: "ci-jobs.test.mjs" },
    ],
    limit: "種類の違うファイル（「編集」の「保存」で作った、配置だけの物など）は、断られずに、別の仮定として開くことがある（#309）。文字が処理として動くわけではない",
    note: "画面へ書くのは RPDX.markup の口だけ（値の位置を見分けて変換し、色と数は決まった形だけ）。"
      + "形の決まった欄は 5 つの入口で確かめ、形の合わない文書は理由を示して断る。断った端末内の保存は元のまま書き出せる",
  },
  {
    id: "SEC-02", area: "security", status: "held",
    text: "読み込んだあとの画面は、外部と通信せず、組み込みのプログラム以外を動かさない",
    source: "README#シナリオの JSON 往復（読み込んだあとの画面は、外部と通信せず）・RESPONSIBLE_ANALYSIS#6",
    checks: [
      { kind: "test", file: "csp.test.mjs", name: "埋め込みの script 要素の数と指紋の数が同じで、すべて一致する" },
      { kind: "test", file: "csp.test.mjs", name: "製品の制限は、指紋の所を除いて決めた全文と 1 字ずつ同じ" },
      { kind: "test", file: "csp.test.mjs", name: "既定を引き継がない項目と、外へつながる項目を明示している" },
      { kind: "test", file: "csp.test.mjs", name: "meta は charset の直後にあり、最初の style 要素と script 要素より前" },
      { kind: "test", file: "secscan.test.mjs", name: "外とのやり取りの口は決まった所だけで、数も決まっている" },
      { kind: "tool", cmd: "rpdx/tools/sec-probe.mjs" },
      { kind: "test", file: "secprobe-ci.test.mjs" },
      { kind: "test", file: "secfields.test.mjs" },
      { kind: "test", file: "ci-jobs.test.mjs" },
    ],
    note: "単一ファイルの <meta> に読み込みの制限（Content Security Policy）を入れる。スクリプトと style 要素は組み立て時の指紋だけを許し、"
      + "通信・画像・フォント・埋め込みはすべて断る。計算役は blob: だけ",
  },

  /* ---------------- 画面の全体 ---------------- */
  {
    id: "UX-01", area: "ux", status: "open", issue: [207, 209, 274, 279, 281],
    text: "スマホ（縦・横向き）のタッチ端末で、全画面のタップ標的が 44px 以上・文字 11px 以上・コントラスト AA を満たす",
    gap: "縦の画面では、「編集」の帯の字が 1〜2 字ずつの縦書きになり、帯が画面の半分より多くを覆う（#274）。"
      + "390×844 では、時間軸の速さのボタン 5 つは、×1 の一部しか見えず、残りの 4 つは隠れていて押せない（#207。開発版 2026-12-31）。"
      + "交代の一覧の、チームの頭文字の札は 9.5px（CSS からの計算。画面では未確認。#281）。"
      + "一部の小さい文字は、背景との比が計算で 2.56〜4.20 で、基準の 4.5 に届かない（説明の文・小見出し・「推定」の札など。#279）。"
      + "検査は、押す物の字だけを見ていて、濃淡の付いた背景の上の文字の比を読み誤る（#209。開発版 2026-12-25）",
    plan: [
      { kind: "todo", what: "縦の幅で編集を開いた形を測る（帯のボタンが全部押せて、帯の高さが画面の半分以下。#274）" },
      { kind: "todo", what: "時間軸の速さの全部を、横に送らずに選べる（390×844 と、320・360 の幅と、横向き。#207）" },
      { kind: "todo", what: "交代の一覧の札を含めて、画面に出る文字が 11px 以上（#281）" },
      { kind: "todo", what: "押す物のほかの文字も、背景との比を見る（#279）" },
      { kind: "todo", what: "濃淡の付いた背景の上の文字の比を、正しく読む（#209）" },
    ],
    source: "issue#105",
    checks: [
      { kind: "tool", cmd: "rpdx/tools/ui-probe.mjs" },
      { kind: "test", file: "uiprobe.test.mjs", name: "#262 測れなかった形: 6 つとも終了 2 で、画面の名前と訳が終わりの行の下に出る" },
      { kind: "test", file: "uicontract.test.mjs", name: "編集の間だけ得点板を出さず、編集の帯は左右の ≡ ◫ を避ける" },
      { kind: "test", file: "uicontract.test.mjs", name: "縦の画面・パソコン・タブレットでは、足した決まりが 1 つも当たらない" },
      { kind: "test", file: "uicontract.test.mjs", name: "端に付く物は全部、余白の分だけ内へ入る" },
    ],
    note: "縦（390×844）で 13 画面、横向き（844×390 と 932×430）で 20 画面ずつを（指の送りを見る回も 1 つに数える）、pointer:coarse / hover:none を再現して実測。測れなかった画面は、合格に数えない（#262）。"
      + "ピンチズーム/2本指パンは実装済み。#195: 画面ごとに「開いた目的を果たす操作部」を宣言し、"
      + "スクロールせずに見えていることまで見る（一覧はスクロールしてよい／操作盤はさせない）。" + REACH_NOTE + "。"
      + "#297: 横向き（高さ 460px 以下・指）は、幅の広い機種もスマホの並びにする。--w=844 --h=390 と --w=932 --h=430 でも測る",
  },
  {
    id: "UX-02", area: "ux", status: "waived",
    text: "配色・レイアウトの美観",
    source: "—",
    why: "主観であり自動判定に向かない。視覚回帰（VIS-01）で「前回と変わっていないこと」だけを担保する",
  },
];

export const AREAS = ["engine", "danger", "layers", "data", "render", "ux", "build", "security"];
