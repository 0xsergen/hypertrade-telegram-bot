import { describe, expect, it } from "vitest";
import { AppDatabase } from "../src/db/database.js";
import { LocalPremiumGate } from "../src/services/premiumGate.js";

describe("LocalPremiumGate", () => {
  it("authorizes premium commands and records paid usage", async () => {
    const database = new AppDatabase(":memory:");
    const gate = new LocalPremiumGate(database);

    await expect(gate.authorize({ telegramId: "42", command: "ask" })).resolves.toMatchObject({
      allowed: true,
      costUsd: 0,
      provider: "local-stub"
    });
    expect(database.dailyUsageCount("42", "ask")).toBe(1);
    database.close();
  });
});
