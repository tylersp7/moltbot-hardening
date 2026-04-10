---
summary: "Local macOS container setup for the hardened Moltbot/OpenClaw fork"
title: "Local macOS Container Setup"
---

# Local macOS Container Setup

This is the practical local container path for the hardened fork on macOS.

## What this setup assumes

- your real config lives at `~/.openclaw/openclaw.json`
- your workspace lives at `~/.openclaw/workspace`
- you want the gateway reachable only on loopback by default
- you are using the hardened repo defaults in [docker-compose.yml](/Users/tyler/dev/moltbot-hardening/docker-compose.yml)

## 1. Prepare the local directories

From the repo root:

```bash
./scripts/docker/setup-local-macos.sh
```

That script:

- creates `~/.openclaw` and `~/.openclaw/workspace` if needed
- creates `.env.local-docker` from `.env.example`
- points you at the secure config starter if `openclaw.json` is missing

## 2. Install a container runtime

This machine does not currently have `docker` installed.

Use one of:

- Docker Desktop
- OrbStack
- Colima plus Docker CLI

Requirement: `docker compose version` must work in your shell.

## 3. Put your real config in place

If you do not already have `~/.openclaw/openclaw.json`, start from:

```bash
cp docs/reference/templates/openclaw.secure.json5 ~/.openclaw/openclaw.json
```

Then edit:

- `gateway.auth.token`
- your provider keys or references
- any channels you actually want enabled
- agent skill allowlists

## 4. Load local env and start setup

```bash
set -a
source ./.env.local-docker
set +a

export OPENCLAW_CONFIG_DIR="$HOME/.openclaw"
export OPENCLAW_WORKSPACE_DIR="$HOME/.openclaw/workspace"

./scripts/docker/setup.sh
```

## 5. Useful post-start commands

```bash
docker compose run --rm openclaw-cli doctor
docker compose run --rm openclaw-cli gateway probe
docker compose run --rm openclaw-cli dashboard --no-open
docker compose exec openclaw-gateway node dist/index.js health --token "$OPENCLAW_GATEWAY_TOKEN"
```

## 6. Security guidance for local container use

- keep the default loopback bind
- keep the default `127.0.0.1` port publishing
- do not mount the Docker socket unless you intentionally need agent sandboxing
- do not expose the bridge/CDP port publicly
- keep secrets in `~/.openclaw/.env` or a non-checked-in local env file, not in git

## 7. If you want sandboxing later

Sandboxing is a separate trust decision. Only enable it after your base gateway
setup works:

```bash
export OPENCLAW_SANDBOX=1
./scripts/docker/setup.sh
```

If you do that, treat the Docker socket and browser container as privileged
surfaces and keep the gateway itself loopback-only.
