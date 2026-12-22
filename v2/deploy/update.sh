#!/usr/bin/env bash
# Runs every minute on the home server (hack-the-dice-update.timer). When the
# deployment branch has a new commit and GitHub has built its images:
# back up the scores, switch to it, check that it answers, and go back to the
# previous release if it does not.
#
#   journalctl -u hack-the-dice-update -f     watch it work
#   rm /opt/hack-the-dice/state/failed        try a refused commit again
set -euo pipefail
# shellcheck source=common.sh
. "$(dirname "$(readlink -f "$0")")/common.sh"

release() {
  local commit="$1"
  # Joined with &&: called from an "if", where set -e does not apply.
  git -C "$REPO" fetch -q --depth 1 origin "$commit" \
    && git -C "$REPO" checkout -q --force --detach "$commit" \
    && compose "$commit" pull -q
}

# Does this address answer with that text? (Not "curl | grep -q": grep leaving early
# would make curl fail, and a good release look broken.)
answers() {
  local page
  page="$(curl -fsS -m 5 "http://127.0.0.1:$HTD_PORT$1")" && [[ "$page" == *"$2"* ]]
}

start() {
  compose "$1" up -d --no-build --remove-orphans --wait --wait-timeout 90 \
    && answers / '<title>Hack the Dice' \
    && answers /api/health '"ok":true'
}

# Everything in a function, so that bash has read it all before the checkout replaces this file.
main() {
  exec 9>"$STATE/lock"
  flock -n 9 || exit 0

  local want live part image
  want="$(git -C "$REPO" ls-remote origin "refs/heads/$HTD_BRANCH" | cut -f1)" || true
  if [ -z "$want" ]; then echo "GitHub did not answer; trying again in a minute"; exit 0; fi
  live="$(state live)"
  if [ "$want" = "$live" ] || [ "$want" = "$(state failed)" ]; then exit 0; fi

  for part in web api; do
    if ! docker manifest inspect "$HTD_IMAGES-$part:$want" >/dev/null 2>&1; then
      # Said once per commit: a red test on GitHub would otherwise fill the log.
      if [ "$(state waiting)" != "$want" ]; then
        echo "${want:0:7} is on its way: waiting for GitHub to test and build it"
        echo "$want" >"$STATE/waiting"
      fi
      exit 0
    fi
  done

  echo "releasing ${want:0:7} (now running: ${live:0:7})"
  if release "$want" \
    && compose "$want" run --rm --no-deps -T api node --disable-warning=ExperimentalWarning backup.mjs \
    && start "$want"; then
    echo "$want" >"$STATE/live"
    rm -f "$STATE/failed" "$STATE/waiting"
    echo "${want:0:7} is live"
    # Keep this release and the one before it; touch nobody else's images.
    docker images --format '{{.Repository}}:{{.Tag}}' | grep "^$HTD_IMAGES-" | while read -r image; do
      case "$image" in *:"$want" | *:"${live:-none}") ;; *) docker rmi "$image" >/dev/null || true ;; esac
    done
    exit 0
  fi

  echo "$want" >"$STATE/failed"
  echo "${want:0:7} did not start; its last words:"
  compose "$want" logs --tail 30 || true
  if [ -n "$live" ]; then
    echo "going back to ${live:0:7}"
    release "$live" || echo "could not fetch ${live:0:7} again; using what is here"
    start "$live"
    echo "${live:0:7} is running again"
  fi
  exit 1
}

main "$@"
