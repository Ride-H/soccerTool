# コントリビューション・ブランチ運用

RPD-X は **依存ゼロ・単一 HTML・決定論** を大前提とします。この前提を崩す変更は受け付けません。

## ブランチモデル

```
feature/*  ──PR──►  dev  ──PR──►  main  ──►  GitHub Pages（自動デプロイ）
   機能単位          統合         保護・公開       ライブ
```

| ブランチ | push | CI | 結合条件 |
|---|---|---|---|
| **main** | 直接 push 禁止（PR のみ） | PR で必須・合格必須 | **CI 合格 + レビュー承認** |
| **dev** | 直接 push 可 | push で即実行・失敗は自動フラグ Issue | — |
| **feature/\*** | 直接 push 可（粗いコミット可） | push で即実行 | 枝と PR の `Test & build` が 2 つとも合格したら **dev** へ結合（くわしくは下の 4） |

- `main` への直接 push・force push・ブランチ削除は保護ルールで禁止。
- `main` の結合は必ず PR 経由で、`Test & build` チェック合格 + 1 承認が必要。
- `dev` の CI が落ちると `ci-failure` ラベルの Issue が自動で立ちます（復旧後に手動クローズ）。

## 変更の流れ

```bash
# 1) dev から機能ブランチを切る
git switch dev && git pull
git switch -c feature/<短い説明>

# 2) 作業（粗いコミットで可）
node --test rpdx/test/*.test.mjs     # ローカルで先に緑を確認
node rpdx/build.mjs

# 3) push → CI 実行
git push -u origin feature/<短い説明>

# 4) dev へ PR（枝がいまの dev に合っていれば、CI を待たずに開いてよい）
#    結合は、枝と PR の Test & build が 2 つとも合格し、dev の CI も合格しているとき（Part 1/3〜3/3 の合格だけでは結合しない）
gh pr create --base dev --head feature/<短い説明>

# 5) dev で束ねてから、main へ PR（レビュー + CI 合格で結合 → 自動デプロイ）
gh pr create --base main --head dev
```

## 受け入れの前提（不可侵）

- **依存ゼロ**: 追加の npm パッケージ・外部 CDN・外部フォント/画像を持ち込まない。
- **決定論**: 位置・危険度・PSY 等はすべて時刻 `t` の純関数（同じ入力→同じ出力）。
- **速度上限 ≤ 9.9 m/s** を目標に作り、超える所を増やさない。`node --test` が見るのは決まった時刻と場面だけで、
  合格しても、上限を守った証拠にはならない（いま超えている所は [docs/REQUIREMENTS.md](docs/REQUIREMENTS.md) の PHY-01）。
- **事実とモデルの区別**: 記録データとモデル推定は明確に分離して表示する
  （[docs/RESPONSIBLE_ANALYSIS.md](docs/RESPONSIBLE_ANALYSIS.md)）。
- **テスト緑**: `node --test rpdx/test/*.test.mjs` が全通過すること。

新しい試合・チーム・選手の追加は [docs/MATCH_PACKS.md](docs/MATCH_PACKS.md) の手順に従ってください。

## 視覚回帰ゲート（golden 画像）の更新ルール（#153）

CI は `node rpdx/test/visual/smoke.mjs` で **視覚スモーク**（決定論固定時刻のスクリーンショットに対する
存在チェック＋golden 画像との許容差比較）を実行します。

- **golden（`rpdx/test/visual/golden/*.png`）は「意図的な視覚変更」の PR でのみ更新**してください。
  **正準環境は CI（linux・Chrome for Testing 固定版）**です — 更新手順:
  1. 視覚変更を push → CI の golden 差分が落ちる（想定どおり）
  2. 失敗した run のアーティファクト `visual-smoke-out` から実レンダリング（`out/*.png`）を取得
     （`gh run download <run-id> -n visual-smoke-out`）
  3. 内容をレビューし、`golden/` へ差し替えて **PR 本文に更新理由を明記**して commit → CI 緑
  意図しない差分の場合は golden を上書きせず、原因（メッシュ割れ・法線・カメラ・色）を先に直します。
- ローカル（macOS 等）は、文字の多いパネルを比較から外しても、描画の環境差で 1% 前後（実測 0.90〜1.43%）
  ずれるため、golden 比較の許容は **5%** です（linux は、手元でも CI でも 2.5%。存在チェックは全OSで同じ）。
  `UPDATE_GOLDEN=1` でのローカル生成は
  自分の環境での回帰確認用で、**commit する golden は CI アーティファクト由来**にしてください。
- スモークは依存ゼロ（Node 組込み WebSocket + CDP 生プロトコル + 公式配布 Chrome）です。
  ローカル実行は `CHROME_BIN` で Chrome を指定できます（例: macOS の Chrome.app）。
  Chrome を動かす試験（`smoke.mjs`・`rpdx/tools/ui-probe.mjs`・`rpdx/tools/sec-probe.mjs`）は **Node 22 以上**が要ります。
  カバレッジ門（`rpdx/tools/coverage.sh`）は、CI と同じ Node 22 の新しい版か、それより上で動かしてください。
