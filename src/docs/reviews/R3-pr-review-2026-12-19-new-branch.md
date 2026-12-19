# R3 review of #134: publish to a new branch when the remote refuses

Three reviewers looked at `3be0a8d..37c5b13` in parallel, each with a fresh context, read-only, on
another model than the author's: a Fagan inspection against SUC-16, the BRs and the features; an
OWASP review with attacks run against a backend on `127.0.0.1` and temporary repositories; an ATAM
review against arc42 chapters 1.2 and 10 and the needs of #135 and R6. I verified every finding
before acting on it.

## Result

Two findings needed code fixes, one a parse fix, two were drift in the documents. Each fix has a
test that failed on the old code. The reviewers found no data-loss path, no way to overwrite an
existing branch, no option or refspec injection, and no markup injection.

| ID | Finding | Verified | Disposition |
|---|---|---|---|
| A-01, F-01 | After the BR-97 shortcut (the upstream already holds the change) a new-branch publish answers for the upstream without `remote`; the editor still showed the note, with the wrong branch and an empty remote. | Test `#134 review A-01` failed on the old code | Fixed: the note follows only an answer with `remote` |
| S-01, F-04 | `displayRemote` showed `user:p` or `user:pa/ss@host/...` for a password with an unencoded `# ? /`, and the command of an `ext::` helper. | Reproduced; invariant test failed on the old code | Fixed: the whole URL must match a strict form, anything else shows as "a remote". R-52 |
| S-02 | The refusal reason stopped at a U+2028, U+2029 or `\r`, so the remote could choose the part the writer sees. | Test `#134 review S-02` failed on the old code | Fixed: the reason runs to the line's last `)` |
| D-1 | Chapter 8 and the R3 scope said a taken new branch name is tried three times for a publish too. | Read the code: the writer drives it | Fixed in both documents |
| D-2 | OpenAPI `adopted` did not mention the new branch. | Read | Fixed |
| A-03 | `Session.publish` and `publishToNewBranch` duplicated lock, notice, merge list and reload. | Read | Refactored (`send`, `viewOf`), structure only |
| F-03, S-03 | `failed to update ref` maps to `BRANCH_TAKEN`, also for a directory/file conflict. | Reproduced by S-03 | As SUC-16 says; #162 (Could). R-53 |
| A-05, A-06, A-07 | Remote URL, `ls-remote` and branch check sit on the Git-mode port; SUC-17 needs them in Wiki mode; `displayRemote` would belong in `shared/` for R6; the note module has one variant. | Read | #163 (Should), first step of #135 |
| F-02 | After M-08 during a new-branch publish the refusal is gone; the writer publishes again and is refused again. | Read; a test pins this | Accepted: one more click, nothing lost |
| A-04 | A merge round after a new-branch publish (`CHANGED_BY_OTHERS`) republishes to the upstream; the remote refuses again and M-41 offers the new branch again. | Read | Accepted: the flow recovers |
| A-02 | `remote ?? ""` would give a broken note from a store without `remote`. | Read | Fixed with A-01: no note without `remote` |
| S-04 | The remote's reason is a sentence the remote chooses. | Read | No action: shown as text in quotes (M-41) |
| Test note | The browser tests compute today's name in the test process; a run across midnight would fail. | Read | Accepted |
| Spec order | A bad branch name without an upstream answers 400, not 409. | Read | Accepted: both are refusals before anything runs |

## Mutation proof

Besides the failing tests above: 16 backend, 12 web and 7 editor mutations of the story's code
were each caught, plus 4 of the strict allow-list. One survives as equivalent: letting the user
information of a URL contain `/ ? #` makes the pattern strip more, never show more.

## Not checked

A case-insensitive remote; the `ls-remote` check after a real push timeout (it is tested with a
push that reports a lost answer).
