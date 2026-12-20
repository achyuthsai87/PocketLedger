-- The worker creates these itself on first use (see `schema` in worker.mjs); this copy is for reference.
CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,            -- SHA-256 of the phone's random token
  endpoint TEXT NOT NULL,
  subscription TEXT NOT NULL,
  revision INTEGER NOT NULL,
  created INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  last_sent INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS device_alerts (
  device TEXT NOT NULL,
  due INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (device, due)
);
-- Wrong invite codes per UTC day; past days are dropped.
CREATE TABLE IF NOT EXISTS invite_failures (
  day INTEGER PRIMARY KEY,
  n INTEGER NOT NULL
);
