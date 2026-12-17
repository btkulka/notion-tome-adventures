// The scene dresser's model calls: the browser runs the dressing (src/features/maps/dress), with the
// board and its tools, and sends each turn of a scene's conversation here, where the key is kept and
// Sonnet is called. Only a campaign's DM may ask.
import { Hono } from 'hono';
import { anthropicMessages, type AnthropicMessage } from '@btkulka/llm-kit/anthropic';
import { currentUser, HttpError, requireCampaignDm } from '../access';
import type { AppEnv } from '../types';

/** Sonnet (Ben, Dec 8 2026): it places a scene far better than Haiku; a scene is a few tool-calling turns. */
const MODEL = 'claude-sonnet-5-5';
/** A scene's whole conversation, ground pictures and tool results included, stays well under this. */
const MAX_BODY = 120_000;

async function mapCampaign(db: D1Database, mapId: string): Promise<string> {
  const row = await db.prepare('SELECT campaign_id FROM maps WHERE id = ?').bind(mapId).first<{ campaign_id: string }>();
  if (!row) throw new HttpError(404, 'That map does not exist');
  return row.campaign_id;
}

/** Placement calls worth showing as an example: the ones that put something down. */
const EXAMPLE_CALLS = new Set(['place_prop', 'place_cluster', 'place_line', 'scatter']);

export const dressRoutes = new Hono<AppEnv>()
.post('/dress', async (c) => {
  const raw = await c.req.text();
  if (raw.length > MAX_BODY) throw new HttpError(400, 'That conversation is too long');
  const { mapId, system, messages, tools } = JSON.parse(raw) as { mapId?: string; system?: string; messages?: unknown[]; tools?: unknown[] };
  if (!mapId || !system || !Array.isArray(messages) || !messages.length) throw new HttpError(400, 'Send a map, a system prompt and messages');
  const row = await c.env.DB.prepare('SELECT campaign_id FROM maps WHERE id = ?').bind(mapId).first<{ campaign_id: string }>();
  if (!row) throw new HttpError(404, 'That map does not exist');
  await requireCampaignDm(c, row.campaign_id);
  const key = c.env.ANTHROPIC_API_KEY;
  if (!key) throw new HttpError(500, 'ANTHROPIC_API_KEY is not set for the Worker (add it to .dev.vars, or wrangler secret put)');

  // attempts: 1 fails fast, as the bare fetch did: the browser's dresser falls back on its own when a scene's call fails.
  const r = await anthropicMessages(
    { apiKey: key, baseUrl: c.env.ANTHROPIC_API_BASE, attempts: 1 },
    { model: MODEL, maxTokens: 2000, temperature: 0.7, system, messages: messages as AnthropicMessage[], tools: Array.isArray(tools) ? tools : undefined },
  ).catch((e: unknown) => {
    // An HTTP failure reads as it did before llm-kit (the /anthropic entry doesn't export LlmError, so by its fields).
    const { kind, status, body } = (e ?? {}) as { kind?: string; status?: number; body?: string };
    if (kind === 'http') throw new HttpError(502, `Anthropic answered ${status}: ${(body ?? '').slice(0, 200)}`);
    throw e;
  });
  return c.json({ content: r.content, stop_reason: r.stopReason ?? 'end_turn' });
})

  // The training record (migrations/0009_dress_runs.sql): a dressing as it was committed.
  .post('/maps/:id/dress-runs', async (c) => {
    const mapId = c.req.param('id');
    const campaignId = await mapCampaign(c.env.DB, mapId);
    const user = await requireCampaignDm(c, campaignId);
    const b = await c.req.json<{ mode: string; request?: string; biome?: number; layout?: string; added?: unknown[]; removed?: unknown[]; scenes?: { name: string; role: string; by: string; story?: string; brief?: string; calls?: unknown[]; placed?: number; rejected?: number }[] }>();
    if (!['walk', 'generate', 'request'].includes(b.mode)) throw new HttpError(400, 'Unknown mode');
    const id = crypto.randomUUID();
    await c.env.DB.batch([
      c.env.DB.prepare('INSERT INTO dress_runs (id, map_id, campaign_id, mode, request, biome, layout, added, removed, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .bind(id, mapId, campaignId, b.mode, b.request ?? null, b.biome ?? null, b.layout ?? null, JSON.stringify(b.added ?? []), JSON.stringify(b.removed ?? []), user.id),
      ...(b.scenes ?? []).map((s, n) =>
        c.env.DB.prepare('INSERT INTO dress_scenes (run_id, n, name, role, by, story, brief, calls, placed, rejected) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .bind(id, n, s.name, s.role, s.by, s.story ?? null, s.brief ?? null, JSON.stringify(s.calls ?? []), s.placed ?? 0, s.rejected ?? 0)
      ),
    ]);
    return c.json({ id });
  })

  // The DM's verdict on a dressing, or that they undid it.
  .patch('/dress-runs/:id', async (c) => {
    const row = await c.env.DB.prepare('SELECT campaign_id FROM dress_runs WHERE id = ?').bind(c.req.param('id')).first<{ campaign_id: string }>();
    if (!row) throw new HttpError(404, 'No such dressing');
    await requireCampaignDm(c, row.campaign_id);
    const b = await c.req.json<{ rating?: number | null; comment?: string; undone?: boolean }>();
    const sets: string[] = [];
    const args: unknown[] = [];
    if (b.rating !== undefined) {
      sets.push('rating = ?', 'rated_at = unixepoch()');
      args.push(b.rating === 1 || b.rating === -1 ? b.rating : null);
    }
    if (b.comment !== undefined) {
      sets.push('comment = ?');
      args.push(b.comment.slice(0, 2000) || null);
    }
    if (b.undone !== undefined) {
      sets.push('undone = ?');
      args.push(b.undone ? 1 : 0);
    }
    if (sets.length) await c.env.DB.prepare(`UPDATE dress_runs SET ${sets.join(', ')} WHERE id = ?`).bind(...args, c.req.param('id')).run();
    return c.json({ ok: true });
  })

  // Scenes this DM rated well and kept, for the dresser's brief: what each became and how it was placed.
  .get('/dress-examples', async (c) => {
    const user = currentUser(c);
    const { results } = await c.env.DB.prepare(
      `SELECT s.role, s.story, s.calls FROM dress_scenes s JOIN dress_runs r ON r.id = s.run_id
       WHERE r.created_by = ? AND r.rating = 1 AND r.undone = 0 AND s.by = 'ai' AND s.story IS NOT NULL
       ORDER BY r.rated_at DESC LIMIT 40`
    ).bind(user.id).all<{ role: string; story: string; calls: string }>();
    const examples = results.map((r) => ({
      role: r.role,
      story: r.story,
      calls: (JSON.parse(r.calls) as { name: string; input: unknown; error?: boolean }[])
        .filter((call) => EXAMPLE_CALLS.has(call.name) && !call.error)
        .slice(0, 8)
        .map((call) => `${call.name}(${JSON.stringify(call.input).slice(0, 160)})`),
    }));
    return c.json({ examples });
  });
