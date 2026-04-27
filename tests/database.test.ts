import { describe, expect, it } from "vitest";
import { AppDatabase } from "../src/db/database.js";

const sampleUser = {
  telegramId: "42",
  username: "tester",
  walletAddress: "0x1111111111111111111111111111111111111111" as `0x${string}`,
  encryptedKey: "encrypted",
  keyIv: "iv",
  keyTag: "tag",
  keySalt: "42:wallet"
};

describe("AppDatabase", () => {
  it("upserts users and tracks approval", () => {
    const database = new AppDatabase(":memory:");
    database.upsertUser(sampleUser);
    expect(database.getUser("42")).toMatchObject({
      telegramId: "42",
      username: "tester",
      walletAddress: sampleUser.walletAddress,
      isApproved: false
    });

    database.setApproved("42", true);
    expect(database.getUser("42")?.isApproved).toBe(true);
    database.close();
  });

  it("stores and expires pending trade confirmations", () => {
    const database = new AppDatabase(":memory:");
    database.savePendingTrade({
      id: "trade_live",
      telegramId: "42",
      kind: "order",
      action: { type: "order" },
      summary: "Buy BTC",
      expiresAt: new Date(Date.now() + 60_000).toISOString()
    });
    expect(database.getPendingTrade("trade_live", "42")).toMatchObject({
      id: "trade_live",
      summary: "Buy BTC",
      action: { type: "order" }
    });

    database.savePendingTrade({
      id: "trade_old",
      telegramId: "42",
      kind: "order",
      action: { type: "order" },
      summary: "Expired",
      expiresAt: new Date(Date.now() - 60_000).toISOString()
    });
    expect(database.getPendingTrade("trade_old", "42")).toBeUndefined();
    database.close();
  });
});
