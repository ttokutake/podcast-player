import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import repositoryConfig from "./workers-builds.json" with { type: "json" };

const repository = "ttokutake/podcast-player";
const triggerFields = {
  branch_includes: "patterns",
  branch_excludes: "patterns",
  path_includes: "patterns",
  path_excludes: "patterns",
  root_directory: "string",
  build_caching_enabled: "boolean",
  build_command: "string",
  deploy_command: "string",
};

const fields = { ...triggerFields, previews_enabled: "boolean" };

function valid(value, type) {
  return type === "patterns"
    ? Array.isArray(value) && value.every((item) => typeof item === "string")
    : typeof value === type;
}

function validConfiguration(candidate, schema = fields) {
  return (
    candidate?.repository === repository &&
    candidate.expected != null &&
    typeof candidate.expected === "object" &&
    !Array.isArray(candidate.expected) &&
    Object.keys(candidate.expected).length === Object.keys(schema).length &&
    Object.entries(schema).every(([key, type]) =>
      valid(candidate.expected[key], type),
    )
  );
}

function complete(page, count) {
  if (page === undefined) return true;
  if (!page || typeof page !== "object" || Array.isArray(page)) return false;
  return (
    (page.page === undefined || page.page === 1) &&
    (page.total_pages === undefined || page.total_pages === 1) &&
    (page.count === undefined || page.count === count) &&
    (page.total_count === undefined || page.total_count === count) &&
    (page.total_pages === 1 ||
      page.total_count === count ||
      (Number.isInteger(page.per_page) && page.per_page > count))
  );
}

function pushBaseline(env) {
  const before = env.BUILDS_BEFORE_SHA;
  const after = env.GITHUB_SHA;
  if (
    ![before, after].every(
      (sha) =>
        typeof sha === "string" &&
        /^[0-9a-f]{40}$/.test(sha) &&
        !/^0+$/.test(sha),
    ) ||
    before === after
  )
    throw new Error();
  const git = (...args) =>
    execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  if (git("rev-parse", "HEAD").trim() !== after) throw new Error();
  git("merge-base", "--is-ancestor", before, after);
  const path = "infra/workers-builds/workers-builds.json";
  for (const sha of [before, after]) {
    if (!git("ls-tree", sha, "--", path).startsWith("100644 blob "))
      throw new Error();
  }
  const previous = JSON.parse(git("show", `${before}:${path}`));
  if (previous === null) throw new Error();
  return previous;
}

const identifier = /^[a-f0-9]{32}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const unknown = (reason) => ({ code: 2, message: `indeterminate: ${reason}` });
const httpError = (status) =>
  unknown(
    Number.isInteger(status) && status >= 100 && status <= 599
      ? `HTTP ${status}`
      : "invalid response",
  );

async function read(request, account, token, path) {
  const response = await request(
    `https://api.cloudflare.com/client/v4/accounts/${account}/${path}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    },
  );
  if (response.status !== 200) return httpError(response.status);
  const { success, result, result_info, errors } = await response.json();
  if (
    success !== true ||
    (errors !== undefined && (!Array.isArray(errors) || errors.length))
  )
    return unknown("invalid or incomplete response");
  return { result, result_info };
}

async function list(request, account, token, path) {
  const data = await read(request, account, token, path);
  if (data.code) return data;
  if (
    !Array.isArray(data.result) ||
    !complete(data.result_info, data.result.length)
  )
    return unknown("invalid or incomplete response");
  return data.result;
}

async function readPreviews(request, account, token, tag) {
  const data = await read(request, account, token, `builds/workers/${tag}`);
  if (data.code) return data;
  const settings = data.result;
  const repo = settings?.git_repository;
  if (typeof settings?.previews_enabled !== "boolean")
    return unknown("missing or invalid previews_enabled");
  if (
    (settings.script_tag !== undefined && settings.script_tag !== tag) ||
    repo?.provider_type !== "github" ||
    `${repo.provider_account_name}/${repo.repo_name}` !== repository
  )
    return unknown("Worker build repository or tag mismatch");
  return settings.previews_enabled;
}

function differences(left, right) {
  return Object.keys(fields).filter(
    (key) => !isDeepStrictEqual(left[key], right[key]),
  );
}

export async function check(
  env,
  request = fetch,
  apply = false,
  loadBaseline = pushBaseline,
  config = repositoryConfig,
  { plan = false, candidate, verifyId } = {},
) {
  const pr = candidate !== undefined;
  if (pr && !validConfiguration(candidate))
    return unknown("invalid proposed production configuration");
  if (!validConfiguration(config))
    return unknown("invalid production configuration");
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = env;
  const tag = env.CLOUDFLARE_WORKER_TAG;
  if (
    ![account, tag].every(
      (id) => typeof id === "string" && identifier.test(id),
    ) ||
    !token
  )
    return unknown("invalid input");
  if (
    apply &&
    (plan ||
      pr ||
      env.BUILDS_EVENT_NAME !== "push" ||
      env.BUILDS_REF_PROTECTED !== "true" ||
      env.BUILDS_JOB !== "apply" ||
      env.BUILDS_WORKFLOW_REF !==
        "ttokutake/podcast-player/.github/workflows/builds-apply.yml@refs/heads/main" ||
      env.BUILDS_REF !== "refs/heads/main")
  )
    return unknown("untrusted apply context");
  try {
    const baseline = apply || plan ? loadBaseline(env) : null;
    const registered = validConfiguration(baseline);
    // Enroll the ninth field only by matching live state, never by applying it.
    const enrolling =
      plan &&
      validConfiguration(baseline, triggerFields) &&
      isDeepStrictEqual(config.expected, {
        ...baseline.expected,
        previews_enabled: false,
      });
    if ((apply || plan) && !registered && !enrolling)
      return unknown("invalid baseline");

    const triggers = await list(
      request,
      account,
      token,
      `builds/workers/${tag}/triggers`,
    );
    if (!Array.isArray(triggers)) return triggers;
    const matches = triggers.filter((row) => {
      const repo = row.repo_connection;
      return (
        row.deleted_on == null &&
        row.external_script_id === tag &&
        row.trigger_name === tag &&
        repo?.deleted_on == null &&
        repo?.provider_type === "github" &&
        `${repo.provider_account_name}/${repo.repo_name}` === repository
      );
    });
    if (matches.length !== 1) return unknown("target mismatch");
    const id = matches[0].trigger_uuid;
    if (
      (apply && env.BUILDS_TRIGGER_UUID !== id) ||
      typeof id !== "string" ||
      !uuid.test(id) ||
      (verifyId && verifyId !== id)
    )
      return unknown("invalid trigger identity");
    const actual = Object.fromEntries(
      Object.keys(triggerFields).map((key) => [key, matches[0][key]]),
    );
    if (!validConfiguration({ repository, expected: actual }, triggerFields))
      return unknown("invalid live settings");
    const enabled = await readPreviews(request, account, token, tag);
    if (typeof enabled !== "boolean") return enabled;
    actual.previews_enabled = enabled;
    const drift = differences(actual, config.expected);
    if (pr) {
      const proposal = differences(config.expected, candidate.expected);
      const liveProposal = differences(actual, candidate.expected);
      return {
        code: drift.length ? 1 : 0,
        message: `live/main: ${drift.join(", ") || "match"}; main/PR: ${proposal.join(", ") || "match"}; live/PR: ${liveProposal.join(", ") || "match"}`,
      };
    }
    if (enrolling && drift.length)
      return unknown("initial registration must match production");
    if (
      (apply || plan) &&
      drift.some(
        (field) => !isDeepStrictEqual(baseline.expected[field], actual[field]),
      )
    )
      return unknown("unexpected drift");
    if (plan && drift.length)
      return {
        code: 0,
        message: `plan: ${drift.join(", ")}`,
        update: { account, tag, trigger: id },
      };
    if (apply && drift.length) {
      const triggerPatch = Object.fromEntries(
        drift
          .filter((key) => Object.hasOwn(triggerFields, key))
          .map((key) => [key, config.expected[key]]),
      );
      const patches = [];
      if (Object.keys(triggerPatch).length)
        patches.push([`builds/triggers/${id}`, triggerPatch]);
      if (drift.includes("previews_enabled"))
        patches.push([
          `builds/workers/${tag}`,
          {
            previews_enabled: config.expected.previews_enabled,
          },
        ]);

      // Verify both resources after each write. Stop on any partial or ambiguous result.
      const expected = { ...actual };
      for (const [path, patch] of patches) {
        const updated = await request(
          `https://api.cloudflare.com/client/v4/accounts/${account}/${path}`,
          {
            method: "PATCH",
            redirect: "error",
            signal: AbortSignal.timeout(20000),
            headers: {
              Authorization: `Bearer ${token}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(patch),
          },
        );
        if (updated.status !== 200) return httpError(updated.status);
        const { success, errors } = await updated.json();
        if (
          success !== true ||
          (errors !== undefined && (!Array.isArray(errors) || errors.length))
        )
          return unknown("invalid response or configuration");
        Object.assign(expected, patch);
        const verified = await check(
          env,
          request,
          false,
          undefined,
          { repository, expected },
          { verifyId: id },
        );
        if (verified.code !== 0) return verified;
      }
      return { code: 0, message: `applied and verified: ${drift.join(", ")}` };
    }
    return drift.length
      ? { code: 1, message: `drift: ${drift.join(", ")}` }
      : {
          code: 0,
          message: `match: ${Object.keys(fields).length} fields; previews_enabled=${enabled}`,
        };
  } catch (error) {
    if (error?.name === "TimeoutError") return unknown("timeout");
    if (error instanceof SyntaxError) return unknown("invalid JSON");
    return unknown("request or response error");
  }
}

if (import.meta.main) {
  const [flag, path, extra] = process.argv.slice(2);
  let result;
  try {
    if (flag === "--pr-config" && path && extra === undefined) {
      const candidate = JSON.parse(readFileSync(path, "utf8"));
      result = await check(
        process.env,
        fetch,
        false,
        pushBaseline,
        repositoryConfig,
        { candidate },
      );
    } else if (flag === "--plan" && path === undefined) {
      result = await check(
        process.env,
        fetch,
        false,
        pushBaseline,
        repositoryConfig,
        { plan: true },
      );
      if (result.update) {
        const { account, tag, trigger } = result.update;
        appendFileSync(
          process.env.GITHUB_OUTPUT,
          `account=${account}\ntag=${tag}\ntrigger=${trigger}\ndrift=true\n`,
        );
      }
    } else if (
      flag === undefined ||
      (flag === "--apply" && path === undefined)
    ) {
      result = await check(process.env, fetch, flag === "--apply");
    }
  } catch {
    result = {
      code: 2,
      message: "cannot read configuration or write plan outputs",
    };
  }
  const { code, message } = result ?? { code: 2, message: "invalid arguments" };
  console.log(message);
  process.exitCode = code;
}
