# Issue tracker: Local Markdown

Issues and specs for this repo live as markdown files in `.scratch/`.

## Conventions

- One feature per directory: `.scratch/<feature-slug>/`
- The spec is `.scratch/<feature-slug>/spec.md`
- Implementation issues are one file per ticket at `.scratch/<feature-slug>/issues/<NN>-<slug>.md`, numbered from `01`, never a single combined tickets file
- Triage state is recorded as a `Status:` line or a `**Status:**` line near the top of each issue file (see `triage-labels.md` for the role strings)
- Comments and conversation history append to the bottom of the file under a `## Comments` heading

## When a skill says "publish to the issue tracker"

Create a new file under `.scratch/<feature-slug>/` (creating the directory if needed).

## When a skill says "fetch the relevant ticket"

Read the file at the referenced path. The user will normally pass the path or the issue number directly.

## Single-writer handoff

For numbered implementation tickets in `.scratch/computer-science-roadmap/issues/`, run from the project root using Node 24, Git and an authenticated GitHub CLI. The coordinator advances tickets in the requested order. One writer owns this worktree, including commits and pushes. Parallel reviewers read the same base and diff.

1. Run `npm run agent -- status`. With no assignment, claim the committed, ready ticket before editing. Use the actual Orca dispatch ID (`ctx_…`) as owner, or a unique session label for a local writer. Repeat `--path` for each file or directory. The ticket file is included automatically.
2. Run `check` with your owner and intended paths before editing, then again before commit and push. A nonzero result means read-only until the coordinator resolves it. Inspect the base, HEAD, pending changes and untracked files. Preserve work already present.
3. Use `note` after each verified milestone and before yielding. Include the relevant files, tests and next action. The command records the current HEAD as `verifiedAt`. Identify uncommitted changes in the note. Keep the same short summary on the Orca task, including both owners when handing off. Local assignment data lives in the worktree's Git metadata until release.

```sh
npm run agent -- claim 24 --owner local-24 --path tests
npm run agent -- check 24 --owner local-24 --path tests/resources.spec.ts
npm run agent -- note 24 --owner local-24 --progress "Updated resource fixtures" --verified "Resource tests passed" --next "Check search and run verify"
```

### Resume an interrupted writer

Run `status` and inspect `git diff`, `git diff --cached` and the untracked files. For rate limits record the reset time and any scheduled automatic continuation. For insufficient balance use an authorized available executor. Reuse the original assignment when that writer resumes. A timeout or returned message leaves other agents read-only.

For a replacement, stop any automatic continuation and confirm the previous writer has exited. Use `npm run agent -- takeover 24 --from ctx_previous --owner local-recovery`. The command checks the exact local Orca dispatch for a final state, exit and terminal release. For a local writer use its previous label and add `--confirmed-exit` only after independently establishing exit. Recheck scope and rerun the recorded test before proceeding. The command coordinates participating agents, while editors and Git still use normal filesystem permissions.

### Release a ticket

Run `npm run verify` and both reviews, commit the implementation, push and verify the corresponding Actions run and Pages deployment. A verification-only ticket must specify `**Deployment:** optional` before claim. For prototype tickets include `**Proof:** search` (replace `search` with the proof name), rerun the proof and commit its current samples and results. Preserve the claimed requirements and checklist. Mark `done`, check every acceptance item, and append the final implementation SHA in backticks and the successful Actions URL under `## Comments`. Commit and push that record to `origin/main`.

Run `npm run agent -- finish 24 --owner local-24` with the actual ticket and owner. The command checks the committed checklist, dependency evidence, implementation revision, successful verification and deployment, and clean worktree. For dependencies with an outdated CI link, it also checks the exact closing push to `main`. Only on success report completion to Orca and start the next ticket. On failure keep the assignment and correct the reported gap.

## Wayfinding operations

Used by `/wayfinder`. The **map** is a file with one **child** file per ticket.

- **Map**: `.scratch/<effort>/map.md` (the Notes / Decisions-so-far / Fog body).
- **Child ticket**: `.scratch/<effort>/issues/NN-<slug>.md`, numbered from `01`, with the question in the body. A `Type:` line records the ticket type (`research`/`prototype`/`grilling`/`task`); a `Status:` line records `claimed`/`resolved`.
- **Blocking**: a `Blocked by: NN, NN` line near the top. A ticket is unblocked when every file it lists is `resolved`.
- **Frontier**: scan `.scratch/<effort>/issues/` for files that are open, unblocked, and unclaimed; first by number wins.
- **Claim**: set `Status: claimed` and save before any work.
- **Resolve**: append the answer under an `## Answer` heading, set `Status: resolved`, then append a context pointer (gist + link) to the map's Decisions-so-far in `map.md`.
