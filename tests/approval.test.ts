import { describe, expect, it } from "vitest";
import { isApprovedStatus, isTradingEnabledApproval } from "../src/bot/bot.js";

describe("approval status", () => {
  it("requires approved plus trading capability from Hyperliquid API", () => {
    expect(isApprovedStatus({ approved: true, canTradePerps: true, canTradeSpot: true })).toBe(true);
    expect(isApprovedStatus({ approved: false, canTradePerps: true, canTradeSpot: true })).toBe(false);
    expect(isApprovedStatus({ canTradePerps: true })).toBe(false);
    expect(isApprovedStatus({ approved: true, maxFeeRate: "0%", canTradePerps: false, canTradeSpot: false })).toBe(false);
    expect(isTradingEnabledApproval({ approved: true, canTradeSpot: true })).toBe(true);
  });
});
