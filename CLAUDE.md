# Rekam

## Layout

pnpm monorepo. `apps/web` (Vite + React + shadcn/ui), `apps/api` (Hono on Cloudflare Workers), `packages/pipeline` (AI pipeline: no HTTP or DB code), `packages/mcp-medical` (MCP server), `packages/evals`, `packages/db` (Drizzle + Neon), `packages/prompts` (versioned prompts). Spec: `docs/PRD.md`.

## Commands

- `pnpm check`: format check, lint, typecheck and unit tests. Run it before you finish a change.
- `pnpm format` (oxfmt) and `pnpm lint:fix` (oxlint).
- `pnpm test` (vitest, `*.test.ts` next to the source) and `pnpm test:e2e` (Playwright, `e2e/`).
- `pnpm --filter @rekam/prompts check-versions`: fails if a prompt's text changed but its version did not. After you bump a version on purpose, run it with `-- --update`.

## Conventions

- **Imports**: relative imports use the `.ts` extension. Workspace packages export their TypeScript source directly, with no build step.
- **Telemetry**: each host calls `setupTracing` from `@rekam/pipeline` once at startup; it registers the AI SDK OpenTelemetry integration and the Langfuse exporter. Wrap each pipeline run in `withPipelineTrace`.
- **OpenTelemetry**: `@opentelemetry/api` is pinned to a single version in `pnpm-workspace.yaml`. Don't add a second copy.

- **Validation**: validate data with `zod` schemas.
- **Model calls**: call models through `createAiClient` from `@rekam/pipeline`. It picks the stage's model and traces the call as `rekam.<stage>`. Build it from a `ModelConfig` plus `createModelRegistry(providerKeysFromEnv(env))`, or from a per-stage function returning a mock model in tests. Only the client itself and the tracing-setup tests call `generateText`/`streamText` directly, passing `telemetry: stageTelemetry(stage)` (`experimental_telemetry` is a deprecated alias in AI SDK v7).

## Agent skills

### Issue tracker

Issues live in GitHub Issues for Zalayetha/Rekam, managed with the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
