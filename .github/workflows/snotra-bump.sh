#!/usr/bin/env bash
# Puts the image snotra-image.yml just built and checked into production: writes its tag
# into the Snotra repository, pushes Snotra's `main`, and waits for production to serve it.
# Coolify redeploys on its own when `main` changes the file it watches.
#
# The "Bump Snotra" job of snotra-image.yml plays the subcommands in this order:
#   skip          prints skip=true (for GITHUB_OUTPUT) when a pushed commit carries the
#                 line `Snotra-Deploy: manual` (the change needs a hand-made Snotra commit)
#   clone         clones Snotra's main into SNOTRA_DIR
#   dependencies  installs in SNOTRA_DIR the one package its guarding tests import,
#                 at the version and integrity of Snotra's package-lock.json
#   bump          changes the one line naming the image, replays the Snotra tests that
#                 guard it, commits, waits until LibreChat runs no generation (target
#                 librechat only: its redeploy would cut them) and pushes to main; a
#                 refused push starts again from the new main
#   wait          polls production until it serves BUILD_COMMIT, fails after the timeout
#
# The same file lives in Snotra's LibreChat and canvas-drop forks; SNOTRA_TARGET says
# which image it moves. Environment, all required by the subcommands that read them:
#   SNOTRA_TARGET     librechat | canvas-drop
#   IMAGE_TAG         the tag just published
#   BUILD_COMMIT      the 40-char fork commit the image was built from
#   SNOTRA_REPOSITORY clone address of Snotra
#   SNOTRA_DIR        where the clone lives
#   FORK_REPOSITORY   owner/name of this fork, for the GitHub compare API (gh)
#   RUN_URL           the workflow run, quoted in the commit message
#   PUSHED_MESSAGES   the messages of the pushed commits (skip)
#   SERVED_BASE_URL   the production address of the target (wait; bump for librechat)
#   LIBRECHAT_METRICS_SECRET  LibreChat's METRICS_SECRET, to read its /metrics (bump for
#                     librechat)
#
# Test: bash .github/workflows/tests/snotra-bump.sh
set -euo pipefail

# Caps, overridable from the environment.
SNOTRA_PUSH_ATTEMPTS=${SNOTRA_PUSH_ATTEMPTS:-5}
SNOTRA_DEPLOY_TIMEOUT_SECONDS=${SNOTRA_DEPLOY_TIMEOUT_SECONDS:-2400}
SNOTRA_DEPLOY_POLL_SECONDS=${SNOTRA_DEPLOY_POLL_SECONDS:-30}
SNOTRA_REQUEST_TIMEOUT_SECONDS=${SNOTRA_REQUEST_TIMEOUT_SECONDS:-15}
# How long the push to main waits for LibreChat to run no generation, every push attempt
# together, and how often it looks. At the cap, nothing is pushed: a person's answer is never
# cut to ship an image.
SNOTRA_IDLE_TIMEOUT_SECONDS=${SNOTRA_IDLE_TIMEOUT_SECONDS:-1800}
SNOTRA_IDLE_POLL_SECONDS=${SNOTRA_IDLE_POLL_SECONDS:-15}

# The author of every commit this script writes. Snotra's `npm run push -- --main` merges
# main into dev only when main's extra commits all come from this author.
BOT_NAME='Snotra image bump'
BOT_EMAIL='snotra-image-bump@users.noreply.github.com'
# The npm package the guarding tests import (librechat/*.test.mjs read the compose with it).
TEST_DEPENDENCY=js-yaml

# On stderr: a function whose output is captured still shows its error.
fail() {
  echo "::error::$*" >&2
  exit 1
}

require() {
  local name
  for name in "$@"; do
    [[ -n "${!name:-}" ]] || fail "$name is not set"
  done
}

# Sets the facts of SNOTRA_TARGET: the file, the line pattern, the tag pattern, the tests.
load_target() {
  require SNOTRA_TARGET
  case "$SNOTRA_TARGET" in
    librechat)
      # LibreChat is a Coolify application built from brand/Dockerfile (rolling updates).
      target_file=librechat/brand/Dockerfile
      line_pattern='^(ARG[[:space:]]+LIBRECHAT_IMAGE_TAG=)([^[:space:]]+)([[:space:]]*)$'
      # <upstream base>-snotra-<sha>: a v* tag, or main-<date>-<sha> (see snotra-image.yml).
      tag_pattern='^(v[0-9]+\.[0-9]+\.[0-9]+|main-[0-9]{8}-[0-9a-f]{9})-snotra-([0-9a-f]{12})$'
      # Snotra names each test file after its level since ffc5ffb08 (29/12).
      guarding_tests=(
        librechat/librechat-base-image.unit.test.mjs
        librechat/librechat-base-image-published.integration.test.mjs
        scripts/check-served-versions.unit.test.ts
      )
      ;;
    canvas-drop)
      target_file=canvas-drop/Dockerfile
      line_pattern='^(FROM[[:space:]]+ghcr\.io/frinyvonnick/canvas-drop:)([^[:space:]]+)([[:space:]]*)$'
      tag_pattern='^snotra-([0-9a-f]{12})$'
      guarding_tests=(
        librechat/librechat-base-image-published.integration.test.mjs
        scripts/check-served-versions.unit.test.ts
      )
      ;;
    *) fail "SNOTRA_TARGET must be librechat or canvas-drop: $SNOTRA_TARGET" ;;
  esac
}

# The 12-char fork commit of a tag, or a failure when the tag is out of format.
tag_commit() {
  [[ "$1" =~ $tag_pattern ]] || fail "tag out of format for $SNOTRA_TARGET: $1"
  # The commit is the last group of the pattern, whatever the target.
  printf '%s\n' "${BASH_REMATCH[${#BASH_REMATCH[@]} - 1]}"
}

check_build() {
  require IMAGE_TAG BUILD_COMMIT
  [[ "$BUILD_COMMIT" =~ ^[0-9a-f]{40}$ ]] || fail "BUILD_COMMIT is not a full sha"
  local image_commit
  image_commit=$(tag_commit "$IMAGE_TAG")
  [[ "$image_commit" == "${BUILD_COMMIT::12}" ]] ||
    fail "IMAGE_TAG $IMAGE_TAG does not name BUILD_COMMIT ${BUILD_COMMIT::12}"
}

command_skip() {
  if grep -qx 'Snotra-Deploy: manual' <<< "${PUSHED_MESSAGES:-}"; then
    echo "::notice::A pushed commit carries Snotra-Deploy: manual; Snotra is left to a hand-made commit." >&2
    echo "skip=true"
  else
    echo "skip=false"
  fi
}

command_clone() {
  require SNOTRA_REPOSITORY SNOTRA_DIR
  git clone --quiet --depth 1 --branch main --single-branch "$SNOTRA_REPOSITORY" "$SNOTRA_DIR"
}

command_dependencies() {
  require SNOTRA_DIR RUNNER_TEMP
  cd "$SNOTRA_DIR"
  local locked version integrity tarball actual
  locked=$(node -e '
    const lock = JSON.parse(require("fs").readFileSync("package-lock.json", "utf8"));
    const entry = lock.packages?.["node_modules/" + process.argv[1]];
    if (!entry?.version || !entry?.integrity?.startsWith("sha512-")) process.exit(1);
    console.log(entry.version + " " + entry.integrity);
  ' "$TEST_DEPENDENCY") || fail "$TEST_DEPENDENCY has no sha512 entry in Snotra's package-lock.json"
  read -r version integrity <<< "$locked"
  tarball=$(npm pack --silent --pack-destination "$RUNNER_TEMP" "$TEST_DEPENDENCY@$version")
  actual="sha512-$(openssl dgst -sha512 -binary "$RUNNER_TEMP/$tarball" | base64 -w0)"
  [[ "$actual" == "$integrity" ]] || fail "$TEST_DEPENDENCY@$version does not match the integrity of package-lock.json"
  mkdir -p "node_modules/$TEST_DEPENDENCY"
  tar -xzf "$RUNNER_TEMP/$tarball" -C "node_modules/$TEST_DEPENDENCY" --strip-components=1
  echo "$TEST_DEPENDENCY@$version installed, integrity checked."
}

# Prints the current tag of the target line; fails unless exactly one line matches.
current_tag() {
  local matches
  matches=$(grep -cE "$line_pattern" "$target_file" || true)
  [[ "$matches" == "1" ]] || fail "$target_file must name the image on exactly one line ($matches found)"
  sed -nE "s#${line_pattern}#\\2#p" "$target_file"
}

# Fails unless BUILD_COMMIT comes after the commit Snotra serves on the fork's history:
# a rerun of an old run must never take production back.
check_moves_forward() {
  local current_commit=$1 status
  status=$(gh api "repos/${FORK_REPOSITORY}/compare/${current_commit}...${BUILD_COMMIT}" --jq .status) ||
    fail "Could not compare ${current_commit} with ${BUILD_COMMIT::12} on ${FORK_REPOSITORY}"
  [[ "$status" == "ahead" ]] ||
    fail "${BUILD_COMMIT::12} is not after ${current_commit}, the commit Snotra serves (compare: ${status:0:20})"
}

# Sets running to how many generations LibreChat runs (the sum of its generation_jobs_in_flight
# gauge, every store), or to nothing when the answer is unreadable, and curl_exit to curl's
# exit code. Only a whole answer is read: a transfer cut midway (curl 18, 28...) could hold
# the TYPE line and no sample, which would read as idle. A gauge never set since the start
# serves only its TYPE line: no generation. The answer is untrusted: only a count comes out,
# never any of its text. The secret goes in a header read from a file, off the command line.
read_running_generations() {
  local body
  running=''
  curl_exit=0
  body=$(curl --silent --fail --max-time "$SNOTRA_REQUEST_TIMEOUT_SECONDS" \
    --header @<(printf 'Authorization: Bearer %s\n' "$LIBRECHAT_METRICS_SECRET") \
    "${SERVED_BASE_URL}/metrics" 2> /dev/null) || curl_exit=$?
  ((curl_exit == 0)) || return 0
  running=$(node -e "let input = ''; process.stdin.on('data', (d) => (input += d)).on('end', () => {
      const lines = input.split('\n');
      if (!lines.includes('# TYPE generation_jobs_in_flight gauge')) return;
      let total = 0;
      for (const line of lines) {
        if (!/^generation_jobs_in_flight[{ ]/.test(line)) continue;
        const sample = /^generation_jobs_in_flight(\{[^}]*\})? ([0-9]+)$/.exec(line);
        if (!sample) return;
        total += Number(sample[2]);
      }
      console.log(total);
    });" <<< "$body") || running=''
}

# Returns once LibreChat runs no generation; fails at idle_deadline (epoch seconds), so the
# redeploy that would cut a running answer never starts. The deadline is set once per bump:
# it holds for every push attempt together.
wait_for_idle_librechat() {
  local running curl_exit
  while true; do
    read_running_generations
    if [[ "$running" == 0 ]]; then
      echo "LibreChat runs no generation; pushing."
      return 0
    fi
    echo "LibreChat runs ${running:-an unreadable number of} generation(s); waiting before the push."
    (($(date +%s) < idle_deadline)) || break
    sleep "$SNOTRA_IDLE_POLL_SECONDS"
  done
  if [[ -n "$running" ]]; then
    fail "LibreChat still runs ${running} generation(s) after ${SNOTRA_IDLE_TIMEOUT_SECONDS} s; main is left unchanged, rerun this job once it is idle"
  fi
  if ((curl_exit != 0)); then
    fail "${SERVED_BASE_URL}/metrics could not be read for ${SNOTRA_IDLE_TIMEOUT_SECONDS} s (last read: curl exit code ${curl_exit}); main is left unchanged (is LIBRECHAT_METRICS_SECRET LibreChat's METRICS_SECRET?)"
  fi
  fail "${SERVED_BASE_URL}/metrics gave no readable generation count for ${SNOTRA_IDLE_TIMEOUT_SECONDS} s; main is left unchanged"
}

write_commit_message() {
  printf '%s\n' \
    "chore(${SNOTRA_TARGET}): servir l'image du fork ${IMAGE_TAG}" \
    "" \
    "La CI du fork ${FORK_REPOSITORY} a construit et vérifié cette image depuis le" \
    "commit ${BUILD_COMMIT} de la branche snotra." \
    "Ce commit ne change que la ligne de ${target_file} qui la nomme." \
    "" \
    "Écrit par le job « Bump Snotra » de snotra-image.yml, dans le run :" \
    "${RUN_URL}" \
    "Retour arrière : git revert de ce commit, puis push de main." \
    > "$1"
}

command_bump() {
  load_target
  check_build
  require SNOTRA_DIR FORK_REPOSITORY RUN_URL
  local idle_deadline
  if [[ "$SNOTRA_TARGET" == librechat ]]; then
    require SERVED_BASE_URL LIBRECHAT_METRICS_SECRET
    idle_deadline=$(($(date +%s) + SNOTRA_IDLE_TIMEOUT_SECONDS))
  fi
  cd "$SNOTRA_DIR"
  local attempt current current_commit message_file
  message_file=$(mktemp)
  for ((attempt = 1; attempt <= SNOTRA_PUSH_ATTEMPTS; attempt++)); do
    if ((attempt > 1)); then
      git fetch --quiet --depth 1 origin main
      git checkout --quiet -B main FETCH_HEAD
    fi
    current=$(current_tag)
    if [[ "$current" == "$IMAGE_TAG" ]]; then
      echo "Snotra main already serves ${IMAGE_TAG}; nothing to commit."
      return 0
    fi
    current_commit=$(tag_commit "$current")
    check_moves_forward "$current_commit"
    sed -i -E "s#${line_pattern}#\\1${IMAGE_TAG}\\3#" "$target_file"
    [[ "$(git diff --numstat)" == "1"$'\t'"1"$'\t'"$target_file" ]] ||
      fail "the change is not one line of $target_file"
    node --experimental-strip-types --test "${guarding_tests[@]}" ||
      fail "Snotra's tests refuse ${IMAGE_TAG}; main is left unchanged"
    write_commit_message "$message_file"
    git add -- "$target_file"
    git -c user.name="$BOT_NAME" -c user.email="$BOT_EMAIL" commit --quiet --file "$message_file"
    # Right before the push: Coolify redeploys LibreChat as soon as main changes.
    [[ "$SNOTRA_TARGET" != librechat ]] || wait_for_idle_librechat
    if git push --quiet origin HEAD:refs/heads/main; then
      echo "Pushed $(git rev-parse --short=12 HEAD) to Snotra main: ${target_file} names ${IMAGE_TAG}."
      return 0
    fi
    echo "Push $attempt of $SNOTRA_PUSH_ATTEMPTS refused; starting again from the new main."
  done
  fail "Snotra main refused the bump $SNOTRA_PUSH_ATTEMPTS times"
}

# Prints the 12-char commit production serves, or nothing when the answer is unreadable.
# The answer is untrusted: only a well-formed commit (and, for LibreChat, branch snotra)
# comes out, never any of its text.
read_served_commit() {
  local path script
  if [[ "$SNOTRA_TARGET" == librechat ]]; then
    path=/api/config
    script='const b = JSON.parse(input)?.buildInfo;
      if (b?.branch === "snotra" && typeof b.commit === "string" && /^[0-9a-f]{12,40}$/.test(b.commit)) console.log(b.commit.slice(0, 12));'
  else
    path=/healthz
    script='const c = JSON.parse(input)?.commit;
      if (typeof c === "string" && /^[0-9a-f]{40}$/.test(c)) console.log(c.slice(0, 12));'
  fi
  curl --silent --show-error --fail --max-time "$SNOTRA_REQUEST_TIMEOUT_SECONDS" "${SERVED_BASE_URL}${path}" 2> /dev/null |
    node -e "let input = ''; process.stdin.on('data', (d) => (input += d)).on('end', () => { try { $script } catch {} });" ||
    true
}

command_wait() {
  load_target
  check_build
  require SERVED_BASE_URL
  local deadline=$((SECONDS + SNOTRA_DEPLOY_TIMEOUT_SECONDS)) served
  while true; do
    served=$(read_served_commit)
    if [[ "$served" == "${BUILD_COMMIT::12}" ]]; then
      echo "${SERVED_BASE_URL} serves ${served}."
      return 0
    fi
    echo "${SERVED_BASE_URL} serves ${served:-an unreadable commit}, waiting for ${BUILD_COMMIT::12}."
    ((SECONDS < deadline)) || break
    sleep "$SNOTRA_DEPLOY_POLL_SECONDS"
  done
  fail "${SERVED_BASE_URL} does not serve ${BUILD_COMMIT::12} after ${SNOTRA_DEPLOY_TIMEOUT_SECONDS} s"
}

case "${1:-}" in
  skip) command_skip ;;
  clone) command_clone ;;
  dependencies) command_dependencies ;;
  bump) command_bump ;;
  wait) command_wait ;;
  *) fail "usage: $0 skip|clone|dependencies|bump|wait" ;;
esac
