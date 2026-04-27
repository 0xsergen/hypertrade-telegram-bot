import { describe, expect, it } from "vitest";
import {
  escapeHtml,
  explorerAddressUrl,
  explorerTxUrl,
  extractApprovalTxHash,
  normalizeOrderResult,
  orderResultMessage,
  portfolioMessage,
  portfolioUnavailableMessage
} from "../src/bot/messages.js";
import { formatPrice } from "../src/lib/numbers.js";

describe("normalizeOrderResult", () => {
  it("strips _sdk and rawResponse and ignores rpc/wallet internals", () => {
    const payload = {
      _sdk: { wallet: { provider: { url: "https://example.quiknode.pro/secret" } } },
      rawResponse: { url: "https://example.quiknode.pro/secret" },
      asset: "BTC",
      side: "buy",
      size: "0.001",
      filledSize: "0.001",
      avgPrice: "76837",
      status: "filled",
      oid: 12345
    };
    const r = normalizeOrderResult(payload);
    expect(r).toEqual({
      oid: 12345,
      status: "filled",
      asset: "BTC",
      side: "buy",
      size: "0.001",
      filledSize: "0.001",
      avgPrice: "76837",
      price: null,
      error: undefined
    });
    expect(JSON.stringify(r)).not.toContain("quiknode");
    expect(JSON.stringify(r)).not.toContain("_sdk");
  });
});

describe("formatPrice", () => {
  it("uses adaptive precision", () => {
    expect(formatPrice(76837)).toBe("$76,837.00");
    expect(formatPrice(0.5)).toBe("$0.5000");
    expect(formatPrice(0.001234)).toBe("$0.001234");
    expect(formatPrice(2_500_000)).toMatch(/2\.5/);
    expect(formatPrice("not a number")).toBe("—");
  });
});

describe("escapeHtml", () => {
  it("escapes <, >, and &", () => {
    expect(escapeHtml("<script>")).toBe("&lt;script&gt;");
    expect(escapeHtml("a & b")).toBe("a &amp; b");
  });
});

describe("orderResultMessage", () => {
  it("renders status without dumping JSON or RPC internals", () => {
    const sdkPayload = {
      _sdk: { wallet: { provider: { url: "https://example.quiknode.pro/secret" } } },
      rawResponse: { foo: "bar" },
      status: "filled",
      asset: "BTC",
      side: "buy",
      size: "0.001",
      filledSize: "0.001",
      avgPrice: "76837",
      oid: 12345
    };
    const wallet = "0x1111111111111111111111111111111111111111";
    const text = orderResultMessage(wallet, {
      kind: "order",
      asset: "BTC",
      side: "buy",
      sizingMode: "base",
      size: "0.001",
      tif: "market"
    }, sdkPayload);

    expect(text).not.toContain("_sdk");
    expect(text).not.toContain("rawResponse");
    expect(text).not.toContain("quiknode");
    expect(text).toContain("Order filled");
    expect(text).toContain("BUY");
    expect(text).toContain("$76,837.00");
    expect(text).toContain(`href="${explorerAddressUrl(wallet)}"`);
  });

  it("escapes asset names that contain HTML", () => {
    const wallet = "0x1111111111111111111111111111111111111111";
    const text = orderResultMessage(wallet, {
      kind: "order",
      asset: "<scam>",
      side: "buy",
      sizingMode: "base",
      size: "1",
      tif: "market"
    }, {
      status: "submitted",
      asset: "<scam>",
      side: "buy",
      size: "1"
    });
    expect(text).not.toContain("<scam>");
    expect(text).toContain("&lt;scam&gt;");
  });
});

describe("explorer URLs", () => {
  it("builds wallet and tx URLs", () => {
    expect(explorerAddressUrl("0xabc")).toBe("https://app.hyperliquid.xyz/explorer/address/0xabc");
    expect(explorerTxUrl("0xdeadbeef")).toBe("https://app.hyperliquid.xyz/explorer/tx/0xdeadbeef");
  });
});

describe("extractApprovalTxHash", () => {
  it("finds a hash on the top-level payload", () => {
    expect(extractApprovalTxHash({ hash: "0xabc123" })).toBe("0xabc123");
  });

  it("finds a hash nested under exchangeResponse", () => {
    expect(extractApprovalTxHash({ exchangeResponse: { hash: "0xfeed" } })).toBe("0xfeed");
  });

  it("returns undefined when no hash is present", () => {
    expect(extractApprovalTxHash({ status: "ok" })).toBeUndefined();
    expect(extractApprovalTxHash(null)).toBeUndefined();
  });
});

describe("portfolioMessage", () => {
  const wallet = "0xabc0000000000000000000000000000000000def";

  it("summarizes account value, per-DEX activity, and spot balances", () => {
    const text = portfolioMessage(wallet, {
      clearinghouseState: {
        native: {
          marginSummary: { accountValue: "150.50", totalNtlPos: "100", totalRawUsd: "0", totalMarginUsed: "10" },
          crossMarginSummary: { accountValue: "150.50", totalNtlPos: "100", totalRawUsd: "0", totalMarginUsed: "10" },
          withdrawable: "120",
          assetPositions: [
            { type: "oneWay", position: { coin: "BTC", szi: "0.01", entryPx: "70000", unrealizedPnl: "5.20" } },
            { type: "oneWay", position: { coin: "ETH", szi: "0", entryPx: "3000", unrealizedPnl: "0" } }
          ]
        },
        flx: {
          marginSummary: { accountValue: "0", totalNtlPos: "0", totalRawUsd: "0", totalMarginUsed: "0" },
          withdrawable: "0",
          assetPositions: []
        }
      },
      spotClearinghouseState: {
        balances: [
          { coin: "USDC", total: "50.0", hold: "0" },
          { coin: "ETH", total: "0", hold: "0" }
        ]
      },
      userAbstraction: "0xfeed0000000000000000000000000000feedface"
    });

    expect(text).toContain("Portfolio (all Hyperliquid DEXes)");
    expect(text).toContain("Total account value");
    expect(text).toContain("native");
    expect(text).toContain("USDC");
    expect(text).toContain("hl_portfolioState");
  });

  it("falls back gracefully when the response has no DEX activity", () => {
    const text = portfolioMessage(wallet, { clearinghouseState: {}, spotClearinghouseState: { balances: [] } });
    expect(text).toContain("No open perp activity");
    expect(text).toContain("No non-zero spot balances");
  });
});

describe("portfolioUnavailableMessage", () => {
  it("explains the missing RPC env var", () => {
    const text = portfolioUnavailableMessage();
    expect(text).toContain("QUICKNODE_HYPERLIQUID_RPC_URL");
    expect(text).toContain("/portfolio");
  });
});
