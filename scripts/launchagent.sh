#!/bin/bash
# Server Denslab sebagai LaunchAgent macOS: jalan saat login, hidup lagi bila mati,
# dan tidak ikut mati bersama app Claude saat Mac sleep.
#   scripts/launchagent.sh install | uninstall | restart | status | logs
set -euo pipefail

LABEL="id.denslab.trading"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-4818}"
LOG="$ROOT/data/logs/server.log"
NODE="$(command -v node)"
DOMAIN="gui/$(id -u)"

install() {
  mkdir -p "$ROOT/data/logs" "$HOME/Library/LaunchAgents"
  # PATH launchd minim: sertakan lokasi node dan CLI claude (dipakai agent Desk).
  local path="$(dirname "$NODE"):$HOME/.local/bin:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin"
  cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>$LABEL</string>
    <key>ProgramArguments</key>
    <array>
        <string>$NODE</string>
        <string>$ROOT/server.js</string>
    </array>
    <key>WorkingDirectory</key>
    <string>$ROOT</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>PORT</key>
        <string>$PORT</string>
        <key>BYBIT_BASE_URL</key>
        <string>https://api.bybit.nl</string>
        <key>PATH</key>
        <string>$path</string>
        <key>HOME</key>
        <string>$HOME</string>
    </dict>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <true/>
    <key>ThrottleInterval</key>
    <integer>10</integer>
    <key>ProcessType</key>
    <string>Interactive</string>
    <key>StandardOutPath</key>
    <string>$LOG</string>
    <key>StandardErrorPath</key>
    <string>$LOG</string>
</dict>
</plist>
EOF
  plutil -lint "$PLIST" >/dev/null
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  launchctl bootstrap "$DOMAIN" "$PLIST"
  echo "terpasang: $LABEL → http://localhost:$PORT (log: $LOG)"
}

uninstall() {
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  rm -f "$PLIST"
  echo "dilepas: $LABEL"
}

case "${1:-status}" in
  install) install ;;
  uninstall) uninstall ;;
  restart) launchctl kickstart -k "$DOMAIN/$LABEL" && echo "restart: $LABEL" ;;
  status) launchctl print "$DOMAIN/$LABEL" 2>/dev/null | grep -E '^\s*(state|pid|last exit code|runs) =' || echo "belum terpasang" ;;
  logs) tail -n 40 "$LOG" ;;
  *) echo "pakai: $0 install|uninstall|restart|status|logs"; exit 1 ;;
esac
