#!/usr/bin/env bash
# Sets the game up on a server, once. Needs Docker, git and sudo; run as the
# user who will own it (a member of the docker group). Safe to run again.
#
#   curl -fsSL https://raw.githubusercontent.com/zaniixx/Hack-the-Dice/deployment/v2/deploy/install.sh | bash
#
# HTD_PORT=8090 and HTD_BRANCH=deployment can be set before it.
set -euo pipefail
ROOT=/opt/hack-the-dice
main() {
  sudo install -d -o "$(id -u)" -g "$(id -g)" "$ROOT"
  mkdir -p "$ROOT/state" "$ROOT/backups"
  # The score service runs as uid 1000 inside its container and writes the backups.
  sudo chown 1000:"$(id -g)" "$ROOT/backups"
  if [ ! -f "$ROOT/settings" ]; then
    printf 'HTD_PORT=%s\nHTD_BRANCH=%s\n' "${HTD_PORT:-8090}" "${HTD_BRANCH:-deployment}" >"$ROOT/settings"
  fi
  # shellcheck source=/dev/null
  . "$ROOT/settings"
  if [ ! -d "$ROOT/repo" ]; then
    # Only the newest commit, and only the compose files and these scripts.
    git clone -q --depth 1 --filter=blob:none --sparse --branch "$HTD_BRANCH" https://github.com/zaniixx/Hack-the-Dice.git "$ROOT/repo"
    git -C "$ROOT/repo" sparse-checkout set v2/deploy
  fi

  local unit
  for unit in update backup; do
    sudo tee "/etc/systemd/system/hack-the-dice-$unit.service" >/dev/null <<UNIT
[Unit]
Description=Hack the Dice: $unit
Wants=network-online.target
After=network-online.target docker.service
Requires=docker.service

[Service]
Type=oneshot
User=$(id -un)
ExecStart=$ROOT/repo/v2/deploy/$unit.sh
TimeoutStartSec=15min
UNIT
  done
  sudo tee /etc/systemd/system/hack-the-dice-update.timer >/dev/null <<'UNIT'
[Unit]
Description=Hack the Dice: look for a new release every minute

[Timer]
OnBootSec=1min
OnUnitInactiveSec=1min
AccuracySec=5s

[Install]
WantedBy=timers.target
UNIT
  sudo tee /etc/systemd/system/hack-the-dice-backup.timer >/dev/null <<'UNIT'
[Unit]
Description=Hack the Dice: back the scores up every hour

[Timer]
OnCalendar=hourly
Persistent=true

[Install]
WantedBy=timers.target
UNIT
  sudo systemctl daemon-reload
  sudo systemctl enable -q --now hack-the-dice-update.timer hack-the-dice-backup.timer
  echo "installed: http://$(hostname -I | cut -d' ' -f1):$HTD_PORT once the first release is in"
  echo "watch it: journalctl -u hack-the-dice-update -f"
}
main "$@"
