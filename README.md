# Podcast Player

Reactとブラウザ標準の音声再生機能を使ったポッドキャストプレイヤーです。サンプルは合成音源です。エピソードごとの再生位置と再生速度をブラウザに保存します。

## ローカル開発

Node.js 26 LTSと、package.jsonで指定したpnpmを使います。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

## 検証

```sh
pnpm check
pnpm test
pnpm build
pnpm exec playwright install chromium
pnpm test:e2e
```

サンプル音源を再生成する場合は `node scripts/create-demo-audio.mjs` を実行します。
