import { HyperliquidSDK } from "@quicknode/hyperliquid-sdk";
import { HyperliquidClient, type HyperliquidActionOptions, type HyperliquidPreflightResponse } from "./hyperliquid.js";
import type { OrderSide, OrderSizingMode } from "../types/domain.js";
import { BotUserError } from "../lib/botUserError.js";

export const DEFAULT_MARKET_SLIPPAGE = 0.03;
const DEFAULT_MIN_USD_NOTIONAL = 10;

export type OrderIntent = {
  kind: "order";
  asset: string;
  side: OrderSide;
  sizingMode: OrderSizingMode;
  size?: string;
  notionalUsd?: string;
  price?: string;
  tif: "market" | "gtc";
  slippage?: number;
  leverage?: number;
};

export type CloseIntent = {
  kind: "close";
  asset: string;
  fraction?: number;
  slippage?: number;
};

export type CancelIntent = {
  kind: "cancel";
  selector:
    | { type: "all" }
    | { type: "asset"; asset: string }
    | { type: "order"; orderId: number; asset?: string };
};

export type TradeIntent = OrderIntent | CloseIntent | CancelIntent;

export type AccountSnapshot = {
  clearinghouseState: Record<string, unknown>;
  spotClearinghouseState: Record<string, unknown>;
};

type SdkOptions = {
  privateKey?: string;
  autoApprove?: boolean;
  slippage?: number;
  maxFee?: string;
  timeout?: number;
};

type SdkLike = {
  approvalStatus(user?: string): Promise<Record<string, unknown>>;
  approveBuilderFee(maxFee?: string): Promise<Record<string, unknown>>;
  markets(): Promise<Record<string, unknown>>;
  getMid(asset: string): Promise<number>;
  preflight(asset: string, side: string, price: number | string, size: number | string, options?: Record<string, unknown>): Promise<Record<string, unknown>>;
  marketBuy(asset: string, options?: Record<string, unknown>): Promise<unknown>;
  marketSell(asset: string, options?: Record<string, unknown>): Promise<unknown>;
  buy(asset: string, options?: Record<string, unknown>): Promise<unknown>;
  sell(asset: string, options?: Record<string, unknown>): Promise<unknown>;
  closePosition(asset: string, options?: Record<string, unknown>): Promise<unknown>;
  cancel(oid: number, asset?: string | number): Promise<Record<string, unknown>>;
  cancelAll(asset?: string): Promise<Record<string, unknown>>;
  setLeverage?(asset: string, leverage: number, isCross?: boolean): Promise<unknown>;
  openOrders(user?: string): Promise<Record<string, unknown>>;
  info: {
    clearinghouseState(user: string, options?: Record<string, unknown>): Promise<Record<string, unknown>>;
    spotClearinghouseState(user: string): Promise<Record<string, unknown>>;
    frontendOpenOrders(user: string, options?: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
    openOrders(user: string, options?: Record<string, unknown>): Promise<Array<Record<string, unknown>>>;
  };
};

type SdkFactory = (endpoint: string | undefined, options: SdkOptions) => SdkLike;
type PreflightClient = Pick<HyperliquidClient, "preflight">;

type ResolvedOrder = {
  asset: string;
  side: OrderSide;
  price: string;
  size: string;
  tif: "market" | "gtc";
  szDecimals: number;
};

const TRADE_INTENT_KINDS = new Set<TradeIntent["kind"]>(["order", "close", "cancel"]);

export function isTradeIntent(value: unknown): value is TradeIntent {
  if (!value || typeof value !== "object") return false;
  const kind = (value as { kind?: unknown }).kind;
  return typeof kind === "string" && TRADE_INTENT_KINDS.has(kind as TradeIntent["kind"]);
}

export class HyperliquidGateway {
  private cachedReadSdk?: SdkLike;
  private cachedPreflightClient?: PreflightClient;
  private readonly resolutionCache = new WeakMap<OrderIntent, ResolvedOrder>();

  constructor(
    private readonly options: {
      endpoint?: string;
      sdkFactory?: SdkFactory;
      preflightClient?: PreflightClient;
      slippage?: number;
      minUsdNotional?: number;
    } = {}
  ) {}

  checkApproval(user: `0x${string}`): Promise<Record<string, unknown>> {
    return this.readSdk().approvalStatus(user);
  }

  approveBuilderFee(privateKey: `0x${string}`, maxFeeRate = "1%"): Promise<Record<string, unknown>> {
    return this.signedSdk(privateKey).approveBuilderFee(maxFeeRate);
  }

  async preflight(intent: TradeIntent, user: `0x${string}`): Promise<HyperliquidPreflightResponse> {
    if (intent.kind === "order") {
      const resolved = await this.resolveOrder(intent);
      const slippage = intent.slippage ?? this.slippage;
      const result = await this.preflightClient.preflight(orderPreflightAction(resolved, slippage), orderPreflightOptions(intent));
      const resolvedNotional = Number(resolved.size) * Number(resolved.price);
      return {
        ...result,
        resolvedSize: resolved.size,
        resolvedPrice: resolved.price,
        resolvedNotional: Number.isFinite(resolvedNotional) ? resolvedNotional : undefined
      };
    }

    if (intent.kind === "close") {
      const position = await this.requirePosition(user, intent.asset);
      return {
        valid: true,
        estimatedFee: undefined,
        assetInfo: {
          coin: position.coin,
          size: position.szi,
          fraction: intent.fraction ?? 1
        }
      };
    }

    await this.resolveCancelOrders(user, intent);
    return { valid: true };
  }

  async execute(intent: TradeIntent, user: `0x${string}`, privateKey: `0x${string}`): Promise<unknown> {
    const sdk = this.signedSdk(privateKey);
    if (intent.kind === "order") {
      const resolved = await this.resolveOrder(intent);
      const options = orderExecutionOptions(intent, resolved, this.slippage);
      try {
        if (intent.tif === "market") {
          return await (intent.side === "buy" ? sdk.marketBuy(intent.asset, options) : sdk.marketSell(intent.asset, options));
        }
        return await (intent.side === "buy" ? sdk.buy(intent.asset, options) : sdk.sell(intent.asset, options));
      } finally {
        this.resolutionCache.delete(intent);
      }
    }

    if (intent.kind === "close") {
      const fraction = intent.fraction ?? 1;
      if (fraction >= 1) {
        return sdk.closePosition(intent.asset, { slippage: intent.slippage ?? this.slippage });
      }
      const closeOrder = await this.partialCloseOrder(user, intent);
      return closeOrder.side === "buy"
        ? sdk.buy(intent.asset, { size: closeOrder.size, tif: "market", reduceOnly: true, slippage: intent.slippage ?? this.slippage })
        : sdk.sell(intent.asset, { size: closeOrder.size, tif: "market", reduceOnly: true, slippage: intent.slippage ?? this.slippage });
    }

    const orders = await this.resolveCancelOrders(user, intent);
    if (intent.selector.type === "all") {
      return sdk.cancelAll();
    }
    if (intent.selector.type === "asset") {
      return sdk.cancelAll(intent.selector.asset);
    }
    const order = orders[0];
    return sdk.cancel(intent.selector.orderId, intent.selector.asset ?? order?.asset);
  }

  async setLeverage(asset: string, leverage: number, user: `0x${string}`, privateKey: `0x${string}`): Promise<void> {
    const sdk = this.signedSdk(privateKey);
    if (typeof sdk.setLeverage === "function") {
      await sdk.setLeverage(asset, leverage, true);
    }
  }

  async openOrders(user: `0x${string}`): Promise<unknown> {
    const sdk = this.readSdk();
    try {
      return await sdk.info.frontendOpenOrders(user);
    } catch {
      return sdk.openOrders(user);
    }
  }

  async accountSnapshot(user: `0x${string}`): Promise<AccountSnapshot> {
    const sdk = this.readSdk();
    try {
      const [clearinghouseState, spotClearinghouseState] = await Promise.all([
        sdk.info.clearinghouseState(user),
        sdk.info.spotClearinghouseState(user)
      ]);
      return { clearinghouseState, spotClearinghouseState };
    } catch (error) {
      if (error instanceof Error && error.message.includes("Endpoint required")) {
        throw new Error("QUICKNODE_HYPERLIQUID_RPC_URL or QUICKNODE_RPC_URL is required for SDK account data.");
      }
      throw error;
    }
  }

  async validateAsset(asset: string): Promise<MarketMetadata> {
    const markets = await this.readSdk().markets();
    const metadata = findMarket(markets, asset);
    if (!metadata) {
      throw new BotUserError(`Unknown Hyperliquid market ${asset}`, {
        hint: "Use a major perp/spot symbol like BTC, ETH, HYPE, or SOL."
      });
    }
    return metadata;
  }

  async resolveCancelIntent(input: string, user: `0x${string}`): Promise<CancelIntent> {
    const args = input.trim().split(/\s+/).filter(Boolean);
    if (args.length === 0 || args.length > 2) {
      throw new BotUserError("Couldn't read that cancel command", {
        hint: "Format: /cancel <order_id|asset|all> or /cancel <asset> <order_id>."
      });
    }

    const selector: CancelIntent["selector"] =
      args.length === 2
        ? { type: "order", asset: args[0]!.toUpperCase(), orderId: parseOrderId(args[1]!) }
        : args[0]!.toLowerCase() === "all"
          ? { type: "all" }
          : /^\d+$/.test(args[0]!)
            ? { type: "order", orderId: parseOrderId(args[0]!) }
            : { type: "asset", asset: args[0]!.toUpperCase() };

    const intent: CancelIntent = { kind: "cancel", selector };
    await this.resolveCancelOrders(user, intent);
    return intent;
  }

  private async resolveOrder(intent: OrderIntent): Promise<ResolvedOrder> {
    const cached = this.resolutionCache.get(intent);
    if (cached) return cached;

    const metadata = await this.validateAsset(intent.asset);
    const szDecimals = requireSzDecimals(intent.asset, metadata);
    const price = intent.price ?? String(await this.readSdk().getMid(intent.asset));
    if (!Number.isFinite(Number(price)) || Number(price) <= 0) {
      throw new BotUserError(`Couldn't price ${intent.asset} right now`, {
        hint: "The mid price feed returned no value. Try again in a moment.",
        severity: "warn"
      });
    }

    const size =
      intent.sizingMode === "notional"
        ? sizeFromNotional(intent, Number(price), szDecimals)
        : roundSizeToDecimals(requireSize(intent.size), szDecimals);
    this.validateMinimumNotional(intent.asset, size, Number(price), intent);

    const resolved: ResolvedOrder = { asset: intent.asset, side: intent.side, price, size, tif: intent.tif, szDecimals };
    this.resolutionCache.set(intent, resolved);
    return resolved;
  }

  private async partialCloseOrder(user: `0x${string}`, intent: CloseIntent): Promise<{ side: OrderSide; size: string }> {
    const position = await this.requirePosition(user, intent.asset);
    const metadata = await this.validateAsset(intent.asset);
    const szDecimals = requireSzDecimals(intent.asset, metadata);
    const currentSize = Number(position.szi);
    const fraction = intent.fraction ?? 1;
    const rawSize = Math.abs(currentSize) * fraction;
    const closeSize = roundSizeDownToDecimals(rawSize, szDecimals);
    if (Number(closeSize) <= 0) {
      throw new BotUserError(`Position too small to partially close`, {
        hint: `No ${intent.asset} position size is available to close at ${szDecimals}-decimal precision. Try /close ${intent.asset} (full close).`
      });
    }
    return {
      side: currentSize > 0 ? "sell" : "buy",
      size: closeSize
    };
  }

  private async requirePosition(user: `0x${string}`, asset: string): Promise<{ coin?: string; szi?: string }> {
    const state = await this.readSdk().info.clearinghouseState(user);
    const positions = Array.isArray(state.assetPositions) ? state.assetPositions : [];
    const position = positions
      .map((entry) => (entry && typeof entry === "object" ? (entry as Record<string, unknown>).position : undefined))
      .find((entry) => {
        const record = entry && typeof entry === "object" ? (entry as Record<string, unknown>) : {};
        return String(record.coin ?? "").toUpperCase() === asset && Number(record.szi ?? 0) !== 0;
      }) as { coin?: string; szi?: string } | undefined;
    if (!position) {
      throw new BotUserError(`No open ${asset} position`, {
        hint: "Check /positions to see what's currently open before closing.",
        severity: "warn"
      });
    }
    return position;
  }

  private async resolveCancelOrders(user: `0x${string}`, intent: CancelIntent): Promise<Array<{ asset: string; orderId: number }>> {
    const orders = normalizeOrders(await this.openOrders(user));
    const selector = intent.selector;
    let selected: Array<{ asset: string; orderId: number }>;
    if (selector.type === "all") {
      selected = orders;
    } else if (selector.type === "asset") {
      selected = orders.filter((order) => order.asset === selector.asset);
    } else {
      selected = orders.filter((order) => order.orderId === selector.orderId && (!selector.asset || order.asset === selector.asset));
    }
    if (selected.length === 0) {
      throw new BotUserError("No matching open orders", {
        hint: "Run /orders to see currently open orders.",
        severity: "warn"
      });
    }
    return selected;
  }

  private validateMinimumNotional(asset: string, size: string, price: number, intent: OrderIntent): void {
    const slippage = intent.slippage ?? this.slippage;
    const minimum = this.options.minUsdNotional ?? DEFAULT_MIN_USD_NOTIONAL;
    const sizeNumber = Number(size);
    const requestedNotional = intent.sizingMode === "notional" ? Number(intent.notionalUsd) : sizeNumber * price;
    const worstCaseNotional =
      intent.tif === "market" && Number.isFinite(slippage) ? sizeNumber * price * (1 - slippage) : sizeNumber * price;

    const failsRequested = Number.isFinite(requestedNotional) && requestedNotional > 0 && requestedNotional < minimum;
    const failsWorstCase = Number.isFinite(worstCaseNotional) && worstCaseNotional > 0 && worstCaseNotional < minimum;

    if (!failsRequested && !failsWorstCase) return;

    const safeMinimum = intent.tif === "market" && Number.isFinite(slippage) ? minimum / Math.max(1 - slippage, 0.01) : minimum;
    const sizeHint = trimDecimal(safeMinimum / price);
    const recommended = Math.ceil(safeMinimum * 100) / 100;
    const inputHint = intent.sizingMode === "notional" ? `/${intent.side} ${asset} $${recommended}` : `/${intent.side} ${asset} ${sizeHint}`;
    const observed = failsRequested ? requestedNotional : worstCaseNotional;
    const reason = failsRequested
      ? `below the ${formatMinimum(minimum)} minimum`
      : `worst-case fill at ${formatPercent(slippage)} slippage is below the ${formatMinimum(minimum)} minimum`;
    throw new BotUserError(`Order is below the ${formatMinimum(minimum)} minimum`, {
      hint: `Order notional is about $${observed.toFixed(2)}, ${reason}. Try ${inputHint} or a larger amount.`
    });
  }

  private get slippage(): number {
    return this.options.slippage ?? DEFAULT_MARKET_SLIPPAGE;
  }

  private readSdk(): SdkLike {
    if (!this.cachedReadSdk) {
      this.cachedReadSdk = this.createSdk();
    }
    return this.cachedReadSdk;
  }

  private signedSdk(privateKey: `0x${string}`): SdkLike {
    return this.createSdk({ privateKey });
  }

  private get preflightClient(): PreflightClient {
    if (!this.cachedPreflightClient) {
      this.cachedPreflightClient = this.options.preflightClient ?? new HyperliquidClient();
    }
    return this.cachedPreflightClient;
  }

  private createSdk(options: SdkOptions = {}): SdkLike {
    const sdkOptions = {
      autoApprove: false,
      slippage: this.slippage,
      ...options
    };
    if (this.options.sdkFactory) {
      return this.options.sdkFactory(this.options.endpoint, sdkOptions);
    }
    return new HyperliquidSDK(this.options.endpoint, sdkOptions) as unknown as SdkLike;
  }
}

export type MarketMetadata = {
  name: string;
  szDecimals?: number;
  source: "perps" | "spot" | "hip3";
  raw: Record<string, unknown>;
};

export function normalizeOrders(payload: unknown): Array<{ asset: string; orderId: number; raw: Record<string, unknown> }> {
  const rows = extractArray(payload);
  return rows
    .map((row) => {
      const record = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
      const asset = String(record.asset ?? record.coin ?? record.a ?? "").toUpperCase();
      const orderId = Number(record.orderId ?? record.oid ?? record.o ?? record.id);
      return { asset, orderId, raw: record };
    })
    .filter((row) => row.asset && Number.isFinite(row.orderId));
}

export function extractArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.orders)) return record.orders;
    if (Array.isArray(record.data)) return record.data;
    if (Array.isArray(record.result)) return record.result;
  }
  return [];
}

function findMarket(markets: Record<string, unknown>, asset: string): MarketMetadata | undefined {
  const perps = Array.isArray(markets.perps) ? markets.perps : [];
  const spot = Array.isArray(markets.spot) ? markets.spot : [];
  const perp = findInRows(perps, asset);
  if (perp) return { ...perp, source: "perps" };
  const spotMarket = findInRows(spot, asset);
  if (spotMarket) return { ...spotMarket, source: "spot" };
  const hip3 = markets.hip3 && typeof markets.hip3 === "object" ? Object.values(markets.hip3) : [];
  for (const rows of hip3) {
    if (!Array.isArray(rows)) continue;
    const market = findInRows(rows, asset);
    if (market) return { ...market, source: "hip3" };
  }
  return undefined;
}

function findInRows(rows: unknown[], asset: string): Omit<MarketMetadata, "source"> | undefined {
  for (const row of rows) {
    const record = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    if (String(record.name ?? record.coin ?? "").toUpperCase() !== asset) continue;
    return {
      name: asset,
      szDecimals: typeof record.szDecimals === "number" ? record.szDecimals : undefined,
      raw: record
    };
  }
  return undefined;
}

function requireSzDecimals(asset: string, metadata: MarketMetadata): number {
  if (typeof metadata.szDecimals !== "number" || !Number.isInteger(metadata.szDecimals) || metadata.szDecimals < 0) {
    throw new BotUserError(`Asset metadata unavailable`, {
      hint: `Missing szDecimals for ${asset} in market metadata. Try again or use a different asset.`
    });
  }
  return metadata.szDecimals;
}

function sizeFromNotional(intent: OrderIntent, price: number, szDecimals: number): string {
  const notional = Number(intent.notionalUsd);
  if (!Number.isFinite(notional) || notional <= 0) {
    throw new BotUserError("USD notional must be a positive number", {
      hint: "Example: /buy BTC $25."
    });
  }
  const factor = 10 ** szDecimals;
  return trimDecimal(Math.round((notional / price) * factor) / factor);
}

function roundSizeToDecimals(size: string, szDecimals: number): string {
  const value = Number(size);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("Size must be a positive base-asset amount.");
  }
  const factor = 10 ** szDecimals;
  return trimDecimal(Math.round(value * factor) / factor);
}

function roundSizeDownToDecimals(size: number, szDecimals: number): string {
  if (!Number.isFinite(size) || size <= 0) return "0";
  const factor = 10 ** szDecimals;
  return trimDecimal(Math.floor(size * factor) / factor);
}

function orderExecutionOptions(
  intent: OrderIntent,
  resolved: ResolvedOrder,
  defaultSlippage: number
): Record<string, unknown> {
  return {
    size: resolved.size,
    ...(intent.tif === "gtc" ? { price: resolved.price } : {}),
    tif: intent.tif,
    ...(intent.tif === "market" ? { slippage: intent.slippage ?? defaultSlippage } : {})
  };
}

function orderPreflightAction(resolved: ResolvedOrder, slippage: number): Record<string, unknown> {
  const isMarket = resolved.tif === "market";
  const tifVariant = isMarket ? "FrontendMarket" : "Gtc";
  const price = isMarket ? slippageAdjustedPrice(resolved.price, resolved.side, slippage) : resolved.price;
  return {
    type: "order",
    orders: [
      {
        a: resolved.asset,
        b: resolved.side === "buy",
        p: price,
        s: resolved.size,
        r: false,
        t: { limit: { tif: tifVariant } }
      }
    ]
  };
}

function slippageAdjustedPrice(mid: string, side: OrderSide, slippage: number): string {
  const midNumber = Number(mid);
  if (!Number.isFinite(midNumber) || midNumber <= 0) {
    throw new Error("Cannot compute slippage-adjusted price from a non-positive mid.");
  }
  const adjusted = side === "buy" ? midNumber * (1 + slippage) : midNumber * (1 - slippage);
  return roundToSignificantDigits(adjusted, 5);
}

function roundToSignificantDigits(value: number, digits: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  const magnitude = Math.floor(Math.log10(value));
  const factor = 10 ** (digits - 1 - magnitude);
  return trimDecimal(Math.round(value * factor) / factor);
}

function orderPreflightOptions(intent: OrderIntent): HyperliquidActionOptions {
  return intent.tif === "market" ? { slippage: intent.slippage ?? DEFAULT_MARKET_SLIPPAGE } : {};
}

function requireSize(size: string | undefined): string {
  if (!size || Number(size) <= 0) {
    throw new BotUserError("Size must be a positive number", {
      hint: "Try /buy <asset> 0.001 or /buy <asset> $25."
    });
  }
  return size;
}

function parseOrderId(value: string): number {
  if (!/^\d+$/.test(value)) {
    throw new BotUserError("Order id must be a positive integer", {
      hint: "Find ids with /orders, then run /cancel <id>."
    });
  }
  return Number(value);
}

function trimDecimal(value: number): string {
  return value.toFixed(12).replace(/\.?0+$/, "");
}

function formatMinimum(value: number): string {
  return Number.isInteger(value) ? `$${value}` : `$${value.toFixed(2)}`;
}

function formatPercent(value: number): string {
  return `${(value * 100).toFixed(2)}%`;
}
