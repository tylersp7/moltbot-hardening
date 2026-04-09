---
summary: "Security and operations audit for the hardened fork ported onto upstream main"
title: "2026-04-09 Hardened Fork Audit"
---

# 2026-04-09 Hardened Fork Audit

This audit documents the high-signal findings from the upstream-port review of
the hardened fork and the concrete follow-up changes made on
`port/upstream-main-2026-04-08`.

## Implemented now

- `/metrics` is now limited to local direct requests instead of being exposed to
  every HTTP client that can reach the gateway.
- Default host exec policy is now more conservative when a session resolves to a
  non-sandbox host:
  - `security=allowlist`
  - `ask=on-miss`
- VPS bootstrap no longer grants blanket `NOPASSWD:ALL`. The operator account is
  added to the `sudo` group and must use a local sudo password.
- VPS deploy now targets an explicit Git ref, defaults to the current local
  checkout commit, and uses `pnpm install --frozen-lockfile` plus `pnpm build`
  instead of `git reset --hard origin/main` and plain `npm install`.

## Findings

### 1. Metrics endpoint exposure

The built-in Prometheus endpoint was previously served without authentication or
locality checks. That leaked model/provider/channel usage and operational data
to any client that could reach the gateway listener.

Current posture:

- `/metrics` is still available for observability.
- Access is restricted to local direct requests.
- Reverse-proxy or public exposure now gets a `403` instead of a metrics dump.

Recommended next step:

- If remote scraping is needed, add a dedicated loopback-only sidecar or an
  explicit auth gate rather than reopening the main gateway listener.

### 2. VPS privilege model

The original VPS bootstrap script granted the operator account
`NOPASSWD:ALL`. That effectively preserved full root-equivalent access for any
compromise of the operator shell.

Current posture:

- The operator account stays in the `sudo` group.
- A local sudo password is required.
- SSH password auth remains disabled.

Recommended next step:

- If unattended admin commands are required, use a narrow `Cmnd_Alias`
  allowlist instead of global passwordless sudo.

### 3. Deploy reproducibility and supply-chain safety

The original deploy flow force-reset the server to `origin/main` and installed
packages with `npm install --omit=dev`. That made deploys drift-prone and less
deterministic.

Current posture:

- Deploy targets a specific Git ref.
- The default ref is the current local checkout commit, which keeps the server
  aligned with the reviewed fork state.
- The script now respects the lockfile and the workspace package manager.

Recommended next step:

- Deploy signed tags or reviewed SHAs in production and keep branch-based deploys
  for staging only.

### 4. Browser sandbox posture

The browser container intentionally runs Chromium with `--no-sandbox` because
the Chrome namespace sandbox does not work inside the current Docker model. The
real isolation boundary is the container runtime.

Current posture:

- This is still an acceptable tradeoff only if the browser container remains
  isolated from the host and exposed ports stay loopback-scoped.
- The CDP bridge should continue to be treated as a privileged control surface.

Recommended next step:

- Keep browser containers on a dedicated Docker network.
- Restrict CDP ingress with `OPENCLAW_BROWSER_CDP_SOURCE_RANGE` whenever remote
  bridge traffic is involved.
- Do not reuse the browser container for unrelated workloads.

### 5. Host exec defaults

The previous auto-resolved non-sandbox default was `security=full` with
`ask=off`. That is too permissive for a hardened fork.

Current posture:

- The default is now `security=allowlist` and `ask=on-miss` for non-sandbox
  execution.
- Explicit agent or global config still overrides this when operators knowingly
  choose a looser policy.

Recommended next step:

- Keep permissive exec behavior opt-in and scoped per agent or environment.

## Operational recommendations

- Keep the gateway on loopback by default and expose it through SSH tunneling,
  Tailscale Serve, or a hardened reverse proxy.
- Split trust zones:
  - gateway/control plane
  - browser sandbox
  - webhook ingress
  - secrets storage
- Keep fork-specific changes additive and small. Avoid replaying old branch-wide
  rewrites now that the repo is rebased onto fresh upstream.
- Prefer config-driven hardening toggles over deep source divergence so future
  upstream syncs stay cheap.
- Add focused regression coverage for fork-only behavior:
  - local-only metrics access
  - strict startup audit enforcement
  - plugin install confirmation
  - host exec default policy
  - deploy-script ref pinning

The current smoke command for these paths is:

```bash
./scripts/security-smoke.sh
```
