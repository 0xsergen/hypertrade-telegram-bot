import { describe, expect, it } from "vitest";
import { AskAgent, guardReadOnlySql } from "../src/services/aiAgent.js";
import { SqlExplorerClient } from "../src/services/sqlExplorer.js";

type FakeMessage = {
  id: string;
  type: "message";
  role: "assistant";
  model: string;
  stop_reason: string;
  content: unknown[];
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
};

type ClientStub = { messages: { create: (args: unknown) => Promise<FakeMessage> } };

function fakeMessage(overrides: Partial<FakeMessage> & Pick<FakeMessage, "stop_reason" | "content">): FakeMessage {
  return {
    id: "msg",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-4-6",
    usage: { input_tokens: 100, output_tokens: 20 },
    ...overrides
  };
}

function sqlClient(rows: Array<Record<string, unknown>>): SqlExplorerClient {
  return new SqlExplorerClient({
    apiKey: "test",
    fetch: async () => new Response(JSON.stringify({ data: rows }), { status: 200 })
  });
}

describe("guardReadOnlySql", () => {
  it("permits SELECT and WITH", () => {
    expect(guardReadOnlySql("SELECT 1")).toBeUndefined();
    expect(guardReadOnlySql("WITH t AS (SELECT 1) SELECT * FROM t")).toBeUndefined();
  });

  it("rejects mutations", () => {
    expect(guardReadOnlySql("DROP TABLE foo")).toMatch(/SELECT/);
    expect(guardReadOnlySql("SELECT 1; DELETE FROM bar")).toMatch(/Multiple/);
    expect(guardReadOnlySql("/* hi */ INSERT INTO x VALUES (1)")).toMatch(/SELECT/);
  });
});

describe("AskAgent", () => {
  it("runs a tool call and returns the final answer", async () => {
    let call = 0;
    const sentMessages: unknown[] = [];
    const client: ClientStub = {
      messages: {
        create: async (args: unknown) => {
          sentMessages.push(args);
          call += 1;
          if (call === 1) {
            return fakeMessage({
              stop_reason: "tool_use",
              content: [
                { type: "text", text: "Looking that up." },
                {
                  type: "tool_use",
                  id: "tu_1",
                  name: "run_sql_query",
                  input: { sql: "SELECT coin FROM hyperliquid_market_volume_hourly LIMIT 1" }
                }
              ]
            });
          }
          return fakeMessage({
            stop_reason: "end_turn",
            content: [{ type: "text", text: "BTC was the top coin." }]
          });
        }
      }
    };

    const agent = new AskAgent({
      apiKey: "test",
      sqlExplorer: sqlClient([{ coin: "BTC" }]),
      // @ts-expect-error injecting structural stub
      client
    });

    const result = await agent.ask("Top coin today?");
    expect(result.answer).toBe("BTC was the top coin.");
    expect(result.queries).toHaveLength(1);
    expect(result.queries[0]).toContain("SELECT coin");
    expect(sentMessages).toHaveLength(2);
  });

  it("blocks disallowed SQL via tool_result error", async () => {
    let call = 0;
    const client: ClientStub = {
      messages: {
        create: async () => {
          call += 1;
          if (call === 1) {
            return fakeMessage({
              stop_reason: "tool_use",
              content: [
                {
                  type: "tool_use",
                  id: "tu_bad",
                  name: "run_sql_query",
                  input: { sql: "DROP TABLE hyperliquid_fills" }
                }
              ]
            });
          }
          return fakeMessage({
            stop_reason: "end_turn",
            content: [{ type: "text", text: "Refused." }]
          });
        }
      }
    };

    const agent = new AskAgent({
      apiKey: "test",
      sqlExplorer: sqlClient([]),
      // @ts-expect-error structural stub
      client
    });

    const result = await agent.ask("delete everything");
    expect(result.queries).toEqual(["DROP TABLE hyperliquid_fills"]);
    expect(result.answer).toBe("Refused.");
  });
});
