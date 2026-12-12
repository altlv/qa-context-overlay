import { test, expect } from '@playwright/test';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { VERDICTS } from '../../src/qe/verdicts.js';

/**
 * `VER-1`'s structural half, asked of the tree: **the five-word set is declared once.**
 *
 * The register says no other value can be represented, and a type cannot enforce that on its own
 * while every module is free to write the set out again. One set declared twice is one set that
 * can disagree with itself, and the copy is always what drifts — `src/qe/claims.ts` carried its
 * own with a note saying `VER-1` would arrive later, and `src/qe/inject-compare.ts` carried
 * another.
 *
 * **Why this is not an allow-list.** A list of files permitted to re-declare the set is a form:
 * the fix for a refusal becomes editing the list, which is the exemption file this repository
 * already deleted once. The rule here admits no exceptions — one file, named — and the narrower
 * unions that remain are *reported* with their reasoning rather than failed, because a
 * discriminated union carrying a payload per variant is a stronger type than a bare `Verdict` and
 * collapsing it would be a loss.
 */

const SRC = join(import.meta.dirname, '..', '..', 'src');
const OWNER = 'qe/verdicts.ts';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

/**
 * A union or `as const` array holding four or more of the five words.
 *
 * **Four, not five, and the threshold is the whole design of this check.** Five would be evaded
 * by dropping one word, and a four-of-five union is already a copy of the set with a gap rather
 * than a deliberately narrower result type. Three is where the legitimate shapes live:
 * `ChainCheck` is `PASS | FAIL | COULD NOT CHECK` because a chain cannot need judgement and
 * cannot fail to start, and that is a type saying something true about its domain.
 */
function declaresTheSet(text: string): string[] {
  const words = VERDICTS.map((verdict) => `'${verdict}'`);
  const found: string[] = [];

  // Unions, which the formatter wraps across lines, so newlines are matched as whitespace.
  const union =
    /'(?:PASS|FAIL|NOT RUN|COULD NOT CHECK|NEEDS JUDGEMENT)'(?:\s*\|\s*'(?:PASS|FAIL|NOT RUN|COULD NOT CHECK|NEEDS JUDGEMENT)')+/g;
  for (const match of text.matchAll(union)) {
    const distinct = new Set(words.filter((word) => match[0].includes(word)));
    if (distinct.size >= 4) found.push(match[0].replace(/\s+/g, ' '));
  }

  // `as const` arrays, the other way to write the set down.
  const array =
    /\[[^\]]*'(?:PASS|FAIL|NOT RUN|COULD NOT CHECK|NEEDS JUDGEMENT)'[^\]]*\]\s*as const/g;
  for (const match of text.matchAll(array)) {
    const distinct = new Set(words.filter((word) => match[0].includes(word)));
    if (distinct.size >= 4) found.push(match[0].replace(/\s+/g, ' '));
  }

  return found;
}

test.describe('VER-1: the verdict set is declared once', () => {
  test('only verdicts.ts writes the five words down', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const relative = file
        .slice(SRC.length + 1)
        .split('\\')
        .join('/');
      if (relative === OWNER) continue;
      for (const shape of declaresTheSet(readFileSync(file, 'utf8'))) {
        offenders.push(`${relative}: ${shape.slice(0, 80)}`);
      }
    }
    expect(
      offenders,
      'import Verdict from src/qe/verdicts.ts rather than writing the set out again — the copy is what drifts',
    ).toEqual([]);
  });

  test('the check can see a re-declaration, in either shape and across lines', () => {
    // An enforcement test that cannot fail enforces nothing. Both shapes, and the wrapped form the
    // formatter actually produces, are driven through the detector here.
    expect(
      declaresTheSet("type X = 'PASS' | 'FAIL' | 'NOT RUN' | 'COULD NOT CHECK';"),
    ).toHaveLength(1);
    expect(
      declaresTheSet(
        "type X =\n  | 'PASS'\n  | 'FAIL'\n  | 'NOT RUN'\n  | 'COULD NOT CHECK'\n  | 'NEEDS JUDGEMENT';",
      ),
      'the formatter wraps a union of five, so a single-line pattern would miss every real one',
    ).toHaveLength(1);
    expect(
      declaresTheSet("const X = ['PASS', 'FAIL', 'NOT RUN', 'COULD NOT CHECK'] as const;"),
    ).toHaveLength(1);
  });

  test('a genuinely narrower result type is not flagged', () => {
    // `ChainCheck` says a chain cannot need judgement and cannot fail to start. That is a type
    // telling the truth about its domain, not a copy of the set with a gap.
    expect(
      declaresTheSet("type X = 'PASS' | 'FAIL' | 'COULD NOT CHECK';"),
      'a check that fires on every narrower union would be removed rather than obeyed',
    ).toEqual([]);
    expect(declaresTheSet("type X = 'PASS' | 'FAIL';")).toEqual([]);
    // Producing all five as values is what a scorer does; only a declaration is a second copy.
    expect(
      declaresTheSet("if (x) return { verdict: 'NOT RUN' };\nreturn { verdict: 'PASS' };"),
    ).toEqual([]);
  });
});
