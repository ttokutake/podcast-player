import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { checkDeploy } from "./check-main.ts";

const sha = "a".repeat(40);
const env = {
  GITHUB_REPOSITORY: "example/player",
  GITHUB_REPOSITORY_ID: "42",
  GITHUB_SHA: sha,
  GITHUB_EVENT_NAME: "push",
  GITHUB_REF: "refs/heads/main",
  GITHUB_REF_PROTECTED: "true",
  GITHUB_RUN_ATTEMPT: "1",
  GITHUB_WORKFLOW_REF:
    "example/player/.github/workflows/ci.yml@refs/heads/main",
  GITHUB_WORKFLOW_SHA: sha,
};
const run = {
  repository: { id: 42 },
  path: "dynamic/github-code-scanning/codeql",
  name: "Push on main",
  head_sha: sha,
  head_branch: "main",
  event: "dynamic",
  run_attempt: 1,
  status: "completed",
  conclusion: "success",
};
const list = (
  ...runs: (Omit<typeof run, "conclusion"> & { conclusion: string | null })[]
) => ({ total_count: runs.length, workflow_runs: runs });

test("保護された main の初回 push と同じワークフローだけを許可する", async () => {
  for (const field of Object.keys(env)) {
    await assert.rejects(
      checkDeploy("codeql", {
        env: { ...env, [field]: "other" },
        api: assert.fail,
      }),
      /初回実行/,
    );
  }
  await assert.rejects(
    checkDeploy("unknown", { env, api: assert.fail }),
    /不明/,
  );
});

test("対象の出現と完了を待つ。別の解析は成功に数えない", async () => {
  const queue = [
    list({ ...run, name: "Pull request" }),
    list({ ...run, status: "in_progress", conclusion: null }),
    list(run),
  ];
  const delays: number[] = [];
  await checkDeploy("codeql", {
    env,
    api(path) {
      assert.equal(
        path,
        `repos/example/player/actions/runs?branch=main&event=dynamic&head_sha=${sha}`,
      );
      const next = queue.shift();
      assert.ok(next);
      return next;
    },
    sleep: (ms) => {
      delays.push(ms);
    },
  });
  assert.deepEqual(delays, [10000, 10000]);
});

test("実行が見つからなければ60回で打ち切る", async () => {
  let calls = 0;
  await assert.rejects(
    checkDeploy("codeql", {
      env,
      api: () => {
        calls++;
        return list();
      },
      sleep: () => {},
    }),
    /完了を確認/,
  );
  assert.equal(calls, 60);
});

test("重複・不完全な一覧・異なる実行・失敗は配信不可", async () => {
  for (const response of [
    list(run, run),
    { ...list(run), total_count: 2 },
    ...[
      { head_sha: "b".repeat(40) },
      { head_branch: "dev" },
      { event: "push" },
      { run_attempt: 2 },
      { repository: { id: 43 } },
      { conclusion: "failure" },
      { status: "queued" },
      { conclusion: null },
    ].map((fields) => list({ ...run, ...fields })),
  ]) {
    await assert.rejects(
      checkDeploy("codeql", {
        env,
        api: () => response,
        sleep: () => assert.fail(),
      }),
      /CodeQL/,
    );
  }
});

test("配信物が揃い、Workers Builds と重複せず、最新の main の場合だけ配信する", async (t) => {
  const site = mkdtempSync(join(tmpdir(), "player-publish-"));
  t.after(() => rmSync(site, { recursive: true, force: true }));
  const hash = "f".repeat(64);
  const options = {
    site,
    env: { ...env, GITHUB_SHA: hash, GITHUB_WORKFLOW_SHA: hash },
  };
  const paths: string[] = [];
  function api(path: string) {
    paths.push(path);
    return path.endsWith("/main") ? { sha: hash } : { total_count: 0 };
  }
  const files = [
    "dist/index.html",
    "dist/_headers",
    "bundle/worker.js",
    "wrangler.jsonc",
  ].map((file) => join(site, file));
  for (const file of files) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, "ok");
  }
  await checkDeploy("publish", { ...options, api });
  assert.deepEqual(paths, [
    `repos/example/player/commits/${hash}/check-runs?app_id=85455&filter=all`,
    "repos/example/player/commits/main",
  ]);
  for (const response of [{ total_count: 1 }, {}, { total_count: 0, sha }])
    await assert.rejects(
      checkDeploy("publish", { ...options, api: () => response }),
      /重複|最新/,
    );
  for (const file of files) {
    writeFileSync(file, "");
    await assert.rejects(
      checkDeploy("publish", { ...options, api: assert.fail }),
      /ファイル/,
    );
    writeFileSync(file, "ok");
  }
});
