# Podcast Player

スマホのブラウザでRSSを購読し、ダウンロードしたエピソードを聴くポッドキャストプレイヤーです。使い方と動作は [仕様](docs/spec.md)、開発・テストの詳細は [設計](docs/design.md) を参照してください。

## ローカル起動

`.node-version` と `package.json` で指定した Node.js と pnpm を使います。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## デスクトップで再生を確認する

### Windows の Chrome・Edge で聴く

1. Wi-Fi に接続し、[本番の Podcast Player](https://podcast-player.tadatoshi-tokutake.workers.dev/) を開きます。普段のライブラリと分けるには、Chrome のシークレット ウィンドウか Edge の InPrivate ウィンドウを使います。
2. 「番組」→「番組を追加」を開き、「RSSフィードのURL」に公開番組 Mark Tonight NTR の `https://anchor.fm/s/10c0ff8b8/podcast/rss` を入力して「登録」を押します。
3. 番組を開き、「Week 475」（2026年12月3日配信）の「プレイリストに追加」を押します。「ダウンロード済み」になったら「プレイリスト」でその話をクリックします。停止中なら「再生」を押します。
4. プレイヤーの番組回タイトルをクリックして再生位置を表示します。声や音が聞こえ、経過時間が数秒進むことを確認します。「一時停止」で音と時間が止まり、「10秒進む」で位置が移り、「再生」でそこから続けば合格です。
5. 「ダウンロードできませんでした」と出た場合は「取得失敗・再生未確認」と記録します。取得後に再生できない場合は「再生失敗」と記録します。併せて OS・ブラウザーのバージョン、試した公開エピソード、止まった手順、画面のエラー、経過時間の変化と音の有無を記録します。時間だけ進む場合は、タブのミュートと Windows の出力先も確認します。

### ローカルで同じ再生操作を自動検査する

上記の指定バージョンの Node.js と pnpm を用意し、リポジトリ直下で実行します。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm build
pnpm test:e2e e2e/playback.spec.ts --project=chromium --grep "plays audio and restores each episode's position"
```

既存の Playwright テストがローカルの RSS と24秒の無音 WAV を使い、デスクトップ Chromium で再生ボタンをクリックします。音声要素の再生位置が0.2秒を超えるまで待ち、一時停止・シーク・再読み込み後の位置復元も確認します。外部 RSS の到達性とスピーカーからの音は上の手動手順で確認します。macOS Safari の再生も確認する場合は、そのブラウザーで同じ手動手順を実施します。

## 本番 Workers Builds の設定照合

対象アカウントで `Workers Metadata Read-Only` を持つトークンを `CLOUDFLARE_API_TOKEN`、アカウント ID を `CLOUDFLARE_ACCOUNT_ID`、本番の `podcast-player` の Worker tag を `CLOUDFLARE_WORKER_TAG` に設定します。

`node scripts/check-workers-builds.mjs` は本番トリガーを GET し、[期待値](workers-builds.json) と照合します。対象はこのリポジトリに接続され、名前が Worker tag と一致する有効なトリガーです。終了値は一致が 0、差分ありが 1、対象を特定できない場合や取得失敗は 2 です。preview 設定と環境変数は照合対象外です。

### CI と自動適用

読み取り用 Environment の変数に上記のアカウント ID と Worker tag を登録します。Environment はどちらも Deployment branches を Selected branches and tags、Branch を `main` のみに設定します。対象アカウントに限定した有効期限付きのユーザートークンを使います。

- `cloudflare-builds-read` の `CLOUDFLARE_BUILDS_READ_TOKEN` に Workers Metadata Read-Only を設定します。PR コードの検証は無資格情報のモックテストです。PR の CI 完了後、別の `workflow_run` ジョブが信頼済み main だけを checkout して実測し、独立したジョブが PR head に `Workers Builds / production drift` を記録します。導入 PR では実測ジョブはまだ動きません。導入後にこの status を必須にできます。main の変更や同期中の差分で失敗した場合は、収束後に再検証します。
- `cloudflare-builds-production` の `CLOUDFLARE_BUILDS_WRITE_TOKEN` に Workers CI Write を設定します。保護された main に workers-builds.json の変更が入ると、plan 成功時に差分のある項目だけを PATCH し、再取得して確認します。Actions の手動実行は GET 専用です。

書き込み用トークンの接続確認は main の手動実行で `verify_credential` をオンにします。このモードでは apply はスキップされ、本番 Environment のトークンで同じ8項目を GET します。対象 ID は plan で検証した非機密の識別子を引き継ぎます。トークンの PATCH 権限は実際に差分を適用するまで未検証です。通常の Worker ビルドと設定同期は独立して起動するため、同じ push のビルドが新設定を使用する順序は保証されません。
