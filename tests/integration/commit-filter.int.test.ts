import { test, expect } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/**
 * Which shell commands the pre-commit hook should gate, and which it must leave alone.
 *
 * **The defect.** The filter was one `case` pattern — the tool's name, then the word for landing
 * work, anywhere in the payload. It matches substrings, so `le`+`git`+`imately` in a code comment
 * followed by the word "commit" tripped the gate. It blocked three unrelated commands on
 * 2026-11-30, and a plan entry describing the fault could not be written through the shell at all
 * because the text necessarily contains both words.
 *
 * **Why the filter now lives in its own script.** It was unreachable by any test while it sat
 * inside the gate, because exercising it meant running the whole housekeeping pass against the
 * live tree. A classifier that reads a payload and says yes or no can be fed a dozen payloads in a
 * second, and is.
 *
 * **The direction of the risk changed, so the cases matter more.** The old filter was too broad,
 * which fails safe: a gated command that needed no gate costs twenty seconds. Narrowing it can
 * fail *open* — a form nobody listed slips past ungated. Every form the old comment claimed to
 * catch is therefore pinned below, and the allow cases pin the opposite answer, so a filter that
 * simply said "no" to everything would turn this file red.
 */

const FILTER = '.claude/hooks/commit-filter.sh';

function classify(payload: string): 'gate' | 'allow' {
  try {
    execFileSync('sh', [FILTER], { input: payload, encoding: 'utf8', windowsHide: true });
    return 'gate';
  } catch {
    return 'allow';
  }
}

const payload = (command: string): string => JSON.stringify({ tool_name: 'Bash', command });

test.describe('commands that must be gated', () => {
  const gated: [string, string][] = [
    ['the plain form', 'git commit -m "x"'],
    ['after another command', 'cd /tmp && git commit'],
    ['after a semicolon with no space', 'cd /tmp;git commit'],
    ['with a config override between the words', 'git -c user.name=x commit'],
    ['with a directory override between the words', 'git -C . commit'],
    ['with two spaces', 'git  commit'],
    ['with a tab', 'git\tcommit'],
    ['piped into something', 'git commit -F - < msg.txt'],
  ];

  for (const [name, command] of gated) {
    test(`should gate ${name}`, () => {
      expect(
        classify(payload(command)),
        'a form that slips past is a commit nobody checked, which is how the gate stops binding',
      ).toBe('gate');
    });
  }
});

test.describe('commands that must be left alone', () => {
  const allowed: [string, string][] = [
    ['an ordinary word containing the tool name', 'echo "this is legitimately a commit message"'],
    ['a second such word', 'echo "a digit, and the word commit"'],
    ['the housekeeping command on its own', 'npm run precommit'],
    ['a path with the host name in it', 'ls /c/Users/x/Documents/GitHub/repo && npm run precommit'],
    ['a read-only query', 'git status --short'],
    ['a log inspection', 'git log --oneline -3'],
  ];

  for (const [name, command] of allowed) {
    test(`should leave ${name} alone`, () => {
      expect(
        classify(payload(command)),
        'gating a command that lands nothing wastes twenty seconds and teaches everyone to work around the hook',
      ).toBe('allow');
    });
  }
});

test.describe('what it does when it cannot tell', () => {
  test('should gate an empty payload rather than wave it through', () => {
    expect(
      classify(''),
      'nothing to inspect means the command is unknown, and the first version of this gate failed open when its parser was missing — a gate that fails open was never a gate',
    ).toBe('gate');
  });

  test('should allow text that is simply not a command of interest', () => {
    expect(
      classify('not json at all'),
      'unparseable is not the same as unreadable: gating every payload it cannot parse would gate everything, since this filter never parses',
    ).toBe('allow');
  });

  test('should gate a payload that hides the command in an unexpected field', () => {
    expect(
      classify('{"tool_input":{"command":"git commit -m x"}}'),
      'the payload shape is the host application’s to change, so the filter must not depend on where in it the words sit',
    ).toBe('gate');
  });
});

/**
 * The second false positive, found when the filter blocked its own repair.
 *
 * The narrowed filter still asked two separate questions — is the tool name a command word, and
 * does the word for landing work appear anywhere in the payload — and gated when both were true.
 * The payload carries a human-readable description beside the command, so a read-only history
 * query with that word in its description tripped the gate. On 2026-11-30 it blocked such a query
 * twice in one turn, and the second time the work being blocked was the measurement of this very
 * defect. It compounds: a misclassified payload runs the whole housekeeping pass, which can fail
 * for reasons that have nothing to do with the command, so a wrong answer here is not a
 * twenty-second cost but a hard block on ordinary work.
 *
 * The rule is now about position: the word must be the subcommand, with only option-shaped tokens
 * allowed before it. A read-only subcommand is left alone however often the word appears elsewhere
 * in the payload.
 */
test.describe('a read-only query with the word nearby', () => {
  const readOnly: [string, string, string][] = [
    ['a history query', 'git log -1 --format=%ad -- src/x.ts', 'last landing date per file'],
    ['a status check', 'git status --short', 'what is staged before landing work'],
    ['a diff', 'git diff --stat', 'what changed since the last landing'],
    ['a branch listing', 'git branch --show-current', 'which branch receives the work'],
  ];

  for (const [name, command, description] of readOnly) {
    test(`should leave ${name} alone when the description mentions landing work`, () => {
      const payloadText = JSON.stringify({
        tool_name: 'Bash',
        command,
        description: `${description} — commit`,
      });
      expect(
        classify(payloadText),
        'the payload carries prose beside the command, so a filter reading the whole blob gates ordinary reads and then fails the housekeeping pass for unrelated reasons',
      ).toBe('allow');
    });
  }

  test('should still gate the real thing when the description says something else', () => {
    expect(
      classify(
        JSON.stringify({
          tool_name: 'Bash',
          command: 'git commit -m "x"',
          description: 'save the work',
        }),
      ),
      'narrowing must not reach the point where the word it looks for has become optional',
    ).toBe('gate');
  });
});
