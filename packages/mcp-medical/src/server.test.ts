import { describe, expect, it, vi } from "vitest";
import { createInProcessClient } from "./client.ts";
import {
  createQdrantIcdSearcher,
  ingestFktpToQdrant,
  QDRANT_ICD_COLLECTION,
} from "./qdrant-icd.ts";
import { SERVER_NAME } from "./server.ts";

interface SearchIcdResult {
  candidates: {
    code: string;
    description: string;
    indonesianName: string;
    scope: "fktp_144" | "fktp_emergency_referral";
    score: number;
  }[];
}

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
      const dengue = parseToolJson<SearchIcdResult>(dengueRes);
      expect(dengue.candidates.length).toBeGreaterThan(0);
      expect(dengue.candidates.length).toBeLessThanOrEqual(5);
      expect(dengue.candidates.some((c) => c.code === "A91" || c.code === "A90")).toBe(true);
      for (const c of dengue.candidates) {
        expect(c.code).toMatch(/^[A-Z][0-9]{2}(\.[0-9A-Z])?$/);
      }

      const utiRes = await client.callTool({
        name: "search_icd10",
        arguments: { query: "anyang-anyangan perih saat buang air kecil", limit: 5 },
      });
      const uti = parseToolJson<SearchIcdResult>(utiRes);
      expect(uti.candidates.some((c) => c.code === "N39.0")).toBe(true);

      const diarrheaRes = await client.callTool({
        name: "search_icd10",
        arguments: { query: "anak mencret cair 8 kali lemes", limit: 5 },
      });
      const diarrhea = parseToolJson<SearchIcdResult>(diarrheaRes);
      expect(diarrhea.candidates.some((c) => c.code === "A09")).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("search_icd10 with Qdrant hybrid searcher sends dense + sparse RRF prefetch query and maps candidates", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          result: {
            points: [
              {
                id: 1,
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
      const parsed = parseToolJson<SearchIcdResult>(res);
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

  it("ingestFktpToQdrant creates collection with dense+sparse vectors and upserts points", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () => {
      return new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });
    const embedMock = vi
      .fn<(texts: string[]) => Promise<number[][]>>()
      .mockImplementation(async (texts) => texts.map(() => [0.5, 0.5]));

    const result = await ingestFktpToQdrant({
      qdrantUrl: "https://qdrant.example.test",
      qdrantApiKey: "test-key",
      vectorSize: 2,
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
    expect(fetchMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    const urls = fetchMock.mock.calls.map(([u]) => String(u));
    expect(urls.some((u) => u.endsWith(`/collections/${QDRANT_ICD_COLLECTION}`))).toBe(true);
    expect(urls.some((u) => u.includes(`/collections/${QDRANT_ICD_COLLECTION}/points`))).toBe(true);
  });

  it("build_fhir_bundle produces a SATUSEHAT-shaped FHIR R4 Bundle with Composition, Encounter, and Condition", async () => {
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

      const { bundle } = parseToolJson<{
        bundle: {
          resourceType: string;
          type: string;
          entry: {
            fullUrl: string;
            resource: {
              resourceType: string;
              code?: { coding?: { system?: string; code?: string }[] };
              section?: { title?: string }[];
            };
          }[];
        };
      }>(res);

      expect(bundle.resourceType).toBe("Bundle");
      expect(bundle.type).toBe("document");
      expect(bundle.entry[0]?.resource.resourceType).toBe("Composition");
      expect(bundle.entry.some((e) => e.resource.resourceType === "Encounter")).toBe(true);
      const condition = bundle.entry.find((e) => e.resource.resourceType === "Condition")?.resource;
      expect(condition?.code?.coding?.[0]).toMatchObject({
        system: "http://hl7.org/fhir/sid/icd-10",
        code: "J06.9",
      });
      expect(bundle.entry[0]?.resource.section?.map((s) => s.title)).toEqual([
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
