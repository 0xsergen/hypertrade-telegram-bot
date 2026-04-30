# HyperTrade

A Telegram trading bot for Hyperliquid perpetuals — wallet management, live order execution, AI-powered market intelligence, and on-chain analytics, all from a Telegram chat.

![HyperTrade overview](public/combo.png)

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

---

## Getting Started (Users)

### Step 1 — Start the bot

Open Telegram, find **@hyper_trade_tg_bot**, and send `/start`. If the bot is invite-only, you'll be prompted for an access code.

### Step 2 — Set up your wallet

Send `/wallet`. You have two options:

- **Create a new wallet** — the bot generates a fresh Hyperliquid address and encrypts the private key with AES-256-GCM. Write down the address shown; you can fund it from any exchange.
- **Import an existing key** — paste your private key. The bot encrypts it immediately and deletes your message from chat.

> Your private key is encrypted server-side and never logged or sent anywhere. Use a dedicated wallet with limited funds.

### Step 3 — Approve the builder fee

Send `/approve`. This is a one-time onchain transaction to trade through [Hyperliquid API](https://hyperliquidapi.com/approve).

### Step 4 — Fund your account

Deposit USDC to your Hyperliquid address shown in `/wallet`. You can bridge from any chain or withdraw from a CEX directly to Hyperliquid.

### Step 5 — Place your first trade

```
/buy ETH       — open a long ETH position
/sell BTC      — open a short BTC position
```

The bot asks how much you want to spend (tap a preset or enter a custom amount), shows a preflight summary with notional, slippage, fee, and leverage, then waits for your confirmation before submitting anything.

![Trading flow](public/trade.png)

### Managing positions

```
/positions     — see all open positions with entry, uPNL, liquidation price
/balance       — cross-margin account value and available margin
/orders        — open limit orders
/close         — close a position fully or partially (/close ETH 50%)
/cancel        — cancel an open limit order
/portfolio     — cross-DEX portfolio snapshot
```

### Market intelligence

```
/top10         — top 10 perp markets by 24h USD volume
/funding       — current funding rates across all assets
/pnl [24h|7d|30d]  — your realized PNL for the period
/whales BTC    — large trades (>$100k) for any asset in the last 24h
```

![AI ask and whale intelligence](public/ai-and-intel.png)

### AI features

```
/ask <question>   — ask anything about the market in plain English
/digest           — AI-generated daily market summary
```

`/ask` lets you query on-chain data conversationally — Claude picks the right SQL queries, runs them against Quicknode SQL Explorer, and returns a plain-English answer. Examples:

- `/ask which coin had the biggest 24h volume jump?`
- `/ask why is HYPE funding negative?`
- `/ask what's the most shorted coin today?`

`/digest` generates a structured daily report: top 3 markets by volume, funding rate extremes and what they imply, notable whale activity, and one actionable observation.

![AI daily market digest](public/ai-daily-report.png)

---

## Getting Started (Developers)

### Prerequisites

- Node 22
- pnpm (`npm i -g pnpm`)
- A Telegram bot token — create one via [@BotFather](https://t.me/botfather) (`/newbot`)
- A Quicknode API key with SQL Explorer access — [quicknode.com](https://www.quicknode.com)
- An Anthropic API key (optional, for `/ask` and `/digest`) — [console.anthropic.com](https://console.anthropic.com)
- A Quicknode Hyperliquid RPC endpoint (optional, for `/portfolio`)

### Setup

```bash
git clone https://github.com/0xsergen/hypertrade-telegram-bot.git
cd hypertrade-telegram-bot
pnpm install
```

Create a `.env` file in the project root:

```env
# Required
TELEGRAM_BOT_TOKEN=your_bot_token_from_botfather
ENCRYPTION_KEY=a-long-random-string-at-least-32-characters
DATABASE_PATH=./data/hypertrade.sqlite
QUICKNODE_API_KEY=your_quicknode_api_key

# Optional — enables /ask and /digest
ANTHROPIC_API_KEY=your_anthropic_api_key

# Optional — enables /portfolio
QUICKNODE_HYPERLIQUID_RPC_URL=https://your-endpoint.quiknode.pro/...

# Optional — restricts bot access to users who supply this passphrase at /start
BOT_ACCESS_CODE=your_invite_passphrase

# Optional — daily cap for free intelligence commands (default: 5)
FREE_INTEL_DAILY_LIMIT=5

# Optional — webhook mode (omit to use polling)
PORT=3000
TELEGRAM_WEBHOOK_URL=https://your-domain.com
```

Generate `ENCRYPTION_KEY`:
```bash
openssl rand -hex 32
```

Create the data directory:
```bash
mkdir -p data
```

### Run

```bash
pnpm dev      # development with auto-restart
pnpm build && pnpm start   # production
```

The bot runs in **polling mode** by default. Set both `PORT` and `TELEGRAM_WEBHOOK_URL` to switch to webhook mode.

### Deployment (Railway)

1. Push the repo to GitHub
2. Create a new Railway project and connect the repo
3. Add all environment variables in Railway's **Variables** tab
4. Set `TELEGRAM_WEBHOOK_URL` to your Railway public domain (e.g. `https://hypertrade.up.railway.app`)
5. Deploy — Railway picks up the start command from `package.json` automatically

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

## Quicknode products used

### Hyperliquid API
Powers all order execution. The bot uses the build-sign-send pattern:
1. Build the action (POST to Hyperliquid)
2. Sign the returned hash with the user's encrypted key
3. Send the signed action back

No private key ever leaves the bot server. Position snapshots, open orders, and balance queries also go through this API.

### SQL Explorer
Powers the intelligence and premium commands. SQL Explorer indexes 385B+ Hyperliquid records across 35+ tables and exposes them via a REST API. The bot queries it for volume, funding rates, PNL, whale trades, and AI agent context.

### Claude (via Anthropic SDK)
Powers `/ask` and `/digest`. Claude uses tool-use to decide which SQL Explorer queries to run, executes them, and synthesises the results into plain-English answers. Prompt caching keeps repeated queries fast.

---

## Security model

- **Encrypted key storage** — AES-256-GCM with a per-user salt. Keys are decrypted only in-memory at sign time.
- **Server trust model** — same as Banana Gun, BonkBot, and every major TG trading bot: the server holds encrypted keys. Use a dedicated wallet with limited funds.
- **Invite gate** — `BOT_ACCESS_CODE` restricts access to users who supply the correct passphrase at `/start`.
- **Daily rate limits** — free intelligence commands are capped per user per day (default 5). Premium commands are tracked in SQLite.
- **No secrets in logs** — private keys are deleted from Telegram chat immediately after import; never logged.

---

## Future implementations

### x402 micropayments
The `PremiumGate` interface is a thin seam. Replacing `LocalPremiumGate` with an x402-backed implementation would let users pay per command in USDC on Base. Descoped for now because Quicknode's x402 server doesn't currently gate SQL Explorer calls — a standalone x402 facilitator would be needed.

### Real-time alerts
SQL Explorer supports streaming queries. Possible additions:
- Funding rate alerts when a position's funding crosses a threshold
- Liquidation proximity warnings
- Large trade alerts for assets the user holds

### Natural language trading
Claude already interprets market questions. The next step is parsing trade intent from natural language ("Buy 0.1 ETH at market with 5x") and routing it into the existing order confirmation flow.

### User-side key security
- Per-session user password for key decryption
- HSM / Vault integration for the server-side encryption key
- Hardware wallet support via WalletConnect

### Horizontal scaling
Polling works fine for a single instance. For multi-region or higher throughput, Telegram webhook + a stateless bot layer (SQLite replaced with Postgres or Turso) enables horizontal scaling.
