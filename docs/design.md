# Podcast Player 設計

利用者から見た動作は [仕様](spec.md) を参照してください。

## コードの責務

| コード                                       | 責務                                                                                                                       |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `catalog.ts`                                 | 新着の抽出、プレイリストの並べ替え、番組削除時の状態計算。新着の期間判定には呼び出し元から現在時刻を渡す。                 |
| `use-library.ts`、`feeds.ts`                 | 購読と更新を管理し、RSSを正規化した番組データに変換する。更新時は登録URLを保ち、既存のエピソードIDが変わるのを防ぐ。       |
| `playback-rules.ts`、`use-playback.ts`       | シークと連続再生の計算、音声要素の操作、再生位置の更新。選択中の項目が削除されたら、連続再生の位置と音声ソースも解除する。 |
| `download-manager.ts`、`downloads.ts`        | プレイリストと音声キャッシュを同期する。書き込み中に削除された項目は、書き込み完了を待ってキャッシュを消す。               |
| `app.tsx`、`library-views.tsx`、`player.tsx` | 画面と操作をつなぐ。番組のエピソード行は展開時だけ描画し、ミニプレイヤーと詳細画面は同じ音声要素を共有する。               |

本番の直接依存は `react` と `react-dom` です。依存を追加する場合は、標準APIで実装・保守するコストと、ライセンス、更新頻度、間接依存を比較します。

## 保存形式

状態はオリジンごとの `localStorage` に保存します。番組、プレイリスト、再生状態、音量はJSON、最終更新時刻と表示タブは文字列です。サーバー側に購読情報や再生履歴を保存するデータベースはありません。

| キー                             | 保存内容                                                                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `podcast-player:shows:v1`        | 番組の配列。各番組に登録URL、番組名、任意の画像URL、取得済みエピソードを持つ。                                                                     |
| `podcast-player:playlist:v1`     | 表示・再生順のエピソード配列。各項目の `downloadReleased` が真なら音声キャッシュの保持対象から外れる。旧データでこの項目がなければ真として読む。   |
| `podcast-player:v1`              | 選択中の `episodeId` と、エピソードID別の `episodes`。各項目の `position` は秒、`played` は再生済みかどうか。履歴がなければそれぞれ `0`、`false`。 |
| `podcast-player:last-refresh:v1` | 新着の更新を最後に試みた時刻。Unix時刻のミリ秒。                                                                                                   |
| `podcast-player:view:v1`         | 最後に表示したタブの識別子。`shows`、`latest`、`playlist` のいずれかを文字列で保存。                                                               |
| `podcast-player:volume:v1`       | 0〜1の数値。未保存または無効な値は1として読む。                                                                                                    |

- 旧形式の `positions` と `played` は初回読み込み時に同じキーの新形式へ移行します。保存に失敗した場合は旧データが残り、次回の読み込みで再試行します。
- エピソードIDは `JSON.stringify([登録URL, GUID])` です。GUIDがない場合は音声URLを使います。配信時刻 `publishedAt` はUnix時刻のミリ秒です。
- 保存済みデータを読み込むときは、番組とプレイリスト項目を個別に検証します。無効なRSS URLや音声URLが含まれていても、有効な番組や項目は復元します。
- 音声本体は Cache Storage の `podcast-player:audio:v1` に、エピソードIDでひも付けて保存します。再生時は保存した音声からBlob URLを作ります。プレイリスト追加時に永続ストレージを要求し、許可されれば容量不足時の自動消去を抑えます。番組画像の再利用は通常のブラウザHTTPキャッシュと配信元のキャッシュ設定に依存します。
- 番組削除は、プレイリスト、再生状態、番組一覧の順に保存します。途中で失敗した場合は、書き込み済みの値を元に戻す処理を試みます。

## RSS・音声中継

- RSSと音声はブラウザからの直接取得を先に試みます。直接取得に失敗した場合は、同じオリジンのWorkerへRSS URLや音声URLをPOSTします。RSSの直接取得でHTTPエラーが返った場合は、そのエラーを表示します。
- Workerは公開HTTPSの宛先とリダイレクト先を検査します。音声中継はRSSの音声エンクロージャに掲載されたURLに限定し、応答形式と転送量を検査します。RSSは4 MiB、音声は512 MiBまでです。回数制限はCloudflareの拠点ごとに適用され、1分あたりIP単位で20件、拠点全体で120件です。PRプレビューは本番と別の回数制限カウンターを使います。
- Viteの開発・プレビューではループバックからのRSS・音声中継を受け付けます。どちらもリダイレクトの各段階で公開IPv4を確認し、検証済みのアドレスへ接続します。音声中継では `saxes` でRSSを解析し、音声エンクロージャに掲載されているURLだけを取得します。
- RSSの解析時は不正なアンパサンドを補正して再試行し、有効な音声URLを持つ項目を取り込みます。

## 検証とデプロイ

| 層   | コマンド                | 主な対象                                                             |
| ---- | ----------------------- | -------------------------------------------------------------------- |
| 単体 | `pnpm test:unit`        | 新着の7日境界、並び順、シークや削除の計算                            |
| 結合 | `pnpm test:integration` | 保存と復元、部分的な書き込み失敗、キャッシュ削除、中継のアクセス制限 |
| E2E  | `pnpm test:e2e`         | 番組登録、連続再生、再生中・一時停止中の削除、幅320pxでの表示        |

`pnpm test` は単体・結合をまとめて実行します。`pnpm test:coverage` はV8で計測し、HTMLレポートを `coverage/index.html` に出力します。番組・保存・音声キャッシュの処理と中継サーバーを合わせて、文・分岐・関数・行のどれかが80%を下回るとCIが失敗します。Reactコンポーネントとブラウザで実行されるフックはPlaywrightのE2Eで検証し、その実行結果はV8レポートに合算しません。

ローカルのE2Eは、`pnpm build` と `pnpm exec playwright install chromium` のあとに実行します。配信元との手動疎通には [Mark Tonight NTRのRSS](https://anchor.fm/s/10c0ff8b8/podcast/rss) を使います。

単体・結合テストは対象モジュールと同じ `src/` または `server/` に置き、ビルドされたアプリをブラウザで操作するE2Eは `e2e/` に置きます。CIでは単体・結合をまとめてカバレッジを計測し、ChromiumのE2Eは別ジョブで並行実行します。`verify` は両ジョブの成功を必須にします。E2Eが失敗した場合はHTMLレポート、トレース、スクリーンショットを保存します。

GitHub Actionsの `verify` は、整形・lint、型チェック、単体・結合テストとカバレッジ判定、Alloyのモデル検査、本番ビルド、ChromiumのE2Eを実行します。変更はPR経由で `main` にマージし、Cloudflare Workers Buildsが `wrangler.jsonc` に従って `dist/` と中継用Workerを配信します。PRのプレビューと `main` の本番ビルドは別のチェックです。

CodeQLはPR、`main` へのpush、週1回の定期実行でJavaScript・TypeScriptとGitHub Actionsのワークフローを解析します。解析結果はGitHubの「Security and quality」のCode scanningに送ります。

PRの `verify` ではDependency Reviewも実行します。依存関係の差分に重大度 `high` 以上の既知の脆弱性が含まれる場合に失敗します。GitHubの依存関係グラフが検査対象を提供します。

### Alloyによる再生完了のモデル検査

[`playlist-completion.als`](playlist-completion.als) は、再生完了の直前と直後を最大5話で比較します。再生済みの記録と新着・プレイリスト・音声キャッシュからの削除、残る項目の順番、次話の選択を検査します。途中の話から次へ進む例と、最後の話で停止する例も探索します。ブラウザや実装との対応はE2Eテストで確認します。

[Alloy 6.2.0のJAR](https://github.com/AlloyTools/org.alloytools.alloy/releases/tag/v6.2.0) とJava 17以降で実行できます。リポジトリ直下で以下を実行し、2件の `check` が `UNSAT`、2件の `run` が `SAT` になることを確認します。再実行する場合は別の出力先を指定してください。CIではJARのSHA-256と各コマンドの結果を検証します。

```sh
java -jar org.alloytools.alloy.dist.jar exec -c CompletionUpdatesEveryView -n -t none -o .alloy/views docs/playlist-completion.als
java -jar org.alloytools.alloy.dist.jar exec -c CompletionPreservesOrderAndAdvances -n -t none -o .alloy/order docs/playlist-completion.als
java -jar org.alloytools.alloy.dist.jar exec -c completeFromMiddle -n -t none -o .alloy/middle docs/playlist-completion.als
java -jar org.alloytools.alloy.dist.jar exec -c completeLast -n -t none -o .alloy/last docs/playlist-completion.als
```

依存更新は `renovate.json` でnpm系の更新PRを対象とし、通常は公開から3日経過した版を提案します。メジャー更新を含め、GitHubの必須チェック `verify` が通れば自動マージの対象です。`pnpm-workspace.yaml` は直接・間接依存に公開後4320分の条件を適用します。GitHubの脆弱性アラートに対する修正は待機せず、Renovateが修正版に限ってpnpmの例外を追加します。脆弱性修正のPRにも必須CIが適用されます。
