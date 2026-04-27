import { describe, expect, it } from "vitest";
import { AppDatabase } from "../src/db/database.js";
import { consumeFreeDailyQuota } from "../src/services/usage.js";

describe("usage tracking", () => {
  it("enforces daily free command limits", () => {
    const database = new AppDatabase(":memory:");
    expect(consumeFreeDailyQuota({ database, telegramId: "1", command: "top10", limit: 2 })).toEqual({
      allowed: true,
      remaining: 1
    });
    expect(consumeFreeDailyQuota({ database, telegramId: "1", command: "top10", limit: 2 })).toEqual({
      allowed: true,
      remaining: 0
    });
    expect(consumeFreeDailyQuota({ database, telegramId: "1", command: "top10", limit: 2 })).toEqual({
      allowed: false,
      remaining: 0
    });
    database.close();
  });
});
