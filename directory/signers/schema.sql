-- The signer worker's own small database. It is separate from the account service's database on purpose:
-- the worker that holds keys cannot read accounts, sessions or passes, and the account service cannot reach a key.
CREATE TABLE IF NOT EXISTS card_deliveries (
  session_id TEXT PRIMARY KEY,               -- Stripe Checkout Session id: one paid session, one order, ever
  payment_intent TEXT NOT NULL,
  to_address TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  status TEXT NOT NULL,                      -- paid, signed, ordered, refund_due, refunded
  tx_nonce INTEGER,                          -- every transaction signed for this row uses this one nonce
  raw_tx TEXT,                               -- stored before it is broadcast, so a crash can only rebroadcast the same thing
  tx_hashes TEXT NOT NULL DEFAULT '[]',
  max_fee TEXT,
  lost_checks INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS card_deliveries_nonce ON card_deliveries(tx_nonce) WHERE tx_nonce IS NOT NULL;
CREATE INDEX IF NOT EXISTS card_deliveries_status ON card_deliveries(status);
CREATE TABLE IF NOT EXISTS card_disputes (
  id TEXT PRIMARY KEY,
  payment_intent TEXT,
  created_at INTEGER NOT NULL
);
