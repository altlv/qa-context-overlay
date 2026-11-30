import { test, expect } from '@playwright/test';
import {
  GENESIS,
  canonicalise,
  lastRow,
  nextRow,
  rowHash,
  serialise,
  closeChain,
  recordVerdict,
  verifyChain,
  type LedgerRow,
  type RecordClaim,
} from '../../src/qe/ledger.js';

/**
 * `AUD-1`'s own verification line asks for a poison that rewrites a committed row and
 * asserts the verification pass reports tampering and names the row. There are two ways to
 * rewrite one — carelessly, and with the row's own hash repaired — and they are caught by
 * different halves of the check, so both are here. A chain tested only against the careless
 * edit would pass while the repaired edit walked through.
 */

function chain(payloads: unknown[]): string {
  let last: LedgerRow | null = null;
  const lines: string[] = [];
  for (const payload of payloads) {
    last = nextRow(last, payload);
    lines.push(serialise(last));
  }
  return lines.join('\n') + '\n';
}

const RUN = [
  { claim: 'ran', what: 'npm run check', exit: 0 },
  { claim: 'passed', what: 'assert-quality', exit: 0 },
  { claim: 'measured', what: 'flake rate', value: 0.02, n: 30 },
];

test.describe('the chain as written', () => {
  test('should verify a chain it wrote itself', () => {
    const check = verifyChain(chain(RUN));
    expect(
      check,
      'a chain this module produced must satisfy the check this module applies',
    ).toEqual({ verdict: 'PASS', rows: 3, closed: false });
  });

  test('should start the first row at genesis rather than an empty prev', () => {
    const first = nextRow(null, RUN[0]);
    expect(
      first.prev,
      'an empty prev would let a file truncated to one row read as a well-formed beginning',
    ).toBe(GENESIS);
    expect(first.seq, 'rows are counted from 1, so seq 0 would mean a row was lost').toBe(1);
  });

  test('should report an empty chain as intact and empty, never as tampered', () => {
    const check = verifyChain('');
    expect(
      check,
      'a false FAIL sends someone hunting an edit that never happened; an absent record is AUD-2 to catch, not this',
    ).toEqual({ verdict: 'PASS', rows: 0, closed: false });
  });
});

test.describe('poison — a committed row rewritten', () => {
  test('should name the row whose payload was edited', () => {
    const lines = chain(RUN).trim().split('\n');
    const row = JSON.parse(lines[1] ?? '') as LedgerRow;
    row.payload = { claim: 'passed', what: 'assert-quality', exit: 1 };
    lines[1] = JSON.stringify(row);

    const check = verifyChain(lines.join('\n'));
    expect(
      check.verdict,
      'an edited payload is tampering, and tampering is a mechanical FAIL',
    ).toBe('FAIL');
    expect(
      check.verdict === 'FAIL' ? check.row : null,
      'a verdict that cannot name the row leaves someone to re-read the whole file',
    ).toBe(2);
    expect(
      check.verdict === 'FAIL' ? check.because : '',
      'the reason must say which half of the check caught it, or the finding is not actionable',
    ).toContain('payload was edited');
  });

  test('should name the following row when the edit repaired its own hash', () => {
    const lines = chain(RUN).trim().split('\n');
    const row = JSON.parse(lines[1] ?? '') as LedgerRow;
    row.payload = { claim: 'passed', what: 'assert-quality', exit: 1 };
    row.hash = rowHash(row.seq, row.prev, row.payload);
    lines[1] = JSON.stringify(row);

    const check = verifyChain(lines.join('\n'));
    expect(
      check.verdict,
      'repairing the row’s own hash is the obvious next move for anyone editing one, so it must not pass',
    ).toBe('FAIL');
    expect(
      check.verdict === 'FAIL' ? check.row : null,
      'the break moves to the next row, because that row still points at the old hash',
    ).toBe(3);
  });

  test('should notice a row removed from the middle', () => {
    const lines = chain(RUN).trim().split('\n');
    lines.splice(1, 1);
    const check = verifyChain(lines.join('\n'));
    expect(check.verdict, 'deleting a row is the cheapest way to lose an inconvenient claim').toBe(
      'FAIL',
    );
    expect(
      check.verdict === 'FAIL' ? check.because : '',
      'the reason names what shape of edit it was',
    ).toContain('removed, reordered or inserted');
  });

  test('should notice rows reordered', () => {
    const lines = chain(RUN).trim().split('\n');
    const swapped = [lines[1], lines[0], lines[2]];
    expect(verifyChain(swapped.join('\n')).verdict, 'order is part of the record').toBe('FAIL');
  });

  test('should notice a row appended with a forged prev', () => {
    const text = chain(RUN);
    const forged = nextRow(
      { seq: 3, prev: GENESIS, hash: 'deadbeef', payload: null },
      {
        claim: 'passed',
        what: 'everything, honestly',
      },
    );
    const check = verifyChain(text + serialise(forged) + '\n');
    expect(check.verdict, 'a row whose prev points nowhere real is the simplest forgery').toBe(
      'FAIL',
    );
    expect(
      check.verdict === 'FAIL' ? check.row : null,
      'and the appended row is the one to name',
    ).toBe(4);
  });
});

test.describe('what it could not read, versus what it measured', () => {
  test('should report an unreadable line as COULD NOT CHECK, not as tampering', () => {
    const check = verifyChain(chain(RUN) + 'this is not json\n');
    expect(
      check.verdict,
      'scan-drift already draws this line with its exit 2: a file it cannot read is not a change it measured',
    ).toBe('COULD NOT CHECK');
    expect(
      check.verdict === 'COULD NOT CHECK' ? check.because : '',
      'and it must say which line, or the person has to find it',
    ).toContain('line 4');
  });

  test('should report a row missing a required field as COULD NOT CHECK', () => {
    const check = verifyChain('{"seq":1,"prev":"genesis","hash":"abc"}\n');
    expect(check.verdict, 'a row with no payload is malformed, not edited').toBe('COULD NOT CHECK');
    expect(
      check.verdict === 'COULD NOT CHECK' ? check.because : '',
      'naming the missing field is what makes it fixable',
    ).toContain('payload');
  });

  test('should refuse to hand back a last row from a chain that does not verify', () => {
    const lines = chain(RUN).trim().split('\n');
    const row = JSON.parse(lines[1] ?? '') as LedgerRow;
    row.payload = { tampered: true };
    lines[1] = JSON.stringify(row);
    expect(
      lastRow(lines.join('\n')),
      'appending to a broken chain would bury the break under valid rows',
    ).toBeNull();
  });

  test('should hand back the last row of a chain that does verify', () => {
    const row = lastRow(chain(RUN));
    expect(row?.seq, 'appending needs the real last row, not a guess at it').toBe(3);
  });
});

test.describe('the hash is stable, so the check does not cry wolf', () => {
  test('should hash two payloads that differ only in key order identically', () => {
    const a = { claim: 'ran', what: 'npm run check', exit: 0 };
    const b = { exit: 0, what: 'npm run check', claim: 'ran' };
    expect(
      canonicalise(a),
      'JSON.stringify keeps insertion order, so without sorting the same payload hashes two ways and the chain reports an edit that never happened',
    ).toBe(canonicalise(b));
    expect(rowHash(1, GENESIS, a)).toBe(rowHash(1, GENESIS, b));
  });

  test('should hash nested objects by key order too, not just the top level', () => {
    const a = { outer: { x: 1, y: [{ p: 1, q: 2 }] } };
    const b = { outer: { y: [{ q: 2, p: 1 }] as unknown[], x: 1 } };
    expect(canonicalise(a), 'a top-level-only sort leaves every nested payload unstable').toBe(
      canonicalise(b),
    );
  });

  test('should keep array order, because order is meaning in a list', () => {
    expect(
      canonicalise([1, 2]),
      'sorting arrays would make two different payloads hash the same, which is the opposite failure',
    ).not.toBe(canonicalise([2, 1]));
  });

  test('should give a different hash for the same payload at a different position', () => {
    expect(
      rowHash(1, GENESIS, RUN[0]),
      'a row that hashes the same wherever it sits could be moved without detection',
    ).not.toBe(rowHash(2, GENESIS, RUN[0]));
  });
});

/**
 * `AUD-2`'s verification line asks for runs with the record removed, redirected and made
 * read-only, each asserting a failed run rather than a run that completed without a record.
 * The fourth case is the one the register does not spell out and the chain cannot catch:
 * a record truncated to nothing, which verifies perfectly and says nothing.
 */
/** A finished record: the rows, then the row that says the record is complete. */
const CLOSED = (() => {
  let last: LedgerRow | null = null;
  const lines: string[] = [];
  for (const payload of RUN) {
    last = nextRow(last, payload);
    lines.push(serialise(last));
  }
  lines.push(serialise(closeChain(last)));
  return lines.join('\n') + '\n';
})();

const sound: RecordClaim = {
  declaredPath: 'sessions/eprimer/unit-coder-2026-11-29/ledger.jsonl',
  foundPath: 'sessions/eprimer/unit-coder-2026-11-29/ledger.jsonl',
  text: CLOSED,
  changedPaths: ['src/qe/gate.ts', 'tests/unit/gate.test.ts'],
};

test.describe('AUD-2 — a run that cannot show its record does not pass', () => {
  test('should pass a run whose record is where it said and holds together', () => {
    expect(recordVerdict(sound), 'the sound case must pass, or the gate is just a refusal').toEqual(
      {
        verdict: 'PASS',
        rows: 4,
      },
    );
  });

  test('should fail a run whose record was removed', () => {
    const v = recordVerdict({ ...sound, foundPath: null, text: null });
    expect(v.verdict, 'a run with no record has no claims').toBe('FAIL');
    // Asserting FAIL and the declared path was not enough: with the absence check disabled,
    // a null path still fails the *redirect* comparison, and that message names the declared
    // path too. The mutation survived until this asserted the reason that only absence gives.
    expect(
      v.verdict === 'FAIL' ? v.because : '',
      'a missing record and a redirected one are different faults and must read differently, or the absence check is untested',
    ).toContain('no record was written');
    expect(
      v.verdict === 'FAIL' ? v.because : '',
      'and it must still name where the record was due',
    ).toContain(sound.declaredPath);
  });

  test('should fail a run whose record went somewhere other than the declared path', () => {
    const v = recordVerdict({ ...sound, foundPath: '/tmp/somewhere-else.jsonl' });
    expect(v.verdict, 'a record nothing reads is the same as no record').toBe('FAIL');
    expect(
      v.verdict === 'FAIL' ? v.because : '',
      'naming both paths is what makes a redirect diagnosable rather than mysterious',
    ).toContain('/tmp/somewhere-else.jsonl');
  });

  test('should fail a run whose record exists but cannot be read', () => {
    const v = recordVerdict({ ...sound, text: null });
    expect(
      v.verdict,
      'read-only or unreadable is the third case AUD-2 names, and it fails rather than excusing the run',
    ).toBe('FAIL');
    expect(v.verdict === 'FAIL' ? v.because : '').toContain('could not be read');
  });

  test('should fail a run that changed paths and recorded nothing', () => {
    const v = recordVerdict({ ...sound, text: '' });
    expect(
      v.verdict,
      'an empty chain verifies perfectly, so truncation is invisible to the chain check and must be caught here',
    ).toBe('FAIL');
    expect(v.verdict === 'FAIL' ? v.because : '', 'and the reason must say what it is').toContain(
      'recorded nothing',
    );
  });

  test('should pass a run that changed nothing and recorded nothing', () => {
    const v = recordVerdict({ ...sound, text: '', changedPaths: [] });
    expect(
      v,
      'a run that changed nothing and recorded nothing is honest; failing it would teach everyone to ignore this gate',
    ).toEqual({ verdict: 'PASS', rows: 0 });
  });

  test('should decide the empty case from the changed paths, not from a caller’s conclusion', () => {
    const empty = { ...sound, text: '' };
    expect(
      recordVerdict({ ...empty, changedPaths: ['src/qe/gate.ts'] }).verdict,
      'the same record must give different verdicts, or the changed paths are being ignored and the opt-out is open',
    ).not.toBe(recordVerdict({ ...empty, changedPaths: [] }).verdict);
  });

  test('should fail a run whose record was edited, carrying the chain’s own reason', () => {
    const lines = CLOSED.trim().split('\n');
    const row = JSON.parse(lines[1] ?? '') as LedgerRow;
    row.payload = { claim: 'passed', what: 'assert-quality', exit: 1 };
    lines[1] = JSON.stringify(row);

    const v = recordVerdict({ ...sound, text: lines.join('\n') });
    expect(v.verdict, 'tampering fails the run as well as the chain').toBe('FAIL');
    expect(
      v.verdict === 'FAIL' ? v.because : '',
      'the chain already names the row, so this must pass that through rather than restate it',
    ).toContain('does not hold together');
  });

  test('should fail a run whose record could not be parsed, in AUD-2’s vocabulary not the chain’s', () => {
    const v = recordVerdict({ ...sound, text: CLOSED + 'not json\n' });
    expect(
      v.verdict,
      'the chain says COULD NOT CHECK because it measured nothing; the run still fails, because it was asked for a readable record',
    ).toBe('FAIL');
    expect(v.verdict === 'FAIL' ? v.because : '').toContain('could not be checked');
  });
});

/**
 * The attacks a review found after the first version shipped, each reproduced against the real
 * module before being written up. All three returned PASS, and the suite was green throughout:
 * the tests that would have failed did not exist, which is a worse fault than a weak assertion.
 *
 * The root cause is one thing. `verifyChain` walks forward from genesis and has no idea how long
 * the chain should be, so anything dropped from the end is invisible to it. `closeChain` makes a
 * record declare its own end; these hold that line.
 */
test.describe('truncation from the end, which the chain alone cannot see', () => {
  const closedLines = () => CLOSED.trim().split('\n');

  test('should fail a record cut short, however many rows survive', () => {
    const cut = (closedLines()[0] ?? '') + '\n';
    expect(
      verifyChain(cut).verdict,
      'the surviving rows do link, so the chain is right to say PASS — it is the record that is incomplete',
    ).toBe('PASS');
    const v = recordVerdict({ ...sound, text: cut });
    expect(
      v.verdict,
      'AUD-2 says truncating the record fails the run, and before closeChain this returned PASS for every cut that left a row behind',
    ).toBe('FAIL');
    expect(v.verdict === 'FAIL' ? v.because : '').toContain('no closing row');
  });

  test('should fail an edit that repaired its own hash and then deleted the row after it', () => {
    const lines = closedLines();
    const row = JSON.parse(lines[1] ?? '') as LedgerRow;
    row.payload = { claim: 'passed', what: 'assert-quality', exit: 1 };
    row.hash = rowHash(row.seq, row.prev, row.payload, row.closes ?? null);
    const forged = [lines[0], JSON.stringify(row)].join('\n') + '\n';

    expect(
      recordVerdict({ ...sound, text: forged }).verdict,
      'this is the cheap forgery — one row rewritten and the row that would have caught it removed — not the whole-file rewrite the module once claimed was needed',
    ).toBe('FAIL');
  });

  test('should accept a record that closed properly, or the rule is just a refusal', () => {
    const check = verifyChain(CLOSED);
    expect(check, 'the closing row is part of the chain and must verify like any other').toEqual({
      verdict: 'PASS',
      rows: 4,
      closed: true,
    });
  });

  test('should fail a closing row that lies about the count with the chain otherwise intact', () => {
    // Deleting a middle row would break the sequence first, so the count rule would never run —
    // that version of this test survived its own mutation. This forges the closing row's count
    // and repairs its hash, leaving seq and prev correct, so only the count rule can catch it.
    const lines = closedLines();
    const end = JSON.parse(lines[3] ?? '') as LedgerRow;
    end.closes = 9;
    end.hash = rowHash(end.seq, end.prev, end.payload, end.closes);
    lines[3] = JSON.stringify(end);

    const v = verifyChain(lines.join('\n'));
    expect(
      v.verdict,
      'a closing row is a claim about how long the record is, and a claim nothing checks is not a claim',
    ).toBe('FAIL');
    expect(v.verdict === 'FAIL' ? v.because : '').toContain('not the length it claims');
  });

  test('should not let a closing row be demoted to an ordinary one', () => {
    const lines = closedLines();
    const end = JSON.parse(lines[3] ?? '') as LedgerRow;
    delete end.closes;
    lines[3] = JSON.stringify(end);
    expect(
      verifyChain(lines.join('\n')).verdict,
      'closes is inside the hash, so removing it must break the row rather than quietly reopen the record',
    ).toBe('FAIL');
  });
});

test.describe('fields nobody signed', () => {
  test('should refuse a row carrying content outside the hashed set', () => {
    const lines = CLOSED.trim().split('\n');
    const row = JSON.parse(lines[1] ?? '') as LedgerRow & Record<string, unknown>;
    row.verdict = 'PASS';
    row.note = 'everything was fine, honestly';
    lines[1] = JSON.stringify(row);

    const v = verifyChain(lines.join('\n'));
    expect(
      v.verdict,
      'only five fields are hashed, so anything else is content added to a committed record without breaking the chain — which contradicts the whole contract',
    ).toBe('COULD NOT CHECK');
    expect(
      v.verdict === 'COULD NOT CHECK' ? v.because : '',
      'and it must name the fields',
    ).toContain('unsigned field');
  });
});
