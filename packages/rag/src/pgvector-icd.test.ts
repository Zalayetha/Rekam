import { describe, expect, it, vi } from "vitest";
import {
  createPgvectorIcdSearcher,
  createPgvectorSearcherFromEnv,
  formatPgvectorLiteral,
  ingestFktpToPgvector,
  PGVECTOR_ICD_TABLE,
  type SqlQueryFn,
} from "./pgvector-icd.ts";

describe("pgvector-icd", () => {
  it("formats pgvector literals and rejects non-finite numbers", () => {
    expect(formatPgvectorLiteral([0.1, -0.25, 3])).toBe("[0.1,-0.25,3]");
    expect(() => formatPgvectorLiteral([0.1, Number.NaN])).toThrow("non-finite");
  });

  it("rejects invalid table identifiers", () => {
    const queryFn = vi.fn<SqlQueryFn>().mockResolvedValue([]);
    const embed = vi.fn<(texts: string[]) => Promise<number[][]>>().mockResolvedValue([[0.1]]);
    expect(() =>
      createPgvectorIcdSearcher({ table: "icd10; DROP TABLE consult", queryFn, embed }),
    ).toThrow("Invalid Postgres table name");
  });

  it("executes hybrid dense + full-text RRF SQL query and validates candidates", async () => {
    const queryFn = vi.fn<SqlQueryFn>().mockResolvedValue([
      {
        code: "A91",
        description: "Dengue haemorrhagic fever",
        indonesian_name: "Demam Berdarah Dengue (DBD)",
        scope: "fktp_emergency_referral",
        score: "0.0328",
      },
    ]);
    const embed = vi
      .fn<(texts: string[]) => Promise<number[][]>>()
      .mockResolvedValue([[0.1, 0.2, 0.3]]);

    const searcher = createPgvectorIcdSearcher({ queryFn, embed });
    const candidates = await searcher.search("demam berdarah gusi berdarah", 5);

    expect(candidates).toEqual([
      {
        code: "A91",
        description: "Dengue haemorrhagic fever",
        indonesianName: "Demam Berdarah Dengue (DBD)",
        scope: "fktp_emergency_referral",
        score: 0.0328,
      },
    ]);

    expect(queryFn).toHaveBeenCalledTimes(1);
    const [sql, params] = queryFn.mock.calls[0] ?? [];
    expect(sql).toContain("embedding <=> $1::vector");
    expect(sql).toContain("plainto_tsquery('simple', $2)");
    expect(sql).toContain("FULL OUTER JOIN lexical");
    expect(params).toEqual(["[0.1,0.2,0.3]", "demam berdarah gusi berdarah", 20, 5]);
  });

  it("returns empty array for blank query without calling embedder or SQL", async () => {
    const queryFn = vi.fn<SqlQueryFn>().mockResolvedValue([]);
    const embed = vi.fn<(texts: string[]) => Promise<number[][]>>().mockResolvedValue([]);
    const searcher = createPgvectorIcdSearcher({ queryFn, embed });

    expect(await searcher.search("   ")).toEqual([]);
    expect(embed).not.toHaveBeenCalled();
    expect(queryFn).not.toHaveBeenCalled();
  });

  it("ingestFktpToPgvector creates extension, table, indexes, and upserts entries", async () => {
    const queryFn = vi.fn<SqlQueryFn>().mockResolvedValue([]);
    const embed = vi
      .fn<(texts: string[]) => Promise<number[][]>>()
      .mockImplementation(async (texts) => texts.map(() => [0.5, 0.25, 0.75]));

    const result = await ingestFktpToPgvector({
      queryFn,
      embed,
      entries: [
        {
          code: "J06.9",
          description: "Acute upper respiratory infection, unspecified",
          indonesianName: "ISPA",
          synonyms: ["batuk pilek"],
          scope: "fktp_144",
        },
      ],
    });

    expect(result).toEqual({ table: PGVECTOR_ICD_TABLE, upsertedCount: 1 });
    expect(queryFn).toHaveBeenCalledTimes(5);
    expect(queryFn.mock.calls[0]?.[0]).toBe("CREATE EXTENSION IF NOT EXISTS vector");
    expect(queryFn.mock.calls[1]?.[0]).toContain(
      `CREATE TABLE IF NOT EXISTS ${PGVECTOR_ICD_TABLE}`,
    );
    expect(queryFn.mock.calls[1]?.[0]).toContain("embedding vector(3) NOT NULL");
    expect(queryFn.mock.calls[2]?.[0]).toContain("USING GIN (search_tsv)");
    expect(queryFn.mock.calls[3]?.[0]).toContain("USING hnsw (embedding vector_cosine_ops)");

    const [upsertSql, upsertParams] = queryFn.mock.calls[4] ?? [];
    expect(upsertSql).toContain(`INSERT INTO ${PGVECTOR_ICD_TABLE}`);
    expect(upsertSql).toContain("ON CONFLICT (code) DO UPDATE");
    expect(upsertParams?.[0]).toBe("J06.9");
    expect(upsertParams?.[6]).toBe("[0.5,0.25,0.75]");
  });

  it("createPgvectorSearcherFromEnv returns undefined unless DATABASE_URL and embedding key are set", () => {
    expect(createPgvectorSearcherFromEnv({})).toBeUndefined();
    expect(
      createPgvectorSearcherFromEnv({ DATABASE_URL: "postgres://user:pass@host/db" }),
    ).toBeUndefined();
    expect(createPgvectorSearcherFromEnv({ OPENAI_API_KEY: "sk-test" })).toBeUndefined();
    expect(
      createPgvectorSearcherFromEnv({
        DATABASE_URL: "postgres://user:pass@host/db",
        OPENAI_API_KEY: "sk-test",
      }),
    ).toBeDefined();
    expect(
      createPgvectorSearcherFromEnv({
        DATABASE_URL: "postgres://user:pass@host/db",
        EMBEDDING_BASE_URL: "https://openrouter.ai/api/v1",
        EMBEDDING_API_KEY: "sk-or-test",
        EMBEDDING_MODEL: "openai/text-embedding-3-small",
      }),
    ).toBeDefined();
  });
});
