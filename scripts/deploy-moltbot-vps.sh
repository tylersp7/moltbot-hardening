#!/usr/bin/env bash
#
# Moltbot VPS Deployment Script
# Deploys the security-hardened moltbot to a VPS
#
# Prerequisites:
#   - VPS hardening complete (run vps-hardening.sh first)
#   - SSH access configured in ~/.ssh/config
#
# Usage:
#   ./scripts/deploy-moltbot-vps.sh <ssh-host> [git-ref]
#   ./scripts/deploy-moltbot-vps.sh moltbot-vps
#   ./scripts/deploy-moltbot-vps.sh moltbot-vps HEAD

set -euo pipefail

SSH_HOST="${1:-}"
DEPLOY_REF_INPUT="${2:-}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
DEFAULT_REPO_URL="https://github.com/openclaw/openclaw.git"
REPO_URL="${MOLTBOT_REPO_URL:-$(git -C "$REPO_ROOT" remote get-url origin 2>/dev/null || echo "$DEFAULT_REPO_URL")}"
DEFAULT_DEPLOY_REF="$(git -C "$REPO_ROOT" symbolic-ref --short HEAD 2>/dev/null || echo "main")"
DEPLOY_REF="${DEPLOY_REF_INPUT:-$DEFAULT_DEPLOY_REF}"

if [[ -z "$SSH_HOST" ]]; then
    echo "Usage: $0 <ssh-host> [git-ref]"
    echo "Example: $0 moltbot-vps"
    echo "Example: $0 moltbot-vps HEAD"
    exit 1
fi

echo "=== Moltbot VPS Deployment ==="
echo "Target: $SSH_HOST"
echo "Repo: $REPO_URL"
echo "Ref: $DEPLOY_REF"
echo ""

# Test SSH connection
echo "Testing SSH connection..."
if ! ssh -o ConnectTimeout=10 "$SSH_HOST" "echo 'Connected'" 2>/dev/null; then
    echo "Error: Cannot connect to $SSH_HOST"
    exit 1
fi

# Get remote user home directory
REMOTE_HOME=$(ssh "$SSH_HOST" 'echo $HOME')
MOLTBOT_DIR="$REMOTE_HOME/moltbot"

echo ""
echo "=== Step 1: Clone/Update Repository ==="
ssh "$SSH_HOST" bash << EOF
set -e
if [ -d "$MOLTBOT_DIR" ]; then
    echo "Updating existing installation..."
    cd "$MOLTBOT_DIR"
    git remote set-url origin "$REPO_URL"
else
    echo "Cloning repository..."
    git clone "$REPO_URL" "$MOLTBOT_DIR"
    cd "$MOLTBOT_DIR"
fi
git fetch --depth=1 origin "$DEPLOY_REF"
git checkout --detach FETCH_HEAD
EOF

echo ""
echo "=== Step 2: Install Dependencies ==="
ssh "$SSH_HOST" bash << EOF
set -e
cd "$MOLTBOT_DIR"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
if command -v corepack >/dev/null 2>&1; then
    corepack enable >/dev/null 2>&1 || true
fi
pnpm --version >/dev/null 2>&1 || corepack prepare pnpm@10.32.1 --activate
pnpm install --frozen-lockfile
EOF

echo ""
echo "=== Step 3: Build ==="
ssh "$SSH_HOST" bash << EOF
set -e
cd "$MOLTBOT_DIR"
pnpm build
EOF

echo ""
echo "=== Step 4: Configure Moltbot ==="
ssh "$SSH_HOST" bash << EOF
set -e
cd "$MOLTBOT_DIR"

# Generate secure gateway token if not exists
if ! ./dist/cli.js config get gateway.auth.token 2>/dev/null | grep -q '.'; then
    echo "Generating secure gateway token..."
    ./dist/cli.js config generate-token
fi

# Set gateway mode
./dist/cli.js config set gateway.mode local

echo "Configuration complete"
EOF

echo ""
echo "=== Step 5: Install Gateway Service ==="
ssh "$SSH_HOST" bash << EOF
set -e
cd "$MOLTBOT_DIR"
if [[ ! -d "/run/user/\$(id -u)" ]]; then
    echo "Error: systemd user runtime directory is unavailable." >&2
    echo "Run 'sudo loginctl enable-linger \$USER' once on the VPS, then retry." >&2
    exit 1
fi
export XDG_RUNTIME_DIR="/run/user/\$(id -u)"
export NODE_ENV=production
export MOLTBOT_SECURITY_STRICT=1
./dist/cli.js daemon install --force --runtime node --port 18789
EOF

echo ""
echo "=== Step 6: Start Gateway Service ==="
ssh "$SSH_HOST" bash << EOF
set -e
cd "$MOLTBOT_DIR"
export XDG_RUNTIME_DIR="/run/user/\$(id -u)"
./dist/cli.js daemon restart
systemctl --user --no-pager --full status openclaw-gateway.service || true
EOF

echo ""
echo "=== Deployment Complete ==="
echo ""
echo "Gateway running on $SSH_HOST:18789 (loopback only)"
echo ""
echo "Next steps:"
echo "  1. Configure channels: ssh $SSH_HOST 'cd $MOLTBOT_DIR && ./dist/cli.js config set ...'"
echo "  2. Check status: ssh $SSH_HOST 'cd $MOLTBOT_DIR && ./dist/cli.js daemon status'"
echo "  3. View logs: ssh $SSH_HOST 'journalctl --user -u openclaw-gateway.service -n 200 --no-pager'"
echo ""
echo "Security hardening enabled:"
echo "  - MOLTBOT_SECURITY_STRICT=1 (audit on startup)"
echo "  - Browser evaluate action blocked"
echo "  - Plugin install requires confirmation"
echo "  - npm lifecycle scripts disabled for plugins"
echo ""
echo "Runtime notes:"
echo "  - Native systemd user service is used instead of PM2"
echo "  - If deploy fails on first install, enable linger once: sudo loginctl enable-linger <user>"
