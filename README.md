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

## 本番配信

保護された `main` から GitHub Actions で直接配信します。[検証・配信・復旧の手順](docs/design.md#検証とデプロイ) を参照してください。
