# Podcast Player

スマホのブラウザでRSSを購読し、ダウンロードしたエピソードを聴くポッドキャストプレイヤーです。使い方と動作は [仕様](docs/spec.md)、開発・テストの詳細は [設計](docs/design.md) を参照してください。

## ローカル起動

`.node-version` と `package.json` で指定した Node.js と pnpm を使います。

```sh
pnpm install --frozen-lockfile
pnpm dev
```
