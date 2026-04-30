import { formatPrice, formatSize, formatPercent } from "../lib/numbers.js";
import { shortAddress, formatTimestamp, formatOpenInterest } from "../lib/format.js";
import { extractArray, type AccountSnapshot, type OrderIntent, type CloseIntent, type CancelIntent, type TradeIntent, DEFAULT_MARKET_SLIPPAGE } from "../services/hyperliquidGateway.js";
import { preflightErrorMessages, type HyperliquidPreflightResponse } from "../services/hyperliquid.js";
import type { BotUserError } from "../lib/botUserError.js";
import type { PremiumCommand } from "../services/premiumGate.js";
import type { ClearinghouseState, PortfolioState } from "../services/quicknodeHyperliquid.js";

export const HTML_PARSE_MODE = "HTML" as const;
const TELEGRAM_MAX = 3900;
const EXPLORER_BASE = "https://app.hyperliquid.xyz/explorer";

export const STATUS = { ok: "✓", warn: "⚠", err: "✗", info: "•", confirm: "🔍" } as const;

export function escapeHtml(input: string): string {
  return input.replace(/[&<>]/g, (ch) => (ch === "&" ? "&amp;" : ch === "<" ? "&lt;" : "&gt;"));
}

export function bold(text: string): string {
  return `<b>${escapeHtml(text)}</b>`;
}

export function code(text: string): string {
  return `<code>${escapeHtml(text)}</code>`;
}

export function link(text: string, url: string): string {
  return `<a href="${escapeHtml(url)}">${escapeHtml(text)}</a>`;
}

export function explorerAddressUrl(address: string): string {
  return `${EXPLORER_BASE}/address/${address}`;
}

export function explorerTxUrl(hash: string): string {
  return `${EXPLORER_BASE}/tx/${hash}`;
}

function joinLines(lines: Array<string | undefined | null | false>): string {
  return lines.filter((line): line is string => typeof line === "string").join("\n").slice(0, TELEGRAM_MAX);
}

function row(label: string, value: string): string {
  return `${escapeHtml(label)}: ${value}`;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

type NormalizedOrderResult = {
  oid: number | null;
  status: string;
  asset: string;
  side: string;
  size: string | null;
  filledSize: string | null;
  avgPrice: string | null;
  price: string | null;
  error?: string;
};

export function normalizeOrderResult(payload: unknown): NormalizedOrderResult {
  const r = record(payload);
  const status = String(r.status ?? "submitted");
  const oidValue = r.oid ?? r.orderId ?? r.id;
  const oid = typeof oidValue === "number" ? oidValue : oidValue !== undefined && oidValue !== null ? Number(oidValue) || null : null;
  return {
    oid,
    status,
    asset: String(r.asset ?? r.coin ?? ""),
    side: String(r.side ?? "").toLowerCase(),
    size: r.size != null ? String(r.size) : null,
    filledSize: r.filledSize != null ? String(r.filledSize) : null,
    avgPrice: r.avgPrice != null ? String(r.avgPrice) : null,
    price: r.price != null ? String(r.price) : null,
    error: status === "error" || status === "rejected" ? String(r.error ?? r.reason ?? "rejected") : undefined
  };
}

export function welcomeMessage(): string {
  return joinLines([
    bold("Welcome to HyperTrade"),
    "",
    "Trade Hyperliquid right from Telegram.",
    "Powered by Quicknode Hyperliquid API and SQL Explorer.",
    "",
    bold("Security note"),
    "Your private key is encrypted on this server to sign trades for you. Use a dedicated wallet with limited funds.",
    "",
    "Choose an option below:"
  ]);
}

export function inviteOnlyMessage(): string {
  return joinLines([
    `${STATUS.warn} ${bold("Invite-only bot")}`,
    "",
    "This bot is currently in private beta.",
    "",
    `Enter your access code: ${code("/start <access-code>")}`
  ]);
}

export function wrongAccessCodeMessage(): string {
  return joinLines([
    `${STATUS.err} ${bold("Invalid access code")}`,
    "",
    `Double-check your code and try ${code("/start <access-code>")} again.`
  ]);
}

export function welcomeBackMessage(walletAddress: string): string {
  return joinLines([
    bold("Welcome back"),
    "",
    row("Wallet", code(shortAddress(walletAddress))),
    "",
    `Use ${code("/help")} for the full command list.`
  ]);
}

export function helpMessage(freeLimit: number): string {
  const section = (title: string, lines: string[]): string[] => [bold(title), ...lines, ""];
  return joinLines([
    bold("HyperTrade — commands"),
    "",
    ...section("Setup", [
      `${code("/wallet")} — show your stored wallet`,
      `${code("/wallet create")} — generate a new dedicated wallet`,
      `${code("/wallet import")} — import an existing wallet`,
      `${code("/approve")} — approve the Hyperliquid builder fee (one-time)`,
      `${code("/approval")} — show live approval status`
    ]),
    ...section("Trading", [
      `${code("/buy")} — pick asset + amount via buttons, or:`,
      `${code("/buy <asset> <size|$amount>")} — market order`,
      `${code("/buy <asset> <size|$amount> <price>")} — limit order`,
      `${code("/sell")} / ${code("/close")} — same pattern`,
      `${code("/orders")} — list open orders`,
      `${code("/cancel <id|asset|all>")} — cancel orders`
    ]),
    ...section("Account", [
      `${code("/positions")} — open positions`,
      `${code("/balance")} — margin summary`,
      `${code("/portfolio")} — all-DEX portfolio snapshot`,
      `${code("/status")} — wallet health and quotas`
    ]),
    ...section("Market intel", [
      `${code("/top10")} — top markets by 24h volume (${freeLimit}/day free)`,
      `${code("/funding")} — current funding rates (${freeLimit}/day free)`,
      `${code("/whales <asset>")} — large trades in the last 24h (premium)`,
      `${code("/pnl [24h|7d|30d]")} — realized PNL by coin (premium)`
    ]),
    ...section("AI", [
      `${code("/ask <question>")} — natural language market analysis (premium)`,
      `${code("/digest")} — AI daily Hyperliquid market digest (premium)`
    ])
  ]);
}

export function walletMessage(walletAddress: string, tradingEnabled: boolean): string {
  return joinLines([
    bold("Your wallet"),
    "",
    row("Address", code(walletAddress)),
    row("Trading enabled", tradingEnabled ? `${STATUS.ok} yes` : `${STATUS.warn} no — run /approve`),
    "",
    link("View on Hyperliquid Explorer", explorerAddressUrl(walletAddress)),
    "",
    bold("Funding checklist"),
    "1. Open Hyperliquid app deposit flow with this wallet connected.",
    "2. Deposit USDC from Arbitrum and keep some ETH for gas.",
    "3. Start with a small test deposit before real size."
  ]);
}

export function walletReadyMessage(prefix: "Wallet created" | "Wallet imported", walletAddress: string, privateKey?: string): string {
  return joinLines([
    bold(`${STATUS.ok} ${prefix}`),
    "",
    row("Address", code(walletAddress)),
    "",
    `Run ${code("/approve")} once to enable trading. This authorizes the bot's signing key to place orders on Hyperliquid on your behalf — you always control the funds.`,
    `The max-fee-rate is capped at 1% by Hyperliquid; the bot collects no fee. You only pay Hyperliquid's standard maker/taker rates (0.02%/0.05% perps).`,
    "",
    link("What is builder fee approval?", "https://hyperliquid.gitbook.io/hyperliquid-docs/trading/fees"),
    "",
    link("View on Hyperliquid Explorer", explorerAddressUrl(walletAddress)),
    privateKey ? "" : undefined,
    privateKey ? bold("Back up this private key now — it will not be shown again:") : undefined,
    privateKey ? code(privateKey) : undefined
  ]);
}

export function walletNotFoundMessage(): string {
  return joinLines([
    `${STATUS.warn} ${bold("No wallet found")}`,
    "",
    `Use ${code("/wallet create")} or ${code("/wallet import")} to get started.`
  ]);
}

export function privateKeyPromptMessage(): string {
  return joinLines([
    bold("Send your private key in the next message"),
    "",
    "The bot will delete that message immediately after reading it."
  ]);
}

export function invalidPrivateKeyMessage(): string {
  return `${STATUS.err} Invalid private key. Send a 0x-prefixed 64-character hex private key.`;
}

export function approvalStatusMessage(walletAddress: string, status: unknown, heading: string): string {
  const r = record(status);
  const approvalSigned = r.approved === true;
  const tradingEnabled = approvalSigned && (r.canTradePerps === true || r.canTradeSpot === true);
  const fee = record(r.feeBreakdown);
  return joinLines([
    bold(heading),
    "",
    row("Wallet", code(shortAddress(walletAddress))),
    row("Approval signed", approvalSigned ? `${STATUS.ok} yes` : `${STATUS.err} no`),
    row("Trading enabled", tradingEnabled ? `${STATUS.ok} yes` : `${STATUS.warn} no`),
    row("Max fee rate", `${String(r.maxFeeRate ?? "—")} (Hyperliquid cap — bot collects no fee)`),
    row("Perps", r.canTradePerps === true ? `${STATUS.ok} enabled` : `${STATUS.err} disabled`),
    row("Spot", r.canTradeSpot === true ? `${STATUS.ok} enabled` : `${STATUS.err} disabled`),
    "",
    link("View wallet on Explorer", explorerAddressUrl(walletAddress))
  ]);
}

export function builderFeeAlreadyApprovedMessage(walletAddress: string, status: unknown): string {
  return approvalStatusMessage(walletAddress, status, `${STATUS.ok} Builder fee already approved`);
}

export function builderFeeApprovedMessage(
  walletAddress: string,
  status: unknown,
  tradingEnabled: boolean,
  txHash?: string
): string {
  const heading = tradingEnabled
    ? `${STATUS.ok} Builder fee approved`
    : `${STATUS.warn} Approval submitted, trading not yet enabled`;
  const base = approvalStatusMessage(walletAddress, status, heading);
  if (!txHash) return base;
  return joinLines([base, "", link("View approval transaction", explorerTxUrl(txHash))]);
}

export function extractApprovalTxHash(payload: unknown): string | undefined {
  const r = record(payload);
  const candidates: unknown[] = [
    r.hash,
    r.txHash,
    record(r.exchangeResponse).hash,
    record(record(r.response).data).hash,
    record(r.buildResult).hash
  ];
  for (const value of candidates) {
    if (typeof value === "string" && /^0x[0-9a-fA-F]+$/.test(value)) return value;
  }
  return undefined;
}

export function tradeNotApprovedMessage(): string {
  return userErrorMessage("Builder fee is not approved yet", {
    hint: `Run ${code("/approve")} to enable trading. The approval is one-time and capped at 1%.`
  });
}

export function orderConfirmation(intent: OrderIntent, parsed: { sizingMode: string; size?: string; notionalUsd?: string; price?: string }, preflight: HyperliquidPreflightResponse): string {
  const isMarket = intent.tif === "market";
  const leverage = intent.leverage ?? 5;

  // For perps use LONG/SHORT; for spot keep BUY/SELL
  const isPerp = preflight.isSpot === false;
  const sideLabel = isPerp
    ? (intent.side === "buy" ? "LONG" : "SHORT")
    : intent.side.toUpperCase();

  // Avoid "BUY 3 AVAX AVAX" double-asset
  const heading = parsed.sizingMode === "base"
    ? `${sideLabel} ${parsed.size} ${intent.asset}`
    : `${sideLabel} $${parsed.notionalUsd} ${intent.asset}`;

  const resolvedNotional = preflight.resolvedNotional as number | undefined;
  const resolvedSize = preflight.resolvedSize as string | undefined;
  const requestedNotional = parsed.sizingMode === "notional" ? Number(parsed.notionalUsd) : undefined;
  const notionalDiffers = resolvedNotional !== undefined && requestedNotional !== undefined && Math.abs(resolvedNotional - requestedNotional) > 0.10;

  const market = preflight.isSpot === undefined ? null : preflight.isSpot ? "Spot" : "Perps";
  const orderType = isMarket ? "Market" : `Limit @ ${formatPrice(parsed.price)}`;

  // Fee: use API estimate, or compute ~0.05% taker from resolved notional
  const apiFee = preflight.estimatedFee !== undefined && preflight.estimatedFee !== null ? Number(preflight.estimatedFee) : NaN;
  const feeStr = Number.isFinite(apiFee) && apiFee > 0
    ? formatPrice(apiFee)
    : resolvedNotional ? `~${formatPrice(resolvedNotional * 0.0005)}` : null;

  const summary = [orderType, market, `${leverage}×`, isMarket ? `slip ${formatPercent(intent.slippage ?? DEFAULT_MARKET_SLIPPAGE)}` : null, feeStr ? `fee ${feeStr}` : null]
    .filter(Boolean).join(" · ");

  return joinLines([
    `${STATUS.confirm} ${bold(heading)}`,
    escapeHtml(summary),
    notionalDiffers && resolvedSize ? `${STATUS.info} Actual: ${resolvedSize} ${intent.asset} (${formatPrice(resolvedNotional)})` : undefined,
    "",
    preflightLine(preflight),
    `${STATUS.info} Tap leverage to change · expires 5 min`
  ]);
}

export function closeConfirmation(intent: CloseIntent, preflight: HyperliquidPreflightResponse): string {
  const fractionLabel = intent.fraction !== undefined && intent.fraction < 1 ? `${(intent.fraction * 100).toFixed(0)}% of ` : "";
  return joinLines([
    `${STATUS.confirm} ${bold("Confirm close")}`,
    "",
    bold(`Close ${fractionLabel}${intent.asset}`),
    "",
    row("Type", "Market"),
    row("Max slippage", formatPercent(intent.slippage ?? DEFAULT_MARKET_SLIPPAGE)),
    preflight.estimatedFee !== undefined ? row("Est. fee", formatPrice(preflight.estimatedFee)) : undefined,
    "",
    preflightLine(preflight),
    "",
    `${STATUS.warn} Check ${code("/positions")} before confirming. Expires in 5 minutes.`
  ]);
}

export function cancelConfirmation(intent: CancelIntent, preflight: HyperliquidPreflightResponse): string {
  const target =
    intent.selector.type === "all"
      ? "all open orders"
      : intent.selector.type === "asset"
        ? `all ${intent.selector.asset} orders`
        : `order #${intent.selector.orderId}${intent.selector.asset ? ` (${intent.selector.asset})` : ""}`;
  return joinLines([
    `${STATUS.confirm} ${bold("Confirm cancel")}`,
    "",
    bold(`Cancel ${target}`),
    "",
    preflightLine(preflight),
    "",
    `${STATUS.info} Expires in 5 minutes.`
  ]);
}

function preflightLine(preflight: HyperliquidPreflightResponse): string {
  const errors = preflightErrorMessages(preflight.errors);
  if (preflight.valid === false || errors.length > 0) {
    return `${STATUS.err} Preflight failed: ${errors.join("; ") || "rejected"}`;
  }
  return `${STATUS.ok} Preflight passed`;
}

export function orderResultMessage(walletAddress: string, intent: OrderIntent, payload: unknown): string {
  const r = normalizeOrderResult(payload);
  const isFilled = r.status.toLowerCase() === "filled";
  const isError = Boolean(r.error);
  const titleIcon = isError ? STATUS.err : isFilled ? STATUS.ok : STATUS.info;
  const titleVerb = isError ? "Order rejected" : isFilled ? "Order filled" : "Order submitted";

  const side = (r.side || intent.side).toUpperCase();
  const asset = r.asset || intent.asset;
  const sizeNum = r.filledSize ?? r.size ?? intent.size ?? "";
  const priceNum = r.avgPrice ?? r.price;
  const notional = sizeNum && priceNum ? Number(sizeNum) * Number(priceNum) : null;

  return joinLines([
    `${titleIcon} ${bold(titleVerb)}`,
    "",
    bold(`${side} ${formatSize(sizeNum, asset)}${priceNum ? ` @ ${formatPrice(priceNum)}` : ""}`),
    "",
    notional !== null && Number.isFinite(notional) ? row("Notional", formatPrice(notional)) : undefined,
    r.status && !isError ? row("Status", r.status) : undefined,
    r.oid ? row("Order ID", code(String(r.oid))) : undefined,
    isError ? row("Reason", r.error ?? "—") : undefined,
    "",
    link("View activity on Explorer", explorerAddressUrl(walletAddress))
  ]);
}

export function closeResultMessage(walletAddress: string, intent: CloseIntent, payload: unknown): string {
  const r = normalizeOrderResult(payload);
  const isFilled = r.status.toLowerCase() === "filled";
  const isError = Boolean(r.error);
  const titleIcon = isError ? STATUS.err : isFilled ? STATUS.ok : STATUS.info;
  const titleVerb = isError ? "Close rejected" : isFilled ? "Position closed" : "Close submitted";
  const fractionLabel = intent.fraction !== undefined && intent.fraction < 1 ? `${(intent.fraction * 100).toFixed(0)}% of ` : "";
  const sizeNum = r.filledSize ?? r.size;
  const priceNum = r.avgPrice ?? r.price;

  return joinLines([
    `${titleIcon} ${bold(titleVerb)}`,
    "",
    bold(`${fractionLabel}${intent.asset}${sizeNum ? ` — ${formatSize(sizeNum, intent.asset)}` : ""}${priceNum ? ` @ ${formatPrice(priceNum)}` : ""}`),
    "",
    r.oid ? row("Order ID", code(String(r.oid))) : undefined,
    isError ? row("Reason", r.error ?? "—") : undefined,
    "",
    link("View activity on Explorer", explorerAddressUrl(walletAddress))
  ]);
}

export function cancelResultMessage(walletAddress: string, intent: CancelIntent, payload: unknown): string {
  const r = record(payload);
  const statuses = extractArray(record(r.response).data ?? r.statuses ?? r.data);
  const cancelled = statuses.length > 0 ? statuses.length : undefined;
  const target =
    intent.selector.type === "all"
      ? "all open orders"
      : intent.selector.type === "asset"
        ? `all ${intent.selector.asset} orders`
        : `order #${intent.selector.orderId}`;
  return joinLines([
    `${STATUS.ok} ${bold("Cancelled")}`,
    "",
    row("Target", target),
    cancelled !== undefined ? row("Affected", String(cancelled)) : undefined,
    "",
    link("View activity on Explorer", explorerAddressUrl(walletAddress))
  ]);
}

export function tradeConfirmationExpiredMessage(): string {
  return `${STATUS.warn} That confirmation expired or was already handled.`;
}

export function tradeConfirmationStaleMessage(): string {
  return `${STATUS.warn} That confirmation was created before the latest update. Please run the command again.`;
}

export function tradeCancelledByUserMessage(): string {
  return `${STATUS.info} Cancelled. Nothing was signed or sent.`;
}

export function positionsMessage(walletAddress: string, account: AccountSnapshot): string {
  const positions = extractArray(account.clearinghouseState.assetPositions)
    .map((wrapper) => record(record(wrapper).position))
    .filter((p) => Number(p.szi ?? 0) !== 0);

  if (positions.length === 0) {
    return joinLines([bold("Open positions"), "", `${STATUS.info} No open positions.`, "", link("View activity on Explorer", explorerAddressUrl(walletAddress))]);
  }

  const lines = positions.flatMap((p) => {
    const size = Number(p.szi ?? 0);
    const side = size >= 0 ? "LONG" : "SHORT";
    const asset = String(p.coin ?? "?");
    const upnl = Number(p.unrealizedPnl ?? 0);
    const upnlIcon = upnl > 0 ? STATUS.ok : upnl < 0 ? STATUS.err : STATUS.info;
    return [
      bold(`${asset} ${side} ${formatSize(Math.abs(size), asset)}`),
      row("Entry", formatPrice(p.entryPx)),
      row("Value", formatPrice(p.positionValue)),
      `${row("uPNL", formatPrice(upnl))} ${upnlIcon}`,
      row("ROE", formatPercent(p.returnOnEquity)),
      row("Liq", p.liquidationPx != null ? formatPrice(p.liquidationPx) : "—"),
      row("Margin", formatPrice(p.marginUsed)),
      ""
    ];
  });

  return joinLines([bold("Open positions"), "", ...lines, link("View activity on Explorer", explorerAddressUrl(walletAddress))]);
}

export function portfolioMessage(walletAddress: string, state: PortfolioState): string {
  const dexEntries = Object.entries(state.clearinghouseState ?? {});
  const dexRows = dexEntries
    .map(([dex, ch]) => summarizeDex(dex, ch))
    .filter((entry) => entry.hasActivity);

  const totalValue = dexEntries.reduce((sum, [, ch]) => sum + summaryValue(ch), 0);
  const totalUpnl = dexEntries.reduce((sum, [, ch]) => sum + assetUpnl(ch), 0);
  const totalWithdrawable = dexEntries.reduce((sum, [, ch]) => sum + Number(ch.withdrawable ?? 0), 0);

  const spotBalances = extractArray(record(state.spotClearinghouseState).balances)
    .map((b) => record(b))
    .filter((b) => Number(b.total ?? 0) !== 0)
    .slice(0, 5);

  const dexLines = dexRows.length > 0
    ? dexRows.map((r) => `${STATUS.info} ${bold(r.dex)} — ${formatPrice(r.value)} (${r.openPositions} open${r.upnl !== 0 ? `, ${r.upnl > 0 ? "+" : ""}${formatPrice(r.upnl)} uPNL` : ""})`)
    : [`${STATUS.info} No open perp activity across DEXes.`];

  const spotLines = spotBalances.length > 0
    ? spotBalances.map((b) => row(String(b.coin ?? "?"), `${b.total ?? "0"}`))
    : [`${STATUS.info} No non-zero spot balances.`];

  const abstraction = state.userAbstraction;

  return joinLines([
    bold("Portfolio (all Hyperliquid DEXes)"),
    "",
    row("Total account value", formatPrice(totalValue)),
    row("Withdrawable", formatPrice(totalWithdrawable)),
    `${row("Combined uPNL", formatPrice(totalUpnl))} ${totalUpnl > 0 ? STATUS.ok : totalUpnl < 0 ? STATUS.err : STATUS.info}`,
    "",
    bold("Perp DEXes"),
    ...dexLines,
    "",
    bold("Spot"),
    ...spotLines,
    "",
    `${STATUS.info} Powered by Quicknode ${code("hl_portfolioState")}.`,
    link("View activity on Explorer", explorerAddressUrl(walletAddress))
  ]);
}

export function portfolioUnavailableMessage(): string {
  return joinLines([
    `${STATUS.warn} ${bold("Portfolio unavailable")}`,
    "",
    `${code("/portfolio")} needs ${code("QUICKNODE_HYPERLIQUID_RPC_URL")} (or ${code("QUICKNODE_RPC_URL")}) to call ${code("hl_portfolioState")}.`,
    "Set the env var and restart the bot to enable it."
  ]);
}

function summarizeDex(dex: string, ch: ClearinghouseState): { dex: string; value: number; openPositions: number; upnl: number; hasActivity: boolean } {
  const value = summaryValue(ch);
  const positions = extractArray(ch.assetPositions)
    .map((wrapper) => record(record(wrapper).position))
    .filter((p) => Number(p.szi ?? 0) !== 0);
  const upnl = positions.reduce((sum, p) => sum + Number(p.unrealizedPnl ?? 0), 0);
  return {
    dex,
    value,
    openPositions: positions.length,
    upnl,
    hasActivity: value > 0 || positions.length > 0
  };
}

function summaryValue(ch: ClearinghouseState): number {
  const margin = ch.crossMarginSummary ?? ch.marginSummary;
  return Number(margin?.accountValue ?? 0);
}

function assetUpnl(ch: ClearinghouseState): number {
  return extractArray(ch.assetPositions)
    .map((wrapper) => record(record(wrapper).position))
    .reduce((sum, p) => sum + Number(p.unrealizedPnl ?? 0), 0);
}

export function balanceMessage(walletAddress: string, account: AccountSnapshot): string {
  const state = account.clearinghouseState;
  const margin = record(state.crossMarginSummary) ?? record(state.marginSummary);
  const spotBalances = extractArray(record(account.spotClearinghouseState).balances).filter((b) => {
    const r = record(b);
    return Number(r.total ?? 0) !== 0 || r.coin === "USDC";
  });

  const spotLines = spotBalances.length > 0
    ? spotBalances.slice(0, 8).map((b) => {
        const r = record(b);
        return row(String(r.coin ?? "?"), `${r.total ?? "0"} (hold ${r.hold ?? "0"})`);
      })
    : [`${STATUS.info} No non-zero spot balances.`];

  return joinLines([
    bold("Account balance"),
    "",
    bold("Perps"),
    row("Account value", formatPrice(margin.accountValue)),
    row("Withdrawable", formatPrice(state.withdrawable)),
    row("Margin used", formatPrice(margin.totalMarginUsed)),
    row("Notional", formatPrice(margin.totalNtlPos)),
    "",
    bold("Spot"),
    ...spotLines,
    "",
    link("View activity on Explorer", explorerAddressUrl(walletAddress))
  ]);
}

export function openOrdersMessage(walletAddress: string, payload: unknown): string {
  const rows = extractArray(payload);
  if (rows.length === 0) {
    return joinLines([bold("Open orders"), "", `${STATUS.info} No open orders.`, "", link("View activity on Explorer", explorerAddressUrl(walletAddress))]);
  }
  const lines = rows.flatMap((row, index) => {
    const r = record(row);
    const orderType = record(r.orderType);
    const limit = record(orderType.limit);
    const side = orderSide(r);
    const asset = String(r.asset ?? r.coin ?? "?");
    const size = String(r.size ?? r.sz ?? "");
    const price = r.limitPx ?? r.price ?? r.px;
    const oid = String(r.orderId ?? r.oid ?? r.id ?? "?");
    return [
      `${index + 1}. ${bold(`${asset} ${side} ${formatSize(size, asset)}`)} @ ${price ? formatPrice(price) : "market"}`,
      `   ${escapeHtml(`tif: ${String(r.tif ?? limit.tif ?? "?")} • reduce-only: ${r.reduceOnly === true} • oid: ${oid}`)}`,
      ""
    ];
  });
  return joinLines([bold("Open orders"), "", ...lines, link("View activity on Explorer", explorerAddressUrl(walletAddress))]);
}

function orderSide(r: Record<string, unknown>): string {
  const side = r.side ?? r.dir ?? r.isBuy;
  if (typeof side === "boolean") return side ? "BUY" : "SELL";
  return String(side ?? "").toUpperCase();
}

export function top10Message(rows: Array<Record<string, unknown>>, remaining: number): string {
  if (rows.length === 0) {
    return joinLines([bold("Top 10 by volume (24h)"), "", `${STATUS.info} No data.`]);
  }
  const lines = rows.map((r, i) => {
    const trades = Number(r.trade_count ?? 0);
    const tradesLabel = trades >= 1_000 ? `${(trades / 1_000).toFixed(1)}k` : String(trades);
    return `${i + 1}. ${bold(String(r.coin ?? "?"))} — ${formatPrice(r.volume_usd)} · ${tradesLabel} trades`;
  });
  return joinLines([
    bold("Top 10 by volume (24h)"),
    "",
    ...lines,
    "",
    `${STATUS.info} ${remaining} free call${remaining === 1 ? "" : "s"} remaining today`
  ]);
}

export function fundingMessage(rows: Array<Record<string, unknown>>, remaining: number): string {
  if (rows.length === 0) {
    return joinLines([bold("Funding rates"), "", `${STATUS.info} No data.`]);
  }
  const lines = rows.map((r) => {
    const rate = Number(r.funding_rate ?? 0);
    const emoji = rate > 0 ? "🟢" : rate < 0 ? "🔴" : "⚪";
    const oi = formatOpenInterest(r.open_interest);
    return `${emoji} ${bold(String(r.coin ?? "?"))} ${formatPercent(rate, 4)} · OI ${oi}`;
  });
  return joinLines([
    bold("Funding rates"),
    "",
    ...lines,
    "",
    "🟢 longs pay shorts  🔴 shorts pay longs  OI — = not reported",
    `${STATUS.info} ${remaining} free call${remaining === 1 ? "" : "s"} remaining today`
  ]);
}

export function dailyQuotaReachedMessage(command: string): string {
  return `${STATUS.warn} Daily ${code(`/${command}`)} limit reached. Try again tomorrow.`;
}

export function statusMessage(walletAddress: string | undefined, tradingEnabled: boolean | undefined, top10Remaining: number, fundingRemaining: number): string {
  return joinLines([
    bold("Bot status"),
    "",
    row("Wallet", walletAddress ? code(shortAddress(walletAddress)) : "not set"),
    row("Trading enabled", tradingEnabled === undefined ? "not checked" : tradingEnabled ? `${STATUS.ok} yes` : `${STATUS.warn} no`),
    row("/top10 remaining", String(top10Remaining)),
    row("/funding remaining", String(fundingRemaining)),
    walletAddress ? "" : undefined,
    walletAddress ? link("View activity on Explorer", explorerAddressUrl(walletAddress)) : undefined
  ]);
}

export function pnlMessage(period: string, rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) {
    return joinLines([bold(`Realized PNL (${period})`), "", `${STATUS.info} No realized PNL found for this period.`]);
  }
  const total = rows.reduce((sum, r) => sum + Number(r.realized_pnl ?? 0), 0);
  const totalEmoji = total > 0 ? "🟢" : total < 0 ? "🔴" : "⚪";
  const totalSign = total >= 0 ? "+" : "";
  const lines = rows.map((r) => {
    const pnl = Number(r.realized_pnl ?? 0);
    const fills = Number(r.trade_count ?? 0);
    const emoji = pnl > 0 ? "🟢" : pnl < 0 ? "🔴" : "⚪";
    const sign = pnl >= 0 ? "+" : "";
    const avgPerFill = fills > 0 ? ` · avg ${formatPrice(pnl / fills)}/fill` : "";
    return `${emoji} ${bold(String(r.coin ?? "?"))} — ${sign}${formatPrice(pnl)} (${fills} fill${fills === 1 ? "" : "s"}${avgPerFill})`;
  });
  return joinLines([
    bold(`Realized PNL — ${period}`),
    `${totalEmoji} ${bold("Total")}: ${totalSign}${formatPrice(total)} across ${rows.length} asset${rows.length === 1 ? "" : "s"}`,
    "",
    ...lines
  ]);
}

export function whalesMessage(asset: string, rows: Array<Record<string, unknown>>): string {
  if (rows.length === 0) {
    return joinLines([bold(`Whale trades — ${asset}`), "", `${STATUS.info} No trades over $100K in the last 24h.`]);
  }
  const lines = rows.map((r, i) => {
    const side = String(r.side ?? "?").toUpperCase();
    const isBuy = side === "BUY";
    const sideEmoji = isBuy ? "🟢" : "🔴";
    const addr = String(r.user ?? "");
    const shortAddr = shortAddress(addr);
    const addrLink = addr ? link(shortAddr, explorerAddressUrl(addr)) : "unknown";
    const ts = formatTimestamp(r.block_time, "short");
    return `${i + 1}. ${sideEmoji} ${bold(side)} ${formatPrice(r.notional_usd)} · ${addrLink} · ${escapeHtml(ts)}`;
  });
  return joinLines([bold(`Whale trades — ${asset} (24h)`), "", ...lines]);
}

export function notImplementedMessage(command: string): string {
  return joinLines([
    `${STATUS.info} ${bold(`/${command} not implemented yet`)}`,
    "",
    "This command needs the Claude analysis layer wired up. No premium usage was recorded."
  ]);
}

export function aiUnavailableMessage(): string {
  return userErrorMessage("AI is not configured", {
    hint: `Set ${code("ANTHROPIC_API_KEY")} on the bot to enable ${code("/ask")} and ${code("/digest")}.`,
    severity: "warn"
  });
}

export function askUsageHint(): string {
  return joinLines([
    `${STATUS.info} ${bold("Usage")}`,
    "",
    code("/ask <question>"),
    "",
    `Examples: ${code("/ask why is HYPE funding negative?")} or ${code("/ask which coin had the biggest 24h volume jump?")}`
  ]);
}

export function mainMenuMessage(): string {
  return joinLines([
    bold("Quick actions"),
    "",
    "Tap a button below, or type a command anytime.",
    `Use ${code("/help")} for the full list.`
  ]);
}

export function askPromptMessage(): string {
  return joinLines([
    bold("Ask the AI analyst"),
    "",
    "Send your question in the next message.",
    `Examples: ${code("Why is HYPE funding negative?")} or ${code("Which coin had the biggest 24h volume jump?")}`
  ]);
}

export function aiThinkingMessage(command: "ask" | "digest"): string {
  const label = command === "ask" ? "Analyzing your question" : "Generating market digest";
  return `${STATUS.info} ${bold(label)}, please wait\u2026`;
}

export function aiAnswerMessage(command: "ask" | "digest", answer: string, queryCount: number): string {
  const heading = command === "ask" ? "AI answer" : "Daily market digest";
  const footer = queryCount > 0
    ? `${STATUS.info} Powered by Claude + Quicknode SQL Explorer (${queryCount} ${queryCount === 1 ? "query" : "queries"}).`
    : `${STATUS.info} Powered by Claude + Quicknode SQL Explorer.`;
  return joinLines([
    bold(heading),
    "",
    escapeHtml(answer),
    "",
    footer
  ]);
}

export function genericErrorMessage(message: string): string {
  return userErrorMessage("Something went wrong", { hint: message });
}

type UserErrorOptions = {
  hint?: string;
  severity?: "error" | "warn";
};

export function userErrorMessage(title: string, options: UserErrorOptions = {}): string {
  const icon = options.severity === "warn" ? STATUS.warn : STATUS.err;
  return joinLines([
    `${icon} ${bold(title)}`,
    options.hint ? "" : undefined,
    options.hint ? options.hint : undefined
  ]);
}

export function botUserErrorMessage(error: BotUserError): string {
  return userErrorMessage(error.title, { hint: error.hint, severity: error.severity });
}

export function orderUsageHint(side: "buy" | "sell"): string {
  return joinLines([
    `${STATUS.info} ${bold("Usage")}`,
    "",
    `Market: ${code(`/${side} BTC $100`)} or ${code(`/${side} BTC 0.001`)}`,
    `Limit:  ${code(`/${side} BTC $100 95000`)} — third arg is the limit price`,
    "",
    "Or use the buttons below to pick an asset first."
  ]);
}

export function closePositionPickerMessage(): string {
  return joinLines([
    bold("Close a position"),
    "",
    "Tap a position to close it fully, or use a command for partial:",
    `${code("/close BTC 0.5")} — close 50%  ${code("/close BTC")} — close 100%`
  ]);
}

export function noOpenPositionsMessage(): string {
  return `${STATUS.info} No open positions found. Use ${code("/positions")} to verify.`;
}

export function closeUsageHint(): string {
  return joinLines([
    `${STATUS.info} ${bold("Usage")}`,
    "",
    code("/close <asset> [fraction]"),
    "",
    `Examples: ${code("/close BTC")} or ${code("/close BTC 0.5")}`,
    "",
    `Use ${code("/close")} with no arguments to pick from a button list of your open positions.`
  ]);
}

export function cancelUsageHint(): string {
  return joinLines([
    `${STATUS.info} ${bold("Usage")}`,
    "",
    code("/cancel <id|asset|all>"),
    "",
    `Examples: ${code("/cancel 12345")}, ${code("/cancel BTC")}, or ${code("/cancel all")}`
  ]);
}

export function whalesUsageHint(): string {
  return joinLines([
    `${STATUS.info} ${bold("Usage")}`,
    "",
    code("/whales <asset>"),
    "",
    `Example: ${code("/whales BTC")}`,
    "",
    "Or tap a popular asset below."
  ]);
}

export function whalesPickerMessage(): string {
  return joinLines([
    bold("Whale trades"),
    "",
    "Pick an asset to see large trades (>$100k) in the last 24h.",
    `Or run ${code("/whales <asset>")} directly.`
  ]);
}

export function tradeAssetPickerMessage(side: "buy" | "sell"): string {
  const verb = side === "buy" ? "long" : "short";
  return joinLines([
    bold(`What do you want to ${verb}?`),
    "",
    "Tap an asset, or type directly:",
    `${code(`/${side} BTC $100`)} — market  ${code(`/${side} BTC $100 94000`)} — limit`
  ]);
}

export function tradeAmountPickerMessage(side: "buy" | "sell", asset: string): string {
  const verb = side === "buy" ? "long" : "short";
  return joinLines([
    bold(`${verb.charAt(0).toUpperCase() + verb.slice(1)} ${asset} — how much?`),
    "",
    `Tap a preset amount (USD), or send a custom value:`,
    `${code("$150")} for USD · ${code("0.002")} for token units`
  ]);
}

export function sellPositionPickerMessage(): string {
  return joinLines([
    bold("Short / close a position"),
    "",
    "Tap a position to close it, or use the asset picker to open a new short.",
    `For a new short, use ${code("/sell BTC $100")} directly.`
  ]);
}

export function pnlUsageHint(): string {
  return joinLines([
    `${STATUS.info} ${bold("Usage")}`,
    "",
    code("/pnl [24h|7d|30d]"),
    "",
    `Default is ${code("7d")}.`
  ]);
}



export function intent_summary(intent: TradeIntent): string {
  if (intent.kind === "order") {
    const amount = intent.sizingMode === "notional" ? `$${intent.notionalUsd}` : `${intent.size} ${intent.asset}`;
    return `${intent.side.toUpperCase()} ${amount}`;
  }
  if (intent.kind === "close") {
    const f = intent.fraction !== undefined && intent.fraction < 1 ? `${(intent.fraction * 100).toFixed(0)}% of ` : "";
    return `Close ${f}${intent.asset}`;
  }
  return "Cancel order(s)";
}
