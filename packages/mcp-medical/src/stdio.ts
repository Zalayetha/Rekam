#!/usr/bin/env -S npx tsx
/** Standalone entry point for external MCP clients (e.g. Claude Desktop). */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createMedicalServer } from "./server.ts";

await createMedicalServer().connect(new StdioServerTransport());
