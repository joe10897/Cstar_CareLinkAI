/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
-- Interactive pitch deck mobile remote control & teleprompter sync state

CREATE TABLE IF NOT EXISTS deck_remote_sessions (
  room_code TEXT PRIMARY KEY,
  slide_index INTEGER NOT NULL DEFAULT 0,
  total_slides INTEGER NOT NULL DEFAULT 7,
  action_type TEXT NOT NULL DEFAULT '',
  action_payload_json TEXT NOT NULL DEFAULT '{}',
  seq INTEGER NOT NULL DEFAULT 1,
  host_last_seen TEXT NOT NULL,
  remote_last_seen TEXT,
  updated_by TEXT NOT NULL DEFAULT 'host',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
