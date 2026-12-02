/**
 * `SEC-2` — every model endpoint is classified local or remote, and what may reach a remote one is
 * declared.
 *
 * **What it prevents, in the harness owner's own example.** `deepseek-v4.1-flash:cloud` and
 * `glm-5.3-flash:cloud` sit in the same model list as `qwen3-coder:30b`, and the only visible
 * difference is a suffix. A model name is not a location. Without a classification, subject
 * source, captured traffic or session evidence could leave the machine because nothing said where
 * the model runs — and the mistake would look like a configuration detail.
 *
 * **The rules here are the owner's, declared 2026-11-29, implemented as declared.** They are not
 * inferred from the code and not softened:
 *
 *  - What may reach a remote endpoint is decided **per subject, not globally**.
 *  - Each subject declares whether **its own source is public**. A public subject's source may be
 *    sent, and **a subject that has declared nothing is refused** — so adding an app cannot widen
 *    the boundary by silence.
 *  - **Harness text** — a requirement, a claim string, prose this repository wrote — may always be
 *    sent.
 *  - **Captured network bodies, scan output and session evidence may never be.** They carry real
 *    tokens and test-login credentials, and widening that is a separate decision rather than an
 *    extension of this one. A public source class does not buy it.
 *  - **`.env` and its variants are readable by no seam at all**, local or remote. A local model is
 *    still a process reading a person's secrets.
 *
 * **Why this lands before the thing it bounds.** No local-model seam exists yet — `LOC-1`–`LOC-6`
 * is step 6 of the build order, and `MODEL_IDS` today holds three Anthropic tiers and nothing
 * else. The register says of `SEC-3` that a requirement written before the capability "is the only
 * time it is cheap"; the same holds here. When a model list arrives in which one name runs on this
 * machine and the next runs in someone's cloud, the refusal is already standing.
 *
 * **Source class is a third axis.** `external` on an app config says whose system it is; `care`
 * says what a mistake costs. Neither implies this one — a subject can be someone else's and still
 * be public, or ours and not — which is why it is declared separately rather than derived.
 *
 * **What is deliberately not here.** No subject has been given a source class. That is a judgement
 * per subject and it is the owner's, not something to infer from whether a repository looks open;
 * guessing it is how a boundary gets widened by an assistant feeling confident. Until each is
 * declared, every subject's source is refused for a remote endpoint, which is the behaviour the
 * requirement asks for by default. It bites for the three subjects whose source exists on this
 * machine at all — `todo-fixture` in this repo, `mcpa` and `coursera-rag` in other checkouts; for
 * a hosted practice site the harness holds no source to send.
 */

/** Where a model runs. Declared, never read off the name. */
export type EndpointKind = 'local' | 'remote';

export interface EndpointDeclaration {
  model: string;
  kind: EndpointKind;
  /** Why it is that, so the classification can be argued with rather than trusted. */
  because: string;
}

/**
 * Whether a subject's own source may be sent to a remote endpoint.
 *
 * Absent is not a third value with a lenient meaning: it is refused, and the absence is the point.
 */
export type SourceClass = 'public' | 'private';

/**
 * The kinds of thing the harness might put in front of a model.
 *
 * Named by provenance rather than by format, because the rule is about where a payload came from.
 * Two payloads of identical shape — a paragraph of prose — are treated differently depending on
 * whether this repository wrote it or a page under test produced it.
 */
export type PayloadClass =
  | 'harness-text'
  | 'subject-source'
  | 'captured-bodies'
  | 'scan-output'
  | 'session-evidence'
  | 'env';

/** Payloads that may never leave the machine, whatever a subject declared. */
const NEVER_REMOTE: readonly PayloadClass[] = [
  'captured-bodies',
  'scan-output',
  'session-evidence',
];

/**
 * Every endpoint this harness can call today.
 *
 * All three are the Anthropic API, so all three are remote. The list exists so that the first
 * local model has somewhere to be declared rather than somewhere to be assumed.
 */
/**
 * The ids are read from `MODEL_IDS` in `src/agents/models.ts`, not written from memory. The first
 * version of this list was wrong in exactly that way — three ids typed from what the assistant's
 * own session prompt said rather than from the file — which would have left every real model
 * unclassified while the list looked complete. A test below holds the two together.
 */
export const ENDPOINTS: readonly EndpointDeclaration[] = [
  {
    model: 'claude-haiku-4-5-20251001',
    kind: 'remote',
    because: 'the Anthropic API — the request leaves this machine',
  },
  {
    model: 'claude-sonnet-5',
    kind: 'remote',
    because: 'the Anthropic API — the request leaves this machine',
  },
  {
    model: 'claude-opus-5',
    kind: 'remote',
    because: 'the Anthropic API — the request leaves this machine',
  },
];

export function classifyEndpoint(
  model: string,
  declared: readonly EndpointDeclaration[],
): { kind: EndpointKind } | { error: string } {
  const found = declared.find((entry) => entry.model === model);
  if (found === undefined) {
    return {
      error:
        `${JSON.stringify(model)} is not classified local or remote. A model name is not a ` +
        `location — \`:cloud\` and \`:30b\` differ by a suffix — so an unclassified endpoint is ` +
        `refused rather than guessed at. Declare it in ENDPOINTS.`,
    };
  }
  return { kind: found.kind };
}

export type SendVerdict = { allowed: true } | { allowed: false; because: string };

export function maySend(input: {
  payload: PayloadClass;
  endpoint: EndpointKind;
  /** The subject's declared source class, when the payload is its source. */
  subjectSource?: SourceClass | undefined;
}): SendVerdict {
  if (input.payload === 'env') {
    return {
      allowed: false,
      because:
        '`.env` and its variants are readable by no seam at all, local or remote: a local model ' +
        'is still a process reading a person’s secrets',
    };
  }

  if (input.endpoint === 'local') return { allowed: true };

  if (NEVER_REMOTE.includes(input.payload)) {
    return {
      allowed: false,
      because:
        `${input.payload} may never reach a remote endpoint: it carries real tokens and ` +
        'test-login credentials. Widening that is a separate decision rather than an extension ' +
        'of this one, and a public source class does not buy it',
    };
  }

  if (input.payload === 'harness-text') return { allowed: true };

  // Subject source, and the per-subject declaration is what decides it.
  if (input.subjectSource === undefined) {
    return {
      allowed: false,
      because:
        'this subject has not declared whether its own source is public, and a subject that has ' +
        'declared nothing is refused — otherwise adding an app widens the boundary by silence',
    };
  }
  if (input.subjectSource === 'private') {
    return {
      allowed: false,
      because: 'this subject declares its source private, so it does not leave the machine',
    };
  }
  return { allowed: true };
}
