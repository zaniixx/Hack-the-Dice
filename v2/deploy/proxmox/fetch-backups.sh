#!/usr/bin/env bash
# Runs every hour on the Proxmox host, as a user of its own: fetches the score
# backups from the Docker VM onto the host's second disk, so losing the VM or
# its disk does not lose the scores.
#
# Pulled, never pushed: the VM is the machine the internet can reach, and it has
# no way to touch these copies. Nothing here follows a deletion on the VM, and a
# copy that is already here is never overwritten.
set -euo pipefail
FROM="${HTD_BACKUP_FROM:?user@vm}"
TO="${HTD_BACKUP_TO:?directory}"

rsync -rt --ignore-existing --max-size=200m --include='board-*.sqlite' --exclude='*' \
  -e 'ssh -o BatchMode=yes -o ConnectTimeout=10' "$FROM:/" "$TO/"

# After two weeks the first copy of each day is enough; after a year, the first of each month.
day_limit="$(date -d '14 days ago' +%Y%m%d)"
month_limit="$(date -d '1 year ago' +%Y%m%d)"
kept=''
for file in "$TO"/board-*.sqlite; do
  [ -e "$file" ] || continue
  day="$(basename "$file")"; day="${day#board-}"; day="${day%%-*}"
  [[ "$day" =~ ^[0-9]{8}$ && "$day" < "$day_limit" ]] || continue
  period="$day"
  [[ "$day" < "$month_limit" ]] && period="${day:0:6}"
  if [ "$period" = "$kept" ]; then rm -f -- "$file"; else kept="$period"; fi
done
