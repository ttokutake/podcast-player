# Podcast Player

スマホのブラウザでRSSを購読し、ダウンロードしたエピソードを聴くポッドキャストプレイヤーです。使い方と動作は [仕様](docs/spec.md)、開発・テストの詳細は [設計](docs/design.md) を参照してください。

## ローカル起動

`.node-version` と `package.json` で指定した Node.js と pnpm を使います。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

ローカル起動と [開発時の検証](docs/design.md#検証とデプロイ) に Cloudflare のアカウントやトークンは不要です。

### 開発用 RSS 中継の許可リスト

Vite 開発サーバーで管理 HTTPS プロキシを利用する場合は、サーバーの環境変数 `PODCAST_PROXY_FEEDS` に公開 RSS の HTTPS URL を空白または改行で区切って指定します。未設定なら無効です。開発サーバーは起動時に一覧を読み込みます。環境を再作成したら、起動前に開発環境の環境変数に一覧を再登録してください。

```sh
PODCAST_PROXY_FEEDS='https://example.org/rss.xml https://example.com/feed?id=1' pnpm dev --host localhost --port 3000 --strictPort
```

ホスト名を小文字にした完全な URL を指定してください。パス・クエリを含めて完全一致した場合だけプロキシを使います。不正な項目やワイルドカードがあると起動を中止します。一覧外の RSS は従来の中継で処理します。音声、プレビュー、本番 Worker には適用しません。

Cloud では管理 HTTPS プロキシ（`https_proxy` または `HTTPS_PROXY`）と curl 8.7 以上が必要です。毎回公開 IPv4 を検査し、転送は追跡しません。プロキシが宛先を再解決するため、公開宛先に制限する信頼済みの管理プロキシでのみ有効にしてください。

## 本番 Workers Builds の設定照合

対象アカウントで `Workers CI Read` を持つトークンを `CLOUDFLARE_API_TOKEN`、アカウント ID を `CLOUDFLARE_ACCOUNT_ID`、本番の `podcast-player` の Worker tag を `CLOUDFLARE_WORKER_TAG` に設定します。

`node infra/workers-builds/check-workers-builds.mjs` は本番トリガーの8項目と [Worker 別のビルド設定](https://developers.cloudflare.com/workers/ci-cd/builds/api-reference/#update-build-settings) の `previews_enabled` を GET し、[期待値](infra/workers-builds/workers-builds.json) と照合します。対象はこのリポジトリに接続され、名前が Worker tag と一致する有効なトリガーです。終了値は一致が 0、差分ありが 1、対象を特定できない場合や取得失敗は 2 です。非本番ブランチのビルドは `previews_enabled: false` で無効にします。プレビューの構成や環境変数は管理しません。

資格情報を使わずに照合・適用のテストを実行するには、リポジトリのルートで `node --test infra/workers-builds/check-workers-builds.test.mjs` を実行します。

### CI と自動適用

読み取り用 Environment の変数に上記のアカウント ID と Worker tag を登録します。Environment はどちらも Deployment branches を Selected branches and tags、Branch を `main` のみに設定します。対象アカウントに限定した有効期限付きのユーザートークンを使います。

- `cloudflare-builds-read` の `CLOUDFLARE_BUILDS_READ_TOKEN` に Workers CI Read を設定します。PR コードの検証は無資格情報のモックテストです。同じリポジトリの PR では、CI 完了を受けて別の `workflow_run` ジョブが保護された `main` のコードだけを実行し、実値・`main`・PR head の宣言を比較します。PR からは JSON だけを読み、実値と `main` の差分があれば失敗します。別ジョブが PR head に `Workers Builds / production drift` を記録します。fork からの PR では実測せず、モックテストのみです。比較中に `main` が進んだ場合は失敗扱いとし、PR の CI を再実行して新しい照合を起動します。
- `cloudflare-builds-production` の `CLOUDFLARE_BUILDS_WRITE_TOKEN` に Workers CI Write を設定します。保護された `main` に `infra/workers-builds/workers-builds.json` の変更が入ると、plan で直前の宣言と実値を照合します。初回の9項目への移行は実値が一致する場合だけ許可し、書き込みません。以後は変更項目だけを対応する API に PATCH し、書き込みごとに両方の設定を再取得して確認します。Actions の手動実行は GET 専用です。

### マージ前の確認と復旧

`main` へのマージ前には `verify` と CodeQL の保護に加え、`Workers Builds / production drift`（本番と保護された `main` の読み取り照合）を確認します。本番設定への適用は PR 内では行わず、宣言変更が `main` にマージされた後です。意図しない差分があれば、Cloudflare 側を確認して `main` の宣言値に戻し、PR の CI を再実行します。外部 fork の PR は資格情報を使う照合の対象外なので、変更をレビューしたうえで同じリポジトリ内のブランチに取り込み、そのブランチの PR で検査します。

初回登録後に設定を復元するときは、9項目を維持したまま宣言の変更を `git revert` で取り消し、PR を作成します。本番の9項目がすでに一致していれば、plan の GET で終了します。

書き込み用トークンの接続確認は main の手動実行で `verify_credential` をオンにします。このモードでは apply はスキップされ、本番 Environment のトークンで同じ9項目を GET します。対象 ID は plan で検証した非機密の識別子を引き継ぎます。トークンの PATCH 権限は実際に差分を適用するまで未検証です。通常の Worker ビルドと設定同期は独立して起動するため、同じ push のビルドが新設定を使用する順序は保証されません。
