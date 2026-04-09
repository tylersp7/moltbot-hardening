#!/usr/bin/env bash
#
# VPS Security Hardening Script
# Based on auto_blogger_vps configuration
#
# Usage:
#   1. SSH into the VPS: ssh root@<VPS_IP> -p <PORT>
#   2. Upload this script: scp scripts/vps-hardening.sh root@<VPS_IP>:/tmp/
#   3. Run: bash /tmp/vps-hardening.sh
#
# This script will:
#   - Create a non-root user with sudo access
#   - Configure SSH key authentication
#   - Change SSH to a non-standard port
#   - Disable password authentication and root login
#   - Configure UFW firewall
#   - Install and configure fail2ban
#   - Install Node.js 22

set -euo pipefail

# Configuration - modify these before running
NEW_USER="ops7209"
NEW_SSH_PORT="45254"
SSH_PUBKEY=""  # Will be set interactively if empty

echo "=== VPS Security Hardening Script ==="
echo ""

# Check if running as root
if [[ $EUID -ne 0 ]]; then
   echo "Error: This script must be run as root"
   exit 1
fi

# Get SSH public key if not set
if [[ -z "$SSH_PUBKEY" ]]; then
    echo "Enter your SSH public key (from ~/.ssh/id_ed25519.pub):"
    read -r SSH_PUBKEY
    if [[ -z "$SSH_PUBKEY" ]]; then
        echo "Error: SSH public key is required"
        exit 1
    fi
fi

echo ""
echo "Configuration:"
echo "  New user: $NEW_USER"
echo "  SSH port: $NEW_SSH_PORT"
echo ""
read -p "Continue? (y/N) " -n 1 -r
echo ""
if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "Aborted."
    exit 1
fi

# 1. System updates
echo ""
echo "=== Step 1: System Updates ==="
apt update && apt upgrade -y
apt install -y curl git ufw fail2ban sudo

# 2. Create non-root user
echo ""
echo "=== Step 2: Create Non-Root User ==="
if id "$NEW_USER" &>/dev/null; then
    echo "User $NEW_USER already exists"
else
    useradd -m -s /bin/bash "$NEW_USER"
    echo "Created user $NEW_USER"
fi

# Add to sudo group
usermod -aG sudo "$NEW_USER"
rm -f "/etc/sudoers.d/$NEW_USER"
echo "Added $NEW_USER to sudo group (password required for sudo)"

echo ""
echo "Set a local sudo password for $NEW_USER."
echo "This password is used for sudo only; SSH password auth remains disabled."
passwd "$NEW_USER"

# 3. Configure SSH key for new user
echo ""
echo "=== Step 3: Configure SSH Key ==="
USER_HOME="/home/$NEW_USER"
mkdir -p "$USER_HOME/.ssh"
echo "$SSH_PUBKEY" > "$USER_HOME/.ssh/authorized_keys"
chmod 700 "$USER_HOME/.ssh"
chmod 600 "$USER_HOME/.ssh/authorized_keys"
chown -R "$NEW_USER:$NEW_USER" "$USER_HOME/.ssh"
echo "SSH key configured for $NEW_USER"

# 4. Harden SSH configuration
echo ""
echo "=== Step 4: Harden SSH Configuration ==="
SSHD_CONFIG="/etc/ssh/sshd_config"
cp "$SSHD_CONFIG" "${SSHD_CONFIG}.backup"

# Change SSH port
sed -i "s/^#*Port .*/Port $NEW_SSH_PORT/" "$SSHD_CONFIG"

# Disable root login
sed -i 's/^#*PermitRootLogin .*/PermitRootLogin no/' "$SSHD_CONFIG"

# Disable password authentication
sed -i 's/^#*PasswordAuthentication .*/PasswordAuthentication no/' "$SSHD_CONFIG"
sed -i 's/^#*ChallengeResponseAuthentication .*/ChallengeResponseAuthentication no/' "$SSHD_CONFIG"

# Enable pubkey authentication
sed -i 's/^#*PubkeyAuthentication .*/PubkeyAuthentication yes/' "$SSHD_CONFIG"

# Set other security options
grep -q "^MaxAuthTries" "$SSHD_CONFIG" || echo "MaxAuthTries 3" >> "$SSHD_CONFIG"
grep -q "^ClientAliveInterval" "$SSHD_CONFIG" || echo "ClientAliveInterval 300" >> "$SSHD_CONFIG"
grep -q "^ClientAliveCountMax" "$SSHD_CONFIG" || echo "ClientAliveCountMax 2" >> "$SSHD_CONFIG"

echo "SSH hardened: port=$NEW_SSH_PORT, root=disabled, password=disabled"

# 5. Configure UFW Firewall
echo ""
echo "=== Step 5: Configure UFW Firewall ==="
ufw default deny incoming
ufw default allow outgoing
ufw allow "$NEW_SSH_PORT/tcp" comment 'SSH'
ufw allow 80/tcp comment 'HTTP'
ufw allow 443/tcp comment 'HTTPS'
echo "y" | ufw enable
ufw status
echo "UFW configured and enabled"

# 6. Configure fail2ban
echo ""
echo "=== Step 6: Configure fail2ban ==="
cat > /etc/fail2ban/jail.local << EOF
[DEFAULT]
bantime = 86400
findtime = 600
maxretry = 3
backend = systemd

[sshd]
enabled = true
port = $NEW_SSH_PORT
filter = sshd
logpath = /var/log/auth.log
maxretry = 3
bantime = 86400
EOF

systemctl enable fail2ban
systemctl restart fail2ban
echo "fail2ban configured: 24h ban after 3 failed attempts"

# 7. Install Node.js 22
echo ""
echo "=== Step 7: Install Node.js 22 ==="
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt install -y nodejs
node --version
npm --version
echo "Node.js installed"

# 8. Restart SSH
echo ""
echo "=== Step 8: Restart SSH ==="
echo ""
echo "IMPORTANT: Before restarting SSH, test your connection in a NEW terminal:"
echo ""
echo "  ssh $NEW_USER@<VPS_IP> -p $NEW_SSH_PORT -i ~/.ssh/id_ed25519_hostinger_nopass"
echo ""
echo "Keep this terminal open until you confirm the new connection works!"
echo ""
read -p "Press Enter to restart SSH (or Ctrl+C to abort)..."

systemctl restart sshd

echo ""
echo "=== Hardening Complete ==="
echo ""
echo "Summary:"
echo "  - User: $NEW_USER (with sudo)"
echo "  - SSH port: $NEW_SSH_PORT"
echo "  - Password auth: disabled"
echo "  - Root login: disabled"
echo "  - UFW: enabled (ports $NEW_SSH_PORT, 80, 443)"
echo "  - fail2ban: enabled (24h ban after 3 failures)"
echo "  - Node.js: $(node --version)"
echo ""
echo "Add this to your ~/.ssh/config:"
echo ""
echo "Host moltbot-vps"
echo "    HostName <VPS_IP>"
echo "    User $NEW_USER"
echo "    IdentityFile ~/.ssh/id_ed25519_hostinger_nopass"
echo "    Port $NEW_SSH_PORT"
echo "    ServerAliveInterval 60"
echo "    ServerAliveCountMax 3"
echo "    StrictHostKeyChecking accept-new"
