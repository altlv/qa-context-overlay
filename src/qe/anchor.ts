/**
 * `AUD-1`'s missing half: a second record of what a run claimed, written beside the chain and
 * compared against it, so a rewritten record diverges instead of verifying.
 *
 * **What the hash chain bought, and what it did not.** `src/qe/ledger.ts` writes an append-only
 * chain and `verifyChain` names the row where linking stops. That catches a careless edit. It
 * catches nothing from an actor who can recompute every hash — and the actor is the run itself.
 * The record sits at `<repoRoot>/sessions/<app>/<run>/record.jsonl`; the agent's file tools are
 * confined to its worktree by `src/qe/file-guard.ts`, but `src/qe/shell-guard.ts` refuses only git
 * writes, nested runs, `.env` reads, environment reassignment and unapproved hosts, so a shell can
 * still write outside the worktree. A forged record that re-chains cleanly therefore passed, which
 * is the requirement's own phrasing: nothing was anchored beyond the actor's reach.
 *
 * **What this adds, stated at its real strength.** The runner appends each row's hash to an anchor
 * as the run proceeds, and judgement compares the two. Forging the record now also means forging
 * the anchor, in the same order and to the same length. That is a *comparison*, not a proof: both
 * files are bytes on a disk, and the bound is separation of reach — the agent's declared tools are
 * refused both — rather than cryptography. A check believed to be stronger than it is would be
 * worse than the gap it closes, so: this raises the cost of a forgery and makes a careless one
 * certain to show. It does not make one impossible.
 *
 * **An absent anchor fails.** A check that can be skipped by not producing its input is not a
 * check — the reasoning `AUD-2` already applies to a missing record, and the quiet-opt-out shape
 * this repository keeps re-finding.
 */

import type { LedgerRow } from './ledger.js';

/**
 * The one line the anchor keeps per row: its position and its hash.
 *
 * Deliberately not the payload. The anchor exists to be written somewhere the run cannot reach,
 * and a copy of every claim would make that file as sensitive as the record itself while adding
 * nothing — the hash already fixes the payload, since changing a payload changes its hash.
 */
export function anchorLine(row: LedgerRow): string {
  return `${row.seq} ${row.hash}`;
}

export interface AnchorCheck {
  verdict: 'PASS' | 'FAIL';
  because: string;
}

const ANCHOR_LINE = /^(\d+) ([0-9a-f]{8,})$/;

function linesOf(text: string): string[] {
  return text.split('\n').filter((line) => line.trim() !== '');
}

export function compareToAnchor(recordText: string, anchorText: string | null): AnchorCheck {
  const rows = linesOf(recordText);

  if (anchorText === null) {
    return rows.length === 0
      ? { verdict: 'PASS', because: 'the run claimed nothing and anchored nothing' }
      : {
          verdict: 'FAIL',
          because: `the record holds ${rows.length} row(s) and there is no anchor to compare them against. An anchor that can be skipped by not writing it is not a check`,
        };
  }

  const anchored = linesOf(anchorText);
  if (rows.length === 0 && anchored.length === 0) {
    return { verdict: 'PASS', because: 'the run claimed nothing and anchored nothing' };
  }

  if (rows.length !== anchored.length) {
    return {
      verdict: 'FAIL',
      because: `the record holds ${rows.length} row(s) and the anchor ${anchored.length}. A row appended after the anchor stopped, or removed from the record, leaves a chain that still links`,
    };
  }

  for (const [index, line] of anchored.entries()) {
    const match = ANCHOR_LINE.exec(line.trim());
    if (match === null) {
      return {
        verdict: 'FAIL',
        because: `anchor line ${index + 1} is not an anchor line (${JSON.stringify(line.slice(0, 40))}). An unreadable anchor must not read as agreement`,
      };
    }

    let row: unknown;
    try {
      row = JSON.parse(rows[index] ?? '');
    } catch {
      return {
        verdict: 'FAIL',
        because: `record row ${index + 1} is not readable, so it cannot be compared with its anchor`,
      };
    }
    const { seq, hash } = row as { seq?: unknown; hash?: unknown };
    if (String(seq) !== match[1] || hash !== match[2]) {
      return {
        verdict: 'FAIL',
        because: `row ${index + 1} does not match its anchor: the record says ${String(hash).slice(0, 12)} at seq ${String(seq)}, the anchor ${String(match[2]).slice(0, 12)} at seq ${String(match[1])}. A chain that relinks cleanly is what an actor who can recompute hashes produces`,
      };
    }
  }

  return {
    verdict: 'PASS',
    because: `all ${rows.length} row(s) match the anchor written as the run proceeded`,
  };
}
