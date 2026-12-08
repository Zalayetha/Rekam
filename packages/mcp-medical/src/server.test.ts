import { describe, expect, it } from "vitest";
import { createInProcessClient } from "./client.ts";
import { SERVER_NAME } from "./server.ts";

describe("mcp-medical server", () => {
  it("connects over the in-memory transport", async () => {
    const client = await createInProcessClient();
    expect(client.getServerVersion()?.name).toBe(SERVER_NAME);
    await client.close();
  });
});
