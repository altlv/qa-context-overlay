#!/bin/sh
# Does this tool payload land work in version control?
#
#   exit 0  — yes, gate it
#   exit 1  — no, leave it alone
#   exit 0  — also when the payload cannot be read, or the matcher itself cannot run, because a
#             gate that fails open was never a gate
#
# **Why this is its own script.** The decision used to live inside `precommit-gate.sh`, where
# exercising it meant running the whole housekeeping pass against the live working tree — so it
# was never tested, and it was wrong twice. A classifier that reads a payload and answers yes or
# no can be fed two dozen payloads in a second, and
# `tests/integration/commit-filter.int.test.ts` does.
#
# **The first defect.** One pattern: the tool's name, then the word for landing work, anywhere in
# the payload. Patterns match substrings, so an ordinary English word containing those three
# letters — `le`+`git`+`imately` — followed by that word in the same text tripped the gate.
#
# **The second defect, which this version fixes.** Narrowing the first one left two independent
# questions: is the name a *command word*, and does the other word appear *anywhere*. The payload
# carries a human-readable description beside the command, so a read-only history query whose
# description mentioned landing work satisfied both. On 2026-11-30 that blocked such a query twice
# in one turn, and the second time it blocked the measurement of the defect itself.
#
# **Why a wrong answer here is expensive rather than merely annoying.** A gated payload runs the
# whole housekeeping pass, which can fail for reasons that have nothing to do with the command —
# an unrelated test-first finding, say. So a false positive is not twenty wasted seconds, it is a
# hard block on unrelated work, with a reason that points somewhere else entirely.
#
# **The rule now.** The word must be the *subcommand*: the name as a command word, then only
# option-shaped tokens, then the word. `-c user.name=x` and `-C .` are option-shaped and still
# gate; `log`, `status`, `diff` and `branch` are not, so a read-only query is left alone however
# often the word appears elsewhere in the payload. The risk of narrowing runs toward failing open,
# which is why every form the previous versions claimed to catch is pinned as a test, alongside
# the cases that must be left alone — a filter that simply refused everything, or allowed
# everything, turns that file red either way.
#
# Escapes are matched as the two characters `\n` and `\t`, because a real newline or tab inside the
# command arrives escaped in a JSON payload.

payload=$(cat) || exit 0

# Nothing to inspect: the command is unknown, so gate it.
[ -z "$payload" ] && exit 0

# Cheap rejection first — most payloads never mention landing work at all, and this costs no
# process. Only the rest are worth matching properly.
case "$payload" in
  *commit*) ;;
  *) exit 1 ;;
esac

# A command-word boundary, the name, separators, any number of option-shaped tokens, then the
# subcommand. `[^A-Za-z0-9_.-]` keeps the name from being the tail of a longer word, and the
# `\\[nt]` alternative covers an escaped newline or tab, where the character before the name is
# the letter `n` or `t` and no class of non-letters can see it.
BOUNDARY='(^|[^A-Za-z0-9_.-]|\\[nt])'
SEP='([[:space:]]|\\[nt])+'
OPTION='(-[^[:space:]]+|[^[:space:]]*=[^[:space:]]*|\.\.?|[^[:space:]]*/[^[:space:]]*)'

printf '%s' "$payload" | grep -Eq "${BOUNDARY}git${SEP}(${OPTION}${SEP})*commit([^A-Za-z0-9_-]|\$)"
case $? in
  0) exit 0 ;;
  1) exit 1 ;;
  # Anything else is the matcher failing, not an answer. Gate it: this script's first version fell
  # through to "allow" whenever its parser was missing, and on an image without that interpreter
  # the gate would have been fully configured and never once run.
  *) exit 0 ;;
esac
