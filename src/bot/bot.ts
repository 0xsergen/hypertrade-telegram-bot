import { Bot, Context, InlineKeyboard, session, type SessionFlavor } from "grammy";
import {
  mainMenuKeyboard, walletSetupKeyboard, confirmTradeKeyboard, leverageAndConfirmKeyboard,
  closePositionPickerKeyboard, tradeAssetPickerKeyboard, tradeAmountPickerKeyboard,
  whalesAssetPickerKeyboard, type PositionButton
} from "./keyboards.js";
import type { AppDatabase } from "../db/database.js";
import { asErrorMessage, shortAddress } from "../lib/format.js";
import { createId } from "../lib/ids.js";
import { BotUserError, isBotUserError } from "../lib/botUserError.js";
import { decryptUserPrivateKey, importAndStoreWallet, validatePrivateKey, createAndStoreWallet } from "../services/wallet.js";
import type { EncryptionService } from "../services/encryption.js";
import { assertPreflightValid } from "../services/hyperliquid.js";
import {
  DEFAULT_MARKET_SLIPPAGE,
  isTradeIntent,
  type HyperliquidGateway,
  type OrderIntent,
  type TradeIntent
} from "../services/hyperliquidGateway.js";
import type { PremiumGate } from "../services/premiumGate.js";
import type { QuicknodeHyperliquidClient } from "../services/quicknodeHyperliquid.js";
import type { SqlExplorerClient } from "../services/sqlExplorer.js";
import type { AskAgent } from "../services/aiAgent.js";
import { consumeFreeDailyQuota, FREE_INTEL_DAILY_LIMIT } from "../services/usage.js";
import type { PendingTradeKind, UserRecord } from "../types/domain.js";
import { parseCloseCommand, parseOrderCommand } from "./parsers.js";
import {
  HTML_PARSE_MODE,
  aiAnswerMessage,
  aiThinkingMessage,
  aiUnavailableMessage,
  approvalStatusMessage,
  askUsageHint,
  balanceMessage,
  botUserErrorMessage,
  builderFeeAlreadyApprovedMessage,
  builderFeeApprovedMessage,
  cancelConfirmation,
  cancelResultMessage,
  cancelUsageHint,
  closeConfirmation,
  closeResultMessage,
  closeUsageHint,
  closePositionPickerMessage,
  noOpenPositionsMessage,
  dailyQuotaReachedMessage,
  extractApprovalTxHash,
  fundingMessage,
  genericErrorMessage,
  helpMessage,
  invalidPrivateKeyMessage,
  inviteOnlyMessage,
  wrongAccessCodeMessage,
  mainMenuMessage,
  askPromptMessage,
  openOrdersMessage,
  orderConfirmation,
  orderResultMessage,
  orderUsageHint,

  pnlMessage,
  pnlUsageHint,
  portfolioMessage,
  portfolioUnavailableMessage,
  positionsMessage,
  privateKeyPromptMessage,
  statusMessage,
  top10Message,
  tradeCancelledByUserMessage,
  tradeConfirmationExpiredMessage,
  tradeConfirmationStaleMessage,
  walletMessage,
  walletNotFoundMessage,
  walletReadyMessage,
  welcomeBackMessage,
  welcomeMessage,
  whalesMessage,
  whalesUsageHint,
  whalesPickerMessage,
  tradeAssetPickerMessage,
  tradeAmountPickerMessage,
  intent_summary,
  bold,
  code,
  STATUS
} from "./messages.js";

type BotSession = {
  awaitingWalletImport?: boolean;
  awaitingAskQuestion?: boolean;
  pendingWalletKey?: string;
  awaitingTradeAmount?: { side: "buy" | "sell"; asset: string };
  awaitingWhalesAsset?: boolean;
};

type BotContext = Context & SessionFlavor<BotSession>;

export type BotDependencies = {
  database: AppDatabase;
  encryption: EncryptionService;
  hyperliquid: HyperliquidGateway;
  hyperliquidRpc?: QuicknodeHyperliquidClient;
  sqlExplorer: SqlExplorerClient;
  premiumGate: PremiumGate;
  askAgent?: AskAgent;
  freeIntelDailyLimit?: number;
  accessCode?: string;
};

const REPLY_OPTIONS = { parse_mode: HTML_PARSE_MODE, link_preview_options: { is_disabled: true } } as const;

const DIGEST_PROMPT = "Write a concise Hyperliquid daily market digest for the last 24 hours. Cover (1) the top 3 perp markets by USD volume, (2) the most extreme funding rates and what they imply, and (3) any notable whale activity over $250k. End with one actionable observation a trader could use today.";

async function reply(ctx: BotContext, text: string, extra?: { reply_markup?: InlineKeyboard }): Promise<void> {
  await ctx.reply(text, { ...REPLY_OPTIONS, ...(extra ?? {}) });
}

export function createBot(token: string, deps: BotDependencies): Bot<BotContext> {
  const bot = new Bot<BotContext>(token);
  bot.use(session({ initial: (): BotSession => ({}) }));

  // Access guard: when BOT_ACCESS_CODE is set, require passphrase before any interaction.
  if (deps.accessCode) {
    bot.use(async (ctx, next) => {
      const telegramId = ctx.from?.id ? String(ctx.from.id) : undefined;
      if (!telegramId) return next();
      if (deps.database.isActivated(telegramId)) return next();
      // Already has a wallet → treat as activated (handles pre-existing users).
      if (deps.database.getUser(telegramId)) {
        deps.database.activateUser(telegramId);
        return next();
      }
      // Allow /start through so users can submit the passphrase.
      const text = ctx.message?.text ?? "";
      if (text.startsWith("/start")) return next();
      await ctx.reply(inviteOnlyMessage(), REPLY_OPTIONS);
    });
  }

  bot.command("start", async (ctx) => {
    const telegramId = ctx.from?.id ? String(ctx.from.id) : undefined;
    if (!telegramId) return;

    // Passphrase check for new users when access gate is active.
    if (deps.accessCode && !deps.database.isActivated(telegramId) && !deps.database.getUser(telegramId)) {
      const supplied = commandArgs(ctx).trim();
      if (!supplied) {
        await reply(ctx, inviteOnlyMessage());
        return;
      }
      if (supplied !== deps.accessCode) {
        await reply(ctx, wrongAccessCodeMessage());
        return;
      }
      deps.database.activateUser(telegramId);
    }

    const user = getStoredUser(ctx, deps.database);
    if (user) {
      await reply(ctx, welcomeBackMessage(user.walletAddress), { reply_markup: mainMenuKeyboard() });
      return;
    }
    await reply(ctx, welcomeMessage(), { reply_markup: walletSetupKeyboard() });
  });

  bot.command("menu", async (ctx) => {
    await reply(ctx, mainMenuMessage(), { reply_markup: mainMenuKeyboard() });
  });

  bot.command("help", async (ctx) => {
    await reply(ctx, helpMessage(getFreeIntelDailyLimit(deps)));
  });

  bot.command("wallet", async (ctx) => {
    const subcommand = commandArgs(ctx).toLowerCase();
    if (subcommand === "create") {
      await handleWalletCreate(ctx, deps);
      return;
    }
    if (subcommand === "import") {
      await handleWalletImportPrompt(ctx);
      return;
    }

    const user = getStoredUser(ctx, deps.database);
    if (!user) {
      await reply(ctx, walletNotFoundMessage(), { reply_markup: walletSetupKeyboard() });
      return;
    }
    const approval = await refreshApprovalStatus(user, deps);
    await reply(ctx, walletMessage(user.walletAddress, approval.tradingEnabled));
  });

  bot.callbackQuery("wallet:create", async (ctx) => {
    await ctx.answerCallbackQuery();
    await handleWalletCreate(ctx, deps);
  });

  bot.callbackQuery("wallet:import", async (ctx) => {
    await ctx.answerCallbackQuery();
    await handleWalletImportPrompt(ctx);
  });

  bot.callbackQuery("menu:show", async (ctx) => {
    await ctx.answerCallbackQuery();
    await reply(ctx, mainMenuMessage(), { reply_markup: mainMenuKeyboard() });
  });

  bot.callbackQuery("menu:positions", async (ctx) => {
    await ctx.answerCallbackQuery();
    await withWallet(ctx, deps, async (user) => {
      const account = await deps.hyperliquid.accountSnapshot(user.walletAddress);
      await reply(ctx, positionsMessage(user.walletAddress, account));
    });
  });

  bot.callbackQuery("menu:balance", async (ctx) => {
    await ctx.answerCallbackQuery();
    await withWallet(ctx, deps, async (user) => {
      const account = await deps.hyperliquid.accountSnapshot(user.walletAddress);
      await reply(ctx, balanceMessage(user.walletAddress, account));
    });
  });

  bot.callbackQuery("menu:top10", async (ctx) => {
    await ctx.answerCallbackQuery();
    const telegramId = requireTelegramId(ctx);
    const quota = consumeFreeDailyQuota({
      database: deps.database,
      telegramId,
      command: "top10",
      limit: getFreeIntelDailyLimit(deps)
    });
    if (!quota.allowed) {
      await reply(ctx, dailyQuotaReachedMessage("top10"));
      return;
    }
    const rows = await deps.sqlExplorer.top10Volume24h();
    await reply(ctx, top10Message(rows, quota.remaining));
  });

  bot.callbackQuery("menu:ask", async (ctx) => {
    await ctx.answerCallbackQuery();
    if (!deps.askAgent) {
      await reply(ctx, aiUnavailableMessage());
      return;
    }
    ctx.session.awaitingAskQuestion = true;
    await reply(ctx, askPromptMessage());
  });

  bot.callbackQuery("menu:help", async (ctx) => {
    await ctx.answerCallbackQuery();
    await reply(ctx, helpMessage(getFreeIntelDailyLimit(deps)));
  });

  bot.command("approve", async (ctx) => {
    await withWallet(ctx, deps, async (user) => {
      const before = await refreshApprovalStatus(user, deps);
      if (before.tradingEnabled) {
        await reply(ctx, builderFeeAlreadyApprovedMessage(user.walletAddress, before.status));
        return;
      }
      const privateKey = decryptUserPrivateKey(user, deps.encryption);
      const approveResult = await deps.hyperliquid.approveBuilderFee(privateKey);
      const after = await refreshApprovalStatus(user, deps);
      const txHash = extractApprovalTxHash(approveResult);
      await reply(ctx, builderFeeApprovedMessage(user.walletAddress, after.status, after.tradingEnabled, txHash));
    });
  });

  bot.command("approval", async (ctx) => {
    await withWallet(ctx, deps, async (user) => {
      const approval = await refreshApprovalStatus(user, deps);
      await reply(ctx, approvalStatusMessage(user.walletAddress, approval.status, "Live approval status"));
    });
  });

  bot.command("buy", async (ctx) => {
    const args = commandArgs(ctx);
    if (!args) {
      await reply(ctx, tradeAssetPickerMessage("buy"), { reply_markup: tradeAssetPickerKeyboard("buy") });
      return;
    }
    await withWallet(ctx, deps, async (user) => {
      await ensureRemoteApproved(user, deps);
      const parsed = parseOrderCommand(args, "buy");
      const intent = orderIntent(parsed, 5);
      const preflight = await checkedPreflight(deps.hyperliquid, intent, user.walletAddress);
      assertPreflightValid(preflight);
      await savePendingAndAsk(ctx, deps.database, user, "order", intent, intent_summary(intent), orderConfirmation(intent, parsed, preflight),
        (id) => leverageAndConfirmKeyboard(id, intent.leverage ?? 5));
    });
  });

  bot.command("sell", async (ctx) => {
    const args = commandArgs(ctx);
    if (!args) {
      await reply(ctx, tradeAssetPickerMessage("sell"), { reply_markup: tradeAssetPickerKeyboard("sell") });
      return;
    }
    await withWallet(ctx, deps, async (user) => {
      await ensureRemoteApproved(user, deps);
      const parsed = parseOrderCommand(args, "sell");
      const intent = orderIntent(parsed, 5);
      const preflight = await checkedPreflight(deps.hyperliquid, intent, user.walletAddress);
      assertPreflightValid(preflight);
      await savePendingAndAsk(ctx, deps.database, user, "order", intent, intent_summary(intent), orderConfirmation(intent, parsed, preflight),
        (id) => leverageAndConfirmKeyboard(id, intent.leverage ?? 5));
    });
  });

  bot.command("close", async (ctx) => {
    const args = commandArgs(ctx);
    if (!args) {
      await withWallet(ctx, deps, async (user) => {
        const account = await deps.hyperliquid.accountSnapshot(user.walletAddress);
        const positions = extractOpenPositions(account);
        if (positions.length === 0) {
          await reply(ctx, noOpenPositionsMessage());
          return;
        }
        await reply(ctx, closePositionPickerMessage(), { reply_markup: closePositionPickerKeyboard(positions) });
      });
      return;
    }
    await withWallet(ctx, deps, async (user) => {
      await ensureRemoteApproved(user, deps);
      const parsed = parseCloseCommand(args);
      const intent: TradeIntent = {
        kind: "close",
        asset: parsed.asset,
        ...(parsed.fraction ? { fraction: parsed.fraction } : {}),
        slippage: DEFAULT_MARKET_SLIPPAGE
      };
      const preflight = await checkedPreflight(deps.hyperliquid, intent, user.walletAddress);
      await savePendingAndAsk(ctx, deps.database, user, "close", intent, intent_summary(intent), closeConfirmation(intent, preflight), confirmTradeKeyboard);
    });
  });

  bot.command("positions", async (ctx) => {
    await withWallet(ctx, deps, async (user) => {
      const account = await deps.hyperliquid.accountSnapshot(user.walletAddress);
      await reply(ctx, positionsMessage(user.walletAddress, account));
    });
  });

  bot.command("balance", async (ctx) => {
    await withWallet(ctx, deps, async (user) => {
      const account = await deps.hyperliquid.accountSnapshot(user.walletAddress);
      await reply(ctx, balanceMessage(user.walletAddress, account));
    });
  });

  bot.command("portfolio", async (ctx) => {
    await withWallet(ctx, deps, async (user) => {
      if (!deps.hyperliquidRpc) {
        await reply(ctx, portfolioUnavailableMessage());
        return;
      }
      const state = await deps.hyperliquidRpc.portfolioState(user.walletAddress);
      await reply(ctx, portfolioMessage(user.walletAddress, state));
    });
  });

  bot.command("orders", async (ctx) => {
    await withWallet(ctx, deps, async (user) => {
      const orders = await deps.hyperliquid.openOrders(user.walletAddress);
      await reply(ctx, openOrdersMessage(user.walletAddress, orders));
    });
  });

  bot.command("cancel", async (ctx) => {
    const args = commandArgs(ctx);
    if (!args) {
      await reply(ctx, cancelUsageHint());
      return;
    }
    await withWallet(ctx, deps, async (user) => {
      await ensureRemoteApproved(user, deps);
      const intent = await deps.hyperliquid.resolveCancelIntent(args, user.walletAddress);
      const preflight = await checkedPreflight(deps.hyperliquid, intent, user.walletAddress);
      await savePendingAndAsk(ctx, deps.database, user, "cancel", intent, intent_summary(intent), cancelConfirmation(intent, preflight), confirmTradeKeyboard);
    });
  });

  bot.callbackQuery(/^trade:confirm:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    // Strip buttons immediately — prevents double-tap
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
    await withWallet(ctx, deps, async (user) => {
      const id = ctx.match[1];
      if (!id) throw new Error("Missing confirmation id");
      const pending = deps.database.getPendingTrade(id, user.telegramId);
      if (!pending) {
        await reply(ctx, tradeConfirmationExpiredMessage());
        return;
      }
      // Delete before execute — prevents race condition on rapid double-tap
      deps.database.deletePendingTrade(id);
      await ensureRemoteApproved(user, deps);
      if (!isTradeIntent(pending.action)) {
        await reply(ctx, tradeConfirmationStaleMessage());
        return;
      }
      const intent = pending.action as TradeIntent;
      if (intent.kind === "order" && intent.leverage && intent.leverage !== 5) {
        const privateKey = decryptUserPrivateKey(user, deps.encryption);
        await deps.hyperliquid.setLeverage(intent.asset, intent.leverage, user.walletAddress, privateKey).catch(() => undefined);
      }
      await checkedPreflight(deps.hyperliquid, intent, user.walletAddress);
      const privateKey = decryptUserPrivateKey(user, deps.encryption);
      const result = await deps.hyperliquid.execute(intent, user.walletAddress, privateKey);
      await reply(ctx, tradeResultText(user.walletAddress, intent, result));
    });
  });

  bot.callbackQuery(/^trade:cancel:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery("Cancelled");
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
    const id = ctx.match[1];
    if (!id) throw new Error("Missing confirmation id");
    deps.database.deletePendingTrade(id);
    await reply(ctx, tradeCancelledByUserMessage());
  });

  bot.callbackQuery(/^trade:leverage:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const id = ctx.match[1];
    const newLeverage = Number(ctx.match[2]);
    if (!id || !Number.isFinite(newLeverage)) return;
    await withWallet(ctx, deps, async (user) => {
      const pending = deps.database.getPendingTrade(id, user.telegramId);
      if (!pending || !isTradeIntent(pending.action) || pending.action.kind !== "order") {
        await ctx.answerCallbackQuery("Order expired");
        return;
      }
      const intent = { ...pending.action, leverage: newLeverage } as OrderIntent;
      deps.database.savePendingTrade({ ...pending, action: intent });
      const parsed = parsedFromIntent(intent);
      const preflight = await deps.hyperliquid.preflight(intent, user.walletAddress);
      const newText = orderConfirmation(intent, parsed, preflight);
      await ctx.editMessageText(newText, { ...REPLY_OPTIONS, reply_markup: leverageAndConfirmKeyboard(id, newLeverage) }).catch(() => undefined);
    });
  });

  bot.callbackQuery(/^close:pick:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const asset = ctx.match[1];
    if (!asset) return;
    await withWallet(ctx, deps, async (user) => {
      await ensureRemoteApproved(user, deps);
      const intent: TradeIntent = { kind: "close", asset, slippage: DEFAULT_MARKET_SLIPPAGE };
      const preflight = await checkedPreflight(deps.hyperliquid, intent, user.walletAddress);
      await savePendingAndAsk(ctx, deps.database, user, "close", intent, intent_summary(intent), closeConfirmation(intent, preflight), confirmTradeKeyboard);
    });
  });

  bot.callbackQuery("wallet:overwrite:confirm", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
    const telegramId = requireTelegramId(ctx);
    const pendingKey = ctx.session.pendingWalletKey;
    ctx.session.pendingWalletKey = undefined;
    if (!pendingKey || !validatePrivateKey(pendingKey)) {
      await reply(ctx, invalidPrivateKeyMessage());
      return;
    }
    const user = importAndStoreWallet({
      telegramId,
      username: ctx.from?.username,
      privateKey: pendingKey,
      encryption: deps.encryption,
      database: deps.database
    });
    await reply(ctx, walletReadyMessage("Wallet imported", user.walletAddress), { reply_markup: mainMenuKeyboard() });
  });

  bot.callbackQuery("wallet:overwrite:cancel", async (ctx) => {
    await ctx.answerCallbackQuery("Cancelled");
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } }).catch(() => undefined);
    ctx.session.pendingWalletKey = undefined;
    await reply(ctx, `${STATUS.info} Import cancelled. Your existing wallet is unchanged.`);
  });

  // ── Buy/sell asset picker callbacks ─────────────────────────────────────
  bot.callbackQuery(/^(buy|sell):asset:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const side = ctx.match[1] as "buy" | "sell";
    const asset = ctx.match[2];
    if (!asset) return;
    if (asset === "custom") {
      ctx.session.awaitingTradeAmount = { side, asset: "" };
      await reply(ctx, `Send the asset symbol (e.g. ${code("BTC")} or ${code("ETH")}):`);
      return;
    }
    await ctx.editMessageText(tradeAmountPickerMessage(side, asset), { ...REPLY_OPTIONS, reply_markup: tradeAmountPickerKeyboard(side, asset) }).catch(() =>
      reply(ctx, tradeAmountPickerMessage(side, asset), { reply_markup: tradeAmountPickerKeyboard(side, asset) })
    );
  });

  bot.callbackQuery(/^(buy|sell):exec:([^:]+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const side = ctx.match[1] as "buy" | "sell";
    const asset = ctx.match[2];
    const notional = ctx.match[3];
    if (!asset || !notional) return;
    await withWallet(ctx, deps, async (user) => {
      await ensureRemoteApproved(user, deps);
      const parsed = parseOrderCommand(`${asset} $${notional}`, side);
      const intent = orderIntent(parsed, 5);
      const preflight = await checkedPreflight(deps.hyperliquid, intent, user.walletAddress);
      assertPreflightValid(preflight);
      await savePendingAndAsk(ctx, deps.database, user, "order", intent, intent_summary(intent), orderConfirmation(intent, parsed, preflight),
        (id) => leverageAndConfirmKeyboard(id, 5));
    });
  });

  bot.callbackQuery(/^(buy|sell):amount:custom:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const side = ctx.match[1] as "buy" | "sell";
    const asset = ctx.match[2];
    if (!asset) return;
    ctx.session.awaitingTradeAmount = { side, asset };
    await reply(ctx, `Send the amount — USD (e.g. ${code("$150")}) or base units (e.g. ${code("0.002")} BTC):`);
  });

  // ── Whales picker callbacks ──────────────────────────────────────────────
  bot.callbackQuery(/^whales:asset:(.+)$/, async (ctx) => {
    await ctx.answerCallbackQuery();
    const asset = ctx.match[1];
    if (!asset) return;
    if (asset === "custom") {
      ctx.session.awaitingWhalesAsset = true;
      await reply(ctx, `Send the asset symbol (e.g. ${code("BTC")}):`);
      return;
    }
    const telegramId = requireTelegramId(ctx);
    await deps.premiumGate.authorize({ telegramId, command: "whales" });
    const rows = await deps.sqlExplorer.whaleTrades(asset);
    await reply(ctx, whalesMessage(asset, rows));
  });

  bot.command("top10", async (ctx) => {
    const telegramId = requireTelegramId(ctx);
    const quota = consumeFreeDailyQuota({
      database: deps.database,
      telegramId,
      command: "top10",
      limit: getFreeIntelDailyLimit(deps)
    });
    if (!quota.allowed) {
      await reply(ctx, dailyQuotaReachedMessage("top10"));
      return;
    }
    const rows = await deps.sqlExplorer.top10Volume24h();
    await reply(ctx, top10Message(rows, quota.remaining));
  });

  bot.command("funding", async (ctx) => {
    const telegramId = requireTelegramId(ctx);
    const quota = consumeFreeDailyQuota({
      database: deps.database,
      telegramId,
      command: "funding",
      limit: getFreeIntelDailyLimit(deps)
    });
    if (!quota.allowed) {
      await reply(ctx, dailyQuotaReachedMessage("funding"));
      return;
    }
    const rows = await deps.sqlExplorer.currentFunding();
    await reply(ctx, fundingMessage(rows, quota.remaining));
  });

  bot.command("status", async (ctx) => {
    const telegramId = requireTelegramId(ctx);
    const user = deps.database.getUser(telegramId);
    const approval = user ? await refreshApprovalStatus(user, deps) : undefined;
    const freeLimit = getFreeIntelDailyLimit(deps);
    await reply(
      ctx,
      statusMessage(
        user?.walletAddress,
        approval?.tradingEnabled,
        deps.database.remainingDailyQuota(telegramId, "top10", freeLimit),
        deps.database.remainingDailyQuota(telegramId, "funding", freeLimit)
      )
    );
  });

  bot.command("pnl", async (ctx) => {
    await withWallet(ctx, deps, async (user) => {
      const telegramId = requireTelegramId(ctx);
      const period = parsePnlPeriod(commandArgs(ctx));
      if (!period) {
        await reply(ctx, pnlUsageHint());
        return;
      }
      await deps.premiumGate.authorize({ telegramId, command: "pnl" });
      const rows = await deps.sqlExplorer.realizedPnl(user.walletAddress, period);
      await reply(ctx, pnlMessage(period, rows));
    });
  });

  bot.command("whales", async (ctx) => {
    const telegramId = requireTelegramId(ctx);
    const asset = commandArgs(ctx).trim().toUpperCase();
    if (!asset) {
      await reply(ctx, whalesPickerMessage(), { reply_markup: whalesAssetPickerKeyboard() });
      return;
    }
    if (!/^[A-Z0-9-]{2,20}$/.test(asset)) {
      await reply(ctx, whalesUsageHint(), { reply_markup: whalesAssetPickerKeyboard() });
      return;
    }
    await deps.premiumGate.authorize({ telegramId, command: "whales" });
    const rows = await deps.sqlExplorer.whaleTrades(asset);
    await reply(ctx, whalesMessage(asset, rows));
  });

  bot.command("ask", async (ctx) => {
    const question = commandArgs(ctx);
    if (!question) {
      await reply(ctx, askUsageHint());
      return;
    }
    if (!deps.askAgent) {
      await reply(ctx, aiUnavailableMessage());
      return;
    }
    const telegramId = requireTelegramId(ctx);
    await deps.premiumGate.authorize({ telegramId, command: "ask" });
    const waitMsg = await ctx.reply(aiThinkingMessage("ask"), REPLY_OPTIONS);
    deps.askAgent.ask(question).then(async (ask) => {
      await ctx.api.editMessageText(ctx.chat!.id, waitMsg.message_id, aiAnswerMessage("ask", ask.answer, ask.queries.length), REPLY_OPTIONS);
    }).catch(async () => {
      await ctx.api.editMessageText(ctx.chat!.id, waitMsg.message_id, "Failed to get an answer. Please try again.", REPLY_OPTIONS).catch(() => undefined);
    });
  });

  bot.command("digest", async (ctx) => {
    if (!deps.askAgent) {
      await reply(ctx, aiUnavailableMessage());
      return;
    }
    const telegramId = requireTelegramId(ctx);
    await deps.premiumGate.authorize({ telegramId, command: "digest" });
    const waitMsg = await ctx.reply(aiThinkingMessage("digest"), REPLY_OPTIONS);
    deps.askAgent.ask(DIGEST_PROMPT).then(async (ask) => {
      await ctx.api.editMessageText(ctx.chat!.id, waitMsg.message_id, aiAnswerMessage("digest", ask.answer, ask.queries.length), REPLY_OPTIONS);
    }).catch(async () => {
      await ctx.api.editMessageText(ctx.chat!.id, waitMsg.message_id, "Failed to generate digest. Please try again.", REPLY_OPTIONS).catch(() => undefined);
    });
  });

  bot.on("message:text", async (ctx) => {
    // Awaiting custom asset for buy/sell (step 1: asset not yet set)
    if (ctx.session.awaitingTradeAmount && ctx.session.awaitingTradeAmount.asset === "") {
      const pending = ctx.session.awaitingTradeAmount;
      ctx.session.awaitingTradeAmount = undefined;
      const input = ctx.message.text.trim().toUpperCase();
      if (!/^[A-Z0-9-]{2,20}$/.test(input)) {
        await reply(ctx, `${STATUS.warn} Invalid asset symbol. Try again with ${code("/buy")} or ${code("/sell")}.`);
        return;
      }
      ctx.session.awaitingTradeAmount = { side: pending.side, asset: input };
      await reply(ctx, tradeAmountPickerMessage(pending.side, input), { reply_markup: tradeAmountPickerKeyboard(pending.side, input) });
      return;
    }
    // Awaiting custom amount for buy/sell (step 2: asset is known)
    if (ctx.session.awaitingTradeAmount && ctx.session.awaitingTradeAmount.asset !== "") {
      const { side, asset } = ctx.session.awaitingTradeAmount;
      ctx.session.awaitingTradeAmount = undefined;
      const raw = ctx.message.text.trim();
      // Integers and large decimals (≥1) without $ default to USD — matches button flow expectation
      // Small values like "0.002" are left as base-unit amounts
      const bareNumber = /^\d+(\.\d+)?$/.test(raw);
      const input = bareNumber && Number(raw) >= 1 ? `$${raw}` : raw;
      await withWallet(ctx, deps, async (user) => {
        await ensureRemoteApproved(user, deps);
        const parsed = parseOrderCommand(`${asset} ${input}`, side);
        const intent = orderIntent(parsed, 5);
        const preflight = await checkedPreflight(deps.hyperliquid, intent, user.walletAddress);
        assertPreflightValid(preflight);
        await savePendingAndAsk(ctx, deps.database, user, "order", intent, intent_summary(intent), orderConfirmation(intent, parsed, preflight),
          (id) => leverageAndConfirmKeyboard(id, 5));
      });
      return;
    }
    // Awaiting custom asset for whales
    if (ctx.session.awaitingWhalesAsset) {
      ctx.session.awaitingWhalesAsset = false;
      const asset = ctx.message.text.trim().toUpperCase();
      if (!/^[A-Z0-9-]{2,20}$/.test(asset)) {
        await reply(ctx, whalesUsageHint(), { reply_markup: whalesAssetPickerKeyboard() });
        return;
      }
      const telegramId = requireTelegramId(ctx);
      await deps.premiumGate.authorize({ telegramId, command: "whales" });
      const rows = await deps.sqlExplorer.whaleTrades(asset);
      await reply(ctx, whalesMessage(asset, rows));
      return;
    }
    if (ctx.session.awaitingAskQuestion) {
      ctx.session.awaitingAskQuestion = false;
      const question = ctx.message.text.trim();
      if (!question) {
        await reply(ctx, askUsageHint());
        return;
      }
      if (!deps.askAgent) {
        await reply(ctx, aiUnavailableMessage());
        return;
      }
      const telegramId = requireTelegramId(ctx);
      await deps.premiumGate.authorize({ telegramId, command: "ask" });
      await ctx.replyWithChatAction("typing").catch(() => undefined);
      const ask = await deps.askAgent.ask(question);
      await reply(ctx, aiAnswerMessage("ask", ask.answer, ask.queries.length));
      return;
    }
    if (!ctx.session.awaitingWalletImport) return;
    ctx.session.awaitingWalletImport = false;

    const telegramId = requireTelegramId(ctx);
    const privateKey = ctx.message.text.trim();
    await ctx.deleteMessage().catch(() => undefined);

    if (!validatePrivateKey(privateKey)) {
      await reply(ctx, invalidPrivateKeyMessage());
      return;
    }

    const existingUser = deps.database.getUser(telegramId);
    if (existingUser) {
      ctx.session.pendingWalletKey = privateKey;
      const overwriteKeyboard = new InlineKeyboard()
        .text("Yes, replace wallet", "wallet:overwrite:confirm")
        .text("Cancel", "wallet:overwrite:cancel");
      await reply(ctx, `${STATUS.warn} ${bold("Replace existing wallet?")}

Your current wallet ${code(shortAddress(existingUser.walletAddress))} will be replaced. This cannot be undone.`, { reply_markup: overwriteKeyboard });
      return;
    }

    const user = importAndStoreWallet({
      telegramId,
      username: ctx.from?.username,
      privateKey,
      encryption: deps.encryption,
      database: deps.database
    });
    await reply(ctx, walletReadyMessage("Wallet imported", user.walletAddress), {
      reply_markup: mainMenuKeyboard()
    });
  });

  bot.catch(async (error) => {
    const ctx = error.ctx;
    const err = error.error;
    const text = isBotUserError(err)
      ? botUserErrorMessage(err)
      : genericErrorMessage(asErrorMessage(err));
    await ctx.reply(text, REPLY_OPTIONS).catch(() => undefined);
  });

  return bot;
}

function tradeResultText(walletAddress: string, intent: TradeIntent, result: unknown): string {
  if (intent.kind === "order") return orderResultMessage(walletAddress, intent, result);
  if (intent.kind === "close") return closeResultMessage(walletAddress, intent, result);
  return cancelResultMessage(walletAddress, intent, result);
}

function extractOpenPositions(account: import("../services/hyperliquidGateway.js").AccountSnapshot): PositionButton[] {
  const positions = Array.isArray((account.clearinghouseState as Record<string, unknown>).assetPositions)
    ? (account.clearinghouseState as Record<string, unknown>).assetPositions as unknown[]
    : [];
  return positions
    .map((wrapper) => {
      const p = wrapper && typeof wrapper === "object"
        ? (wrapper as Record<string, unknown>).position as Record<string, unknown>
        : {};
      return p;
    })
    .filter((p) => Number(p.szi ?? 0) !== 0)
    .map((p) => {
      const size = Number(p.szi ?? 0);
      const upnl = Number(p.unrealizedPnl ?? 0);
      return {
        asset: String(p.coin ?? "?"),
        side: (size >= 0 ? "LONG" : "SHORT") as "LONG" | "SHORT",
        size: Math.abs(size).toFixed(4),
        unrealizedPnl: Number.isFinite(upnl) ? upnl : undefined,
        entryPx: p.entryPx != null ? String(p.entryPx) : undefined,
        positionValue: p.positionValue != null ? String(p.positionValue) : undefined,
        roe: p.returnOnEquity != null ? String(p.returnOnEquity) : undefined
      };
    });
}

export const BOT_COMMANDS = [
  { command: "start", description: "Start wallet setup" },
  { command: "menu", description: "Show quick action buttons" },
  { command: "help", description: "Show commands and examples" },
  { command: "wallet", description: "Show, create, or import wallet" },
  { command: "approve", description: "Approve Hyperliquid API builder fee" },
  { command: "approval", description: "Show live builder-fee approval status" },
  { command: "buy", description: "Buy asset: /buy BTC 0.001 or /buy BTC $10" },
  { command: "sell", description: "Sell asset: /sell BTC 0.001 or /sell BTC $10" },
  { command: "close", description: "Close position: /close BTC [fraction]" },
  { command: "positions", description: "Show latest position snapshot" },
  { command: "balance", description: "Show latest margin summary" },
  { command: "portfolio", description: "All-DEX portfolio snapshot via hl_portfolioState" },
  { command: "orders", description: "Show open orders" },
  { command: "cancel", description: "Cancel orders by id, asset, or all" },
  { command: "top10", description: "Top 10 markets by 24h volume" },
  { command: "funding", description: "Current funding rates" },
  { command: "pnl", description: "Realized PNL: /pnl [24h|7d|30d]" },
  { command: "whales", description: "Large trades: /whales BTC" },
  { command: "ask", description: "AI: /ask any market question" },
  { command: "digest", description: "AI daily Hyperliquid market digest" },
  { command: "status", description: "Health, wallet, and quotas" }
];

async function handleWalletCreate(ctx: BotContext, deps: BotDependencies): Promise<void> {
  const telegramId = requireTelegramId(ctx);
  const { privateKey, user } = createAndStoreWallet({
    telegramId,
    username: ctx.from?.username,
    encryption: deps.encryption,
    database: deps.database
  });
  await reply(ctx, walletReadyMessage("Wallet created", user.walletAddress, privateKey), {
    reply_markup: mainMenuKeyboard()
  });
}

async function handleWalletImportPrompt(ctx: BotContext): Promise<void> {
  ctx.session.awaitingWalletImport = true;
  await reply(ctx, privateKeyPromptMessage());
}

async function savePendingAndAsk(
  ctx: BotContext,
  database: AppDatabase,
  user: UserRecord,
  kind: PendingTradeKind,
  action: unknown,
  summary: string,
  confirmationText: string,
  keyboardBuilder: (id: string) => InlineKeyboard = confirmTradeKeyboard
): Promise<void> {
  const id = createId("trade");
  database.savePendingTrade({
    id,
    telegramId: user.telegramId,
    kind,
    action,
    summary,
    expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString()
  });
  await reply(ctx, confirmationText, { reply_markup: keyboardBuilder(id) });
}

function commandArgs(ctx: BotContext): string {
  return typeof ctx.match === "string" ? ctx.match.trim() : "";
}

function getStoredUser(ctx: BotContext, database: AppDatabase): UserRecord | undefined {
  const telegramId = ctx.from?.id ? String(ctx.from.id) : undefined;
  return telegramId ? database.getUser(telegramId) : undefined;
}

function requireTelegramId(ctx: BotContext): string {
  if (!ctx.from?.id) {
    throw new Error("Telegram user id is missing");
  }
  return String(ctx.from.id);
}

async function withWallet(
  ctx: BotContext,
  deps: BotDependencies,
  handler: (user: UserRecord) => Promise<void>
): Promise<void> {
  const telegramId = requireTelegramId(ctx);
  const user = deps.database.getUser(telegramId);
  if (!user) {
    await reply(ctx, walletNotFoundMessage());
    return;
  }
  await handler(user);
}

export function isApprovedStatus(status: unknown): boolean {
  return isTradingEnabledApproval(status);
}

export function isTradingEnabledApproval(status: unknown): boolean {
  return Boolean(
    status &&
      typeof status === "object" &&
      (status as { approved?: unknown }).approved === true &&
      ((status as { canTradePerps?: unknown }).canTradePerps === true ||
        (status as { canTradeSpot?: unknown }).canTradeSpot === true)
  );
}

async function ensureRemoteApproved(user: UserRecord, deps: BotDependencies): Promise<void> {
  const approval = await refreshApprovalStatus(user, deps);
  if (!approval.tradingEnabled) {
    throw new BotUserError("Builder fee is not approved yet", {
      hint: "Run /approve to enable trading. The approval is one-time and capped at 1%.",
      severity: "warn"
    });
  }
}

async function refreshApprovalStatus(
  user: UserRecord,
  deps: BotDependencies
): Promise<{ tradingEnabled: boolean; status: unknown }> {
  const status = await deps.hyperliquid.checkApproval(user.walletAddress);
  const tradingEnabled = isTradingEnabledApproval(status);
  deps.database.setApproved(user.telegramId, tradingEnabled);
  return { tradingEnabled, status };
}

function getFreeIntelDailyLimit(deps: BotDependencies): number {
  return deps.freeIntelDailyLimit ?? FREE_INTEL_DAILY_LIMIT;
}

function orderIntent(parsed: ReturnType<typeof parseOrderCommand>, leverage = 5): OrderIntent {
  return {
    kind: "order",
    asset: parsed.asset,
    side: parsed.side,
    sizingMode: parsed.sizingMode,
    ...(parsed.size ? { size: parsed.size } : {}),
    ...(parsed.notionalUsd ? { notionalUsd: parsed.notionalUsd } : {}),
    ...(parsed.price ? { price: parsed.price } : {}),
    tif: parsed.tif,
    ...(parsed.tif === "market" ? { slippage: DEFAULT_MARKET_SLIPPAGE } : {}),
    leverage
  };
}

function parsedFromIntent(intent: OrderIntent): { sizingMode: string; size?: string; notionalUsd?: string; price?: string } {
  return {
    sizingMode: intent.sizingMode,
    size: intent.size,
    notionalUsd: intent.notionalUsd,
    price: intent.price
  };
}

async function checkedPreflight(
  hyperliquid: HyperliquidGateway,
  intent: TradeIntent,
  user: `0x${string}`
) {
  const preflight = await hyperliquid.preflight(intent, user);
  assertPreflightValid(preflight);
  return preflight;
}

function parsePnlPeriod(input: string): "24h" | "7d" | "30d" | undefined {
  const period = input.trim().toLowerCase();
  if (!period) return "7d";
  if (period === "24h" || period === "7d" || period === "30d") return period;
  return undefined;
}
