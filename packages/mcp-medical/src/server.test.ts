import {
  createPgvectorIcdSearcher,
  createQdrantIcdSearcher,
  deterministicUuid,
  ingestFktpToQdrant,
  QDRANT_ICD_COLLECTION,
  type SqlQueryFn,
  whoIcdCodeSchema,
} from "@rekam/rag";
import { describe, expect, it, vi } from "vitest";
import { createInProcessClient } from "./client.ts";
import { fhirBundleOutputSchema } from "./fhir-bundle.ts";
import { searchIcd10OutputSchema, SERVER_NAME } from "./server.ts";

function parseToolJson<T>(
  result: Awaited<ReturnType<Awaited<ReturnType<typeof createInProcessClient>>["callTool"]>>,
): T {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  const textPart = content.find((c) => c.type === "text" && typeof c.text === "string");
  if (!textPart?.text) throw new Error("Tool returned no text content");
  return JSON.parse(textPart.text) as T;
}

describe("mcp-medical server", () => {
  it("connects over the in-memory transport", async () => {
    const client = await createInProcessClient();
    expect(client.getServerVersion()?.name).toBe(SERVER_NAME);
    await client.close();
  });

  it("search_icd10 retrieves valid WHO ICD-10 candidates for informal Indonesian symptoms", async () => {
    const client = await createInProcessClient();
    try {
      const dengueRes = await client.callTool({
        name: "search_icd10",
        arguments: { query: "panas tinggi 4 hari gusi berdarah nyeri ulu hati", limit: 5 },
      });
      const dengue = searchIcd10OutputSchema.parse(parseToolJson(dengueRes));
      expect(dengue.candidates.length).toBeGreaterThan(0);
      expect(dengue.candidates.length).toBeLessThanOrEqual(5);
      expect(dengue.candidates.some((c) => c.code === "A91" || c.code === "A90")).toBe(true);
      for (const c of dengue.candidates) {
        expect(whoIcdCodeSchema.safeParse(c.code).success).toBe(true);
      }

      const utiRes = await client.callTool({
        name: "search_icd10",
        arguments: { query: "anyang-anyangan perih saat buang air kecil", limit: 5 },
      });
      const uti = searchIcd10OutputSchema.parse(parseToolJson(utiRes));
      expect(uti.candidates.some((c) => c.code === "N39.0")).toBe(true);

      const diarrheaRes = await client.callTool({
        name: "search_icd10",
        arguments: { query: "anak mencret cair 8 kali lemes", limit: 5 },
      });
      const diarrhea = searchIcd10OutputSchema.parse(parseToolJson(diarrheaRes));
      expect(diarrhea.candidates.some((c) => c.code === "A09")).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("search_icd10 with pgvector hybrid searcher executes RRF query and validates candidates", async () => {
    const queryFn = vi.fn<SqlQueryFn>().mockResolvedValue([
      {
        code: "A91",
        description: "Dengue haemorrhagic fever",
        indonesian_name: "Demam Berdarah Dengue (DBD)",
        scope: "fktp_emergency_referral",
        score: "0.0328",
      },
    ]);
    const embedMock = vi
      .fn<(texts: string[]) => Promise<number[][]>>()
      .mockResolvedValue([[0.1, 0.2, 0.3]]);

    const searcher = createPgvectorIcdSearcher({ queryFn, embed: embedMock });
    const client = await createInProcessClient({ icdSearcher: searcher });
    try {
      const res = await client.callTool({
        name: "search_icd10",
        arguments: { query: "demam berdarah gusi berdarah", limit: 3 },
      });
      const parsed = searchIcd10OutputSchema.parse(parseToolJson(res));
      expect(parsed.candidates).toEqual([
        {
          code: "A91",
          description: "Dengue haemorrhagic fever",
          indonesianName: "Demam Berdarah Dengue (DBD)",
          scope: "fktp_emergency_referral",
          score: 0.0328,
        },
      ]);
      expect(queryFn).toHaveBeenCalledTimes(1);
    } finally {
      await client.close();
    }
  });

  it("search_icd10 with Qdrant hybrid searcher sends dense + sparse RRF prefetch query and validates candidates", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          result: {
            points: [
              {
                id: deterministicUuid("icd10:A91"),
                score: 0.91,
                payload: {
                  code: "A91",
                  description: "Dengue haemorrhagic fever",
                  indonesianName: "Demam Berdarah Dengue (DBD)",
                  scope: "fktp_emergency_referral",
                },
              },
            ],
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const embedMock = vi
      .fn<(texts: string[]) => Promise<number[][]>>()
      .mockResolvedValue([[0.1, 0.2, 0.3]]);

    const searcher = createQdrantIcdSearcher({
      qdrantUrl: "https://qdrant.example.test",
      qdrantApiKey: "test-key",
      embed: embedMock,
      fetchFn: fetchMock,
    });

    const client = await createInProcessClient({ icdSearcher: searcher });
    try {
      const res = await client.callTool({
        name: "search_icd10",
        arguments: { query: "demam berdarah gusi berdarah", limit: 3 },
      });
      const parsed = searchIcd10OutputSchema.parse(parseToolJson(res));
      expect(parsed.candidates).toEqual([
        {
          code: "A91",
          description: "Dengue haemorrhagic fever",
          indonesianName: "Demam Berdarah Dengue (DBD)",
          scope: "fktp_emergency_referral",
          score: 0.91,
        },
      ]);

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url, init] = fetchMock.mock.calls[0] ?? [];
      expect(String(url)).toBe(
        `https://qdrant.example.test/collections/${QDRANT_ICD_COLLECTION}/points/query`,
      );
      const body = JSON.parse(String(init?.body)) as {
        prefetch: { using: string }[];
        query: { fusion: string };
        limit: number;
      };
      expect(body.prefetch.map((p) => p.using)).toEqual(["dense", "sparse"]);
      expect(body.query).toEqual({ fusion: "rrf" });
      expect(body.limit).toBe(3);
    } finally {
      await client.close();
    }
  });

  it("ingestFktpToQdrant creates dense+sparse collection, upserts stable UUID points, and tolerates 409 re-runs", async () => {
    let call = 0;
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      call += 1;
      // Simulate collection already existing (409) on first call, ok on upsert
      const status = call === 1 ? 409 : 200;
      return new Response(JSON.stringify({ status: status === 409 ? "already_exists" : "ok" }), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    });
    const embedMock = vi
      .fn<(texts: string[]) => Promise<number[][]>>()
      .mockImplementation(async (texts) => texts.map(() => [0.5, 0.25, 0.75]));

    const result = await ingestFktpToQdrant({
      qdrantUrl: "https://qdrant.example.test",
      qdrantApiKey: "test-key",
      embed: embedMock,
      fetchFn: fetchMock,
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

    expect(result).toEqual({ collection: QDRANT_ICD_COLLECTION, upsertedCount: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const [createUrl, createInit] = fetchMock.mock.calls[0] ?? [];
    expect(String(createUrl)).toBe(
      `https://qdrant.example.test/collections/${QDRANT_ICD_COLLECTION}`,
    );
    expect(JSON.parse(String(createInit?.body))).toEqual({
      vectors: { dense: { size: 3, distance: "Cosine" } },
      sparse_vectors: { sparse: { modifier: "idf" } },
    });

    const [upsertUrl, upsertInit] = fetchMock.mock.calls[1] ?? [];
    expect(String(upsertUrl)).toBe(
      `https://qdrant.example.test/collections/${QDRANT_ICD_COLLECTION}/points?wait=true`,
    );
    const upsertBody = JSON.parse(String(upsertInit?.body)) as {
      points: {
        id: string;
        vector: { dense: number[]; sparse: { indices: number[]; values: number[] } };
        payload: { code: string };
      }[];
    };
    expect(upsertBody.points[0]?.id).toBe(deterministicUuid("icd10:J06.9"));
    expect(upsertBody.points[0]?.vector.dense).toEqual([0.5, 0.25, 0.75]);
    expect(upsertBody.points[0]?.vector.sparse.indices.length).toBeGreaterThan(0);
    expect(upsertBody.points[0]?.payload.code).toBe("J06.9");
  });

  it("build_fhir_bundle produces a validated SATUSEHAT FHIR R4 Bundle with RFC 4122 UUIDs", async () => {
    const client = await createInProcessClient();
    try {
      const res = await client.callTool({
        name: "build_fhir_bundle",
        arguments: {
          consultId: "consult-001",
          signedAt: "2026-12-09T07:00:00.000Z",
          patient: { id: "patient-001", display: "Pasien Demo" },
          practitioner: { id: "practitioner-demo", display: "dr. Demo" },
          soap: {
            subjective: ["Pasien mengeluh demam 3 hari dan nyeri tenggorokan."],
            objective: ["Tidak dilakukan pemeriksaan fisik langsung (telekonsultasi teks)."],
            assessment: ["Infeksi saluran pernapasan akut (ISPA)."],
            plan: ["Istirahat cukup, hidrasi, kembali bila muncul sesak napas."],
          },
          diagnoses: [
            {
              code: "J06.9",
              description: "Acute upper respiratory infection, unspecified",
              role: "primary",
            },
          ],
        },
      });

      const { bundle } = fhirBundleOutputSchema.parse(parseToolJson(res));

      expect(bundle.resourceType).toBe("Bundle");
      expect(bundle.type).toBe("document");
      expect(bundle.entry[0]?.resource.resourceType).toBe("Composition");
      expect(bundle.entry.some((e) => e.resource.resourceType === "Encounter")).toBe(true);

      const conditionEntry = bundle.entry.find((e) => e.resource.resourceType === "Condition");
      if (conditionEntry?.resource.resourceType !== "Condition") {
        throw new Error("Expected a Condition resource in bundle");
      }
      expect(conditionEntry.resource.code.coding[0]).toMatchObject({
        system: "http://hl7.org/fhir/sid/icd-10",
        code: "J06.9",
      });

      const composition = bundle.entry[0]?.resource;
      if (composition?.resourceType !== "Composition") {
        throw new Error("Expected Composition as first bundle entry");
      }
      expect(composition.section.map((s) => s.title)).toEqual([
        "Subjective",
        "Objective",
        "Assessment",
        "Plan",
      ]);
    } finally {
      await client.close();
    }
  });
});
