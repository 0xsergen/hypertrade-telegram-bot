import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

const baseEnv = {
  TELEGRAM_BOT_TOKEN: "123:abc",
  ENCRYPTION_KEY: "x".repeat(32),
  DATABASE_PATH: "./data/test.sqlite",
  QUICKNODE_API_KEY: "QN_test"
};

describe("loadConfig", () => {
  it("loads required values and defaults to polling mode", () => {
    expect(loadConfig(baseEnv)).toMatchObject({
      telegramBotToken: "123:abc",
      databasePath: "./data/test.sqlite",
      quicknodeApiKey: "QN_test",
      quicknodeRpcUrl: undefined,
      telegramWebhookUrl: undefined,
      freeIntelDailyLimit: 5,
      port: 3000
    });
  });

  it("rejects missing required values", () => {
    expect(() => loadConfig({ ...baseEnv, TELEGRAM_BOT_TOKEN: "" })).toThrow(
      "Missing required environment variable: TELEGRAM_BOT_TOKEN"
    );
  });

  it("rejects short encryption keys", () => {
    expect(() => loadConfig({ ...baseEnv, ENCRYPTION_KEY: "short" })).toThrow(
      "ENCRYPTION_KEY must be at least 32 characters"
    );
  });

  it("validates port and free intel limit", () => {
    expect(() => loadConfig({ ...baseEnv, PORT: "nope" })).toThrow("PORT");
    expect(() => loadConfig({ ...baseEnv, FREE_INTEL_DAILY_LIMIT: "-1" })).toThrow("FREE_INTEL_DAILY_LIMIT");
  });

  it("allows a high free intel daily limit for development testing", () => {
    expect(loadConfig({ ...baseEnv, FREE_INTEL_DAILY_LIMIT: "1000" }).freeIntelDailyLimit).toBe(1000);
  });

  it("loads the optional Quicknode Hyperliquid RPC URL", () => {
    expect(
      loadConfig({
        ...baseEnv,
        QUICKNODE_HYPERLIQUID_RPC_URL: "https://example.quiknode.pro/token/"
      }).quicknodeRpcUrl
    ).toBe("https://example.quiknode.pro/token/");
  });
});
