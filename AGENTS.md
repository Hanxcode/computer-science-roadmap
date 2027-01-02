## Agent skills

### Issue tracker

Issues and specs live as local Markdown files under `.scratch/<feature>/`. See `docs/agents/issue-tracker.md`.

Before writing, resuming, or releasing an implementation ticket, follow [single-writer handoff](docs/agents/issue-tracker.md#single-writer-handoff). Reviewers stay read-only. Only advance the queue after `npm run agent -- finish` succeeds.

### Triage labels

Triage uses the five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, and `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Domain documentation uses a single-context layout with a root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
