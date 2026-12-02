import { query } from '@anthropic-ai/claude-agent-sdk';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { Budget, billableTokens } from './budget.js';
import { resolveModel } from './models.js';
import { ENDPOINTS, classifyEndpoint } from '../qe/remote-boundary.js';

export interface AgentRunResult {
  /** Final assistant text. Empty when the run was cut short before answering. */
  text: string;
  turns: number;
  costUsd: number;
  elapsedMs: number;
  /** Budget limit that ended the run, or null if it finished on its own. */
  stoppedBy: string | null;
}

export interface AgentRunOptions {
  prompt: string;
  systemPrompt: string;
  budget?: Budget;
  allowedTools?: string[];
  mcpServers?: Options['mcpServers'];
  /** Role definitions the run may delegate to. See src/agents/roles.ts. */
  agents?: Options['agents'];
  /**
   * Model id. Defaults to whatever HARNESS_MODEL resolves to. A delegated subagent
   * that names no model of its own inherits this one, which is what keeps a planner
   * on the same model as the coder that called it.
   */
  model?: string;
  /**
   * Hooks, and in particular the `PreToolUse` guard every run is given.
   *
   * This replaced `canUseTool`. That is a permission handler, and runs here use
   * `bypassPermissions`, which the SDK documents as "Bypass all permission checks" —
   * so the handler may never have been consulted. A hook runs before a tool executes
   * whatever the permission mode. See `src/qe/tool-hook.ts`.
   */
  hooks?: Options['hooks'];
  cwd?: string;
}

export class AgentAuthError extends Error {}

/**
 * The SDK resolves credentials itself — ANTHROPIC_API_KEY, an apiKeyHelper, a
 * managed key, the OAuth session from a Claude Code login, or a subscription token in
 * CLAUDE_CODE_OAUTH_TOKEN.
 *
 * So do not pre-check for an API key. An earlier version of this file gated every
 * run on `ANTHROPIC_API_KEY` being set, which refuses to run for anyone signed in
 * through Claude Code — the most common setup. Attempt the run and report whatever
 * the SDK actually says.
 */
/**
 * Exported for its test. The patterns are a list of messages actually seen, not a
 * guess at the shape of the SDK's errors, and it grows when a new one is observed.
 *
 * `not logged in` and `/login` were added after the first live run: the SDK reported
 * `Claude Code returned an error result: Not logged in · Please run /login`, which
 * matched none of the original patterns, so an ordinary "you are signed out" came
 * back as a minified stack trace out of `sdk.mjs` — and a person reading that has no
 * reason to suspect the cause is a login.
 */
export function isAuthFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /authenticat|oauth|api key|unauthorized|401|not logged in|\/login/i.test(message);
}

/**
 * What a person sees when a run cannot authenticate.
 *
 * It names the two OAuth routes and no key. "Or set ANTHROPIC_API_KEY in .env" used to be the
 * second half of this sentence, and it was wrong twice over: it is not the route this harness
 * wants anyone to take — the key is optional and CI-only, and naming it as the remedy is what
 * caused a key to be issued that nobody needed — and ".env" does not say *which* one. `src/env.ts`
 * loads the file beside `src/` in the checkout the command runs from, so in a run worktree the
 * checkout a person is most likely to edit is not the one being read.
 */
export const AUTH_HINT =
  'Agent auth failed. Sign in with `claude login`, or set CLAUDE_CODE_OAUTH_TOKEN ' +
  "(from `claude setup-token`) in this checkout's .env.";

/**
 * The default model id for callers that do not choose one. Tier and budgets live in
 * `models.ts`; this is only the id.
 */
export function model(): string {
  return resolveModel().id;
}

/**
 * Runs one bounded agent turn-loop and returns its final text.
 *
 * `settingSources: []` keeps the run hermetic — without it the SDK would pick up
 * whatever CLAUDE.md and settings the developer happens to have locally, so the
 * same harness would behave differently on two machines and in CI.
 */
export async function runAgent(options: AgentRunOptions): Promise<AgentRunResult> {
  const budget = options.budget ?? Budget.fromEnv();
  // The per-message check below only fires when a message arrives; this catches a
  // run that goes quiet mid-tool-call and would otherwise hang past the limit.
  const timer = setTimeout(() => budget.abort('wall-clock timeout'), budget.limits.timeoutMs);
  timer.unref();

  let text = '';
  let stoppedBy: string | null = null;

  /**
   * `SEC-2` — an endpoint nobody classified is refused before the first request.
   *
   * This is the one place every agent passes through, which is why the check is here rather than
   * beside each caller: non-negotiable 2 already forbids calling `query()` directly, so a model
   * cannot reach the SDK without coming past this line. `resolveModel` deliberately lets an
   * unrecognised `HARNESS_MODEL` through with a warning so a new tier can be tried, and a warning
   * is not a boundary: `deepseek-v4.1-flash:cloud` and `qwen3-coder:30b` differ by a suffix, and
   * one of them leaves the machine.
   */
  const chosenModel = options.model ?? model();
  const endpoint = classifyEndpoint(chosenModel, ENDPOINTS);
  if ('error' in endpoint) {
    throw new Error(
      `Refusing to run: ${endpoint.error} Until it is classified, nothing can say whether this ` +
        `run's inputs would leave the machine.`,
    );
  }

  try {
    const response = query({
      prompt: options.prompt,
      options: {
        model: chosenModel,
        systemPrompt: options.systemPrompt,
        maxTurns: budget.limits.maxTurns,
        allowedTools: options.allowedTools,
        mcpServers: options.mcpServers,
        agents: options.agents,
        hooks: options.hooks,
        cwd: options.cwd,
        // Permission prompts would stall an unattended run, so they are bypassed —
        // the SDK requires saying so explicitly. What bounds a run is the tool
        // allowlist and the PreToolUse guard, never a prompt nobody is there to answer.
        permissionMode: 'bypassPermissions',
        allowDangerouslySkipPermissions: true,
        settingSources: [],
        abortController: budget.controller,
      },
    });

    for await (const message of response) {
      if (message.type === 'result') {
        budget.record({ turns: message.num_turns, costUsd: message.total_cost_usd });
        if (message.subtype === 'success') {
          text = message.result;
        } else {
          stoppedBy = `agent ended with subtype "${message.subtype}"`;
        }
      }
      // Keep the last assistant text, so a run that is cut short still returns what
      // it had reached rather than an empty string.
      /**
       * The only spend signal that arrives while the run is still going.
       *
       * Measured on 2026-10-06 by instrumenting this loop: a run emitted `system`, `assistant`
       * and `rate_limit_event` messages and then **one** `result` at the end carrying
       * `num_turns` and `total_cost_usd`. So the dollar limit had nothing to act on until the
       * run was over — it is a post-mortem, not a bound, and the 35% overshoot recorded against
       * it on 2026-09-20 is what that looks like from outside.
       *
       * `usage` rides on every assistant message, so a running total does exist. All four kinds
       * are summed unweighted; weighting them by price would need a price table here, and the
       * dollar conversion lives in `models.ts` as one measured rate instead.
       *
       * Cache tokens dominate: the measured run was 42,551 cache-creation tokens against 2
       * input and 2 output. Leaving them out would undercount by three orders of magnitude and
       * the ceiling would never fire.
       */
      if (message.type === 'assistant') {
        // Summed by `tokensIn`, which is pure and tested. Inline, the cache-creation term —
        // the one that carries almost the whole count — could be zeroed with every test
        // still green, because nothing can reach into a `for await` over the SDK stream.
        budget.record({ tokens: billableTokens(message.message.usage) });
      }

      if (message.type === 'assistant') {
        const said = message.message.content
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join('\n');
        if (said.trim() !== '') text = said;
      }

      // Both forms, in this order. `exceeded` is the line already crossed; `wouldExceed` is
      // the line one more turn would cross, which is the only one that can stop a run before
      // it overspends rather than after — measured at 35% over on 2026-09-20.
      const limit = budget.exceeded() ?? budget.wouldExceed();
      if (limit !== null && stoppedBy === null) {
        stoppedBy = budget.abort(limit);
        break;
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (budget.controller.signal.aborted) {
      stoppedBy ??= 'aborted';
    } else if (isAuthFailure(error)) {
      throw new AgentAuthError(`${AUTH_HINT}\n  ${message}`);
    } else if (/maximum number of turns/i.test(message)) {
      // The SDK throws rather than yielding a result when it exhausts maxTurns.
      // That is the budget working, not a crash: the caller should get a partial
      // result that says so. Letting it escape as a stack trace was the difference
      // between "bounded" as a documented promise and as a real behaviour.
      stoppedBy = `turn limit reached (${budget.limits.maxTurns})`;
    } else {
      throw error;
    }
  } finally {
    clearTimeout(timer);
  }

  const spent = budget.spent();
  return {
    text,
    turns: spent.turns,
    costUsd: spent.costUsd,
    elapsedMs: spent.elapsedMs,
    stoppedBy,
  };
}
