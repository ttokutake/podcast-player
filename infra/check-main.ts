import { execFileSync } from "node:child_process";
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

type GitHubResult = {
  sha?: string;
  total_count?: number;
  workflow_runs?: {
    path: string;
    name: string;
    repository: { id: number };
    head_sha: string;
    head_branch: string;
    event: string;
    run_attempt: number;
    status: string;
    conclusion: string | null;
  }[];
};

type Options = {
  env?: NodeJS.ProcessEnv;
  api?: (path: string) => GitHubResult;
  sleep?: (ms: number) => Promise<void> | void;
  site?: string;
};

function github(path: string): GitHubResult {
  try {
    return JSON.parse(
      execFileSync("gh", ["api", path], {
        encoding: "utf8",
        stdio: "pipe",
        timeout: 30_000,
      }),
    );
  } catch {
    // API の応答やコマンドの標準エラーをログに含めない。
    throw new Error("GitHub の配信条件を取得できませんでした。");
  }
}

export async function checkDeploy(
  stage: string,
  {
    env = process.env,
    api = github,
    sleep = wait,
    site = "site",
  }: Options = {},
) {
  const { GITHUB_REPOSITORY: repo, GITHUB_SHA: sha } = env;
  if (
    env.GITHUB_EVENT_NAME !== "push" ||
    env.GITHUB_REF !== "refs/heads/main" ||
    env.GITHUB_REF_PROTECTED !== "true" ||
    env.GITHUB_RUN_ATTEMPT !== "1" ||
    !/^[\w.-]+\/[\w.-]+$/.test(repo ?? "") ||
    !/^[1-9]\d*$/.test(env.GITHUB_REPOSITORY_ID ?? "") ||
    !/^[a-f0-9]{40}([a-f0-9]{24})?$/.test(sha ?? "") ||
    env.GITHUB_WORKFLOW_SHA !== sha ||
    env.GITHUB_WORKFLOW_REF !==
      `${repo}/.github/workflows/ci.yml@refs/heads/main`
  )
    throw new Error("保護された main の初回実行だけ配信できます。");

  const base = `repos/${repo}`;
  if (stage === "codeql") {
    const path = `${base}/actions/runs?branch=main&event=dynamic&head_sha=${sha}`;
    for (let i = 0; i < 60; i++) {
      const { workflow_runs: runs, total_count: count } = api(path);
      if (!Array.isArray(runs) || runs.length !== count)
        throw new Error("CodeQL の実行一覧を確認できません。");
      const matches = runs.filter(
        (run) =>
          run.path === "dynamic/github-code-scanning/codeql" &&
          run.name === "Push on main",
      );
      if (matches.length > 1)
        throw new Error("CodeQL の実行が重複しています。");
      const [run] = matches;
      if (run) {
        if (
          String(run.repository?.id) !== env.GITHUB_REPOSITORY_ID ||
          run.head_sha !== sha ||
          run.head_branch !== "main" ||
          run.event !== "dynamic" ||
          run.run_attempt !== 1
        )
          throw new Error("CodeQL の対象が一致しません。");
        if (run.status === "completed" && run.conclusion === "success") return;
        if (run.conclusion !== null || run.status === "completed")
          throw new Error("CodeQL が成功しませんでした。");
      }
      if (i < 59) await sleep(10_000);
    }
    throw new Error("CodeQL の完了を確認できませんでした。");
  }

  if (stage !== "publish") throw new Error("不明な配信手順です。");
  for (const file of [
    "dist/index.html",
    "dist/_headers",
    "bundle/worker.js",
    "wrangler.jsonc",
  ]) {
    const stat = lstatSync(join(site, file));
    if (!stat.isFile() || !stat.size)
      throw new Error(`配信ファイルが不正です: ${file}`);
  }
  // Cloudflare Workers and Pages アプリが同じコミットを検知していたら配信しない。
  if (
    api(`${base}/commits/${sha}/check-runs?app_id=85455&filter=all`)
      .total_count !== 0
  )
    throw new Error("Workers Builds との重複を否定できません。");
  if (api(`${base}/commits/main`).sha !== sha)
    throw new Error("対象が最新の main ではありません。");
}

if (import.meta.main) await checkDeploy(process.argv[2]);
