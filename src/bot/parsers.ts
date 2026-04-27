import type { ParsedOrder } from "../types/domain.js";
import { BotUserError } from "../lib/botUserError.js";

const ASSET_RE = /^[A-Z0-9-]{2,20}$/;
const ORDER_USAGE_HINT =
  "Format: /<buy|sell> <asset> <size|$notional> [price|market]. Examples: /buy BTC 0.001 or /buy BTC $25.";
const CLOSE_USAGE_HINT = "Format: /close <asset> [fraction 0–1]. Example: /close BTC 0.5.";
const ASSET_HINT = "Use a Hyperliquid market symbol like BTC, ETH, HYPE, or SOL.";

export function parseOrderCommand(input: string, side: "buy" | "sell"): ParsedOrder {
  const [assetRaw, amountRaw, thirdRaw, fourthRaw, ...extra] = input.trim().split(/\s+/).filter(Boolean);
  if (!assetRaw || !amountRaw || extra.length > 0) {
    throw new BotUserError(`Couldn't read that ${side} command`, { hint: ORDER_USAGE_HINT });
  }

  const asset = assetRaw.toUpperCase();
  if (!ASSET_RE.test(asset)) {
    throw new BotUserError("Unrecognized asset symbol", { hint: ASSET_HINT });
  }

  const notionalFromDollar = amountRaw.startsWith("$");
  const amountValue = notionalFromDollar ? amountRaw.slice(1) : amountRaw;
  if (!isPositiveDecimal(amountValue)) {
    throw new BotUserError(notionalFromDollar ? "Notional must be positive" : "Size must be positive", {
      hint: ORDER_USAGE_HINT
    });
  }
  const normalizedAmount = normalizeDecimal(amountValue);

  const usdMarker = thirdRaw?.toLowerCase();
  const isUsdNotional = notionalFromDollar || usdMarker === "usd" || usdMarker === "usdc";
  const priceRaw = isUsdNotional && !notionalFromDollar ? fourthRaw : thirdRaw;
  if (notionalFromDollar && fourthRaw) {
    throw new BotUserError(`Couldn't read that ${side} command`, { hint: ORDER_USAGE_HINT });
  }
  if (!notionalFromDollar && thirdRaw && (usdMarker === "usd" || usdMarker === "usdc") && fourthRaw && fourthRaw.toLowerCase() === "usd") {
    throw new BotUserError(`Couldn't read that ${side} command`, { hint: ORDER_USAGE_HINT });
  }

  const explicitMarket = priceRaw?.toLowerCase() === "market";
  if (priceRaw && !explicitMarket && !isPositiveDecimal(priceRaw)) {
    throw new BotUserError("Price must be a positive number or 'market'", { hint: ORDER_USAGE_HINT });
  }
  const price = priceRaw && !explicitMarket ? normalizeDecimal(priceRaw) : undefined;

  return {
    asset,
    side,
    sizingMode: isUsdNotional ? "notional" : "base",
    ...(isUsdNotional ? { notionalUsd: normalizedAmount } : { size: normalizedAmount }),
    price,
    tif: priceRaw && !explicitMarket ? "gtc" : "market"
  };
}

export function orderAction(parsed: ParsedOrder) {
  return {
    type: "order",
    orders: [
      {
        asset: parsed.asset,
        side: parsed.side,
        size: parsed.size ?? parsed.notionalUsd ?? "",
        ...(parsed.sizingMode === "notional" ? { sizingMode: "notional" } : {}),
        tif: parsed.tif,
        ...(parsed.price ? { price: parsed.price } : {})
      }
    ]
  };
}

export function parseCloseCommand(input: string): { asset: string; fraction?: number } {
  const [assetRaw, fractionRaw, ...extra] = input.trim().split(/\s+/).filter(Boolean);
  if (!assetRaw || extra.length > 0) {
    throw new BotUserError("Couldn't read that close command", { hint: CLOSE_USAGE_HINT });
  }
  const asset = assetRaw.toUpperCase();
  if (!ASSET_RE.test(asset)) {
    throw new BotUserError("Unrecognized asset symbol", { hint: ASSET_HINT });
  }
  if (!fractionRaw) return { asset };
  const fraction = Number(fractionRaw);
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) {
    throw new BotUserError("Fraction must be between 0 and 1", { hint: CLOSE_USAGE_HINT });
  }
  return { asset, fraction };
}

export function isPositiveDecimal(value: string): boolean {
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) return false;
  return Number(value) > 0;
}

function normalizeDecimal(value: string): string {
  return value.startsWith(".") ? `0${value}` : value;
}
