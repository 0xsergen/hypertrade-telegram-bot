export const schema = `
CREATE TABLE IF NOT EXISTS users (
  telegram_id    TEXT PRIMARY KEY,
  username       TEXT,
  wallet_address TEXT NOT NULL,
  encrypted_key  TEXT NOT NULL,
  key_iv         TEXT NOT NULL,
  key_tag        TEXT NOT NULL,
  key_salt       TEXT NOT NULL,
  is_approved    INTEGER DEFAULT 0,
  created_at     TEXT DEFAULT (datetime('now')),
  updated_at     TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS usage_tracking (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_id  TEXT NOT NULL,
  command      TEXT NOT NULL,
  tier         TEXT NOT NULL,
  cost_usd     REAL DEFAULT 0,
  created_at   TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_usage_daily
  ON usage_tracking(telegram_id, command, created_at);

CREATE TABLE IF NOT EXISTS settings (
  telegram_id        TEXT PRIMARY KEY,
  default_leverage   INTEGER DEFAULT 5,
  confirm_trades     INTEGER DEFAULT 1,
  slippage_tolerance REAL DEFAULT 0.03
);

CREATE TABLE IF NOT EXISTS pending_trade_confirmations (
  id          TEXT PRIMARY KEY,
  telegram_id TEXT NOT NULL,
  kind        TEXT NOT NULL,
  action_json TEXT NOT NULL,
  summary     TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_pending_trade_user
  ON pending_trade_confirmations(telegram_id, expires_at);

CREATE TABLE IF NOT EXISTS activated_users (
  telegram_id TEXT PRIMARY KEY,
  activated_at TEXT DEFAULT (datetime('now'))
);
`;
