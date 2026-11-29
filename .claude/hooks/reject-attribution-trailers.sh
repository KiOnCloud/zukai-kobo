#!/usr/bin/env bash
# Keeps AI attribution trailers (Co-Authored-By, Claude-Session) out of this
# repository's commits.
#
#   pre   (PreToolUse, Bash)   blocks a `git commit` whose command carries such
#                              a trailer, and a `git push` while any commit on
#                              a local branch carries one.
#   post  (PostToolUse, Bash)  after a `git commit`, reports HEAD when its
#                              message carries one. This covers messages that
#                              never appear in the command (-F <file>, an
#                              editor, a merge or squash).
#
# Exit code 2 blocks the tool call (pre) or hands the message to Claude (post).
set -u

phase="${1:-pre}"
input="$(cat)"
repo="${CLAUDE_PROJECT_DIR:-.}"
names='(co-authored-by|claude-session):'
trailer="^[[:space:]]*$names"

runs_git() {
  printf '%s' "$input" |
    grep -Eq "(^|[^[:alnum:]_-])git[[:space:]]([^|;&]*[[:space:]])?$1([^[:alnum:]_-]|\$)"
}

if [ "$phase" = "pre" ]; then
  if runs_git commit && printf '%s' "$input" | grep -Eqi "$names"; then
    echo "Blocked: this repository does not allow Co-Authored-By or Claude-Session trailers. Remove the trailer from the commit message and commit again." >&2
    exit 2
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
fi

if [ "$phase" = "post" ] && runs_git commit; then
  if git -C "$repo" log -1 --format=%B 2>/dev/null | grep -Eqi "$trailer"; then
    echo "HEAD carries a Co-Authored-By or Claude-Session trailer, which this repository does not allow. Amend the commit to remove it before doing anything else." >&2
    exit 2
  fi
fi
exit 0
