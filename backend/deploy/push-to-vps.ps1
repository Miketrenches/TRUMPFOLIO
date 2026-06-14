# Sync the backend to your VPS and restart the bot.
#
# Usage (from backend/):
#   .\deploy\push-to-vps.ps1
#   .\deploy\push-to-vps.ps1 -Host 78.141.241.151 -User deploy
#
# Prerequisites:
#   - SSH key access to the server (ssh deploy@HOST works without a password prompt)
#   - .env already created on the server at ~/trumpfolio/.env

param(
  [string]$TargetHost = '78.141.241.151',
  [string]$User = 'deploy',
  [string]$RemoteDir = '~/trumpfolio'
)

$ErrorActionPreference = 'Stop'
$BackendRoot = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)

Write-Host "▸ syncing backend to ${User}@${TargetHost}:${RemoteDir}" -ForegroundColor Cyan

# Exclude secrets, node_modules, and logs from the upload.
$excludes = @(
  '--exclude', 'node_modules',
  '--exclude', '.env',
  '--exclude', 'logs',
  '--exclude', 'mint-keypair.json',
  '--exclude', 'mint-private-key.txt',
  '--exclude', 'dist'
)

if (Get-Command rsync -ErrorAction SilentlyContinue) {
  rsync -avz --delete @excludes "$BackendRoot/" "${User}@${TargetHost}:${RemoteDir}/"
} else {
  Write-Host "  rsync not found — using scp (slower, no delete)" -ForegroundColor Yellow
  scp -r "$BackendRoot\src" "$BackendRoot\package.json" "$BackendRoot\package-lock.json" `
    "$BackendRoot\tsconfig.json" "$BackendRoot\ecosystem.config.cjs" `
    "$BackendRoot\deploy" "${User}@${TargetHost}:${RemoteDir}/"
}

Write-Host "▸ building + restarting on server" -ForegroundColor Cyan
ssh "${User}@${TargetHost}" @"
set -e
cd ${RemoteDir}
npm ci
npm run build
if command -v pm2 >/dev/null 2>&1; then
  pm2 restart trumpfolio || pm2 start ecosystem.config.cjs
  pm2 save
else
  echo 'PM2 not installed — run: bash deploy/vps-setup.sh'
fi
"@

Write-Host "✔ done. Tail logs: ssh ${User}@${TargetHost} 'pm2 logs trumpfolio'" -ForegroundColor Green
