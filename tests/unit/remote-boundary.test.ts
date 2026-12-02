import { test, expect } from '@playwright/test';
import { MODEL_IDS } from '../../src/agents/models.js';
import {
  ENDPOINTS,
  classifyEndpoint,
  maySend,
  type PayloadClass,
} from '../../src/qe/remote-boundary.js';

/**
 * `SEC-2` — every model endpoint is classified local or remote, and what may reach a remote one is
 * declared.
 *
 * **What it prevents, in the user's own example.** `deepseek-v4.1-flash:cloud` and
 * `glm-5.3-flash:cloud` sit in the same model list as `qwen3-coder:30b`, and the only visible
 * difference is a suffix. A name is not a location, so subject source, captured traffic or session
 * evidence could leave the machine because nothing said where a model runs.
 *
 * **The rules are the harness owner's, declared 2026-11-29, and are implemented as declared rather
 * than as inferred.** What may reach a remote endpoint is decided **per subject, not globally**:
 * each subject declares whether its own source is public, a public subject's source may be sent,
 * and a subject that has declared **nothing is refused** — so adding an app cannot widen the
 * boundary by silence. Harness text — a requirement, a claim string, prose this repository wrote —
 * may always be sent. Captured network bodies, scan output and session evidence may **never** be.
 * `.env` and its variants are readable by no seam at all, local or remote.
 *
 * **Why now, before the capability.** No local-model seam exists yet; `LOC-1`–`LOC-6` is step 6.
 * A requirement written before the thing it bounds is the only time it is cheap, which the register
 * says of `SEC-3` and is just as true here: when the Ollama list arrives, the refusal is already
 * standing.
 *
 * **Source class is a third axis, not a restatement of the other two.** `external` says whose
 * system it is and `care` says what a mistake costs. Neither implies this one: a subject can be
 * someone else's and still be public, or ours and not.
 */

const NEVER_REMOTE: PayloadClass[] = ['captured-bodies', 'scan-output', 'session-evidence'];

test.describe('classifying an endpoint', () => {
  test('should refuse a model nothing has classified', () => {
    const verdict = classifyEndpoint('qwen3-coder:30b', ENDPOINTS);
    expect(
      'error' in verdict,
      'an unclassified endpoint is the whole failure: a name is not a location, and guessing from a suffix is what this requirement refuses',
    ).toBe(true);
  });

  test('should classify a declared endpoint', () => {
    const verdict = classifyEndpoint(ENDPOINTS[0]?.model ?? '', ENDPOINTS);
    expect('kind' in verdict && verdict.kind).toBe(ENDPOINTS[0]?.kind);
  });

  test('should hold every declared endpoint to local or remote with a reason', () => {
    for (const endpoint of ENDPOINTS) {
      expect(['local', 'remote'], `${endpoint.model} is classified as something else`).toContain(
        endpoint.kind,
      );
      expect(
        endpoint.because.trim().length,
        `${endpoint.model} gives no reason, and a classification without one cannot be argued with`,
      ).toBeGreaterThan(0);
    }
  });

  test('should classify the models this harness actually calls as remote', () => {
    expect(
      ENDPOINTS.every((endpoint) => endpoint.kind === 'remote'),
      'every endpoint the harness has today is an Anthropic API model, and recording them as local would invert the boundary',
    ).toBe(true);
  });
});

test.describe('what may reach a remote endpoint', () => {
  test('should always allow harness text', () => {
    expect(
      maySend({ payload: 'harness-text', endpoint: 'remote' }).allowed,
      'a requirement, a claim string or prose this repository wrote is ours to send',
    ).toBe(true);
  });

  test('should refuse a subject source nobody classified', () => {
    const verdict = maySend({ payload: 'subject-source', endpoint: 'remote' });
    expect(
      verdict.allowed,
      'a subject that declared nothing is refused, so adding an app cannot widen the boundary by silence',
    ).toBe(false);
  });

  test('should allow a public subject source', () => {
    expect(
      maySend({ payload: 'subject-source', endpoint: 'remote', subjectSource: 'public' }).allowed,
    ).toBe(true);
  });

  test('should refuse a private subject source', () => {
    expect(
      maySend({ payload: 'subject-source', endpoint: 'remote', subjectSource: 'private' }).allowed,
    ).toBe(false);
  });

  for (const payload of NEVER_REMOTE) {
    test(`should never send ${payload} to a remote endpoint`, () => {
      const verdict = maySend({ payload, endpoint: 'remote', subjectSource: 'public' });
      expect(
        verdict.allowed,
        'these carry real tokens and test-login credentials, and widening that is a separate decision rather than an extension of this one — a public source class must not buy it',
      ).toBe(false);
    });
  }
});

test.describe('what no seam may read at all', () => {
  for (const endpoint of ['local', 'remote'] as const) {
    test(`should refuse .env contents to a ${endpoint} endpoint`, () => {
      expect(
        maySend({ payload: 'env', endpoint, subjectSource: 'public' }).allowed,
        '`.env` is readable by no seam at all, local or remote — a local model is still a process reading a person’s secrets',
      ).toBe(false);
    });
  }
});

test.describe('what a local endpoint may be given', () => {
  /**
   * The declaration bounds what reaches a **remote** endpoint. Evidence that never leaves the
   * machine is a different question, and answering it here by refusing everything would make the
   * local seam — the reason `LOC` exists — useless before it is built.
   */
  test('should allow captured evidence to stay on the machine', () => {
    for (const payload of NEVER_REMOTE) {
      expect(
        maySend({ payload, endpoint: 'local' }).allowed,
        `${payload} going to a local model does not leave the machine, and the rule declared was about remote`,
      ).toBe(true);
    }
  });

  test('should not demand a source class locally, since that rule is about what leaves', () => {
    expect(
      maySend({ payload: 'subject-source', endpoint: 'local' }).allowed,
      'the per-subject declaration is about what may leave; a local model reading source it is pointed at is not that',
    ).toBe(true);
  });
});

test.describe('the refusal itself', () => {
  test('should say why, so the fix is obvious rather than guessed', () => {
    const verdict = maySend({ payload: 'captured-bodies', endpoint: 'remote' });
    expect(verdict.allowed).toBe(false);
    expect(
      verdict.allowed === false ? verdict.because : '',
      'a refusal nobody can act on gets worked around, and a boundary worked around is not a boundary',
    ).toMatch(/\S/);
  });
});

test.describe('the declaration against the real model list', () => {
  /**
   * **The fault this pins, found immediately after the list was written.** Its three ids were
   * typed from the assistant's own session prompt rather than read from `MODEL_IDS` — so every
   * model the harness actually calls would have been *unclassified* while the list looked
   * complete, and a refusal that fires on everything is as useless as one that fires on nothing.
   *
   * Pinning them together is not a tautology: the test compares two independently maintained
   * places, and that is exactly the disagreement worth detecting.
   */
  test('should classify every model the harness can resolve to', () => {
    for (const [tier, id] of Object.entries(MODEL_IDS)) {
      const verdict = classifyEndpoint(id, ENDPOINTS);
      expect(
        'kind' in verdict,
        `${tier} resolves to ${id}, which no endpoint declaration covers — the seam would refuse every real run, or worse, be bypassed`,
      ).toBe(true);
    }
  });

  test('should not classify a model the harness has never heard of', () => {
    expect(
      'error' in classifyEndpoint('qwen3-coder:30b', ENDPOINTS),
      'the list must be able to say no, or the test above proves nothing',
    ).toBe(true);
  });
});
