import { actionAllowed } from './exploration-policy.js';
import type { ExplorationPolicy } from './exploration-policy.js';

/**
 * Per-call enforcement of the half of the policy an allowlist cannot express.
 *
 * `browser-tools.ts` gates by **tool**: whether a role may click at all. That leaves
 * `denyLabels` and `maxActions` unenforced, because "never click *Delete account*" is
 * a statement about the **target**, and every click uses the same tool.
 * `actionAllowed` had been written and unit-tested for months with no caller in the
 * product; this is the caller.
 *
 * **`maxStates` is enforced when a state source is supplied, and only then.** The
 * guard still has no notion of state on its own — it sees one tool call at a time and
 * cannot tell a new page from a return to an old one. `src/qe/state-model.ts` can,
 * because it is fed the live page after each action, and passing it here is what turns
 * the third bound from prose into a refusal. Without it the other two rules still hold
 * and `maxStates` does not, which `enforcing()` reports rather than leaving implied:
 * an earlier version of this comment claimed all three and delivered two.
 *
 * **A ceiling is not a target.** `maxActions` refuses the call after the limit; it
 * never encourages a session toward it. In practice the turn budget binds first —
 * `exploratory-tester` gets 30 turns against a local ceiling of 200 — so reaching
 * this limit at all should be read as a session that lost its focus, not as one that
 * used its allowance.
 *
 * Two layers, doing different jobs:
 *
 *   allowlist   can this role, here, click anything at all?
 *   this guard  may it click *that*, and has it clicked enough already?
 *
 * **What this cannot do.** Playwright MCP identifies a target by an opaque `ref` plus
 * an `element` description the model writes itself. The label check therefore reads
 * the model's own words. It catches the honest case — an agent that clicks "Delete
 * account" and says so — and a deliberately mis-described target walks straight past
 * it. That makes it a guard against accident, not against an adversary, and it is
 * worth having on that basis rather than on a stronger one. The action ceiling below
 * has no such weakness: it counts calls, whatever they claim to be.
 */

/** Tools that act on a named target, so the label rules apply to them. */
const TARGETED = new Set([
  'browser_click',
  'browser_check',
  'browser_uncheck',
  'browser_select_option',
  'browser_fill_form',
  'browser_type',
  'browser_press_sequentially',
  'browser_file_upload',
  'browser_drag',
  'browser_drop',
]);

/** Tools that change something, so they count against `maxActions`. */
const COUNTED = new Set([...TARGETED, 'browser_press_key', 'browser_handle_dialog']);

/**
 * Tools after which the page is worth looking at again.
 *
 * Deliberately **wider than `COUNTED`**, and conflating the two would have put a hole
 * straight through the state ceiling. Navigating is not an action against
 * `maxActions` — a GET changes nothing on the server, which is why observation is
 * granted on production — but it is the single most reliable way to reach a state the
 * session has not been in. A trigger set equal to `COUNTED` would have counted every
 * click and missed every navigation.
 */
const MOVES_THE_PAGE = new Set([
  ...COUNTED,
  'browser_navigate',
  'browser_navigate_back',
  'browser_navigate_forward',
  'browser_reload',
  'browser_tabs',
]);

/**
 * Tools that may have changed the page without being a move the session chose.
 *
 * Wider again than `MOVES_THE_PAGE`, and measured rather than guessed. Across the two complete
 * academybugs runs (2026-10-07 and 2026-10-08) only **3 of 21** and **6 of 22** browser calls were
 * in `MOVES_THE_PAGE`, while `browser_evaluate` was the most used tool in both — 11 calls and 7.
 * Evaluate runs arbitrary script in the page: it can click, submit, mutate the DOM and open a
 * dialog, and nothing recorded any of it. That is not only a handover that stayed silent, it is a
 * **state model blind to a whole class of change, with no miss recorded** — the count read as
 * complete when it was not.
 *
 * `browser_hover` and `browser_wait_for` are here for the same reason and neither is an action
 * against `maxActions`: a hover opens a menu, and waiting for something is waiting for the page
 * to become different.
 *
 * Kept as a second set rather than folded into the first, because the two say different things
 * and only one of them is a question anything now asks. `MOVES_THE_PAGE` is "a move the session
 * chose", which is why navigation belongs in it and `browser_evaluate` does not. This set is "the
 * page is possibly not what we last read", which is the only question a look should ever be gated
 * on — so it is the only one with a predicate. The narrower one had exactly one caller, this hook,
 * and widening it left nothing asking; a predicate nothing calls is a claim nothing checks.
 */
const MAY_CHANGE_THE_PAGE = new Set([
  ...MOVES_THE_PAGE,
  'browser_evaluate',
  'browser_hover',
  'browser_wait_for',
]);

/** Whether the page may differ from what was last read, so a look is worth taking. */
export function mayChangeThePage(toolName: string): boolean {
  return MAY_CHANGE_THE_PAGE.has(toolName.split('__').pop() ?? toolName);
}

export interface GuardDecision {
  allowed: boolean;
  reason: string;
}

export interface BrowserGuard {
  /** Decide one call. Pure apart from the action counter. */
  check(toolName: string, input: Record<string, unknown>): GuardDecision;
  /** Actions spent so far, for the run summary. */
  spent(): number;
  /** Which policy bounds this guard is actually enforcing, for the run summary. */
  enforcing(): string[];
}

/**
 * The part of a state model this guard needs.
 *
 * Narrow on purpose: the guard should not be able to advance the model, only ask it
 * where things stand. A guard that could record a state would be deciding and
 * observing at once, and the two have to stay separable to be testable.
 */
export interface StateSource {
  count(): number;
  atCeiling(maxStates: number): boolean;
}

/**
 * The `element` field Playwright MCP asks the model to supply — "Human-readable
 * element description". Other shapes are tolerated so a renamed field degrades to
 * "no label found" rather than to an exception mid-run.
 */
function describedTarget(input: Record<string, unknown>): string {
  for (const key of ['element', 'text', 'name', 'selector']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim() !== '') return value;
  }
  return '';
}

export function browserGuard(policy: ExplorationPolicy, states?: StateSource): BrowserGuard {
  let actions = 0;

  return {
    spent: () => actions,

    enforcing: () => [
      `${policy.denyLabels.length} denied label(s)`,
      `${policy.maxActions} actions`,
      states === undefined
        ? 'maxStates NOT enforced — no state source supplied'
        : `${policy.maxStates} states`,
    ],

    check(toolName, input) {
      // Names arrive qualified as mcp__playwright__browser_click.
      const bare = toolName.split('__').pop() ?? toolName;

      if (!COUNTED.has(bare)) return { allowed: true, reason: 'not an action' };

      // Checked before the action count because it is the bound that means something
      // to a person: forty clicks around one screen is a different session from forty
      // clicks across fifteen, and only this one can tell them apart.
      if (states !== undefined) {
        /**
         * A state model that cannot answer is a dependency this guard has lost, and `FAIL-1`
         * declares this guard fails **closed**. Before 2026-12-01 it did neither: a throwing
         * source propagated out of `check`, so the guard produced no decision at all and
         * whatever caught the exception decided in its place. Found by the probe in
         * `tests/unit/failure-direction-exercise.test.ts`, which breaks each guard's own
         * dependency — the register already recorded this guard's fail-closed claim as never
         * having been shown, and it was one of the two instances `FAIL-1` was written from.
         */
        let atCeiling: boolean;
        let visited: number;
        try {
          atCeiling = states.atCeiling(policy.maxStates);
          visited = states.count();
        } catch (error) {
          return {
            allowed: false,
            reason:
              `the state model could not be consulted (${error instanceof Error ? error.message : String(error)}), ` +
              `so this call cannot be placed against the ${policy.maxStates}-state ceiling. ` +
              'Refusing rather than guessing: report that the model is unavailable.',
          };
        }

        if (atCeiling) {
          return {
            allowed: false,
            reason:
              `state ceiling reached (${policy.maxStates} for ${policy.environment}; ` +
              `${visited} visited). Stop and report what you found, including the ` +
              'states you did not reach.',
          };
        }
      }

      if (actions >= policy.maxActions) {
        return {
          allowed: false,
          reason: `action ceiling reached (${policy.maxActions} for ${policy.environment}). Stop and report what you found rather than continuing.`,
        };
      }

      if (TARGETED.has(bare)) {
        const label = describedTarget(input);
        // `actionAllowed` wants a scanned control; the browser gives a description.
        // isSubmit is left false because nothing here can tell — the form-submit
        // decision was already made by the tool allowlist, which either granted
        // browser_fill_form or did not.
        const verdict = actionAllowed(policy, {
          label,
          tag: 'unknown',
          type: null,
          isSubmit: false,
        });
        if (!verdict.allowed) {
          return {
            allowed: false,
            reason: `${verdict.reason} Target described as "${label}". Report it as unexplored rather than finding another route to it.`,
          };
        }
      }

      actions += 1;
      return { allowed: true, reason: `action ${actions} of ${policy.maxActions}` };
    },
  };
}
