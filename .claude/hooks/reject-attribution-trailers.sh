#!/usr/bin/env bash
# Keeps AI attribution trailers (Co-Authored-By, Claude-Session) out of this
# repository's commits. Runs before every Bash tool call (PreToolUse).
#
#   git commit  makes sure the repository's commit-msg hook is enabled, so git
#               itself rejects a message that carries such a trailer, however
#               the message is given (-m, -F, an editor, a merge).
#   git push    is blocked while any commit on a local branch carries one. This
#               covers commits that skip commit-msg (--no-verify, a rebase or
#               cherry-pick of an older commit).
#
# Exit code 2 blocks the tool call and shows the message to Claude.
set -u

input="$(cat)"
repo="${CLAUDE_PROJECT_DIR:-.}"
hooks_path='scripts/git-hooks'
trailer='^[[:space:]]*(co-authored-by|claude-session):'

runs_git() {
  printf '%s' "$input" |
    grep -Eq "(^|[^[:alnum:]_-])git[[:space:]]([^|;&]*[[:space:]])?$1([^[:alnum:]_-]|\$)"
}

if runs_git commit; then
  current="$(git -C "$repo" config --get core.hooksPath || true)"
  if [ -z "$current" ]; then
    git -C "$repo" config core.hooksPath "$hooks_path"
  elif [ "$current" != "$hooks_path" ]; then
    echo "Blocked: core.hooksPath is '$current', so the commit-msg hook in $hooks_path does not run. Set it with: git config core.hooksPath $hooks_path" >&2
    exit 2
  fi
fi

if runs_git push; then
  offenders="$(git -C "$repo" log --branches -i -E --grep="$trailer" --format='  %h %s' 2>/dev/null)"
  if [ -n "$offenders" ]; then
    {
      echo "Blocked: these commits carry a Co-Authored-By or Claude-Session trailer, which this repository does not allow:"
      printf '%s\n' "$offenders" | head -n 20
      echo "Reword them (git commit --amend, or git rebase -i for older ones) before pushing."
    } >&2
    exit 2
  fi
fi
exit 0
