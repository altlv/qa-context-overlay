import { test, expect } from '@playwright/test';
import {
  formatJoin,
  idsByLocation,
  joinExitCode,
  joinRequirements,
  staleCitations,
} from '../../src/quality/requirement-join.js';

/**
 * The join between the register and the things that claim to check it — `TRACE-1`.
 *
 * The requirement these tests stand in for was added to the register on 2026-12-09, after this
 * instrument had already measured that nothing in it covered a test naming the requirement it
 * checks. `TRACE-1` asks that a test standing in for a requirement names it, and that what the
 * suite points at is measured rather than asserted; these tests cover the measuring half only.
 *
 * **Why this is a report and not a gate.** `npm run red-bar` asks whether an added test fails
 * without the change it arrived with, and rule 8b in `CLAUDE.md` says plainly that this is weaker
 * than the property it stands in for: a test written *about* the implementation fails without it
 * too. What would reach the property is a test citing a requirement that exists independently of
 * the code — and nothing in this repository has ever counted that in the direction that matters.
 * The citation was printed per added test, and the register-side figures quoted in `CLAUDE.md`
 * were counted by hand in a scratch script, which is the habit the mutation scoping work was
 * meant to end.
 *
 * **What these tests cannot reach, said first so a green run is not read as more than it is.**
 * A citation is a string in a file. Nothing here reads the assertions underneath it, so this
 * instrument cannot tell a test that pins `LED-3` from a test that merely mentions it in a
 * comment, and it never claims to. Every figure it prints is a count of claims to check, not of
 * requirements met — and the format tests below exist to keep the output saying so.
 */

const REGISTER = ['LED-2', 'LED-3', 'CAL-4', 'INJ-1'];

function joinOf(
  citations: ReadonlyArray<{
    path: string;
    cited: readonly string[];
    mentioned?: readonly string[];
  }>,
  mutationSources: readonly string[] = ['LED-2 in docs/requirements.md'],
): ReturnType<typeof joinRequirements> {
  return joinRequirements({ defined: REGISTER, citations, mutationSources });
}

test.describe('what points at a requirement', () => {
  test('should name the test file that cites an id', () => {
    const join = joinOf([{ path: 'tests/unit/ledger.test.ts', cited: ['LED-3'] }]);
    const row = join.rows.find((entry) => entry.id === 'LED-3');

    expect(row?.tests, 'the author needs the file, not a count').toEqual([
      'tests/unit/ledger.test.ts',
    ]);
  });

  test('should take the register as the authority on what an id is', () => {
    // `GONE-4` has the shape and is not a requirement. Counting shapes is the error that gave the
    // repo map a wrong coverage figure and made the red bar announce modules that will never
    // exist, both inside one week.
    const join = joinOf([{ path: 'tests/unit/a.test.ts', cited: ['GONE-4'] }]);

    expect(
      join.rows.map((entry) => entry.id),
      'no row may exist for an undefined id',
    ).toEqual(REGISTER);
    expect(
      join.rows.every((entry) => entry.tests.length === 0),
      'and the citation must not be credited to some other requirement',
    ).toBe(true);
  });

  test('should count a mutation rule that traces to an id', () => {
    const join = joinOf([], ['CAL-4 in docs/requirements.md', 'chosen by the agent, 2026-11-30']);
    const row = join.rows.find((entry) => entry.id === 'CAL-4');

    expect(row?.mutations, 'the mutation half of the join is the one that was never counted').toBe(
      1,
    );
    expect(
      join.mutationSourcesRead,
      'both declared sources were read, not just the traced one',
    ).toBe(2);
  });

  test('should separate an id a mutation reaches from one nothing reaches', () => {
    const join = joinOf(
      [{ path: 'tests/unit/ledger.test.ts', cited: ['LED-2'] }],
      ['CAL-4 in docs/requirements.md'],
    );

    expect(join.namedByTest.map((entry) => entry.id)).toEqual(['LED-2']);
    expect(
      join.mutationOnly.map((entry) => entry.id),
      'a mutation is a weaker claim than a test, so it is reported apart from one',
    ).toEqual(['CAL-4']);
    expect(
      join.unreached.map((entry) => entry.id),
      'the gap is the whole point of the report',
    ).toEqual(['LED-3', 'INJ-1']);
  });
});

test.describe('a citation the register cannot honour', () => {
  test('should report an id with a register prefix that the register does not define', () => {
    // The case `src/quality/red-bar.ts` names in its own doc block: the register stops at `CAL-4`,
    // so a test citing `CAL-9` is pointing at nothing. Dropping it silently is how a citation
    // survives the requirement it named being renumbered — which the register forbids precisely
    // because references must still land.
    const stale = staleCitations([{ path: 'tests/unit/a.test.ts', cited: ['CAL-9'] }], REGISTER);

    expect(stale).toEqual([{ path: 'tests/unit/a.test.ts', id: 'CAL-9' }]);
  });

  test('should not report an id-shaped string whose prefix is no requirement family', () => {
    // The false-positive direction, and the expensive one: a report crying about `UTF-8` on every
    // run is a report nobody reads. Only a prefix the register itself uses can be stale.
    const stale = staleCitations(
      [{ path: 'tests/unit/a.test.ts', cited: ['UTF-8', 'SHA-256', 'ISO-8601'] }],
      REGISTER,
    );

    expect(stale, 'an unknown family is not a stale citation, it is ordinary prose').toEqual([]);
  });

  test('should carry stale citations into the join rather than only into a verdict', () => {
    const join = joinOf([{ path: 'tests/unit/a.test.ts', cited: ['LED-2', 'CAL-9'] }]);

    expect(join.stale, 'a reader fixing one needs the file and the id together').toEqual([
      { path: 'tests/unit/a.test.ts', id: 'CAL-9' },
    ]);
  });
});

test.describe('what the report is allowed to claim', () => {
  test('should say a citation is a name and not coverage, before any figure', () => {
    const text = formatJoin(joinOf([{ path: 'tests/unit/a.test.ts', cited: ['LED-2'] }]));
    const caveat = text.search(/does not|never/i);
    const figure = text.search(/\d/);

    expect(caveat, 'the limit must be stated').toBeGreaterThanOrEqual(0);
    expect(
      text,
      'and the word for what a citing test did has to be in it: it named the requirement',
    ).toContain('NAMES');
    expect(
      caveat,
      'and stated before the first number, because a figure read alone becomes the claim',
    ).toBeLessThan(figure);
    expect(
      text.toLowerCase(),
      'this instrument reads no assertions, so it may not use the word that would imply it did',
    ).not.toContain('covered');
  });

  test('should print how much was read before what it found', () => {
    const text = formatJoin(joinOf([{ path: 'tests/unit/a.test.ts', cited: ['LED-2'] }]));

    expect(text, 'the same rule flake-rate follows: the denominator comes first').toMatch(
      /1 test file\(s\)/,
    );
    expect(text).toMatch(/4 defined requirement\(s\)/);
  });

  test('should refuse to report a figure when the register could not be read', () => {
    const join = joinRequirements({ defined: [], citations: [], mutationSources: ['LED-2'] });
    const text = formatJoin(join);

    expect(
      joinExitCode(join),
      'an unreadable register is COULD NOT CHECK, never a clean join',
    ).toBe(2);
    expect(text, 'and it must say so rather than printing a proportion of nothing').toMatch(
      /could not be read|no requirement/i,
    );
    expect(text, '0 of 0 is the shape of a pass nobody measured').not.toContain('0 of 0');
  });

  test('should refuse to report the mutation half as zero when it was never read', () => {
    // The failure direction that matters. `mutate.ts` is read as text, so a format change yields
    // no sources at all — indistinguishable from a set that traces to nothing, and the second
    // reading is a finding while the first is a broken instrument.
    // Test files ARE read here, deliberately: with `citations: []` the no-test-file guard returns 2
    // on its own and this assertion passes with the mutation half's guard deleted. That mutation
    // survived its hand-check on 2026-12-09 for exactly that reason — the assertion was measuring
    // the neighbouring guard, which is the failure this repository keeps making.
    const join = joinRequirements({
      defined: REGISTER,
      citations: [{ path: 'tests/unit/a.test.ts', cited: ['LED-2'] }],
      mutationSources: [],
    });

    expect(joinExitCode(join), 'only the unread mutation half can produce this 2').toBe(2);
    expect(formatJoin(join), 'an unread half is named, not counted as evidence').toMatch(
      /mutation.*could not be read/i,
    );
  });

  test('should refuse to report a citation figure when no test file was read', () => {
    // The third unread half, and the one that would read as the best possible news: a walk that
    // matched nothing prints the same zero as a suite that cites nothing.
    const join = joinRequirements({
      defined: REGISTER,
      citations: [],
      mutationSources: ['LED-2 in docs/requirements.md'],
    });

    expect(joinExitCode(join)).toBe(2);
    expect(formatJoin(join), 'a scan of nothing is not a suite that cites nothing').toMatch(
      /test file.*could not be read/i,
    );
  });

  test('should exit 0 when every half was read, however large the gap', () => {
    // A gap is the finding, not an error: refusing here would make the report a gate, and
    // `CLAUDE.md` is explicit that enforcing the citation today would refuse most of the suite.
    const join = joinOf(
      [{ path: 'tests/unit/a.test.ts', cited: [] }],
      ['LED-2 in docs/requirements.md'],
    );

    expect(join.unreached.length, 'three of four ids have nothing pointing at them').toBe(3);
    expect(joinExitCode(join), 'and the command still succeeded at reporting that').toBe(0);
  });
});

test.describe('a citation versus a mention', () => {
  test('should read an id in a line comment as a citation', () => {
    const { cited, mentioned } = idsByLocation(
      '// LED-3 says a missing claim is written as missing\nconst x = 1;',
    );

    expect(cited, 'a comment is an author pointing at the register, which is the claim').toEqual([
      'LED-3',
    ]);
    expect(mentioned, 'and the same id must not be counted twice in both halves').toEqual([]);
  });

  test('should read an id in a doc block as a citation', () => {
    const { cited } = idsByLocation('/**\n * The half of INJ-1 this file owns.\n */\n');

    expect(cited).toEqual(['INJ-1']);
  });

  test('should refuse to read a fixture value as a citation', () => {
    // The fault this split exists for, measured on the first run: reading every id-shaped string
    // credited this file's own fixtures and spec-integrity's expected register lines, and reported
    // 19 of 68 requirements as named by a test. Both failures run towards good news.
    const { cited, mentioned } = idsByLocation("const REGISTER = ['LED-2', 'CAL-4'];");

    expect(cited, 'data is not a claim about a requirement').toEqual([]);
    expect(
      mentioned,
      'and it is reported rather than dropped, so the file can be found again',
    ).toEqual(['LED-2', 'CAL-4']);
  });

  test('should not read a URL path as a comment', () => {
    // Without the guard everything after `https:` reads as prose, so an id in a link would count.
    const { cited, mentioned } = idsByLocation("const url = 'https://example.test/LED-7/spec';");

    expect(cited, 'a link is not an author pointing at the register').toEqual([]);
    expect(mentioned).toEqual(['LED-7']);
  });

  test('should report an id that is only test data apart from one nothing reaches', () => {
    const join = joinRequirements({
      defined: REGISTER,
      citations: [{ path: 'tests/unit/a.test.ts', cited: ['LED-2'], mentioned: ['CAL-4'] }],
      mutationSources: ['LED-2 in docs/requirements.md'],
    });

    expect(
      join.dataOnly.map((row) => row.id),
      'present but unclaimed is its own state',
    ).toEqual(['CAL-4']);
    expect(join.unreached.map((row) => row.id)).toEqual(['LED-3', 'INJ-1']);
    expect(
      formatJoin(join),
      'the report has to say which file holds it, or the row is unactionable',
    ).toContain('CAL-4  tests/unit/a.test.ts');
  });
});

test.describe('the figure the sections cannot carry', () => {
  test('should report how many ids a mutation rule reaches even when none is mutation-only', () => {
    // Measured on the first real run: every id a mutation declares is also cited by a test, so the
    // mutation-only section is empty and the half that was never counted would show as nothing.
    const join = joinRequirements({
      defined: REGISTER,
      citations: [{ path: 'tests/unit/a.test.ts', cited: ['LED-2'] }],
      mutationSources: ['LED-2 in docs/requirements.md', 'LED-2 again'],
    });

    expect(join.mutationOnly, 'the precondition for this test being worth anything').toEqual([]);
    expect(join.reachedByMutation, 'two rules, one id').toBe(1);
    expect(formatJoin(join), 'and the figure must reach the reader').toContain(
      '1 reached by a mutation rule',
    );
  });
});
