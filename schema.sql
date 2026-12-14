CREATE TABLE IF NOT EXISTS inbound (
  message_id TEXT PRIMARY KEY,
  channel_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  message_text TEXT NOT NULL,
  reply_draft TEXT NOT NULL,
  intent TEXT NOT NULL,
  needs_human INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT'
);
CREATE INDEX IF NOT EXISTS idx_inbound_received ON inbound(received_at DESC);
CREATE INDEX IF NOT EXISTS idx_inbound_conversation ON inbound(conversation_id, received_at DESC);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  opt_out INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);
