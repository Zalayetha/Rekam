import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMedicalServer } from "./server.ts";

/**
 * In-process MCP client wired to the medical server. Used by the pipeline in
 * tests and evals, so tool calls need no separate process.
 */
export async function createInProcessClient(): Promise<Client> {
  const server = createMedicalServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "rekam-pipeline", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}
