#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONFIG_DIR="${OPENCLAW_CONFIG_DIR:-$HOME/.openclaw}"
WORKSPACE_DIR="${OPENCLAW_WORKSPACE_DIR:-$HOME/.openclaw/workspace}"
ENV_FILE="${OPENCLAW_LOCAL_ENV_FILE:-$ROOT_DIR/.env.local-docker}"

echo "==> OpenClaw local macOS container prep"
echo "Repo: $ROOT_DIR"
echo "Config: $CONFIG_DIR"
echo "Workspace: $WORKSPACE_DIR"
echo "Env file: $ENV_FILE"

mkdir -p "$CONFIG_DIR" "$WORKSPACE_DIR" "$CONFIG_DIR/identity" "$CONFIG_DIR/agents/main/agent"

if [[ ! -f "$ENV_FILE" ]]; then
  cp "$ROOT_DIR/.env.example" "$ENV_FILE"
  echo "Created $ENV_FILE from .env.example"
else
  echo "Keeping existing $ENV_FILE"
fi

if [[ ! -f "$CONFIG_DIR/openclaw.json" ]]; then
  echo ""
  echo "No config found at $CONFIG_DIR/openclaw.json"
  echo "Copy a secure starter and then edit it:"
  echo "  cp \"$ROOT_DIR/docs/reference/templates/openclaw.secure.json5\" \"$CONFIG_DIR/openclaw.json\""
else
  echo "Found config at $CONFIG_DIR/openclaw.json"
fi

echo ""
echo "Next steps:"
echo "  1. Install Docker Desktop, OrbStack, or Colima + docker CLI."
echo "  2. Edit $ENV_FILE and set at least OPENCLAW_GATEWAY_TOKEN plus one model provider key."
echo "  3. Export the local paths:"
echo "       export OPENCLAW_CONFIG_DIR=\"$CONFIG_DIR\""
echo "       export OPENCLAW_WORKSPACE_DIR=\"$WORKSPACE_DIR\""
echo "  4. Start the guided setup:"
echo "       ./scripts/docker/setup.sh"
echo ""
echo "If you want the docker setup to use this env file in your shell:"
echo "  set -a; source \"$ENV_FILE\"; set +a"
