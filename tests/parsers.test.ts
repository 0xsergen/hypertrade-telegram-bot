import { describe, expect, it } from "vitest";
import { orderAction, parseCloseCommand, parseOrderCommand } from "../src/bot/parsers.js";

describe("command parsers", () => {
  it("parses a market buy", () => {
    expect(parseOrderCommand("btc 0.01", "buy")).toEqual({
      asset: "BTC",
      side: "buy",
      sizingMode: "base",
      size: "0.01",
      tif: "market"
    });
  });

  it("normalizes tiny decimal sizes and prices", () => {
    const parsed = parseOrderCommand("btc .001 .5", "buy");
    expect(parsed.size).toBe("0.001");
    expect(parsed.price).toBe("0.5");
  });

  it("parses a limit sell", () => {
    const parsed = parseOrderCommand("ETH 0.5 3800", "sell");
    expect(parsed.price).toBe("3800");
    expect(parsed.tif).toBe("gtc");
    expect(orderAction(parsed)).toEqual({
      type: "order",
      orders: [{ asset: "ETH", side: "sell", size: "0.5", tif: "gtc", price: "3800" }]
    });
  });

  it("parses USD notional orders", () => {
    expect(parseOrderCommand("BTC $10", "buy")).toEqual({
      asset: "BTC",
      side: "buy",
      sizingMode: "notional",
      notionalUsd: "10",
      tif: "market"
    });
    expect(parseOrderCommand("BTC 10 usd", "buy")).toEqual({
      asset: "BTC",
      side: "buy",
      sizingMode: "notional",
      notionalUsd: "10",
      tif: "market"
    });
  });

  it("rejects invalid sizes", () => {
    expect(() => parseOrderCommand("BTC nope", "buy")).toThrow("Size");
    expect(() => parseOrderCommand("BTC $0", "buy")).toThrow("Notional");
    expect(() => parseOrderCommand("BTC -1", "buy")).toThrow("Size");
  });

  it("parses close fraction", () => {
    expect(parseCloseCommand("hype 0.5")).toEqual({ asset: "HYPE", fraction: 0.5 });
  });
});
