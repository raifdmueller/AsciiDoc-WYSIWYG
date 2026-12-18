# Working agreements for Claude

## Independent review before every epic pull request

When an epic's stories are done, run the review on your own, without asking. Do it before opening
the pull request, or before calling an open one ready.

1. Start three reviewers in parallel. Each uses a different model than the author and a fresh
   context. Each works read-only and gets the code and the specification, never the author's
   assessment:
   - **Code:** Fagan inspection against the specification (BR, REQ, SUC, SM, features). Covers
     data-loss paths, concurrency, error handling, and tests that would pass despite a bug.
   - **Security:** OWASP Top 10, with attacks actually run against a local backend on `127.0.0.1`
     and temporary repositories only.
   - **Architecture:** ATAM. Build the utility tree from arc42 chapters 1.2 and 10 and extend it
     with the needs of later releases (PRD). Report sensitivity and tradeoff points, risks, and
     drift between code and documentation.
2. Verify every finding yourself before acting on it.
3. Fix what belongs to the epic. Write a failing test first, and prove by mutation that the test
   catches the bug.
4. File the rest as backlog issues (MoSCoW label, release label).
5. Record the result in `src/docs/reviews/<release>-pr-review-<date>.md`, with a disposition for
   every finding. Add new risks to arc42 chapter 11.
6. Ask the product owner only where a finding needs a product or security decision with real
   options. Ask at most 3 questions at a time, with a recommendation.
7. Then open the pull request, or update it, with a short review section.

## Test runs during development

- While working on a story, run the tests the change can affect: `deno task test:affected` (unit)
  and `deno task test:affected:e2e` (browser and backend). They compare with `origin/main` and say
  why they picked each test. Use `deno task test:fast` (test files in parallel) for the whole unit
  suite.
- A module that reads repository files at run time or starts the backend names them in a `// Reads:`
  line (`graph:<entry>` for a whole import graph); a test fails when one is missing.
- Run browser tests in Chromium only (the default `BROWSER`). At the end of a story, run the touched
  browser tests in Firefox and WebKit too. CI runs the selected tests in all three browsers for
  every commit of a pull request, and every test for every commit of main; a newer commit of the
  same pull request cancels the older run.
- Before the epic review and before a merge, run `deno task test` (sequential, as CI does).
- A local run of the whole browser suite leaves out `e2e/keystroke-latency_test.ts` in WebKit. There
  the latency is only reported, and the file took 27 of the 37 minutes of a run; CI still runs it.
