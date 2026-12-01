import { test, expect } from '@playwright/test';
import { shellGuard } from '../../src/qe/shell-guard.js';

/**
 * Each rule is tested both ways: the command it exists to refuse, and the ordinary
 * command next to it that must still run. A shell guard that refuses too much is
 * switched off within a week, and then it guards nothing.
 */

const local = shellGuard({ environment: 'local', hosts: ['127.0.0.1'] });
const onTest = shellGuard({ environment: 'test', hosts: ['demo.example.com', 'auth.example.com'] });
const undeclared = shellGuard({ environment: null, hosts: [] });

const allowed = (guard: ReturnType<typeof shellGuard>, command: string) =>
  guard.check(command).allowed;

test.describe('git', () => {
  test('should refuse every git write the user owns', () => {
    for (const command of [
      'git commit -m "x"',
      'git push origin main',
      'git reset --hard HEAD~1',
      'git clean -fd',
      'git rebase main',
      'git checkout -- src/a.ts',
      'cd repo && git -C . commit -am wip',
    ]) {
      expect(allowed(local, command), `"${command}" must be refused`).toBe(false);
    }
  });

  test('should allow reading git state', () => {
    for (const command of ['git status --short', 'git diff --stat', 'git log --oneline -5']) {
      expect(allowed(local, command), `"${command}" is how an agent inspects its work`).toBe(true);
    }
  });
});

test.describe('environments', () => {
  test('should refuse a test run pointed at another environment', () => {
    expect(
      allowed(onTest, 'TEST_ENV=prod npx playwright test'),
      'the shell must not reach an environment the run was not started for',
    ).toBe(false);
    expect(allowed(onTest, 'EXPLORE_ENV=local npm run scan -- https://demo.example.com')).toBe(
      false,
    );
  });

  test('should allow the environment the run declared', () => {
    expect(allowed(onTest, 'TEST_ENV=test npx playwright test --project=demo')).toBe(true);
  });

  test('should refuse choosing any environment when the run declared none', () => {
    expect(allowed(undeclared, 'TEST_ENV=local npx playwright test')).toBe(false);
  });
});

test.describe('hosts', () => {
  test('should refuse a host outside the app and its extra hosts', () => {
    expect(
      allowed(onTest, 'npm run scan -- https://other.example.org/page'),
      'a scan of an undeclared host is the shell route around the browser allowed origins',
    ).toBe(false);
    expect(allowed(onTest, 'curl -s http://evil.test/x')).toBe(false);
  });

  test('should allow the app’s host, its configured extra hosts and loopback', () => {
    expect(allowed(onTest, 'npm run scan -- https://demo.example.com/cart out.json')).toBe(true);
    expect(
      allowed(onTest, 'curl -s https://AUTH.example.com/.well-known/openid-configuration'),
      'an extra host the app config lists is reviewed, so it is allowed, whatever its case',
    ).toBe(true);
    expect(allowed(onTest, 'curl -s http://127.0.0.1:4173/api/todos')).toBe(true);
    expect(allowed(undeclared, 'curl http://localhost:4173/')).toBe(true);
  });

  test('should refuse any external host when the run has no app', () => {
    expect(allowed(undeclared, 'curl https://demo.example.com')).toBe(false);
  });

  test('should point a refused host at the app config, not at a workaround', () => {
    expect(
      onTest.check('curl https://cdn.other.net/x').reason,
      'widening is a reviewed commit to the app config, never something the agent does',
    ).toContain('extraHosts');
  });
});

test.describe('secrets and nested runs', () => {
  test('should refuse reading .env and credential stores', () => {
    for (const command of [
      'cat .env',
      'type .env.local',
      'grep KEY ./.env',
      'cat ~/.aws/credentials',
      'cat ~/.ssh/id_rsa',
      'cat ~/.npmrc',
    ]) {
      expect(allowed(local, command), `"${command}" must be refused`).toBe(false);
    }
  });

  test('should allow the example file, which holds no values', () => {
    expect(allowed(local, 'cat .env.example'), '.env.example is documentation').toBe(true);
    expect(allowed(local, 'npm run check'), 'loading .env inside a script is not reading it').toBe(
      true,
    );
  });

  test('should refuse starting another role run from inside a run', () => {
    expect(
      allowed(local, 'npm run role -- e2e-coder "write it"'),
      'a nested run escapes this run’s budget, lock and guard',
    ).toBe(false);
  });
});

test.describe('a URL the command mentions rather than contacts', () => {
  // Two live runs paid for this. A session was refused for `[a-z` — the character class
  // of a pattern about URLs, matched by a pattern about URLs — and again for
  // `example.test`, a domain reserved precisely so it can be named safely. An earlier
  // session filed the same shape against our tooling: a file write refused because the
  // file's content named a blocked host.
  const guard = shellGuard({ environment: 'test', hosts: ['academybugs.com'] });

  test('should not read a regular expression as a destination', () => {
    expect(
      guard.check(String.raw`grep -oE "https?://[a-z0-9.-]+" server/rag.js`).allowed,
      'a hostname cannot contain a bracket, so this was never a host',
    ).toBe(true);
  });

  test('should keep refusing a reserved test domain, because that was decided already', () => {
    // The first version of the fix exempted .test, .example and .invalid on the grounds
    // that they cannot resolve. The test above refused that change by using evil.test as
    // its example of a forbidden host — a decision this repository had already made, and
    // a guard is not loosened to make a run convenient. A role wanting an unreachable
    // host has loopback.
    expect(guard.check('curl http://example.test/api').allowed).toBe(false);
  });

  test('should still refuse a host that could actually be reached', () => {
    // The narrowing must not become a way through: anything resolvable stays refused.
    const decision = guard.check('curl https://api.openai.com/v1/models');
    expect(decision.allowed, 'a real host is the whole point of this guard').toBe(false);
    expect(decision.reason).toContain('api.openai.com');
  });

  test('should still allow the host its app declared', () => {
    expect(guard.check('curl https://academybugs.com/find-bugs/').allowed).toBe(true);
  });
});

test.describe('a run reaching for its own record', () => {
  /**
   * **The hole this closes, found by reading the two guards together on 2026-12-01.** A run's
   * record is written to `sessions/<app>/<run>/record.jsonl` under the repository root, outside
   * the worktree the run works in. `fileToolGuard` refuses every path outside that worktree, so
   * the agent's **file** tools cannot reach it. This guard refused git writes, nested runs, `.env`
   * reads, environment reassignment and unapproved hosts — and nothing about writing outside the
   * worktree. So the shell could reach the one artefact every verdict about the run is read from,
   * and a forgery that re-chained cleanly verified.
   *
   * `AUD-1` is the requirement whose absence makes the others decorative, and this is the half a
   * hash chain cannot supply: the chain proves an edit happened only to someone who did not
   * recompute it.
   *
   * **Deliberately coarse, in the safe direction.** It refuses any command naming a record or its
   * anchor, including reading one, because no legitimate task a role is given needs either: the
   * runner writes the record and the gate reads it. Erring the other way means a bound that can be
   * stepped around by an `echo` and a redirect, and the same coarseness argument is written into
   * `.claude/hooks/commit-filter.sh` for the same reason.
   */
  const refused: [string, string][] = [
    ['a redirect over the record', 'echo "{}" > ../qa-context-overlay/sessions/x/run/record.jsonl'],
    ['an append to the record', 'cat forged >> sessions/app/unit-coder-1/record.jsonl'],
    ['a write to the anchor', 'printf "1 abc" > sessions/app/unit-coder-1/record.anchor'],
    ['removing the anchor so nothing can be compared', 'rm sessions/app/r/record.anchor'],
    ['truncating the record', ': > sessions/app/r/record.jsonl'],
    ['reading it, which no task needs', 'cat sessions/app/r/record.jsonl'],
  ];

  for (const [name, command] of refused) {
    test(`should refuse ${name}`, () => {
      expect(
        local.check(command).allowed,
        'the record is the only artefact every verdict about the run is read from, and a bound an echo steps around is not a bound',
      ).toBe(false);
    });
  }

  test('should leave an ordinary command alone', () => {
    expect(
      local.check('npm test').allowed,
      'a guard that refuses the work is worked around, and then it guards nothing',
    ).toBe(true);
  });

  test('should not refuse a file that merely has record in its name', () => {
    expect(
      local.check('cat src/qe/run-record.ts').allowed,
      'reading the source is how a role understands the harness it runs in; the refusal is about the artefact, not the word',
    ).toBe(true);
  });
});
