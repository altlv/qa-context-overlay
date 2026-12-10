/**
 * The join between `docs/requirements.md` and the things that claim to check it.
 *
 * **What this is for.** Rule 8b in `CLAUDE.md` says a test states the requirement the code must
 * meet, and that what the gate measures — an added test failing without the change it arrived with
 * — is weaker, because a test written *about* the implementation fails without it too. The
 * property that would reach the rule is a test citing a requirement that exists independently of
 * the code. `npm run red-bar` prints that citation per added test, which answers the question for
 * the batch in front of you and never for the register: the figures quoted in `CLAUDE.md` — of the
 * defined ids, how many any test names, and how many mutations trace to one — were counted by hand
 * in a scratch script. Counting by hand is how a figure stops being re-measured and starts being
 * believed, which is the failure `.ai/state/PLAN.md` opens by warning about.
 *
 * So this reads the register and asks, per requirement: what points at you.
 *
 * **It is a report and not a gate, deliberately.** Enforcing a citation today would refuse most of
 * the suite, and a gate that must be switched off is a form rather than a gate — the lesson of the
 * exemption file deleted on 2026-11-30. What makes a report move a number is that it is printed
 * where someone sees it; the two figures above moved at all only because a run started naming them.
 *
 * **The limit, which the output repeats because this file's doc block is not what a reader sees.**
 * A citation is a string in a file. Nothing here reads the assertions underneath it. An id named
 * in a comment and an id pinned by six assertions are indistinguishable from this altitude, so
 * every figure below counts claims to check, never requirements met. The word for what a citing
 * test does is *names*.
 */

export interface Citation {
  path: string;
  /** Ids named in a comment or doc block — the author pointing at a requirement. */
  cited: readonly string[];
  /** Ids appearing only in code: a fixture value, an expected string, a table of test data. */
  mentioned?: readonly string[];
}

export interface JoinRow {
  id: string;
  /** Test files naming this id, in the order the files were read. */
  tests: string[];
  /** Mutation rules declaring this id as their source. */
  mutations: number;
  /** Files that contain the id only as test data, which is not a claim about it. */
  dataOnly: string[];
}

export interface StaleCitation {
  path: string;
  id: string;
}

export interface JoinInput {
  /** Ids the register defines — `definedIds` in `src/qe/housekeeping.ts` is the only authority. */
  defined: readonly string[];
  /** One entry per test file **read**, including a file that cites nothing. */
  citations: ReadonlyArray<Citation>;
  /** The `source` field of every mutation rule that declares one. */
  mutationSources: readonly string[];
}

export interface Join {
  /** Every defined id, in register order, whatever points at it. */
  rows: JoinRow[];
  namedByTest: JoinRow[];
  mutationOnly: JoinRow[];
  unreached: JoinRow[];
  /** Reached by nothing but test data — reported apart, because it is not a citation. */
  dataOnly: JoinRow[];
  stale: StaleCitation[];
  /**
   * Ids at least one mutation rule declares, cited or not.
   *
   * Reported as its own figure because the per-section lists cannot carry it: every id a mutation
   * reaches today is also cited by a test, so `mutationOnly` is empty and a reader would see
   * nothing at all about the half that was never counted.
   */
  reachedByMutation: number;
  testFilesRead: number;
  mutationSourcesRead: number;
}

/** Ids are uppercase and permanent; `docs/requirements.md` fixes the shape. */
const ID_SHAPE = /^[A-Z]{2,5}-\d+$/;
const ID_SHAPED = /\b[A-Z]{2,5}-\d+\b/g;

const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g;
/**
 * A line comment, excluding a `//` that is the tail of a `scheme://` URL.
 *
 * The URL guard is the one false positive that matters: without it everything after `https:` on
 * that line reads as prose, and a requirement id in a link would be credited as a citation.
 */
const LINE_COMMENT = /(?:^|[^:'"`\\])(\/\/[^\n]*)/g;
const COMMENTS = [BLOCK_COMMENT, LINE_COMMENT];

/**
 * Ids a file *cites* versus ids it merely *contains*.
 *
 * **Measured on its own first run, which is why this exists.** Reading every id-shaped string in a
 * test file reported 19 of 68 requirements as named by a test — and the count included this
 * module's own test file, which uses `LED-2` and `CAL-4` as fixture values, and
 * `spec-integrity.test.ts`, which holds whole register lines as expected strings. Those files make
 * no claim about those requirements. The inflated figure is the same fault as the red bar reading
 * import-shaped text inside a string literal, and it fails in the same direction: towards good news.
 *
 * A citation is therefore an id in a comment or a doc block — an author pointing at the register.
 * An id in code is test data. The split is reported both ways rather than silently dropped, because
 * a file mentioning an id in a fixture may well be the file that should be citing it, and
 * `INJ-2`'s rule applies to instruments too: a cleaned figure is indistinguishable from a clean one.
 *
 * The cost of the rule: a test whose *title* names a requirement — a string, not a comment — counts
 * as data. No test here does that today, and saying so is cheaper than guessing at intent.
 */
export function idsByLocation(source: string): { cited: string[]; mentioned: string[] } {
  let prose = '';
  let code = source;
  for (const pattern of COMMENTS) {
    for (const match of source.matchAll(pattern)) {
      const text = match[1] ?? match[0];
      prose += `\n${text}`;
      code = code.split(text).join('\n');
    }
  }

  const cited = new Set(prose.match(ID_SHAPED) ?? []);
  const mentioned = new Set((code.match(ID_SHAPED) ?? []).filter((id) => !cited.has(id)));
  return { cited: [...cited], mentioned: [...mentioned] };
}

function familyOf(id: string): string {
  return id.slice(0, id.indexOf('-'));
}

/**
 * Citations pointing at an id the register does not define, where the family is one it uses.
 *
 * **Both directions of this have already cost something.** Counting every id-shaped string as a
 * requirement gave the repo map a wrong figure, made the red bar announce modules that will never
 * exist, and put a fixture path in the test inventory — three instances in one week. Dropping an
 * unknown id silently is the opposite fault: `CAL-9` has the shape, the register stops at `CAL-4`,
 * and a test citing it is pointing at nothing while looking exactly like one that is not.
 *
 * The family is the discriminator, and it is read from the register rather than listed here. A
 * prefix the register uses means the author was reaching for a requirement; `UTF-8`, `SHA-256` and
 * `ISO-8601` are prose, and a report that cries about them on every run is a report nobody reads.
 *
 * **What this cannot tell apart, measured on the first run: three of the three it found are prose
 * *about* a non-existent id**, in doc blocks explaining that `CAL-9` has the shape and is not a
 * requirement. A reference that has gone stale and a sentence about one being stale are the same
 * string. So this section is something to read, never a failure — it does not move the exit code.
 */
export function staleCitations(
  citations: ReadonlyArray<Citation>,
  defined: readonly string[],
): StaleCitation[] {
  const known = new Set(defined);
  const families = new Set(defined.filter((id) => ID_SHAPE.test(id)).map(familyOf));
  const stale: StaleCitation[] = [];

  for (const citation of citations) {
    for (const id of citation.cited) {
      if (known.has(id)) continue;
      if (!ID_SHAPE.test(id)) continue;
      if (!families.has(familyOf(id))) continue;
      stale.push({ path: citation.path, id });
    }
  }

  return stale;
}

export function joinRequirements(input: JoinInput): Join {
  const known = new Set(input.defined);
  const rows: JoinRow[] = input.defined.map((id) => ({
    id,
    tests: [],
    mutations: 0,
    dataOnly: [],
  }));
  const byId = new Map(rows.map((row) => [row.id, row]));

  for (const citation of input.citations) {
    for (const id of new Set(citation.cited)) {
      if (known.has(id)) byId.get(id)?.tests.push(citation.path);
    }
    for (const id of new Set(citation.mentioned ?? [])) {
      if (known.has(id)) byId.get(id)?.dataOnly.push(citation.path);
    }
  }

  for (const source of input.mutationSources) {
    for (const match of new Set(source.match(ID_SHAPED) ?? [])) {
      if (!known.has(match)) continue;
      const row = byId.get(match);
      if (row !== undefined) row.mutations += 1;
    }
  }

  const uncited = rows.filter((row) => row.tests.length === 0);

  return {
    rows,
    namedByTest: rows.filter((row) => row.tests.length > 0),
    mutationOnly: uncited.filter((row) => row.mutations > 0),
    dataOnly: uncited.filter((row) => row.mutations === 0 && row.dataOnly.length > 0),
    unreached: uncited.filter((row) => row.mutations === 0 && row.dataOnly.length === 0),
    stale: staleCitations(input.citations, input.defined),
    reachedByMutation: rows.filter((row) => row.mutations > 0).length,
    testFilesRead: input.citations.length,
    mutationSourcesRead: input.mutationSources.length,
  };
}

const TITLE = 'Requirements — what the tests and the mutation set point at';

/**
 * The caveat, printed before any figure.
 *
 * A number read on its own becomes the claim, and this number is one word away from being read as
 * coverage. The word is *names*, and the output says what it does not know in the same breath.
 */
const CAVEAT =
  'A citation means a test NAMES a requirement in a comment. Nothing here reads the assertions\n' +
  'underneath it, so this does not say the test exercises what the register asks for: a cited id\n' +
  'is a claim to check. The mutation column is weaker still, because a rule declaring a\n' +
  'requirement as its source was chosen by the agent that wrote the tests it scores.';

function section(heading: string, lines: readonly string[]): string {
  if (lines.length === 0) return '';
  return `\n${heading}\n${lines.map((line) => `  ${line}`).join('\n')}\n`;
}

export function formatJoin(join: Join): string {
  const head = `${TITLE}\n\n${CAVEAT}\n`;

  if (join.rows.length === 0) {
    return (
      `${head}\n` +
      'The register could not be read, so no requirement is reported here and no proportion is\n' +
      'claimed. COULD NOT CHECK — docs/requirements.md is the only place an id is defined.\n'
    );
  }

  const total = join.rows.length;
  const unread: string[] = [];
  const read: string[] = [];

  if (join.testFilesRead === 0)
    unread.push(
      'The test files could not be read: the scan matched nothing, so the citation figures below\n' +
        'describe no suite. A scan of nothing is not a suite that cites nothing.',
    );
  else read.push(`${join.testFilesRead} test file(s)`);

  if (join.mutationSourcesRead === 0)
    unread.push(
      'The mutation half could not be read: no rule declared a source. That is indistinguishable\n' +
        'from a set that traces to nothing, and only one of those two is a finding.',
    );
  else read.push(`${join.mutationSourcesRead} declared mutation source(s)`);

  read.push(`${total} defined requirement(s)`);

  return (
    head +
    `\nRead: ${read.join(', ')}.\n` +
    (unread.length === 0 ? '' : `\n${unread.join('\n')}\n`) +
    `\nOf the ${total} defined: ${join.namedByTest.length} named by a test, ` +
    `${join.reachedByMutation} reached by a mutation rule, ` +
    `${join.unreached.length} reached by nothing.\n` +
    section(
      `Named by a test — ${join.namedByTest.length} of ${total}:`,
      join.namedByTest.map((row) => `${row.id}  ${row.tests.join(', ')}`),
    ) +
    section(
      `Reached only by a mutation rule — ${join.mutationOnly.length} of ${total}:`,
      join.mutationOnly.map((row) => `${row.id}  ${row.mutations} rule(s)`),
    ) +
    section(
      `Present only as test data, which is not a claim — ${join.dataOnly.length} of ${total}:`,
      join.dataOnly.map((row) => `${row.id}  ${row.dataOnly.join(', ')}`),
    ) +
    section(
      `Nothing points at these — ${join.unreached.length} of ${total}:`,
      join.unreached.map((row) => row.id),
    ) +
    section(
      'Id-shaped references the register does not define — stale, or prose about a stale one:',
      join.stale.map((entry) => `${entry.path} cites ${entry.id}`),
    )
  );
}

/**
 * `0` when every half was read, `2` when one was not.
 *
 * A gap is never an error here: refusing on one would make this a gate, and the gate it would be
 * is the one `CLAUDE.md` says would refuse most of the suite. What does earn a refusal is a figure
 * nobody can trust — an unread half prints as zero, and zero reads as the best possible news.
 */
export function joinExitCode(join: Join): number {
  if (join.rows.length === 0) return 2;
  if (join.testFilesRead === 0) return 2;
  if (join.mutationSourcesRead === 0) return 2;
  return 0;
}
