# Podcast Player 設計

利用者から見た動作は [仕様](spec.md) を参照してください。

## コードの責務

| コード                                                      | 責務                                                                                                                       |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `catalog.ts`                                                | 新着の抽出、プレイリストの並べ替え、番組削除時の状態計算。新着の期間判定には呼び出し元から現在時刻を渡す。                 |
| `use-library.ts`、`feeds.ts`                                | 購読と更新を管理し、RSSを正規化した番組データに変換する。更新時は登録URLを保ち、既存のエピソードIDが変わるのを防ぐ。       |
| `playback-rules.ts`、`use-playback.ts`                      | シークと連続再生の計算、音声要素の操作、再生位置の更新。選択中の項目が削除されたら、連続再生の位置と音声ソースも解除する。 |
| `download-manager.ts`、`audio-retention.ts`、`downloads.ts` | プレイリストと音声キャッシュを同期する。再生完了後は30分保持し、手動削除時は書き込み完了を待って消去する。                 |
| `use-media-session.ts`                                      | 端末のメディア操作とプレイヤーをつなぎ、OSに曲名と再生状態を伝える。                                                       |
| `app.tsx`、`library-views.tsx`、`player.tsx`                | 画面と操作をつなぐ。番組のエピソード行は展開時だけ描画し、ミニプレイヤーと詳細画面は同じ音声要素を共有する。               |

本番の直接依存は `react` と `react-dom` です。依存を追加する場合は、標準APIで実装・保守するコストと、ライセンス、更新頻度、間接依存を比較します。

## 保存形式

状態はオリジンごとの `localStorage` に保存します。番組、プレイリスト、再生状態はJSON、最終更新時刻と表示タブは文字列です。サーバー側に購読情報や再生履歴を保存するデータベースはありません。

| キー                             | 保存内容                                                                                                                                           |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `podcast-player:shows:v1`        | 番組の配列。各番組に登録URL、番組名、任意の画像URL、取得済みエピソードを持つ。                                                                     |
| `podcast-player:playlist:v1`     | 表示・再生順のエピソード配列。追加時に再生に必要な項目だけを保存。`downloadReleased` が明示的に `false` の回だけ音声を自動取得する。               |
| `podcast-player:v1`              | 選択中の `episodeId` と、エピソードID別の `episodes`。各項目の `position` は秒、`played` は再生済みかどうか。履歴がなければそれぞれ `0`、`false`。 |
| `podcast-player:last-refresh:v1` | 番組・新着に共通するRSS更新を最後に開始した時刻。Unix時刻のミリ秒。                                                                                |
| `podcast-player:view:v1`         | 最後に表示したタブの識別子。`shows`、`latest`、`playlist` のいずれかを文字列で保存。                                                               |

- エピソードIDは `JSON.stringify([登録URL, GUID])` です。GUIDがない場合は音声URLを使います。配信時刻 `publishedAt` はUnix時刻のミリ秒です。
- 保存済みデータを読み込むときは、番組とプレイリスト項目を個別に検証します。無効なRSS URLや音声URLが含まれていても、有効な番組や項目は復元します。
- 音声本体は Cache Storage の `podcast-player:audio:v1` に、エピソードIDでひも付けて保存します。再生時は保存した音声からBlob URLを作ります。プレイリスト追加時に永続ストレージを要求し、許可されれば容量不足時の自動消去を抑えます。番組画像の再利用は通常のブラウザHTTPキャッシュと配信元のキャッシュ設定に依存します。
- 一時保持の期限はエピソードIDをキーに `podcast-player:audio-retention:v1` に保存し、プレイリストへ再追加するとその項目の期限だけを削除します。保存に失敗した期限変更は開いているページ内で維持します。期限切れはページ稼働中のタイマーか次回起動時に消去します。番組削除時は一時保持中のファイルも消去します。
- RSS更新結果は応答時点の保存済み購読一覧に反映します。別タブで削除された番組を復元せず、追加された番組を保持します。
- 番組削除は、プレイリスト、再生状態、番組一覧の順に保存します。途中で失敗した場合は、書き込み済みの値を元に戻す処理を試みます。

## 圏外での起動

ビルド時にViteがHTML・JS・CSSの整合性情報を `/sw.js` に埋め込みます。Service Workerは `podcast-player:shell:` で始まる版別キャッシュに一括保存し、取得や検証が失敗すると旧版を維持します。トップ画面のナビゲーションと同一オリジンの対象JS・CSSだけに応答します。音声、RSS、画像、チャプター、APIの保存処理は引き受けません。

通信復帰時には更新を確認し、表示中の画面は維持します。オンラインで通常の再読み込みを行うと、制御下のタブはプレイヤーを作る前に最大3秒だけ更新を待ちます。取得と整合性検証を終えた新版にだけ有効化を依頼し、制御が切り替わったらそのタブだけを内部で一度再読み込みします。ループ防止にはタブ内の `sessionStorage` を使います。圏外・失敗・時間切れでは手元の画面を使い、後から再読み込みしません。

Service Workerの切り替えは同じオリジンの他タブにも及びます。既に読み込んだ画面や音声はそのまま動作し、他タブへ再読み込みを強制しません。有効化時に古い画面用キャッシュだけを削除します。`pnpm dev` では登録しません。ビルド版の検証には開発用と別のポートを使います。

## RSS・音声中継

- RSSと音声はブラウザからの直接取得を先に試みます。直接取得に失敗した場合は、同じオリジンのWorkerへRSS URLや音声URLをPOSTします。RSSの直接取得でHTTPエラーが返った場合は、そのエラーを表示します。
- Workerは公開HTTPSの宛先とリダイレクト先を検査します。音声中継はRSSの音声エンクロージャに掲載されたURLに限定し、応答形式と転送量を検査します。RSSは8 MiB、音声は512 MiBまでです。回数制限はCloudflareの拠点ごとに適用され、1分あたりIP単位で20件、拠点全体で120件です。
- Viteの開発・プレビューではループバックからのRSS・音声中継を受け付けます。どちらもリダイレクトの各段階で公開IPv4を確認し、検証済みのアドレスへ接続します。音声中継では `saxes` でRSSを解析し、音声エンクロージャに掲載されているURLだけを取得します。
- RSSの解析時は不正なアンパサンドを補正して再試行し、有効な音声URLを持つ項目を取り込みます。

## 検証とデプロイ

`pnpm check` でBiome、型検査、未使用ファイルの検査を実行します。`pnpm check:files` は Git の追跡対象を調べるため、新しいファイルは `git add` してから確認してください。

| 層   | コマンド                | 主な対象                                                             |
| ---- | ----------------------- | -------------------------------------------------------------------- |
| 単体 | `pnpm test:unit`        | 新着の7日境界、並び順、シークや削除の計算                            |
| 結合 | `pnpm test:integration` | 保存と復元、部分的な書き込み失敗、キャッシュ削除、中継のアクセス制限 |
| E2E  | `pnpm test:e2e`         | 番組登録、連続再生、再生中・一時停止中の削除、幅320pxでの表示        |

`pnpm test` は単体・結合をまとめて実行します。`pnpm test:coverage` はV8で計測し、HTMLレポートを `coverage/index.html` に出力します。番組・保存・音声キャッシュの処理と中継サーバーを合わせて、文・分岐・関数・行のどれかが80%を下回るとCIが失敗します。Reactコンポーネントとブラウザで実行されるフックはPlaywrightのE2Eで検証し、その実行結果はV8レポートに合算しません。

ローカルのE2Eは、`pnpm build` と初回の `pnpm exec playwright install chromium` のあとに `pnpm test:e2e` で実行します。RSS・音声・チャプターはテストデータを使うため、外部配信元の状態に左右されません。Playwrightは `127.0.0.1:4173` で新しいプレビューサーバーを起動します。既存のサーバーを誤って検証しないよう、起動前にそのポートを空けてください。実際の配信元への疎通は別に、公開RSSのURLをアプリに登録して確認します。

単体・結合テストは対象モジュールと同じ `src/` または `server/` に置き、ビルドされたアプリをブラウザで操作するE2Eは `e2e/` に置きます。CIでは単体・結合をまとめてカバレッジを計測し、ChromiumのE2Eは別ジョブで並行実行します。`verify` は両ジョブの成功を必須にします。E2Eが失敗した場合はHTMLレポート、トレース、スクリーンショットを保存し、失敗箇所をGitHubのチェックにも表示します。

GitHub Actionsの `verify` は、整形・lint、型チェック、単体・結合テストとカバレッジ判定、配信条件のテスト、本番ビルド、ChromiumのE2Eを実行します。変更はPR経由で `main` にマージします。PR では配信せず、公開プレビュー URL は `preview_urls: false` で無効にします。

CodeQL（Default setup）はPR、`main` へのpush、週1回の定期実行でJavaScript・TypeScriptとGitHub Actionsのワークフローを解析します。解析結果はGitHubの「Security and quality」のCode scanningに送ります。

`main` へのマージには、必須チェック `verify` に加えて [CodeQL merge protection](https://github.com/ttokutake/podcast-player/rules/29561045) が適用されます。CodeQLの解析ジョブが成功しても、PRで新たに検出したアラートが次の基準に該当するとマージできません。解析中や必要な結果がない場合もマージは保留されます。

GitHubのリポジトリで **Settings → Rules → Rulesets → New ruleset → New branch ruleset** を開き、対象を `main`、Enforcement status を **Active** にします。**Require code scanning results** で **CodeQL** を追加し、**Security alerts** を **High or higher**、**Alerts** を **Errors** に設定して保存します。

PRの `verify` ではDependency Reviewも実行します。依存関係の差分に重大度 `high` 以上の既知の脆弱性が含まれる場合に失敗します。GitHubの依存関係グラフが検査対象を提供します。

### 本番配信と復旧

[CI](../.github/workflows/ci.yml) の `publish` は保護された `main` への push の初回実行だけが対象です。`verify` と同じ SHA の CodeQL 成功を確認し、E2E 済みの `dist/`、ドライランで生成した中継 Worker、`wrangler.jsonc` を同じ実行から受け取ります。配信を直列化し、直前に重複ビルドと `main` の更新がないことを確認して、再ビルドせず Wrangler で配信します。

配信条件の検査スクリプトだけを対象 SHA から取得し、配信物は別の `site/` に展開します。配信用の認証情報は最後の Wrangler 実行時だけ渡します。CI の「Test deployment checks」と同じコマンドで、実際の API を呼ばずに待機・中止の条件を確認できます。

GitHub の Repository Variables に `CLOUDFLARE_ACCOUNT_ID` を設定します。`main` 限定の GitHub Environment `cloudflare-production` にシークレット `CLOUDFLARE_DEPLOY_TOKEN` を設定します。[アカウントトークン](https://developers.cloudflare.com/workers/authorization/) は Individual Workers の `podcast-player` だけに Editor を付与します。

配信後は Worker のバージョンメッセージと SHA、公開画面、RSS・音声中継を確認します。失敗や応答不明時は配信履歴を確認します。復旧時は `main` の更新を止め、進行中の配信が終了してから [Deployments → Rollback](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/) で正常な版に戻し、修正を PR で反映します。

Service Worker導入前の版へ戻す場合、`/sw.js` の削除だけでは登録済みの処理が残ります。正常版の資材と同じ配信に、同じURLで `self.addEventListener("install", e => e.waitUntil(self.skipWaiting()));` だけの[復旧用スクリプト](https://developer.chrome.com/docs/workbox/remove-buggy-service-workers#deploy-a-no-op-service-worker)を含めます。JavaScriptとして200で返し、`fetch` 処理・強制再読み込み・サイトデータ削除は行いません。既存端末がオンラインで更新を取得した後、次の通常アクセスで正常版と保存音声・章・再生位置を確認します。

### 依存関係の更新

依存更新は `renovate.json` でnpm系の更新PRを対象とし、通常は公開から3日経過した版を提案します。メジャー更新を含め、必須チェック `verify` とCodeQLのマージ条件を満たせば自動マージの対象です。`pnpm-workspace.yaml` は直接・間接依存に公開後4320分の条件を適用します。GitHubの脆弱性アラートに対する修正は待機せず、Renovateが修正版に限ってpnpmの例外を追加します。脆弱性修正のPRにも必須CIが適用されます。
