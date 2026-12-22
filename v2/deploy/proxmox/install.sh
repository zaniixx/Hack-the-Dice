#!/usr/bin/env bash
# Sets up fetch-backups.sh on the Proxmox host, once. Run as root, next to
# fetch-backups.sh. Safe to run again. Prints the line the VM needs in
# ~/.ssh/authorized_keys: that key can read the backup folder and nothing else.
#
#   ./install.sh user@vm /mnt/media
set -euo pipefail
FROM="${1:?user@vm}"
DISK="${2:?mounted disk to keep the copies on}"
HERE="$(dirname "$(readlink -f "$0")")"
HOME_DIR=/var/lib/hack-the-dice-backup
TO="$DISK/hack-the-dice-backups"
WHO=htd-backup

mountpoint -q "$DISK" || { echo "$DISK is not a mounted disk"; exit 1; }
id "$WHO" >/dev/null 2>&1 || useradd --system --home-dir "$HOME_DIR" --create-home --shell /usr/sbin/nologin "$WHO"
install -d -o "$WHO" -g "$WHO" -m 700 "$HOME_DIR/.ssh" "$TO"
[ -f "$HOME_DIR/.ssh/id_ed25519" ] || runuser -u "$WHO" -- ssh-keygen -q -t ed25519 -N '' -C hack-the-dice-backup -f "$HOME_DIR/.ssh/id_ed25519"
install -m 755 "$HERE/fetch-backups.sh" /usr/local/bin/hack-the-dice-fetch-backups

cat >/etc/systemd/system/hack-the-dice-fetch-backups.service <<UNIT
[Unit]
Description=Hack the Dice: fetch score backups from the Docker VM
RequiresMountsFor=$DISK
Wants=network-online.target
After=network-online.target

[Service]
Type=oneshot
User=$WHO
Environment=HTD_BACKUP_FROM=$FROM HTD_BACKUP_TO=$TO
ExecStart=/usr/local/bin/hack-the-dice-fetch-backups
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
NoNewPrivileges=true
ReadWritePaths=$TO $HOME_DIR
UNIT
cat >/etc/systemd/system/hack-the-dice-fetch-backups.timer <<'UNIT'
[Unit]
Description=Hack the Dice: fetch score backups every hour

[Timer]
OnCalendar=*:10
Persistent=true

[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable -q --now hack-the-dice-fetch-backups.timer
echo "restrict,command=\"/usr/bin/rrsync -ro /opt/hack-the-dice/backups\" $(cat "$HOME_DIR/.ssh/id_ed25519.pub")"
