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
