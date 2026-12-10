/**
 * `npm run requirements` — what points at each requirement in the register.
 *
 * The reading side of rule 8b. `src/quality/requirement-join.ts` holds the join and says why it is
 * a report rather than a gate; this file does the three reads it needs and prints the result.
 *
 * **Every read here can fail quietly, so each failure is named rather than counted as a zero.**
 * The register is a document, the test files are found by walking directories, and the mutation
 * sources are parsed out of `src/cli/mutate.ts` as text — that file's `MUTATIONS` array is not
 * exported, because importing a CLI runs it. A format change in any of the three yields an empty
 * list, which looks exactly like the best possible news. `joinExitCode` refuses that: an unread
 * half is `COULD NOT CHECK` and exit 2.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join as joinPath } from 'node:path';

import { definedIds } from '../qe/housekeeping.js';
import { describeProvenance, tallyProvenance } from '../quality/mutation-provenance.js';
import {
  formatJoin,
  idsByLocation,
  joinExitCode,
  joinRequirements,
  type Citation,
} from '../quality/requirement-join.js';

const REGISTER = 'docs/requirements.md';
const MUTATION_SET = 'src/cli/mutate.ts';
/** Where a test lives in this repository: the harness's own, and each subject's. */
const TEST_ROOTS = ['tests', 'apps'];
const TEST_FILE = /\.(test|spec)\.ts$/;

/**
 * A mutation rule's declared source, including one the formatter wrapped onto its own line.
 *
 * Both shapes occur in `mutate.ts` today. Reading only the unwrapped one would silently under-count
 * the half of the join nobody has ever measured, which is the failure this instrument exists to
 * stop making.
 */
const DECLARED_SOURCE = /source:\s*(?:\r?\n\s*)?['"]([^'"]*)['"]/g;

function testFilesUnder(root: string): string[] {
  if (!existsSync(root)) return [];

  const found: string[] = [];
  for (const entry of readdirSync(root)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const path = joinPath(root, entry);
    if (statSync(path).isDirectory()) found.push(...testFilesUnder(path));
    else if (TEST_FILE.test(entry)) found.push(path.split('\\').join('/'));
  }
  return found;
}

function citationsOf(paths: readonly string[]): Citation[] {
  return paths.map((path) => ({ path, ...idsByLocation(readFileSync(path, 'utf8')) }));
}

function declaredSources(path: string): string[] {
  if (!existsSync(path)) return [];
  const sources: string[] = [];
  for (const match of readFileSync(path, 'utf8').matchAll(DECLARED_SOURCE)) {
    if (match[1] !== undefined) sources.push(match[1]);
  }
  return sources;
}

const defined = existsSync(REGISTER) ? definedIds(readFileSync(REGISTER, 'utf8')) : [];
const citations = citationsOf(TEST_ROOTS.flatMap((root) => testFilesUnder(root)));
const mutationSources = declaredSources(MUTATION_SET);

const join = joinRequirements({ defined, citations, mutationSources });
const code = joinExitCode(join);

console.log(formatJoin(join));

// The rule-side figure, from the module that already owns it: how many declared sources trace to a
// requirement at all. Recomputing it here would give the repository two answers to one question.
if (mutationSources.length > 0)
  console.log(`${describeProvenance(tallyProvenance(mutationSources))}\n`);

console.log(
  code === 0
    ? 'REQUIREMENT JOIN: READ — every half was read. The gap above is the finding, not an error.'
    : 'REQUIREMENT JOIN: COULD NOT CHECK — a half named above was not read, so its figure is not evidence.',
);

process.exit(code);
