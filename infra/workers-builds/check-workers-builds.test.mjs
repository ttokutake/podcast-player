import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { check } from "./check-workers-builds.mjs";
import config from "./workers-builds.json" with { type: "json" };

const tag = "a".repeat(32);
const env = {
  CLOUDFLARE_ACCOUNT_ID: "b".repeat(32),
  CLOUDFLARE_WORKER_TAG: tag,
  CLOUDFLARE_API_TOKEN: "fixture",
};
const id = "12345678-1234-1234-1234-123456789abc";
const applyEnv = {
  ...env,
  BUILDS_EVENT_NAME: "push",
  BUILDS_REF_PROTECTED: "true",
  BUILDS_JOB: "apply",
  BUILDS_REF: "refs/heads/main",
  BUILDS_WORKFLOW_REF:
    "ttokutake/podcast-player/.github/workflows/builds-apply.yml@refs/heads/main",
};

function fixture() {
  return {
    success: true,
    result: [
      {
        ...structuredClone(config.expected),
        trigger_uuid: id,
        external_script_id: tag,
        trigger_name: tag,
        repo_connection: {
          provider_type: "github",
          provider_account_name: "ttokutake",
          repo_name: "podcast-player",
        },
      },
    ],
  };
}

test("uses a scoped read and compares eight fields", async () => {
  const result = await check(env, (url, options) => {
    assert.equal(
      new URL(url).pathname,
      `/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/builds/workers/${tag}/triggers`,
    );
    assert.equal(options.method ?? "GET", "GET");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    return Response.json(fixture());
  });
  assert.deepEqual(result, { code: 0, message: "match: 8 fields" });
});

test("only field names appear in drift output", async () => {
  const payload = fixture();
  Object.assign(payload.result[0], {
    branch_includes: ["release"],
    deploy_command: "private fixture",
  });
  assert.deepEqual(await check(env, () => Response.json(payload)), {
    code: 1,
    message: "drift: branch_includes, deploy_command",
  });
});

for (const [name, change] of Object.entries({
  owner: (p) => {
    p.result[0].repo_connection.provider_account_name = "other";
  },
  repository: (p) => {
    p.result[0].repo_connection.repo_name = "other";
  },
  tag: (p) => {
    p.result[0].external_script_id = "other";
  },
  trigger: (p) => {
    p.result[0].trigger_name = "other";
  },
  deleted: (p) => {
    p.result[0].deleted_on = "today";
  },
  ambiguous: (p) => {
    p.result.push(p.result[0]);
  },
  type: (p) => {
    p.result[0].build_caching_enabled = 1;
  },
  missing: (p) => {
    delete p.result[0].path_excludes;
  },
  pagination: (p) => {
    p.result_info = { total_pages: 2 };
  },
  partial: (p) => {
    p.result_info = { total_count: 2 };
  },
  failed: (p) => {
    p.success = false;
  },
})) {
  test(`indeterminate: ${name}`, async () => {
    const payload = fixture();
    change(payload);
    assert.equal((await check(env, () => Response.json(payload))).code, 2);
  });
}

for (const [name, request] of Object.entries({
  redirect: () => new Response(null, { status: 302 }),
  transport: () => {
    throw new Error("private fixture");
  },
  timeout: () => {
    throw new DOMException("private fixture", "TimeoutError");
  },
  forbidden: () => new Response("private fixture", { status: 403 }),
  malformed: () => new Response("private fixture"),
})) {
  test(name, async () =>
    assert.deepEqual(await check(env, request), {
      code: 2,
      message:
        "indeterminate: " +
        {
          redirect: "HTTP 302",
          forbidden: "HTTP 403",
          timeout: "timeout",
          transport: "request or response error",
          malformed: "invalid JSON",
        }[name],
    }),
  );
}

for (const mode of [
  "patch",
  "noop",
  "disabled",
  "bad-id",
  "denied",
  "unconfirmed",
  "unrelated",
  "third",
  "invalid-baseline",
  "restore",
]) {
  test(`apply: ${mode}`, async () => {
    const payload = fixture();
    payload.result[0].trigger_uuid = mode === "bad-id" ? "../other" : id;
    if (mode !== "noop") payload.result[0].root_directory = "/old";
    const baseline = structuredClone(config);
    baseline.expected.root_directory = "/old";
    if (mode === "unrelated") payload.result[0].deploy_command = "other";
    if (mode === "third") payload.result[0].root_directory = "/third";
    if (mode === "invalid-baseline") delete baseline.expected.path_includes;
    if (mode === "restore") {
      baseline.expected.path_excludes = ["unused.txt"];
      payload.result[0].path_excludes = ["unused.txt"];
      payload.result[0].root_directory = config.expected.root_directory;
    }
    const methods = [];
    const result = await check(
      {
        ...applyEnv,
        BUILDS_EVENT_NAME: mode === "disabled" ? "workflow_dispatch" : "push",
      },
      async (url, options) => {
        methods.push(options.method ?? "GET");
        if (options.method !== "PATCH") return Response.json(payload);
        assert.equal(
          url,
          `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/builds/triggers/${id}`,
        );
        assert.deepEqual(
          JSON.parse(options.body),
          mode === "restore"
            ? { path_excludes: config.expected.path_excludes }
            : {
                root_directory: config.expected.root_directory,
              },
        );
        assert.equal(options.redirect, "error");
        if (mode === "denied") return new Response(null, { status: 403 });
        if (mode === "restore")
          payload.result[0].path_excludes = config.expected.path_excludes;
        if (mode === "patch")
          payload.result[0].root_directory = config.expected.root_directory;
        return Response.json({ success: true });
      },
      true,
      () => baseline,
    );
    const expected = {
      unrelated: [2, "GET"],
      third: [2, "GET"],
      "invalid-baseline": [2, ""],
      restore: [0, "GET PATCH GET"],
      patch: [0, "GET PATCH GET"],
      noop: [0, "GET"],
      disabled: [2, ""],
      "bad-id": [2, "GET"],
      denied: [2, "GET PATCH"],
      unconfirmed: [1, "GET PATCH GET"],
    };
    assert.deepEqual([result.code, methods.join(" ")], expected[mode]);
  });
}

test("protected push reads the declaration from the pre-push ancestor", async (t) => {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), "builds-history-"));
  t.after(() => {
    process.chdir(cwd);
    rmSync(dir, { recursive: true, force: true });
  });
  process.chdir(dir);
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  git("init", "-q", "--initial-branch=main");
  const current = "infra/workers-builds/workers-builds.json";
  mkdirSync("infra/workers-builds", { recursive: true });
  function commit(declaration) {
    if (declaration) writeFileSync(current, JSON.stringify(declaration));
    else rmSync(current, { force: true });
    git("add", "-A");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "commit",
      "--no-gpg-sign",
      "-qm",
      "fixture",
      "--allow-empty",
    );
    return git("rev-parse", "HEAD");
  }

  const changed = structuredClone(config);
  changed.expected.root_directory = "/previous";
  const unchanged = commit(config);
  const previous = commit(changed);
  const missing = commit(null);
  const after = commit(config);
  const descendant = commit(changed);
  git("switch", "-q", "--detach", after);
  for (const [before, code, sequence, actual = config] of [
    [unchanged, 0, "GET"],
    [unchanged, 2, "GET", changed],
    [previous, 0, "GET PATCH GET", changed],
    [missing, 2, ""],
    [descendant, 2, "", changed],
  ]) {
    const methods = [];
    const payload = fixture();
    const row = payload.result[0];
    row.root_directory = actual.expected.root_directory;
    const result = await check(
      { ...applyEnv, BUILDS_BEFORE_SHA: before, GITHUB_SHA: after },
      (_url, options) => {
        methods.push(options.method ?? "GET");
        if (options.method === "PATCH") {
          const patch = JSON.parse(options.body);
          assert.deepEqual(patch, {
            root_directory: config.expected.root_directory,
          });
          Object.assign(row, patch);
        }
        return Response.json(payload);
      },
      true,
    );
    assert.deepEqual([result.code, methods.join(" ")], [code, sequence]);
  }
});

const enrolled = {
  ...config,
  expected: { ...config.expected, previews_enabled: false },
};
function workerSettings(enabled) {
  return {
    success: true,
    result: {
      script_tag: tag,
      git_repository: fixture().result[0].repo_connection,
      previews_enabled: enabled,
      production_settings: { environment_variables: { value: "private" } },
    },
  };
}

for (const [label, value] of Object.entries({
  disabled: false,
  enabled: true,
  missing: undefined,
  invalid: "false",
  forbidden: 403,
  wrongRepo: false,
  stale: false,
  combined: false,
})) {
  test(`register previews read-only: ${label}`, async () => {
    const candidate = structuredClone(enrolled);
    const payload = fixture();
    const settings = workerSettings(value);
    if (label === "wrongRepo")
      settings.result.git_repository.repo_name = "other";
    if (label === "stale") payload.result[0].build_command = "private";
    if (label === "combined") candidate.expected.build_command = "private";
    const calls = [];
    const result = await check(
      env,
      (url, options) => {
        calls.push([url, options.method, options.redirect]);
        if (url.endsWith("/triggers")) return Response.json(payload);
        if (value === 403) return new Response("private", { status: 403 });
        return Response.json(settings);
      },
      false,
      undefined,
      config,
      { candidate },
    );
    assert.equal(result.code, label === "disabled" ? 0 : 2);
    assert.doesNotMatch(result.message, /private|fixture/);
    assert.equal(result.update, undefined);
    assert.ok(
      calls.every(
        ([, method, redirect]) => method === "GET" && redirect === "error",
      ),
    );
    if (label === "disabled") {
      assert.equal(calls.length, 2);
      assert.equal(
        calls[1][0],
        `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/builds/workers/${tag}`,
      );
    }
  });
}

test("PR only enrolls false alongside the unchanged trigger declaration", async () => {
  for (const candidate of [
    config,
    null,
    { ...enrolled, expected: { ...enrolled.expected, previews_enabled: true } },
    {
      ...enrolled,
      expected: { ...enrolled.expected, previews_enabled: "false" },
    },
  ]) {
    const calls = [];
    const result = await check(
      env,
      (url) => {
        calls.push(url);
        return Response.json(fixture());
      },
      false,
      undefined,
      config,
      { candidate },
    );
    assert.equal(result.code, candidate === config ? 0 : 2);
    assert.equal(calls.length, candidate === config ? 1 : 0);
  }
});
