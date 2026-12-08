# Rekam

## Conventions

- **Validation**: validate data with `zod` schemas.
- **Model calls**: make every LLM call through the Vercel AI SDK (`ai` package), with the model chosen per pipeline stage.

## Agent skills

### Issue tracker

Issues live in GitHub Issues for Zalayetha/Rekam, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
