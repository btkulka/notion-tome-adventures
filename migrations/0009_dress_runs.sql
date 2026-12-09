-- The scene dresser's record (src/features/maps/dress): every time Haiku dresses a battle map,
-- what it was shown, every tool call it made, what it placed and took away, and what the DM made
-- of it: a rating and a word, an Undo, or the props deleted later. It's the training data: the
-- best-rated scenes go back into the dresser's brief as examples (GET /api/dress-examples) and
-- scripts/dress/export.mjs writes the lot as JSONL for fine-tuning. Rows outlive their maps on
-- purpose, so there are no foreign keys to maps. Times are unix seconds.

CREATE TABLE dress_runs (
  id TEXT PRIMARY KEY,
  map_id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  -- walk: "Dress the map"; generate: dressed as it was made; request: "Ask Haiku".
  mode TEXT NOT NULL CHECK (mode IN ('walk', 'generate', 'request')),
  request TEXT,
  biome INTEGER,
  layout TEXT,
  -- The props it added (with their object ids, so later edits can be traced) and the ones it took away, as JSON.
  added TEXT NOT NULL DEFAULT '[]',
  removed TEXT NOT NULL DEFAULT '[]',
  -- The DM's verdict: -1 or 1, and anything they said.
  rating INTEGER CHECK (rating IN (-1, 1)),
  comment TEXT,
  -- 1 once the DM undid the whole dressing.
  undone INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  rated_at INTEGER
);
CREATE INDEX dress_runs_map ON dress_runs (map_id);
CREATE INDEX dress_runs_rated ON dress_runs (rating, created_at);

-- Each scene of a run: the brief Haiku was given and the tool calls it made, in order.
CREATE TABLE dress_scenes (
  run_id TEXT NOT NULL REFERENCES dress_runs (id) ON DELETE CASCADE,
  n INTEGER NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  -- ai or rules: only ai scenes are training material.
  by TEXT NOT NULL,
  story TEXT,
  brief TEXT,
  -- [{ name, input, result, error }] as JSON.
  calls TEXT NOT NULL DEFAULT '[]',
  placed INTEGER NOT NULL DEFAULT 0,
  rejected INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, n)
);
