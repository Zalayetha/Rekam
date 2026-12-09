# Rekam

**Teleconsult clinical note copilot for Indonesian telehealth doctors.**

During a text-chat consult, Rekam pulls structured clinical facts and red-flag alerts from the patient's informal Indonesian. When the doctor asks, it drafts a SOAP note in Indonesian medical register and suggests the top-3 ICD-10 codes. Every AI claim links to the chat lines that support it. Nothing is final until the doctor reviews and signs off. A signed note exports as a FHIR R4 bundle in SATUSEHAT shape.

> **Status: early scaffold (day 1 of 14).** The monorepo, tooling, CI, database schema, tracing and Neon setup are in place. The pipeline stages, ICD index, evals and the consult UI are not built yet. The full spec is in [`docs/PRD.md`](docs/PRD.md).

> **Rekam is an assistant. The clinical note is the doctor's responsibility.** All data in this project is synthetic. No clinician has validated the output.

---

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        Web["apps/web<br/>React + shadcn/ui<br/>chat | copilot panel"]
    end
    subgraph Workers["Cloudflare Workers"]
        API["apps/api<br/>Hono"]
        Pipeline["packages/pipeline<br/>fixed steps, AI SDK"]
    end
    MCP["packages/mcp-medical<br/>search_icd10 · lookup_drug<br/>check_interactions · build_fhir_bundle"]
    Neon[("Neon Postgres<br/>Drizzle")]
    Qdrant[("Qdrant<br/>ICD + drug index")]
    LLM["Anthropic / OpenAI"]
    Langfuse["Langfuse<br/>traces · datasets · scores"]

    Web -->|typed hono/client| API
    API --> Pipeline
    API --> Neon
    Pipeline --> LLM
    Pipeline --> MCP
    MCP --> Qdrant
    Pipeline -. OTel spans .-> Langfuse
    API -. review actions as scores .-> Langfuse
```

**Pipeline (fixed steps, not an agent):**

| Mode                                               | Steps                                                                                                                              |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| **Live** (after each patient message, cheap model) | fact extraction → red-flag check                                                                                                   |
| **Final** (on demand, stronger model, streamed)    | fact extraction → in parallel: SOAP writer, ICD coder (picks only from retrieved candidates), red-flag checker → evidence verifier |

## Safety design

- **Evidence or it doesn't ship.** Every fact, SOAP claim, ICD suggestion and AI-detected red flag carries message-index ranges into the numbered transcript. The evidence verifier flags or removes unsupported claims.
- **No invented codes.** ICD coding covers the 144 BPJS primary-care (FKTP) diagnoses. The coder's output schema accepts only codes returned by retrieval.
- **Over-alert, and label the source.** Deterministic red-flag rules (WHO IMCI, dengue warning signs, chest pain, obstetric danger signs) run alongside LLM detection. Each alert shows its source.
- **No prescriptions.** The pipeline never proposes medication. The optional safety check reviews only what the doctor writes.
- **Patient text is data, not instructions.** The transcript is passed as delimited, role-labeled data. Prompt-injection cases are in the eval set.
- **Doctor sign-off is mandatory.** Sign-off is blocked until every section and code has been reviewed. Signed notes are read-only and timestamped.

## Privacy and compliance (UU PDP, SATUSEHAT)

- All data is **synthetic**. Sending traces to hosted Langfuse Cloud is acceptable only because of that.
- In production: self-host Langfuse in Indonesia, mask or redact personal details in recorded inputs and outputs, keep data in-region, and follow **UU PDP (Law 27/2022)** and Ministry of Health rules on electronic medical records.
- The Neon project runs in `ap-southeast-1` (Singapore).
- FHIR export follows SATUSEHAT conventions (Encounter, Condition, Composition, ICD-10 code system). There is no real integration with SATUSEHAT, BPJS or any telehealth platform.

---

## Repository layout

```text
apps/
├── web/            # Vite + React 19 + Tailwind v4 + shadcn/ui
└── api/            # Hono on Cloudflare Workers
packages/
├── pipeline/       # AI pipeline: model registry per stage, schemas, tracing (no HTTP or DB code)
├── prompts/        # versioned prompts (name@vN) + content-hash version check
├── mcp-medical/    # MCP server for the medical tools (stdio + in-process client)
├── evals/          # case cards, graders, Langfuse datasets, `pnpm eval`
└── db/             # Drizzle schema and migrations for Neon Postgres
e2e/                # Playwright tests
docs/PRD.md         # product spec
neon.ts             # Neon project config and branch policy
```

## Tech stack

pnpm workspaces · TypeScript 7 · React 19 · Vite 8 · Tailwind v4 · shadcn/ui · Hono · Cloudflare Workers · Vercel AI SDK v7 · Langfuse (via OpenTelemetry) · Neon Postgres · Drizzle · Qdrant · Model Context Protocol · zod · oxlint · oxfmt · husky · vitest · Playwright

## Getting started

### Prerequisites

- Node.js 24 (see `.nvmrc`) and pnpm 12
- A [Neon](https://neon.tech) account and the CLI: `npm i -g neon`
- Optional for now: Anthropic, Langfuse and Qdrant keys

### Setup

```bash
pnpm install

# Link Neon and pull DATABASE_URL / DATABASE_URL_UNPOOLED into .env.local
neon login
neon checkout dev --create     # temporary dev branch (expires after 7 days)

# Add the other keys to .env.local; .env.example lists them all
pnpm db:migrate                # applies migrations using the direct URL
```

All env vars live in the root **`.env.local`**. The API (`wrangler dev`), evals and db scripts all read it. Never put real patient data there.

### Run

```bash
pnpm dev                       # web on :5173, API on :8787 (Vite proxies /api)
```

Check the database connection with `curl localhost:8787/api/health/db`.

## Scripts

| Command                                       | What it does                                      |
| --------------------------------------------- | ------------------------------------------------- |
| `pnpm dev`                                    | Run web and API locally                           |
| `pnpm build`                                  | Build web and dry-run bundle the Worker           |
| `pnpm check`                                  | Format check, lint, typecheck, unit tests         |
| `pnpm format` / `pnpm lint:fix`               | Format with oxfmt, auto-fix with oxlint           |
| `pnpm test`                                   | Unit and integration tests (vitest)               |
| `pnpm test:e2e`                               | Playwright tests against the built web app        |
| `pnpm eval`                                   | Run evals on the dev split (`-- --test` for test) |
| `pnpm db:generate` / `pnpm db:migrate`        | Generate / apply Drizzle migrations               |
| `pnpm --filter @rekam/prompts check-versions` | Fail if a prompt changed without a version bump   |

## Testing and evals

- **Unit and integration tests** use AI SDK's mock language model, so they are deterministic and free. The test seams are the pipeline entry point, the HTTP API (in-process Hono requests) and the MCP server (in-memory client).
- **Model quality** is measured by evals, not unit tests: ICD top-1/top-3 accuracy, red-flag recall (the primary safety metric, target 100%), unsupported-claim rate, SOAP completeness, latency and cost. They run on 50 synthetic case cards with a fixed 20/30 dev/test split.
- **Prompt changes** need a version bump (enforced by `check-versions`) and a fresh eval run on the dev split.

## Observability

Every model call goes through the AI client (`createAiClient` in `packages/pipeline`), which tags it as `rekam.<stage>`. The shared tracing setup (`setupTracing`) sends the AI SDK's OpenTelemetry spans to Langfuse; the API and evals each call it once, labelled by environment (`development`, `eval`). Each pipeline run is one trace, tagged with `consultId`, mode, models and prompt versions. Tracing is off when the Langfuse keys are not set.

To check that traces reach your Langfuse project, run `pnpm --filter @rekam/pipeline smoke:langfuse`. It sends one live-mode pipeline run under the `smoke` environment with a mock model (no model key needed) and reads it back from the Langfuse API. Add `--real --model <provider:model>` to call a real model.

## CI and automation

- **CI** (`.github/workflows/ci.yml`): format, lint, typecheck, prompt-version check, unit tests and build, then Playwright.
- **Pullfrog** (`.github/workflows/pullfrog.yml`): an AI coding agent triggered from the Pullfrog console. It needs the Pullfrog GitHub App installed and an `ANTHROPIC_API_KEY`.
- **Git hooks** (husky): pre-commit runs oxlint and oxfmt on staged files. Pre-push runs typecheck and the prompt-version check.

## Roadmap

See the 14-day build order in [`docs/PRD.md`](docs/PRD.md#build-order-ai-first). Out of scope: real patient data, authentication, voice consults, AI-generated prescriptions, and diagnoses outside the 144 FKTP list.
