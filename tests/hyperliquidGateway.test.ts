import { describe, expect, it } from "vitest";
import { HyperliquidGateway, isTradeIntent, type TradeIntent } from "../src/services/hyperliquidGateway.js";

const USER = "0x1111111111111111111111111111111111111111" as const;
const PRIVATE_KEY = "0x59c6995e998f97a5a0044966f094538a5be5e9e74e01018b7c2e7e5f2f5b7e4d" as const;

describe("HyperliquidGateway", () => {
  it("resolves USD notional orders to SDK size and disables auto approval", async () => {
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const preflightCalls: Array<{ action: unknown; options: unknown }> = [];
    const optionsSeen: Array<Record<string, unknown>> = [];
    const gateway = new HyperliquidGateway({
      endpoint: "https://example.quiknode.pro/token/",
      preflightClient: mockPreflight(preflightCalls),
      sdkFactory: (_endpoint, options) => {
        optionsSeen.push(options);
        return mockSdk(calls);
      },
      minUsdNotional: 9
    });
    const intent: TradeIntent = {
      kind: "order",
      asset: "BTC",
      side: "buy",
      sizingMode: "notional",
      notionalUsd: "10",
      tif: "market",
      slippage: 0.03
    };

    await expect(gateway.preflight(intent, USER)).resolves.toMatchObject({ valid: true });
    await gateway.execute(intent, USER, PRIVATE_KEY);

    expect(preflightCalls[0]).toEqual({
      action: {
        type: "order",
        orders: [
          {
            a: "BTC",
            b: true,
            p: "103000",
            s: "0.0001",
            r: false,
            t: { limit: { tif: "FrontendMarket" } }
          }
        ]
      },
      options: { slippage: 0.03 }
    });
    expect(optionsSeen.every((options) => options.autoApprove === false)).toBe(true);
    expect(optionsSeen[0]!.privateKey).toBeUndefined();
    expect(optionsSeen.some((options) => options.privateKey === PRIVATE_KEY)).toBe(true);
    expect(calls).toContainEqual({
      method: "marketBuy",
      args: ["BTC", { size: "0.0001", tif: "market", slippage: 0.03 }]
    });
  });

  it("uses SDK size for base-size orders and rounds to szDecimals", async () => {
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const preflightCalls: Array<{ action: unknown; options: unknown }> = [];
    const gateway = new HyperliquidGateway({
      preflightClient: mockPreflight(preflightCalls),
      sdkFactory: () => mockSdk(calls)
    });
    const intent: TradeIntent = {
      kind: "order",
      asset: "ETH",
      side: "sell",
      sizingMode: "base",
      size: "0.50001",
      price: "3800",
      tif: "gtc"
    };

    await gateway.preflight(intent, USER);
    await gateway.execute(intent, USER, PRIVATE_KEY);

    expect(preflightCalls[0]).toEqual({
      action: {
        type: "order",
        orders: [
          {
            a: "ETH",
            b: false,
            p: "3800",
            s: "0.5",
            r: false,
            t: { limit: { tif: "Gtc" } }
          }
        ]
      },
      options: {}
    });
    expect(calls).toContainEqual({
      method: "sell",
      args: ["ETH", { size: "0.5", price: "3800", tif: "gtc" }]
    });
  });

  it("rejects too-small notionals with actionable guidance before signing", async () => {
    const optionsSeen: Array<Record<string, unknown>> = [];
    const gateway = new HyperliquidGateway({
      preflightClient: mockPreflight([]),
      sdkFactory: (_endpoint, options) => {
        optionsSeen.push(options);
        return mockSdk([]);
      }
    });

    await expect(
      gateway.preflight(
        {
          kind: "order",
          asset: "BTC",
          side: "buy",
          sizingMode: "notional",
          notionalUsd: "1",
          tif: "market"
        },
        USER
      )
    ).rejects.toThrow(/Try \/buy BTC \$/);
    expect(optionsSeen.every((options) => options.privateKey === undefined)).toBe(true);
  });

  it("rejects $10 notional when worst-case slippage drops below the floor", async () => {
    const gateway = new HyperliquidGateway({
      preflightClient: mockPreflight([]),
      sdkFactory: () => mockSdk([])
    });

    await expect(
      gateway.preflight(
        {
          kind: "order",
          asset: "BTC",
          side: "buy",
          sizingMode: "notional",
          notionalUsd: "10",
          tif: "market",
          slippage: 0.03
        },
        USER
      )
    ).rejects.toThrow(/worst-case fill at 3.00% slippage/);
  });

  it("accepts the slippage-adjusted minimum USD notional", async () => {
    const preflightCalls: Array<{ action: unknown; options: unknown }> = [];
    const gateway = new HyperliquidGateway({
      preflightClient: mockPreflight(preflightCalls),
      sdkFactory: () => mockSdk([])
    });

    await expect(
      gateway.preflight(
        {
          kind: "order",
          asset: "BTC",
          side: "buy",
          sizingMode: "notional",
          notionalUsd: "11",
          tif: "market",
          slippage: 0.03
        },
        USER
      )
    ).resolves.toMatchObject({ valid: true });
    expect(preflightCalls).toHaveLength(1);
  });

  it("resolves the order exactly once across preflight and execute", async () => {
    let mid = 100000;
    const midCalls: number[] = [];
    let marketsHits = 0;
    const sdkCalls: Array<{ method: string; args: unknown[] }> = [];

    const sdk = {
      ...mockSdk(sdkCalls),
      markets: async () => {
        marketsHits += 1;
        return { perps: [{ name: "BTC", szDecimals: 5 }], spot: [] };
      },
      getMid: async (_asset: string) => {
        midCalls.push(mid);
        const value = mid;
        mid += 5000;
        return value;
      }
    };

    const gateway = new HyperliquidGateway({
      preflightClient: mockPreflight([]),
      sdkFactory: () => sdk
    });

    const intent: TradeIntent = {
      kind: "order",
      asset: "BTC",
      side: "buy",
      sizingMode: "notional",
      notionalUsd: "100",
      tif: "market",
      slippage: 0.03
    };

    await gateway.preflight(intent, USER);
    await gateway.execute(intent, USER, PRIVATE_KEY);

    expect(midCalls).toHaveLength(1);
    expect(marketsHits).toBe(1);
    const executeCall = sdkCalls.find((call) => call.method === "marketBuy");
    expect(executeCall).toBeDefined();
    expect(executeCall!.args[1]).toMatchObject({ size: "0.001" });
  });

  it("requires szDecimals from market metadata", async () => {
    const sdk = {
      ...mockSdk([]),
      markets: async () => ({ perps: [{ name: "BTC" }], spot: [] })
    };
    const gateway = new HyperliquidGateway({
      preflightClient: mockPreflight([]),
      sdkFactory: () => sdk
    });

    await expect(
      gateway.preflight(
        {
          kind: "order",
          asset: "BTC",
          side: "buy",
          sizingMode: "notional",
          notionalUsd: "100",
          tif: "market"
        },
        USER
      )
    ).rejects.toThrow(/Missing szDecimals for BTC/);
  });

  it("rounds partial close size to the asset's szDecimals", async () => {
    const sdkCalls: Array<{ method: string; args: unknown[] }> = [];
    const sdk = {
      ...mockSdk(sdkCalls),
      markets: async () => ({ perps: [{ name: "BTC", szDecimals: 3 }], spot: [] }),
      info: {
        ...mockSdk([]).info,
        clearinghouseState: async () => ({
          marginSummary: {},
          crossMarginSummary: {},
          assetPositions: [{ position: { coin: "BTC", szi: "0.123456" } }]
        })
      }
    };
    const gateway = new HyperliquidGateway({
      preflightClient: mockPreflight([]),
      sdkFactory: () => sdk
    });

    await gateway.execute(
      { kind: "close", asset: "BTC", fraction: 0.5, slippage: 0.03 },
      USER,
      PRIVATE_KEY
    );

    const sellCall = sdkCalls.find((call) => call.method === "sell");
    expect(sellCall).toBeDefined();
    expect((sellCall!.args[1] as Record<string, unknown>).size).toBe("0.061");
    expect((sellCall!.args[1] as Record<string, unknown>).reduceOnly).toBe(true);
  });
});

describe("isTradeIntent", () => {
  it("accepts current intent shapes", () => {
    expect(isTradeIntent({ kind: "order", asset: "BTC" })).toBe(true);
    expect(isTradeIntent({ kind: "close", asset: "BTC" })).toBe(true);
    expect(isTradeIntent({ kind: "cancel", selector: { type: "all" } })).toBe(true);
  });

  it("rejects legacy and malformed payloads", () => {
    expect(isTradeIntent({ type: "order", orders: [] })).toBe(false);
    expect(isTradeIntent({ type: "closePosition", asset: "BTC" })).toBe(false);
    expect(isTradeIntent(null)).toBe(false);
    expect(isTradeIntent("order")).toBe(false);
  });
});

function mockPreflight(calls: Array<{ action: unknown; options: unknown }>) {
  return {
    preflight: async (action: unknown, options: unknown) => {
      calls.push({ action, options });
      return { valid: true };
    }
  };
}

function mockSdk(calls: Array<{ method: string; args: unknown[] }>) {
  return {
    approvalStatus: async () => ({ approved: true, canTradePerps: true }),
    approveBuilderFee: async (maxFee?: string) => {
      calls.push({ method: "approveBuilderFee", args: [maxFee] });
      return { ok: true };
    },
    markets: async () => ({ perps: [{ name: "BTC", szDecimals: 5 }, { name: "ETH", szDecimals: 4 }], spot: [] }),
    getMid: async (asset: string) => (asset === "ETH" ? 3800 : 100000),
    preflight: async (...args: unknown[]) => {
      calls.push({ method: "preflight", args });
      return { valid: true };
    },
    marketBuy: async (...args: unknown[]) => {
      calls.push({ method: "marketBuy", args });
      return { status: "filled" };
    },
    marketSell: async (...args: unknown[]) => {
      calls.push({ method: "marketSell", args });
      return { status: "filled" };
    },
    buy: async (...args: unknown[]) => {
      calls.push({ method: "buy", args });
      return { status: "resting" };
    },
    sell: async (...args: unknown[]) => {
      calls.push({ method: "sell", args });
      return { status: "resting" };
    },
    closePosition: async (...args: unknown[]) => {
      calls.push({ method: "closePosition", args });
      return { status: "filled" };
    },
    cancel: async (...args: unknown[]) => {
      calls.push({ method: "cancel", args });
      return { ok: true };
    },
    cancelAll: async (...args: unknown[]) => {
      calls.push({ method: "cancelAll", args });
      return { ok: true };
    },
    openOrders: async () => ({ orders: [{ coin: "BTC", oid: 123 }] }),
    info: {
      clearinghouseState: async () => ({
        marginSummary: {},
        crossMarginSummary: {},
        assetPositions: [{ position: { coin: "BTC", szi: "0.01" } }]
      }),
      spotClearinghouseState: async () => ({ balances: [] }),
      frontendOpenOrders: async () => [{ coin: "BTC", oid: 123 }],
      openOrders: async () => [{ coin: "BTC", oid: 123 }]
    }
  };
}
