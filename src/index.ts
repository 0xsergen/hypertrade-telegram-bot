import { createServer } from "node:http";
import { webhookCallback } from "grammy";
import { loadConfig } from "./config.js";
import { BOT_COMMANDS, createBot } from "./bot/bot.js";
import { AppDatabase } from "./db/database.js";
import { EncryptionService } from "./services/encryption.js";
import { HyperliquidGateway } from "./services/hyperliquidGateway.js";
import { LocalPremiumGate } from "./services/premiumGate.js";
import { QuicknodeHyperliquidClient } from "./services/quicknodeHyperliquid.js";
import { SqlExplorerClient } from "./services/sqlExplorer.js";
import { AskAgent } from "./services/aiAgent.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const database = new AppDatabase(config.databasePath);
  const encryption = new EncryptionService(config.encryptionKey);
  const sqlExplorer = new SqlExplorerClient({ apiKey: config.quicknodeApiKey });
  const askAgent = config.anthropicApiKey
    ? new AskAgent({ apiKey: config.anthropicApiKey, sqlExplorer })
    : undefined;
  if (!askAgent) {
    console.warn("ANTHROPIC_API_KEY not set; /ask and /digest will respond with a setup hint.");
  }
  const premiumGate = new LocalPremiumGate(database);
  const hyperliquidRpc = config.quicknodeRpcUrl
    ? new QuicknodeHyperliquidClient({ rpcUrl: config.quicknodeRpcUrl })
    : undefined;
  if (!hyperliquidRpc) {
    console.warn("QUICKNODE_HYPERLIQUID_RPC_URL not set; /portfolio will return a setup hint.");
  }
  const bot = createBot(config.telegramBotToken, {
    database,
    encryption,
    hyperliquid: new HyperliquidGateway({ endpoint: config.quicknodeRpcUrl }),
    hyperliquidRpc,
    sqlExplorer,
    premiumGate,
    askAgent,
    freeIntelDailyLimit: config.freeIntelDailyLimit,
    accessCode: config.accessCode
  });

  const shutdown = async (signal: string) => {
    console.log(`Received ${signal}; shutting down`);
    await bot.stop();
    database.close();
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  await bot.api.setMyCommands(BOT_COMMANDS);

  if (config.telegramWebhookUrl) {
    await bot.api.setWebhook(config.telegramWebhookUrl);
    const handler = webhookCallback(bot, "http");
    createServer((req, res) => {
      void handler(req, res);
    }).listen(config.port, () => {
      console.log(`HyperTrade webhook server listening on port ${config.port}`);
    });
    return;
  }

  await bot.api.deleteWebhook();
  console.log("HyperTrade bot starting in polling mode");
  await bot.start({
    onStart: (info) => {
      console.log(`HyperTrade bot started as @${info.username}`);
    }
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
