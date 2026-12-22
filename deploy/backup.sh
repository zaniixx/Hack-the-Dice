#!/usr/bin/env bash
# Runs every hour (hack-the-dice-backup.timer): a copy of the scores into
# /opt/hack-the-dice/backups. Proxmox fetches them from there onto another disk.
set -euo pipefail
# shellcheck source=common.sh
. "$(dirname "$(readlink -f "$0")")/common.sh"
live="$(state live)"
[ -n "$live" ] || exit 0
compose "$live" exec -T api node --disable-warning=ExperimentalWarning backup.mjs
