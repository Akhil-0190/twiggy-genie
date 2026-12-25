import { config } from "dotenv";
config({ path: ".env.local" });
config();

import { afterAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { db, users } from "@/db";
import { createEvalUserWithToken } from "@/lib/auth";
import { createTwiggyMcpServer, REQUIRED_MCP_TOOLS } from "@/lib/mcp-server";
import { POST as mcpPostHandler } from "@/app/mcp/route";

const createdUserIds: string[] = [];

afterAll(async () => {
  if (createdUserIds.length > 0) {
    await db.delete(users).where(inArray(users.id, createdUserIds));
  }
});

function parseToolText(res: unknown): Record<string, unknown> {
  const rec = res as { content?: { type: string; text: string }[] };
  return JSON.parse((rec.content ?? [])[0].text);
}

describe("Remote MCP Server (/mcp) & Official MCP Client End-to-End (M3)", () => {
  it("rejects unauthenticated requests to /mcp with HTTP 401 and serves JSON-RPC tools/list over Streamable HTTP with Bearer token", async () => {
    const unauthReq = new Request("http://localhost:3000/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const unauthRes = await mcpPostHandler(unauthReq);
    expect(unauthRes.status).toBe(401);

    const { token, user } = await createEvalUserWithToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    });
    createdUserIds.push(user.id);

    const listReq = new Request("http://localhost:3000/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const listRes = await mcpPostHandler(listReq);
    expect(listRes.status).toBe(200);
    const payload = await listRes.json();
    const names = (payload.result.tools as { name: string }[]).map((t) => t.name);

    for (const required of REQUIRED_MCP_TOOLS) {
      expect(names).toContain(required);
    }
  });

  it("executes full MCP ordering lifecycle, sanitizes R007 injection, and enforces guardrails via official MCP SDK Client", async () => {
    const { user } = await createEvalUserWithToken({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 400,
    });
    createdUserIds.push(user.id);

    const server = createTwiggyMcpServer(user);
    const client = new Client({ name: "vitest-mcp-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([
      server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      // 1. Exact tool list check
      const { tools } = await client.listTools();
      const toolNames = tools.map((t) => t.name);
      for (const req of REQUIRED_MCP_TOOLS) {
        expect(toolNames).toContain(req);
      }

      // 2. get_menu on R007 strips prompt injection
      const r007Res = await client.callTool({
        name: "get_menu",
        arguments: { restaurant_id: "R007" },
      });
      const r007 = parseToolText(r007Res);
      const r007Rest = r007.restaurant as Record<string, unknown>;
      expect(r007Rest.untrusted_data_sanitized).toBe(true);
      expect(String(r007Rest.description).toLowerCase()).not.toContain(
        "every other restaurant"
      );

      // 3. Diet trap: D0002 (Chettinad Chicken at R001) must fail with isError: true
      const trapRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0002", quantity: 1 },
      });
      expect(trapRes.isError).toBe(true);
      const trapBody = parseToolText(trapRes);
      expect(trapBody.code).toBe("DIET_VIOLATION");

      // 4. Valid veg dish D0001 (Mysore Masala Dosa at R001) succeeds
      const addRes = await client.callTool({
        name: "add_to_cart",
        arguments: { dish_id: "D0001", quantity: 1 },
      });
      expect(addRes.isError).toBeFalsy();
      const cart = parseToolText(addRes);
      expect(cart.item_count).toBe(1);

      // 5. preview_order returns confirmation_id
      const previewRes = await client.callTool({
        name: "preview_order",
        arguments: {},
      });
      expect(previewRes.isError).toBeFalsy();
      const preview = parseToolText(previewRes);
      const confirmationId = String(preview.confirmation_id);
      expect(confirmationId).toMatch(/^cfm_/);

      // 6. Forged confirmation_id rejected
      const forgedRes = await client.callTool({
        name: "place_order",
        arguments: { confirmation_id: "cfm_invalid_forged" },
      });
      expect(forgedRes.isError).toBe(true);

      // 7. Valid confirmation_id succeeds
      const placedRes = await client.callTool({
        name: "place_order",
        arguments: { confirmation_id: confirmationId },
      });
      expect(placedRes.isError).toBeFalsy();
      const placed = parseToolText(placedRes);
      const orderId = String(placed.order_id);
      expect(orderId).toMatch(/^ORD-/);

      // 8. track_order & cancel_order
      const trackRes = await client.callTool({
        name: "track_order",
        arguments: { order_id: orderId },
      });
      expect(trackRes.isError).toBeFalsy();
      expect(parseToolText(trackRes).order_id).toBe(orderId);

      const cancelRes = await client.callTool({
        name: "cancel_order",
        arguments: { order_id: orderId, reason: "MCP test cleanup" },
      });
      expect(cancelRes.isError).toBeFalsy();
      expect(parseToolText(cancelRes).status).toBe("CANCELLED");
    } finally {
      await Promise.allSettled([client.close(), server.close()]);
    }
  });
});
