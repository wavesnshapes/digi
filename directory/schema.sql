-- digi.directory service schema (SQLite / Cloudflare D1).
-- What is stored: wallet addresses, token ids, token counts, platform names, hashed session and pass tokens.
-- What is never stored: keys, chat text, prompts, file names. There is no column for any of them.

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  checked_at INTEGER NOT NULL DEFAULT 0      -- last time ownership was rechecked on chain
);
CREATE TABLE IF NOT EXISTS wallets (
  address TEXT PRIMARY KEY,                  -- lowercase 0x address
  account_id TEXT NOT NULL REFERENCES accounts(id),
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS nonces (
  nonce TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pairings (
  device_hash TEXT PRIMARY KEY,
  user_code TEXT NOT NULL UNIQUE,
  platform TEXT NOT NULL,
  install_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',    -- pending, approved, denied, claimed
  account_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_poll_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS passes (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  platform TEXT NOT NULL,
  install_name TEXT NOT NULL,
  access_hash TEXT NOT NULL UNIQUE,
  access_expires_at INTEGER NOT NULL,
  refresh_hash TEXT NOT NULL UNIQUE,
  prev_refresh_hash TEXT,
  refresh_expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS passes_account ON passes(account_id);

-- Ownership cache. The chain is the truth; this is rebuilt from Transfer logs and confirmed with ownerOf.
CREATE TABLE IF NOT EXISTS tokens (
  token_id TEXT PRIMARY KEY,                 -- decimal string
  owner TEXT NOT NULL,                       -- lowercase 0x address
  seed TEXT,                                 -- decimal string, fixed at spawn
  gen_version INTEGER,
  updated_block INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS tokens_owner ON tokens(owner);
CREATE TABLE IF NOT EXISTS chain_cursor (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  next_block INTEGER NOT NULL
);

-- Growth. Keyed by account, platform and token. Never written to the chain. Stage only goes up.
CREATE TABLE IF NOT EXISTS growth (
  account_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  token_id TEXT NOT NULL,
  stage INTEGER NOT NULL DEFAULT 0,          -- 0 AI, 1 AGI, 2 ASI
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, platform, token_id)
);
CREATE TABLE IF NOT EXISTS growth_daily (
  account_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  token_id TEXT NOT NULL,
  day TEXT NOT NULL,                         -- UTC date, YYYY-MM-DD
  counted INTEGER NOT NULL,                  -- tokens counted that day, after the cap
  PRIMARY KEY (account_id, platform, token_id, day)
);
CREATE TABLE IF NOT EXISTS activity_reports (
  pass_id TEXT NOT NULL,
  report_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (pass_id, report_id)
);
-- Growth settings with a dated change log: rows are only ever added. The newest row in effect wins.
CREATE TABLE IF NOT EXISTS growth_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  agi_threshold INTEGER NOT NULL,
  asi_threshold INTEGER NOT NULL,
  daily_cap INTEGER NOT NULL,
  effective_at INTEGER NOT NULL,
  note TEXT NOT NULL
);
-- Proposed placeholder numbers, not decided: at the cap every day, AGI takes 15 days and ASI 100 days.
INSERT INTO growth_settings (id, agi_threshold, asi_threshold, daily_cap, effective_at, note)
  SELECT 1, 30000000, 200000000, 2000000, 0, 'Placeholder numbers for the release candidate. Proposed, not decided.'
  WHERE NOT EXISTS (SELECT 1 FROM growth_settings);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

-- Card checkouts started by an account. A record of who asked for what; payment and delivery are tracked by the
-- signer worker in its own database. No card data ever reaches this service.
CREATE TABLE IF NOT EXISTS card_orders (
  stripe_session TEXT PRIMARY KEY,
  account_id TEXT,                           -- emptied if the account is deleted
  address TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_amount INTEGER NOT NULL,
  currency TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
