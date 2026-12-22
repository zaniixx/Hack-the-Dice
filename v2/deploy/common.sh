# shellcheck shell=bash
# Shared by the server's scripts: where things are, and how to call compose.
#
#   /opt/hack-the-dice/
#     settings   HTD_PORT and friends, written once by install.sh
#     repo/      the released commit (only the files the server needs)
#     state/     live: the commit running now · failed: one that would not start
#     backups/   copies of the scores (backup.mjs), fetched from here by Proxmox
export HTD_ROOT="${HTD_ROOT:-/opt/hack-the-dice}"
REPO="$HTD_ROOT/repo"
STATE="$HTD_ROOT/state"
# shellcheck source=/dev/null
set -a; . "$HTD_ROOT/settings"; set +a
HTD_PORT="${HTD_PORT:-8090}"
HTD_BRANCH="${HTD_BRANCH:-deployment}"
HTD_IMAGES="${HTD_IMAGES:-ghcr.io/zaniixx/hack-the-dice}"
export HTD_PORT

# compose <commit> <arguments...>
compose() {
  local tag="$1"; shift
  HTD_TAG="$tag" docker compose -f "$REPO/v2/compose.yaml" -f "$REPO/v2/deploy/compose.yaml" "$@"
}

state() { cat "$STATE/$1" 2>/dev/null || true; }
