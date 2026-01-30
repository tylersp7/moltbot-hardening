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
#   ./scripts/deploy-moltbot-vps.sh <ssh-host>
#   ./scripts/deploy-moltbot-vps.sh moltbot-vps

set -euo pipefail

SSH_HOST="${1:-}"

if [[ -z "$SSH_HOST" ]]; then
    echo "Usage: $0 <ssh-host>"
    echo "Example: $0 moltbot-vps"
    exit 1
fi

echo "=== Moltbot VPS Deployment ==="
echo "Target: $SSH_HOST"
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
    git fetch origin main
    git reset --hard origin/main
else
    echo "Cloning repository..."
    git clone https://github.com/moltbot/moltbot.git "$MOLTBOT_DIR"
    cd "$MOLTBOT_DIR"
fi
EOF

echo ""
echo "=== Step 2: Install Dependencies ==="
ssh "$SSH_HOST" bash << EOF
set -e
cd "$MOLTBOT_DIR"
npm install --omit=dev
EOF

echo ""
echo "=== Step 3: Build ==="
ssh "$SSH_HOST" bash << EOF
set -e
cd "$MOLTBOT_DIR"
npm run build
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
echo "=== Step 5: Install PM2 ==="
ssh "$SSH_HOST" bash << EOF
set -e
npm install -g pm2
pm2 startup systemd -u \$USER --hp \$HOME || true
EOF

echo ""
echo "=== Step 6: Create PM2 Ecosystem ==="
ssh "$SSH_HOST" bash << EOF
set -e
cat > "$MOLTBOT_DIR/ecosystem.config.cjs" << 'PMEOF'
module.exports = {
  apps: [
    {
      name: 'moltbot-gateway',
      script: 'dist/cli.js',
      args: 'gateway run --bind loopback --port 18789',
      cwd: '$MOLTBOT_DIR',
      interpreter: 'node',
      node_args: '--enable-source-maps',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      log_date_format: 'YYYY-MM-DD HH:mm:ss.SSS',
      error_file: '\$HOME/.pm2/logs/moltbot-gateway-error.log',
      out_file: '\$HOME/.pm2/logs/moltbot-gateway-out.log',
      combine_logs: true,
      merge_logs: true,
      env: {
        NODE_ENV: 'production',
        MOLTBOT_SECURITY_STRICT: '1',
      },
    },
  ],
};
PMEOF
EOF

echo ""
echo "=== Step 7: Start Gateway ==="
ssh "$SSH_HOST" bash << EOF
set -e
cd "$MOLTBOT_DIR"
pm2 delete moltbot-gateway 2>/dev/null || true
pm2 start ecosystem.config.cjs
pm2 save
pm2 list
EOF

echo ""
echo "=== Deployment Complete ==="
echo ""
echo "Gateway running on $SSH_HOST:18789 (loopback only)"
echo ""
echo "Next steps:"
echo "  1. Configure channels: ssh $SSH_HOST 'cd $MOLTBOT_DIR && ./dist/cli.js config set ...'"
echo "  2. Check status: ssh $SSH_HOST 'cd $MOLTBOT_DIR && ./dist/cli.js channels status'"
echo "  3. View logs: ssh $SSH_HOST 'pm2 logs moltbot-gateway'"
echo ""
echo "Security hardening enabled:"
echo "  - MOLTBOT_SECURITY_STRICT=1 (audit on startup)"
echo "  - Browser evaluate action blocked"
echo "  - Plugin install requires confirmation"
echo "  - npm lifecycle scripts disabled for plugins"
