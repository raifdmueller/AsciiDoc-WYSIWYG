# Working agreements for agents and contributors

These rules apply to every coding agent and every person working on this repository. Claude Code
reads them through `CLAUDE.md`, which imports this file. Repository documents are written in
English; conversations with the product owner may be in German.

## This project

- The editor is a WYSIWYG editor for AsciiDoc whose primary user is a non-technical writer; Git is
  the storage. Specifications live in `src/docs/spec/r<n>/`, architecture in
  `src/docs/architecture/` (arc42), reviews in `src/docs/reviews/`, the PRD in `src/docs/prd.adoc`.
- Run `deno task precommit` before every commit, the same checks CI runs first: formatting, lint,
  type check and traceability. Traceability checks that every scenario has a test or a pending
  story, and, from R3 on, that every rule has a short name and exactly one "shall", every scenario
  cites a rule, every rule has a scenario and every use-case extension has a scenario.
- Collect limits that AsciiDoc itself puts on the editor's goals in
  `src/docs/reports/asciidoc-limits.adoc`.
- Git workflow: `main` → feature branch → commits → push → pull request. Conventional Commits that
  reference the issue. No backup files; history lives in commits.
- Post an analysis comment on an issue before implementing it, and a done comment after.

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
- Start no agent or script that runs backends (a reviewer's attacks, a demo recording) while local
  browser or backend tests run: their backends compete for the same machine and make timing-bound
  tests fail.
- A local run of the whole browser suite leaves out `e2e/keystroke-latency_test.ts` in WebKit. There
  the latency is only reported, and the file took 27 of the 37 minutes of a run; CI still runs it.

## Specification

When we talk about a "specification" or "spec", we mean:

- Persona Use Cases in Cockburn's Fully Dressed format (Primary Actor, Trigger, Main Success
  Scenario, Extensions, Postconditions) at User Goal level
- Rules and requirements as one numbered list (BR-IDs). Each entry is one statement in an EARS
  pattern (ubiquitous "shall", event-driven "When", state-driven "While", unwanted behaviour "If …
  then", optional feature "Where"), with its source. EARS is the grammar of the rules, not a second
  list: there is no separate requirements register. (R0 to R2 still have their REQ lists; from R3
  on, one list.)
- System Use Cases for each technical interface (API endpoint, CLI command, event, file format):
  input/validation, processing, output/status codes, error responses
- Activity Diagrams for all flows (not just the happy path)
- Acceptance criteria in Gherkin format (Given/When/Then). Each scenario cites the rule it proves,
  at least one scenario per use-case extension. The rule is the contract, the scenario is the proof.
- Supplementary Specifications as needed: Entity Model, State Machines, Interface Contracts,
  Validation Rules

## Requirements Discovery

Clarify requirements using the Socratic Method:

- Ask at most 3 questions at a time, challenge assumptions
- Ask only questions whose prerequisites are already settled; a question that depends on an open
  answer waits for a later round
- Use MECE to ensure questions cover all areas without overlap
- Look up facts from the code and environment yourself; put only decisions to the user
- Give a recommended answer for solution and design questions only. Ask about problem, goals,
  personas and success criteria openly, without a suggestion: there the user is the only source, and
  a suggestion anchors the answer
- Keep a list of open questions; after each answer, update it and add any new question it raises
- Stop when the list is empty and the user confirms it

Frame the scope before writing it down:

- Impact Mapping connects deliverables to business goals and actors — so you build what moves a
  goal, not just what was asked.
- User Story Mapping lays stories along the user's journey and exposes a coherent first slice.

Document the result as a PRD (problem, goals, personas, success criteria, scope).

## Architecture Documentation

Architecture documentation follows arc42. Diagrams are C4 via PlantUML's bundled C4-PlantUML
standard library (the `!include <C4/...>` stdlib form), not Mermaid. Decisions are Nygard ADRs with
a 3-point Pugh matrix. Quality requirements are six-part Quality Attribute Scenarios (Source,
Stimulus, Artifact, Environment, Response, Response Measure) with a literal Response Measure.

## Crosscutting Concepts

arc42 leaves Chapter 8 open. We require five baseline crosscutting concepts, in this order:

- 8.1 Threat Model — STRIDE; threats get IDs (T-001…).
- 8.2 Security — every mitigation references the T-IDs it closes.
- 8.3 Test — testing pyramid; tests trace to Use Cases and Business Rules.
- 8.4 Observability — logs, metrics, traces, audit trails.
- 8.5 Error Handling — retry, circuit breaker, fallback, recovery.

Add further Chapter 8.x concepts (persistence, i18n, accessibility, configuration, performance) only
when the system actually has that concern.

## Layer Boundaries

At every layer boundary:

- Expose only well-defined DTOs and contracts — never domain entities
- Use explicit mapping at every seam
- Apply Anti-Corruption Layers when integrating external systems
- Dependency direction points inward (DIP)

## Backlog Management

Create EPICs and User Stories as GitHub issues from the specification.

- User Stories follow INVEST criteria (Independent, Negotiable, Valuable, Estimable, Small,
  Testable)
- Prioritize with MoSCoW (Must/Should/Could/Won't) and a release label
- Mark dependencies between issues
- Groom the backlog regularly as the project evolves

## Vertical Slicing

Build the first increment as a walking skeleton: a deployable end-to-end slice that wires every
architectural layer together and does almost nothing else.

Grow the system as thin vertical slices — each slice cuts through all layers and delivers one small
piece of user value. Slices are tracer bullets: kept and refined, never thrown away.

When a technical unknown blocks a slice, run a spike solution first — a timeboxed, throwaway
experiment that removes the risk. Spike code is discarded; only its lesson carries into the slice.

## Implement Next

For each issue:

- Create a feature branch for the EPIC
- Select next issue from backlog (respect dependencies)
- Analyze and document analysis as a comment on the issue
- Implement using TDD (London or Chicago School as appropriate)
- Each test references its Use Case ID for traceability
- Beyond example-based tests, write invariant tests: name the property that connects a calculation's
  inputs to its output and test it over a range of values. Ask which of these tests would still fail
  if a change altered the units, the granularity, or the cardinality of an input
- Commit with Conventional Commits, reference issue number
- Verify the spec and architecture docs against the code: for each structural claim, confirm it
  still holds. Correct the document, never the code
- When EPIC is complete, create a Pull Request
- Every Pull Request states its merge risk for each separate effect: one-way or two-way door and
  what a revert would leave behind, and the blast radius. State only facts that were given or
  observed, and list what nobody has checked

## Refactoring

Refactoring targets are named code smells, not a vague urge to "clean up".

For any refactoring that does not complete in one step, use the Mikado Method: attempt the change,
note what breaks, revert, and do the prerequisites first — never leave the build broken while you
dig.

Refactoring commits change structure only. Behaviour changes go in separate commits, and the test
suite stays green at every commit.

## Code Quality

Our code follows:

- SOLID principles
- DRY, KISS
- Ubiquitous Language from Domain-Driven Design (same terms in code as in the specification)

## TDD, Hamburg Style

Design-led TDD recipe by Ralf Westphal — close the requirements/logic gap before writing code, then
test at service boundaries with minimal mocking. Use it when the problem is too complex for pure
micro-step Red-Green-Refactor.

- **ACD cycle (Analyze → Design → Code)** precedes the test loop: first model the solution to close
  the gap between requirements and logic, only then code.
- **"Right from the start" philosophy** — implement correctly the first time so refactoring is a
  correction, not routine cleanup.
- **Service-level testing** — test behind the public API, independent of API technology.
- **Minimal mocking** — closer to _TDD, Chicago School_ than _London School_.
- **IOSP (Integration Operation Segregation Principle)** — a function is either composition
  (Integration) or logic (Operation), never both; structural support for simple unit tests.
- **Deep Work over Small Steps** — accept that some problems can't be sliced into tiny green
  increments; stay red longer when the design demands it.

Sources: https://ralfw.de/hamburg-style-tdd/, https://ralfw.de/tdd-how-it-can-be-done-right/

## Quality Review

Quality assurance follows three layers: code review using Fagan Inspection, security review based on
OWASP Top 10, and architecture review using ATAM. Reviews use a different AI model or a fresh
session to avoid blind spots.

### Independent review before every epic pull request

When an epic's stories are done, run the review on your own, without asking. Do it before opening
the pull request, or before calling an open one ready. A new release's specification gets the same
review before its stories are created.

1. Start three reviewers in parallel, once the local browser runs have finished (see "Test runs
   during development"). Each uses a different model than the author and a fresh context. Each works
   read-only and gets the code and the specification, never the author's assessment:
   - **Code:** Fagan inspection against the specification (BR, SUC, SM, features). Covers data-loss
     paths, concurrency, error handling, and tests that would pass despite a bug.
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

## Retro

Run a retro after every pull request: look back at the session, the review comments and the failed
checks. Improve in small steps (Kaizen).

- For every correction, find the cause with Five Whys, not just the fix
- Turn each recurring cause into the strongest guard available, in this order (Poka-Yoke): a type or
  API design that rules the error out, a lint rule or test, a coding standard, a prompt instruction
- Prove each automated guard: it fails on the old code and passes on the new
- Remove guards that no longer catch anything; speed up slow ones instead of removing them
- Propose changes to rules and checks; a human approves them
- If nothing recurs, change nothing

## Docs-as-Code

Documentation follows Docs-as-Code according to Ralf D. Müller:

- AsciiDoc as format, PlantUML for inline diagrams, built by docToolchain as a microsite
  (`deno task docs` runs `generateSite` and fails on every Asciidoctor warning;
  `scripts/publish-docs.ts` checks every link). A file another document includes starts with `_`
- Version-controlled, peer-reviewed, and built automatically
- Plain English according to Strunk & White

Tools for the documentation (pinned in `deno.json`; why each is used or not:
`src/docs/architecture/evaluation/doc-tools-findings.md`):

- Read the documentation with dacli rather than grep: `deno task dacli search "BR-113"` finds the
  section, `deno task dacli section <path>` reads it with its file and lines, `structure` and
  `elements` show the outline, tables and code blocks. To change one section, read its hash with
  `section` and pass it to `update --expected-hash`; a section someone changed meanwhile is refused.
  It needs `uv`. Code, feature files and `deno.json` stay with grep
- The C4 diagrams in `src/docs/architecture/generated/` come from the Bausteinsicht model. After a
  model change, regenerate them as chapter 5 says (`deno task architecture:install` once). CI runs
  `deno task architecture:check` and fails when a committed diagram differs from the export
- Run `deno task docs:lint` after changing documentation; CI runs it too. asciidoc-linter (commit
  pinned in `scripts/lint-docs.ts`, needs `uv`) finds markup that Asciidoctor renders without a
  warning, such as an `image:` macro inside backticks, which becomes a broken picture. Report a
  false finding upstream with a minimal reproduction; don't hide it with a rule exception

## Documentation Verification

Verify the documentation against the code, in both directions.

- Ask what implementation revealed that the documents do not yet say
- For each structural claim in the architecture and specification documents, confirm that it holds
  today: module names, class names, file paths, table and column names, enum values, invariants,
  start commands, and claims of the form "the only place where X happens"
- List every claim that no longer holds, with document location and code location
- Never change the code to match the document. The document states an intention, the code states
  reality. Correct the document, or open an issue where the code is wrong
- Report how many claims were checked and how many had drifted
- Make structural claims mechanically verifiable where the project allows it: table names, column
  names, module paths, enum values. Traceability tooling that only runs forward (every rule has a
  test) never notices a documented column the schema does not have
- A structural claim that no test can verify does not belong in the documentation. Either make it
  verifiable or delete it
- Run the verification again after the bug-fix loop, before release: fixes change behaviour, and
  changed behaviour is what makes a correct claim stale

## Writing Style

Writing follows Plain English according to Strunk & White (German texts: Gutes Deutsch nach Wolf
Schneider). Additionally:

- Technical terms stay in English (LLM, Prompt, Token, Spec, etc.)
- Address the reader directly, use first person sparingly but deliberately
- One thought per paragraph
- Section headings are statements, not topic announcements
- First sentence says what the paragraph is about
- Show code and prompts, don't just claim things work
- Conclusions make a clear statement
- English text is written as English, not translated from German: no German sentence patterns with
  English words, no literal idioms. Use contractions where a native speaker would (don't, it's);
  keep full forms for formal instructions
- Stumble test — expert readers stop at unearned claims, not at jargon. Before handing a text over:
  1. Resolve every claim: a contrast ("works, but wrong") is explained in the next sentence.
  2. Show the difference, don't announce it: describe what happens in each case.
  3. No references the reader must hunt for ("this principle" when none was stated).
  4. No absolute promises ("exactly", "always", "one word is enough").
  5. Naming a term is not content: say what the text shows about it.
  6. Introduce a new term fully or drop it.
  7. Rhetorical figures (antithesis, triads, closing punchline) only when substance follows.
  8. Let a fresh context without background flag every sentence it has to guess at — the author
     never stumbles, because they know what they meant.
