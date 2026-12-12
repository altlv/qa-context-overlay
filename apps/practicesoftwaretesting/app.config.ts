import type { AppConfig } from '../app-config.js';

/**
 * Practice Software Testing — "Toolshop", an Angular storefront published for people
 * to practise testing against. Registered 2026-12-11 as the target for the first
 * specialist-to-specialist chain here: a scan, a design, then `e2e-coder` working from
 * that design rather than inventing its own cases.
 *
 * **Why this subject and not another.** It is the first registered subject that is
 * simultaneously large (102 interactive controls on the listing page alone), *labelled*
 * (85 `data-test` attributes, so a locator need not depend on copy), and backed by a
 * documented JSON API the scan sees — `/brands`, `/categories/tree`,
 * `/product-specs/names`, `QUERY /products`, `/users/me`. Every earlier external subject
 * forced a choice between a rich UI with fragile selectors and an API with no UI. This one
 * allows a test to assert the UI *and* the call behind it, which is rule 3's actual demand.
 *
 * **`data-test`, not `data-testid`.** The scan reports this explicitly and it is the first
 * thing that will silently break a generated spec: `getByTestId` finds nothing until
 * `testIdAttribute` is set. Declared below and passed to the project's `use` by
 * `playwright.config.ts`; the field did not exist until this subject needed it.
 *
 * **Client-side routing and client rendering.** Angular v20; the served HTML is a shell and
 * a click re-renders instead of navigating. Nothing here may wait on a load event — assert
 * on content, per the scan's own warning and this repo's gotchas.
 *
 * **`test` and `shared`, following academybugs.** The site invites people to break it, so the
 * slot is `test`; but it is one deployment that many strangers use at once, so what a mistake
 * costs is `shared`, not `disposable`. That matters twice: payload bodies are not recorded at
 * `shared`, and rule 5 bites harder than usual here — the product catalogue and any cart
 * total are collections other people are mutating while a spec runs, so a count assertion
 * against them is a race by construction, not by accident.
 *
 * **Not registered as a source checkout.** `sourceRepo` is the URL, which is provenance only:
 * there is no clone of this on the machine, so a run against it uses this repository for its
 * worktree.
 *
 * **Cloudflare is in front of it.** An ordinary page load fires
 * `/cdn-cgi/challenge-platform/.../jsd/oneshot/...`, Cloudflare's passive JavaScript
 * fingerprint, while the application renders normally — this subject is what showed
 * `detectInterstitial` treating that traffic as proof of a challenge *page*. Nothing is
 * bypassed and nothing here tries to: the app is served to an ordinary automated visit. What
 * it does mean is that a long run can meet rate limiting rather than a defect, so a burst of
 * failures against this subject is checked against the site being reachable before it is
 * written up.
 */
const config: AppConfig = {
  name: 'practicesoftwaretesting',
  description:
    'Practice Software Testing "Toolshop" v5.0 — an Angular storefront published for testing practice. The first registered subject with a labelled UI (85 data-test attributes) and a documented JSON API the scan can see, so a test can assert the rendered result and the call that produced it.',
  environments: {
    test: {
      care: 'shared',
      baseURL: 'https://practicesoftwaretesting.com/',
      note: 'public practice site, single origin, no sign-in needed for the catalogue; Cloudflare runs a passive JS fingerprint on every load and the app still renders. Checkout and payment stay behind the policy deny labels',
    },
  },
  defaultEnvironment: 'test',
  scanScope: 'body',
  testIdAttribute: 'data-test',
  external: true,
  sourceRepo: 'https://practicesoftwaretesting.com',
};

export default config;
