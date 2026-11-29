import { test, expect } from '@playwright/test';
import { obligationsFor, specFaults, type SpecSources } from '../../src/qe/housekeeping.js';

/**
 * The specification-integrity check, which was hand-typed three times across two sessions and
 * wrong twice. The first hand version searched the register for references, so every definition
 * line matched itself and it reported no orphans at all — while sixteen requirements had no
 * build step. The second produced a false positive by splitting on inline bold.
 *
 * So the test that matters most here is not "a sound specification passes". It is **"an orphan is
 * found"**, because that is the answer the broken versions could not give. A check that cannot
 * produce the opposite answer has not been tested, it has been watched.
 */

const REGISTER = [
  '## Preconditions — not improvements',
  '',
  '`AUD-1` · `INJ-1`',
  '',
  '## The minimum viable loop',
  '',
  '**AUD-1 — The record cannot be rewritten.**',
  '_Prevents:_ accountability theatre.',
  '',
  '**INJ-1 — Observed content is data.**',
  '_Prevents:_ an instruction arriving as evidence.',
  '',
  '**LED-1 — Every claim is a row.**',
  '_Prevents:_ a conclusion outliving its evidence.',
  '',
  '**LED-2 — Claim types are closed.**',
  '_Prevents:_ the claim nobody can check.',
  '',
].join('\n');

const ARCHITECTURE = [
  '## Build order',
  '',
  '**Step 0 is the precondition tier** — `AUD-1`, `INJ-1`.',
  'It is not step 1 of the loop; it is what must hold for the loop to mean anything.',
  '',
  '| Step | Requirements | Why here |',
  '| ---- | ------------ | -------- |',
  '| 1 | `LED-1`–`LED-2` | The ledger is the contract |',
  '',
].join('\n');

const PAGE = "<script>const T = [{ reqs: ['AUD-1', 'LED-1'] }];</script>";

const sound: SpecSources = { register: REGISTER, architecture: ARCHITECTURE, page: PAGE };

test.describe('a specification that holds together', () => {
  test('should report no faults', () => {
    expect(
      specFaults(sound),
      'the fixture is deliberately sound, so anything here is a false positive — and the hand-typed version produced one of those too',
    ).toEqual([]);
  });

  test('should give an id inside a range a home, rather than calling it an orphan', () => {
    expect(
      specFaults(sound).join(' '),
      '`LED-1`–`LED-2` covers LED-2, so a check that does not expand ranges would report it as having no build step',
    ).not.toContain('LED-2');
  });
});

test.describe('the answer the broken versions could not give', () => {
  test('should find a requirement that no build step names', () => {
    const faults = specFaults({
      ...sound,
      register:
        REGISTER + '\n**QUE-1 — Only judgement reaches a person.**\n_Prevents:_ ceremony.\n',
    });
    expect(
      faults.join(' '),
      'this is the exact fault sixteen requirements once had while the first hand-typed check reported none',
    ).toContain('QUE-1 is defined but named by no build step');
  });

  test('should find an id defined twice', () => {
    const faults = specFaults({
      ...sound,
      register: REGISTER + '\n**LED-1 — Said again, differently.**\n_Prevents:_ nothing.\n',
    });
    expect(
      faults.join(' '),
      'two definitions mean two different rules can be cited under one id, and the register says ids are permanent',
    ).toContain('LED-1 is defined more than once');
  });

  test('should find an id the architecture names but the register does not define', () => {
    const faults = specFaults({
      ...sound,
      architecture: ARCHITECTURE + '\n| 2 | `CAL-9` | calibration |\n',
    });
    expect(
      faults.join(' '),
      'a build step for a requirement that does not exist is work nobody can check against anything',
    ).toContain('the architecture names CAL-9');
  });

  test('should find an id the page names but the register does not define', () => {
    const faults = specFaults({ ...sound, page: "<script>reqs: ['GONE-4']</script>" });
    expect(
      faults.join(' '),
      'the page is a readme for people, so a stale id there is read by whoever is least able to check it',
    ).toContain('the flow page names GONE-4');
  });
});

test.describe('the two precondition lists, which are written out twice', () => {
  test('should notice one the register declares and the architecture omits', () => {
    const faults = specFaults({
      ...sound,
      register: REGISTER.replace('`AUD-1` · `INJ-1`', '`AUD-1` · `INJ-1` · `LED-1`'),
    });
    expect(
      faults.join(' '),
      'the lists are the pair most likely to drift apart, because neither looks wrong on its own',
    ).toContain('LED-1 is a precondition in the register but not');
  });

  test('should notice one the architecture declares and the register omits', () => {
    const faults = specFaults({
      ...sound,
      architecture: ARCHITECTURE.replace('`AUD-1`, `INJ-1`', '`AUD-1`, `INJ-1`, `LED-2`'),
    });
    expect(faults.join(' '), 'drift in either direction is drift').toContain(
      'LED-2 is in the architecture’s step 0 but not a precondition in the register'.replace(
        '’',
        "'",
      ),
    );
  });

  test('should say so when a list could not be found, rather than comparing nothing', () => {
    const faults = specFaults({
      ...sound,
      register: REGISTER.replace('## Preconditions', '## Gone'),
    });
    expect(
      faults.join(' '),
      'two empty sets agree perfectly, which is how a check reports soundness it never established',
    ).toContain('could not be found');
  });
});

test.describe('the vacuous pass, guarded against directly', () => {
  test('should refuse to call an unreadable register sound', () => {
    const faults = specFaults({ ...sound, register: 'no requirements here at all' });
    expect(
      faults,
      'a register that parses to nothing has no orphans and no duplicates, so every other check passes and the gate goes green on nothing',
    ).toEqual(['no requirement ids found in the register — the check cannot say anything']);
  });
});

test.describe('the honesty-check trigger', () => {
  test('should ask whether the self-audit ran when the plan changes', () => {
    expect(
      obligationsFor(['.ai/state/PLAN.md']).join(' '),
      'its own description says to run it before presenting a batch; on 2026-11-29 that fired four times and it was invoked zero times',
    ).toContain('honesty-check');
  });
});
