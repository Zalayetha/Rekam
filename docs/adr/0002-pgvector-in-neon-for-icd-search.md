# Use pgvector in Neon for ICD-10 hybrid search

Rekam uses Neon Postgres with `pgvector` and Postgres full-text search (`simple` dictionary, combined via Reciprocal Rank Fusion) as the active hybrid retrieval backend for ICD-10 search across the API, evals runner, and MCP server. We originally planned on Qdrant Cloud, but cannot use Qdrant Cloud for this deployment. Because `apps/api` deploys to Cloudflare Workers and already connects to Neon over HTTP (`@neondatabase/serverless`), putting the small FKTP ICD-10 catalog (237 entries, and tens of thousands at most if expanded) in Neon avoids operating a separate container host while keeping hybrid search working in both local dev and production.

Both connectors live as separate modules in `@rekam/rag` (`pgvector-icd.ts` and `qdrant-icd.ts`) behind the shared `IcdSearcher` interface, so Qdrant remains available if we ever move to a dedicated vector cluster. Runtime hosts always instantiate `createPgvectorSearcherFromEnv` (falling back to the offline `local-bm25` searcher when `DATABASE_URL` or embedding credentials are absent).

## Considered options

- **Self-host Qdrant in Docker.** Rejected as the active backend: works locally with zero code changes, but Cloudflare Workers cannot reach a local container and self-hosting Qdrant in production would add a VPS/container platform, persistent volume management, and another secret to manage.
- **Remove the Qdrant connector entirely.** Rejected: keeping `qdrant-icd.ts` as a separate module behind `IcdSearcher` costs almost nothing and preserves an easy exit path if the catalog grows to require a dedicated vector engine.

## Consequences

- `icd10_catalog` is created and upserted idempotently by `pnpm --filter @rekam/rag ingest:icd10` (using `DATABASE_URL_UNPOOLED` when set) rather than Drizzle migrations, so the `vector(N)` column adapts to any configured `EMBEDDING_MODEL` and PGlite unit tests in `@rekam/db` do not require the `vector` extension.
- All runtime hosts (`apps/api`, `packages/evals`, `packages/mcp-medical`) wire `createPgvectorSearcherFromEnv` unconditionally; `QDRANT_URL` is no longer read at runtime.
