---
summary: "Practical operating guide for a hardened OpenClaw/Moltbot fork"
title: "Moltbot Operator Guide"
---

# Moltbot Operator Guide

This guide is the practical operator path for the hardened fork on
`tylersp7/moltbot-hardening`.

## 1. Choose the right deployment shape

Use one of these three patterns:

- **Local workstation**: safest for initial setup and skill development.
- **Single VPS with systemd user service**: best default for always-on personal use.
- **Docker/Compose**: use only when you want containerized packaging and understand
  the gateway/browser trust split.

Recommended order:

1. Local workstation for onboarding and initial channel setup.
2. VPS with `scripts/vps-hardening.sh` and `scripts/deploy-moltbot-vps.sh`.
3. Docker only when you want portable packaging or browser sandbox separation.

## 2. Runtime model

OpenClaw runs as a local-first gateway plus per-agent execution context:

- `openclaw.mjs` boots the built runtime and enforces the Node baseline.
- `gateway` is the control plane for config, sessions, tools, channels, health,
  metrics, and the Control UI.
- agents run with their own workspace, skill visibility, and optional sandboxing.
- channels and plugins attach to the gateway and route events into the right
  agent/session scope.

## 3. Safe defaults to keep

These should stay true unless you have a specific reason to loosen them:

- keep the gateway on loopback
- use token auth for gateway access
- keep browser/CDP exposure loopback-only or source-range restricted
- keep non-sandbox host exec on `allowlist` plus `ask=on-miss`
- keep `/metrics` local-only
- install plugins only through the reviewed CLI flow

## 4. Recommended setup flow

### Local host

```bash
pnpm install
pnpm build
pnpm openclaw onboard
pnpm openclaw doctor
bash scripts/security-smoke.sh
```

### VPS

1. Run [vps-hardening.sh](/Users/tyler/dev/moltbot-hardening/scripts/vps-hardening.sh) once as `root`.
2. Enable linger once for the operator account:

```bash
sudo loginctl enable-linger "$USER"
```

3. Deploy a reviewed ref:

```bash
./scripts/deploy-moltbot-vps.sh moltbot-vps main
```

4. Check service health:

```bash
ssh moltbot-vps 'systemctl --user status openclaw-gateway.service --no-pager'
ssh moltbot-vps 'journalctl --user -u openclaw-gateway.service -n 200 --no-pager'
```

### Docker

The repo compose file now defaults to loopback-only port publishing and a
loopback bind. Keep it that way unless you are intentionally fronting the
gateway with SSH, Tailscale, or a hardened reverse proxy.

```bash
docker compose up -d openclaw-gateway
docker compose run --rm openclaw-cli doctor
```

## 5. Adding skills safely

Use workspace-local skills first, not bundled skills.

Preferred locations:

1. `<agent-workspace>/skills`
2. `<agent-workspace>/.agents/skills`
3. `~/.agents/skills`

Avoid putting experimental skills into the bundled `skills/` tree unless you
want to maintain them as part of the fork.

Rules for safe skill authoring:

- require only the bins/env/config the skill actually needs
- default to read-only or query-style commands
- avoid secret-heavy shell pipelines in the skill body
- prefer one clearly defined purpose per skill
- use agent skill allowlists to expose the skill only where needed

See the template at
[workspace-skill-http-check/SKILL.md](/Users/tyler/dev/moltbot-hardening/docs/reference/templates/workspace-skill-http-check/SKILL.md).

## 6. How to ask me to add a skill

The fastest way is to give me:

- the skill name
- what it should do
- the exact CLI/tool/API it should use
- whether it should be bundled, personal, or workspace-local
- what secrets or env vars it needs

Good example:

```text
Add a workspace skill called uptime-check.
It should use curl to fetch a health endpoint and summarize status.
Keep it user-invocable, curl-only, and gated on no API keys.
Put it in the current workspace skills folder, not bundled skills.
```

## 7. Ongoing maintenance

After any security-sensitive change, run:

```bash
pnpm lint
pnpm audit
bash scripts/security-smoke.sh
```

For upstream syncs, keep fork changes narrow and additive. Security policy,
deploy assets, metrics restrictions, and sandbox validation are good fork
surfaces. Deep core rewrites are not.
