import { isDeepStrictEqual } from "node:util";
import config from "../workers-builds.json" with { type: "json" };

const fields = {
  branch_includes: "patterns",
  branch_excludes: "patterns",
  path_includes: "patterns",
  path_excludes: "patterns",
  root_directory: "string",
  build_caching_enabled: "boolean",
  build_command: "string",
  deploy_command: "string",
};

function valid(value, type) {
  return type === "patterns"
    ? Array.isArray(value) && value.every((item) => typeof item === "string")
    : typeof value === type;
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

export async function check(env, request = fetch, apply = false) {
  const unknown = { code: 2, message: "indeterminate" };
  const {
    CLOUDFLARE_ACCOUNT_ID: account,
    CLOUDFLARE_WORKER_TAG: tag,
    CLOUDFLARE_API_TOKEN: token,
  } = env;
  if (
    ![account, tag].every(
      (id) => typeof id === "string" && /^[a-f0-9]{32}$/.test(id),
    ) ||
    !token ||
    (apply && env.CLOUDFLARE_BUILDS_APPLY_ENABLED !== "true")
  )
    return unknown;
  try {
    const response = await request(
      `https://api.cloudflare.com/client/v4/accounts/${account}/builds/workers/${tag}/triggers`,
      {
        headers: { Authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(20000),
      },
    );
    if (response.status !== 200) return unknown;
    const { success, result, result_info } = await response.json();
    if (
      success !== true ||
      !Array.isArray(result) ||
      !complete(result_info, result.length)
    )
      return unknown;
    const matches = result.filter((row) => {
      const repo = row.repo_connection;
      return (
        row.deleted_on == null &&
        row.external_script_id === tag &&
        row.trigger_name === tag &&
        repo?.provider_type === "github" &&
        `${repo.provider_account_name}/${repo.repo_name}` === config.repository
      );
    });
    if (
      matches.length !== 1 ||
      Object.keys(config.expected).length !== Object.keys(fields).length
    )
      return unknown;
    const drift = [];
    for (const [field, type] of Object.entries(fields)) {
      const expected = config.expected[field];
      const actual = matches[0][field];
      if (!valid(expected, type) || !valid(actual, type)) return unknown;
      if (!isDeepStrictEqual(expected, actual)) drift.push(field);
    }
    if (apply && drift.length) {
      const id = matches[0].trigger_uuid;
      if (
        typeof id !== "string" ||
        !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
      )
        return unknown;
      const patch = Object.fromEntries(
        drift.map((field) => [field, config.expected[field]]),
      );
      const updated = await request(
        `https://api.cloudflare.com/client/v4/accounts/${account}/builds/triggers/${id}`,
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
      if (updated.status !== 200 || (await updated.json()).success !== true)
        return unknown;
      return check(env, request);
    }
    return drift.length
      ? { code: 1, message: `drift: ${drift.join(", ")}` }
      : { code: 0, message: "match: 8 fields" };
  } catch {
    return unknown;
  }
}

if (import.meta.main) {
  const { code, message } =
    process.argv.length === 2 ||
    (process.argv.length === 3 && process.argv[2] === "--apply")
      ? await check(process.env, fetch, process.argv[2] === "--apply")
      : { code: 2, message: "invalid arguments" };
  console.log(message);
  process.exitCode = code;
}
