import { describe, expect, it } from "vitest";
import { validatePrivateKey, walletSalt } from "../src/services/wallet.js";

describe("wallet helpers", () => {
  it("validates 0x-prefixed private keys", () => {
    expect(validatePrivateKey(`0x${"a".repeat(64)}`)).toBe(true);
    expect(validatePrivateKey("a".repeat(64))).toBe(false);
    expect(validatePrivateKey(`0x${"g".repeat(64)}`)).toBe(false);
  });

  it("uses telegram id and normalized wallet address for salt", () => {
    expect(walletSalt("42", "0xABC")).toBe("42:0xabc");
  });
});
