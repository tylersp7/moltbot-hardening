---
summary: "Deployment and configuration review for the hardened fork"
title: "2026-04-09 Moltbot Deployment Review"
---

# 2026-04-09 Moltbot Deployment Review

This review covers the deployment assets currently present in the fork:

- [docker-compose.yml](/Users/tyler/dev/moltbot-hardening/docker-compose.yml)
- [deploy-moltbot-vps.sh](/Users/tyler/dev/moltbot-hardening/scripts/deploy-moltbot-vps.sh)
- [vps-hardening.sh](/Users/tyler/dev/moltbot-hardening/scripts/vps-hardening.sh)

## Current posture

### Docker compose

The compose file is now safer by default:

- gateway and bridge ports publish to `127.0.0.1` only
- the gateway default bind is `loopback`
- container privileges drop `NET_RAW` and `NET_ADMIN`
- `no-new-privileges:true` is enabled

Residual risks:

- mounting the workspace and config volumes still gives the container access to
  sensitive local state
- enabling the Docker socket for agent sandboxes expands trust considerably
- exposing the bridge port beyond loopback should be treated as privileged

Recommendation:

- keep the current loopback defaults
- if remote access is needed, use SSH tunnels, Tailscale, or an identity-aware
  reverse proxy
- do not publish bridge/CDP ports broadly

### VPS deployment

The VPS scripts are in a good place for a personal hardened deployment:

- non-root operator account
- sudo requires a password
- SSH password auth disabled
- force-reset style deploy removed in favor of pinned refs
- `pnpm install --frozen-lockfile` and `pnpm build`
- native systemd user service instead of PM2

Recommendation:

- prefer deploying reviewed SHAs or tags, not moving branch names, for
  production-like hosts
- keep `MOLTBOT_SECURITY_STRICT=1`
- store gateway auth and provider secrets outside shell history

## Configuration review notes

No committed `openclaw.json` was present in the repo root, which is good.
Secrets should stay out of git and be injected through local config or env.

Recommended baseline:

- `gateway.bind: "loopback"`
- `gateway.auth.token`: long random token
- trusted proxy mode only when fronted by a real identity-aware proxy
- per-agent skill allowlists for higher-risk agents
- sandbox enabled for agents that browse, fetch, or execute untrusted inputs

## Next hardening moves

Highest-value follow-ups from here:

1. Keep browser workloads on a separate Docker network or separate host.
2. Add a checked-in secure config example for operators to copy from.
3. Add a lightweight CI job that runs `pnpm audit` in addition to the existing
   security smoke checks.
