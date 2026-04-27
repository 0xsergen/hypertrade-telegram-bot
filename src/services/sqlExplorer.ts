import type { FetchLike } from "../types/domain.js";

const SQL_EXPLORER_URL = "https://api.quicknode.com/sql/rest/v1/query";
const CLUSTER_ID = "hyperliquid-core-mainnet";

export type SqlExplorerResponse<T extends Record<string, unknown> = Record<string, unknown>> = {
  data: T[];
  meta?: Array<{ name: string; type: string }>;
  rows?: number;
  statistics?: Record<string, unknown>;
};

export class SqlExplorerClient {
  constructor(
    private readonly options: {
      apiKey: string;
      fetch?: FetchLike;
      url?: string;
      clusterId?: string;
    }
  ) {}

  async runQuery<T extends Record<string, unknown> = Record<string, unknown>>(
    query: string
  ): Promise<T[]> {
    const response = await (this.options.fetch ?? fetch)(this.options.url ?? SQL_EXPLORER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.options.apiKey
      },
      body: JSON.stringify({
        query,
        clusterId: this.options.clusterId ?? CLUSTER_ID
      })
    });

    const text = await response.text();
    const json = parseJsonObject(text);
    if (!response.ok) {
      const message = extractErrorMessage(json) ?? (text.trim() || response.statusText);
      throw new Error(`SQL Explorer error (${response.status}): ${message}`);
    }
    if (!Array.isArray(json.data)) {
      throw new Error("SQL Explorer response did not include a data array");
    }
    return json.data as T[];
  }

  top10Volume24h(): Promise<Array<Record<string, unknown>>> {
    return this.runQuery(`
      SELECT coin,
             sum(toFloat64(volume)) as volume_usd,
             sum(trade_count) as trade_count
      FROM hyperliquid_market_volume_hourly
      WHERE hour >= now() - INTERVAL 24 HOUR
      GROUP BY coin
      ORDER BY volume_usd DESC
      LIMIT 10
    `);
  }

  currentFunding(): Promise<Array<Record<string, unknown>>> {
    return this.runQuery(`
      SELECT coin,
             funding as funding_rate,
             open_interest
      FROM hyperliquid_perpetual_market_contexts
      WHERE polled_at = (SELECT max(polled_at) FROM hyperliquid_perpetual_market_contexts)
      ORDER BY abs(toFloat64(funding)) DESC
      LIMIT 15
    `);
  }

  accountPositions(userAddress: `0x${string}`): Promise<Array<Record<string, unknown>>> {
    const address = sqlAddress(userAddress);
    return this.runQuery(`
      SELECT coin,
             size,
             entry_notional,
             margin,
             funding_alltime,
             snapshot_time
      FROM hyperliquid_clearinghouse_states
      WHERE user = lower('${address}')
        AND snapshot_time = (
          SELECT max(snapshot_time)
          FROM hyperliquid_clearinghouse_states
          WHERE user = lower('${address}')
        )
        AND toFloat64(size) != 0
      ORDER BY abs(toFloat64(entry_notional)) DESC
      LIMIT 25
    `);
  }

  accountBalance(userAddress: `0x${string}`): Promise<Array<Record<string, unknown>>> {
    const address = sqlAddress(userAddress);
    return this.runQuery(`
      SELECT withdrawable,
             cross_margin_account_value,
             cross_margin_total_margin_used,
             cross_margin_total_natl_pos,
             margin_account_value,
             margin_total_margin_used,
             margin_total_natl_pos,
             polled_at
      FROM hyperliquid_summaries
      WHERE user = lower('${address}')
      ORDER BY polled_at DESC
      LIMIT 1
    `);
  }

  realizedPnl(userAddress: `0x${string}`, period: "24h" | "7d" | "30d" = "7d"): Promise<Array<Record<string, unknown>>> {
    const address = sqlAddress(userAddress);
    const interval = period === "24h" ? "24 HOUR" : period === "30d" ? "30 DAY" : "7 DAY";
    return this.runQuery(`
      SELECT coin,
             sum(toFloat64(closed_pnl)) as realized_pnl,
             count(*) as trade_count
      FROM hyperliquid_fills
      WHERE user = lower('${address}')
        AND block_time >= now() - INTERVAL ${interval}
      GROUP BY coin
      ORDER BY realized_pnl DESC
    `);
  }

  whaleTrades(asset: string): Promise<Array<Record<string, unknown>>> {
    const coin = sqlAsset(asset);
    return this.runQuery(`
      SELECT *
      FROM (
        SELECT buyer_address as user,
               'buy' as side,
               toFloat64(price) * toFloat64(size) as notional_usd,
               block_time
        FROM hyperliquid_trades
        WHERE coin = '${coin}'
          AND toFloat64(price) * toFloat64(size) > 100000
          AND block_time >= now() - INTERVAL 24 HOUR
        UNION ALL
        SELECT seller_address as user,
               'sell' as side,
               toFloat64(price) * toFloat64(size) as notional_usd,
               block_time
        FROM hyperliquid_trades
        WHERE coin = '${coin}'
          AND toFloat64(price) * toFloat64(size) > 100000
          AND block_time >= now() - INTERVAL 24 HOUR
      )
      ORDER BY notional_usd DESC
      LIMIT 10
    `);
  }
}

function parseJsonObject(text: string): Partial<SqlExplorerResponse> {
  if (!text) return {};
  try {
    return JSON.parse(text) as Partial<SqlExplorerResponse>;
  } catch {
    return {};
  }
}

function extractErrorMessage(payload: Partial<SqlExplorerResponse>): string | undefined {
  const record = payload as Record<string, unknown>;
  const message = record.error ?? record.message ?? record.detail;
  return typeof message === "string" ? message : undefined;
}

function sqlAddress(address: `0x${string}`): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    throw new Error("Invalid EVM address");
  }
  return address.toLowerCase();
}

function sqlAsset(asset: string): string {
  const normalized = asset.toUpperCase();
  if (!/^[A-Z0-9-]{2,20}$/.test(normalized)) {
    throw new Error("Invalid asset symbol");
  }
  return normalized;
}
