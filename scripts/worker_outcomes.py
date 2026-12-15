"""Temporary read-only check. Never print upstream strings or exceptions."""
import http.client
import json
import os
import sys

MINUTES = ("19", "20", "21")
LABELS = {
    "success": "success", "ok": "success", "exception": "exception",
    "exceededcpu": "CPU limit", "exceededmemory": "memory limit",
    "canceled": "canceled", "cancelled": "canceled",
    "responsestreamdisconnected": "stream disconnected",
    "clientdisconnected": "client disconnected",
}


def query(sampling):
    # Group by status only within each fixed minute, never by request.
    buckets = "".join(f"""
      m{minute}: workersInvocationsAdaptive(limit: 100, filter: {{
        scriptName: "podcast-player", isPreview: 0,
        datetime_geq: "2026-12-15T04:{minute}:00Z",
        datetime_lt: "2026-12-15T04:{int(minute)+1}:00Z"
      }}) {{
        dimensions {{ status }}
        sum {{ requests }}
        {"avg { sampleInterval }" if sampling else ""}
      }}""" for minute in MINUTES)
    return ("query Outcomes($tag: string!) { viewer { accounts(filter: "
            "{accountTag: $tag}) {" + buckets + "} } }")


def request(body, token):
    conn = http.client.HTTPSConnection("api.cloudflare.com", timeout=15)
    try:
        conn.request("POST", "/client/v4/graphql", json.dumps(body), {
            "Authorization": "Bearer " + token, "Content-Type": "application/json",
        })
        response = conn.getresponse()
        if response.status in (401, 403):
            raise PermissionError
        if response.status != 200:
            raise ConnectionError
        return json.loads(response.read(262145))
    finally:
        conn.close()


def summarize(account):
    lines = []
    for minute in MINUTES:
        rows = account["m" + minute]
        if not isinstance(rows, list) or len(rows) >= 100:
            raise ValueError
        labels = set()
        sampling = "no sampling indicated"
        for row in rows:
            status = row["dimensions"]["status"].lower().replace("_", "")
            interval = (row.get("avg") or {}).get("sampleInterval")
            if interval is not None and interval > 1:
                sampling = "sampled"
            elif interval != 1 and sampling != "sampled":
                sampling = "sampling unknown"
            if row["sum"]["requests"] > 0:
                labels.add(LABELS.get(status, "other"))
        result = ", ".join(sorted(labels)) + " / " + sampling if labels else "no data"
        lines.append("04:" + minute + " UTC - " + result)
    return "\n".join(lines)


def check(account, token, send=request):
    if not account or not token:
        return False, "Missing credentials or account mismatch"
    try:
        for sampling in (True, False):
            payload = send({"query": query(sampling), "variables": {"tag": account}}, token)
            errors = payload.get("errors")
            if not errors:
                break
            # Some datasets do not expose avg.sampleInterval.
            if not sampling or not all(
                any(field in e["message"] for field in ("sampleInterval", "avg"))
                and "field" in e["message"].lower() for e in errors
            ):
                return False, "GraphQL error; check access, schema and retention"
        accounts = payload["data"]["viewer"]["accounts"]
        if not isinstance(accounts, list) or len(accounts) != 1:
            return False, "Account unavailable"
        return True, summarize(accounts[0])
    except PermissionError:
        return False, "Authentication or authorization failed"
    except (OSError, http.client.HTTPException):
        return False, "Transport or HTTP failure"
    except Exception:
        return False, "Invalid or incomplete response"


if __name__ == "__main__":
    ok, message = check(os.getenv("ACCOUNT"), os.getenv("TOKEN"))
    print(message)
    sys.exit(0 if ok else 1)
