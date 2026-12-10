#!/usr/bin/env -S npx tsx
/** Standalone entry point for external MCP clients (e.g. Claude Desktop). */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createPgvectorSearcherFromEnv } from "@rekam/rag";
import { createMedicalServer } from "./server.ts";

const icdSearcher = createPgvectorSearcherFromEnv(process.env);
await createMedicalServer({ icdSearcher }).connect(new StdioServerTransport());
