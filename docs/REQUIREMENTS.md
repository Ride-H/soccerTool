# 要件と検証手段の対応表

このツールが「約束していること」と「それを何が検証しているか」の一覧。
`rpdx/spec/requirements.mjs` が正で、この表は `node rpdx/tools/trace.mjs --md` で生成する。

- **担保**: 現に満たしていて、検証手段（テスト／視覚回帰／ツール）がある
- **未充足**: まだ満たしていない。対応 Issue と「満たしたとき何で検証するか」を必ず持つ
- **対象外**: 意図的に自動検証しない（理由を明記）

画面キャプチャ（視覚回帰）は「前回と同じに描けているか」しか見ない。約束の大半は
数値の検査でしか担保できないので、検証手段の中心はテストとツールに置いている。
時間軸に沿った破綻は `node rpdx/tools/replay-eval.mjs`（リプレイ評価）で見る。

| ID | 区分 | 約束 | 状態 | 検証手段 |
|---|---|---|---|---|
| DET-01 | engine | 純関数 f(t): どの時刻を叩いても同一世界（スクラブ・ジャンプ・順序非依存）（例外: 同じ時刻でも、それまでにどの計算をしたかで、位置がずれることがある。ずれの大きさは、ボールでは、動き出してから約 1 秒の間に最大 3.6m（収録した 4 試合で測った値）、選手では、ボールの持ち手が替わるちょうどその時刻だけ、最大 14.6m（収録した 4 試合と、もしもの試合 4 つで測った値）。選手のずれは、再生中にはほぼ見えず、その時刻で止めたときに出ることがある見込み（画面では未確認）。#223 で直す） | 未充足（#223） | engine.test.mjs 「決定論: 同一時刻の二重評価が完全一致」<br>property.test.mjs 「生成シナリオ空間で決定論」<br>property.test.mjs 「スクラブ順序非依存」<br>cachekey.test.mjs 「結果が付く前に描いた時刻を、付いたあとに描き直しても、別に作った世界と同じ位置」<br>cachekey-exit.test.mjs 「中身が同じ別の物体で幾何のみモードを替えても、前のモードの結果が出ない」<br>cachekey-app.test.mjs 「短い印が同じになる別の編集でも、曲線が混ざらない」<br>workercurve.test.mjs 「仮定を渡して返った危険度の線が、画面の側の計算と全部の点で同じ」 |
| DET-02 | engine | 乱数を使わない（描画層に Math.random を残さない・位相とテクスチャはシード化） | 担保 | visualgate.test.mjs 「決定論契約: 描画層（app/*.mjs）に Math.random を残さない」<br>visualgate.test.mjs 「決定論契約: 位相・テクスチャがシード化されている」 |
| DET-03 | engine | 世界状態ダイジェストが golden と一致（意図しない挙動変化の検出） | 担保 | golden.test.mjs 「golden: 世界状態ダイジェストがスナップショットと一致」 |
| PHY-01 | engine | 選手の速度上限 ≤9.9m/s を構成的に保証（ライブの試合では超えることがある — README の「ライブ実況（#180）」の項） | 担保 | engine.test.mjs 「速度上限: 全選手 9.9m/s 以下」<br>property.test.mjs 「生成シナリオ空間で速度上限」<br>periodspeed.test.mjs 「表示の速さ: どのピリオドの始まりでも、出ている全員が 9.9m/s 以下」 |
| PHY-02 | engine | 常時 11 人×2 チーム・GK 各 1・全員ピッチ内・支配率合計 100%・顔ぶれは、先発・交代・退場と同じ（同じ分につないだ交代と、陣形を変えたあとに背番号を替えた自作の試合を除く。#288 ほか） | 担保 | engine.test.mjs 「常時11人×2チーム・全員ピッチ内」<br>property.test.mjs 「生成シナリオ空間で保存則」<br>rostermembers.test.mjs 「先発 ＋ 残っている交代 − 退場 と同じ」 |
| PHY-03 | engine | ボールは瞬間移動しない（0.1s で ≤5m）・チェーン境界でも C0 連続 | 担保 | ballphysics.test.mjs 「ballAt: 全走査で 0.1s ステップ移動 ≤ 5m」<br>ballphysics.test.mjs 「リスタート解放はセグメント終端までに完了し境界がC0連続」 |
| PHY-04 | engine | ボールのバウンドとマグヌス曲がりが決定論・端点（アンカー時刻）を保存 | 担保 | ballphysics.test.mjs 「bounceHeight: 端点で接地・頂点が h・反発でピークが e² 減衰」<br>ballphysics.test.mjs 「端点（アンカー時刻）でマグヌス曲がりは0」<br>branchsweep.test.mjs 「engine.ballBounceHeight: 全区間で 0.11m 以上」 |
| PHY-05 | engine | 選手同士がすり抜けない（最小ペア距離を保つ相互分離） | 担保 | engine.test.mjs 「#39: 高速化（基礎位置メモ+空間ハッシュ）後も世界はビット同一」 |
| REC-01 | data | 背番号・XI・交代・警告・得点が公式記録どおり（収録全試合） | 担保 | data.test.mjs<br>packs.test.mjs |
| REC-02 | engine | 全ゴールの直前に危険度が CRITICAL へ到達する（較正） | 担保 | danger.test.mjs 「較正: 実試合の3失点はすべて直前にCRITICAL」 |
| REC-03 | engine | 実測支配率と ±3% で整合する | 担保 | chain.test.mjs |
| REC-04 | engine | 得点者がシュート地点に到達している（イベントと座標の整合） | 担保 | engine.test.mjs 「ゴール再現: 得点者がシュート地点に到達している」 |
| TAC-01 | engine | 最終ラインが 1 枚として同期し、局面で上下する | 担保 | offsideline.test.mjs 「最終ラインが合意 x へ同期」<br>offsideline.test.mjs 「ラインは局面で上下」 |
| TAC-02 | engine | オフサイド境界・判定が規則どおり（2nd-last 守備者×ボール） | 担保 | offsideline.test.mjs 「offsideLineAt/isOffsidePos の整合」 |
| TAC-03 | engine | 協調プレスが点灯し、最近接守備者が寄せる・2 番手がパスレーンを消す | 担保 | pressing.test.mjs 「trigger: 決定論・点灯率2〜20%」<br>pressing.test.mjs 「トリガ点灯中は最近接守備者が平均≤5.5mまで寄せる」<br>pressing.test.mjs 「cover shadow」 |
| TAC-04 | engine | GK が角度を圧縮し、至近の脅威ほど前へ出る（自ゴール半径内・ボールを追い越さない） | 担保 | gk.test.mjs 「GKは常に自ゴール半径内・ボールを追い越さない」<br>gk.test.mjs 「角度圧縮」<br>gk.test.mjs 「至近ほど飛び出す」 |
| TAC-05 | engine | 疲労が終盤の平均速度を落とし、交代した選手との差が出る | 担保 | engine.test.mjs 「疲労モデル: 出場時間とともに増加・交代INはフレッシュ」 |
| TAC-06 | engine | 自陣 30m 以内を相手が持つとき、非GK 7 人以上がボールより後方にいる | 担保 | shape.test.mjs 「ブロック復帰: 押し込まれた時」 |
| TAC-07 | engine | ミドルブロックの厚みが 18–35m、ライン間距離が 6–16m に収まる | 未充足（#137） | shape.test.mjs 「shape-gate v1: 全試合の形状帯」 |
| TAC-08 | engine | 最終ライン高さが試合平均 22–55m、攻撃時 35–55m に入る | 未充足（#138） | shape.test.mjs 「shape-gate v1: 全試合の形状帯」 |
| TAC-10 | engine | 形状の基準値はすべて出典を持ち、局面の窓と出典の窓が一致している | 担保 | shape.test.mjs 「帯の定義: すべての基準値に出典」<br>ツール rpdx/tools/shape-probe.mjs |
| TAC-11 | engine | 「守備時に何人がボールより後方へ戻るか」をボール深さ別に測れている（全員は戻らない） | 担保 | shape.test.mjs 「後方人数: ボール深さ別に測れていて」 |
| RO-01 | layers | 解釈レイヤー（危険度/PSY/戦術/守備）は世界状態を書き換えない | 担保 | layers.test.mjs<br>defense.test.mjs 「読み取り専用・決定論: 呼び出し前後で世界不変」 |
| RO-02 | danger | 危険度 6 モジュールが [0,100] に収まり、単調性（距離・ゴール距離）を持つ | 担保 | danger.test.mjs 「v2モジュール: 6モジュール」<br>danger.test.mjs 「距離-危険度: 守備者が近づくほど危険度が下がる」<br>danger.test.mjs 「脅威面 T(x,y): ゴール距離に単調」 |
| RO-03 | ux | 編集（シナリオ what-if）は元の記録を書き換えない・保存/再読込で復元できる | 担保 | editframe.test.mjs<br>bundle.test.mjs<br>subsedit.test.mjs 「ショック得点: 追加してから取り消すと元のシナリオへ戻る」 |
| VIS-01 | render | 主要カメラ（放送/戦術/追従/シネマ）が破綻せず描画される | 担保 | 視覚 broadcast_t1732<br>視覚 tactical_t1732<br>視覚 follow_t1732<br>視覚 cinematic_shadow_t1732 |
| VIS-02 | render | 選手は 1 枚の連続メッシュ（25 ボーン）で、関節で表面が連続する | 担保 | skinmesh.test.mjs<br>chargait.test.mjs 「骨格: ボーンの親子と名前表が整合する」 |
| VIS-03 | render | 骨格の体節比が人体標準に収まる（頭身・関節高さ・四肢長） | 担保 | chargait.test.mjs 「比率: 関節高さと体節長が人体の標準比に収まる」 |
| VIS-04 | render | 接地: 足が地面に乗り、沈まない/浮かない（どの歩容・どの速度でも） | 担保 | chargait.test.mjs 「接地: 足は地面に乗り、ロールしても沈まない/浮かない」<br>chargait.test.mjs 「プラント: 接地足は footPlace の目標に厳密に居る」 |
| VIS-05 | render | 素肌は顔・腕・手・腿で同じ材質（膝下だけソックス） | 担保 | charmesh.test.mjs<br>chargait.test.mjs 「肌: 顔/腕/手/腿が同じ素肌 ID・膝下だけソックス」 |
| VIS-06 | render | 品質ティアが端末性能で自動決定され、重いフレームが続くと段階的に軽くなる | 担保 | quality2.test.mjs 「init(): 環境をブラウザから収集する」<br>quality2.test.mjs 「tick(): 初期化前は何もしない・重い/軽いフレームで段階が上下する」 |
| OPS-01 | build | 単一 HTML・依存ゼロでビルドできる（外部 CDN を参照しない） | 担保 | build.test.mjs 「#38 build: rpdx-core タグ = 計算層のみ（DOM非依存）・app 層は core の後」<br>build.test.mjs 「#212 build: 壊れたソースとひな形は、決めた段で、場所を出して止まる」<br>build.test.mjs 「#212 build: いまのソースは止まらず、検査は出来る物を変えない」<br>build.test.mjs 「#212 build: ファイルの最後の ; が抜けても、次のファイルとつながらない」<br>build.test.mjs 「#212 build: 誤りを画面に出す見張りは、計算より前の独立したタグだけに在る」<br>build.test.mjs 「#212 build: 見張りは、誤りの文・版・行と桁を帯に出し、読み込みの画面の文を替える」<br>build.test.mjs 「#212 build: 誤りの行が取れない形でも、場所を出して止まる」<br>build.test.mjs 「#212 build: 検査で止まったら、前に出来た dist を書き替えない」 |
| OPS-02 | build | ロジック層のカバレッジが行 99% / 分岐 90% / 関数 98% を下回らない | 担保 | ツール rpdx/tools/coverage.sh |
| OPS-03 | build | 収録試合のリプレイが実時間で破綻しない（危険度・保持・助言が連続で NaN を出さない） | 担保 | ツール rpdx/tools/replay-eval.mjs |
| OPS-04 | engine | 交代・退場でスロットが割り当て直されても、ピッチに残る選手が瞬間移動しない | 担保 | outage.test.mjs 「退場後の交代はスロットのスワップだけ」<br>outage.test.mjs 「退場の瞬間もシェイプ切替のブレンドが効く」<br>ツール rpdx/tools/replay-eval.mjs |
| OPS-05 | engine | 選手の速度上限 9.9m/s を、どの局面でも 1 フレームも超えない（0.25 秒刻みの全走査） | 未充足（#178） | property.test.mjs 「名簿変更の前後で位置が飛ばない」 |
| OPS-06 | engine | 形状の判定は 3 値（帯の中／帯の外／測れていない）で、標本不足が「基準内」に化けない | 担保 | shape.test.mjs 「標本不足で判定できない組み合わせが増えていない」<br>ツール rpdx/tools/shape-probe.mjs |
| LIVE-01 | engine | ライブの時計は壁時計の純関数（開始・中断・再開・中継への同期が決定論） | 担保 | live.test.mjs 「時計: 開始・一時停止・再開・中継への同期が壁時計の純関数」 |
| LIVE-02 | engine | 入力（得点・シュート・CK・交代）が世界と解釈レイヤーへ反映される・試合の中でいちばん後の記録を 1 つずつ取り消せる | 担保 | live.test.mjs 「反映: 入力した得点はスコア・イベント・危険度に効く」<br>live.test.mjs 「交代: 入力した交代が名簿へ反映される」<br>live.test.mjs 「入力: イベントと交代は時刻順に保たれ」<br>live222.test.mjs<br>live222-order.test.mjs 「同じ時刻の交代 2 つ（a→b・b→c）は、入れた順に当てる」<br>pkgoal.test.mjs |
| LIVE-03 | engine | ライブで出来事を入力しても、既に見た過去（入力時刻 − PRE_ROLL より前）の軌道を変えない（前後半では、コーナーのあとに次の出来事を入れると守れないことがある。#242） | 担保 | live.test.mjs 「因果: 入力しても PRE_ROLL 秒より前の世界は 1mm も変わらない」<br>live222-past.test.mjs 「あとから足しても、60 秒より前は変わらない」 |
| LIVE-04 | ux | ライブ実況モードに入る/出る手段があり、出ると、開く前の試合・時刻・仮定・編集に戻る。ライブ中であることが画面から一目で分かる | 担保 | liveui.test.mjs 「ライブモードの開始と終了」<br>uimodes.test.mjs 「開いて得点を入れて閉じると、開く前の試合・時刻・仮定・名簿の札・目線・画角に、画面ごと戻る」<br>uimodes.test.mjs 「編集の途中で開くと編集は閉じ、閉じると、動かした位置と「元に戻す」が続きに戻る」<br>uimodes.test.mjs 「一覧か「既定に戻る」で開く前の試合を選ぶと、閉じたときと同じに戻る」 |
| LIVE-11 | ux | 試合を替えたとき、前の試合の編集・選手の編集の欄・ライブ・PK の画面が残らない | 担保 | uimodes.test.mjs 「編集を開いたまま替えても、画面が止まらず、編集が残らない」<br>uimodes.test.mjs 「選手・試合・仮定・名簿を替えると欄が閉じ、書きかけが在ったときだけ知らせる」<br>uimodes.test.mjs 「別の試合へ替えるとライブが終わる。記録を保存できないときだけ、替えずに訳を出す」<br>uimodes.test.mjs 「PK の全画面のまま閉じても、試合を替えても、PK の画面が残らない」 |
| UX-13 | ux | 選手の編集は、開いたときの選手と仮定だけに入り、退場の札と入る時刻が同じ | 担保 | uimodes.test.mjs 「開いたときの試合・仮定・選手と 1 つでも違えば、入れずに閉じて訳を出す」<br>uimodes.test.mjs 「退場は、札・入る時刻・知らせの 3 つが同じ時刻になる」 |
| UX-15 | ux | 横向きのスマホで選手の欄かライブを開いても、ピッチが残りの幅に見え、試合中の PK のチーム・コース・結果を送らずに押せる | 担保 | uicontract.test.mjs 「右の欄（選手の欄・ライブの操作）の幅と、残した幅に収める物の場所」<br>uicontract.test.mjs 「ライブの帯の中（知らせ・保存できていない 1 行・試合中の PK の並び）」<br>ツール rpdx/tools/ui-probe.mjs |
| UX-16 | ux | 横向きのスマホで、ライブの交代・時計合わせ・アディショナルタイムの欄が、開いた直後に送らずに押せる。縦とパソコンの並びと動きは替わらない（知らせの字だけ替わる） | 担保 | uimodes.test.mjs 「#333 横向きのライブ: 交代・時計合わせ・アディショナルタイムの欄は、開いた直後も、入る選手の段が出た直後も、見出し・番号・終わりのボタンを送らずに押せる」<br>uimodes.test.mjs 「#333 横向きのライブ: 押した物がその場所から無くなったら、0.4 秒は帯のどのボタンも効かない。残っていれば待たない」<br>uimodes.test.mjs 「#333 縦とパソコンのライブ: 帯の送りを 1 度も書かず、続けて押せる」<br>ツール rpdx/tools/ui-probe.mjs |
| UX-17 | ux | スマホの並びでは、名簿と短い交代の一覧の上から指で送っても、引き出しが動く | 担保 | uicontract.test.mjs 「#337 スマホの並びでは、名簿と交代の一覧の上からの送りを引き出しへ渡し、ほかの幅では一覧の中で止める」<br>ツール rpdx/tools/ui-probe.mjs |
| LIVE-05 | ux | 中継に合わせて時計を操作できる（開始・一時停止・再開・時刻合わせ） | 担保 | liveui.test.mjs 「時計の操作が session へ反映される」 |
| LIVE-06 | ux | 得点・シュート・CK・交代・カードをその場で入力でき、試合の中でいちばん後の記録を取り消せる（何を消したかが画面に出る） | 担保 | liveui.test.mjs 「イベント入力と取り消し」<br>live222-ui.test.mjs 「取り消しの知らせに、消えた記録の種類・チーム・時刻が出る」 |
| LIVE-07 | ux | ライブ操作の標的は 44px 以上・他の要素に覆われない・文字は 11px 以上・コントラスト AA | 担保 | ツール rpdx/tools/ui-probe.mjs |
| LIVE-08 | ux | ライブの入力は既存のバンドルへ載って保存・復帰・共有できる（専用の保存機構を作らない） | 担保 | liveui.test.mjs 「保存・復帰: 既存のバンドルへ載せて往復し、世界が bit 一致する」<br>liveui.test.mjs 「保存・復帰: 従来のバンドル（live なし）は今までどおり読める」<br>liveui.test.mjs 「保存・復帰: 時計の続きから再開できる」 |
| OPS-07 | ux | 画面層は prompt/confirm/alert を使わず、端末内へ書くキーは登録制（保存機構を重複させない） | 担保 | uicontract.test.mjs 「prompt/confirm/alert を使わない」<br>uicontract.test.mjs 「端末内へ書くキーは登録済みのものだけ」<br>uicontract.test.mjs 「操作要素には説明」 |
| LIVE-09 | ux | ライブは自チームの名簿で記録できる（名簿の作成・編集は既存のカスタム試合の経路を使う）。✎ で直した名前・背番号・ポジションは、次の出来事のあとも残る | 担保 | liveui.test.mjs 「名簿: cfg を差し替えても入力した記録は残る」<br>liveui.test.mjs 「名簿: 収録試合はライブの土台にしない」<br>liveroster.test.mjs 「#268 ライブ中の ✎: 直した名前・背番号・ポジションが、次の出来事・取り消し・閉じて「続きから」のあとも残る」<br>liveroster.test.mjs 「#268 背番号の直し: 入れてある記録の番号も、同じ選手に付いたまま替わる。相手チームの同じ番号は動かない」<br>ツール rpdx/tools/ui-probe.mjs |
| LIVE-10 | ux | ライブは前半終了で自動的に止まり、「後半開始」で後半の先頭から進む（手動の時計合わせは従来どおり） | 担保 | liveui.test.mjs 「ハーフタイム: 前半終了で自動的に止まり、後半開始で先頭から進む」<br>liveui.test.mjs 「ハーフタイム: 後半開始のあとは二度と自動停止しない」 |
| TAC-09 | engine | GK の 90 分換算走行距離が実サッカーの範囲（3,000〜6,000m）に入る | 未充足（#184） | gk.test.mjs 「GK: 歩き回りで走行距離が増える」 |
| UX-03 | ux | PK カメラで、キッカー・GK・ゴールマウス左右端・クロスバー・ボールが 1 画面に入る | 担保 | 視覚 S5: PK カメラに要素が収まる |
| UX-04 | ux | PK を 1 本ずつ記録できる（蹴る前の観測・コース・○×）。保存はライブセッションに載せる | 担保 | live.test.mjs 「PK: 1 本ずつ記録され、入力順に並び」<br>live.test.mjs 「PK: 保存と復元で記録が往復する」<br>live.test.mjs 「PK: 取り消しは PK の列だけを戻す」<br>ツール rpdx/tools/ui-probe.mjs |
| UX-05 | ux | PK コースの記録本数をゴールマウス上に表示し、凡例と配色を危険度と分ける | 担保 | live.test.mjs 「PK: セルごとの本数が 0 と 1 で区別でき」<br>uicontract.test.mjs 「画面文言の「予測」「確率」は必ず否定とセット」<br>ツール rpdx/tools/ui-probe.mjs |
| UX-06 | ux | PK 戦の進行（5 本ずつ・打ち切り・サドンデス）と蹴る順番を、位置エンジンに載せずに扱う | 担保 | live.test.mjs 「PK戦: 残り本数で追いつけなくなったら」<br>live.test.mjs 「PK戦: 5 本ずつで同点ならサドンデスへ入り」<br>live.test.mjs 「PK戦: 順番を変えても記録済みの本は」 |
| OPS-08 | ops | 視覚回帰の golden は 3D レンダリングだけを比較し、UI の変更で再ベースラインを要求しない | 担保 | 視覚 golden 差分（許容内） |
| TAC-12 | engine | 試合中の PK と PK 戦を別のデータとして持つ（互いの集計・順番・危険度を汚さない） | 担保 | live.test.mjs 「試合中の PK: 試合時間を持ち、同じチームに連続で」<br>live.test.mjs 「PK 戦と試合中の PK が互いの集計・順番を汚さない」<br>live.test.mjs 「試合中の PK: 危険度に効く／PK 戦は効かない」<br>live.test.mjs 「試合 ID: 入力のどの項目を変えても世界が作り直される」<br>live222-ui.test.mjs 「試合中の PK の記録と取り消しは、作り直し → 保存 → 帯の順に 1 回ずつ」<br>uimodes.test.mjs 「試合中の PK: 記録と取り消しで、得点板がその場で変わる」<br>uimodes.test.mjs 「試合中の PK: キッカーと GK の一覧・見出し・集計・粒のゴール・記録が、どれも選んだチーム」 |
| TAC-13 | engine | 守備ブロックの読み出し（ライン高・中央閉鎖）は、どのピリオドでも自ゴールの側から測る | 担保 | defense.test.mjs 「守備ブロックの高さ: どのピリオドでも、キーパーの居る側から測った高さと同じ」<br>defense.test.mjs 「向きの約束: 決勝の 106 分の得点の球は、守る側のキーパーの居る側に在る」<br>defense.test.mjs 「守備ブロックの値: 決勝は延長後半も自ゴールから・延長の無い 3 試合は前と同じ」<br>defense.test.mjs 「上の確かめが働いている: 向きの直しを戻すと落ち」 |
| UX-07 | ux | PK 戦は全画面モードで、危険度・タイムラインを消し、試合時刻を終端に置く | 担保 | ツール rpdx/tools/ui-probe.mjs |
| UX-08 | ux | アディショナルタイムを試合中に入力でき、終端と保存へ反映される | 担保 | live.test.mjs 「AT: 変更すると終端が動き、入力済みの記録は」<br>bundle.test.mjs 「バンドル: アディショナルタイムが往復する」 |
| UX-09 | ux | 自作の試合で延長戦を行える（後半終了で選び、延長前半・延長後半へ進む）。ライブの延長で入れた出来事は、時計どおりの時刻・「分」・攻める向きで記録される | 担保 | live.test.mjs 「延長: 未指定なら従来どおり」<br>live.test.mjs 「延長: 後半終了で止まり、延長前半・延長後半へ順に進む」<br>live.test.mjs 「延長: 途中で延長を足しても記録が失われず」<br>bundle.test.mjs 「バンドル: 延長の有無と延長の AT が往復する」<br>live222.test.mjs<br>live222-order.test.mjs 「延長を選ぶ前と後で、後半の終わりの 60 秒より前が変わらない」 |
| UX-10 | ux | 試合が終わって同点なら、延長するか／PK 戦へ進むかをその場で選べ、選ぶと PK 戦モードへ移る | 担保 | live.test.mjs 「終端: 最後のピリオドの終端と同点かを返す」<br>live.test.mjs 「区切り: 時計を先へ飛ばしても」<br>ツール rpdx/tools/ui-probe.mjs |
| UX-11 | ux | PK 戦を単独の JSON として書き出し・読み込みでき、チーム名と選手名を同梱する | 担保 | bundle.test.mjs 「PK 戦: 単独 JSON で往復し、チーム名と選手名を同梱する」<br>bundle.test.mjs 「PK 戦: 別の文書や壊れた記録を受け付けない」<br>bundle.test.mjs 「PK 戦: 試合のバンドルは従来どおり読める」 |
| UX-12 | ux | 複数の PK 戦をまたいで選手ごとに本数を数える（順位付けをしない・端末内のみ） | 担保 | live.test.mjs 「蓄積: 複数の PK 戦をまたいで選手ごとに合算する」<br>live.test.mjs 「蓄積: 同一性はチーム名＋選手名」<br>uicontract.test.mjs 「端末内へ書くキーは登録済みのものだけ」 |
| POL-01 | docs | PK コース記録は事実（記録）層として扱い、確率・次の 1 本・順位付けを表示しない | 担保 | uicontract.test.mjs 「統治文書に PK コース記録の特則がある」<br>uicontract.test.mjs 「画面文言の「予測」「確率」は必ず否定とセット」<br>uicontract.test.mjs 「「傾向がある」「次は」の断定を画面文言に入れない」 |
| POL-02 | docs | 記録してよい場と、データ取得の適法性の責任範囲を README と統治文書に明示する | 担保 | uicontract.test.mjs 「統治文書に PK コース記録の特則がある」 |
| SEC-01 | security | 外から来た文字は文字として表示し、処理として動かさない | 担保 | markup.test.mjs 「文字の位置では 5 つの記号（& < > と 2 種の引用符）をすべて変換する」<br>markup.test.mjs 「putMarkup は印付きの値だけを書き、ただの文字列や同じ形の物は断る」<br>markup.test.mjs 「style 属性の中には cssColor / cssNum の値だけを入れられる」<br>secscan.test.mjs 「HTML という並びは、書き込み口の中の 3 か所だけ」<br>secscan.test.mjs 「画面へ書く所が一覧（WRITE_SITES）と一致する」<br>secscan.test.mjs 「外から読む所が一覧（EXTERNAL_READS）と一致し、通る確認が書いてある」<br>inputs.test.mjs 「アプリが書き出したもの（書く側の関数から作った、省いた形・空の形を含む）を 1 件も断らない」<br>inputs.test.mjs 「PK の蓄積: 合わない記録は表示からだけ除き、足すときは元の文字列を 1 バイトも変えない」<br>inputs.test.mjs 「陣形の数は 1 チーム 200 個まで: 超える文書は、どちらの形・どちらのチームでも、数の入った訳 1 つで断る」<br>subsedit.test.mjs 「陣形を足す: 200 個の仮定の後ろに足すと、数の入った訳で断り、もらった仮定をそのまま返す。足したあとに 200 個までなら通る」<br>markup.test.mjs 「書いてよい要素は決まった 14 種だけで、注釈や宣言も書けない」<br>markup.test.mjs 「固定部分の最後が < なら例外にする」<br>secscan.test.mjs 「書き込み口と style は、決まった名前と決まった形でだけ使う」<br>secscan.test.mjs 「外とのやり取りの口は決まった所だけで、数も決まっている」<br>ツール rpdx/tools/sec-probe.mjs<br>secprobe-ci.test.mjs<br>ci-jobs.test.mjs |
| SEC-02 | security | 読み込んだあとの画面は、外部と通信せず、組み込みのプログラム以外を動かさない | 担保 | csp.test.mjs 「埋め込みの script 要素の数と指紋の数が同じで、すべて一致する」<br>csp.test.mjs 「製品の制限は、指紋の所を除いて決めた全文と 1 字ずつ同じ」<br>csp.test.mjs 「既定を引き継がない項目と、外へつながる項目を明示している」<br>csp.test.mjs 「meta は charset の直後にあり、最初の style 要素と script 要素より前」<br>secscan.test.mjs 「外とのやり取りの口は決まった所だけで、数も決まっている」<br>ツール rpdx/tools/sec-probe.mjs<br>secprobe-ci.test.mjs<br>ci-jobs.test.mjs |
| UX-01 | ux | スマホ（縦・横向き）のタッチ端末で、全画面のタップ標的が 44px 以上・文字 11px 以上・コントラスト AA を満たす（縦の「編集」は #274、縦の時間軸の速さは #207 まで除く） | 担保 | ツール rpdx/tools/ui-probe.mjs<br>uicontract.test.mjs 「編集の間だけ得点板を出さず、編集の帯は左右の ≡ ◫ を避ける」<br>uicontract.test.mjs 「縦の画面・パソコン・タブレットでは、足した決まりが 1 つも当たらない」<br>uicontract.test.mjs 「端に付く物は全部、余白の分だけ内へ入る」 |
| UX-02 | ux | 配色・レイアウトの美観 | 対象外 | 主観であり自動判定に向かない。視覚回帰（VIS-01）で「前回と変わっていないこと」だけを担保する |

