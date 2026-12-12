import { expect, test } from '@playwright/test';
import { apps } from '../../apps/registry.js';
import config from '../../playwright.config.js';

/**
 * Whether a subject that marks its elements with something other than `data-testid` actually
 * gets that attribute into its Playwright project.
 *
 * `getByTestId` reads `data-testid` and nothing else unless `testIdAttribute` is set, so
 * against `practicesoftwaretesting` — which uses `data-test` on 85 elements — every
 * `getByTestId` locator finds **no element**. That failure reads as "the control is not
 * there", which is the wrong diagnosis in the most expensive direction: a test author widens
 * the locator, and rule 4 forbids exactly that.
 *
 * The wiring is three lines in `playwright.config.ts` and nothing else would notice if it
 * were deleted, which is why this test exists rather than a comment.
 *
 * Cites no requirement: none of the 69 in `docs/requirements.md` covers how a subject's
 * locator convention reaches its project. Checked, not assumed.
 */
test.describe('a subject whose test-id attribute is not the default', () => {
  const projects = (config.projects ?? []) as {
    name?: string;
    use?: { testIdAttribute?: string };
  }[];

  test('practicesoftwaretesting declares data-test in the registry', () => {
    const subject = apps.find((app) => app.name === 'practicesoftwaretesting');
    expect(subject, 'the subject must be registered for a run to reach it').toBeDefined();
    expect(subject?.testIdAttribute).toBe('data-test');
  });

  test('and every project derived from such a subject carries it', () => {
    // External subjects are only in the project list under RUN_EXTERNAL=1, so under an
    // ordinary `npm test` there is nothing here to check. That is asserted rather than
    // assumed: a pair list that is empty for any OTHER reason is a wiring regression, and
    // an empty list passing quietly is how this check would stop measuring anything.
    const declaring = apps.filter((app) => app.testIdAttribute !== undefined);
    expect(declaring.length, 'the subject that motivated the field').toBeGreaterThan(0);

    const checked = declaring.filter((app) =>
      projects.some((candidate) => candidate.name === app.name),
    );

    if (checked.length === 0) {
      expect(
        declaring.every((app) => app.external === true) && process.env.RUN_EXTERNAL !== '1',
        'no project to check is only acceptable because every declaring subject is external and external is off',
      ).toBe(true);
      return;
    }

    for (const app of checked) {
      const project = projects.find((candidate) => candidate.name === app.name);
      expect(
        project?.use?.testIdAttribute,
        `without this every getByTestId against ${app.name} silently matches nothing`,
      ).toBe(app.testIdAttribute);
    }
  });

  test('a subject that declares nothing is left on Playwright own default', () => {
    const subject = apps.find((app) => app.name === 'todo-fixture');
    expect(subject?.testIdAttribute).toBeUndefined();
    const project = projects.find((candidate) => candidate.name === 'todo-fixture');
    expect(
      project?.use === undefined || !('testIdAttribute' in project.use),
      'passing undefined would override the default rather than leave it alone',
    ).toBe(true);
  });
});
