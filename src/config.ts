import "dotenv/config";

export type AppConfig = {
  telegramBotToken: string;
  encryptionKey: string;
  databasePath: string;
  quicknodeApiKey: string;
  quicknodeRpcUrl?: string;
  anthropicApiKey?: string;
  accessCode?: string;
  telegramWebhookUrl?: string;
  freeIntelDailyLimit: number;
  port: number;
};

function required(env: NodeJS.ProcessEnv, key: string): string {
  const value = env[key]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function optional(env: NodeJS.ProcessEnv, key: string): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const portRaw = optional(env, "PORT") ?? "3000";
  const port = Number.parseInt(portRaw, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be a valid TCP port");
  }

  const freeIntelDailyLimitRaw = optional(env, "FREE_INTEL_DAILY_LIMIT") ?? "5";
  const freeIntelDailyLimit = Number.parseInt(freeIntelDailyLimitRaw, 10);
  if (!Number.isInteger(freeIntelDailyLimit) || freeIntelDailyLimit < 0) {
    throw new Error("FREE_INTEL_DAILY_LIMIT must be a non-negative integer");
  }

  const encryptionKey = required(env, "ENCRYPTION_KEY");
  if (encryptionKey.length < 32) {
    throw new Error("ENCRYPTION_KEY must be at least 32 characters");
  }

  return {
    telegramBotToken: required(env, "TELEGRAM_BOT_TOKEN"),
    encryptionKey,
    databasePath: required(env, "DATABASE_PATH"),
    quicknodeApiKey: required(env, "QUICKNODE_API_KEY"),
    quicknodeRpcUrl: optional(env, "QUICKNODE_HYPERLIQUID_RPC_URL") ?? optional(env, "QUICKNODE_RPC_URL"),
    anthropicApiKey: optional(env, "ANTHROPIC_API_KEY"),
    accessCode: optional(env, "BOT_ACCESS_CODE"),
    telegramWebhookUrl: optional(env, "TELEGRAM_WEBHOOK_URL"),
    freeIntelDailyLimit,
    port
  };
}
