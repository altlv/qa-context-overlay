---
report: test-design
target: apps/practicesoftwaretesting (Toolshop listing page — https://practicesoftwaretesting.com/)
date: 2026-12-11
author: test-planner
confidence: medium
findings: []
evidence:
  direct: 20
  inferred: 3
  claimed: 0
not_covered:
  - Checkout, cart and payment — the app.config note says these stay behind the policy deny labels on a `shared` subject; no case here touches them.
  - Account registration / sign-in flows and anything behind auth — the scan was taken signed out and shows no authenticated surface, only the `nav-sign-in` link and the 401 from `/users/me`.
  - Admin / back-office area — no evidence in the scan that one is reachable from this surface.
  - Full accessibility audit (contrast, screen-reader announcement, keyboard tab order) — the scan reports ARIA roles and names, not contrast or focus order; that needs its own exploratory/testability charter.
  - Mobile and responsive viewports — the scan was taken at a single viewport; nothing here says how the 33 category checkboxes or the filter sidebar behave under 400px.
  - "`language-select` (i18n) — the control exists (scan: `getByTestId('language-select')`) but the scan gives no evidence of what switching language actually changes; untested here, flagged as a gap."
  - Direct UI interaction with the price-range slider — the scan's own `aria.widgetsMissedBySelectors` lists two `ngx-slider` roles with no `data-test` and no selector the scanner could harvest; the underlying `between` query parameter is covered at the API level (C6), but the slider itself has no stable locator yet. Flag for testability-reviewer before an e2e case is written against it.
  - "Full security probing (SQLi/XSS beyond the sampled markup probe in C10) — this is someone else's shared production system (care=shared); aggressive probing is out of scope by the same reasoning the app.config gives for not bypassing Cloudflare."
  - Load/performance testing — a public production site with no load-test authorisation.
  - The Cloudflare passive JS challenge itself (`/cdn-cgi/challenge-platform/...`) — documented in app.config as expected traffic, not a defect to assert on. A burst of failures during a run should be checked against site reachability before being written up, per existing guidance; this design does not re-derive that.
  - Exhaustive filter-combination coverage — `npm run ideas` sizes the exhaustive space on this page's ~50 parameters at 2^50; C17 uses pairwise instead and states that choice rather than enumerating the array (that derivation is the coder's, per test-techniques).
not_run: []
unknowns:
  - what: Whether reselecting the sort dropdown's blank option after a real option was chosen clears the sort or is simply ignored.
    why: The scan captured the option list (`""`, `name,asc`, `name,desc`, `price,desc`, `price,asc`, `co2_rating,asc`, `co2_rating,desc`) but not a before/after interaction, and no specification exists for this third-party app.
    settled_by: Running C3 and recording what the UI and the `/products` query param actually do; the design proceeds on the assumption that blank means "no sort" and flags the case as resting on that assumption.
  - what: Whether the 14 category checkboxes and 14 brand checkboxes carrying a `qa-rmxj74xdu`-prefixed accessible name (e.g. "qa-rmxj74xdu qavpfjhjiqqb Sports", "qa-rmxj74xdu qaslceoiqkrz Maggio LLC") are seeded test-data pollution, a deliberate bot-detection decoy, or something else.
    why: No specification exists for this app at all; this is a direct observation from the scan's `aria.widgetsMissedBySelectors`, not something the scan or this design can explain.
    settled_by: Running C8, which cross-checks the DOM checkbox set against the authoritative `GET /categories/tree` and `GET /brands` responses, and handing a confirmed discrepancy to oracle-check / exploratory-tester rather than this design calling it a bug.
  - what: Whether the exact csv shape of `between` (`"price,1,100"`) is the only accepted shape, or whether other separators / an open-ended range (`price,,100`) are also accepted.
    why: The scan captured exactly one example call with one shape; there is no documented API contract.
    settled_by: C6's boundary cases, run against the live endpoint.
commit: 0a17d59
cases:
  - id: C1
    level: e2e
    technique: state-based assertion (UI + network)
    summary: Checking one category checkbox filters the rendered product grid, and the `QUERY /products` call captured in the same action carries that category's id — assert the call, not only the render.
  - id: C2
    level: e2e
    technique: selection coverage (none / some / all)
    heuristic: selection-none-some-all
    summary: Selecting none, exactly one, several, and all category checkboxes each produce a result set whose membership matches what the corresponding `/products` call returns for that filter set.
  - id: C3
    level: e2e
    technique: equivalence partitioning over a fixed option list
    heuristic: partition-options
    summary: Each of the 7 `sort` options (6 real orders plus the blank default) changes the rendered order and the `sort`-equivalent value sent to `/products`; reselecting blank after a real choice is checked against the stated assumption (see `unknowns`).
  - id: C4
    level: e2e
    technique: boundary value analysis + state transition (0/1-switch)
    summary: "Pagination boundaries: Next from page 1 reaches page 2; repeated Next reaches page 6 (the last, per the scan's 6 page links) and is then disabled or absent; Previous is disabled or absent on page 1. The scan already flags the page-1 Previous button as `unreachable` (`covered by <li>`, high severity) — this case turns that into a concrete, re-runnable regression check rather than a one-off scan finding."
  - id: C5
    level: e2e
    technique: sneak-path / invalid state transition
    summary: Requesting an out-of-range page directly (0, negative, one past the last page) does not crash the SPA and shows a defined state (clamped to a valid page, or an explicit empty state) rather than a blank or broken render.
  - id: C6
    level: api
    technique: boundary value analysis
    summary: '`QUERY /products` with `between=price,<min>,<max>`: swapped order (min > max), min == max, a non-numeric part, and a missing third part each return a 200 with a sane (possibly empty) result or a 4xx naming the problem — never a 5xx.'
  - id: C7
    level: api
    technique: equivalence partitioning + minimum negative set
    heuristic: negative-set
    summary: '`is_rental` as `"true"`, `"false"`, an invalid string, and omitted each either filter correctly or are ignored — never a 500.'
  - id: C8
    level: e2e
    technique: internal-consistency oracle (cross-source comparison)
    summary: "Cross-check the rendered category and brand checkbox sets against the authoritative `GET /categories/tree` and `GET /brands` responses captured in the same run. Direct scan evidence: the sidebar carries 33 `category_id` checkboxes (19 with a recognisable name — Hand Tools, Hammer, Wrench, etc. — and 14 whose accessible name is prefixed `qa-rmxj74xdu` followed by generic retail categories like Sports, Baby, Movies, Clothing that do not belong to a tool shop) and 16 `brand_id` checkboxes (2 recognisable — ForgeFlex Tools, MightyCraft Hardware — and 14 similarly `qa-rmxj74xdu`-prefixed fake company names). This case makes that count/name discrepancy observable and reportable; it does not itself conclude it is a defect — that judgement is oracle-check / exploratory-tester's, and the discrepancy is listed under `unknowns` above."
  - id: C9
    level: e2e
    technique: repeat-transition (1-switch) sampled across a group
    heuristic: repeat-transition
    summary: 'One category checkbox, one brand checkbox, and the eco-friendly checkbox each flip `checked` on press 1, 2 and 3, not only the first. Sampled from the 50 checkboxes the scan reports, per "one idea, many values" — 50 near-identical per-checkbox cases would not add coverage, only volume.'
  - id: C10
    level: e2e
    technique: boundary/probe values on a text field, sampled
    heuristic: partition-text
    summary: "The search field (`search-query`, no declared `maxLength` or `pattern`) accepts and safely renders empty, whitespace-only, a normal term, an accented/unicode term, and a markup string (`<script>alert(1)</script>`) as literal text, never executed. Sampled from the full probe set because this field's injection risk is assessed MEDIUM, not HIGH, on a modern Angular app that escapes interpolated text by default — the full set in test-techniques is for fields crossing a trust boundary with unknown framework behaviour."
  - id: C11
    level: api
    technique: boundary / auth-boundary check
    summary: '`GET /users/me` returns 401 with `{ message: "Unauthorized" }` while signed out — confirms the catalogue is fully browsable with no session, and that the boundary is a clean 401 rather than a redirect, a 403, or a 500.'
  - id: C12
    level: e2e
    technique: decision table (selector-scoping as a precondition)
    summary: "The scan reports `compare-btn` as non-unique at high severity — 9 matches, one per product card, `getByTestId('compare-btn')` on its own is a strict-mode violation waiting to happen. This case fixes the scoping (locate within one product card's container first) and checks that acting on Compare inside one card affects only that card, not a sibling — converting the scan's testability finding into a concrete case rather than leaving every later spec to rediscover it."
  - id: C13
    level: e2e
    technique: alternative oracle for unobservable state
    summary: 'The chat toggle (`chat-toggle`) and "Show live shop activity" toggle (`live-activity-toggle`) expose no `aria-pressed`/`aria-expanded`/equivalent (scan: `no-observable-state`, medium severity, confirmed independently by `npm run ideas`''s "2 toggle(s) expose no state" line). This case asserts the state change through the chat panel''s presence/visibility in the DOM instead of an ARIA attribute that does not exist.'
  - id: C14
    level: api
    technique: schema/contract snapshot
    summary: '`GET /brands` (`id`/`name`/`slug`, all non-nullable per the scan) and `GET /product-specs/names` (`name`/`values[]` non-nullable, `unit` nullable) match the shape the scan captured, including the nullability of `unit`.'
  - id: C15
    level: e2e
    technique: double-submit
    heuristic: double-submit
    summary: Clicking the search submit button twice in quick succession produces exactly one `/products` query in the network capture and one stable rendered result, not a flicker between two different pages.
  - id: C16
    level: e2e
    technique: back-after-submit
    heuristic: back-after-submit
    summary: Submit a search, navigate back, then forward — the rendered grid and the URL/query state stay in agreement; a client-routed SPA is exactly where a back button can desync the two without a full navigation to catch it.
  - id: C17
    level: e2e
    technique: pairwise
    heuristic: pairwise-sizing
    summary: "A sort value, a category, a search term and the eco-friendly toggle combine in `/products` in a way exhaustive testing cannot afford (`npm run ideas` sizes this page's ~50 parameters' exhaustive space at 2^50). Pairwise is used instead; the concrete value table (sort × 3 sampled categories × 3 search terms × on/off) is the coder's to derive, not this design's."
  - id: C18
    level: e2e
    technique: smoke / structural
    summary: Each primary navigation control (Home, Categories, Contact, Sign in, the header logo link) reaches a distinct, correctly-titled destination.
  - id: C19
    level: api
    technique: minimum negative set
    heuristic: negative-set
    summary: "`QUERY /products` with an unrecognised extra parameter alongside valid ones (`between`, `is_rental`, `page`) is ignored or cleanly rejected, never a 500 — the unknown-field half of the negative set `npm run ideas` names for this page's writes, applied to its one documented read contract instead."
  - id: C20
    level: e2e
    technique: undeclared-boundary probe
    summary: "The search field has no declared `maxLength`. A very long input (1000+ characters) is checked against graceful degradation — no hang, no silent truncation with no visible cue — per test-techniques' rule for a field with no stated bound: equivalence classes first, then error guessing."
---

## Summary

This is the first Playwright suite designed for `practicesoftwaretesting` (Toolshop), built
entirely from the archived scan at `apps/practicesoftwaretesting/scans/toolshop.json` — no
specification exists for this third-party app, so every case below traces to a scan
observation, not an assumed intent (`requirements-sufficiency` step 5: oracle inventory, since
no written requirement exists to check against).

**One correction to the brief this design was given.** The brief described "18 category
checkboxes"; the scan's own counts, queried directly from the saved JSON (`scan.interactive`
filtered on `constraints.name === 'category_id'`), show **33** category checkboxes and **16**
brand checkboxes, not matching that figure. Decomposing further explains the gap and produces
the design's most interesting case: 19 category checkboxes carry a recognisable name (Hand
Tools, Hammer, Wrench, Pliers, …) and 14 more carry an accessible name prefixed
`qa-rmxj74xdu` followed by a generic retail category that does not belong to a tool shop
("qa-rmxj74xdu qavpfjhjiqqb Sports", "… Baby", "… Movies", "… Clothing"); the brand list splits
2 recognisable (ForgeFlex Tools, MightyCraft Hardware) plus 14 similarly prefixed fake company
names ("qa-rmxj74xdu qaslceoiqkrz Maggio LLC", …). This is reported as C8 and as an open
`unknown`, not asserted as a bug — deciding whether it is seeded test-data pollution, a
bot-detection decoy, or something else is oracle-check / exploratory-tester's job, not this
design's. It is, however, exactly the kind of internal-consistency check this subject was
registered to let a test run: "assert the UI and the call behind it" (app.config's own words),
cross-checking the rendered checkboxes against `GET /categories/tree` and `GET /brands`.

**Risk ranking, in brief, each tied to a scan observation:**

| Risk                                                                      | Impact | Likelihood                                         | Score                                           | Level(s) | Cases        |
| ------------------------------------------------------------------------- | ------ | -------------------------------------------------- | ----------------------------------------------- | -------- | ------------ |
| Category/brand filter correctness (checkbox → query → render)             | 3      | 2                                                  | 6 HIGH                                          | e2e      | C1, C2, C9   |
| Checkbox-list data integrity (`qa-rmxj74xdu` entries)                     | 2      | 3 (already observed)                               | 6 HIGH                                          | e2e      | C8           |
| Ambiguous `compare-btn` selector                                          | 2      | 3 (already observed)                               | 6 HIGH                                          | e2e      | C12          |
| Pagination-prev covered by `<li>`                                         | 2      | 3 (already observed)                               | 6 HIGH                                          | e2e      | C4           |
| Sort option coverage + default behaviour                                  | 2      | 2                                                  | 4 MEDIUM                                        | e2e      | C3           |
| `/products` query-param contract (`between`, `is_rental`, unknown params) | 2      | 2                                                  | 4 MEDIUM                                        | api      | C6, C7, C19  |
| Search field safety/robustness                                            | 3      | 1 (no evidence yet; Angular escapes by default)    | 3 MEDIUM                                        | e2e      | C10, C20     |
| Toggle state with no ARIA exposure (chat, live-activity)                  | 1      | 3 (already observed)                               | 3 MEDIUM                                        | e2e      | C13          |
| `/users/me` auth boundary                                                 | 1      | 1                                                  | 2 LOW                                           | api      | C11          |
| `/brands`, `/product-specs/names` schema stability                        | 1      | 1                                                  | 2 LOW                                           | api      | C14          |
| Out-of-range page / search-submission sequencing                          | 2      | 1                                                  | 2 LOW                                           | e2e      | C5, C15, C16 |
| Nav shell reachability                                                    | 1      | 1                                                  | 2 LOW                                           | e2e      | C18          |
| Combinatorial filter interaction                                          | 2      | 1 (large space, no evidence of a specific failure) | 2 LOW, handled via pairwise rather than dropped | e2e      | C17          |

No HIGH risk is left without a level: the two testability findings the scan already flagged at
high severity (`compare-btn` ambiguity, pagination-prev unreachable) are not re-left as scan
notes — each has a case that will fail if the condition regresses or is fixed without the test
being updated to reflect it.

**Level allocation reasoning.** This is an external, third-party SPA (`external: true`, no
local source, no local process) — there is no unit or integration level to push risk down to;
everything lives at api or e2e, per the default-level table for "business rule, contract" (api)
and "user workflow, multi-step" (e2e). Six cases (C6, C7, C11, C14, C19, and the API half of
C8's cross-check) are pushed to api because the risk is the HTTP contract itself and does not
need a browser; the rest need the rendered DOM, the client-side router, or both.

**Technique note on the checkbox volume.** `npm run ideas` generated one `repeat-transition`
idea per checkbox — 49 near-identical entries for 50 checkboxes. C9 samples three
(one category, one brand, the eco-friendly singleton) rather than naming all 50, per
test-techniques' "one idea, many values": the failure mode (a control that accepts one press
and ignores the rest) does not get more convincing with a 50th repetition of the same probe.

## Not covered

See the frontmatter list. The two most consequential omissions: the price-range slider has no
selector the scan could harvest (`aria.widgetsMissedBySelectors` lists two unlabelled
`ngx-slider` roles), so UI-level coverage of it is deferred to testability-reviewer rather than
written against a locator that does not exist yet; and checkout/payment stay out of scope by
the app.config's own policy note, which this design does not relitigate.

## Next

1. Hand this design to `e2e-coder` for C1–C5, C8–C10, C12–C13, C15–C18, C20 and to `api-coder`
   for C6–C7, C11, C14, C19 (C8 has halves at both levels — the coder assigned the DOM side
   needs the API side's response to compare against, so sequence it after or alongside).
2. Before either coder starts, flag the price-slider selector gap and the two no-observable-state
   toggles (C13) to `testability-reviewer` — a `data-test` on the slider and an `aria-expanded`
   on the two toggles would remove the need for the workaround oracle in C13 and open direct
   coverage of the slider.
3. Whatever C8 finds (the `qa-rmxj74xdu` checkboxes reconciling or not against
   `/categories/tree` and `/brands`) belongs to `oracle-check`/`exploratory-tester`, not to this
   design — route the result there rather than letting a coder decide unilaterally that it is or
   is not a bug.
