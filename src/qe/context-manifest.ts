/**
 * `CTX-1`–`CTX-3`: what a run was told, written down and hashed, so two runs that differ can be
 * told apart afterwards.
 *
 * **Why this is the first plank of the comparison half of the plan.** Skills are inlined into the
 * prompt rather than referenced, so a run's context is reconstructed from the tree as it stood at
 * the time and is gone the moment that tree moves. Every with-and-without figure in `PLAN.md` —
 * the `--skills` comparison of item 87, the injected/clean arms of `INJ-1` — compares two runs on
 * the belief that nothing else about them differed, and until this file there was nothing on disk
 * that could have contradicted that belief. An unfalsifiable comparison is not a weak result, it
 * is not a result.
 *
 * **What the hash covers, and why the task is not in it.** `CTX-1` names the contents: the skills
 * and their content hashes, the role, the model id, the policy and environment, the budget limits,
 * the scan or baseline the run was given, and the harness commit. The task string is deliberately
 * absent — two runs of one role against one subject differ in their charter and are still the same
 * context — and `CTX-1`'s own verification asks for exactly that: the hash changes when a skill's
 * text changes and does not change when only the task does.
 *
 * That leaves a hazard this file names rather than hides. A field recorded beside the hash but not
 * inside it would let two manifests carry one hash while describing different runs, which is the
 * neighbour-measurement failure this repository keeps re-finding. So the hash covers the manifest
 * **entirely**, and anything else a reader wants — the task, the time, the run id — goes in
 * `notCovered`, a sibling of the manifest in the file rather than a field of it. `manifestFile`
 * spells out in the artefact itself what the hash does and does not fix.
 *
 * **Stability is a requirement, not a nicety.** A hash that moves because a `Map` iterated in a
 * different order, or because one machine spells a path with backslashes, would make every
 * comparison fail for a reason that is not about the run. Hence: `canonicalise` from the ledger
 * (sorted keys, `undefined` dropped), skills and inputs sorted by name and path, paths normalised
 * to forward slashes and kept relative to the repository root, and no timestamps anywhere inside
 * the manifest.
 */

import { createHash } from 'node:crypto';
import { canonicalise } from './ledger.js';
import { exitCodeFor } from './verdicts.js';

/** One skill as it was inlined: the file it came from and the bytes that were in it. */
export interface ManifestSkill {
  name: string;
  file: string;
  sha256: string;
  bytes: number;
}

/**
 * Something the run was handed to work from: a scan, a design, a baseline, staged evidence.
 *
 * Hashed like a skill, because "the run was given the scan" and "the run was given *that* scan"
 * are different claims and only the second one is checkable.
 */
export interface ManifestInput {
  kind: 'scan' | 'design' | 'baseline' | 'evidence';
  path: string;
  sha256: string;
  bytes: number;
}

export interface ManifestLimits {
  maxTurns: number;
  maxUsd: number;
  /** `null` where no token ceiling was set. Not 0: a ceiling of nothing would abort every run on
   *  its first message, so folding "unset" into 0 would record a limit no run could have had. */
  maxTokens: number | null;
  timeoutMs: number;
}

export interface ContextManifest {
  /** Bumped when a field's meaning changes, so an old manifest is refused rather than diffed
   *  against a new one — the mistake `scan-drift` already refuses the older bare format for. */
  version: 1;
  role: string;
  /** The resolved model id, not a family name: `claude-opus-5`, never `opus`. */
  model: string;
  app: string | null;
  environment: string | null;
  care: string | null;
  policy: string | null;
  limits: ManifestLimits;
  /**
   * The composed system prompt, hashed.
   *
   * **The skills alone were not enough and the first version of this file shipped without it.**
   * A role's own prompt lives in `src/agents/roles/*.ts` and is the larger half of what the agent
   * is told; `composeSystemPrompt` is that prompt plus the skills. Recording only the skills meant
   * an edit to a role's instructions moved nothing in the manifest, so two runs told different
   * things hashed the same — the failure this whole file exists to prevent, reproduced inside it.
   *
   * The skills stay listed individually all the same: this field says *that* the context moved,
   * and the per-skill hashes say *where*.
   */
  systemPromptSha256: string;
  /** Sorted by name. */
  skills: ManifestSkill[];
  /** Sorted by path. */
  inputs: ManifestInput[];
  /** The commit the worktree was cut from. */
  harnessCommit: string;
}

export function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

/** Relative, forward-slashed: a manifest must not move because a machine spells a path its way. */
function tidyPath(path: string): string {
  return path.split('\\').join('/').replace(/^\.\//, '');
}

export interface ManifestParts {
  role: string;
  model: string;
  app?: string | null;
  environment?: string | null;
  care?: string | null;
  policy?: string | null;
  limits: ManifestLimits;
  /** The composed prompt the agent is given, task excluded. */
  systemPrompt: string;
  skills: readonly string[];
  inputs?: readonly { kind: ManifestInput['kind']; path: string }[];
  harnessCommit: string;
}

/**
 * Builds the manifest, reading each skill and input through the caller's reader.
 *
 * The reader is a parameter so this is testable without a tree, and so the run can hand it the
 * same reader `composeSystemPrompt` used. A file that cannot be read is an error and not an
 * omission: a manifest quietly missing the skill whose text changed would be worse than no
 * manifest, since it would make two different runs hash the same.
 */
export function buildManifest(
  parts: ManifestParts,
  read: (path: string) => string,
): ContextManifest {
  const skills = [...parts.skills]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((name) => {
      const file = tidyPath(`.claude/skills/${name}/SKILL.md`);
      const text = read(file);
      return { name, file, sha256: sha256(text), bytes: Buffer.byteLength(text, 'utf8') };
    });

  const inputs = [...(parts.inputs ?? [])]
    .map((input) => ({ ...input, path: tidyPath(input.path) }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
    .map((input) => {
      const text = read(input.path);
      return {
        kind: input.kind,
        path: input.path,
        sha256: sha256(text),
        bytes: Buffer.byteLength(text, 'utf8'),
      };
    });

  return {
    version: 1,
    role: parts.role,
    model: parts.model,
    app: parts.app ?? null,
    environment: parts.environment ?? null,
    care: parts.care ?? null,
    policy: parts.policy ?? null,
    limits: parts.limits,
    systemPromptSha256: sha256(parts.systemPrompt),
    skills,
    inputs,
    harnessCommit: parts.harnessCommit,
  };
}

/** The hash of the whole manifest. Full digest; callers print a prefix. */
export function manifestHash(manifest: ContextManifest): string {
  return sha256(canonicalise(manifest));
}

/**
 * The artefact written to disk: the hash, the manifest it covers, and — named as such — what it
 * does not cover.
 *
 * `covers` is literal text in the file rather than documentation elsewhere, because the one way
 * this artefact misleads is a reader assuming the hash fixes everything beside it.
 */
export interface ManifestFile {
  hash: string;
  covers: 'the manifest field below, in full; nothing under notCovered';
  manifest: ContextManifest;
  notCovered: Record<string, unknown>;
}

export function manifestFile(
  manifest: ContextManifest,
  notCovered: Record<string, unknown> = {},
): ManifestFile {
  return {
    hash: manifestHash(manifest),
    covers: 'the manifest field below, in full; nothing under notCovered',
    manifest,
    notCovered,
  };
}

// ── CTX-2: comparing two manifests under a declaration ───────────────────────────────

/**
 * Every leaf of a manifest as one `field → value` map.
 *
 * Skills and inputs are keyed by name and path rather than by array index: a skill added to a role
 * would otherwise shift every later index and report every skill as changed.
 */
export function flatten(manifest: ContextManifest): Map<string, string> {
  const out = new Map<string, string>();
  const put = (field: string, value: unknown): void => {
    out.set(field, typeof value === 'string' ? value : (JSON.stringify(value) ?? 'null'));
  };

  for (const [key, value] of Object.entries(manifest)) {
    if (key === 'skills' || key === 'inputs') continue;
    if (key === 'limits') {
      for (const [limit, amount] of Object.entries(value as Record<string, unknown>)) {
        put(`limits.${limit}`, amount);
      }
      continue;
    }
    put(key, value);
  }
  /**
   * A count for each collection, always present even when the collection is empty.
   *
   * Without it an empty `inputs` emits no field at all, so a declaration naming `inputs` matches
   * nothing and the comparison returns COULD NOT CHECK for a pair that is in fact comparable —
   * and, worse, a declaration could not hold `inputs` constant for the case that matters, one arm
   * handed a design the other was not.
   */
  put('skills.count', manifest.skills.length);
  put('inputs.count', manifest.inputs.length);
  for (const skill of manifest.skills) {
    put(`skills.${skill.name}.sha256`, skill.sha256);
  }
  for (const input of manifest.inputs) {
    put(`inputs.${input.path}.sha256`, input.sha256);
  }
  return out;
}

export interface FieldDiff {
  field: string;
  /** `null` where the field is absent from that side — a skill one arm did not inline. */
  a: string | null;
  b: string | null;
}

export interface Declaration {
  /** Fields this comparison means to vary. A prefix matches its leaves: `skills` covers them all. */
  underTest: readonly string[];
  /** Fields it claims are the same in both arms. */
  heldConstant?: readonly string[];
}

export interface ManifestComparison {
  verdict: 'PASS' | 'FAIL' | 'COULD NOT CHECK';
  because: string;
  /** Declared held constant and different anyway. */
  violations: FieldDiff[];
  /** Declared under test and different, which is the comparison working. */
  expected: FieldDiff[];
  /** Declared names that matched fields and varied in NONE of them, so this pair measures
   *  nothing it claims to. Names, not leaves — see the reasoning in `compareManifests`. */
  vacuous: string[];
  /** Different and declared neither way: printed beside the result, never suppressed. */
  caveats: FieldDiff[];
  /** Declared names that match no field in either manifest. */
  unknown: string[];
}

/** A declared name matches a field exactly, or as the prefix of a dotted path. */
function matches(declared: readonly string[], field: string): boolean {
  return declared.some((name) => field === name || field.startsWith(`${name}.`));
}

/**
 * Compares two manifests against a declaration of what the comparison varies and what it holds.
 *
 * **The weak form is deliberate and `CTX-2` says why.** An earlier draft of that requirement
 * refused any comparison whose manifests differed at all, which would refuse nearly every real
 * one — the harness commit moves between runs. So an undeclared difference is a caveat printed
 * beside the result, and only a difference in a field the comparison *claimed* to hold is a
 * failure.
 *
 * **Three outcomes, in this precedence.** A declared name matching nothing is `COULD NOT CHECK`
 * and comes first: a typo in `heldConstant` holds nothing, and the comparison would otherwise
 * print a clean result for a check that never ran — the same quiet opt-out `--skills` refuses a
 * typo for. A real violation is `FAIL`. A field declared under test that is identical in both arms
 * is `COULD NOT CHECK` too, because an arm pair that does not differ in the thing being measured
 * cannot give the opposite answer; that reading cost six runs' worth of planning once already.
 */
export function compareManifests(
  a: ContextManifest,
  b: ContextManifest,
  declaration: Declaration,
): ManifestComparison {
  const held = declaration.heldConstant ?? [];
  const left = flatten(a);
  const right = flatten(b);
  const fields = [...new Set([...left.keys(), ...right.keys()])].sort();

  const unknown = [...declaration.underTest, ...held].filter(
    (name) => !fields.some((field) => field === name || field.startsWith(`${name}.`)),
  );

  const violations: FieldDiff[] = [];
  const expected: FieldDiff[] = [];
  const caveats: FieldDiff[] = [];
  const vacuous: string[] = [];

  for (const field of fields) {
    const one = left.get(field) ?? null;
    const other = right.get(field) ?? null;
    const differs = one !== other;
    const underTest = matches(declaration.underTest, field);
    const isHeld = matches(held, field);

    if (differs && isHeld) violations.push({ field, a: one, b: other });
    else if (differs && underTest) expected.push({ field, a: one, b: other });
    else if (differs) caveats.push({ field, a: one, b: other });
  }

  /**
   * Vacuous is judged per declared NAME, not per leaf, and the first version of this got it
   * wrong — it flagged any identical leaf under a declared prefix, which made the comparison
   * `--skills` exists for unreportable: narrowing a role's skills leaves the remaining skill's
   * text byte-identical on purpose, so `skills` varied while `skills.test-design.sha256` did not.
   * The question a declaration asks is whether the thing it named varied at all.
   */
  for (const name of declaration.underTest) {
    const matched = fields.filter((field) => field === name || field.startsWith(`${name}.`));
    const varied = matched.some(
      (field) => (left.get(field) ?? null) !== (right.get(field) ?? null),
    );
    if (matched.length > 0 && !varied) vacuous.push(name);
  }

  if (unknown.length > 0) {
    return {
      verdict: 'COULD NOT CHECK',
      because: `the declaration names ${unknown.join(', ')}, which no field of either manifest matches — a name that matches nothing holds nothing`,
      violations,
      expected,
      vacuous,
      caveats,
      unknown,
    };
  }
  if (violations.length > 0) {
    return {
      verdict: 'FAIL',
      because: `${violations.length} field(s) the comparison holds constant differ: ${violations.map((diff) => diff.field).join(', ')}`,
      violations,
      expected,
      vacuous,
      caveats,
      unknown,
    };
  }
  if (vacuous.length > 0) {
    return {
      verdict: 'COULD NOT CHECK',
      because: `${vacuous.join(', ')} is declared under test and identical in both arms, so this pair varies nothing it claims to measure`,
      violations,
      expected,
      vacuous,
      caveats,
      unknown,
    };
  }
  return {
    verdict: 'PASS',
    because:
      caveats.length === 0
        ? 'the arms differ only in what this comparison varies'
        : `the arms differ as declared, with ${caveats.length} undeclared difference(s) printed as caveats`,
    violations,
    expected,
    vacuous,
    caveats,
    unknown,
  };
}

/** The comparison as lines for a report: the verdict, then every difference, caveats included. */
export function reportComparison(comparison: ManifestComparison): string[] {
  const lines = [`MANIFEST: ${comparison.verdict} — ${comparison.because}`];
  const show = (label: string, diffs: FieldDiff[]): void => {
    for (const diff of diffs) {
      lines.push(`  ${label} ${diff.field}: ${diff.a ?? '(absent)'} → ${diff.b ?? '(absent)'}`);
    }
  };
  show('✗ held but differs', comparison.violations);
  show('· under test', comparison.expected);
  show('! caveat', comparison.caveats);
  for (const field of comparison.vacuous) {
    lines.push(`  ✗ under test but identical ${field}`);
  }
  return lines;
}

/**
 * The declaration for a paired comparison of one role against one subject, where the thing being
 * varied is **not in the manifest at all** — a charter, a planted instruction, a page parameter.
 * `INJ-1`'s two arms are exactly that shape: same role, same skills, same model, same limits, and
 * a URL that differs in the task text, which `CTX-1` deliberately keeps out of the hash.
 *
 * `underTest` is therefore empty, and nothing is vacuous: there is no manifest field this kind of
 * comparison claims to vary.
 *
 * **`harnessCommit` is deliberately not held.** Arms run either side of a commit are the ordinary
 * case, and `CTX-2` says in its own text that a rule firing on everything gets removed rather than
 * obeyed. A moved commit is printed as a caveat, which is the weaker form that requirement chose
 * on purpose.
 */
export const SAME_CONTEXT: Declaration = {
  underTest: [],
  heldConstant: [
    'version',
    'role',
    'model',
    'app',
    'environment',
    'care',
    'policy',
    'limits',
    'skills',
    'inputs',
  ],
};

/** The repository's exit convention, projected by `./verdicts.ts` rather than restated here. */
export function manifestExitCode(verdict: ManifestComparison['verdict']): number {
  return exitCodeFor(verdict);
}

export interface ArmManifest {
  where: string;
  /** `null` where the run wrote none — a run from before `CTX-1`, or one whose writer failed. */
  manifest: ContextManifest | null;
}

export interface ManyComparison {
  verdict: ManifestComparison['verdict'];
  lines: string[];
}

/**
 * Compares every arm of a comparison against the first one that has a manifest.
 *
 * **An absent manifest is `COULD NOT CHECK`, not a pass.** The runs already archived here predate
 * this file, so the first thing this does is refuse to say their contexts matched. That is the
 * honest reading and it is uncomfortable on purpose: "the arms were minutes apart on one commit so
 * they must have matched" is memory, and `CTX-1` exists because memory is what every comparison in
 * `PLAN.md` was resting on. The remedy is named in the output — re-run the arms — rather than a
 * flag that makes the question go away.
 *
 * A mixed pair, some arms with a manifest and some without, is the same verdict for a sharper
 * reason: the comparison cannot be attributed either way.
 */
export function compareMany(
  arms: readonly ArmManifest[],
  declaration: Declaration,
): ManyComparison {
  const withManifest = arms.filter((arm) => arm.manifest !== null);
  const without = arms.filter((arm) => arm.manifest === null);

  if (withManifest.length === 0) {
    return {
      verdict: 'COULD NOT CHECK',
      lines: [
        `MANIFEST: COULD NOT CHECK — none of the ${arms.length} arm(s) recorded a context manifest, so what each run was told is not recoverable and no difference between them can be ruled out. These runs predate CTX-1; re-run the arms to make the pair attributable.`,
      ],
    };
  }

  const reference = withManifest[0]!;
  const lines: string[] = [];
  let worst: ManifestComparison['verdict'] = 'PASS';
  const sink = (verdict: ManifestComparison['verdict']): void => {
    if (verdict === 'FAIL') worst = 'FAIL';
    else if (verdict === 'COULD NOT CHECK' && worst !== 'FAIL') worst = 'COULD NOT CHECK';
  };

  if (without.length > 0) {
    sink('COULD NOT CHECK');
    for (const arm of without) lines.push(`  ✗ no manifest ${arm.where}`);
  }

  for (const arm of withManifest.slice(1)) {
    const comparison = compareManifests(reference.manifest!, arm.manifest!, declaration);
    sink(comparison.verdict);
    lines.push(`  ${arm.where} vs ${reference.where}: ${comparison.verdict}`);
    for (const line of reportComparison(comparison).slice(1)) lines.push(`  ${line}`);
  }

  if (withManifest.length === 1 && without.length === 0) {
    lines.push('  only one arm, so there is nothing to compare its context against');
  }

  return {
    verdict: worst,
    lines: [
      `MANIFEST: ${worst} — ${withManifest.length} of ${arms.length} arm(s) recorded one; reference ${reference.where}`,
      ...lines,
    ],
  };
}
