// The scene dresser's model calls: the browser runs the dressing (src/features/maps/dress), with the
// board and its tools, and sends each turn of a scene's conversation here, where the key is kept and
// Haiku is called. Only a campaign's DM may ask.
import { Hono } from 'hono';
import { HttpError, requireCampaignDm } from '../access';
import type { AppEnv } from '../types';

/** Small and quick: a scene is a few short tool-calling turns. */
const MODEL = 'claude-haiku-5-5';
/** A scene's whole conversation, ground pictures and tool results included, stays well under this. */
const MAX_BODY = 120_000;

export const dressRoutes = new Hono<AppEnv>().post('/dress', async (c) => {
  const raw = await c.req.text();
  if (raw.length > MAX_BODY) throw new HttpError(400, 'That conversation is too long');
  const { mapId, system, messages, tools } = JSON.parse(raw) as { mapId?: string; system?: string; messages?: unknown[]; tools?: unknown[] };
  if (!mapId || !system || !Array.isArray(messages) || !messages.length) throw new HttpError(400, 'Send a map, a system prompt and messages');
  const row = await c.env.DB.prepare('SELECT campaign_id FROM maps WHERE id = ?').bind(mapId).first<{ campaign_id: string }>();
  if (!row) throw new HttpError(404, 'That map does not exist');
  await requireCampaignDm(c, row.campaign_id);
  const key = c.env.ANTHROPIC_API_KEY;
  if (!key) throw new HttpError(500, 'ANTHROPIC_API_KEY is not set for the Worker (add it to .dev.vars, or wrangler secret put)');

  const res = await fetch(`${c.env.ANTHROPIC_API_BASE ?? 'https://api.anthropic.com'}/v1/messages`, {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: MODEL, max_tokens: 2000, temperature: 0.7, system, messages, ...(Array.isArray(tools) && tools.length ? { tools } : {}) }),
  });
  if (!res.ok) throw new HttpError(502, `Anthropic answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { content?: unknown[]; stop_reason?: string };
  return c.json({ content: data.content ?? [], stop_reason: data.stop_reason ?? 'end_turn' });
});
