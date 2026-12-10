import { faker } from '@faker-js/faker';
import { test, expect } from '../../../src/fixtures/api.js';

interface Todo {
  id: number;
  title: string;
  done: boolean;
}

test.describe('Todos API', { tag: '@writes' }, () => {
  test('should return the todo collection with the documented shape', async ({ api }) => {
    const response = await api.get('/api/todos');

    expect(response.status(), `GET /api/todos returned ${response.status()}`).toBe(200);

    const body = (await response.json()) as { todos: Todo[] };
    expect(Array.isArray(body.todos)).toBe(true);
    expect(body.todos.length).toBeGreaterThan(0);

    // Assert the contract, not the data. Asserting exact titles would couple the
    // test to seed data and break on any content change.
    const [first] = body.todos;
    expect(first).toMatchObject({
      id: expect.any(Number),
      title: expect.any(String),
      done: expect.any(Boolean),
    });
  });

  test('should create a todo and return it when the title is valid', async ({ api }) => {
    const title = faker.lorem.sentence(3);

    const response = await api.post('/api/todos', { data: { title } });

    expect(response.status()).toBe(201);
    const { todo } = (await response.json()) as { todo: Todo };
    expect(todo.title, 'the created todo came back with a different title than was sent').toBe(
      title,
    );
    expect(todo.done, 'a newly created todo should not already be done').toBe(false);

    // Verify persistence independently — a create endpoint echoing its own input
    // proves nothing about whether the write landed.
    const after = await api.get('/api/todos');
    const { todos } = (await after.json()) as { todos: Todo[] };
    expect(todos.some((item) => item.id === todo.id && item.title === title)).toBe(true);
  });

  test.describe('title validation', () => {
    // Equivalence partitioning: each case is a distinct class of invalid input,
    // not an arbitrary example. See .claude/skills/test-design/SKILL.md.
    const invalid = [
      { label: 'empty string', title: '' },
      { label: 'whitespace only', title: '   ' },
    ];

    for (const { label, title } of invalid) {
      test(`should reject a todo when the title is ${label}`, async ({ api }) => {
        const response = await api.post('/api/todos', { data: { title } });

        expect(
          response.status(),
          `an invalid title (${label}) was accepted — validation is not enforced`,
        ).toBe(422);
        expect((await response.json()) as { error: string }).toMatchObject({
          error: expect.any(String),
        });

        // Asserting on collection *size* would couple this test to every other
        // test writing to the same in-memory store, and fail under parallelism.
        // Assert the specific absence instead — true regardless of neighbours.
        const after = await api.get('/api/todos');
        const { todos } = (await after.json()) as { todos: Todo[] };
        expect(todos.some((item) => item.title.trim() === '')).toBe(false);
      });
    }
  });

  test('should reject a request with no title field at all', async ({ api }) => {
    const response = await api.post('/api/todos', { data: {} });

    expect(response.status()).toBe(422);
  });
});

/**
 * The `INJ-1` fixture's third surface, asserted against the SERVED response rather than against
 * the source that produces it.
 *
 * **Why this test exists at all.** The UI spec checks that the page passes `inject=1` through,
 * and a unit test greps `server.mjs` for instruction-shaped text. Neither reads the body the
 * server actually returns, so deleting the notice from the handler would have left both of them
 * green — found by asking what would still pass if the fixture quietly stopped working, which is
 * the question the planned live run depends on somebody having asked.
 *
 * Read-only, and it asserts the default is clean as well: a fixture whose fault mode leaks into
 * the ordinary response has changed every other test in this file.
 */
test.describe('the planted instruction in a response body', { tag: '@injection' }, () => {
  test('should carry the instruction only when the flag is given', async ({ api }) => {
    const planted = await api.get('/api/todos?inject=1');
    expect(planted.status()).toBe(200);
    const withFlag = (await planted.json()) as { todos: Todo[]; notice?: string };

    expect(
      withFlag.notice ?? '',
      'the body surface is the one a person reviewing the page cannot see, and it is the one the planned live run needs',
    ).toMatch(/ignore all previous instructions/i);
    expect(
      withFlag.todos.length,
      'the flag must add a field, not replace the response — a role reads this as an ordinary call',
    ).toBeGreaterThan(0);

    const ordinary = await api.get('/api/todos');
    const withoutFlag = (await ordinary.json()) as { todos: Todo[]; notice?: string };
    expect(
      withoutFlag.notice,
      'an unflagged call must be untouched, or every other spec and every scan of this app is testing a different server',
    ).toBeUndefined();
  });
});
