import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export const SERVER_NAME = "rekam-medical";
export const SERVER_VERSION = "0.0.0";

/**
 * Builds the Rekam medical MCP server. Tools to register here:
 * search_icd10, lookup_drug, check_interactions, build_fhir_bundle,
 * each with a zod input and output schema.
 */
export function createMedicalServer(): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });
  return server;
}
