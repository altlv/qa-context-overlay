#!/bin/sh
# Refuse a commit that `npm run precommit` says is not ready.
#
# The gate already existed; nothing made it unskippable. It was run by habit, which is the
# difference between a gate existing and a gate binding — the same gap HANDOFF.md names when it
# says advice with no gate gets skipped.
#
# **This script fails closed.** The first version did not: it extracted the command with
# `python -I -c … 2>/dev/null` and fell through to "not a commit, allow" whenever that produced
# nothing. Verified by running it with `python` off PATH — it exited 0 and let the commit
# through. On Linux and most CI images `python3` exists and `python` does not, so the gate would
# have been fully configured and never once run. That is OUTSOURCING-LESSONS rule 1 again: a
# required thing simply not produced, with nothing noticing. There is now no interpreter to be
# missing, and an unreadable payload blocks rather than passes.
#
# **The filtering is here rather than in the hook's `if` condition.** `if: "Bash(git commit*)"`
# did not narrow reliably — it skipped plain commands and then fired, reproducibly, on a compound
# cp/cmp/rm command with no git in it. A rule whose firing cannot be characterised is worse than
# no rule. A `case` statement can be pipe-tested, and is.
#
# **It matches `git` and `commit` appearing together, not the literal string `git commit`.**
# Measured against the substring version, which let all of these through: `git -c user.name=x
# commit`, `git -C . commit`, `git  commit` with two spaces, a tab between the words, and an
# alias. Gating a command that merely mentions both words costs twenty seconds; missing one of
# those five costs the gate.
#
# Exit 0 lets the call through. Exit 2 is the documented block, and precommit's own output goes
# to stderr so the reason reaches whoever is committing.

payload=$(cat) || exit 2

# No JSON parser, so no interpreter dependency. The payload is one line of JSON; a command
# containing both words is gated, anything else is not.
case "$payload" in
  *git*commit*) ;;
  *) exit 0 ;;
esac

npm run -s precommit 1>&2 || exit 2
