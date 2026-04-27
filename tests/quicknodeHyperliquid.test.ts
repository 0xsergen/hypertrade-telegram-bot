import { describe, expect, it } from "vitest";
import { QuicknodeHyperliquidClient, toHypercoreUrl } from "../src/services/quicknodeHyperliquid.js";

describe("QuicknodeHyperliquidClient", () => {
  it("normalizes Quicknode endpoint URLs to /hypercore", () => {
    expect(toHypercoreUrl("https://example.quiknode.pro/token/")).toBe("https://example.quiknode.pro/token/hypercore");
    expect(toHypercoreUrl("https://example.quiknode.pro/token/evm")).toBe("https://example.quiknode.pro/token/hypercore");
    expect(toHypercoreUrl("https://example.quiknode.pro/token/hypercore")).toBe("https://example.quiknode.pro/token/hypercore");
  });

  it("calls hl_portfolioState with ALL_DEXES", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const client = new QuicknodeHyperliquidClient({
      rpcUrl: "https://example.quiknode.pro/token/",
      fetch: async (url, init) => {
        calls.push({
          url: String(url),
          body: JSON.parse(String(init?.body)) as Record<string, unknown>
        });
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            result: {
              clearinghouseState: {},
              spotClearinghouseState: { balances: [] },
              userAbstraction: "unifiedAccount"
            },
            id: 1
          }),
          { status: 200 }
        );
      }
    });

    await expect(client.portfolioState("0x1111111111111111111111111111111111111111")).resolves.toMatchObject({
      userAbstraction: "unifiedAccount"
    });
    expect(calls[0]).toEqual({
      url: "https://example.quiknode.pro/token/hypercore",
      body: {
        jsonrpc: "2.0",
        method: "hl_portfolioState",
        params: {
          user: "0x1111111111111111111111111111111111111111",
          dex: "ALL_DEXES"
        },
        id: 1
      }
    });
  });

  it("requires a configured Quicknode RPC URL", async () => {
    const client = new QuicknodeHyperliquidClient({});
    await expect(client.portfolioState("0x1111111111111111111111111111111111111111")).rejects.toThrow(
      "QUICKNODE_HYPERLIQUID_RPC_URL"
    );
  });
});
