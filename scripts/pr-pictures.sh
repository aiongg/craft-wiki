#!/bin/bash
# Checks for pictures in a pull request, or moves them to the media bucket. For .github/workflows/media.yml:
#
#   scripts/pr-pictures.sh check|upload <pull request number>
#
# Uploading uses rights that the author of the pull request may not have. So this script and media.mjs come
# from the base branch, and the pull request's files are only read and written, never run.
set -euo pipefail

mode=$1
number=$2
repo=$GITHUB_REPOSITORY
scripts=$(cd "$(dirname "$0")" && pwd)

pull=$(gh api "repos/$repo/pulls/$number")
field() { jq -r "$1" <<< "$pull"; }
say() { gh pr comment "$number" --repo "$repo" --body "$1"; }
sha=$(field .head.sha)

files=$(gh api --paginate "repos/$repo/pulls/$number/files?per_page=100" \
  --jq '.[] | select(.status != "removed") | .filename | select(startswith("public/assets/uploads/"))')
pictures=()
[ -z "$files" ] || mapfile -t pictures <<< "$files"

# Symbolic links become plain files, so that no path leads out of the folder.
work=$(mktemp -d)
cd "$work"
git init --quiet
git config core.symlinks false
git remote add origin "https://github.com/$repo"
git fetch --quiet --depth 1 origin "$sha"
git checkout --quiet FETCH_HEAD

if [ "$mode" = check ]; then
  [ ${#pictures[@]} -gt 0 ] || exit 0
  node "$scripts/media.mjs" --root "$work" --check --replace "${pictures[@]/#/$work/}" && exit 0
  echo "::error::This pull request has pictures to upload. When it is ready to merge, someone with write access comments /upload-pictures on it."
  exit 1
fi

[ ${#pictures[@]} -eq 0 ] || node "$scripts/media.mjs" --root "$work" --replace "${pictures[@]/#/$work/}"

# Pages that the pull request does not have may show a picture that is already on the base branch. It goes
# back to the version the pull request started from instead of being removed, so the pull request no longer
# changes it.
start=$(gh api "repos/$repo/compare/$(field .base.ref)...$sha" --jq .merge_base_commit.sha)
git fetch --quiet --depth 1 origin "$start"
for picture in "${pictures[@]}"; do
  if [ ! -e "$picture" ] && git cat-file -e "FETCH_HEAD:$picture" 2> /dev/null; then
    git --literal-pathspecs checkout --quiet FETCH_HEAD -- "$picture"
  fi
done

git add --all
if git diff --cached --quiet; then
  say "There are no pictures to upload in this pull request. [Log]($RUN_URL)"
  exit 0
fi
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git commit --quiet --message 'Move pictures to media.craft.wiki'
gh auth setup-git

# A workflow may commit to a fork only while its owner allows edits by maintainers.
if [ "$(field .head.repo.full_name)" = "$repo" ] || [ "$(field .maintainer_can_modify)" = true ]; then
  git push --quiet "https://github.com/$(field .head.repo.full_name)" "HEAD:refs/heads/$(field .head.ref)"
  say "The pictures are uploaded and the pages link to them. Use a squash merge, so that the files stay out of the history of \`$(field .base.ref)\`. [Log]($RUN_URL)"
else
  branch=pictures-$number
  git push --quiet --force origin "HEAD:refs/heads/$branch"
  url=$(gh pr list --repo "$repo" --head "$branch" --state open --json url --jq '.[0].url // ""')
  [ -n "$url" ] || url=$(gh pr create --repo "$repo" --base "$(field .base.ref)" --head "$branch" --title "$(field .title)" \
    --body "The commits of #$number, with its pictures uploaded. Use a squash merge, so that the files stay out of the history of \`$(field .base.ref)\`.")
  say "The pictures are uploaded. This branch does not accept commits from maintainers, so the result is in $url. Merge that one with a squash merge and close this one. [Log]($RUN_URL)"
fi
