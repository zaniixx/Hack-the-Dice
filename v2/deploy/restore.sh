#!/usr/bin/env bash
# Put the scores back to a backup:
#
#   ls /opt/hack-the-dice/backups
#   /opt/hack-the-dice/repo/v2/deploy/restore.sh board-20261222-040000.sqlite
#
# The scores being replaced are backed up first, so this can be undone the same way.
set -euo pipefail
# shellcheck source=common.sh
. "$(dirname "$(readlink -f "$0")")/common.sh"
name="$(basename "${1:?which backup? see: ls $HTD_ROOT/backups}")"
[ -f "$HTD_ROOT/backups/$name" ] || { echo "no such backup: $name"; exit 1; }
live="$(state live)"
exec 9>"$STATE/lock"
flock 9

compose "$live" exec -T api node --disable-warning=ExperimentalWarning backup.mjs
compose "$live" stop api
# The -wal and -shm files belong to the old database; with a new one they would corrupt it.
# shellcheck disable=SC2016 # $RESTORE is for the shell inside the container
compose "$live" run --rm --no-deps -T -e RESTORE="$name" api sh -c \
  'cp "/backups/$RESTORE" /data/restoring && rm -f /data/board.sqlite-wal /data/board.sqlite-shm && mv /data/restoring /data/board.sqlite'
compose "$live" up -d --no-build --wait api
echo "scores are back to $name"
