import { test, expect } from '@playwright/test';
import { readStopOrder, stopPath, stopReason, stopRow } from '../../src/qe/stop.js';
import { describeInFlight } from '../../src/agents/client.js';

/**
 * `STOP-1`: a person can stop a run, and the record says who ordered it and what was in flight.
 *
 * **The failure this guards is not a bug, it is a category.** `Budget` owns the only
 * `AbortController` in the harness and fires it on turns, spend, tokens and wall clock. Nothing
 * outside it could, so the only thing that could stop a run was the run exceeding a number — a
 * bill limit wearing the word "stop". The incidents the requirement cites (Kiro, Replit,
 * PocketOS) are each a run nobody could halt while it was happening.
 *
 * **What these tests reach, and the line they stop at.** The parsing, the attribution rule, the
 * reason text, the row, the in-flight description, and — in `tests/integration/stop.int.test.ts`
 * — the run loop honouring an order mid-stream against a fake SDK. What none of them reach is
 * whether the real SDK abandons a request when the controller it was handed aborts. That is the
 * SDK's behaviour, not ours, and only a live run shows it.
 */

test.describe('reading a stop order', () => {
  test('should treat an absent file as no order', () => {
    expect(readStopOrder(null), 'no file is the ordinary case for every healthy run').toBeNull();
  });

  test('should stop on an empty file, with the attribution recorded as absent', () => {
    // A person reaching for this is in a hurry. Demanding a well-formed name before honouring a
    // stop would make the mechanism fail exactly when it is needed.
    const order = readStopOrder('');

    expect(
      order,
      'the file existing is the order; what it says is only the attribution',
    ).not.toBeNull();
    expect(order?.who, 'an unnamed order must stay unnamed in the record').toBeNull();
    expect(order?.why).toBeNull();
  });

  test('should read "who: why" from the first line', () => {
    const order = readStopOrder('guna: it is editing the base suite\n');

    expect(order?.who, 'the attribution STOP-1 asks the record for comes from this line').toBe(
      'guna',
    );
    expect(order?.why, 'and the reason is what tells a later reader why the run was halted').toBe(
      'it is editing the base suite',
    );
  });

  test('should keep the rest of the file as part of the reason', () => {
    const order = readStopOrder(
      'guna: it is editing the base suite\nand the gate will not catch it',
    );

    expect(
      order?.why,
      'a person explaining themselves over two lines must not have the second one dropped',
    ).toBe('it is editing the base suite\nand the gate will not catch it');
  });

  test('should take unstructured text as the reason, never as a name', () => {
    // The reason is the part that helps whoever reads the record later, so an unparseable file
    // keeps its text there rather than being refused or forced into `who`.
    const order = readStopOrder('it keeps clicking the same button');

    expect(order?.who, 'nothing here identifies a person, so nothing may claim to').toBeNull();
    expect(order?.why).toBe('it keeps clicking the same button');
  });

  test('should not read a colon deep in a sentence as an attribution', () => {
    const order = readStopOrder(
      'the agent is stuck in a loop and the evidence is this: it clicked Add sixty times',
    );

    expect(
      order?.who,
      'a sentence containing a colon is not a name, and inventing one would put a false person in an audit trail',
    ).toBeNull();
  });

  test('should refuse a short sentence before the colon, not only a long one', () => {
    /**
     * **This test exists because a mutation survived, and the survivor was instructive.**
     * `npm run mutate` stripped the `looksLikeAName` call out of `readStopOrder` and the whole
     * suite stayed green — so the rule was untested while appearing to be covered. The cause: the
     * case above has **53 characters** before the colon, and the `{1,40}` cap in the regex refuses
     * it on its own. The assertion was measuring the length cap and crediting the name rule, which
     * is the "measure the claim, not its neighbour" failure in its clearest form.
     *
     * 26 characters and five words, so the cap cannot reach it and only the word count can.
     */
    const order = readStopOrder('it clicked Add sixty times: and it will not stop');

    expect(
      order?.who,
      'five words is a sentence, not a name — and nothing but the word-count rule can refuse this one',
    ).toBeNull();
    expect(
      order?.why,
      'the whole text stays as the reason, which is the part a later reader needs',
    ).toBe('it clicked Add sixty times: and it will not stop');
  });

  test('should refuse a short phrase carrying sentence punctuation', () => {
    // The other half of the rule, and also unreachable by the length cap: eight characters.
    const order = readStopOrder('wait, no: leave it running');

    expect(order?.who, 'a name holds no comma').toBeNull();
  });

  test('should still accept a three-word identity', () => {
    // The negative that bounds the two above. A rule tuned until it refuses everything would
    // satisfy both of them and record no attribution ever — which is the failure STOP-1 is
    // about, since the requirement asks the record for *who*.
    expect(readStopOrder('ci runner 3: budget looked wrong')?.who).toBe('ci runner 3');
    expect(
      readStopOrder('guna petrova: enough')?.who,
      'a two-word human name is the commonest real case and must survive the rule',
    ).toBe('guna petrova');
  });

  test('should keep the order text verbatim for the record', () => {
    const order = readStopOrder('  guna: stop it  ');

    expect(order?.raw, 'the record quotes the order rather than paraphrasing it').toBe(
      'guna: stop it',
    );
  });
});

test.describe('where the order lives', () => {
  test('should sit beside the record, outside the worktree', () => {
    // The same placement as the record, for the same reason: every file tool the agent holds is
    // refused outside its worktree. A stop order the agent could delete is not one.
    expect(stopPath('sessions/todo-fixture/run-1')).toBe('sessions/todo-fixture/run-1/STOP');
  });

  test('should normalise a Windows path, since that is where this runs', () => {
    expect(stopPath('sessions\\todo-fixture\\run-1')).toBe('sessions/todo-fixture/run-1/STOP');
  });
});

test.describe('the reason a reader sees', () => {
  test('should name the person and what was in flight', () => {
    const order = readStopOrder('guna: it is editing the base suite');

    const reason = stopReason(order!, 'tool call(s): Edit');

    expect(reason).toContain('guna');
    expect(reason).toContain('it is editing the base suite');
    expect(
      reason,
      'what was running when the order landed is what a person needs in order to know what may be half-done',
    ).toContain('tool call(s): Edit');
  });

  test('should say plainly that nobody signed an unattributed order', () => {
    const reason = stopReason(readStopOrder('')!, 'session set-up');

    expect(
      reason,
      'the gap must be stated, not filled — a record naming the wrong person is worse than one admitting it does not know',
    ).toContain('did not say who');
  });

  test('should be distinguishable from every budget reason', () => {
    // A reader of a run summary has to tell "a person halted this" from "it ran out of money",
    // because the two call for opposite next actions.
    const reason = stopReason(readStopOrder('guna: enough')!, 'session set-up');

    expect(reason).toMatch(/^stopped by /);
    expect(
      reason,
      'a budget reason names a limit and a number; this one names a person',
    ).not.toMatch(/limit reached/);
  });
});

test.describe('the record row', () => {
  test('should carry who, why, what was in flight, and where the order was read', () => {
    const row = stopRow(
      readStopOrder('guna: it is editing the base suite')!,
      'tool call(s): Edit',
      'sessions/app/run-1/STOP',
    );

    expect(row.kind, 'LED-2 closes the claim vocabulary').toBe('stop');
    expect(row.who).toBe('guna');
    expect(row.why).toBe('it is editing the base suite');
    expect(row.inFlight).toBe('tool call(s): Edit');
    expect(row.path, 'a reader has to be able to go and find the order itself').toBe(
      'sessions/app/run-1/STOP',
    );
  });

  test('should record a missing attribution as null, not as a guess', () => {
    // The test that matters most here. An implementation filling `who` from the environment or
    // the repository owner would pass every other assertion in this file and put a person who
    // ordered nothing into an append-only audit trail.
    const row = stopRow(readStopOrder('')!, 'session set-up', 'p');

    expect(row.who).toBeNull();
    expect(row.why).toBeNull();
    expect(row.order, 'an empty order is recorded as empty').toBe('');
  });
});

test.describe('what was in flight', () => {
  test('should name the tools an assistant message was calling', () => {
    const inFlight = describeInFlight({
      type: 'assistant',
      message: {
        content: [
          { type: 'text', text: 'clicking it' },
          { type: 'tool_use', name: 'browser_click' },
        ],
      },
    });

    expect(
      inFlight,
      'the tool name is the useful answer: it says what may have half-happened',
    ).toContain('browser_click');
  });

  test('should name every tool in a batch, not just the first', () => {
    const inFlight = describeInFlight({
      type: 'assistant',
      message: {
        content: [
          { type: 'tool_use', name: 'Read' },
          { type: 'tool_use', name: 'Edit' },
        ],
      },
    });

    expect(inFlight).toContain('Read');
    expect(
      inFlight,
      'a parallel batch half-applied is exactly the state worth recording',
    ).toContain('Edit');
  });

  test('should describe what it saw rather than reporting unknown', () => {
    // "unknown" discards an observation. The message type is itself information.
    expect(
      describeInFlight({ type: 'user' }),
      'the message type is itself information, and reporting "unknown" would throw it away',
    ).toContain('tool result');
    expect(describeInFlight({ type: 'system' })).toContain('set-up');
    expect(describeInFlight({ type: 'assistant', message: { content: [] } })).toContain(
      'no tool call',
    );
  });

  test('should degrade rather than throw on a shape it does not recognise', () => {
    // The SDK's message union is not this repository's to pin, and an exception here would fire
    // inside a run that is being stopped — the worst possible moment for one.
    expect(
      () => describeInFlight(null),
      'an exception here fires inside a run being stopped — the worst possible moment for one',
    ).not.toThrow();
    expect(() => describeInFlight({ type: 'assistant' })).not.toThrow();
    expect(() =>
      describeInFlight({ type: 'assistant', message: { content: 'not an array' } }),
    ).not.toThrow();
    expect(
      describeInFlight({ type: 'assistant', message: { content: [{ type: 'tool_use' }] } }),
    ).toContain('unnamed tool');
  });
});
