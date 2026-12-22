#!/usr/bin/env bash
# Plays the "Compute build metadata" step of snotra-image.yml in throwaway repositories,
# one case per upstream base, and checks the image tag it writes. Separators are
# written as UTF-8 bytes, whatever the locale of the shell. The step is read from
# the workflow itself, so this tests the committed step. Also checks that the workflow
# builds and bumps for the snotra branch only.
#
# Run from anywhere: bash .github/workflows/tests/image-tag.sh
# Exit 0 when every case gives the expected result, 1 otherwise.
set -uo pipefail

tests_dir=$(cd "$(dirname "$0")" && pwd)
workflow="$tests_dir/../snotra-image.yml"
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
export GIT_CONFIG_COUNT=3 GIT_CONFIG_KEY_0=core.autocrlf GIT_CONFIG_VALUE_0=false \
  GIT_CONFIG_KEY_1=user.name GIT_CONFIG_VALUE_1=Test \
  GIT_CONFIG_KEY_2=user.email GIT_CONFIG_VALUE_2=test@example.invalid
failures=0

# The run: block of the step, without its YAML indentation.
awk '
  /- name: Compute build metadata$/ { in_step = 1; next }
  in_step && !in_run && /^[[:space:]]*run: [|]$/ {
    in_run = 1; match($0, /^[[:space:]]*/); run_indent = RLENGTH; next
  }
  in_run {
    if ($0 ~ /^[[:space:]]*$/) { print ""; next }
    match($0, /^[[:space:]]*/)
    if (RLENGTH <= run_indent) exit
    if (!block_indent) block_indent = RLENGTH
    print substr($0, block_indent + 1)
  }
' "$workflow" > "$work_dir/step.sh"
if ! grep -q 'IMAGE_TAG' "$work_dir/step.sh"; then
  echo "Could not read the run: block of \"Compute build metadata\" in $workflow" >&2
  exit 1
fi

# A fresh repository: an old upstream commit tagged v0.8.9, a newer one on main dated
# 2026-12-19 and untagged, and the fork branch on top. Prints its path.
make_repository() {
  local repository="$work_dir/repository-$RANDOM$RANDOM"
  git init --quiet --initial-branch=main "$repository"
  (
    cd "$repository" || exit 1
    echo old > a.txt && git add a.txt && git commit --quiet -m 'upstream v0.8.9'
    git tag v0.8.9
    echo new > a.txt && git add a.txt &&
      GIT_COMMITTER_DATE='2026-12-19T23:30:00Z' git commit --quiet -m 'upstream main'
    git switch --quiet -c snotra
  )
  printf '%s\n' "$repository"
}

# play <name> <expected tag, or "fails"> <base: tagged | main | foreign | none | no-file>
play() {
  local name=$1 expected=$2 base_kind=$3 repository base head out_file env_file tag exit_code
  repository=$(make_repository)
  case "$base_kind" in
    tagged) base=$(git -C "$repository" rev-parse v0.8.9) ;;
    main) base=$(git -C "$repository" rev-parse main) ;;
    foreign) base=0123456789abcdef0123456789abcdef01234567 ;;
    *) base= ;;
  esac
  if [[ $base_kind != no-file ]]; then
    {
      echo '# UPSTREAM'
      [[ -n $base ]] && printf '%s\n' "- Commit de base${SEPARATOR- }:${SEPARATOR- }\`$base\`"
      echo '- Date : 19/12/2026'
    } > "$repository/UPSTREAM.md"
    git -C "$repository" add UPSTREAM.md
  fi
  git -C "$repository" commit --quiet --allow-empty -m 'feat(snotra): fork'
  head=$(git -C "$repository" rev-parse HEAD)
  out_file="$work_dir/output-$RANDOM" env_file="$work_dir/env-$RANDOM"
  (cd "$repository" && GITHUB_OUTPUT="$out_file" GITHUB_ENV="$env_file" \
    GITHUB_REPOSITORY_OWNER=FrinYvonnick BUILD_BRANCH_NAME=snotra bash "$work_dir/step.sh") \
    > "$work_dir/out" 2>&1
  exit_code=$?
  tag=$(sed -n 's/^image-tag=//p' "$out_file" 2>/dev/null)
  expected=${expected//<head>/${head::12}}
  expected=${expected//<base>/${base::9}}
  if [[ $expected == fails ]]; then
    if [[ $exit_code -ne 0 && -z $tag ]]; then echo "ok: $name"; return; fi
  elif [[ $exit_code -eq 0 && $tag == "$expected" ]] &&
    grep -qx "IMAGE_TAG=$expected" "$env_file" &&
    grep -qx 'GHCR_IMAGE=ghcr.io/frinyvonnick/librechat-api' "$env_file"; then
    echo "ok: $name"
    return
  fi
  echo "FAIL: $name (exit $exit_code, tag '$tag', expected '$expected')"
  sed 's/^/    /' "$work_dir/out"
  failures=$((failures + 1))
}

play "a base on a v tag keeps the version" 'v0.8.9-snotra-<head>' tagged
play "a base on upstream main names its date and commit" 'main-20261219-<base>-snotra-<head>' main
SEPARATOR=$'\xc2\xa0' play "a no-break space around the colon reads the base" 'main-20261219-<base>-snotra-<head>' main
SEPARATOR=$'\xe2\x80\xaf' play "a narrow no-break space around the colon reads the base" 'main-20261219-<base>-snotra-<head>' main
SEPARATOR=$'\t' play "a tab around the colon reads the base" 'main-20261219-<base>-snotra-<head>' main
SEPARATOR= play "no space around the colon reads the base" 'main-20261219-<base>-snotra-<head>' main
SEPARATOR=$'\xe2\x80\x83' play "another space, which the pre-push check refuses, fails" fails main
play "a base the branch does not hold fails" fails foreign
play "an UPSTREAM.md without base fails" fails none
play "a branch without UPSTREAM.md fails" fails no-file

# The image is built and bumped for snotra only: the push trigger names that branch
# alone, and both jobs refuse any other ref (a manual run from another branch).
branches=$(awk '
  /^on:/ { in_on = 1; next }
  in_on && /^[^[:space:]]/ { exit }
  in_on && /^    branches:/ { in_branches = 1; next }
  in_branches && /^      - / { sub(/^      - /, ""); print; next }
  in_branches { in_branches = 0 }
' "$workflow")
guards=$(grep -c "^    if: github.ref == 'refs/heads/snotra'$" "$workflow")
jobs=$(awk '/^jobs:/ { in_jobs = 1; next } in_jobs && /^  [a-z-]+:$/ { count++ } END { print count + 0 }' "$workflow")
if [[ $branches == snotra && $guards -eq $jobs && $jobs -ge 2 ]] &&
  ! grep -q '^  pull_request' "$workflow"; then
  echo "ok: the workflow runs for snotra only"
else
  echo "FAIL: the workflow runs for snotra only (branches '$branches', guards $guards, jobs $jobs)"
  failures=$((failures + 1))
fi

echo
if ((failures > 0)); then
  echo "$failures case(s) failed."
  exit 1
fi
echo "Every case passed."
