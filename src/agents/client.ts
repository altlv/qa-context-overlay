import { query } from '@anthropic-ai/claude-agent-sdk';
import type { Options } from '@anthropic-ai/claude-agent-sdk';
import { Budget, billableTokens } from './budget.js';
import { resolveModel } from './models.js';
import { ENDPOINTS, classifyEndpoint } from '../qe/remote-boundary.js';
import { stopReason, type StopOrder, type StopRecord } from '../qe/stop.js';

export interface AgentRunResult {
  /** Final assistant text. Empty when the run was cut short before answering. */
  text: string;
  turns: number;
  costUsd: number;
  elapsedMs: number;
  /** Budget limit or stop order that ended the run, or null if it finished on its own. */
  stoppedBy: string | null;
  /**
   * The stop a person ordered, when one ended the run — `STOP-1`.
   *
   * Separate from `stoppedBy`, which is a sentence for a reader, and null for every budget stop:
   * a caller must be able to tell "a person halted this" from "it ran out of money" without
   * parsing prose. It carries what was in flight alongside the order, so the runner never has to
   * recover that by re-reading the sentence.
   */
  stop: StopRecord | null;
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
  /**
   * How to ask whether a person has ordered a stop — `STOP-1`.
   *
   * Injected rather than read from disk here, for the reason the rest of this file is shaped the
   * way it is: a `for await` over the SDK stream is reachable by no test, so anything decided
   * inside it has to be decided by a function that can be called from outside. The runner passes
   * one that reads `<sessionHome>/STOP`; a test passes one that returns an order on the second
   * call.
   *
   * Returning null means no order. Nothing here distinguishes "no file" from "could not read the
   * file", and that asymmetry is deliberate: an unreadable stop file must not halt a run, because
   * a stop nobody ordered is its own kind of damage.
   */
  stopWhen?: () => StopOrder | null;
  /** How often to ask, in ms. Only used when `stopWhen` is given. */
  stopPollMs?: number;
  /**
   * The SDK call itself, so the run loop can be driven by a test.
   *
   * **Added for `STOP-1`, and it pays a debt this file has been describing for months.** Two
   * comments below record faults that lived inside the `for await` over the SDK stream and were
   * reachable by nothing: the cache-creation token term could be zeroed with every test still
   * green, and the dollar limit was a post-mortem rather than a bound for weeks. The reason in
   * both cases was the same — there was no way to make this loop receive messages without paying
   * a model. `STOP-1` asks for a test that an external order aborts a run **in flight**, which is
   * precisely a statement about this loop, so the alternative was a requirement verified only by
   * spending money, which means verified rarely.
   *
   * Defaults to the real `query`. A test supplies a stream it controls and asserts what the loop
   * did with it. This is **not** a substitute for a live run: a fake stream proves the loop
   * honours an order, never that the SDK honours the abort signal it is handed.
   */
  queryFn?: typeof query;
}

/**
 * What a run was doing, from the last SDK message it produced — `STOP-1`'s "what was in flight".
 *
 * **Exported because it has to be.** Everything in this file that lived inside the `for await`
 * over the SDK stream was unreachable by any test, and that has already cost twice here: the
 * cache-creation term could be zeroed with every test still green, and the dollar limit was a
 * post-mortem for weeks. A description built inline would be in the same position, and it is the
 * one field of the stop record a reader leans on.
 *
 * **It names a tool when it can, and says what it saw when it cannot.** A tool name is the useful
 * answer — "stopped while running browser_click" tells a person what may have half-happened. The
 * fallbacks are deliberately not "unknown": the message type is itself information, and a record
 * saying `an assistant turn with no tool call` is weaker but honest, where `unknown` discards
 * what was observed.
 *
 * The shape is read defensively. The SDK's message union is not this repository's to pin, and a
 * field that moves should degrade to a vaguer description rather than throw inside a run that is
 * being stopped — the worst possible moment for an exception.
 */
export function describeInFlight(message: unknown): string {
  const kind =
    typeof message === 'object' && message !== null && 'type' in message
      ? String((message as { type: unknown }).type)
      : 'a message of no stated type';

  if (kind === 'assistant') {
    const content = (message as { message?: { content?: unknown } }).message?.content;
    const tools = Array.isArray(content)
      ? content
          .filter(
            (part): part is { type: string; name: unknown } =>
              typeof part === 'object' &&
              part !== null &&
              (part as { type?: unknown }).type === 'tool_use',
          )
          .map((part) => (typeof part.name === 'string' ? part.name : 'an unnamed tool'))
      : [];
    if (tools.length > 0) return `tool call(s): ${tools.join(', ')}`;
    return 'an assistant turn with no tool call';
  }

  if (kind === 'user') return 'a tool result arriving back from a tool call';
  if (kind === 'result') return 'the run was already finishing';
  if (kind === 'system') return 'session set-up';
  return `a ${kind} message`;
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
/**
 * Start releasing an SDK stream we have stopped reading, and do not wait for it.
 *
 * **`iterator.return()` cannot interrupt an in-flight `await`.** A generator suspended at an
 * await — which is what a run mid-tool-call is — takes a return completion only once that await
 * settles, so awaiting the call is the same as awaiting the tool call. Measured while building
 * this: with disposal awaited, a 150ms limit against 3s of silence returned at **3001ms**, the
 * full silence. The wait it was supposed to bound had simply moved.
 *
 * So teardown is initiated and abandoned. That is weaker than it looks and the weakness is the
 * honest part: the SDK's cleanup may or may not complete, and nothing here measures whether the
 * `claude` subprocess exits. What is bounded is the harness's own wait, which is the half this
 * repository controls. Errors are swallowed because a throw from a stream nobody reads any more
 * is not the run's outcome, and an unhandled rejection would crash a run that ended correctly.
 */
function disposeQuietly(iterator: AsyncIterator<unknown>): void {
  if (iterator.return === undefined) return;
  void Promise.resolve(iterator.return()).catch(() => {
    // Teardown of an abandoned stream says nothing about the run's own outcome.
  });
}

export async function runAgent(options: AgentRunOptions): Promise<AgentRunResult> {
  const budget = options.budget ?? Budget.fromEnv();
  /**
   * The wall clock, which has to stop **us** waiting rather than ask the SDK to stop working.
   *
   * It used to do only the latter: a timer called `budget.abort()`, which aborts the
   * `AbortController` handed to `query()`. Measured on a live run 2026-12-10 — a `test-planner`
   * run with a 480s limit was aborted at 480s and **ran for 2129s**, 4.4x over, doing 39 tool
   * calls after the signal. The signal is sent and not honoured in flight, so a limit enforced
   * only that way is advice.
   *
   * The loop below is the reason a late abort goes unnoticed: `await iterator.next()` blocks for
   * as long as the current tool call takes, and every limit check happens after a message
   * arrives. A run that goes quiet mid-call is checked by nothing. So the deadline is a promise
   * raced against each `next()`, and the harness returns at its limit whether or not anything
   * downstream cooperates.
   *
   * `budget.abort()` is still called, because a future SDK that honours the signal should get it,
   * and because the record should say the wall clock is what stopped the run.
   *
   * **What this does not promise:** that the `claude` subprocess dies. Disposing the iterator
   * runs the SDK's own cleanup, which is the documented way to release it, but nothing here
   * measures the child's exit. The claim is bounded: the harness stops waiting on time.
   */
  const WALL_CLOCK = Symbol('wall-clock timeout');
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<typeof WALL_CLOCK>((resolve) => {
    timer = setTimeout(() => {
      budget.abort('wall-clock timeout');
      resolve(WALL_CLOCK);
    }, budget.limits.timeoutMs);
    // Unreferenced so a pending deadline cannot by itself keep the process alive.
    timer.unref();
  });

  let text = '';
  let stoppedBy: string | null = null;
  let stop: StopRecord | null = null;
  /**
   * What the run was doing when a stop order was seen — `STOP-1` asks the record for it.
   *
   * Updated per message rather than per tool call, because that is the granularity the SDK
   * stream offers. It is therefore an honest approximation and is labelled as one in `StopRow`:
   * the last thing observed, not necessarily the thing executing at this instant.
   */
  let inFlight = 'nothing yet — the run had not produced a message';

  /**
   * The poll, and why there are two checks rather than one.
   *
   * The per-message check below fires only when the SDK emits something. A run doing one long
   * tool call emits nothing for its duration, and that is exactly the run a person reaches for
   * the stop file during — a browser session grinding through actions, or a shell command that
   * will not return. The wall-clock timer above exists for the same reason and this mirrors it:
   * a bound checked only on activity is not a bound during inactivity.
   */
  const askedToStop = (): StopOrder | null => {
    if (options.stopWhen === undefined || stop !== null) return null;
    const order = options.stopWhen();
    if (order === null) return null;
    // Captured here, at the moment the order is seen, because `inFlight` keeps moving: reading
    // it later would describe whatever arrived after the stop.
    stop = { order, inFlight };
    stoppedBy = budget.abort(stopReason(order, inFlight));
    return order;
  };

  const poll =
    options.stopWhen === undefined
      ? null
      : setInterval(askedToStop, Math.max(250, options.stopPollMs ?? 1000));
  poll?.unref();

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
    const response = (options.queryFn ?? query)({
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

    // A manual iterator, so each wait can be raced against the deadline. `for await` cannot:
    // it owns the wait, and the limit checks at the foot of the body are only reached once a
    // message has arrived.
    const iterator = response[Symbol.asyncIterator]();
    for (;;) {
      const arrived = await Promise.race([iterator.next(), deadline]);
      if (arrived === WALL_CLOCK) {
        // `exceeded()` phrases this condition already — "timeout after Ns (limit Ms)" — and it
        // is what the foot of the loop reports when a message happens to arrive late. Reusing it
        // keeps one vocabulary for one condition, rather than two strings a reader must learn
        // are the same thing.
        stoppedBy ??= budget.exceeded() ?? 'wall-clock timeout';
        disposeQuietly(iterator);
        break;
      }
      if (arrived.done === true) break;
      const message = arrived.value;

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

      inFlight = describeInFlight(message);

      if (message.type === 'assistant') {
        const said = message.message.content
          .map((part) => (part.type === 'text' ? part.text : ''))
          .join('\n');
        if (said.trim() !== '') text = said;
      }

      // `STOP-1`, checked before the budget: a person who has ordered a stop outranks a limit
      // that has not been reached, and if both apply the record should say a person did it.
      if (askedToStop() !== null) break;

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
    if (timer !== undefined) clearTimeout(timer);
    if (poll !== null) clearInterval(poll);
  }

  const spent = budget.spent();
  return {
    text,
    turns: spent.turns,
    costUsd: spent.costUsd,
    elapsedMs: spent.elapsedMs,
    stoppedBy,
    stop,
  };
}
