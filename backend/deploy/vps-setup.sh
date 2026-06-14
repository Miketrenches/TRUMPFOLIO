#!/usr/bin/env bash
# =============================================================
# Trumpfolio bot · one-shot VPS bootstrap
# Tested on Ubuntu 22.04 / 24.04 (Hetzner, DO, Vultr, Hostinger).
#
# Usage on a fresh server (as root or a sudoer):
#   curl -fsSL https://raw.githubusercontent.com/<you>/<repo>/main/backend/deploy/vps-setup.sh | bash
# or, after rsync'ing the project:
#   bash deploy/vps-setup.sh
# =============================================================
set -euo pipefail

REPO_DIR="${REPO_DIR:-$HOME/trumpfolio}"
NODE_MAJOR="${NODE_MAJOR:-20}"

echo "▸ updating apt"
sudo apt-get update -y
sudo apt-get upgrade -y

echo "▸ installing build essentials"
sudo apt-get install -y curl ca-certificates gnupg git ufw fail2ban

echo "▸ installing Node.js ${NODE_MAJOR}.x"
if ! command -v node >/dev/null 2>&1; then
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | sudo -E bash -
  sudo apt-get install -y nodejs
fi
node -v
npm -v

echo "▸ installing PM2 globally"
sudo npm install -g pm2

echo "▸ firewall"
sudo ufw allow OpenSSH || true
sudo ufw allow 3001/tcp comment 'Trumpfolio stats API' || true
sudo ufw --force enable
sudo systemctl enable --now fail2ban

if [[ ! -d "${REPO_DIR}" ]]; then
  echo "▸ project not found at ${REPO_DIR}"
  echo "  rsync your backend/ folder there, or:"
  echo "    git clone https://github.com/<you>/<repo> ${REPO_DIR}"
  exit 1
fi

cd "${REPO_DIR}"

if [[ ! -f .env ]]; then
  echo "▸ creating .env from .env.example — fill it in before starting!"
  cp .env.example .env
  chmod 600 .env
fi

echo "▸ installing dependencies"
npm ci

echo "▸ building TypeScript"
npm run build

echo "▸ starting under PM2"
mkdir -p logs
pm2 start ecosystem.config.cjs
pm2 save
sudo env PATH="$PATH:/usr/bin" pm2 startup systemd -u "$USER" --hp "$HOME"

echo "✔ done."
echo "  • tail logs: pm2 logs trumpfolio"
echo "  • restart:  pm2 restart trumpfolio"
echo "  • status:   pm2 status"
