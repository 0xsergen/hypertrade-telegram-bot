import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import type { AppDatabase } from "../db/database.js";
import type { EncryptionService } from "./encryption.js";
import type { UserRecord } from "../types/domain.js";

export const PRIVATE_KEY_RE = /^0x[0-9a-fA-F]{64}$/;

export function validatePrivateKey(input: string): input is `0x${string}` {
  return PRIVATE_KEY_RE.test(input.trim());
}

export function walletSalt(telegramId: string, walletAddress: string): string {
  return `${telegramId}:${walletAddress.toLowerCase()}`;
}

export function createWalletRecord(input: {
  telegramId: string;
  username?: string;
  privateKey: `0x${string}`;
  encryption: EncryptionService;
}): Omit<UserRecord, "isApproved"> {
  const account = privateKeyToAccount(input.privateKey);
  const keySalt = walletSalt(input.telegramId, account.address);
  const encrypted = input.encryption.encrypt(input.privateKey, keySalt);

  return {
    telegramId: input.telegramId,
    username: input.username,
    walletAddress: account.address,
    encryptedKey: encrypted.encrypted,
    keyIv: encrypted.iv,
    keyTag: encrypted.tag,
    keySalt
  };
}

export function createAndStoreWallet(input: {
  telegramId: string;
  username?: string;
  encryption: EncryptionService;
  database: AppDatabase;
}): { privateKey: `0x${string}`; user: Omit<UserRecord, "isApproved"> } {
  const privateKey = generatePrivateKey();
  const user = createWalletRecord({
    telegramId: input.telegramId,
    username: input.username,
    privateKey,
    encryption: input.encryption
  });
  input.database.upsertUser(user);
  return { privateKey, user };
}

export function importAndStoreWallet(input: {
  telegramId: string;
  username?: string;
  privateKey: `0x${string}`;
  encryption: EncryptionService;
  database: AppDatabase;
}): Omit<UserRecord, "isApproved"> {
  const user = createWalletRecord(input);
  input.database.upsertUser(user);
  return user;
}

export function decryptUserPrivateKey(user: UserRecord, encryption: EncryptionService): `0x${string}` {
  const privateKey = encryption.decrypt(
    {
      encrypted: user.encryptedKey,
      iv: user.keyIv,
      tag: user.keyTag
    },
    user.keySalt
  );

  if (!validatePrivateKey(privateKey)) {
    throw new Error("Stored private key failed validation after decrypt");
  }
  return privateKey;
}
