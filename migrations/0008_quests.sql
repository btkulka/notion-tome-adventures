-- Quilzen Quest (docs/quilzen-quest-plan.md): asynchronous play run from Discord.
-- The campaign's Discord home, a quest and who sits in it, the votes put to the
-- party, the road its contract leads down, and the log of everything that happens.
-- Heroes' sheets, fights and the Hall of Heroes come in later migrations. Each quest has a
-- QuestRoom Durable Object (worker/quest/room.ts) that makes every change here one
-- at a time and keeps the deadlines. Times are unix seconds.

-- The channel a campaign's quests are played in. The bot opens a thread per quest there.
CREATE TABLE campaign_discord (
  campaign_id TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL UNIQUE,
  -- The Environments (by name) a contract may be set in, as a JSON list. NULL is any of them.
  countries TEXT,
  -- The level a character must be when it first comes to the campaign. NULL is any.
  -- Characters already here keep whatever level they have earned.
  start_level INTEGER CHECK (start_level BETWEEN 1 AND 20),
  linked_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE TABLE quests (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL,
  name TEXT NOT NULL,
  -- Everything a quest rolls or generates comes from this.
  seed INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'gathering' CHECK (status IN ('gathering', 'underway', 'won', 'retreated', 'wiped', 'abandoned')),
  -- Hours a vote or a turn may wait before it resolves by itself.
  turn_hours REAL NOT NULL DEFAULT 24 CHECK (turn_hours > 0),
  -- The quest's Discord thread, and the post in it where the party gathers.
  thread_id TEXT,
  gather_message_id TEXT,
  -- The contract the party took, as JSON (src/features/quest/road.ts). NULL until it has voted.
  contract TEXT,
  -- Where the party is on the road. NULL while it is still in Quilzen.
  site_id TEXT,
  -- The post that closed the quest, once it has ended and the thread has been told.
  summary_message_id TEXT,
  created_by TEXT REFERENCES users (id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);
-- A campaign plays one quest at a time.
CREATE UNIQUE INDEX quests_open ON quests (campaign_id) WHERE status IN ('gathering', 'underway');
CREATE INDEX quests_thread ON quests (thread_id);

-- The party: who has taken a seat, and the character each brought (a D&D Beyond
-- sheet, kept in `characters` like any other of the campaign's).
CREATE TABLE quest_seats (
  quest_id TEXT NOT NULL REFERENCES quests (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  character_id TEXT REFERENCES characters (id) ON DELETE SET NULL,
  joined_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (quest_id, user_id)
);

-- A choice put to the party. It closes at its deadline, or sooner once waiting
-- can't change the result (src/features/quest/polls.ts).
CREATE TABLE quest_polls (
  id TEXT PRIMARY KEY,
  quest_id TEXT NOT NULL REFERENCES quests (id) ON DELETE CASCADE,
  -- The quest's nth vote; with the quest's seed it fixes the die that settles a tie.
  seq INTEGER NOT NULL,
  question TEXT NOT NULL,
  -- [{ "id": "1", "label": "North road" }, …]
  options TEXT NOT NULL,
  -- What the vote decides: a DM's own question, which contract to take, or which way to go.
  purpose TEXT NOT NULL DEFAULT 'choice' CHECK (purpose IN ('choice', 'contract', 'path')),
  -- What each option stands for, in the options' order: the contracts, or site ids with "back" for turning home.
  payload TEXT,
  message_id TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  opened_at INTEGER NOT NULL DEFAULT (unixepoch()),
  closes_at INTEGER NOT NULL,
  reminders_sent INTEGER NOT NULL DEFAULT 0,
  -- { winner, counts, tied, roll } once closed.
  result TEXT,
  closed_at INTEGER,
  -- 0 until the result has reached the thread; the room keeps trying until it has.
  announced INTEGER NOT NULL DEFAULT 0,
  UNIQUE (quest_id, seq)
);
CREATE INDEX quest_polls_open ON quest_polls (quest_id, status);

CREATE TABLE quest_ballots (
  poll_id TEXT NOT NULL REFERENCES quest_polls (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  option_id TEXT NOT NULL,
  cast_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (poll_id, user_id)
);

-- The road a contract leads down: stages of two or three sites, each leading on to
-- one or two of the next, ending at the objective. Laid from the quest's seed when
-- the contract is taken. What a site holds is decided when the party reaches it.
CREATE TABLE quest_sites (
  -- "<quest id>:<depth>.<lane>"
  id TEXT PRIMARY KEY,
  quest_id TEXT NOT NULL REFERENCES quests (id) ON DELETE CASCADE,
  -- 1 is the first stage out of Quilzen.
  depth INTEGER NOT NULL,
  lane INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('fight', 'elite', 'event', 'camp', 'cache', 'trader', 'objective')),
  -- How hard a fight is; NULL where there is none.
  difficulty TEXT CHECK (difficulty IN ('easy', 'medium', 'hard', 'deadly')),
  -- The lanes of the next stage this site leads to, as a JSON list.
  next TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'ahead' CHECK (status IN ('ahead', 'here', 'cleared')),
  -- How it ended once the party was here: won, fled, fell, or done where there was no fight.
  outcome TEXT,
  message_id TEXT,
  UNIQUE (quest_id, depth, lane)
);

-- Everything that happens in a quest, in order, never edited: who sat down, what
-- was asked, how each vote fell and what the dice showed. actor_id is NULL when
-- Tome acted by itself (a deadline passing).
CREATE TABLE quest_events (
  quest_id TEXT NOT NULL REFERENCES quests (id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  at INTEGER NOT NULL DEFAULT (unixepoch()),
  actor_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  type TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (quest_id, seq)
);
