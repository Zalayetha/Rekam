import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  buildFhirBundleInputSchema,
  buildSatusehatFhirBundle,
  fhirBundleOutputSchema,
} from "./fhir-bundle.ts";
import {
  createLocalIcdSearcher,
  icdSearchCandidateSchema,
  type IcdSearcher,
} from "./icd-searcher.ts";

export const SERVER_NAME = "rekam-medical";
export const SERVER_VERSION = "0.0.0";

export const searchIcd10InputSchema = z.object({
  query: z.string().min(1, "Query must not be empty"),
  limit: z.number().int().min(1).max(25).default(10),
});

export const searchIcd10OutputSchema = z.object({
  candidates: z.array(icdSearchCandidateSchema),
});

export interface MedicalServerOptions {
  icdSearcher?: IcdSearcher;
}

/**
 * Builds the Rekam medical MCP server exposing core clinical tools:
 * `search_icd10` and `build_fhir_bundle`.
 */
export function createMedicalServer(options: MedicalServerOptions = {}): McpServer {
  const icdSearcher = options.icdSearcher ?? createLocalIcdSearcher();
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    "search_icd10",
    {
      title: "Search FKTP WHO ICD-10",
      description:
        "Searches the curated Kemenkes PPK-1 FKTP WHO ICD-10 diagnosis catalog (Indonesian clinical terms, patient slang, and English descriptions) and returns candidate codes.",
      inputSchema: {
        query: searchIcd10InputSchema.shape.query,
        limit: searchIcd10InputSchema.shape.limit.optional(),
      },
      outputSchema: {
        candidates: searchIcd10OutputSchema.shape.candidates,
      },
    },
    async ({ query, limit }) => {
      const candidates = await icdSearcher.search(query, limit ?? 10);
      const structuredContent = { candidates };
      return {
        content: [{ type: "text", text: JSON.stringify(structuredContent) }],
        structuredContent,
      };
    },
  );

  server.registerTool(
    "build_fhir_bundle",
    {
      title: "Build SATUSEHAT FHIR R4 Bundle",
      description:
        "Converts a signed SOAP note and accepted WHO ICD-10 diagnoses into a FHIR R4 Document Bundle (Composition, Encounter, Condition) following SATUSEHAT conventions.",
      inputSchema: buildFhirBundleInputSchema.shape,
      outputSchema: fhirBundleOutputSchema.shape,
    },
    async (input) => {
      const bundle = buildSatusehatFhirBundle(input);
      const structuredContent = { bundle };
      return {
        content: [{ type: "text", text: JSON.stringify(structuredContent) }],
        structuredContent,
      };
    },
  );

  return server;
}
