import { test, expect } from '@playwright/test';
import {
  AGENT_AUTHORED,
  CLAIM_TYPES,
  CLAIM_VERDICTS,
  claimId,
  claimProblems,
  claimsInRecord,
  asRow,
  CLAIM_ROW_KIND,
  DERIVED,
  deviationCheck,
  agentClaim,
  derivedClaim,
  isValidClaim,
  NONE_DECLARED,
  renderClaim,
  reverify,
  unresolvedContexts,
  type ArtefactState,
  type Claim,
  type ClaimType,
} from '../../src/qe/claims.js';

/**
 * `LED-1`–`LED-7` in `docs/requirements.md`.
 *
 * `LED-2` asks for a rejection test per type with its evidence removed, and that is the bulk of
 * what is here: every type is driven to a refusal, because a claim vocabulary whose requirements
 * are never exercised is a schema that validates whatever it is handed.
 *
 * Everything else is pointed at the direction these requirements fail in. A missing artefact must
 * degrade rather than keep a verdict, an agent must not be able to write a derived row, and a run
 * that changed files must not pass by saying nothing — each of those failures is silent, and a
 * silent failure here looks exactly like a clean ledger.
 */

const author = {
  runId: 'test-planner-2026-12-12T00-00-00-000Z',
  role: 'test-planner',
  modelId: 'claude-opus-5',
  contextManifestHash: 'fec8da798245000000000000000000000000000000000000000000000000abcd',
};

const claim = (over: Partial<Claim> = {}): Claim => ({
  id: 'c1',
  text: 'the unit project passed',
  type: 'passed',
  evidence: [
    { kind: 'command', command: 'npx playwright test --project=unit' },
    { kind: 'exit-code', code: 0 },
  ],
  layer: 'L0',
  verdict: 'PASS',
  author,
  ...over,
});

const artefact = (path: string, sha256: string) => ({ kind: 'artefact' as const, path, sha256 });

test.describe('LED-1: the row schema', () => {
  test('a complete row is valid', () => {
    expect(
      claimProblems(claim()),
      'the fixture itself must be valid or every test below is vacuous',
    ).toEqual([]);
  });

  test('an author block missing the context manifest hash is rejected', () => {
    // `CTX-3`: a claim is only reproducible if what the agent was told is recoverable, and the
    // hash is the whole of that link. A row without it outlives the context that produced it.
    const { contextManifestHash, ...rest } = author;
    void contextManifestHash;
    const problems = claimProblems(claim({ author: rest as Claim['author'] }));
    expect(
      problems.join('; '),
      'a row with no manifest hash cannot be traced to its context',
    ).toContain('contextManifestHash');
  });

  test('an empty author field is rejected, not treated as present', () => {
    const problems = claimProblems(claim({ author: { ...author, modelId: '  ' } }));
    expect(problems.join('; ')).toContain('modelId');
  });

  test('a row needs an id, its text, a known layer and a known verdict', () => {
    expect(
      claimProblems(claim({ id: '' })).join('; '),
      'a row with no id cannot be referred to, re-verified or superseded',
    ).toContain('id');
    expect(claimProblems(claim({ text: '   ' })).join('; ')).toContain('text');
    expect(claimProblems(claim({ layer: 'L9' as Claim['layer'] })).join('; ')).toContain('layer');
    expect(claimProblems(claim({ verdict: 'GREEN' as Claim['verdict'] })).join('; ')).toContain(
      'verdict',
    );
  });

  test('the type and verdict sets are closed and are what the register names', () => {
    expect(CLAIM_TYPES).toEqual(['ran', 'passed', 'measured', 'absent', 'judged', 'deviation']);
    expect(CLAIM_VERDICTS, 'VER-1 names these five; a sixth word is a silent third state').toEqual([
      'PASS',
      'FAIL',
      'NOT RUN',
      'COULD NOT CHECK',
      'NEEDS JUDGEMENT',
    ]);
  });
});

test.describe('LED-2: each type refuses without its evidence', () => {
  const stripped: Record<ClaimType, Claim> = {
    ran: claim({ type: 'ran', evidence: [{ kind: 'exit-code', code: 0 }] }),
    passed: claim({ type: 'passed', evidence: [{ kind: 'command', command: 'npm test' }] }),
    measured: claim({
      type: 'measured',
      evidence: [artefact('artifacts/run/results.json', 'a'.repeat(64))],
    }),
    absent: claim({ type: 'absent', evidence: [{ kind: 'exit-code', code: 1 }] }),
    judged: claim({
      type: 'judged',
      layer: 'L3',
      whyNotMechanical: 'whether a finding is a defect needs a reading of the product',
      evidence: [{ kind: 'command', command: 'read the report' }],
    }),
    deviation: claim({ type: 'deviation', evidence: [{ kind: 'command', command: 'git diff' }] }),
  };

  for (const type of CLAIM_TYPES) {
    test(`a \`${type}\` claim with its evidence removed is refused`, () => {
      expect(
        isValidClaim(stripped[type]),
        'an open vocabulary lets a run invent a claim no evidence could contradict',
      ).toBe(false);
    });
  }

  test('`passed` names both the exit code and the command when both are gone', () => {
    const problems = claimProblems(claim({ type: 'passed', evidence: [] }));
    expect(
      problems.join('; '),
      'naming only the first missing piece would let the second be supplied and the row pass half-earned',
    ).toContain('exit code');
    expect(problems.join('; ')).toContain('command line');
  });

  test('`absent` is earned by naming where it looked, by artefact or by command', () => {
    expect(
      isValidClaim(
        claim({
          type: 'absent',
          text: 'no console error was recorded',
          evidence: [artefact('artifacts/run/console.ndjson', 'b'.repeat(64))],
        }),
      ),
    ).toBe(true);
    expect(
      isValidClaim(
        claim({
          type: 'absent',
          text: 'no console error was recorded',
          evidence: [{ kind: 'command', command: 'grep -c error console.ndjson' }],
        }),
      ),
    ).toBe(true);
  });
});

test.describe('LED-4: a figure carries its sample count', () => {
  const measured = (over: Partial<Claim> = {}): Claim =>
    claim({
      type: 'measured',
      text: 'state-changing actions',
      evidence: [artefact('artifacts/run/tool-use.jsonl', 'c'.repeat(64))],
      n: 7,
      ...over,
    });

  test('a `measured` row with no n is invalid', () => {
    const problems = claimProblems(measured({ n: undefined }));
    expect(
      problems.join('; '),
      'a caveat further down the page does not travel with the number; a field does',
    ).toContain('`n`');
  });

  test('n must be a positive whole number', () => {
    expect(
      isValidClaim(measured({ n: 0 })),
      'a sample count of zero is no sample; folding it into a valid figure is the unknown-as-known failure',
    ).toBe(false);
    expect(isValidClaim(measured({ n: 2.5 }))).toBe(false);
    expect(isValidClaim(measured({ n: 1 }))).toBe(true);
  });

  test('n on a claim that is not a figure is rejected rather than ignored', () => {
    expect(claimProblems(claim({ n: 3 })).join('; ')).toContain('`measured`');
  });

  test('the rendered line prints n adjacent to the figure, and a spread in place of it', () => {
    expect(
      renderClaim(measured()),
      'LED-4 asks for n beside the figure, because a caveat below it does not travel with the number',
    ).toContain('(n=7)');
    expect(renderClaim(measured({ n: 7, spread: { low: 0, high: 13 } }))).toContain('(n=7, 0–13)');
  });
});

test.describe('LED-6: the agent writes only what cannot be derived', () => {
  test('the split is the register own: judged and deviation are authored, the rest derived', () => {
    expect(AGENT_AUTHORED).toEqual(['judged', 'deviation']);
    expect(DERIVED).toEqual(['ran', 'passed', 'measured', 'absent']);
  });

  for (const type of DERIVED) {
    test(`the agent-facing writer refuses a \`${type}\` row`, () => {
      const result = agentClaim(claim({ type }));
      expect(
        'refused' in result,
        'a ledger filled by the agent is the prose hand-back with a schema around it',
      ).toBe(true);
    });
  }

  test('the refusal names what to use instead, so it is not worked around', () => {
    const result = agentClaim(claim({ type: 'passed' }));
    expect('refused' in result && result.refused).toContain('derivedClaim');
  });

  test('the script-side writer accepts a derived row and still validates it', () => {
    expect(
      'claim' in derivedClaim(claim()),
      'the script-side writer must still validate: no type restriction is not no schema',
    ).toBe(true);
    expect('refused' in derivedClaim(claim({ type: 'passed', evidence: [] }))).toBe(true);
  });

  test('an agent-authored row is accepted when it is complete', () => {
    const result = agentClaim(
      claim({
        type: 'deviation',
        text: 'scanned one page rather than three',
        layer: 'L0',
        verdict: 'NEEDS JUDGEMENT',
        evidence: [{ kind: 'command', command: 'npm run scan' }],
        deviation: {
          charterSaid: 'explore the listing, cart and checkout',
          runDid: 'explored the listing only',
          why: 'the cart needs a sign-in the charter did not grant',
        },
      }),
    );
    expect('claim' in result, (result as { refused?: string }).refused ?? '').toBe(true);
  });
});

test.describe('LED-3 and LED-7: evidence that is gone, unreadable or changed', () => {
  const measured = claim({
    type: 'measured',
    text: '13 state-changing actions',
    evidence: [artefact('artifacts/run/tool-use.jsonl', 'c'.repeat(64))],
    n: 1,
  });

  const look = (state: ArtefactState) => (): ArtefactState => state;

  test('a missing artefact degrades the row to COULD NOT CHECK', () => {
    // `LED-3`: missing, unreadable or hash-mismatched is written as COULD NOT CHECK, never
    // dropped and never passed. `LED-7` is the same operation over an archive whose artefacts
    // have been pruned — the question does not care why the artefact went away.
    const after = reverify(measured, look({ state: 'missing' }));
    expect(
      after.claim.verdict,
      'an old PASS whose artefacts are gone is an unfalsifiable claim wearing a verified badge',
    ).toBe('COULD NOT CHECK');
    expect(after.because.join('; ')).toContain('is gone');
  });

  test('an unreadable artefact degrades, and is not read as a failure nobody measured', () => {
    const after = reverify(measured, look({ state: 'unreadable', because: 'EACCES' }));
    expect(
      after.claim.verdict,
      'scan-drift already routed every could-not-compare to a failure and sent someone hunting a change nobody measured',
    ).toBe('COULD NOT CHECK');
    expect(after.claim.verdict).not.toBe('FAIL');
  });

  test('an artefact whose hash moved degrades, and the row says both hashes', () => {
    const after = reverify(measured, look({ state: 'present', sha256: 'd'.repeat(64) }));
    expect(
      after.claim.verdict,
      'evidence that changed under a claim is as uncheckable as evidence that vanished',
    ).toBe('COULD NOT CHECK');
    expect(after.because.join('; ')).toContain('has changed');
  });

  test('an intact artefact leaves the row exactly as it was', () => {
    const after = reverify(measured, look({ state: 'present', sha256: 'c'.repeat(64) }));
    expect(
      after.because,
      'a re-verification that degrades an intact row would make the whole pass unusable',
    ).toEqual([]);
    expect(after.claim.verdict).toBe('PASS');
  });

  test('a degraded row keeps its text, because an append-only record does not erase a claim', () => {
    const after = reverify(measured, look({ state: 'missing' }));
    expect(
      after.claim.text,
      'deleting the row would erase that something was once claimed, which is the opposite of what an append-only record is for',
    ).toBe(measured.text);
    expect(after.claim.id).toBe(measured.id);
  });

  test('a claim resting on no artefact is untouched, since there is nothing to re-read', () => {
    const after = reverify(claim(), look({ state: 'missing' }));
    expect(after.claim.verdict).toBe('PASS');
  });
});

test.describe('LED-5: a run that produced work accounted for its latitude', () => {
  const deviation = claim({
    type: 'deviation',
    evidence: [{ kind: 'command', command: 'git diff' }],
    deviation: { charterSaid: 'a', runDid: 'b', why: 'c' },
  });

  test('a run that changed files and said nothing fails', () => {
    // `LED-5`: produced work means the worktree differs from its base commit, and a run that
    // produced work wrote a deviation row or declared none.
    const result = deviationCheck([claim()], ['src/x.ts'], false);
    expect(
      result.verdict,
      'this is the row most likely to be skipped, because skipping it is always locally convenient',
    ).toBe('FAIL');
    expect(result.because).toContain(NONE_DECLARED);
  });

  test('a run that changed files and wrote a deviation passes', () => {
    expect(deviationCheck([deviation], ['src/x.ts'], false).verdict).toBe('PASS');
  });

  test('a run that changed files and declared none passes', () => {
    expect(deviationCheck([claim()], ['src/x.ts'], true).verdict).toBe('PASS');
  });

  test('a run whose worktree matches its base has no work to account for', () => {
    const result = deviationCheck([], [], false);
    expect(
      result.verdict,
      'a run that changed nothing took no latitude; demanding a row from it would make the check a form',
    ).toBe('PASS');
    expect(result.because).toContain('base commit');
  });
});

test.describe('LAD-2 at the row level', () => {
  test('a claim settled above L1 must say why no mechanical answer exists', () => {
    const problems = claimProblems(
      claim({ type: 'judged', layer: 'L3', evidence: [artefact('r.md', 'e'.repeat(64))] }),
    );
    expect(
      problems.join('; '),
      'spend drifts upward one reasonable-looking call at a time, from the first L2 call and not from the registry',
    ).toContain('why no mechanical answer exists');
  });

  test('L0 and L1 need no such line', () => {
    expect(
      isValidClaim(claim({ layer: 'L0' })),
      'requiring the line everywhere would make it boilerplate and stop it meaning anything',
    ).toBe(true);
    expect(isValidClaim(claim({ layer: 'L1' }))).toBe(true);
  });
});

test.describe('claim ids', () => {
  test('the same inputs give the same id, so re-running a script does not invent rows', () => {
    expect(claimId(['unit', 'exit'])).toBe(claimId(['unit', 'exit']));
    expect(claimId(['unit', 'exit'])).not.toBe(claimId(['unit', 'exi', 't']));
  });
});

test.describe('LED-1: claims live in the record the run already writes', () => {
  const row = (payload: unknown): string => JSON.stringify({ seq: 1, payload });

  test('a claim round-trips through a record row', () => {
    const text = row(asRow(claim()));
    const read = claimsInRecord(text);
    expect(
      read.unreadable,
      'a claim the writer produced must be readable by the reader, or the ledger is write-only',
    ).toEqual([]);
    expect(read.claims[0]!.id).toBe('c1');
    // The discriminator must not survive into the claim, or the schema sees a stray field.
    expect(Object.keys(read.claims[0]!)).not.toContain('kind');
  });

  test("the runner's own bookkeeping rows are not claims", () => {
    const text = [row({ kind: 'run-opened', role: 'test-planner' }), row(asRow(claim()))].join(
      '\n',
    );
    expect(claimsInRecord(text).claims).toHaveLength(1);
  });

  test('a malformed claim is reported, never silently dropped', () => {
    // A reader that skips what it cannot parse turns a damaged ledger into a short one, and a
    // short ledger reads as a quiet run.
    const text = [
      row({
        kind: CLAIM_ROW_KIND,
        id: 'bad',
        text: 'no author at all',
        type: 'ran',
        evidence: [],
        layer: 'L0',
        verdict: 'PASS',
      }),
      'not json at all',
    ].join('\n');
    const read = claimsInRecord(text);
    expect(read.claims, 'a claim that fails the schema must not be counted as a claim').toEqual([]);
    expect(read.unreadable).toHaveLength(2);
    expect(read.unreadable.join('; ')).toContain('bad');
  });
});

test.describe('CTX-3: a row hash resolves to a manifest that exists', () => {
  test('a row whose hash matches no manifest is named', () => {
    /**
     * The neighbour this test exists to avoid: asserting the field is populated. A row carrying
     * a hash that resolves to nothing is exactly as unrecoverable as a row carrying none, and it
     * reads better — which is the worse failure of the two.
     */
    const unresolved = unresolvedContexts([claim()], new Set(['some-other-hash']));
    expect(
      unresolved,
      'a hash that resolves to no manifest on disk is a claim that outlived its context',
    ).toHaveLength(1);
    expect(unresolved[0]!.id).toBe('c1');
  });

  test('a row whose hash is on disk resolves', () => {
    expect(unresolvedContexts([claim()], new Set([author.contextManifestHash]))).toEqual([]);
  });
});
