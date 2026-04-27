import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import type { StoredEncryptedValue } from "../types/domain.js";

const ALGORITHM = "aes-256-gcm";

export class EncryptionService {
  constructor(private readonly serverKey: string) {}

  encrypt(plaintext: string, userSalt: string): StoredEncryptedValue {
    const key = scryptSync(this.serverKey, userSalt, 32);
    const iv = randomBytes(16);
    const cipher = createCipheriv(ALGORITHM, key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();

    return {
      encrypted: encrypted.toString("hex"),
      iv: iv.toString("hex"),
      tag: tag.toString("hex")
    };
  }

  decrypt(value: StoredEncryptedValue, userSalt: string): string {
    const key = scryptSync(this.serverKey, userSalt, 32);
    const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(value.iv, "hex"));
    decipher.setAuthTag(Buffer.from(value.tag, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(value.encrypted, "hex")),
      decipher.final()
    ]).toString("utf8");
  }
}
