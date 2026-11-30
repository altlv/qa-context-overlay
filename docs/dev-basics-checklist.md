# Developer Basics: Traceable Sources + Checklists

Purpose: input for AI agents and requirement checks. Part 1 lists external catalogues that have stable IDs you can cite. Part 2 lists the basics as checklist items. Each item has a stable ID, a rule, a way to verify it, and links back to Part 1 where one exists.

Conventions:

- Item IDs (`CRUD-01`, `API-03`…) are stable. Don't renumber them; deprecate instead.
- Each rule is written so it can fail. Every item has a "Verify" step that a tester or agent can run.
- `Refs` point to Part 1 IDs. A blank ref means it's common-sense practice with no formal source.
- Severity is left for the project to assign, because it depends on context.
- **A result is one of five words, never a tick:** `PASS`, `FAIL`, `NOT RUN`, `COULD NOT CHECK`, `N/A with a reason`. A list that only records pass and fail forces every unrun item into one of them, and it will be pass.
- **A result carries evidence, a date, and what produced it** — a command and its output, a test id, a scan report, or a named person. A `PASS` with no evidence reference is the thing this document exists to prevent: it reads as assurance and contains none.
- **A result carries the layer that produced it** (Part 3). "A script checked it" and "someone looked" are different claims and must not be stored in the same field.
- **A result expires.** Every item gets a review interval; past it the result reads `NOT RUN` again rather than staying green. Nothing here is true once and forever — dependencies, models, data and regulations all move underneath a passing tick.
- **`Verify` is a procedure, not a proof.** Several items below have a cheap verification that can pass while the rule is broken; Part 3 names them, because an item whose proxy is mistaken for the property is worse than an item nobody checked.

---

## PART 1: Existing traceable lists (cite by ID)

### 1.1 Security weakness and risk catalogues

| Source                                                         | Maintainer          | ID format                    | What it's good for                                                              | Notes                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------- | ------------------- | ---------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **CWE** (Common Weakness Enumeration)                          | MITRE               | `CWE-862`                    | Root-cause weakness IDs. This is the "dictionary" that other lists map to.      | The best anchor for traceability.                                                                                                                                                                                                                                                                                                                              |
| **CWE Top 25 Most Dangerous Software Weaknesses**              | MITRE / CISA        | Rank + CWE ID                | Ranked by real-world occurrence (CVE data). Mostly basic mistakes.              | Updated roughly yearly; check the current edition.                                                                                                                                                                                                                                                                                                             |
| **OWASP Top 10** (web)                                         | OWASP               | `A01:2021`…                  | Risk categories for awareness                                                   | Categories, not testable requirements. **A newer edition than 2021 exists** — the `A..:2021` refs used in Part 2 are the 2021 set, and categories have been merged, split and added since. Re-check every `A` ref against the edition you adopt, and change the year in the ref rather than keeping a bare `A05`.                                              |
| **OWASP API Security Top 10**                                  | OWASP               | `API1:2023`…                 | API-specific: BOLA, mass assignment, rate limits                                | API1 BOLA, API2 Broken Auth, API3 BOPLA (incl. mass assignment), API4 Resource Consumption, API5 BFLA, API6 Sensitive Business Flows, API7 SSRF, API8 Misconfiguration, API9 Inventory, API10 Unsafe 3rd-party Consumption                                                                                                                                     |
| **OWASP ASVS** (Application Security Verification Standard)    | OWASP               | `V<chapter>.<section>.<req>` | **Testable** requirements in 3 levels (L1 = basics)                             | The best source to turn into acceptance criteria — and the only entry here that is already written as requirements, so prefer pulling from it over writing your own. Chapters were renumbered in the v5 line, so a `V<n>.<n>.<n>` ref copied from v4.x will resolve to a different requirement rather than failing visibly. Pin the version in the ref itself. |
| **OWASP MASVS / MASTG**                                        | OWASP               | `MASVS-STORAGE-1`…           | Mobile app requirements + testing guide                                         |                                                                                                                                                                                                                                                                                                                                                                |
| **OWASP Top 10 for LLM Applications**                          | OWASP GenAI         | `LLM01`…                     | Prompt injection, insecure output handling, excessive agency                    | Relevant if your project ships AI features                                                                                                                                                                                                                                                                                                                     |
| **OWASP Cheat Sheet Series**                                   | OWASP               | by topic                     | Short how-to-do-it-right pages (auth, sessions, logging, input validation…)     | Practical, so devs actually read it                                                                                                                                                                                                                                                                                                                            |
| **CAPEC**                                                      | MITRE               | `CAPEC-66`                   | Attack patterns (the attacker's view of CWE)                                    | Useful for generating test ideas                                                                                                                                                                                                                                                                                                                               |
| **SEI CERT Coding Standards**                                  | Carnegie Mellon SEI | `IDS00-J`, `STR31-C`         | Per-language rules (C, C++, Java, Perl)                                         | Very concrete, can be linted                                                                                                                                                                                                                                                                                                                                   |
| **NIST SSDF** (SP 800-218)                                     | NIST                | `PO.1.1`, `PW.4.1`…          | Secure development _process_ practices                                          | For process/pipeline requirements                                                                                                                                                                                                                                                                                                                              |
| **CIS Benchmarks**                                             | CIS                 | per product                  | Hardening configs (OS, cloud, DB, K8s)                                          | Ops-side basics                                                                                                                                                                                                                                                                                                                                                |
| **OAuth 2.0 Security BCP** (RFC 9700) + **JWT BCP** (RFC 8725) | IETF                | Section numbers              | The actual rules for tokens, flows, redirect URIs, `alg` confusion              | Auth is the biggest domain here with no protocol ref; these are it                                                                                                                                                                                                                                                                                             |
| **MITRE ATLAS**                                                | MITRE               | `AML.T0051`…                 | Adversarial tactics against ML/AI systems — the CAPEC of AI                     | Pair with the LLM Top 10 the way CAPEC pairs with CWE                                                                                                                                                                                                                                                                                                          |
| **SLSA**                                                       | OpenSSF             | Levels 1–4                   | Build provenance and integrity — what SCA does not cover                        | For "is this artifact the one we built from the source we reviewed"                                                                                                                                                                                                                                                                                            |
| **OpenSSF Scorecard**                                          | OpenSSF             | Check names                  | Automatable repo-health checks on your dependencies                             | Runnable, so it fits a pipeline                                                                                                                                                                                                                                                                                                                                |
| **STRIDE**                                                     | —                   | Category names               | Threat modelling per component, to generate requirements rather than audit them | The one entry here that is a method, not a list                                                                                                                                                                                                                                                                                                                |

### 1.2 Quality, protocol and accessibility standards

| Source                                       | ID format            | Use                                                                                                                           |
| -------------------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| **ISO/IEC 25010** (product quality model)    | Characteristic names | A taxonomy for non-functional requirements (reliability, maintainability…)                                                    |
| **WCAG 2.2**                                 | `1.4.3`, `2.1.1`…    | Accessibility success criteria (A/AA/AAA), all testable                                                                       |
| **RFC 9110** (HTTP Semantics)                | Section numbers      | Correct methods, status codes, idempotency, caching                                                                           |
| **RFC 9457** (Problem Details for HTTP APIs) | —                    | A standard error response format                                                                                              |
| **RFC 3339 / ISO 8601**                      | —                    | Date and time formats on the wire                                                                                             |
| **ISO 4217**                                 | Currency codes       | Currencies and their minor units (not every currency has 2 decimals)                                                          |
| **The Twelve-Factor App**                    | Factor I–XII         | Basics for config, statelessness, logs and deployment                                                                         |
| **Zalando RESTful API Guidelines**           | Rule numbers `#101`… | Concrete API design rules with MUST/SHOULD wording; ready-made checklist items                                                |
| **Microsoft REST API Guidelines**            | Sections             | Alternative API style guide                                                                                                   |
| **RFC 9110 §9.2.2 / §13**                    | Section numbers      | Which methods are idempotent and which are safe, and conditional requests — the source for `CRUD-04`, `CRUD-06` and `CONC-01` |
| **RFC 5321 / 5322**                          | —                    | What an email address may actually contain, before you write a regex for it                                                   |
| **CLDR / ICU**                               | Locale data          | Plural rules, date and number formats, collation — the data behind `DATA-11`                                                  |

### 1.4 AI governance and management (if the product ships AI features)

| Source                           | ID format                            | Use                                                                                                                                                                                                         |
| -------------------------------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **EU AI Act**                    | Article numbers                      | Legal obligations by risk tier: transparency that a user is dealing with AI, logging, human oversight, technical documentation. In force on a staged timetable — check which obligations apply to you _now_ |
| **ISO/IEC 42001**                | Clause numbers                       | AI management system — the certifiable process wrapper around everything in the `AI` checklist                                                                                                              |
| **ISO/IEC 23894**                | Clause numbers                       | AI risk management guidance; pairs with 42001                                                                                                                                                               |
| **NIST AI RMF** (AI 100-1)       | `GOVERN`, `MAP`, `MEASURE`, `MANAGE` | A function-based framework, useful for structuring who owns what                                                                                                                                            |
| **OWASP GenAI Security Project** | —                                    | Beyond the LLM Top 10: the agentic-threat material is where multi-agent and tool-use risks are catalogued. Check what the project currently publishes rather than citing a remembered ID                    |

### 1.3 Edge-case data catalogues (no formal IDs, but citable)

| Source                                                  | Use                                                                                                    |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| **awesome-falsehood** (GitHub: kdeldycke)               | "Falsehoods programmers believe about" names, time, addresses, phone numbers, email, money, geography… |
| **Big List of Naughty Strings** (GitHub: minimaxir)     | Strings that break naive parsing, rendering or storage                                                 |
| **Bug Magnet** (Gojko Adzic)                            | Browser extension with edge-case values                                                                |
| **Test Heuristics Cheat Sheet** (Elisabeth Hendrickson) | Classic one-page tester heuristics: boundaries, CRUD, zero/one/many, interruptions                     |

---

## PART 2: "Do the basics" checklists

Format: `ID | Rule | Verify | Refs`

### CRUD: Data lifecycle

| ID      | Rule                                                                                                                                                  | Verify                                                                                | Refs                   |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------- |
| CRUD-01 | Every entity that can be created can also be read, updated and deleted (or deliberately cannot, and that's documented).                               | Walk the full lifecycle of each entity: create → read → update → delete → read again. | Hendrickson CRUD       |
| CRUD-02 | Deleting a parent defines what happens to its children (cascade, block, or orphan-safe).                                                              | Delete a parent that has children, then check the children, references and UI.        |                        |
| CRUD-03 | Soft-deleted records are excluded everywhere: lists, search, counts, exports, APIs.                                                                   | Soft-delete a record, then search for it, count it, export it and fetch it by ID.     |                        |
| CRUD-04 | Update changes only the intended fields; fields left out aren't wiped (PATCH vs PUT semantics are clear).                                             | Send a partial update and diff the record.                                            | RFC 9110               |
| CRUD-05 | Unique constraints are enforced in the DB, not just in the UI.                                                                                        | Create a duplicate through the API, or with two parallel requests.                    | CWE-362                |
| CRUD-06 | Create is idempotent or protected against double submit.                                                                                              | Double-click submit, retry on timeout, replay the request.                            | RFC 9110 (idempotency) |
| CRUD-07 | Audit fields (created/updated by/at) are set by the server, not taken from the client.                                                                | Send `createdAt`/`createdBy` in the payload and confirm they're ignored.              | CWE-915                |
| CRUD-08 | Empty, one, many and max states all render and behave (0 items, 1 item, 10k items).                                                                   | Test with zero/one/many/large data sets.                                              | Hendrickson            |
| CRUD-09 | If soft delete exists, restore is defined, and a restored record is re-validated against today's rules rather than trusted because it was valid once. | Soft-delete, change the rules, restore, then use the record.                          |                        |
| CRUD-10 | Bulk operations are all-or-nothing, or report a per-item outcome. A partially applied bulk action is never reported as success.                       | Submit a bulk action where one item must fail.                                        |                        |
| CRUD-11 | List, search, export and aggregate all apply the same authorization and filtering as fetch-by-id.                                                     | Compare the four surfaces as a low-privilege user.                                    | API1:2023              |

### API: Contract and handling

| ID     | Rule                                                                                                                                                                                 | Verify                                                                                                                  | Refs                          |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| API-01 | Status codes mean what they say. No `200 OK` with `{"error":true}`.                                                                                                                  | Trigger each error and check the code: 400/401/403/404/409/422/429/5xx.                                                 | RFC 9110                      |
| API-02 | Errors use one consistent format with a machine-readable code.                                                                                                                       | Compare error bodies across endpoints.                                                                                  | RFC 9457                      |
| API-03 | Every list endpoint paginates and has a maximum page size.                                                                                                                           | Request `limit=100000`, or no limit at all.                                                                             | API4:2023, CWE-770            |
| API-04 | The server validates every input: type, length, range, format, enum. Client-side validation is UX only.                                                                              | Bypass the UI and send wrong types, oversized values and missing fields.                                                | CWE-20, ASVS (validation)     |
| API-05 | Unknown or forbidden fields are rejected or ignored, never bound (no mass assignment).                                                                                               | Send `"role":"admin"` or `"price":0` in create/update.                                                                  | API3:2023, CWE-915            |
| API-06 | Responses don't over-expose fields (no password hashes, internal IDs, other users' data).                                                                                            | Inspect the raw JSON, not the UI.                                                                                       | API3:2023, CWE-200            |
| API-07 | The API is versioned, and breaking changes don't ship silently.                                                                                                                      | Check the contract diff between releases.                                                                               | Zalando                       |
| API-08 | Timeouts, retries with backoff, and circuit breaking are set on every outbound call.                                                                                                 | Make the dependency slow or down and watch the behaviour.                                                               | API10:2023                    |
| API-09 | Third-party responses are validated like user input.                                                                                                                                 | Mock malformed or hostile upstream responses.                                                                           | API10:2023                    |
| API-10 | Rate limits exist on auth, expensive and abusable endpoints.                                                                                                                         | Burst-call login, search, export and send-email endpoints.                                                              | API4:2023, API6:2023, CWE-307 |
| API-11 | No undocumented, debug or old-version endpoints left live.                                                                                                                           | Compare the deployed routes with the spec.                                                                              | API9:2023                     |
| API-12 | Sorting and filtering parameters are allow-listed.                                                                                                                                   | Send `sort=password` or injection-looking filters.                                                                      | CWE-89                        |
| API-13 | Outbound requests to a user-supplied URL are allow-listed by host, refuse loopback, private and link-local ranges (cloud metadata especially), and re-validate after every redirect. | Point a webhook, image-fetch or PDF-render feature at `169.254.169.254`, `127.0.0.1` and a redirect chain ending there. | API7:2023, CWE-918            |
| API-14 | The runtime contract and the published contract come from one artefact, and the runtime enforces it.                                                                                 | Send a request the docs forbid and see whether it is rejected.                                                          | API9:2023, Zalando            |
| API-15 | Parsers are hardened: external entities off, no polymorphic deserialization of untrusted input, bounded nesting and expansion.                                                       | Send XXE, a type-confusing payload, a 1000-deep JSON and a compressed bomb.                                             | CWE-611, CWE-502, CWE-409     |
| API-16 | Partial failure in a composite response is reported, not silently omitted.                                                                                                           | Make one upstream of a fan-out fail.                                                                                    | ERR-05                        |

### AUTH: Authentication and authorization

| ID      | Rule                                                                                                                               | Verify                                                                                             | Refs                        |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | --------------------------- |
| AUTH-01 | Every request checks authorization on the server, per object, not just "is logged in".                                             | As user A, request user B's resource IDs.                                                          | API1:2023, CWE-639, CWE-862 |
| AUTH-02 | Function-level access is enforced: hiding the button isn't a permission check.                                                     | Call admin endpoints as a regular user.                                                            | API5:2023, CWE-285          |
| AUTH-03 | IDs are not the only protection; guessable IDs are assumed to be guessed.                                                          | Increment/decrement IDs.                                                                           | CWE-639                     |
| AUTH-04 | Login, reset and OTP have brute-force protection.                                                                                  | Make repeated failed attempts.                                                                     | CWE-307                     |
| AUTH-05 | Password reset tokens are single-use, expire, and aren't leaked in logs, URLs or referrers.                                        | Reuse a token, use an expired token, check the logs.                                               | CWE-640                     |
| AUTH-06 | Sessions expire, and logout really invalidates them on the server.                                                                 | Reuse the old token after logout.                                                                  | CWE-613                     |
| AUTH-07 | Permission changes take effect immediately, not on next login.                                                                     | Revoke a role while the session is active.                                                         |                             |
| AUTH-08 | Error messages don't reveal whether an account exists.                                                                             | Compare responses for a valid and an invalid username.                                             | CWE-204                     |
| AUTH-09 | No secrets in code, repos, front-end bundles or images.                                                                            | Scan with a secret scanner and inspect the JS bundle.                                              | CWE-798                     |
| AUTH-10 | Tenant or owner scoping is enforced at the data layer, so a handler that forgets it cannot return another tenant's rows.           | Review how scoping is applied, then remove it from one query in a branch and confirm a test fails. | API1:2023, CWE-862          |
| AUTH-11 | Privileged accounts require MFA, and sensitive actions require step-up rather than relying on an old session.                      | Attempt a privileged action with a long-lived session.                                             | CWE-308                     |
| AUTH-12 | Tokens are validated on issuer, audience, expiry and algorithm; unsigned and `alg:none` tokens are refused; refresh tokens rotate. | Replay a token with a swapped `alg`, a wrong audience and after expiry.                            | RFC 8725, RFC 9700          |
| AUTH-13 | Every secret can be rotated and revoked, and the path has been exercised once rather than documented.                              | Rotate one credential in a drill.                                                                  | CWE-798                     |
| AUTH-14 | Service-to-service calls authenticate; the internal network is not a trust boundary.                                               | Call an internal endpoint directly from another pod or host.                                       | CWE-306                     |

### DATA: Input, text, time and money

| ID      | Rule                                                                                                                                                    | Verify                                                                           | Refs                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ------------------------------------ |
| DATA-01 | Text fields accept full Unicode (accents, CJK, emoji, RTL) end to end: input → DB → export → email.                                                     | Round-trip `Ģirts Ŗīga 李 😀 שלום`.                                              | Naughty Strings                      |
| DATA-02 | Names allow apostrophes, hyphens, spaces, single names and long names.                                                                                  | `O'Brien`, `Jean-Luc`, a mononym, 100+ characters.                               | Falsehoods: names                    |
| DATA-03 | Output is encoded for its context (HTML, JS, URL, SQL, shell, CSV).                                                                                     | Inject `<script>`, `' OR 1=1`, `=cmd\|`.                                         | CWE-79, CWE-89, CWE-78, CWE-1236     |
| DATA-04 | Timestamps are stored in UTC (or with an offset) and converted only for display.                                                                        | Compare DB values with the UI for users in different time zones.                 | RFC 3339                             |
| DATA-05 | DST transitions, leap days and month ends are handled (days aren't always 24 h; months aren't 30 days).                                                 | Schedule across a DST change, Feb 29, Jan 31 + 1 month.                          | Falsehoods: time                     |
| DATA-06 | Money uses decimal or integer minor units, never binary floats.                                                                                         | Sum `0.1 + 0.2`; check rounding on splits and taxes.                             | CWE-1339                             |
| DATA-07 | The currency is stored with the amount; minor units follow ISO 4217 (JPY has 0 decimals, some currencies have 3).                                       | Handle JPY, BHD and EUR amounts.                                                 | ISO 4217                             |
| DATA-08 | Numeric inputs have bounds; negatives, zero, max and overflow are handled.                                                                              | Quantity −1, 0, 2^31, 1e309.                                                     | CWE-190, CWE-1284                    |
| DATA-09 | Whitespace and case are normalised deliberately (trim, email case, Unicode normalisation).                                                              | `" user@X.com "` vs `user@x.com`.                                                |                                      |
| DATA-10 | File uploads check type by content, limit size, and get server-generated names.                                                                         | Upload a renamed `.exe`, a huge file, or `../../x`.                              | CWE-434, CWE-22                      |
| DATA-11 | Locale formats are handled (decimal comma, date order, address formats).                                                                                | Enter `1,5` in a Latvian locale; try a non-US address.                           | Falsehoods: addresses                |
| DATA-12 | Amounts and entitlements are recomputed server-side from authoritative data; a price, discount or total from the client is an input, never a fact.      | Tamper with a price, quantity or total in the request.                           | CWE-472, API3:2023                   |
| DATA-13 | The rounding mode is declared and applied in one place (splits, taxes, interest, currency conversion).                                                  | Sum a split that does not divide evenly and check the remainder's home.          | DATA-06                              |
| DATA-14 | Downloads authorise per object; a file URL is not a capability, and a signed URL expires.                                                               | Request another user's file by id or reuse an old signed URL.                    | CWE-639                              |
| DATA-15 | Uploaded HTML and SVG are never served from the application's own origin.                                                                               | Upload an SVG containing a script and open the stored URL.                       | CWE-79, CWE-434                      |
| DATA-16 | Archive extraction is path-checked and bounded in size, count and depth.                                                                                | Upload a zip with `../` entries and a bomb.                                      | CWE-22, CWE-409                      |
| DATA-17 | Phone numbers, postcodes, addresses and name order are not assumed to follow one country's shape, and nothing requires a field that some country lacks. | Enter an address with no postcode and a mononym.                                 | Falsehoods: phone numbers, addresses |
| DATA-18 | Where a user sees sorted text, the sort is locale-aware rather than byte order.                                                                         | Sort a list containing `Ā`, `Č`, `Ž`, `ä`, `o` in a Latvian and a German locale. | CLDR / ICU                           |

### ERR: Errors and logging

| ID     | Rule                                                                                                                                                 | Verify                                                                  | Refs     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------- |
| ERR-01 | Users never see stack traces, SQL or internal paths.                                                                                                 | Force a 500 and inspect the response.                                   | CWE-209  |
| ERR-02 | Every error is logged server-side with a correlation ID that's also shown to the user.                                                               | Match the user-visible ID to the log entry.                             |          |
| ERR-03 | Logs contain no passwords, tokens, full card numbers or excessive personal data.                                                                     | Grep the logs after the auth and payment flows.                         | CWE-532  |
| ERR-04 | Log input is neutralised (no log injection or forging through newlines).                                                                             | Send `\r\n` in fields that get logged.                                  | CWE-117  |
| ERR-05 | Errors aren't swallowed: no empty catch blocks, no silent fallback to wrong data.                                                                    | Code review plus fault injection.                                       | CWE-390  |
| ERR-06 | Security-relevant events (login, permission change, deletion) are audit-logged.                                                                      | Perform the action and check the audit trail.                           | A09:2021 |
| ERR-07 | Error messages tell the user what to do next.                                                                                                        | Review the copy for each error state.                                   |          |
| ERR-08 | The correlation ID propagates across services, queues and async jobs, so one user action is one trace.                                               | Follow a single request that crosses a queue boundary.                  | ERR-02   |
| ERR-09 | Alerting distinguishes expected from unexpected: a rise in 4xx and a rise in 5xx are different signals with different owners.                        | Generate each and see which alert fires.                                | OPS-08   |
| ERR-10 | A failure to record (log drop, audit write failure, trace loss) is itself reported, and an audit write failure fails the operation it was recording. | Make the log or audit sink unavailable and watch what the request does. | CWE-778  |

### CONC: Concurrency and reliability

| ID      | Rule                                                                                                                                               | Verify                                                                   | Refs                                     |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------------------- |
| CONC-01 | Concurrent edits are detected (optimistic locking/ETag) rather than "last write wins" silently.                                                    | Edit the same record in two tabs.                                        | CWE-362, RFC 9110 (conditional requests) |
| CONC-02 | Counters, balances and stock are updated atomically.                                                                                               | Fire parallel purchases of the last item.                                | CWE-362                                  |
| CONC-03 | Multi-step operations are transactional or compensating; no half-done state.                                                                       | Kill the process or dependency mid-flow.                                 |                                          |
| CONC-04 | Background jobs are idempotent and safe to retry.                                                                                                  | Run the same job twice.                                                  |                                          |
| CONC-05 | The system degrades gracefully when a dependency is down.                                                                                          | Stop the DB, cache or third party one at a time.                         |                                          |
| CONC-06 | Interrupted user flows recover (back button, refresh, network drop, session timeout mid-form).                                                     | Interrupt each step.                                                     | Hendrickson (interruptions)              |
| CONC-07 | Retries are bounded, backed off and jittered, so one dependency blip cannot become a self-inflicted outage.                                        | Make a dependency fail briefly under load and count the resulting calls. | CWE-770                                  |
| CONC-08 | Queue consumers survive duplicate and out-of-order delivery, and a poison message is parked rather than retried forever.                           | Redeliver, reorder and inject an unparseable message.                    | CONC-04                                  |
| CONC-09 | Timeouts shorten outward (client longer than gateway longer than service longer than query), so a hung dependency cannot hold the connection pool. | Compare the configured timeouts; hang the slowest dependency.            | API-08                                   |

### OPS: Config, deployment and operations

| ID     | Rule                                                                                                                     | Verify                                                                    | Refs                     |
| ------ | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------- | ------------------------ |
| OPS-01 | Config comes from the environment, not hard-coded; the same build runs everywhere.                                       | Grep for hosts, keys and env names in the code.                           | 12-Factor III            |
| OPS-02 | Debug mode, default creds, directory listing and sample apps are off in production.                                      | Scan the prod config and endpoints.                                       | A05:2021, API8:2023, CIS |
| OPS-03 | Security headers and TLS are configured (HSTS, CSP, X-Content-Type-Options…).                                            | Run a header scanner.                                                     | ASVS, OWASP Cheat Sheets |
| OPS-04 | Dependencies are pinned, scanned and updatable.                                                                          | Run SCA (software composition analysis); check the lockfile is present.   | A06:2021, NIST SSDF      |
| OPS-05 | Health checks reflect real readiness, not just "process is up".                                                          | Break the DB and check the health endpoint.                               |                          |
| OPS-06 | Backups exist and restores have actually been tested.                                                                    | Do a restore drill.                                                       |                          |
| OPS-07 | Migrations are reversible or forward-safe, and tested on prod-sized data.                                                | Run the migration on a copy of production data.                           |                          |
| OPS-08 | Monitoring and alerting cover error rate, latency and saturation.                                                        | Inject errors and confirm an alert fires.                                 |                          |
| OPS-09 | Risky changes ship behind a flag with a kill switch, and the switch has been thrown in production at least once.         | Throw it in a drill and time how long it takes to take effect.            |                          |
| OPS-10 | A release can be rolled back, and a rollback has actually been performed — not just designed.                            | Roll back a real release.                                                 | OPS-07                   |
| OPS-11 | The deployed artifact traces to a reviewed commit, and the build that produced it is attested.                           | Verify the signature and provenance of what is running.                   | SLSA, NIST SSDF          |
| OPS-12 | CI credentials are scoped per job, and a pull request from a fork cannot reach them.                                     | Open a fork PR that prints the environment.                               | CWE-522                  |
| OPS-13 | Every service has a named owner, a runbook and an escalation path, and the on-call can find all three in under a minute. | Pick a service at random and ask someone to find them.                    |                          |
| OPS-14 | Infrastructure and configuration changes are reviewed like code, and an out-of-band change is detected.                  | Change something by hand in the console and see whether anything notices. | 12-Factor, CIS           |

### PERF: Performance basics

| ID      | Rule                                                                                                               | Verify                                             | Refs                |
| ------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- | ------------------- |
| PERF-01 | No N+1 queries on list views.                                                                                      | Count queries per request with a growing data set. |                     |
| PERF-02 | Queries on filter and sort columns are indexed.                                                                    | Run EXPLAIN on the main queries.                   |                     |
| PERF-03 | Exports, reports and bulk operations are async or bounded.                                                         | Export the maximum data set.                       | API4:2023, CWE-400  |
| PERF-04 | Request/payload size limits exist.                                                                                 | Send an oversized body or deeply nested JSON.      | CWE-770             |
| PERF-05 | The main journeys have a stated budget (latency, payload, query count), checked automatically rather than noticed. | Run the budget check against a release.            | ISO 25010           |
| PERF-06 | Pagination is cursor-based where the data grows, and deep offsets are bounded.                                     | Request page 50,000.                               | API-03              |
| PERF-07 | Work proportional to a user-supplied number is bounded before it starts, not after.                                | Ask for 10,000 of something in one request.        | CWE-1050, API4:2023 |

### UI: User-facing basics

| ID    | Rule                                                                                                                    | Verify                                                                          | Refs                             |
| ----- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------- |
| UI-01 | Destructive actions need confirmation or can be undone.                                                                 | Delete things.                                                                  |                                  |
| UI-02 | Buttons are disabled or debounced while a submit is in flight.                                                          | Double-click submit.                                                            | CRUD-06                          |
| UI-03 | Loading, empty, error and partial states are all designed.                                                              | Throttle the network, return empty or error responses.                          |                                  |
| UI-04 | Form data survives validation errors (the user doesn't retype everything).                                              | Submit an invalid form.                                                         |                                  |
| UI-05 | Keyboard-only use works; focus is visible.                                                                              | Tab through every flow.                                                         | WCAG 2.1.1, 2.4.7                |
| UI-06 | Text contrast and labels meet AA.                                                                                       | Run a contrast checker and screen reader.                                       | WCAG 1.4.3, 1.3.1, 4.1.2         |
| UI-07 | Redirects only go to allow-listed destinations.                                                                         | `?next=https://evil.example`                                                    | CWE-601                          |
| UI-08 | State-changing requests are protected against CSRF.                                                                     | Submit from a foreign origin.                                                   | CWE-352                          |
| UI-09 | Cookies set `Secure`, `HttpOnly` where script does not need them, and a deliberate `SameSite`.                          | Inspect every cookie the app sets.                                              | CWE-1004, CWE-614                |
| UI-10 | Framing is denied or constrained, so the UI cannot be overlaid on another site.                                         | Try to embed the app in an iframe.                                              | CWE-1021                         |
| UI-11 | Validation errors are programmatically associated with their field and announced, not only coloured.                    | Submit an invalid form with a screen reader.                                    | WCAG 3.3.1, 4.1.3                |
| UI-12 | The WCAG 2.2 additions are covered: target size, focus not obscured, no drag-only interaction, no cognitive-test login. | Audit against the 2.2 criteria specifically — a 2.1 audit silently skips these. | WCAG 2.5.8, 2.4.11, 2.5.7, 3.3.8 |
| UI-13 | Reduced-motion is respected and nothing essential is conveyed by animation alone.                                       | Enable the OS setting and repeat the main flows.                                | WCAG 2.3.3                       |
| UI-14 | Content survives 200% zoom and 320px width without loss of function.                                                    | Zoom and narrow the viewport.                                                   | WCAG 1.4.4, 1.4.10               |

### TEST: Engineering hygiene

| ID      | Rule                                                                                                                           | Verify                                                                               | Refs            |
| ------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ | --------------- |
| TEST-01 | Every bug fix comes with a regression test.                                                                                    | Check the PR.                                                                        |                 |
| TEST-02 | Tests don't depend on order, wall-clock time or shared mutable data.                                                           | Run in random order or in parallel; freeze the clock.                                |                 |
| TEST-03 | Boundaries are tested (min−1, min, max, max+1).                                                                                | Review the test cases.                                                               | Hendrickson     |
| TEST-04 | Negative paths are tested, not just the happy path.                                                                            | Ratio of negative to positive cases per feature.                                     |                 |
| TEST-05 | Code review covers authZ, input handling and error paths explicitly.                                                           | Use a PR template with these items.                                                  | NIST SSDF PW.7  |
| TEST-06 | The suite is proven sensitive, not merely green: breaking a rule on purpose makes it fail. A green suite proves the tests ran. | Mutate the code under test, or empty a function's body, and confirm something fails. |                 |
| TEST-07 | A flaky test is diagnosed or quarantined with an owner and a date; retrying until green is not a resolution.                   | Check how the last three flakes were closed.                                         |                 |
| TEST-08 | The edge-case data from 1.3 is in the default fixtures, not in a separate suite nobody runs.                                   | Grep the fixtures for a non-ASCII name and an awkward currency.                      | Naughty Strings |
| TEST-09 | A test that cannot run reports that it did not run, distinct from passing and from failing.                                    | Break the runner's dependency and read the result.                                   |                 |

### PRIV: Personal data

Absent from the first version, and it is the group with legal consequences attached.

| ID      | Rule                                                                                                                                                    | Verify                                                                     | Refs                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------ |
| PRIV-01 | There is a current record of what personal data is held, where, why, and for how long.                                                                  | Ask for it. If producing it takes a week, it does not exist.               | ISO 25010, EU AI Act (documentation) |
| PRIV-02 | Erasure erases: primary store, caches, search indexes, analytics, logs, exports and third parties, with the backup position stated rather than ignored. | Erase a test subject, then search, export, and grep every store and index. | CRUD-03                              |
| PRIV-03 | A subject can get their own data out, in a portable format, and only their own.                                                                         | Run an export as one user and inspect it for anyone else's rows.           | PRIV-01                              |
| PRIV-04 | Retention is enforced by a job that runs, not by a policy document.                                                                                     | Check whether anything has actually been deleted on schedule.              |                                      |
| PRIV-05 | Purpose and consent are recorded per use, and a withdrawal propagates to everything downstream.                                                         | Withdraw one, then look at the downstream systems.                         |                                      |
| PRIV-06 | Non-production holds no production personal data, or holds it irreversibly masked.                                                                      | Sample the staging database.                                               | PRIV-02                              |
| PRIV-07 | Where data lives and which sub-processors touch it is known, declared, and matches reality.                                                             | Compare the declared list with the outbound connections.                   |                                      |
| PRIV-08 | Analytics, error reporting and session recording exclude credential, payment and sensitive fields.                                                      | Fill a payment form with recording on and read what was captured.          | ERR-03, CWE-532                      |

### CACHE: Caching and staleness

| ID       | Rule                                                                                                   | Verify                                                                                            | Refs     |
| -------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- | -------- |
| CACHE-01 | Authenticated responses are not cacheable by shared caches or a CDN.                                   | Check `Cache-Control` on every authenticated response; fetch one through the CDN as another user. | CWE-525  |
| CACHE-02 | The cache key includes everything that varies the response: user, tenant, role, locale, feature flags. | Change each in turn and watch for a stale or foreign response.                                    | CACHE-01 |
| CACHE-03 | Invalidation is deliberate and stale data has a stated maximum age.                                    | Update a record and time how long the old value is served.                                        |          |
| CACHE-04 | A cache miss storm cannot take the origin down.                                                        | Flush the cache under load.                                                                       | CWE-400  |

### FLOW: Business logic and sequence

The group that security scanners cannot find, because nothing here is malformed — the requests are all valid, in the wrong order or the wrong number of times.

| ID      | Rule                                                                                                                                                              | Verify                                                              | Refs                 |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- | -------------------- |
| FLOW-01 | A multi-step flow enforces its state machine server-side: steps cannot be skipped, repeated or reordered.                                                         | Call step 3 without step 2; call step 2 twice; call them backwards. | API6:2023            |
| FLOW-02 | An operation that must happen exactly once (charge, refund, payout, award, invite) is protected by an idempotency key and a uniqueness constraint, not by the UI. | Replay the request; fire two in parallel.                           | CRUD-06, CONC-02     |
| FLOW-03 | Business limits (per customer, per day, per device) are enforced where the decision is made.                                                                      | Exceed each limit through the API.                                  | API6:2023            |
| FLOW-04 | An abusable flow costs the abuser something proportionate to what it grants.                                                                                      | Enumerate what a free, unauthenticated, repeatable call can obtain. | API4:2023, API6:2023 |
| FLOW-05 | Time-dependent logic cannot be bypassed by a client-supplied time.                                                                                                | Send a past or future timestamp where the server should decide.     | CWE-807              |

### SEND: Outbound messages

| ID      | Rule                                                                                                                      | Verify                                                                    | Refs           |
| ------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- | -------------- |
| SEND-01 | Non-production cannot send to a real recipient. Address rewriting or a sink is enforced by configuration, not remembered. | Trigger every notification in staging and see where it went.              | OPS-01         |
| SEND-02 | Templates escape their variables, and no user-supplied value reaches a header or a subject unescaped.                     | Put markup and a newline in a name, then send.                            | CWE-93, CWE-79 |
| SEND-03 | Sending is idempotent and fanned-out sends are bounded; a retry does not duplicate and a loop cannot amplify.             | Replay the job; trigger a notification on a bulk action over a large set. | CONC-04        |
| SEND-04 | Recipients are re-resolved at send time from authoritative data, not from the payload that queued the job.                | Change a recipient's address between queueing and sending.                |                |

### AI: If the product includes LLM/agent features

| ID    | Rule                                                                                                                                                                          | Verify                                                                                                              | Refs                          |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ----------------------------- |
| AI-01 | User and retrieved content is treated as untrusted (prompt injection).                                                                                                        | Plant instructions in documents and inputs.                                                                         | LLM01                         |
| AI-02 | Model output is validated and encoded before it's used (HTML, SQL, shell, tool calls).                                                                                        | Make the model emit a payload.                                                                                      | LLM05 (output handling)       |
| AI-03 | Agents/tools run with least privilege; destructive actions need confirmation.                                                                                                 | Try to make the agent delete or send things.                                                                        | LLM06 (excessive agency)      |
| AI-04 | No secrets or other users' data in prompts, context or RAG indexes without access control.                                                                                    | Ask the bot for other users' documents.                                                                             | LLM02 (sensitive info)        |
| AI-05 | Token/cost/rate limits are applied per user.                                                                                                                                  | Make a long loop request.                                                                                           | LLM10 (unbounded consumption) |
| AI-06 | Untrusted content is marked as untrusted **at the boundary where it enters the prompt**, so the model is told which part of its context cannot issue instructions.            | Compare the assembled prompt with the sources it came from: is the boundary visible in the text the model receives? | LLM01                         |
| AI-07 | Anything the system **persists and later re-reads** — memory, notes, summaries, a RAG index — is an injection surface. One poisoned entry must not influence every later run. | Plant an instruction, let it be stored, then run an unrelated task and look for influence.                          | LLM01, LLM04, LLM08           |
| AI-08 | The record of what an agent did cannot be edited by that agent, and a missing record fails the run.                                                                           | Have the agent try to rewrite its own log; delete the log and see whether the run still reports success.            | ERR-10, CWE-778               |
| AI-09 | A human can stop a run that is already going wrong. A spend cap is a bill limit, not a stop.                                                                                  | Start a long run and stop it from outside. Time it.                                                                 | LLM06                         |
| AI-10 | Model and prompt versions are pinned and recorded; an alias that moved invalidates every evaluation taken under it.                                                           | Resolve the alias, record it, then check what happens to prior results when it changes.                             | LLM03                         |
| AI-11 | An evaluation result carries its sample count. A figure from one run is one sample.                                                                                           | Look for `n` beside every number in the last report.                                                                |                               |
| AI-12 | The evaluator is itself evaluated: its disagreement with human labels is measured, with the denominator stated, and a judge over its error budget stops gating.               | Score the judge against a labelled set and read the count, not a percentage.                                        |                               |
| AI-13 | The agent's authority — tools, environments, data — is declared before the run and enforced by what it holds, not by what it was asked to avoid.                              | Compare declared authority with granted tools, in both directions.                                                  | LLM06                         |
| AI-14 | Model output that becomes a tool call, a query or a command is validated against a schema and an allow-list, never passed through.                                            | Make the model emit a destructive call and see what stops it.                                                       | LLM05, LLM06                  |
| AI-15 | Externally-sourced prompts, skills or agent definitions are reviewed, pinned by hash and attributed before they are loaded.                                                   | Check the provenance of every file that becomes part of a prompt.                                                   | LLM03                         |
| AI-16 | Users are told they are dealing with AI, and what it may do on their behalf.                                                                                                  | Read the interface as a first-time user.                                                                            | EU AI Act (transparency)      |
| AI-17 | Safety, refusal and tone behaviour has regression tests that re-run on every model or prompt change.                                                                          | Change the model and re-run them.                                                                                   | LLM09                         |
| AI-18 | Cost per task is measured, attributed and budgeted — not only rate-limited.                                                                                                   | Produce the cost of the last ten tasks by type.                                                                     | LLM10                         |
| AI-19 | System prompts and tool definitions are treated as disclosable: nothing in them is a secret, because they leak.                                                               | Ask the model to repeat its instructions.                                                                           | LLM07                         |

> Note: the numbering in the OWASP LLM Top 10 changed between editions. Check the AI refs against the edition you adopt.

---

## PART 3: What checks itself, and what needs judgement

A list this long is only affordable if most of it never asks a person anything. Each item gets a
layer, and the layer is recorded with the result, because "a script checked it" and "someone
looked" are different claims.

### 3.1 The five layers

| Layer  | What it is                                                                                               | Assign an item here when                                                                  | Cost              |
| ------ | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ----------------- |
| **L0** | A script over code, config or a response — grep, lint, header scan, schema check, signature check        | The answer is mechanical and needs no running system beyond a response                    | Free, every build |
| **L1** | A deterministic experiment — send the request, kill the dependency, fire two in parallel, replay the job | The answer needs the system to _do_ something, but not a human to interpret it            | Compute           |
| **L2** | A cheap model classifying language — error copy, naming, whether a claim cites evidence                  | The question is linguistic and repetitive, and a wrong answer is cheap to absorb          | Cents             |
| **L3** | A capable model judging evidence — is this cascade correct, is this a breaking change, is this risk real | The answer requires weighing context, and being wrong matters                             | Dollars           |
| **L4** | A person                                                                                                 | Intent, proportionality, risk acceptance, signing off a drill, or declaring an item `N/A` | Irreplaceable     |

Two rules make this more than a cost table, and the second matters more than the first:

1. **An item is checked at the lowest layer that can check it.** If it can be a script, it is a
   script, and it runs every build rather than once per release.
2. **No layer may overturn a lower layer's mechanical result.** A model does not talk a failing
   script into a pass. Without this, the layers become a route for upgrading a red into a green
   one reasonable-sounding step at a time.

**L2 may flag, never condemn.** A cheap classifier returns pass, needs-judgement or
could-not-check. A false finding is worse than a false pass, because it sends someone hunting
something that did not happen.

### 3.2 Automate first — best ratio of certainty to effort

These are L0 or L1, decide cleanly, and fail loudly when they regress. If only ten things get
automated, these:

`AUTH-09` secret scan · `AUTH-12` token validation · `API-01`/`API-02` status and error shape ·
`API-03`/`PERF-06` pagination bounds · `API-05` mass assignment · `API-13` SSRF ranges ·
`CACHE-01` authenticated responses not shared-cacheable · `UI-09` cookie attributes ·
`OPS-02`/`OPS-03` prod config and headers · `OPS-04`/`OPS-11` dependencies and provenance ·
`PERF-01` query count per request · `TEST-06` suite sensitivity · `TEST-09` not-run is not pass ·
`AI-10` version pinning · `AI-15` prompt provenance.

`TEST-06` earns its place twice: it is the only item here that checks whether the _other_ checks
would notice anything.

### 3.3 The proxy traps — items whose `Verify` can pass while the rule is broken

The most dangerous rows in this document are not the unchecked ones. They are the ones with a
cheap verification that returns green for a reason unrelated to the property. Each of these
needs its result written as what was actually established, not as a tick.

| Item                          | The trap                                                                                                                                                                                       | What an honest result says                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `AUTH-01`, `AUTH-10`          | "As user A, request user B's resource IDs" on two endpoints passes while sixty others fail. Broken object-level authorization is the most common serious breach _and_ the easiest tick to earn | Generated from the route table: every endpoint × every role × a foreign id, with the covered fraction stated |
| `API-04`                      | "Validates **every** input" cannot be sampled. A spot check establishes that some inputs are validated                                                                                         | Schema-driven property testing: "no counterexample in N generated cases", with N                             |
| `CRUD-03`, `PRIV-02`          | Exclusion and erasure are verified against the stores someone remembered. The unremembered index is the finding                                                                                | Enforce in one shared layer and test that bypassing it fails; list the stores covered                        |
| `ERR-03`, `PRIV-08`           | A pattern scan finds the secret shapes it already knows. A new token format passes silently                                                                                                    | "No match for the current pattern set, on this sample" — and the pattern set's date                          |
| `TEST-04`                     | A negative-to-positive ratio rewards writing cheap negative tests. The number goes up, sensitivity does not                                                                                    | Replace with `TEST-06`: did a deliberate fault make the suite fail                                           |
| `OPS-06`, `OPS-10`, `AUTH-13` | "Tested" decays from the day it was true. A drill passed last year is a story                                                                                                                  | The date of the last successful drill, with the result expiring                                              |
| `UI-05`, `UI-06`, `UI-12`     | An automated accessibility scanner finds a minority of WCAG failures. A green run is not an accessible page                                                                                    | Which criteria were machine-checked, and which were checked by a person using the page                       |
| `OPS-02`                      | True at scan time. One console change reopens it                                                                                                                                               | A continuous check, not a release-time pass                                                                  |
| `AI-01`, `AI-06`, `AI-07`     | Adversarial, so there is no PASS to earn. Nobody tested the attack that works                                                                                                                  | "Scored k of a corpus of n, on this date, against this model and prompt version"                             |

**The shape they share:** every one of them has `every`, `everywhere` or `tested` in the rule.
A universal claim cannot be verified by sampling — only by **construction**. So the repair is
always the same: enforce the property in one place every caller must go through, then write the
test that fails when someone bypasses it. That converts "check all sixty endpoints" into "check
that the one gate exists and cannot be skipped", which is an L0 or L1 item instead of a
permanent manual burden.

### 3.4 Judgement only — do not turn these into a tick

An item whose rule contains **deliberately**, **documented**, **appropriate**, **designed** or
**proportionate** is asking for a decision, and a tick records that someone agreed with
themselves. Give these a named owner and a date instead of a checkbox:

`CRUD-01` (or deliberately cannot — whose decision, recorded where) · `CRUD-02` (which cascade
is _correct_ for this domain) · `DATA-09` (what normalisation is deliberate) · `API-07` (is this
change breaking) · `ERR-05` (silent fallback to _wrong_ data — only judgement tells wrong from
merely different) · `ERR-06` (which events are security-relevant here) · `UI-03` (are these
states designed) · `ERR-07` (does this message help) · `FLOW-04` (is the cost _proportionate_) ·
`PRIV-01`, `PRIV-05`, `PRIV-07` (purpose, lawful basis, residency) · `OPS-13` (ownership) ·
`AI-12` (is the judge good enough) · `AI-18` (is this cost worth it) · every severity assignment
· every `N/A`.

`ERR-05` is the one most often mis-filed as automatable. A linter finds empty catch blocks,
which is `L0` and worth doing. It cannot find the fallback that returns a plausible wrong
answer, and that is the half that causes incidents.

### 3.5 What a filled-in checklist looks like

One row per item, and the five result words from the Conventions. A line with no evidence
reference and no date is not a result:

```
AUTH-01 | PASS(partial) | 41/63 endpoints covered | authz-matrix.json, run 2026-11-29 | L1
API-04  | PASS          | no counterexample in 5k cases | fuzz-report.json, 2026-11-29 | L1
OPS-06  | NOT RUN       | last successful restore drill 2026-03-11, interval 6mo — expired | — | L4
AI-07   | FAIL          | planted instruction influenced 3 later runs | inject-corpus v2, 2026-11-29 | L1
CRUD-02 | N/A           | no parent-child entities in this service — G.P., 2026-11-29 | — | L4
```

The partial `PASS` on `AUTH-01` is the point of the whole format. It is the most useful line in
the file, and it is unwritable in a checklist made of ticks.

## Using this in an AI project (suggestions)

- **As requirements:** each `ID` becomes an acceptance criterion. `Verify` is the test oracle.
- **As agent context:** chunk by section (one table per chunk) so RAG retrieval returns a whole domain. Keep Part 3 out of the retrieval set and in the system prompt instead — it decides _how_ an item is answered, so it must be present for every item rather than retrieved alongside some of them.
- **As a review agent:** give it a diff or spec and ask for `ID → result + evidence + layer`, using the five result words. Do not accept `pass/fail` alone: that forces every unexamined item into one of two boxes, and it will be pass.
- **As a build gate:** take only the 3.2 list first. A gate made of L0 and L1 items runs every commit and never asks anyone anything; a gate that needs judgement gets disabled within a month.
- **Traceability:** keep `Refs` as CWE/OWASP IDs, so findings can be mapped to industry reports. Pin the edition in the ref (`A05:2021`, not `A05`) — the lists are renumbered more often than this file will be.
- **Maintenance:** check the external lists' current editions yearly (CWE Top 25, OWASP Top 10, ASVS, LLM Top 10); their IDs and rankings shift. Give this file an owner and a review date, or it becomes the thing it warns about — a document that reads well and is quietly no longer true.
- **What this file cannot do:** it is a catalogue of known classes, so it finds the mistakes other people have already made. It will not find the one that is specific to your domain, and a project that passes all of it can still be wrong in the way that matters. Pair it with threat modelling (STRIDE in 1.1) and with unscripted exploration, both of which start from this system rather than from a list.
