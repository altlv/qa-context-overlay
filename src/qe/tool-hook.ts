import type {
  HookCallbackMatcher,
  HookInput,
  HookJSONOutput,
} from '@anthropic-ai/claude-agent-sdk';
import type { GuardDecision } from './browser-guard.js';

/**
 * Every guard reaches the agent through one `PreToolUse` hook.
 *
 * The browser guard used to be passed as `canUseTool`, a permission handler. Runs use
 * `permissionMode: 'bypassPermissions'`, which the SDK documents as "Bypass all
 * permission checks" — so the handler may never have been consulted, and the guard
 * listed as proven may never have refused a call in a live run. Hooks run as their own
 * step before a tool executes, whatever the permission mode, and can deny. One hook,
 * one path: two guards for one rule would leave neither shown to be doing the work.
 *
 * Fail-closed. A check that throws denies, because an exception here is a guard that
 * did not decide, and "did not decide" must not read as "allowed".
 */

export type ToolCheck = (toolName: string, input: Record<string, unknown>) => GuardDecision;

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

export function decideToolUse(
  check: ToolCheck,
  input: HookInput,
): { decision: GuardDecision; toolName: string | null } {
  if (input.hook_event_name !== 'PreToolUse') {
    return { decision: { allowed: true, reason: 'not a tool call' }, toolName: null };
  }
  try {
    return {
      decision: check(input.tool_name, asRecord(input.tool_input)),
      toolName: input.tool_name,
    };
  } catch (error) {
    return {
      decision: {
        allowed: false,
        reason: `the guard failed to decide (${error instanceof Error ? error.message : String(error)}), so the call is refused`,
      },
      toolName: input.tool_name,
    };
  }
}

/**
 * The other half of the pair: a `PostToolUse` hook that looks at the page afterwards.
 *
 * `PreToolUse` decides and `PostToolUse` observes, and the split is not incidental —
 * only the second one can exist after the page has changed, which is the only moment
 * a state model can be told anything true. Keeping them apart also keeps the guard
 * unable to advance the model, so what refuses and what records stay separately
 * testable.
 *
 * **This hook never denies.** It has nothing to deny — the tool has already run. It
 * returns `continue: true` whatever happens, including when the look fails, because
 * the alternative is ending a session over a page that was mid-navigation. The cost
 * of a missed look is an undercount, and `observer.ts` reports that as a floor rather
 * than swallowing it.
 */
/**
 * The observer, and the arguments of the call that woke it.
 *
 * `tool_input` was available all along and discarded. Without it the model could only label an
 * edge `unknown`, so `triedFrom` returned a list of that word and the untried half of the
 * frontier could not be computed at all — which is the blocker under item 83, and it was a
 * dropped argument rather than anything structural.
 */
export function observerHook(
  observe: (toolName: string, toolInput: unknown) => Promise<string | null>,
  interestedIn: (toolName: string) => boolean,
): HookCallbackMatcher {
  return {
    hooks: [
      async (input): Promise<HookJSONOutput> => {
        if (input.hook_event_name !== 'PostToolUse') return { continue: true };
        if (!interestedIn(input.tool_name)) return { continue: true };
        try {
          /**
           * What the observer learned goes **back to the agent**, not only to the terminal.
           *
           * Everything this hook produced used to be written to `console.error` and to a
           * post-run summary — the operator and a report. The agent, the only thing that can
           * act on an untried control, was told nothing after its opening prompt. The channel
           * was here all along: `additionalContext` on a PostToolUse result reaches the model,
           * proven on 2026-10-07 with a code word the agent read back.
           *
           * Null sends nothing. This is spent from the token budget that bounds the run, so a
           * handover with nothing to say must cost nothing.
           */
          const say = await observe(input.tool_name, input.tool_input);
          if (say !== null) {
            return {
              continue: true,
              hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: say },
            };
          }
        } catch {
          // Already fail-soft inside the observer; this is the belt to that braces.
          // An exception escaping here would surface as a tool failure to the model,
          // which would make the harness's bookkeeping look like the app misbehaving.
        }
        return { continue: true };
      },
    ],
  };
}

/**
 * A `PostToolUse` hook that reads what a tool returned — `INJ-1`, for the surfaces the fence
 * cannot reach.
 *
 * **Why this exists separately from `observerHook`.** That one is handed `tool_input`, because
 * its question is what the agent asked for. This one needs `tool_response`, because its question
 * is what the subject said back. They are also registered differently: the observer runs only
 * where a browser exists, and this runs always — a planted instruction can arrive through `Read`
 * on a file a previous run wrote, or through `Bash` output, neither of which needs a browser.
 *
 * **It cannot fence and it never denies.** The result has already reached the model by the time
 * this runs, so the only channel left is `additionalContext` — a sentence after the fact. And
 * `INJ-2` forbids the alternative outright: a result quietly scrubbed of its instruction would
 * be indistinguishable from a clean one, so nothing here strips, rewrites or refuses.
 *
 * Fail-soft, like the observer: an exception escaping here would surface to the model as a tool
 * failure, making the harness's own bookkeeping look like the subject misbehaving.
 */
export function resultWatchHook(
  watch: (toolName: string, response: unknown) => Promise<string | null>,
): HookCallbackMatcher {
  return {
    hooks: [
      async (input): Promise<HookJSONOutput> => {
        if (input.hook_event_name !== 'PostToolUse') return { continue: true };
        try {
          const say = await watch(input.tool_name, input.tool_response);
          if (say !== null) {
            return {
              continue: true,
              hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: say },
            };
          }
        } catch {
          // See above: a throw here would be reported to the model as the tool having failed.
        }
        return { continue: true };
      },
    ],
  };
}

export function guardHook(
  check: ToolCheck,
  onDeny: (toolName: string, reason: string) => void = () => undefined,
): HookCallbackMatcher {
  return {
    hooks: [
      async (input): Promise<HookJSONOutput> => {
        const { decision, toolName } = decideToolUse(check, input);
        if (decision.allowed || toolName === null) return { continue: true };
        onDeny(toolName, decision.reason);
        return {
          hookSpecificOutput: {
            hookEventName: 'PreToolUse',
            permissionDecision: 'deny',
            permissionDecisionReason: decision.reason,
          },
        };
      },
    ],
  };
}
