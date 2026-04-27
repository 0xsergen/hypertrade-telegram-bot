import type { AppDatabase } from "../db/database.js";

export const FREE_INTEL_DAILY_LIMIT = 5;

export function consumeFreeDailyQuota(input: {
  database: AppDatabase;
  telegramId: string;
  command: string;
  limit?: number;
}): { allowed: true; remaining: number } | { allowed: false; remaining: 0 } {
  const limit = input.limit ?? FREE_INTEL_DAILY_LIMIT;
  const used = input.database.dailyUsageCount(input.telegramId, input.command);
  if (used >= limit) {
    return { allowed: false, remaining: 0 };
  }
  input.database.recordUsage({
    telegramId: input.telegramId,
    command: input.command,
    tier: "free"
  });
  return { allowed: true, remaining: Math.max(0, limit - used - 1) };
}
