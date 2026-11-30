// Calls to Discord as the bot. There is no gateway connection and no bot process:
// the bot only posts and edits, and hears from Discord through the interactions
// route (./routes.ts).
import type { Env } from '../env';

export interface DiscordMessage {
  content?: string;
  embeds?: unknown[];
  components?: unknown[];
  allowed_mentions?: { parse?: string[]; users?: string[] };
  message_reference?: { message_id: string; fail_if_not_exists?: boolean };
  /** 64 keeps a follow-up to the one person it answers. */
  flags?: number;
}

/** What a quest needs of Discord; the tests stand in for it. */
export interface DiscordApi {
  /** A public thread in a channel, not hung on a message. */
  createThread(channelId: string, name: string): Promise<{ id: string }>;
  post(channelId: string, message: DiscordMessage): Promise<{ id: string }>;
  edit(channelId: string, messageId: string, message: DiscordMessage): Promise<void>;
}

export class DiscordError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

const PUBLIC_THREAD = 11;
/** Threads go quiet for days between turns; a week is the longest Discord keeps one open. */
const ARCHIVE_AFTER_MINUTES = 10080;

const apiBase = (env: Env) => (env.DISCORD_API_BASE ?? 'https://discord.com/api/v10').replace(/\/+$/, '');

async function call<T>(env: Env, method: string, path: string, body?: unknown, auth = true): Promise<T> {
  if (auth && !env.DISCORD_BOT_TOKEN) throw new DiscordError(500, 'The bot has no token (DISCORD_BOT_TOKEN)');
  const send = () =>
    fetch(`${apiBase(env)}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...(auth ? { Authorization: `Bot ${env.DISCORD_BOT_TOKEN}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  let res = await send();
  if (res.status === 429) {
    // One wait is enough for a bot this quiet; a second refusal is reported.
    const { retry_after = 1 } = (await res.json().catch(() => ({}))) as { retry_after?: number };
    await new Promise((done) => setTimeout(done, Math.min(retry_after, 5) * 1000));
    res = await send();
  }
  if (!res.ok) {
    const detail = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new DiscordError(res.status, detail?.message ?? `Discord answered ${res.status}`);
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

export function discordApi(env: Env): DiscordApi {
  return {
    createThread: (channelId, name) =>
      call<{ id: string }>(env, 'POST', `/channels/${channelId}/threads`, { name: name.slice(0, 100), type: PUBLIC_THREAD, auto_archive_duration: ARCHIVE_AFTER_MINUTES }),
    post: (channelId, message) => call<{ id: string }>(env, 'POST', `/channels/${channelId}/messages`, message),
    edit: async (channelId, messageId, message) => {
      await call(env, 'PATCH', `/channels/${channelId}/messages/${messageId}`, message);
    },
  };
}

/** A further word to whoever acted, after the first answer has gone. */
export async function followUp(env: Env, interaction: { application_id: string; token: string }, message: DiscordMessage): Promise<void> {
  await call(env, 'POST', `/webhooks/${interaction.application_id}/${interaction.token}`, message, false);
}

/**
 * Fills in the first answer once the work is done: the reply to a command that was
 * answered with "thinking…", or the post a button's form belongs to. The
 * interaction's own token is the authority.
 */
export async function editOriginal(env: Env, interaction: { application_id: string; token: string }, message: DiscordMessage): Promise<void> {
  await call(env, 'PATCH', `/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`, message, false);
}
