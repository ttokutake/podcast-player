# Podcast Player

スマホのブラウザでRSSを購読し、ダウンロードしたエピソードを聴くポッドキャストプレイヤーです。使い方と動作は [仕様](docs/spec.md)、開発・テストの詳細は [設計](docs/design.md) を参照してください。

## ローカル起動

`.node-version` と `package.json` で指定した Node.js と pnpm を使います。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

### Cloud 開発時のヤング日経

信頼できる管理 HTTPS プロキシが公開宛先に制限する環境でのみ、curl 8.7 以上を用意し、次のように起動できます。

```sh
PODCAST_MANAGED_YOUNG=1 pnpm dev --host localhost --port 3000 --strictPort
```

対象は `https://www.radionikkei.jp/podcast/young/rss.xml` に完全一致するフィード中継のみです。毎回公開 IPv4 を検査し、プロキシがホスト名を再解決するため、接続 IP の固定はできません。転送は追跡せず、プロキシ未使用時や検証失敗時には応答を破棄します。音声・プレビュー・本番 Worker には適用しません。

## 本番 Workers Builds の設定照合

対象アカウントで `Workers Metadata Read-Only` を持つトークンを `CLOUDFLARE_API_TOKEN`、アカウント ID を `CLOUDFLARE_ACCOUNT_ID`、本番の `podcast-player` の Worker tag を `CLOUDFLARE_WORKER_TAG` に設定します。

`node scripts/check-workers-builds.mjs` は本番トリガーを GET し、[期待値](workers-builds.json) と照合します。対象はこのリポジトリに接続され、名前が Worker tag と一致する有効なトリガーです。終了値は一致が 0、差分ありが 1、対象を特定できない場合や取得失敗は 2 です。preview 設定と環境変数は照合対象外です。

### CI と自動適用

読み取り用 Environment の変数に上記のアカウント ID と Worker tag を登録します。Environment はどちらも Deployment branches を Selected branches and tags、Branch を `main` のみに設定します。対象アカウントに限定した有効期限付きのユーザートークンを使います。

- `cloudflare-builds-read` の `CLOUDFLARE_BUILDS_READ_TOKEN` に Workers Metadata Read-Only を設定します。PR コードの検証は無資格情報のモックテストです。PR の CI 完了後、別の `workflow_run` ジョブが信頼済み main だけを checkout して実測し、独立したジョブが PR head に `Workers Builds / production drift` を記録します。導入 PR では実測ジョブはまだ動きません。導入後にこの status を必須にできます。main の変更や同期中の差分で失敗した場合は、収束後に再検証します。
- `cloudflare-builds-production` の `CLOUDFLARE_BUILDS_WRITE_TOKEN` に Workers CI Write を設定します。保護された main に workers-builds.json の変更が入ると、plan 成功時に差分のある項目だけを PATCH し、再取得して確認します。Actions の手動実行は GET 専用です。

書き込み用トークンの接続確認は main の手動実行で `verify_credential` をオンにします。このモードでは apply はスキップされ、本番 Environment のトークンで同じ8項目を GET します。対象 ID は plan で検証した非機密の識別子を引き継ぎます。トークンの PATCH 権限は実際に差分を適用するまで未検証です。通常の Worker ビルドと設定同期は独立して起動するため、同じ push のビルドが新設定を使用する順序は保証されません。
