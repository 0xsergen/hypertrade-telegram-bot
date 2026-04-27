# HyperTrade

A Telegram trading bot for Hyperliquid perpetuals — wallet management, live order execution, AI-powered market intelligence, and on-chain analytics, all from a Telegram chat.

Built for the **Quicknode AI Hackathon: 100x It — Part Deux** (May 2026).

---

## What it does

| Category | Commands | Description |
|---|---|---|
| **Wallet** | `/wallet`, `/approve` | Create or import a Hyperliquid wallet; approve the builder fee one-time |
| **Trading** | `/buy`, `/sell`, `/close`, `/cancel` | Long/short perpetuals with preflight checks and confirmation flow |
| **Positions** | `/positions`, `/balance`, `/orders`, `/portfolio` | Live account state, margin, open orders, cross-DEX portfolio |
| **Intelligence** | `/top10`, `/funding` | Top markets by 24h volume; current funding rates (free, daily-limited) |
| **Premium intel** | `/pnl`, `/whales` | Realized PNL by period; large-trade scanner for any asset |
| **AI** | `/ask`, `/digest` | Ask anything in natural language; get a daily market digest |

All trading actions show a confirmation prompt before execution. Private keys are encrypted at rest (AES-256-GCM) and only decrypted in-memory to sign transactions.

---

## Quicknode products used

### Hyperliquid API
Powers all order execution. The bot uses the build-sign-send pattern:
1. Build the action (POST to Hyperliquid)
2. Sign the returned hash with the user's encrypted key
3. Send the signed action back

No private key ever leaves the bot server. Position snapshots, open orders, and balance queries also go through this API.

### SQL Explorer
Powers the intelligence and premium commands. SQL Explorer indexes 385B+ Hyperliquid records across 35+ tables and exposes them via a REST API (`api.quicknode.com/sql/rest/v1/query`). The bot queries it for:
- Top 10 markets by 24h volume (`/top10`)
- Current funding rates (`/funding`)
- Realized PNL by address and time period (`/pnl`)
- Whale trades (large fills) for any asset (`/whales`)
- AI agent context for `/ask` and `/digest`

### Claude (via Anthropic SDK)
Powers the AI commands. When a user asks a question, Claude decides which SQL Explorer queries to run (tool-use), executes them, and synthesises the results into a plain-English answer. `/digest` uses the same pipeline with a pre-built prompt covering volume, funding anomalies, and whale activity.

---

## Architecture

```
User (Telegram)
    │
    ▼
grammY Bot (TypeScript / Node 22)
    │
    ├── Trading module ──────────► Quicknode Hyperliquid API
    │     orders, positions           (build / sign / send)
    │
    ├── Intelligence module ─────► Quicknode SQL Explorer
    │     /top10, /funding,            REST API
    │     /pnl, /whales
    │
    └── AI module ───────────────► Claude (Anthropic SDK)
          /ask, /digest               tool-use → SQL Explorer
    │
    └── SQLite (local)
          encrypted keys, sessions,
          usage counters, pending trades
```

---

## Security model

- **Encrypted key storage** — AES-256-GCM with a per-user salt. Keys are decrypted only in-memory at sign time.
- **Server trust model** — same as Banana Gun, BonkBot, and every major TG trading bot: the server holds encrypted keys. Use a dedicated wallet with limited funds.
- **Invite gate** — `BOT_ACCESS_CODE` env var restricts access to users who supply the correct passphrase at `/start`. Prevents public abuse.
- **Daily rate limits** — free intelligence commands are capped per user per day (default 5). Premium commands (`/pnl`, `/whales`, `/ask`, `/digest`) are tracked in SQLite.
- **No secrets in logs** — private keys are deleted from Telegram chat immediately after import; never logged.

---

## Running locally

### Prerequisites

- Node 22
- pnpm
- A Telegram bot token ([@BotFather](https://t.me/botfather))
- A Quicknode API key with SQL Explorer access
- A Quicknode Hyperliquid RPC endpoint (for `/portfolio`)
- An Anthropic API key (for `/ask` and `/digest`)

### Setup

```bash
git clone <repo>
cd hypertrade-tg-bot
pnpm install
cp .env.example .env   # fill in your values
pnpm dev
```

### Environment variables

| Variable | Required | Description |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Yes | From @BotFather |
| `ENCRYPTION_KEY` | Yes | ≥32 chars, used for AES-256-GCM key encryption |
| `DATABASE_PATH` | Yes | SQLite file path (e.g. `./data/hypertrade.sqlite`) |
| `QUICKNODE_API_KEY` | Yes | Quicknode API key (SQL Explorer) |
| `QUICKNODE_HYPERLIQUID_RPC_URL` | No | Quicknode Hyperliquid RPC endpoint (enables `/portfolio`) |
| `ANTHROPIC_API_KEY` | No | Enables `/ask` and `/digest` |
| `BOT_ACCESS_CODE` | No | Passphrase required at `/start` — restricts access |
| `FREE_INTEL_DAILY_LIMIT` | No | Daily cap for free commands (default: `5`) |
| `PORT` | No | HTTP port for webhook mode (default: `3000`) |
| `TELEGRAM_WEBHOOK_URL` | No | Set this to enable webhook mode instead of polling |

---

## Future implementations

The bot is built with extension points in mind. Things that can be added without major rewrites:

### x402 micropayments
The `PremiumGate` interface is a thin seam. Replacing `LocalPremiumGate` with an x402-backed implementation would let users pay per command in USDC on Base. This was descoped for the hackathon because Quicknode's x402 server doesn't currently gate SQL Explorer calls — a standalone x402 facilitator would be needed. The architecture makes this a drop-in swap.

### User-side key security
Currently the bot holds encrypted keys server-side (standard TG bot model). Improvements:
- Per-session user password for key decryption (key never decryptable without the user's password)
- HSM / Vault integration for the server-side encryption key
- Hardware wallet support via WalletConnect for users who want zero server trust

### Real-time alerts
SQL Explorer supports streaming queries. Possible additions:
- Funding rate alerts when a position's funding crosses a threshold
- Liquidation proximity warnings
- Large trade alerts for assets the user holds

### Natural language trading
Claude already interprets market questions. The next step is parsing trade intent from natural language ("Buy 0.1 ETH at market with 5x") and routing it into the existing order confirmation flow.

### Webhook-only mode + horizontal scale
Polling works fine for a single instance. For multi-region or higher throughput, Telegram webhook + a stateless bot layer (SQLite replaced with Postgres or Turso) enables horizontal scaling.

### Position monitoring
A background worker that polls open positions every N minutes and surfaces anomalies (funding flip, position near liquidation, target PNL hit) without user prompting.

---

## Deployment

See [DEPLOY.md](DEPLOY.md) for full Railway deployment instructions.
