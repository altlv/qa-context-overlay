import { test, expect } from '@playwright/test';
import type { query } from '@anthropic-ai/claude-agent-sdk';
import { runAgent } from '../../src/agents/client.js';
import { Budget } from '../../src/agents/budget.js';

/**
 * Does the wall clock stop the run, or only ask the SDK to stop it?
 *
 * Until 2026-12-10 it only asked: a timer called `budget.abort()`, aborting the `AbortController`
 * handed to `query()`. A live `test-planner` run was aborted at its 480s limit and **ran for
 * 2129s**, doing 39 tool calls after the signal. The loop could not notice, because
 * `await iterator.next()` blocks for the length of the current tool call and every limit check sat
 * after a message had arrived.
 *
 * So the thing under test is that the harness stops **waiting** on time, which is the half this
 * repository owns. The stream here is a fake and these tests prove nothing about whether the real
 * SDK, or the `claude` subprocess behind it, stops working when abandoned — that is the same
 * boundary `tests/integration/stop.int.test.ts` draws for `STOP-1`, and it is still unmeasured.
 */

/**
 * A stream that goes QUIET, which is the only shape that exercises this.
 *
 * `budget.exceeded()` already checks elapsed time, and the foot of the loop consults it after
 * every message — so a stream that keeps talking is caught by the old code within one message.
 * The first version of this test used a 200ms gap against a 150ms limit and would have passed
 * before the fix: it measured the neighbour. What the live run hit was 1649s of silence inside one
 * tool call, with no message to trigger any check. `gapMs` must therefore be far longer than the
 * limit for this to be about the race at all.
 */
function quietStream(
  count: number,
  gapMs: number,
): { queryFn: typeof query; consumed: () => number } {
  let consumed = 0;
  const queryFn = (): AsyncIterable<unknown> => ({
    async *[Symbol.asyncIterator]() {
      for (let index = 0; index < count; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, gapMs));
        consumed += 1;
        yield {
          type: 'assistant',
          message: {
            content: [{ type: 'tool_use', name: `tool_${index}` }],
            usage: { input_tokens: 1, output_tokens: 1 },
          },
        };
      }
    },
  });
  return { queryFn: queryFn as unknown as typeof query, consumed: () => consumed };
}

const bounded = (timeoutMs: number): Budget =>
  new Budget({ maxTurns: 999, maxUsd: 999, timeoutMs, enforceSpend: false });

test.describe('a run that outlives its wall clock', () => {
  test('should return at its limit rather than when the stream is done', async () => {
    // 3s of silence against a 150ms limit: nothing arrives for the loop to check, which is the
    // live failure. Verified to FAIL against the previous `for await`, which cannot interrupt its
    // own wait.
    const stream = quietStream(2, 3_000);
    const started = Date.now();

    const result = await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget: bounded(150),
      queryFn: stream.queryFn,
    });

    const elapsed = Date.now() - started;
    expect(
      elapsed,
      `the run must end near its 150ms limit, not after 3s of silence; took ${elapsed}ms`,
    ).toBeLessThan(2_000);
    // The same phrasing `exceeded()` uses, because it is the same condition — not a second
    // string meaning the same thing.
    expect(result.stoppedBy, 'and the record must say the clock did it').toMatch(
      /^timeout after \d+s \(limit [\d.]+s\)$/,
    );
    expect(
      stream.consumed(),
      'and it must give up before the silence ever ends, having read nothing',
    ).toBe(0);
  });

  test('should abort the controller as well, so a cooperating SDK is also told', async () => {
    // The abort is no longer what stops the run, which is a reason it could be dropped by
    // accident. It is still the only signal anything downstream gets.
    const stream = quietStream(2, 3_000);
    const budget = bounded(150);

    await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget,
      queryFn: stream.queryFn,
    });

    expect(
      budget.controller.signal.aborted,
      'the signal handed to the SDK must still fire at the limit',
    ).toBe(true);
  });

  test('should let a run that finishes inside its limit finish normally', async () => {
    // The guard must not truncate a healthy run. Without this, a wall clock that fires early
    // would look identical to one that works.
    const stream = quietStream(3, 10);

    const result = await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget: bounded(10_000),
      queryFn: stream.queryFn,
    });

    expect(stream.consumed(), 'every message must be read').toBe(3);
    // Null, not merely "not a timeout": a healthy run is one nothing stopped, and asserting the
    // weaker form would pass if some other limit had quietly ended it.
    expect(result.stoppedBy, 'and nothing should claim to have stopped it').toBeNull();
  });
});
