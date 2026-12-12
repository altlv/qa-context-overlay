import { test, expect } from '@playwright/test';
import { claimProblems, type Claim } from '../../src/qe/claims.js';
import { derivedClaims, gateShortfall, type RunFacts } from '../../src/qe/run-claims.js';

/**
 * `LED-6` and `LED-4`: what a script derives from a finished run, and what it refuses to derive.
 *
 * The sharpest test here is the one asserting that **no `passed` row is emitted for the gate**.
 * `LED-2` requires a captured exit code and a command line for that word, `GateRecord.steps`
 * carries neither, and the tempting fix is to call it `passed` anyway because the gate did in
 * fact pass. That substitution would read identically in a report and would be the stronger word
 * for the weaker evidence — the failure this register is a list of.
 */

const author = {
  runId: 'test-planner-2026-12-12T00-00-00-000Z',
  role: 'test-planner',
  modelId: 'claude-opus-5',
  contextManifestHash: 'f'.repeat(64),
};

const facts = (over: Partial<RunFacts> = {}): RunFacts => ({
  author,
  invocation: 'npm run role -- test-planner "…" --app todo-fixture --env local',
  gateFile: { path: 'artifacts/run/gate.json', sha256: 'a'.repeat(64) },
  gate: { passed: true, steps: 2, failed: 0, problems: 0, notRun: 1 },
  gateSteps: [
    { name: 'design', passed: true, command: 'node design-check.ts', exitCode: 0 },
    { name: 'report', passed: true, command: 'node check-report.ts', exitCode: 0 },
  ],
  toolLedger: { path: 'artifacts/run/tool-use.jsonl', sha256: 'b'.repeat(64), calls: 39 },
  changedPaths: ['apps/x/designs/d.md'],
  spentUsd: 1.57,
  durationSeconds: 476,
  ...over,
});

const byType = (claims: readonly Claim[], type: Claim['type']): Claim[] =>
  claims.filter((claim) => claim.type === type);

test.describe('LED-6: derived rows', () => {
  test('every derived row is valid, and nothing is refused on the happy path', () => {
    const { claims, refused } = derivedClaims(facts());
    expect(refused, 'a refusal here means the builder cannot satisfy its own schema').toEqual([]);
    for (const claim of claims) expect(claimProblems(claim)).toEqual([]);
    expect(claims.length).toBeGreaterThan(3);
  });

  test('every row carries the context manifest hash', () => {
    // `CTX-3`. A row without it is a claim that outlives the context that produced it.
    const { claims } = derivedClaims(facts());
    for (const claim of claims) {
      expect(claim.author.contextManifestHash, `${claim.id} lost its manifest hash`).toBe(
        'f'.repeat(64),
      );
    }
  });

  test('each finished gate step earns a `passed` row carrying its argv and its code', () => {
    const rows = byType(derivedClaims(facts()).claims, 'passed');
    expect(
      rows,
      'one row per step, not one for the gate: collapsing them loses which command the red one was',
    ).toHaveLength(2);
    expect(rows[0]!.evidence).toEqual([
      { kind: 'command', command: 'node design-check.ts' },
      { kind: 'exit-code', code: 0 },
    ]);
    expect(gateShortfall(facts()), 'nothing fell short when every step finished').toBe(null);
  });

  test('a failing step earns a `passed` row with a FAIL verdict and its real code', () => {
    const rows = byType(
      derivedClaims(
        facts({
          gateSteps: [
            { name: 'report', passed: false, command: 'node check-report.ts', exitCode: 1 },
          ],
        }),
      ).claims,
      'passed',
    );
    expect(
      rows[0]!.verdict,
      'a red step recorded as green is CLAUDE.md non-negotiable 4 with the evidence layer doing it',
    ).toBe('FAIL');
    expect(rows[0]!.text).toContain('exit 1');
  });

  test('a step that was stopped earns no row, and the shortfall names it', () => {
    /**
     * `PatienceResult.code` is `null` where a step was killed for silence rather than finishing.
     * Null is not zero and not one: reporting it as a failing step would be the false finding
     * `scan-drift` already made once, and reporting it as passing would be worse.
     */
    const stopped = facts({
      gateSteps: [
        { name: 'mutation strength', passed: false, command: 'node mutate.ts', exitCode: null },
      ],
    });
    expect(byType(derivedClaims(stopped).claims, 'passed')).toEqual([]);
    expect(
      gateShortfall(stopped),
      'a check that never finished must not be absent from the record without explanation',
    ).toContain('mutation strength');
  });

  test("the gate's verdict is a judged row at L0, carrying the gate file it read", () => {
    const [judged] = byType(derivedClaims(facts()).claims, 'judged');
    expect(
      judged!.layer,
      "a script's reading of an artefact is L0; calling it anything higher would invent a cost",
    ).toBe('L0');
    expect(judged!.verdict).toBe('PASS');
    expect(judged!.evidence).toEqual([
      { kind: 'artefact', path: 'artifacts/run/gate.json', sha256: 'a'.repeat(64) },
    ]);
  });

  test('a failing gate gives the same row with a FAIL verdict, not a missing row', () => {
    const [judged] = byType(
      derivedClaims(facts({ gate: { passed: false, steps: 2, failed: 2, problems: 1, notRun: 0 } }))
        .claims,
      'judged',
    );
    expect(
      judged!.verdict,
      'a failing gate must produce a row that says so, not an absent row that reads as a quiet run',
    ).toBe('FAIL');
    expect(judged!.text).toContain('did not pass');
  });

  test('every figure carries n=1, because one run is one sample', () => {
    const figures = byType(derivedClaims(facts()).claims, 'measured');
    expect(figures.length).toBeGreaterThan(0);
    for (const figure of figures) {
      expect(figure.n, `${figure.text} was written without its sample count`).toBe(1);
    }
  });

  test('an absent artefact produces no row rather than a row with a zero in it', () => {
    // Folding an unknown into a known is the failure the verdict set exists to prevent: a run
    // killed before its gate wrote anything did not have a clean gate.
    const { claims } = derivedClaims(
      facts({ gateFile: null, gate: null, toolLedger: null, gateSteps: [] }),
    );
    expect(byType(claims, 'measured')).toEqual([]);
    expect(byType(claims, 'judged')).toEqual([]);
    // The one thing still true is that it ran.
    expect(byType(claims, 'ran')).toHaveLength(1);
  });

  test('the shortfall is silent when there was no gate to fall short of', () => {
    expect(gateShortfall(facts({ gate: null, gateSteps: [] }))).toBe(null);
  });

  test('ids are stable for one run and differ between runs', () => {
    const first = derivedClaims(facts()).claims.map((claim) => claim.id);
    expect(
      derivedClaims(facts()).claims.map((claim) => claim.id),
      'an id that moves on every call makes a row impossible to supersede or re-verify',
    ).toEqual(first);
    const other = derivedClaims(
      facts({ author: { ...author, runId: 'test-planner-2026-12-12T01-00-00-000Z' } }),
    ).claims.map((claim) => claim.id);
    expect(other).not.toEqual(first);
  });
});
