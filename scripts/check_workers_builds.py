"""Read-only production trigger check. Exit 0 = match, 1 = drift, 2 = unknown."""
import json
import os
from pathlib import Path
import re
import sys
import urllib.request


CONFIG = Path(__file__).resolve().parents[1] / "workers-builds.json"
FIELDS = {
    "branch_includes": list, "branch_excludes": list,
    "path_includes": list, "path_excludes": list,
    "root_directory": str, "build_caching_enabled": bool,
    "build_command": str, "deploy_command": str,
}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def fetch(account, tag):
    if not all(re.fullmatch(r"[0-9a-f]{32}", value) for value in (account, tag)):
        raise ValueError("invalid identifier")
    url = f"https://api.cloudflare.com/client/v4/accounts/{account}/builds/workers/{tag}/triggers"
    request = urllib.request.Request(url, headers={
        "Authorization": "Bearer " + os.environ["CLOUDFLARE_API_TOKEN"]
    })
    with urllib.request.build_opener(NoRedirect).open(request, timeout=20) as response:
        return json.load(response)


def valid_value(value, kind):
    return type(value) is kind and (kind is not list or all(type(x) is str for x in value))


def compare(config, tag, payload):
    expected = config["expected"]
    rows = payload.get("result")
    if payload.get("success") is not True or not isinstance(rows, list):
        return 2, "indeterminate: invalid API result"
    page = payload.get("result_info") or {}
    if page.get("total_pages", 1) > 1 or page.get("total_count", len(rows)) != len(rows):
        return 2, "indeterminate: incomplete list"
    owner, repo = config["repository"].split("/")
    matches = []
    for row in rows:
        connection = row.get("repo_connection") or {}
        if (not row.get("deleted_on") and row.get("external_script_id") == tag
                and row.get("trigger_name") == tag
                and connection.get("provider_type") == "github"
                and connection.get("provider_account_name") == owner
                and connection.get("repo_name") == repo):
            matches.append(row)
    if len(matches) != 1:
        return 2, "indeterminate: production trigger missing or ambiguous"
    actual = matches[0]
    if set(expected) != set(FIELDS):
        return 2, "indeterminate: invalid expected fields"
    drift = []
    for key, kind in FIELDS.items():
        if not all(valid_value(obj.get(key), kind) for obj in (expected, actual)):
            return 2, "indeterminate: missing or invalid " + key
        if expected[key] != actual[key]:
            drift.append(key)
    return (1, "drift: " + ", ".join(drift)) if drift else (0, "match: 8 fields")


def main():
    try:
        config = json.loads(CONFIG.read_text())
        tag = os.environ["CLOUDFLARE_WORKER_TAG"]
        payload = fetch(os.environ["CLOUDFLARE_ACCOUNT_ID"], tag)
        code, message = compare(config, tag, payload)
    except (OSError, ValueError, TypeError, AttributeError, KeyError) as error:
        # Exceptions and API bodies can contain sensitive response details.
        code, message = 2, "indeterminate: " + type(error).__name__
    print(message)
    return code


if __name__ == "__main__":
    sys.exit(main())
