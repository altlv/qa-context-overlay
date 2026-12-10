import { test, expect } from '@playwright/test';
import type { query } from '@anthropic-ai/claude-agent-sdk';
import { runAgent } from '../../src/agents/client.js';
import { Budget } from '../../src/agents/budget.js';
import { readStopOrder, type StopOrder } from '../../src/qe/stop.js';

/**
 * `STOP-1`'s real question: does an order written while a run is going actually stop it?
 *
 * **Why this test can exist at all.** Everything decided inside `runAgent`'s `for await` over the
 * SDK stream used to be reachable by nothing, and that file records two faults which lived there
 * undetected for weeks for exactly that reason. `STOP-1` asks for a test that an external order
 * aborts a run *in flight*, which is a statement about that loop and nothing else — so the loop
 * had to become drivable. `queryFn` is the injection; this file is the first thing to use it.
 *
 * **The line this stops at, stated because a green run here is not the requirement met.** The
 * stream is a fake. These tests prove the loop sees an order, aborts its controller, stops
 * consuming messages, and reports who ordered it and what was in flight. They do NOT prove the
 * real SDK abandons an HTTP request when the `AbortController` it was handed fires — that is the
 * SDK's behaviour, and only a live run shows it. So `STOP-1` is met for the half this repository
 * owns, and the other half is `NOT RUN`.
 */

/** A stream of fake SDK messages that records how many were actually consumed. */
function fakeStream(count: number): { queryFn: typeof query; consumed: () => number } {
  let consumed = 0;
  const queryFn = (): AsyncIterable<unknown> => ({
    async *[Symbol.asyncIterator]() {
      for (let index = 0; index < count; index += 1) {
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
  // A getter, not the number: returning `consumed` here would capture 0 before the run started
  // and every "did it stop early?" assertion would compare against a constant.
  return { queryFn: queryFn as unknown as typeof query, consumed: () => consumed };
}

const order = (text: string): StopOrder => readStopOrder(text)!;

/** An order that appears only after `after` asks, so the run is genuinely under way first. */
function orderAfter(after: number, text: string): () => StopOrder | null {
  let asks = 0;
  return () => {
    asks += 1;
    return asks > after ? order(text) : null;
  };
}

test.describe('an order written while the run is going', () => {
  test('should stop the run and name the person who ordered it', async () => {
    const stream = fakeStream(50);

    const result = await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget: new Budget({ maxTurns: 99, maxUsd: 99, timeoutMs: 60_000, enforceSpend: false }),
      queryFn: stream.queryFn,
      stopWhen: orderAfter(2, 'guna: it is editing the base suite'),
    });

    expect(
      result.stop,
      'a stop a person ordered must come back structured, not only as prose',
    ).not.toBeNull();
    expect(result.stop?.order.who).toBe('guna');
    expect(result.stop?.order.why).toBe('it is editing the base suite');
    expect(result.stoppedBy).toContain('guna');
  });

  test('should stop consuming the stream rather than running to its end', async () => {
    // The assertion that makes this a stop at all. A version that recorded the order and let the
    // loop finish would satisfy every other test here while stopping nothing — and that is the
    // shape of the budget fault this file already records, where the dollar limit was a
    // post-mortem rather than a bound.
    const stream = fakeStream(50);

    await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget: new Budget({ maxTurns: 99, maxUsd: 99, timeoutMs: 60_000, enforceSpend: false }),
      queryFn: stream.queryFn,
      stopWhen: orderAfter(2, 'guna: enough'),
    });

    expect(
      stream.consumed(),
      `the run consumed ${stream.consumed()} of 50 messages — an order that does not cut the stream short has stopped nothing`,
    ).toBeLessThan(50);
  });

  test('should abort the controller the SDK was handed', async () => {
    // What makes the stop reach a real request rather than only this loop. The SDK is given
    // `budget.controller`; if nothing fires it, a request already in flight runs to completion
    // however promptly we stop iterating.
    const budget = new Budget({ maxTurns: 99, maxUsd: 99, timeoutMs: 60_000, enforceSpend: false });
    const stream = fakeStream(50);

    await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget,
      queryFn: stream.queryFn,
      stopWhen: orderAfter(1, 'guna: enough'),
    });

    expect(
      budget.controller.signal.aborted,
      'without this the stop is only a loop that stopped reading, and the request keeps going',
    ).toBe(true);
  });

  test('should record what was in flight when the order was seen', async () => {
    const stream = fakeStream(50);

    const result = await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget: new Budget({ maxTurns: 99, maxUsd: 99, timeoutMs: 60_000, enforceSpend: false }),
      queryFn: stream.queryFn,
      stopWhen: orderAfter(2, 'guna: enough'),
    });

    expect(
      result.stop?.inFlight,
      'a stop with no account of what was running leaves nobody able to say what may be half-done',
    ).toContain('tool_');
  });

  test('should keep the text the run had reached', async () => {
    // A stopped run is still worth reading. Returning an empty string would throw away the only
    // record of what the session had got to before a person halted it.
    let consumed = 0;
    const queryFn = (): AsyncIterable<unknown> => ({
      async *[Symbol.asyncIterator]() {
        for (;;) {
          consumed += 1;
          yield {
            type: 'assistant',
            message: {
              content: [{ type: 'text', text: `reached step ${consumed}` }],
              usage: { input_tokens: 1, output_tokens: 1 },
            },
          };
        }
      },
    });

    const result = await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget: new Budget({ maxTurns: 99, maxUsd: 99, timeoutMs: 60_000, enforceSpend: false }),
      queryFn: queryFn as unknown as typeof query,
      stopWhen: orderAfter(3, 'guna: enough'),
    });

    expect(result.text, 'a partial answer is the point of a bounded run').toContain('reached step');
  });
});

test.describe('a run nobody stopped', () => {
  test('should run to the end of its stream and report no stop', async () => {
    // The negative that most of the above would pass without. An implementation that stopped
    // every run would satisfy "stops consuming the stream" and "aborts the controller".
    const stream = fakeStream(5);

    const result = await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget: new Budget({ maxTurns: 99, maxUsd: 99, timeoutMs: 60_000, enforceSpend: false }),
      queryFn: stream.queryFn,
      stopWhen: () => null,
    });

    expect(result.stop, 'no order means no stop row and no stop reason').toBeNull();
    expect(result.stoppedBy).toBeNull();
    expect(stream.consumed(), 'every message must still arrive').toBe(5);
  });

  test('should not stop a run because the order could not be read', async () => {
    // A stop nobody ordered is its own kind of damage. `role.ts` maps an unreadable file to null
    // for this reason, and the asymmetry is deliberate: absent and unreadable behave alike.
    const stream = fakeStream(5);

    const result = await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget: new Budget({ maxTurns: 99, maxUsd: 99, timeoutMs: 60_000, enforceSpend: false }),
      queryFn: stream.queryFn,
      stopWhen: () => readStopOrder(null),
    });

    expect(
      result.stop,
      'absent and unreadable must behave alike — a stop nobody ordered is its own kind of damage',
    ).toBeNull();
    expect(stream.consumed(), 'and the run must be left entirely alone').toBe(5);
  });

  test('should leave a run with no stop source entirely untouched', async () => {
    // Every existing caller is this case, so it is the one a regression would reach first.
    const stream = fakeStream(4);

    const result = await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      budget: new Budget({ maxTurns: 99, maxUsd: 99, timeoutMs: 60_000, enforceSpend: false }),
      queryFn: stream.queryFn,
    });

    expect(result.stop).toBeNull();
    expect(stream.consumed(), 'a run given no stop source must behave exactly as before').toBe(4);
  });
});

test.describe('a person outranks a number', () => {
  test('should attribute the stop to the person when a budget limit is also in reach', async () => {
    // Both can be true at once: a run can be at its ceiling in the same message a person's order
    // lands. The record should say a person did it, because that is the fact that changes what
    // somebody does next.
    const stream = fakeStream(50);

    const result = await runAgent({
      prompt: 'p',
      systemPrompt: 's',
      // A tiny token ceiling, so the budget would stop this run almost immediately too.
      budget: new Budget({
        maxTurns: 99,
        maxUsd: 99,
        timeoutMs: 60_000,
        maxTokens: 2,
        enforceSpend: true,
      }),
      queryFn: stream.queryFn,
      stopWhen: orderAfter(0, 'guna: enough'),
    });

    expect(result.stop, 'the person must be recorded, not the ceiling').not.toBeNull();
    expect(result.stoppedBy).toContain('guna');
    expect(
      result.stoppedBy,
      'a budget reason here would hide who actually halted the run',
    ).not.toContain('token limit');
  });
});
