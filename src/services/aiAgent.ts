import Anthropic from "@anthropic-ai/sdk";
import type { SqlExplorerClient } from "./sqlExplorer.js";

export const DEFAULT_AI_MODEL = "claude-sonnet-4-6";
export const MAX_TOOL_ITERATIONS = 6;
export const MAX_QUERY_ROWS = 50;
const MAX_OUTPUT_TOKENS = 1024;

export type AskResult = {
  answer: string;
  queries: string[];
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheCreationTokens: number;
};

export type AskAgentOptions = {
  apiKey: string;
  sqlExplorer: SqlExplorerClient;
  model?: string;
  client?: Anthropic;
};

const SYSTEM_PROMPT = `You are HyperTrade's market analyst, a Telegram bot powered by Quicknode's SQL Explorer for the Hyperliquid blockchain.

Tools:
- run_sql_query(sql): runs ClickHouse SQL against the Hyperliquid SQL Explorer cluster. Reads only — no writes. Always wrap large outputs with LIMIT (max ${MAX_QUERY_ROWS}).

Tables (Hyperliquid mainnet, ClickHouse dialect):
- hyperliquid_market_volume_hourly(coin, hour, volume, trade_count) — hourly per-asset volume in USD.
- hyperliquid_perpetual_market_contexts(coin, funding, open_interest, mark_price, oracle_price, polled_at) — latest snapshot per poll. Use \`polled_at = (SELECT max(polled_at) FROM hyperliquid_perpetual_market_contexts)\` for current rates.
- hyperliquid_clearinghouse_states(user, coin, size, entry_notional, margin, funding_alltime, snapshot_time) — perp positions per user.
- hyperliquid_summaries(user, withdrawable, cross_margin_account_value, cross_margin_total_margin_used, cross_margin_total_natl_pos, polled_at) — account margin snapshots.
- hyperliquid_fills(user, coin, side, price, size, closed_pnl, fee, block_time) — every fill. Use this for PNL and trade history.
- hyperliquid_trades(coin, buyer_address, seller_address, price, size, block_time) — every trade. Notional = toFloat64(price) * toFloat64(size).

Style rules:
- Numeric columns are stored as strings; cast with toFloat64(...) before aggregation or comparison.
- Filter by time using \`block_time >= now() - INTERVAL N HOUR\` or DAY.
- Prefer 1-3 small queries over one giant join.
- Quote string literals with single quotes.
- Lowercase EVM addresses before comparison.
- Never use SELECT *; project the columns you need.

Response style:
- Plain Telegram-friendly text (no Markdown headings, no tables).
- Short. 4-8 lines max. Lead with the answer, follow with one or two supporting numbers.
- If data is missing or empty, say so plainly. Do not invent numbers.
- Do not echo SQL back to the user.`;

const TOOL_DEFINITION = {
  name: "run_sql_query",
  description: "Run a read-only ClickHouse SQL query against the Hyperliquid SQL Explorer cluster. Returns up to 50 rows as JSON.",
  input_schema: {
    type: "object" as const,
    properties: {
      sql: {
        type: "string",
        description: "A single SELECT statement using the Hyperliquid tables documented in the system prompt."
      }
    },
    required: ["sql"]
  }
};

export class AskAgent {
  private readonly client: Anthropic;
  private readonly model: string;
  private readonly sqlExplorer: SqlExplorerClient;

  constructor(options: AskAgentOptions) {
    this.client = options.client ?? new Anthropic({ apiKey: options.apiKey });
    this.model = options.model ?? DEFAULT_AI_MODEL;
    this.sqlExplorer = options.sqlExplorer;
  }

  async ask(question: string, contextHints?: string): Promise<AskResult> {
    const userMessage = contextHints ? `${contextHints}\n\nQuestion: ${question}` : question;
    const messages: Anthropic.Messages.MessageParam[] = [
      { role: "user", content: userMessage }
    ];
    const queries: string[] = [];
    let inputTokens = 0;
    let outputTokens = 0;
    let cacheReadTokens = 0;
    let cacheCreationTokens = 0;

    for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration += 1) {
      const response = await this.client.messages.create({
        model: this.model,
        max_tokens: MAX_OUTPUT_TOKENS,
        system: [
          {
            type: "text",
            text: SYSTEM_PROMPT,
            cache_control: { type: "ephemeral" }
          }
        ],
        tools: [TOOL_DEFINITION],
        messages
      });

      inputTokens += response.usage.input_tokens ?? 0;
      outputTokens += response.usage.output_tokens ?? 0;
      cacheReadTokens += response.usage.cache_read_input_tokens ?? 0;
      cacheCreationTokens += response.usage.cache_creation_input_tokens ?? 0;

      const toolUses = response.content.filter(
        (block): block is Anthropic.Messages.ToolUseBlock => block.type === "tool_use"
      );

      messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason !== "tool_use" || toolUses.length === 0) {
        const text = response.content
          .filter((block): block is Anthropic.Messages.TextBlock => block.type === "text")
          .map((block) => block.text.trim())
          .filter(Boolean)
          .join("\n\n");
        return {
          answer: text || "I couldn't produce an answer from the available data.",
          queries,
          inputTokens,
          outputTokens,
          cacheReadTokens,
          cacheCreationTokens
        };
      }

      const toolResults: Anthropic.Messages.ToolResultBlockParam[] = [];
      for (const toolUse of toolUses) {
        const sql = extractSqlInput(toolUse.input);
        if (!sql) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            is_error: true,
            content: "Tool input must include a 'sql' string."
          });
          continue;
        }
        queries.push(sql);
        const guardError = guardReadOnlySql(sql);
        if (guardError) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            is_error: true,
            content: guardError
          });
          continue;
        }
        try {
          const rows = await this.sqlExplorer.runQuery(sql);
          const truncated = rows.slice(0, MAX_QUERY_ROWS);
          const note = rows.length > MAX_QUERY_ROWS ? ` (truncated from ${rows.length} rows)` : "";
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            content: `Rows: ${truncated.length}${note}\n${JSON.stringify(truncated)}`
          });
        } catch (error) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUse.id,
            is_error: true,
            content: error instanceof Error ? error.message : String(error)
          });
        }
      }

      messages.push({ role: "user", content: toolResults });
    }

    return {
      answer: "I couldn't reach a confident answer within the tool-call budget.",
      queries,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens
    };
  }
}

const FORBIDDEN_KEYWORDS = [
  "insert", "update", "delete", "drop", "alter", "create",
  "truncate", "rename", "grant", "revoke", "attach", "detach"
];

export function guardReadOnlySql(sql: string): string | undefined {
  const stripped = stripSqlComments(sql).trim();
  if (!stripped) return "Empty query.";
  const lower = stripped.toLowerCase();
  if (!/^(with|select)\b/.test(lower)) {
    return "Only SELECT or WITH ... SELECT statements are allowed.";
  }
  if (stripped.includes(";") && stripped.indexOf(";") !== stripped.length - 1) {
    return "Multiple statements are not allowed.";
  }
  for (const keyword of FORBIDDEN_KEYWORDS) {
    if (new RegExp(`\\b${keyword}\\b`).test(lower)) {
      return `Statement contains disallowed keyword: ${keyword}.`;
    }
  }
  return undefined;
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n]*/g, " ");
}

function extractSqlInput(input: unknown): string | undefined {
  if (input && typeof input === "object" && "sql" in input) {
    const value = (input as { sql?: unknown }).sql;
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return undefined;
}
