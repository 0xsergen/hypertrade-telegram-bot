import { describe, expect, it } from "vitest";
import { SqlExplorerClient } from "../src/services/sqlExplorer.js";

describe("SqlExplorerClient", () => {
  it("throws helpful errors for failed responses", async () => {
    const client = new SqlExplorerClient({
      apiKey: "QN_test",
      fetch: async () =>
        new Response(JSON.stringify({ error: "bad query" }), {
          status: 400,
          statusText: "Bad Request"
        })
    });

    await expect(client.runQuery("select 1")).rejects.toThrow("SQL Explorer error (400): bad query");
  });

  it("includes non-json error text in failed responses", async () => {
    const client = new SqlExplorerClient({
      apiKey: "QN_test",
      fetch: async () =>
        new Response("Bad Request", {
          status: 400,
          statusText: "Bad Request"
        })
    });

    await expect(client.runQuery("select 1")).rejects.toThrow("SQL Explorer error (400): Bad Request");
  });

  it("returns data rows", async () => {
    const client = new SqlExplorerClient({
      apiKey: "QN_test",
      fetch: async () =>
        new Response(JSON.stringify({ data: [{ coin: "BTC" }] }), {
          status: 200
        })
    });

    await expect(client.top10Volume24h()).resolves.toEqual([{ coin: "BTC" }]);
  });

  it("uses current SQL Explorer column names for market queries", async () => {
    const queries: string[] = [];
    const client = new SqlExplorerClient({
      apiKey: "QN_test",
      fetch: async (_url, init) => {
        queries.push(JSON.parse(String(init?.body)).query);
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
    });

    await client.top10Volume24h();
    await client.currentFunding();

    expect(queries[0]).toContain("hyperliquid_market_volume_hourly");
    expect(queries[0]).toContain("volume");
    expect(queries[0]).not.toContain("px");
    expect(queries[0]).not.toContain("sz");
    expect(queries[1]).toContain("funding as funding_rate");
    expect(queries[1]).toContain("polled_at");
    expect(queries[1]).not.toContain("ORDER BY abs(toFloat64(funding_rate))");
    expect(queries[1]).not.toContain("WHERE time =");
  });

  it("queries SQL snapshots for account positions and balance", async () => {
    const queries: string[] = [];
    const client = new SqlExplorerClient({
      apiKey: "QN_test",
      fetch: async (_url, init) => {
        queries.push(JSON.parse(String(init?.body)).query);
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
    });

    await client.accountPositions("0x1111111111111111111111111111111111111111");
    await client.accountBalance("0x1111111111111111111111111111111111111111");

    expect(queries[0]).toContain("hyperliquid_clearinghouse_states");
    expect(queries[0]).toContain("snapshot_time");
    expect(queries[1]).toContain("hyperliquid_summaries");
    expect(queries[1]).toContain("withdrawable");
  });
});
