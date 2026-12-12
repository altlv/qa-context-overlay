import { test, expect } from '@playwright/test';
import {
  buildManifest,
  compareManifests,
  compareMany,
  flatten,
  manifestExitCode,
  manifestFile,
  manifestHash,
  reportComparison,
  SAME_CONTEXT,
  type ContextManifest,
  type ManifestParts,
} from '../../src/qe/context-manifest.js';

/**
 * `CTX-1` and `CTX-2` in `docs/requirements.md`.
 *
 * The two questions `CTX-1` asks of itself are asked here directly: the hash moves when a skill's
 * text moves, and it does not move when only the task does. The task is tested by its absence —
 * there is no field to pass it in, which is a stronger guarantee than a test that passes two
 * different tasks and finds the hash unchanged.
 *
 * Everything about `CTX-2` is tested for the direction it fails in. A comparison that prints a
 * clean verdict while holding nothing is the expensive outcome, so the declaration naming a field
 * that does not exist, and an arm pair that varies nothing, are both tested to NOT be PASS.
 */

const SKILLS: Record<string, string> = {
  'test-design': '# test design\n\npick by risk.\n',
  'risk-assessment': '# risk\n\nrate it.\n',
};

const reader = (overrides: Record<string, string> = {}) => {
  const files = { ...SKILLS, ...overrides };
  return (path: string): string => {
    const match = /^\.claude\/skills\/(.+)\/SKILL\.md$/.exec(path);
    const text = files[match?.[1] ?? path];
    if (text === undefined) throw new Error(`no such file: ${path}`);
    return text;
  };
};

const parts = (over: Partial<ManifestParts> = {}): ManifestParts => ({
  role: 'test-planner',
  model: 'claude-opus-5',
  app: 'todo-fixture',
  environment: 'local',
  care: 'own',
  policy: 'read-write',
  limits: { maxTurns: 20, maxUsd: 1, maxTokens: 400_000, timeoutMs: 600_000 },
  systemPrompt: '# test-planner\n\nDesign tests from evidence.\n',
  skills: ['test-design', 'risk-assessment'],
  harnessCommit: '0a17d59aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  ...over,
});

test.describe('CTX-1: the manifest and its hash', () => {
  test('records every skill with its own content hash', () => {
    const manifest = buildManifest(parts(), reader());
    expect(manifest.skills.map((skill) => skill.name)).toEqual(['risk-assessment', 'test-design']);
    const design = manifest.skills.find((skill) => skill.name === 'test-design')!;
    expect(design.file).toBe('.claude/skills/test-design/SKILL.md');
    expect(design.bytes).toBe(Buffer.byteLength(SKILLS['test-design']!, 'utf8'));
    expect(design.sha256).toMatch(/^[0-9a-f]{64}$/);
    // The skill's own text, not the manifest's: a hash of the wrapper would move for the wrong
    // reasons and would not move when the skill was edited.
    expect(design.sha256).not.toBe(manifestHash(manifest));
  });

  test('the hash changes when a skill text changes', () => {
    const before = manifestHash(buildManifest(parts(), reader()));
    const after = manifestHash(
      buildManifest(parts(), reader({ 'test-design': '# test design\n\npick by coverage.\n' })),
    );
    expect(after).not.toBe(before);
  });

  test('the hash is stable across the order the skills are named in', () => {
    const one = manifestHash(buildManifest(parts(), reader()));
    const other = manifestHash(
      buildManifest(parts({ skills: ['risk-assessment', 'test-design'] }), reader()),
    );
    expect(other).toBe(one);
  });

  test('there is no field for the task, so no task can move the hash', () => {
    // `CTX-1`'s second clause, asserted structurally. A manifest is built from `ManifestParts`
    // alone; a charter cannot reach it, so two runs of one role with different charters hash
    // the same by construction rather than by a test that happened to pass.
    const manifest = buildManifest(parts(), reader());
    expect(Object.keys(manifest).sort()).toEqual([
      'app',
      'care',
      'environment',
      'harnessCommit',
      'inputs',
      'limits',
      'model',
      'policy',
      'role',
      'skills',
      'systemPromptSha256',
      'version',
    ]);
  });

  test('the hash changes when the role own prompt changes, not only its skills', () => {
    /**
     * The hole the first version of this file shipped with. A role's instructions are the larger
     * half of what the agent is told and they live in `src/agents/roles/*.ts`, nowhere near a
     * skill file — so hashing only the skills meant an edited role moved nothing, and two runs
     * told different things hashed the same. That is the exact failure this module exists to
     * prevent, which is why it is asserted here rather than left to the keys list above.
     */
    const before = manifestHash(buildManifest(parts(), reader()));
    const after = manifestHash(
      buildManifest(
        parts({ systemPrompt: '# test-planner\n\nDesign tests from source.\n' }),
        reader(),
      ),
    );
    expect(after, 'an edited role prompt is a different context').not.toBe(before);
  });

  test('the hash changes when the model, the limits or the commit change', () => {
    const base = manifestHash(buildManifest(parts(), reader()));
    expect(
      manifestHash(buildManifest(parts({ model: 'claude-sonnet-5-5' }), reader())),
      'a different model is a different context; two runs that hash alike are claimed comparable',
    ).not.toBe(base);
    expect(
      manifestHash(
        buildManifest(
          parts({ limits: { maxTurns: 20, maxUsd: 1, maxTokens: 400_000, timeoutMs: 480_000 } }),
          reader(),
        ),
      ),
    ).not.toBe(base);
    expect(manifestHash(buildManifest(parts({ harnessCommit: 'd2498f5' }), reader()))).not.toBe(
      base,
    );
  });

  test('an input the run was given is hashed, and a missing one is an error not an omission', () => {
    const withScan = buildManifest(
      parts({ inputs: [{ kind: 'scan', path: 'apps/x/scans/s.json' }] }),
      reader({ 'apps/x/scans/s.json': '{"controls":3}' }),
    );
    expect(
      withScan.inputs[0]!.sha256,
      'the scan a run was given must be fixed by its content, not named and trusted',
    ).toMatch(/^[0-9a-f]{64}$/);
    expect(() =>
      buildManifest(
        parts({ inputs: [{ kind: 'scan', path: 'apps/x/scans/gone.json' }] }),
        reader(),
      ),
    ).toThrow(/no such file/);
  });

  test('the file names what its hash does not cover', () => {
    const manifest = buildManifest(parts(), reader());
    const file = manifestFile(manifest, { task: 'Explore the listing page' });
    expect(file.hash).toBe(manifestHash(manifest));
    expect(
      file.covers,
      'the artefact must say in its own text what its hash does not fix, or a reader assumes it fixes everything beside it',
    ).toContain('nothing under notCovered');
    expect(file.notCovered.task).toBe('Explore the listing page');
    // Changing something outside the manifest must not move the hash — that is the point of the
    // split, and the reason the file says so in its own text.
    expect(manifestFile(manifest, { task: 'something else' }).hash).toBe(file.hash);
  });
});

test.describe('CTX-2: comparing two manifests under a declaration', () => {
  const left = buildManifest(parts(), reader());
  const sameSkillsDifferentModel = buildManifest(parts({ model: 'claude-sonnet-5-5' }), reader());

  test('a differing held-constant field fails', () => {
    const result = compareManifests(left, sameSkillsDifferentModel, {
      underTest: ['skills'],
      heldConstant: ['model'],
    });
    expect(
      result.verdict,
      'CTX-2: a difference in a field the comparison claims to hold constant exits non-zero',
    ).toBe('FAIL');
    expect(result.violations.map((diff) => diff.field)).toEqual(['model']);
    expect(result.because).toContain('model');
  });

  test('a differing undeclared field is a caveat and does not fail', () => {
    // The arms differ in the skill under test AND in the model, which nothing declared. The
    // harness commit moves between real runs for exactly this reason, which is why `CTX-2` makes
    // an undeclared difference a caveat rather than a disqualification.
    const edited = buildManifest(
      parts({ model: 'claude-sonnet-5-5' }),
      reader({ 'test-design': '# test design\n\npick by coverage.\n' }),
    );
    const result = compareManifests(left, edited, { underTest: ['skills.test-design'] });
    expect(
      result.verdict,
      'CTX-2 chose the weak form on purpose: a rule that fires on every real comparison gets removed rather than obeyed',
    ).toBe('PASS');
    expect(result.caveats.map((diff) => diff.field)).toEqual(['model']);
    expect(result.violations).toEqual([]);
  });

  test('a declared name is vacuous only when NOTHING under it varied', () => {
    // Narrowing a role's skills leaves the remaining skill byte-identical on purpose. Judging
    // vacuity per leaf made that pair — the one `--skills` exists to produce — unreportable.
    const narrowed = buildManifest(parts({ skills: ['test-design'] }), reader());
    const result = compareManifests(left, narrowed, { underTest: ['skills'] });
    expect(
      result.vacuous,
      'narrowing skills leaves the remaining skill byte-identical on purpose, so per-leaf vacuity made the --skills comparison unreportable',
    ).toEqual([]);
    expect(result.verdict).toBe('PASS');
  });

  test('a declaration naming a field neither manifest has cannot check', () => {
    /**
     * The arms must differ in the field under test, or this test is satisfied by the wrong
     * branch. The first version compared two arms whose skills were identical, so the verdict
     * was COULD NOT CHECK for being vacuous and the assertion passed with the unknown-name guard
     * deleted — the neighbour-measurement fault, found by applying the mutation rather than by
     * reading. `vacuous` is asserted empty here to keep that route closed.
     */
    const edited = buildManifest(
      parts(),
      reader({ 'test-design': '# test design\n\npick by coverage.\n' }),
    );
    const result = compareManifests(left, edited, {
      underTest: ['skills'],
      heldConstant: ['modle'],
    });
    expect(result.vacuous).toEqual([]);
    expect(
      result.verdict,
      'a name that matches nothing holds nothing, and a clean verdict for a check that never ran is the quiet opt-out this repository keeps re-finding',
    ).toBe('COULD NOT CHECK');
    expect(result.unknown).toEqual(['modle']);
    // The typo must not read as a held field that happened to agree.
    expect(result.verdict).not.toBe('PASS');
  });

  test('a pair that does not differ in what it claims to measure cannot check', () => {
    const result = compareManifests(left, sameSkillsDifferentModel, {
      underTest: ['skills'],
      heldConstant: [],
    });
    expect(
      result.verdict,
      'an arm pair that does not differ in what it measures cannot give the opposite answer',
    ).toBe('COULD NOT CHECK');
    expect(result.vacuous).toEqual(['skills']);
  });

  test('the comparison the arms were built for passes, with the differences named', () => {
    const narrowed = buildManifest(parts({ skills: ['test-design'] }), reader());
    const result = compareManifests(left, narrowed, {
      underTest: ['skills'],
      heldConstant: ['role', 'model', 'app', 'environment', 'limits', 'harnessCommit'],
    });
    expect(
      result.verdict,
      'the comparison --skills exists for must be reportable, or nothing measures what the context buys',
    ).toBe('PASS');
    // The skill the narrowed arm never inlined is absent, not equal.
    expect(result.expected.find((diff) => diff.field === 'skills.risk-assessment.sha256')?.b).toBe(
      null,
    );
    expect(reportComparison(result)[0]).toContain('MANIFEST: PASS');
  });

  test('a skill added to a role does not report every later skill as changed', () => {
    const more = buildManifest(
      parts({ skills: ['test-design', 'risk-assessment', 'oracle-check'] }),
      reader({ 'oracle-check': '# oracles\n' }),
    );
    const result = compareManifests(left, more, { underTest: ['skills'] });
    // The count moves and the new skill appears; the two unchanged skills say nothing.
    expect(result.expected.map((diff) => diff.field)).toEqual([
      'skills.count',
      'skills.oracle-check.sha256',
    ]);
  });

  test('an empty collection still has a field, so a declaration can hold it', () => {
    // Without `inputs.count` an arm pair with no inputs emits no `inputs` field, the declaration
    // matches nothing, and a comparable pair reads as COULD NOT CHECK — while the case that
    // matters, one arm handed a design the other was not, could not be held at all.
    expect(
      [...flatten(left).keys()],
      'without a count an empty collection emits no field, so a declaration cannot hold it and one arm handed a design would pass',
    ).toContain('inputs.count');
    const withDesign = buildManifest(
      parts({ inputs: [{ kind: 'design', path: 'apps/x/designs/d.md' }] }),
      reader({ 'apps/x/designs/d.md': '# design\n' }),
    );
    const result = compareManifests(left, withDesign, SAME_CONTEXT);
    expect(result.verdict).toBe('FAIL');
    expect(result.violations.map((diff) => diff.field)).toContain('inputs.count');
  });

  test('SAME_CONTEXT passes a pair that differs only in the task, and only caveats the commit', () => {
    // The INJ-1 shape: the planted instruction lives in the charter, which CTX-1 keeps out of the
    // manifest, so two arms of that pair must match on everything the manifest holds.
    const other = buildManifest(
      parts({ harnessCommit: 'd2498f5bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb' }),
      reader(),
    );
    const result = compareManifests(left, other, SAME_CONTEXT);
    expect(
      result.verdict,
      'arms either side of a commit are the ordinary case; holding the commit would refuse nearly every real pair',
    ).toBe('PASS');
    expect(result.caveats.map((diff) => diff.field)).toEqual(['harnessCommit']);
    expect(result.vacuous).toEqual([]);
    expect(result.unknown).toEqual([]);
  });

  test('a differing skill set fails SAME_CONTEXT, which is what makes the pair unattributable', () => {
    const narrowed = buildManifest(parts({ skills: ['test-design'] }), reader());
    const result = compareManifests(left, narrowed, SAME_CONTEXT);
    expect(
      result.verdict,
      'if the arms differ in their skills, the figure cannot be attributed to the thing being varied',
    ).toBe('FAIL');
    expect(manifestExitCode(result.verdict)).toBe(1);
  });

  test('exit codes follow the repository convention', () => {
    expect(
      manifestExitCode('PASS'),
      'a result readable only from an exit code gets misread, so the code and the word must agree',
    ).toBe(0);
    expect(manifestExitCode('FAIL')).toBe(1);
    expect(manifestExitCode('COULD NOT CHECK')).toBe(2);
  });

  test('flatten keys skills by name and spells limits out one by one', () => {
    const fields = [...flatten(left as ContextManifest).keys()];
    expect(
      fields,
      'keying by array index would report every later skill as changed when one is added',
    ).toContain('skills.test-design.sha256');
    expect(fields).toContain('limits.maxUsd');
    expect(fields).not.toContain('skills');
    expect(fields).not.toContain('limits');
  });
});

test.describe('CTX-2: comparing a whole set of arms', () => {
  const one = buildManifest(parts(), reader());
  const two = buildManifest(parts(), reader());
  const edited = buildManifest(parts({ model: 'claude-sonnet-5-5' }), reader());

  test('no arm with a manifest cannot check, and says re-running is the remedy', () => {
    const result = compareMany(
      [
        { where: 'a', manifest: null },
        { where: 'b', manifest: null },
      ],
      SAME_CONTEXT,
    );
    expect(
      result.verdict,
      'CTX-1: arms that recorded no context are unattributable; "they must have matched" is memory, which is what this requirement exists to replace',
    ).toBe('COULD NOT CHECK');
    // Not PASS is the whole point: "they were minutes apart so they must have matched" is memory.
    expect(result.lines[0]).toContain('re-run the arms');
  });

  test('a mixed set cannot check, because the pair is unattributable either way', () => {
    const result = compareMany(
      [
        { where: 'a', manifest: one },
        { where: 'b', manifest: null },
      ],
      SAME_CONTEXT,
    );
    expect(
      result.verdict,
      'some arms with a context and some without cannot be attributed either way',
    ).toBe('COULD NOT CHECK');
    expect(result.lines.join('\n')).toContain('no manifest b');
  });

  test('arms with matching manifests pass', () => {
    const result = compareMany(
      [
        { where: 'a', manifest: one },
        { where: 'b', manifest: two },
      ],
      SAME_CONTEXT,
    );
    expect(result.verdict).toBe('PASS');
  });

  test('one arm out of step fails the whole set', () => {
    const result = compareMany(
      [
        { where: 'a', manifest: one },
        { where: 'b', manifest: two },
        { where: 'c', manifest: edited },
      ],
      SAME_CONTEXT,
    );
    expect(
      result.verdict,
      'the worst arm decides: a set that passed on a majority would hide the arm that moved',
    ).toBe('FAIL');
    expect(result.lines.join('\n')).toContain('model');
  });

  test('a single arm says there is nothing to compare, rather than passing quietly', () => {
    const result = compareMany([{ where: 'a', manifest: one }], SAME_CONTEXT);
    expect(result.lines.join('\n')).toContain('nothing to compare');
  });
});
