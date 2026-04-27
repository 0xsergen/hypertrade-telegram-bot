import DatabaseDriver from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { schema } from "./schema.js";
import type { PendingTrade, PendingTradeKind, UsageTier, UserRecord } from "../types/domain.js";

type UserRow = {
  telegram_id: string;
  username: string | null;
  wallet_address: `0x${string}`;
  encrypted_key: string;
  key_iv: string;
  key_tag: string;
  key_salt: string;
  is_approved: number;
};

type PendingTradeRow = {
  id: string;
  telegram_id: string;
  kind: PendingTradeKind;
  action_json: string;
  summary: string;
  expires_at: string;
};

export class AppDatabase {
  private readonly db: DatabaseDriver.Database;

  constructor(databasePath: string) {
    if (databasePath !== ":memory:") {
      mkdirSync(dirname(databasePath), { recursive: true });
    }
    this.db = new DatabaseDriver(databasePath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.db.exec(schema);
  }

  close(): void {
    this.db.close();
  }

  getUser(telegramId: string): UserRecord | undefined {
    const row = this.db
      .prepare("SELECT * FROM users WHERE telegram_id = ?")
      .get(telegramId) as UserRow | undefined;
    return row ? mapUser(row) : undefined;
  }

  upsertUser(user: Omit<UserRecord, "isApproved"> & { isApproved?: boolean }): void {
    this.db
      .prepare(
        `
        INSERT INTO users (
          telegram_id, username, wallet_address, encrypted_key, key_iv, key_tag, key_salt, is_approved
        ) VALUES (
          @telegramId, @username, @walletAddress, @encryptedKey, @keyIv, @keyTag, @keySalt, @isApproved
        )
        ON CONFLICT(telegram_id) DO UPDATE SET
          username = excluded.username,
          wallet_address = excluded.wallet_address,
          encrypted_key = excluded.encrypted_key,
          key_iv = excluded.key_iv,
          key_tag = excluded.key_tag,
          key_salt = excluded.key_salt,
          is_approved = excluded.is_approved,
          updated_at = datetime('now')
        `
      )
      .run({
        ...user,
        username: user.username ?? null,
        isApproved: user.isApproved ? 1 : 0
      });

    this.db
      .prepare(
        `
        INSERT INTO settings (telegram_id) VALUES (?)
        ON CONFLICT(telegram_id) DO NOTHING
        `
      )
      .run(user.telegramId);
  }

  setApproved(telegramId: string, approved: boolean): void {
    this.db
      .prepare("UPDATE users SET is_approved = ?, updated_at = datetime('now') WHERE telegram_id = ?")
      .run(approved ? 1 : 0, telegramId);
  }

  recordUsage(input: {
    telegramId: string;
    command: string;
    tier: UsageTier;
    costUsd?: number;
  }): void {
    this.db
      .prepare(
        `
        INSERT INTO usage_tracking (telegram_id, command, tier, cost_usd)
        VALUES (@telegramId, @command, @tier, @costUsd)
        `
      )
      .run({
        telegramId: input.telegramId,
        command: input.command,
        tier: input.tier,
        costUsd: input.costUsd ?? 0
      });
  }

  dailyUsageCount(telegramId: string, command: string): number {
    const row = this.db
      .prepare(
        `
        SELECT count(*) AS count
        FROM usage_tracking
        WHERE telegram_id = ?
          AND command = ?
          AND created_at >= datetime('now', 'start of day')
        `
      )
      .get(telegramId, command) as { count: number };
    return row.count;
  }

  remainingDailyQuota(telegramId: string, command: string, limit: number): number {
    return Math.max(0, limit - this.dailyUsageCount(telegramId, command));
  }

  savePendingTrade(trade: PendingTrade): void {
    this.db
      .prepare(
        `
        INSERT INTO pending_trade_confirmations (id, telegram_id, kind, action_json, summary, expires_at)
        VALUES (@id, @telegramId, @kind, @actionJson, @summary, @expiresAt)
        ON CONFLICT(id) DO UPDATE SET action_json = excluded.action_json, summary = excluded.summary
        `
      )
      .run({
        id: trade.id,
        telegramId: trade.telegramId,
        kind: trade.kind,
        actionJson: JSON.stringify(trade.action),
        summary: trade.summary,
        expiresAt: trade.expiresAt
      });
  }

  getPendingTrade(id: string, telegramId: string): PendingTrade | undefined {
    this.deleteExpiredPendingTrades();
    const row = this.db
      .prepare(
        `
        SELECT * FROM pending_trade_confirmations
        WHERE id = ? AND telegram_id = ?
        `
      )
      .get(id, telegramId) as PendingTradeRow | undefined;
    return row ? mapPendingTrade(row) : undefined;
  }

  deletePendingTrade(id: string): void {
    this.db.prepare("DELETE FROM pending_trade_confirmations WHERE id = ?").run(id);
  }

  deleteExpiredPendingTrades(): void {
    this.db
      .prepare("DELETE FROM pending_trade_confirmations WHERE expires_at <= ?")
      .run(new Date().toISOString());
  }

  activateUser(telegramId: string): void {
    this.db
      .prepare("INSERT OR IGNORE INTO activated_users (telegram_id) VALUES (?)")
      .run(telegramId);
  }

  isActivated(telegramId: string): boolean {
    const row = this.db
      .prepare("SELECT 1 FROM activated_users WHERE telegram_id = ?")
      .get(telegramId);
    return row !== undefined;
  }
}

function mapUser(row: UserRow): UserRecord {
  return {
    telegramId: row.telegram_id,
    username: row.username ?? undefined,
    walletAddress: row.wallet_address,
    encryptedKey: row.encrypted_key,
    keyIv: row.key_iv,
    keyTag: row.key_tag,
    keySalt: row.key_salt,
    isApproved: row.is_approved === 1
  };
}

function mapPendingTrade(row: PendingTradeRow): PendingTrade {
  return {
    id: row.id,
    telegramId: row.telegram_id,
    kind: row.kind,
    action: JSON.parse(row.action_json) as unknown,
    summary: row.summary,
    expiresAt: row.expires_at
  };
}
