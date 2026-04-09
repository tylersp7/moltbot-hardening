---
name: http-check
description: "Fetch a health or status endpoint with curl and summarize the result. Use when: checking uptime, healthz, or JSON status endpoints. NOT for: authenticated admin APIs, browser-only flows, or destructive actions."
user-invocable: true
metadata:
  {
    "openclaw":
      {
        "emoji": "🩺",
        "requires": { "bins": ["curl"] },
        "install":
          [
            {
              "id": "brew",
              "kind": "brew",
              "formula": "curl",
              "bins": ["curl"],
              "label": "Install curl (brew)",
            },
          ],
      },
  }
---

# HTTP Check

Query a simple health or status endpoint and summarize the response.

## When to Use

- service health checks
- `healthz`, `readyz`, `status`, or uptime-style endpoints
- quick verification after deploys or config changes

## When NOT to Use

- endpoints that require bearer tokens or cookies unless the caller explicitly
  provides a safe auth mechanism
- admin mutation APIs
- browser-only pages that need JS execution

## Safe Usage Rules

- prefer `GET`
- prefer loopback, private, or known internal hosts
- do not send secrets in shell history
- use a short timeout

## Commands

```bash
curl --fail --show-error --silent --max-time 10 http://127.0.0.1:18789/healthz
```

```bash
curl --fail --show-error --silent --max-time 10 https://example.internal/status
```

## JSON Status

```bash
curl --fail --show-error --silent --max-time 10 https://example.internal/status | jq .
```

## Response Pattern

Summarize:

- HTTP success/failure
- any status field
- any obvious errors
- whether the endpoint appears healthy

If the endpoint is down, include the command and the failing symptom.
