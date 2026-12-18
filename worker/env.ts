/** Bindings and secrets the Worker runs with (see wrangler.toml and .dev.vars). */
export interface Env {
  DB: D1Database;
  TABLE: DurableObjectNamespace;
  /** A room per quest (worker/quest/room.ts). */
  QUEST: DurableObjectNamespace;
  ASSETS: Fetcher;
  /** Uploaded files (jukebox sounds). Optional so a deploy without the bucket still serves everything else. */
  FILES?: R2Bucket;

  /** Origin players reach the app on; used for the Discord redirect. Falls back to the request origin. */
  PUBLIC_ORIGIN?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  /** The application's Public Key: checks that an interaction came from Discord (worker/discord/verify.ts). */
  DISCORD_PUBLIC_KEY?: string;
  /** The bot's token: posts and edits in the quest channel (worker/discord/rest.ts). */
  DISCORD_BOT_TOKEN?: string;
  /** Where to reach Discord instead of discord.com, for scripts/quest/check-spine.mjs. Never set in production. */
  DISCORD_API_BASE?: string;
  /** Where to read character sheets instead of D&D Beyond, for the same script. Never set in production. */
  DDB_API_BASE?: string;
  /** "1" turns on the local sign-in that skips Discord (worker/auth.ts). .dev.vars only. */
  DEV_LOGIN?: string;

  /** Calls Haiku for the scene dresser (worker/api/dress.ts). Without it the dresser uses its rules. */
  ANTHROPIC_API_KEY?: string;
  /** Where to reach Anthropic instead of api.anthropic.com, for tests. Never set in production. */
  ANTHROPIC_API_BASE?: string;
  /** Draws storyboard portraits and backdrops with Nano Banana Pro (worker/api/storyboards.ts). Without it, pictures are uploaded or linked. */
  GEMINI_API_KEY?: string;

  VERBOSE_LOGGING?: string;
}
