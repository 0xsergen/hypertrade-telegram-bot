import { describe, expect, it } from "vitest";
import { EncryptionService } from "../src/services/encryption.js";

describe("EncryptionService", () => {
  it("round trips AES-256-GCM encrypted values", () => {
    const service = new EncryptionService("a-long-server-secret-used-for-tests");
    const encrypted = service.encrypt("0xabc123", "user:wallet");
    expect(encrypted.encrypted).not.toBe("0xabc123");
    expect(service.decrypt(encrypted, "user:wallet")).toBe("0xabc123");
  });

  it("rejects the wrong salt", () => {
    const service = new EncryptionService("a-long-server-secret-used-for-tests");
    const encrypted = service.encrypt("secret", "salt-a");
    expect(() => service.decrypt(encrypted, "salt-b")).toThrow();
  });
});
