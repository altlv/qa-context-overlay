#!/bin/sh
# Refuse a handover that `npm run precommit` says is not ready.
#
# The gate already existed; nothing made it unskippable. It was run by habit, which is the
# difference between a gate existing and a gate binding — the same gap HANDOFF.md names when it
# says advice with no gate gets skipped.
#
# **This script fails closed.** The first version did not: it extracted the command with
# `python -I -c … 2>/dev/null` and fell through to "not a handover, allow" whenever that produced
# nothing. Verified by running it with `python` off PATH — it exited 0 and let the work through. On
# Linux and most CI images `python3` exists and `python` does not, so the gate would have been
# fully configured and never once run. There is now no interpreter to be missing.
#
# **The classification lives in `commit-filter.sh`, not here.** Inside this script it could not be
# tested without running the whole housekeeping pass against the live tree, so it was never tested
# and it was wrong — it matched the tool's name as a bare substring, and an ordinary word
# containing those three letters tripped the gate. It now has a dozen cases of its own in
# `tests/integration/commit-filter.int.test.ts`, pinning both answers.
#
# Exit 0 lets the call through. Exit 2 is the documented block, and precommit's own output goes to
# stderr so the reason reaches whoever is handing the work over.

payload=$(cat) || exit 2

printf '%s' "$payload" | sh "$(dirname "$0")/commit-filter.sh"
case $? in
  # 1 is the only answer that means "leave it alone". A missing or broken classifier lands here as
  # something else and is gated, because the alternative is failing open.
  1) exit 0 ;;
  *) ;;
esac

npm run -s precommit 1>&2 || exit 2
