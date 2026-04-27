import type { FetchLike } from "../types/domain.js";

export type PortfolioState = {
  clearinghouseState?: Record<string, ClearinghouseState>;
  spotClearinghouseState?: {
    balances?: Array<{
      coin?: string;
      total?: string;
      hold?: string;
      entryNtl?: string;
    }>;
    tokenToAvailableAfterMaintenance?: Array<[number, string]>;
  };
  userAbstraction?: string;
};

export type ClearinghouseState = {
  marginSummary?: MarginSummary;
  crossMarginSummary?: MarginSummary;
  crossMaintenanceMarginUsed?: string;
  withdrawable?: string;
  assetPositions?: AssetPositionWrapper[];
  time?: number;
};

export type MarginSummary = {
  accountValue?: string;
  totalNtlPos?: string;
  totalRawUsd?: string;
  totalMarginUsed?: string;
};

export type AssetPositionWrapper = {
  type?: string;
  position?: {
    coin?: string;
    szi?: string;
    entryPx?: string;
    positionValue?: string;
    unrealizedPnl?: string;
    returnOnEquity?: string;
    liquidationPx?: string | null;
    marginUsed?: string;
    leverage?: { type?: string; value?: number };
    maxLeverage?: number;
    cumFunding?: {
      allTime?: string;
      sinceOpen?: string;
      sinceChange?: string;
    };
  };
};

type JsonRpcResponse<T> = {
  jsonrpc?: string;
  result?: T;
  error?: { code?: number; message?: string } | string;
  id?: number;
};

export class QuicknodeHyperliquidClient {
  constructor(
    private readonly options: {
      rpcUrl?: string;
      fetch?: FetchLike;
    }
  ) {}

  async portfolioState(user: `0x${string}`): Promise<PortfolioState> {
    return this.rpc<PortfolioState>("hl_portfolioState", {
      user,
      dex: "ALL_DEXES"
    });
  }

  private async rpc<T>(method: string, params: unknown): Promise<T> {
    if (!this.options.rpcUrl) {
      throw new Error("QUICKNODE_HYPERLIQUID_RPC_URL or QUICKNODE_RPC_URL is required for portfolio data.");
    }

    const response = await (this.options.fetch ?? fetch)(toHypercoreUrl(this.options.rpcUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method,
        params,
        id: 1
      })
    });

    const text = await response.text();
    const json = parseJson(text) as JsonRpcResponse<T>;
    if (!response.ok) {
      throw new Error(`Quicknode Hyperliquid RPC error (${response.status}): ${extractRpcError(json) ?? (text.trim() || response.statusText)}`);
    }
    if (json.error) {
      throw new Error(`Quicknode Hyperliquid RPC error: ${extractRpcError(json) ?? "unknown error"}`);
    }
    if (!json.result) {
      throw new Error("Quicknode Hyperliquid RPC response did not include result");
    }
    return json.result;
  }
}

export function toHypercoreUrl(rawUrl: string): string {
  const url = rawUrl.trim();
  if (!url) return url;
  if (url.endsWith("/hypercore")) return url;
  if (url.endsWith("/evm")) return `${url.slice(0, -4)}/hypercore`;
  return `${url.replace(/\/+$/, "")}/hypercore`;
}

function parseJson(text: string): unknown {
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return {};
  }
}

function extractRpcError<T>(response: JsonRpcResponse<T>): string | undefined {
  if (typeof response.error === "string") return response.error;
  return response.error?.message;
}
