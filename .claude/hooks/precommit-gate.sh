#!/bin/sh
# Refuse a commit that `npm run precommit` says is not ready.
#
# The gate already existed; nothing made it unskippable. Today it was run by habit, which is
# the difference between a gate existing and a gate binding — the same gap this repository's
# own HANDOFF.md names when it says advice with no gate gets skipped.
#
# **Why the filtering is here rather than in the hook's `if` condition.** `if: "Bash(git
# commit*)"` did not narrow reliably: it correctly skipped `echo one && echo two` and a plain
# single command, and then fired on a compound `cp`/`cmp`/`rm` command with no git in it at
# all — twice, reproducibly — and that one was blocked while the specification was mid-edit.
# A rule whose firing cannot be characterised is worse than no rule: it runs a twenty-second
# check on unrelated work and gets disabled. So the condition is a case statement here, where
# it can be read and tested.
#
# It matches `git commit` anywhere in the command rather than only at the start, which
# over-triggers on purpose: gating a command that mentions a commit costs twenty seconds,
# missing one costs the gate.
#
# Exit 0 lets the call through. Exit 2 is the documented block, and precommit's own output
# goes to stderr so the reason reaches whoever is committing.

command_text=$(
  python -I -c 'import json,sys
try:
    print(json.load(sys.stdin).get("tool_input", {}).get("command", ""))
except Exception:
    print("")' 2>/dev/null
)

case "$command_text" in
  *"git commit"*) ;;
  *) exit 0 ;;
esac

npm run -s precommit 1>&2 || exit 2
