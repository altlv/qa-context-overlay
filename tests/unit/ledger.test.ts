import { test, expect } from '@playwright/test';
import {
  GENESIS,
  canonicalise,
  lastRow,
  nextRow,
  rowHash,
  serialise,
  verifyChain,
  type LedgerRow,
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
    ).toEqual({ verdict: 'PASS', rows: 3 });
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
    ).toEqual({ verdict: 'PASS', rows: 0 });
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
