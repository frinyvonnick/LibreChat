#!/usr/bin/env bash
# Plays .github/workflows/snotra-bump.sh against a local bare repository that stands for
# Snotra, with a fake `gh` (the compare API) and a fake `curl` (production), one case per
# behaviour, and checks the exit code and what Snotra's main became.
# The guarding tests of the fake Snotra pass, or fail when FAKE_SNOTRA_TESTS=red.
#
# Run from anywhere: bash .github/workflows/tests/snotra-bump.sh
# Exit 0 when every case gives the expected result, 1 otherwise.
set -uo pipefail

tests_dir=$(cd "$(dirname "$0")" && pwd)
script="$tests_dir/../snotra-bump.sh"
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
# The scratch repositories keep the files byte for byte, whatever the git config says.
export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.autocrlf GIT_CONFIG_VALUE_0=false

old_commit=0123456789ab
# Stands for LibreChat's METRICS_SECRET; a test value, never a real one.
fake_metrics_secret=fake-metrics-secret-for-tests
build_commit=89abcdef0123456789abcdef0123456789abcdef
other_commit=fedcba9876543210fedcba9876543210fedcba98
failures=0

mkdir -p "$work_dir/bin"
printf '#!%s\nprintf "%%s\\n" "$FAKE_COMPARE_STATUS"\n' "$BASH" > "$work_dir/bin/gh"
# /metrics answers the next file of FAKE_METRICS_DIR (the last one repeats; "refused" is a
# 401; a file <n>.exit makes curl stop with that code after printing answer <n>, as a cut
# transfer does), and records the arguments and the headers it was sent. Any other address answers
# the next line of FAKE_CURL_ANSWERS (the last one repeats).
{
  printf '#!%s\n' "$BASH"
  cat <<'FAKE_CURL'
if [[ ${!#} == */metrics ]]; then
  printf '%s\n' "$*" >> "$FAKE_METRICS_ARGS"
  while (($#)); do
    if [[ $1 == --header ]]; then shift; cat "${1#@}" >> "$FAKE_METRICS_HEADERS"; fi
    shift
  done
  n=$(cat "$FAKE_METRICS_COUNT" 2>/dev/null || echo 0); echo $((n + 1)) > "$FAKE_METRICS_COUNT"
  answer="$FAKE_METRICS_DIR/$((n + 1))"
  [[ -f $answer ]] || answer="$FAKE_METRICS_DIR/$(ls "$FAKE_METRICS_DIR" | sort -n | tail -n1)"
  if [[ "$(cat "$answer")" == refused ]]; then
    echo "curl: (22) The requested URL returned error: 401" >&2
    exit 22
  fi
  cat "$answer"
  [[ -f $answer.exit ]] && exit "$(cat "$answer.exit")"
  exit 0
fi
n=$(cat "$FAKE_CURL_COUNT" 2>/dev/null || echo 0); echo $((n + 1)) > "$FAKE_CURL_COUNT"
line=$(sed -n "$((n + 1))p" "$FAKE_CURL_ANSWERS"); [[ -n "$line" ]] || line=$(tail -n1 "$FAKE_CURL_ANSWERS")
printf "%s" "$line"
FAKE_CURL
} > "$work_dir/bin/curl"
# A fake clock for the idle wait: `date +%s` reads FAKE_CLOCK (1000 when absent), `sleep`
# moves it forward at once. Any other use of date goes to the real one.
real_date=$(command -v date)
printf '#!%s\nif [[ "$*" == +%%s ]]; then cat "$FAKE_CLOCK" 2>/dev/null || echo 1000; else exec %q "$@"; fi\n' \
  "$BASH" "$real_date" > "$work_dir/bin/date"
printf '#!%s\nnow=$(cat "$FAKE_CLOCK" 2>/dev/null || echo 1000); echo $((now + ${1%%%%.*})) > "$FAKE_CLOCK"\n' \
  "$BASH" > "$work_dir/bin/sleep"
chmod +x "$work_dir/bin/gh" "$work_dir/bin/curl"
chmod +x "$work_dir/bin/date" "$work_dir/bin/sleep"

# A fresh bare "Snotra" whose main names the old images; prints its path.
make_snotra() {
  local seed="$work_dir/seed" bare="$work_dir/snotra-$RANDOM$RANDOM.git" test_file
  rm -rf "$seed" && mkdir -p "$seed/librechat/brand" "$seed/canvas-drop" "$seed/scripts"
  # Snotra builds LibreChat from brand/Dockerfile (Coolify application, build pack Dockerfile).
  printf '%s\n' '# ARG LIBRECHAT_IMAGE_TAG=v0.8.9-snotra-000000000000 in a comment' 'ARG LIBRECHAT_VERSION=v0.8.9' \
    "ARG LIBRECHAT_IMAGE_TAG=v0.8.9-snotra-$old_commit" 'FROM ghcr.io/frinyvonnick/librechat-api:${LIBRECHAT_IMAGE_TAG}' \
    > "$seed/librechat/brand/Dockerfile"
  printf '%s\n' '# FROM ghcr.io/frinyvonnick/canvas-drop:snotra-000000000000 in a comment' \
    "FROM ghcr.io/frinyvonnick/canvas-drop:snotra-$old_commit" 'HEALTHCHECK NONE' \
    > "$seed/canvas-drop/Dockerfile"
  # The names Snotra gives these tests since ffc5ffb08 (29/12): each test file names its level.
  for test_file in librechat/librechat-base-image.unit.test.mjs \
    librechat/librechat-base-image-published.integration.test.mjs scripts/check-served-versions.unit.test.ts; do
    printf '%s\n' "import { test } from 'node:test';" "import assert from 'node:assert/strict';" \
      "test('guard', () => assert.notEqual(process.env.FAKE_SNOTRA_TESTS, 'red'));" > "$seed/$test_file"
  done
  git -C "$seed" init --quiet --initial-branch=main
  git -C "$seed" add . && git -C "$seed" -c user.name=t -c user.email=t@t commit --quiet -m seed
  git clone --quiet --bare "$seed" "$bare"
  printf '%s\n' "$bare"
}

# run_script <subcommand> <target> [VAR=value...]: runs the script, output in $work_dir/out.
run_script() {
  local subcommand=$1 target=$2
  shift 2
  env PATH="$work_dir/bin:$PATH" SNOTRA_TARGET="$target" BUILD_COMMIT=$build_commit \
    SNOTRA_DIR="$work_dir/clone" FORK_REPOSITORY=frinyvonnick/canvas-drop \
    RUN_URL=https://github.com/frinyvonnick/canvas-drop/actions/runs/20123456789 \
    FAKE_COMPARE_STATUS=ahead FAKE_CURL_COUNT="$work_dir/curl-count" FAKE_CURL_ANSWERS="$work_dir/answers" \
    SNOTRA_DEPLOY_POLL_SECONDS=0 SNOTRA_DEPLOY_TIMEOUT_SECONDS=0 \
    SERVED_BASE_URL=https://example.invalid LIBRECHAT_METRICS_SECRET="$fake_metrics_secret" \
    FAKE_METRICS_DIR="$work_dir/metrics" FAKE_METRICS_COUNT="$work_dir/metrics-count" \
    FAKE_METRICS_ARGS="$work_dir/metrics-args" FAKE_METRICS_HEADERS="$work_dir/metrics-headers" \
    SNOTRA_IDLE_POLL_SECONDS=0 SNOTRA_IDLE_TIMEOUT_SECONDS=0 FAKE_CLOCK="$work_dir/clock" \
    "$@" bash "$script" "$subcommand" > "$work_dir/out" 2>&1
}

# The /metrics text of a LibreChat running <count> generations ("none": the gauge was never
# set, so only its HELP and TYPE lines are served).
metrics_text() {
  printf '%s\n' '# HELP generation_jobs_total Generation jobs by backing store and result' \
    '# TYPE generation_jobs_total counter' 'generation_jobs_total{store="memory",result="completed"} 7' \
    '# HELP generation_jobs_in_flight Generation jobs currently running in this process' \
    '# TYPE generation_jobs_in_flight gauge'
  [[ $1 == none ]] || printf 'generation_jobs_in_flight{store="memory"} %s\n' "$1"
}

# set_metrics <answer>...: the answers of /metrics, in order. An answer is a count, "none",
# "refused", cut-<count or none>-<curl exit code> (that text, then curl stops with the code),
# or a file of $work_dir holding the whole text.
set_metrics() {
  local index=0 answer
  rm -rf "$work_dir/metrics" "$work_dir/metrics-count" "$work_dir/metrics-args" "$work_dir/metrics-headers" \
    "$work_dir/clock"
  mkdir -p "$work_dir/metrics"
  for answer in "$@"; do
    index=$((index + 1))
    case "$answer" in
      refused) echo refused > "$work_dir/metrics/$index" ;;
      none | [0-9]*) metrics_text "$answer" > "$work_dir/metrics/$index" ;;
      cut-*-*)
        metrics_text "$(cut -d- -f2 <<< "$answer")" > "$work_dir/metrics/$index"
        cut -d- -f3 <<< "$answer" > "$work_dir/metrics/$index.exit"
        ;;
      *) cp "$work_dir/$answer" "$work_dir/metrics/$index" ;;
    esac
  done
}

image_tag_of() {
  [[ $1 == librechat ]] && echo "v0.8.9-snotra-${build_commit::12}" || echo "snotra-${build_commit::12}"
}

# play_bump <name> <target> <expected exit> <expected new commits on main> [VAR=value...]
play_bump() {
  local name=$1 target=$2 expected_exit=$3 expected_commits=$4
  shift 4
  local bare exit_code before after
  bare=$(make_snotra)
  rm -rf "$work_dir/clone"
  run_script clone "$target" SNOTRA_REPOSITORY="$bare" > /dev/null
  before=$(git -C "$bare" rev-list --count main)
  if [[ -n "${INTRUDER:-}" ]]; then
    # Another commit lands on main between the clone and the push.
    git clone --quiet "$bare" "$work_dir/intruder" && echo note > "$work_dir/intruder/NOTE" &&
      git -C "$work_dir/intruder" add NOTE &&
      git -C "$work_dir/intruder" -c user.name=t -c user.email=t@t commit --quiet -m intruder &&
      git -C "$work_dir/intruder" push --quiet origin main && rm -rf "$work_dir/intruder"
    before=$((before + 1))
  fi
  # By default LibreChat runs no generation.
  set_metrics ${METRICS:-0}
  if [[ -n "${REFUSE_PUSH:-}" ]]; then
    printf '#!/bin/sh\nexit 1\n' > "$bare/hooks/pre-receive" && chmod +x "$bare/hooks/pre-receive"
  fi
  run_script bump "$target" SNOTRA_REPOSITORY="$bare" IMAGE_TAG="${TAG:-$(image_tag_of "$target")}" "$@"
  exit_code=$?
  after=$(git -C "$bare" rev-list --count main)
  if [[ $exit_code -ne $expected_exit || $((after - before)) -ne $expected_commits ]]; then
    echo "FAIL: $name (exit $exit_code, expected $expected_exit; new commits $((after - before)), expected $expected_commits)"
    sed 's/^/    /' "$work_dir/out"
    failures=$((failures + 1))
    return
  fi
  if ((expected_commits > 0)) && ! check_bump_commit "$bare" "$target"; then
    echo "FAIL: $name (the commit on main is not the expected bump)"
    failures=$((failures + 1))
    return
  fi
  if [[ -n "${EXPECT_OUTPUT:-}" ]] && ! grep -q -- "$EXPECT_OUTPUT" "$work_dir/out"; then
    echo "FAIL: $name (the output does not say: $EXPECT_OUTPUT)"
    sed 's/^/    /' "$work_dir/out"
    failures=$((failures + 1))
    return
  fi
  if [[ -n "${EXPECT_METRICS_CALLS:-}" && "$(cat "$work_dir/metrics-count" 2>/dev/null || echo 0)" != "$EXPECT_METRICS_CALLS" ]]; then
    echo "FAIL: $name (/metrics read $(cat "$work_dir/metrics-count" 2>/dev/null || echo 0) time(s), expected $EXPECT_METRICS_CALLS)"
    failures=$((failures + 1))
    return
  fi
  echo "ok: $name"
}

# The commit on top of main changes one line, written by the bot, with a valid header.
check_bump_commit() {
  local bare=$1 target=$2 file tag
  tag=${TAG:-$(image_tag_of "$target")}
  [[ $target == librechat ]] && file=librechat/brand/Dockerfile || file=canvas-drop/Dockerfile
  [[ "$(git -C "$bare" log -1 --format=%ae main)" == snotra-image-bump@users.noreply.github.com ]] &&
    [[ "$(git -C "$bare" log -1 --format=%s main)" == "chore($target): servir l'image du fork $tag" ]] &&
    [[ "$(git -C "$bare" diff --numstat main~1 main)" == "1"$'\t'"1"$'\t'"$file" ]] &&
    # Snotra's commit-msg hook refuses a line over 100 characters.
    ! git -C "$bare" log -1 --format=%B main | grep -q '.\{101\}' &&
    git -C "$bare" show main:"$file" | grep -qx "\(ARG LIBRECHAT_IMAGE_TAG=\|FROM ghcr.io/frinyvonnick/canvas-drop:\)$tag"
}

# play_skip <name> <messages> <expected output>
play_skip() {
  run_script skip librechat PUSHED_MESSAGES="$2"
  if grep -qx "$3" "$work_dir/out"; then echo "ok: $1"; else
    echo "FAIL: $1"
    sed 's/^/    /' "$work_dir/out"
    failures=$((failures + 1))
  fi
}

# play_wait <name> <target> <expected exit> <answers, one per line>
play_wait() {
  local name=$1 target=$2 expected_exit=$3 exit_code
  printf '%s\n' "$4" > "$work_dir/answers" && rm -f "$work_dir/curl-count"
  run_script wait "$target" IMAGE_TAG="$(image_tag_of "$target")" SERVED_BASE_URL=https://example.invalid \
    SNOTRA_DEPLOY_TIMEOUT_SECONDS="${TIMEOUT:-0}"
  exit_code=$?
  if [[ $exit_code -ne $expected_exit ]] || grep -q '^::warning\|^::notice' "$work_dir/out"; then
    echo "FAIL: $name (exit $exit_code, expected $expected_exit)"
    sed 's/^/    /' "$work_dir/out"
    failures=$((failures + 1))
  else
    echo "ok: $name"
  fi
}

play_skip "a commit with the manual line skips" $'feat: x\n\nSnotra-Deploy: manual' 'skip=true'
play_skip "a commit without it does not" $'feat: x\n\nmentions Snotra-Deploy: manual inline' 'skip=false'

play_bump "LibreChat: one line, one commit on main" librechat 0 1
play_bump "canvas-drop: the FROM line, not the comment" canvas-drop 0 1
play_bump "red Snotra tests leave main unchanged" librechat 1 0 FAKE_SNOTRA_TESTS=red
play_bump "an older build never takes production back" librechat 1 0 FAKE_COMPARE_STATUS=behind
play_bump "a build on another history is refused" canvas-drop 1 0 FAKE_COMPARE_STATUS=diverged
TAG="v0.8.9-snotra-${other_commit::12}" play_bump "a tag that names another commit is refused" librechat 1 0
TAG="snotra" play_bump "a moving tag is refused" canvas-drop 1 0
TAG="main-20261219-f445c04b7-snotra-${build_commit::12}" \
  play_bump "LibreChat: a tag on an upstream main base is bumped" librechat 0 1
TAG="main-20261219-f445c04b7-snotra-${other_commit::12}" \
  play_bump "LibreChat: a main base tag that names another commit is refused" librechat 1 0
TAG="main-2026121-f445c04b7-snotra-${build_commit::12}" \
  play_bump "LibreChat: a main base tag out of format is refused" librechat 1 0
INTRUDER=1 play_bump "a push refused by a newer main starts again from it" librechat 0 1
REFUSE_PUSH=1 play_bump "a push refused every time fails after the attempts" librechat 1 0 SNOTRA_PUSH_ATTEMPTS=2

# LibreChat waits until it runs no generation before the push that redeploys it.
METRICS="2 1 0" EXPECT_METRICS_CALLS=3 play_bump "LibreChat: the push waits until no generation runs" \
  librechat 0 1 SNOTRA_IDLE_TIMEOUT_SECONDS=5
METRICS="none" play_bump "LibreChat: a gauge never set means no generation" librechat 0 1
EXPECT_OUTPUT="::error::.*still runs 1 generation" METRICS="1" \
  play_bump "LibreChat: still busy at the cap, main is left unchanged" librechat 1 0
EXPECT_OUTPUT="curl exit code 22" METRICS="refused" \
  play_bump "LibreChat: a refused /metrics is never idle, and the curl code is told" librechat 1 0
# A transfer cut after the TYPE line, or between two stores, is never read as idle.
EXPECT_OUTPUT="curl exit code 18" METRICS="cut-none-18" \
  play_bump "LibreChat: a transfer cut after the TYPE line (curl 18) is never idle" librechat 1 0
EXPECT_OUTPUT="curl exit code 28" METRICS="cut-none-28" \
  play_bump "LibreChat: a transfer that times out after the TYPE line (curl 28) is never idle" librechat 1 0
METRICS="cut-0-18" play_bump "LibreChat: a transfer cut between two stores is never idle" librechat 1 0
# The cap holds for every push attempt together: attempt 1 waits 5 s, attempt 2 waits 5 s,
# attempt 3 starts at the cap and fails without waiting more.
EXPECT_OUTPUT="still runs 1 generation" EXPECT_METRICS_CALLS=5 METRICS="1 0 1 0 1 0" REFUSE_PUSH=1 \
  play_bump "LibreChat: the cap holds for every push attempt together" librechat 1 0 \
  SNOTRA_PUSH_ATTEMPTS=3 SNOTRA_IDLE_TIMEOUT_SECONDS=10 SNOTRA_IDLE_POLL_SECONDS=5
metrics_text 0 | sed 's/^generation_jobs_in_flight{store="memory"} 0$/generation_jobs_in_flight{store="memory"} zero/' \
  > "$work_dir/metrics-garbled"
METRICS="metrics-garbled" play_bump "LibreChat: a garbled gauge is never idle" librechat 1 0
metrics_text 0 > "$work_dir/metrics-two-stores"
echo 'generation_jobs_in_flight{store="redis"} 2' >> "$work_dir/metrics-two-stores"
METRICS="metrics-two-stores" play_bump "LibreChat: every store counts" librechat 1 0
metrics_text none | grep -v '^# TYPE generation_jobs_in_flight' > "$work_dir/metrics-no-gauge"
METRICS="metrics-no-gauge" play_bump "LibreChat: an answer without the gauge is never idle" librechat 1 0
printf '%s\n' '::notice::injected' > "$work_dir/metrics-injected"
METRICS="metrics-injected" play_bump "LibreChat: an unreadable answer is not echoed" librechat 1 0
if grep -q '^::notice' "$work_dir/out"; then
  echo "FAIL: LibreChat: an unreadable answer is not echoed (the answer reached the log)"
  failures=$((failures + 1))
fi
play_bump "LibreChat: no metrics secret, no push" librechat 1 0 LIBRECHAT_METRICS_SECRET=
EXPECT_METRICS_CALLS=0 play_bump "canvas-drop: never reads LibreChat's generations" canvas-drop 0 1 \
  LIBRECHAT_METRICS_SECRET=

# The secret goes in a header read from a file, never on curl's command line.
play_bump "LibreChat: the metrics secret is sent as a bearer" librechat 0 1
if grep -qF "$fake_metrics_secret" "$work_dir/metrics-args" ||
  ! grep -qxF "Authorization: Bearer $fake_metrics_secret" "$work_dir/metrics-headers"; then
  echo "FAIL: the metrics secret is not sent as a bearer header, out of the command line"
  failures=$((failures + 1))
else
  echo "ok: the metrics secret stays off the command line"
fi

# Already served: bump twice on the same Snotra.
bare=$(make_snotra)
rm -rf "$work_dir/clone" && run_script clone librechat SNOTRA_REPOSITORY="$bare" &&
  run_script bump librechat SNOTRA_REPOSITORY="$bare" IMAGE_TAG="$(image_tag_of librechat)"
before=$(git -C "$bare" rev-list --count main)
rm -rf "$work_dir/clone" && run_script clone librechat SNOTRA_REPOSITORY="$bare" &&
  run_script bump librechat SNOTRA_REPOSITORY="$bare" IMAGE_TAG="$(image_tag_of librechat)"
if [[ $? -eq 0 && "$(git -C "$bare" rev-list --count main)" == "$before" ]]; then
  echo "ok: a tag already on main is not committed again"
else
  echo "FAIL: a tag already on main is not committed again"
  failures=$((failures + 1))
fi

served_config="{\"buildInfo\":{\"commit\":\"$build_commit\",\"branch\":\"snotra\"}}"
old_config="{\"buildInfo\":{\"commit\":\"${old_commit}0000000000000000000000000000\",\"branch\":\"snotra\"}}"
TIMEOUT=5 play_wait "LibreChat: waits until the new commit is served" librechat 0 "$old_config"$'\n'"$served_config"
play_wait "LibreChat: another branch is not the build" librechat 1 \
  "{\"buildInfo\":{\"commit\":\"$build_commit\",\"branch\":\"main\"}}"
play_wait "LibreChat: still the old commit at the deadline fails" librechat 1 "$old_config"
play_wait "canvas-drop: /healthz serves the full commit" canvas-drop 0 "{\"commit\":\"$build_commit\"}"
play_wait "canvas-drop: a short commit is not proof" canvas-drop 1 "{\"commit\":\"${build_commit::12}\"}"
play_wait "an unreadable answer is never success, nor echoed" canvas-drop 1 $'not json\n::notice::injected'

echo
if ((failures > 0)); then
  echo "$failures case(s) failed."
  exit 1
fi
echo "Every case passed."
