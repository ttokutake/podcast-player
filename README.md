# Podcast Player

スマホのブラウザでRSSを購読し、ダウンロードしたエピソードを聴くポッドキャストプレイヤーです。使い方と動作は [仕様](docs/spec.md)、開発・テストの詳細は [設計](docs/design.md) を参照してください。

## ローカル起動

`.node-version` と `package.json` で指定した Node.js と pnpm を使います。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## 本番 Workers Builds の設定照合

対象アカウントで `Workers Metadata Read-Only` を持つトークンを `CLOUDFLARE_API_TOKEN`、アカウント ID を `CLOUDFLARE_ACCOUNT_ID`、本番の `podcast-player` の Worker tag を `CLOUDFLARE_WORKER_TAG` に設定します。

`python3 scripts/check_workers_builds.py` は本番トリガーを GET し、[期待値](workers-builds.json) と照合します。対象はこのリポジトリに接続され、名前が Worker tag と一致する有効なトリガーです。終了値は一致が 0、差分ありが 1、対象を特定できない場合や取得失敗は 2 です。preview 設定と環境変数は照合対象外です。
