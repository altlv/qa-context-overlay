import { readdir, readFile } from 'node:fs/promises';
import { buildRepoMap, scopeOf, type SourceFile } from './repomap.js';

/**
 * What a change touches, and what speaks for it.
 *
 * **"Touched" used to mean the files the working tree reports as changed, and that is not what a
 * change touches.** The logic around a changed unit — what hands it input and what consumes its
 * output — can break while the unit's own file still passes. So the scope here is the changed
 * files plus one hop in each direction, which is what `repomap.ts` had already computed for
 * `npm run survey` while nothing joined the two.
 *
 * One hop, not two. Two reaches most of `src/` in this repository, which is the full sweep with
 * extra steps — and the point of a scoped loop is that it is cheap enough to actually run.
 *
 * **Neighbours widen what gets checked; they never become evidence about the change itself.** A
 * rule held on a caller says that caller's rule still holds. Callers and callees are therefore
 * kept separable by every consumer of this module, and both `mutate --changed` and `npm run
 * verify` print them apart.
 */

/** The one fact `testsFor` needs about a file, so callers can supply it from any source. */
export interface TestedBy {
  path: string;
  /** Test files that import this one. The strong signal: a real dependency edge. */
  testedBy: readonly string[];
  /**
   * Test files that name this file without importing it — how a CLI gets tested, by being
   * spawned. Weaker evidence, and kept apart from both covered and uncovered because calling a
   * spawned CLI "unspoken" sends somebody to duplicate a test that already exists.
   */
  mentionedBy?: readonly string[];
}

export interface TouchedSet {
  /** Test files that import something in scope. */
  tests: string[];
  /**
   * Files in scope that no test imports.
   *
   * These are why the result is printed rather than reduced to an exit code: a scope of files
   * nothing covers selects no tests, and no tests pass. That is the false pass
   * `mutation-scope.ts` exists for, one layer along, so the uncovered files are returned to be
   * said out loud.
   */
  unspoken: string[];
  /** In scope, imported by no test, but named by at least one. Covered, weakly. */
  weak: string[];
}

export function testsFor(files: readonly TestedBy[], inScope: readonly string[]): TouchedSet {
  const byPath = new Map(files.map((file) => [file.path, file]));
  const tests = new Set<string>();
  const unspoken: string[] = [];
  const weak: string[] = [];

  for (const path of inScope) {
    const file = byPath.get(path);
    for (const test of file?.testedBy ?? []) tests.add(test);
    if ((file?.testedBy ?? []).length > 0) continue;

    // A mentioning spec is NOT selected: naming is not a dependency, and running every spec that
    // names a file would drag in most of the suite.
    if ((file?.mentionedBy ?? []).length > 0) weak.push(path);
    // A file the map has never heard of is not covered by nothing — it is a file added since the
    // map was built, and dropping it silently is how a new module ships with no test at all.
    else unspoken.push(path);
  }

  return {
    tests: [...tests].sort(),
    unspoken: [...unspoken].sort(),
    weak: [...weak].sort(),
  };
}

/** Every `.ts` file under a directory, with its text, for building a map. */
export async function readSourceTree(dir: string): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  const walk = async (at: string): Promise<void> => {
    for (const entry of await readdir(at, { withFileTypes: true })) {
      const path = `${at}/${entry.name}`;
      if (entry.isDirectory()) await walk(path);
      else if (entry.name.endsWith('.ts')) out.push({ path, text: await readFile(path, 'utf8') });
    }
  };
  await walk(dir);
  return out;
}

/** The repository's own map of `src/` against `tests/`. */
export async function harnessMap(): Promise<ReturnType<typeof buildRepoMap>> {
  return buildRepoMap(await readSourceTree('src'), await readSourceTree('tests'));
}

/** The files one hop from a change: what imports it, and what it imports. */
export function oneHop(map: ReturnType<typeof buildRepoMap>, touched: readonly string[]): string[] {
  const scope = scopeOf(map, [...touched]);
  return [...new Set([...scope.callers, ...scope.callees])]
    .filter((file) => !touched.includes(file))
    .sort();
}
