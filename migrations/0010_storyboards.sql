-- Storyboards (docs/storyboards-plan.md): boards of widgets around a dialogue stage, written
-- ahead and run at the live table. A DM's is a `board`; a player's own is a `page`, the same
-- thing without stages. `doc` is the whole of it as JSON (cast, stages with their scripts as
-- text, nodes and edges; src/features/storyboard/story.ts). Saves carry `version` and are
-- refused when stale, as maps are. What is on the players' screens right now lives in the
-- campaign's TableRoom, not here. Times are unix seconds.

CREATE TABLE storyboards (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'board' CHECK (kind IN ('board', 'page')),
  title TEXT NOT NULL,
  doc TEXT NOT NULL DEFAULT '{"cast":[],"stages":[],"nodes":[],"edges":[]}',
  -- private: its owner only · dms: every DM of the campaign (a DM's boards hold the scene's
  -- spoilers) · party: every member may read it · party-edit: every member may change it.
  audience TEXT NOT NULL DEFAULT 'private' CHECK (audience IN ('private', 'dms', 'party', 'party-edit')),
  version INTEGER NOT NULL DEFAULT 1,
  owner_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX storyboards_campaign ON storyboards (campaign_id, updated_at DESC);

-- Pictures for storyboards: uploads and generated portraits and backdrops. The bytes are in
-- R2 under `key` (story/<campaign>/<id>); `prompt` and `model` are kept for generated ones so a
-- face can be redrawn to match.
CREATE TABLE story_images (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  key TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  name TEXT NOT NULL,
  -- upload, portrait, backdrop, token
  kind TEXT NOT NULL DEFAULT 'upload' CHECK (kind IN ('upload', 'portrait', 'backdrop', 'token')),
  prompt TEXT,
  model TEXT,
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX story_images_campaign ON story_images (campaign_id, created_at DESC);
