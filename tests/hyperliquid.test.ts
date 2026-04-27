import { describe, expect, it } from "vitest";
import { HyperliquidClient, assertPreflightValid, signaturePayloadToParts } from "../src/services/hyperliquid.js";

const TEST_PRIVATE_KEY = "0x59c6995e998f97a5a0044966f094538a5be5e9e74e01018b7c2e7e5f2f5b7e4d";

describe("HyperliquidClient", () => {
  it("converts EVM signatures into r/s/v payloads", () => {
    const signature = `0x${"1".repeat(64)}${"2".repeat(64)}1b` as `0x${string}`;
    expect(signaturePayloadToParts(signature)).toEqual({
      r: `0x${"1".repeat(64)}`,
      s: `0x${"2".repeat(64)}`,
      v: 27
    });
  });

  it("builds, signs, and sends exchange actions", async () => {
    const calls: Array<{ url: string; body?: unknown }> = [];
    const client = new HyperliquidClient({
      baseUrl: "https://example.test",
      fetch: async (url, init) => {
        calls.push({
          url: String(url),
          body: init?.body ? JSON.parse(String(init.body)) : undefined
        });

        if (calls.length === 1) {
          return new Response(
            JSON.stringify({
              nonce: 123,
              action: { type: "order", orders: [] },
              typedData: {
                domain: { name: "HyperTrade Test", version: "1", chainId: 1 },
                types: {
                  Mail: [{ name: "contents", type: "string" }]
                },
                primaryType: "Mail",
                message: { contents: "sign me" }
              }
            }),
            { status: 200 }
          );
        }

        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
    });

    await expect(
      client.buildSignSend({
        privateKey: TEST_PRIVATE_KEY,
        action: { type: "order", orders: [] }
      })
    ).resolves.toEqual({ success: true });

    expect(calls).toHaveLength(2);
    expect(calls[1]!.body).toMatchObject({
      action: { type: "order", orders: [] },
      nonce: 123,
      signature: {
        r: expect.stringMatching(/^0x[0-9a-f]{64}$/),
        s: expect.stringMatching(/^0x[0-9a-f]{64}$/),
        v: expect.any(Number)
      }
    });
  });

  it("surfaces non-json API error bodies", async () => {
    const client = new HyperliquidClient({
      baseUrl: "https://example.test",
      fetch: async () => new Response("Not found", { status: 404, statusText: "Not Found" })
    });

    await expect(client.getOpenOrders("0x1111111111111111111111111111111111111111")).rejects.toThrow(
      "Hyperliquid API error (404): Not found"
    );
  });

  it("passes explicit slippage through preflight and build/send for market actions", async () => {
    const bodies: unknown[] = [];
    const client = new HyperliquidClient({
      baseUrl: "https://example.test",
      fetch: async (_url, init) => {
        bodies.push(init?.body ? JSON.parse(String(init.body)) : undefined);
        if (bodies.length === 1) {
          return new Response(JSON.stringify({ valid: true }), { status: 200 });
        }
        if (bodies.length === 2) {
          return new Response(
            JSON.stringify({
              nonce: 456,
              action: { type: "order", orders: [{ asset: "BTC", side: "buy", size: "0.001", tif: "market" }] },
              typedData: {
                domain: { name: "HyperTrade Test", version: "1", chainId: 1 },
                types: { Mail: [{ name: "contents", type: "string" }] },
                primaryType: "Mail",
                message: { contents: "sign me" }
              }
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
    });

    const action = { type: "order", orders: [{ asset: "BTC", side: "buy", size: "0.001", tif: "market" }] };
    await expect(client.preflight(action, { slippage: 0.03 })).resolves.toEqual({ valid: true });
    await expect(client.buildSignSend({ privateKey: TEST_PRIVATE_KEY, action, options: { slippage: 0.03 } })).resolves.toEqual({
      success: true
    });

    expect(bodies).toHaveLength(3);
    expect(bodies[0]).toMatchObject({ action, slippage: 0.03 });
    expect(bodies[1]).toMatchObject({ action, slippage: 0.03 });
    expect(bodies[2]).toMatchObject({ nonce: 456, slippage: 0.03 });
  });

  it("rejects failed preflight responses before signing", () => {
    expect(() => assertPreflightValid({ valid: false, errors: [{ message: "insufficient margin" }] })).toThrow(
      /insufficient margin/
    );
  });
});
