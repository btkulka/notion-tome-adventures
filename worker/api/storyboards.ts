/* eslint-disable @typescript-eslint/no-explicit-any -- content pages are untyped Notion JSON, as in worker/content. */
// Storyboards and players' pages (docs/storyboards-plan.md), their pictures, and Claude's
// drafts of a scene. A DM's board holds the scene's spoilers, so it is read by the campaign's
// DMs only unless shared; a player's page is theirs until they share it with the party. At
// the table, players see a board only through the TableRoom, which sends them what is on
// screen and nothing hidden.
import { Hono, type Context } from 'hono';
import { createGeminiClient, isGeminiError } from '@btkulka/gemini-client';
import { currentUser, HttpError, requireCampaignDm, requireMember } from '../access';
import { ContentClient } from '../content/client';
import { titleOf } from '../content/write';
import { NotionError } from '../notion/client';
import { broadcast } from '../table';
import type { AppEnv, SessionUser } from '../types';
import type { CampaignRole } from '../notion/context';
import { cleanDoc, parseScript, starterDoc, starterPage, type StoryDoc } from '../../src/features/storyboard/story';
import { WIDGETS, widgetName } from '../../src/features/storyboard/board';

/** A storyboard's JSON, script text included. Plenty for dozens of stages. */
const MAX_DOC = 400_000;
const MAX_IMAGE = 15 * 1024 * 1024;
const IMAGE_TYPE = /^image\/(png|jpeg|webp|gif)$/;
/** Sonnet drafts scenes, as it dresses battle maps (worker/api/dress.ts). */
const DRAFT_MODEL = 'claude-sonnet-5-5';
/** Nano Banana Pro: Ben's pick for concept art (packages/gemini-client). About $0.13 an image at 1K–2K. */
const IMAGE_MODEL = 'gemini-3-pro-image';

type Audience = 'private' | 'dms' | 'party' | 'party-edit';
const AUDIENCES: Audience[] = ['private', 'dms', 'party', 'party-edit'];

interface StoryboardRow {
  id: string;
  campaign_id: string;
  kind: 'board' | 'page';
  title: string;
  doc: string;
  audience: Audience;
  version: number;
  owner_id: string | null;
  owner_name?: string | null;
  created_at: number;
  updated_at: number;
}

interface ImageRow {
  id: string;
  campaign_id: string;
  key: string;
  mime: string;
  size: number;
  name: string;
  kind: 'upload' | 'portrait' | 'backdrop' | 'token';
  prompt: string | null;
  model: string | null;
  created_at: number;
}

const iso = (s: number) => new Date(s * 1000).toISOString();

function parseDoc(row: StoryboardRow): StoryDoc {
  try {
    return cleanDoc(JSON.parse(row.doc), row.kind === 'board');
  } catch {
    return { cast: [], stages: [], nodes: [], edges: [] };
  }
}

const toSummary = (r: StoryboardRow, userId: string) => ({
  id: r.id,
  campaignId: r.campaign_id,
  kind: r.kind,
  title: r.title,
  audience: r.audience,
  ownerId: r.owner_id,
  ownerName: r.owner_name ?? null,
  mine: r.owner_id === userId,
  updatedAt: iso(r.updated_at),
});

const toStoryboard = (r: StoryboardRow, userId: string, canEdit: boolean) => ({ ...toSummary(r, userId), doc: parseDoc(r), version: r.version, canEdit, createdAt: iso(r.created_at) });

const imageUrl = (id: string) => `/api/story-images/${encodeURIComponent(id)}`;
const toImage = (r: ImageRow) => ({ id: r.id, url: imageUrl(r.id), name: r.name, kind: r.kind, prompt: r.prompt, model: r.model, createdAt: iso(r.created_at) });

const cleanTitle = (x: unknown) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, 200) : null);

function docJson(x: unknown, kind: StoryboardRow['kind']): string {
  const json = JSON.stringify(cleanDoc(x, kind === 'board'));
  if (json.length > MAX_DOC) throw new HttpError(400, 'This storyboard is too big to save. Split it into two.');
  return json;
}

function canRead(row: StoryboardRow, user: SessionUser, role: CampaignRole): boolean {
  return row.owner_id === user.id || (row.audience === 'dms' && role === 'dm') || row.audience === 'party' || row.audience === 'party-edit';
}

function canEdit(row: StoryboardRow, user: SessionUser, role: CampaignRole): boolean {
  return row.owner_id === user.id || (row.audience === 'dms' && role === 'dm') || row.audience === 'party-edit';
}

async function storyboardRow(c: Context<AppEnv>, id: string): Promise<StoryboardRow> {
  const row = await c.env.DB.prepare('SELECT s.*, COALESCE(u.display_name, u.username) AS owner_name FROM storyboards s LEFT JOIN users u ON u.id = s.owner_id WHERE s.id = ?')
    .bind(id)
    .first<StoryboardRow>();
  if (!row) throw new HttpError(404, 'That storyboard does not exist');
  return row;
}

/** The row and who's asking, once they're allowed to read it. */
async function readable(c: Context<AppEnv>, id: string) {
  const row = await storyboardRow(c, id);
  const { user, role } = await requireMember(c, row.campaign_id);
  if (!canRead(row, user, role)) throw new HttpError(404, 'That storyboard does not exist');
  return { row, user, role };
}

/** Tells open copies a storyboard changed: DMs' boards to DMs, shared pages to everyone. */
async function announce(c: Context<AppEnv>, row: StoryboardRow, version: number) {
  const audience = row.audience === 'dms' ? 'dm' : row.audience === 'private' ? null : 'all';
  if (audience) await broadcast(c.env, row.campaign_id, audience, { type: 'storyboard', id: row.id, version }).catch(() => undefined);
}

function files(c: Context<AppEnv>): R2Bucket {
  if (!c.env.FILES) throw new HttpError(500, 'File storage (R2) is not set up for Tome yet, so pictures can only be linked by address');
  return c.env.FILES;
}

async function saveImage(c: Context<AppEnv>, campaignId: string, bytes: Uint8Array | ArrayBuffer, mime: string, fields: { name: string; kind: ImageRow['kind']; prompt?: string; model?: string; userId: string }) {
  const id = crypto.randomUUID();
  const key = `story/${campaignId}/${id}`;
  const size = bytes.byteLength;
  await files(c).put(key, bytes, { httpMetadata: { contentType: mime } });
  await c.env.DB.prepare('INSERT INTO story_images (id, campaign_id, key, mime, size, name, kind, prompt, model, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, campaignId, key, mime, size, fields.name.slice(0, 200), fields.kind, fields.prompt ?? null, fields.model ?? null, fields.userId)
    .run();
  const row = await c.env.DB.prepare('SELECT * FROM story_images WHERE id = ?').bind(id).first<ImageRow>();
  return toImage(row!);
}

// ── Generated pictures ──────────────────────────────────────────────────────

/** Tome's house style, ahead of every prompt, so a campaign's faces and places look of a piece. */
const HOUSE_STYLE =
  'Painted fantasy concept art for a dark, low-magic Greyhawk campaign: muted earth tones with gilt highlights, ' +
  'confident brushwork, dramatic side light, no text, no lettering, no borders, no watermark.';

const SHAPES: Record<'portrait' | 'backdrop' | 'token', { aspectRatio: '3:4' | '16:9' | '1:1'; brief: string }> = {
  portrait: { aspectRatio: '3:4', brief: 'A character portrait from the waist up, facing three-quarters toward the viewer, alone, against a plain dark backdrop that fades to black at the edges, for a visual-novel dialogue screen.' },
  backdrop: { aspectRatio: '16:9', brief: 'A wide establishing scene with no people in the foreground, as the background of a visual-novel dialogue screen: the lower third quiet enough for a text box.' },
  token: { aspectRatio: '1:1', brief: 'A head-and-shoulders bust, centred, filling a circle, against a plain dark backdrop: a token for a tabletop map.' },
};

// ── Claude's drafts ─────────────────────────────────────────────────────────

const SCRIPT_GUIDE = `A stage's script is plain text, one beat a line:
  Halga: You're late.              a line spoken by a cast member (or anyone, by name)
  Halga (angry): Now.              a line with one of their expressions
  Rain on the docks.               narration (no "Name:")
  > Halga left (wary)              Halga comes on stage, left or right, with an optional expression
  < Halga                          Halga leaves
  [backdrop: <address>]            a new backdrop ([backdrop] clears it)
  ? What do you offer her?         a choice the party makes; options follow, one a line
  * Coin -> bribe                  an option and the label it jumps to
  * Nothing                        an option that carries on after the choice
  ! Persuasion DC 15 -> won | lost a skill check: the label for success, then for failure
  # bribe                          a label
  -> end                           jump to a label, or end the scene
  {Alarm +1}  {Alarm = 3}          change a counter or clock on the board, by its label
  {reveal The Ledger}  {hide X}    show or hide a widget on the board
  {start Fuse}  {stop Fuse}        run a timer
  {tick Objectives: Find the ledger}  tick a checklist item
  // note                          a note for the DM, never shown
Keep lines short, as in a JRPG dialogue box: one or two sentences each. Bring people on stage before they speak. Every label jumped to must exist. End every branch with "-> end" or let it run into the next.`;

const DRAFT_TOOL = {
  name: 'write_scene',
  description: 'Write the scene for the DM to edit.',
  input_schema: {
    type: 'object',
    properties: {
      script: { type: 'string', description: 'The stage script, in the syntax given.' },
      cast: {
        type: 'array',
        description: 'Everyone who comes on stage or speaks, with a one-line look for drawing their portrait. Include those already in the cast.',
        items: { type: 'object', properties: { name: { type: 'string' }, look: { type: 'string' }, expressions: { type: 'array', items: { type: 'string' } } }, required: ['name'] },
      },
      widgets: {
        type: 'array',
        description: 'Widgets the script refers to that the board lacks: counters, clocks, timers, notes (clues), checklists.',
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: ['counter', 'clock', 'timer', 'note', 'checklist'] },
            label: { type: 'string' },
            hidden: { type: 'boolean', description: 'Kept from players until the script or DM reveals it.' },
            max: { type: 'number' },
            seconds: { type: 'number' },
            text: { type: 'string' },
            items: { type: 'array', items: { type: 'string' } },
          },
          required: ['kind', 'label'],
        },
      },
      backdrop: { type: 'string', description: 'A short description of the scene for drawing its backdrop.' },
    },
    required: ['script'],
  },
};

const REDRAFT_TOOL = {
  name: 'rewrite_line',
  description: 'The rewritten line, in the script syntax.',
  input_schema: { type: 'object', properties: { line: { type: 'string' } }, required: ['line'] },
};

/** Rows of a content table, or none when the table was never imported. */
async function contentRows(db: D1Database, query: Record<string, unknown>): Promise<any[]> {
  try {
    return (await new ContentClient(db).databases.queryAll(query)).results;
  } catch (err) {
    if (err instanceof NotionError && err.status === 404) return [];
    throw err;
  }
}

/** A content page's properties as plain text: titles, text, selects and numbers. */
function plainText(page: any, max = 600): string {
  const parts: string[] = [];
  for (const [name, p] of Object.entries<any>(page.properties ?? {})) {
    let value = '';
    if (p?.type === 'rich_text') value = (p.rich_text ?? []).map((t: any) => t.plain_text ?? '').join('');
    else if (p?.type === 'select') value = p.select?.name ?? '';
    else if (p?.type === 'multi_select') value = (p.multi_select ?? []).map((s: any) => s.name).join(', ');
    else if (p?.type === 'number' && p.number != null) value = String(p.number);
    if (value.trim()) parts.push(`${name}: ${value.trim()}`);
  }
  return parts.join('; ').slice(0, max);
}

/** What Claude is told about the campaign: its journal, the party, and who's in the scene. */
async function campaignBrief(c: Context<AppEnv>, campaignId: string, names: string[]): Promise<string> {
  const entries = await contentRows(c.env.DB, { database_id: 'journal_entries', filter: { property: 'Campaign', relation: { contains: campaignId } } });
  const wanted = new Set(names.map((n) => n.toLowerCase()));
  const lore = entries
    .map((p) => ({ title: titleOf(p), page: p }))
    .filter((e) => e.title)
    .slice(0, 120)
    .map((e) => (wanted.has(e.title.toLowerCase()) ? `- ${e.title} (in this scene): ${plainText(e.page)}` : `- ${e.title}${plainText(e.page, 140) ? `: ${plainText(e.page, 140)}` : ''}`));
  const { results: party } = await c.env.DB.prepare('SELECT name, race, class_name, level FROM characters WHERE campaign_id = ? AND active = 1').bind(campaignId).all<{ name: string; race: string; class_name: string; level: number }>();
  return [
    party.length ? `The party: ${party.map((h) => `${h.name} (${[h.race, h.class_name].filter(Boolean).join(' ')}, level ${h.level})`).join('; ')}.` : 'The party is not known yet.',
    lore.length ? `The campaign journal:\n${lore.join('\n')}` : 'The campaign journal is empty; invent nothing that contradicts the brief.',
  ].join('\n\n');
}

async function callClaude(c: Context<AppEnv>, system: string, prompt: string, tool: typeof DRAFT_TOOL | typeof REDRAFT_TOOL): Promise<Record<string, unknown>> {
  const key = c.env.ANTHROPIC_API_KEY;
  if (!key) throw new HttpError(500, 'ANTHROPIC_API_KEY is not set for the Worker (add it to .dev.vars, or wrangler secret put)');
  const res = await fetch(`${c.env.ANTHROPIC_API_BASE ?? 'https://api.anthropic.com'}/v1/messages`, {
    method: 'POST',
    headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: DRAFT_MODEL, max_tokens: 4000, temperature: 0.8, system, messages: [{ role: 'user', content: prompt }], tools: [tool], tool_choice: { type: 'tool', name: tool.name } }),
  });
  if (!res.ok) throw new HttpError(502, `Anthropic answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { content?: { type: string; name?: string; input?: Record<string, unknown> }[] };
  const use = data.content?.find((b) => b.type === 'tool_use' && b.name === tool.name);
  if (!use?.input) throw new HttpError(502, 'Claude answered without a draft');
  return use.input;
}

export const storyboardRoutes = new Hono<AppEnv>()
  .get('/campaigns/:id/storyboards', async (c) => {
    const campaignId = c.req.param('id');
    const { user, role } = await requireMember(c, campaignId);
    const { results } = await c.env.DB.prepare(
      `SELECT s.id, s.campaign_id, s.kind, s.title, s.audience, s.version, s.owner_id, s.created_at, s.updated_at, '' AS doc,
              COALESCE(u.display_name, u.username) AS owner_name
         FROM storyboards s LEFT JOIN users u ON u.id = s.owner_id
        WHERE s.campaign_id = ? ORDER BY s.updated_at DESC`
    )
      .bind(campaignId)
      .all<StoryboardRow>();
    return c.json({ storyboards: results.filter((r) => canRead(r, user, role)).map((r) => toSummary(r, user.id)) });
  })

  /** A DM makes a board; a player makes a page of their own. */
  .post('/campaigns/:id/storyboards', async (c) => {
    const campaignId = c.req.param('id');
    const { user, role } = await requireMember(c, campaignId);
    const body = await c.req.json<{ title?: string; doc?: unknown; kind?: string }>().catch(() => ({} as { title?: string; doc?: unknown; kind?: string }));
    const kind: StoryboardRow['kind'] = role === 'dm' && body.kind !== 'page' ? 'board' : 'page';
    const id = crypto.randomUUID();
    await c.env.DB.prepare('INSERT INTO storyboards (id, campaign_id, kind, title, doc, audience, owner_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, campaignId, kind, cleanTitle(body.title) ?? (kind === 'board' ? 'New storyboard' : 'New page'), docJson(body.doc ?? (kind === 'board' ? starterDoc() : starterPage()), kind), kind === 'board' ? 'dms' : 'private', user.id)
      .run();
    const row = await storyboardRow(c, id);
    return c.json({ storyboard: toStoryboard(row, user.id, true) });
  })

  .get('/storyboards/:id', async (c) => {
    const { row, user, role } = await readable(c, c.req.param('id'));
    return c.json({ storyboard: toStoryboard(row, user.id, canEdit(row, user, role)) });
  })

  /** Optimistic concurrency: the write only lands if `version` is still current. Only the owner changes who sees it. */
  .put('/storyboards/:id', async (c) => {
    const { row, user, role } = await readable(c, c.req.param('id'));
    if (!canEdit(row, user, role)) throw new HttpError(403, 'Only its owner can change this');
    const body = await c.req.json<{ version?: number; title?: string; doc?: unknown; audience?: string }>().catch(() => ({} as { version?: number; title?: string; doc?: unknown; audience?: string }));
    if (typeof body.version !== 'number') throw new HttpError(400, 'A save needs the version it was made from');
    const sets: string[] = [];
    const values: unknown[] = [];
    const title = cleanTitle(body.title);
    if (title) {
      sets.push('title = ?');
      values.push(title);
    }
    if (body.doc !== undefined) {
      sets.push('doc = ?');
      values.push(docJson(body.doc, row.kind));
    }
    if (body.audience !== undefined) {
      if (row.owner_id !== user.id) throw new HttpError(403, 'Only its owner can change who sees it');
      if (!AUDIENCES.includes(body.audience as Audience) || (body.audience === 'dms' && role !== 'dm')) throw new HttpError(400, 'Not a way to share a storyboard');
      sets.push('audience = ?');
      values.push(body.audience);
    }
    const result = await c.env.DB.prepare(`UPDATE storyboards SET ${[...sets, 'version = version + 1', 'updated_at = unixepoch()'].join(', ')} WHERE id = ? AND version = ?`)
      .bind(...values, row.id, body.version)
      .run();
    if (result.meta.changes === 0) throw new HttpError(409, 'This storyboard changed in another window. Reload to get the latest version.');
    const saved = await storyboardRow(c, row.id);
    await announce(c, saved, saved.version);
    return c.json({ storyboard: toStoryboard(saved, user.id, canEdit(saved, user, role)) });
  })

  .delete('/storyboards/:id', async (c) => {
    const { row, user, role } = await readable(c, c.req.param('id'));
    if (row.owner_id !== user.id && !(row.audience === 'dms' && role === 'dm')) throw new HttpError(403, 'Only its owner can delete this');
    await c.env.DB.prepare('DELETE FROM storyboards WHERE id = ?').bind(row.id).run();
    return c.json({ ok: true });
  })

  // ── Pictures ──────────────────────────────────────────────────────────────

  .get('/campaigns/:id/story-images', async (c) => {
    await requireMember(c, c.req.param('id'));
    const { results } = await c.env.DB.prepare('SELECT * FROM story_images WHERE campaign_id = ? ORDER BY created_at DESC LIMIT 300').bind(c.req.param('id')).all<ImageRow>();
    return c.json({ images: results.map(toImage), uploads: !!c.env.FILES, generate: !!c.env.GEMINI_API_KEY });
  })

  /** The raw image as the body, its name in ?name=. Any member may upload, for their own pages. */
  .post('/campaigns/:id/story-images', async (c) => {
    const campaignId = c.req.param('id');
    const { user } = await requireMember(c, campaignId);
    const mime = (c.req.header('Content-Type') ?? '').split(';')[0].trim();
    if (!IMAGE_TYPE.test(mime)) throw new HttpError(400, 'Upload a PNG, JPEG, WebP or GIF');
    const length = Number(c.req.header('Content-Length') ?? 0);
    if (length > MAX_IMAGE) throw new HttpError(400, 'That picture is over 15 MB');
    const bytes = await c.req.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_IMAGE) throw new HttpError(400, 'That picture is empty or over 15 MB');
    const image = await saveImage(c, campaignId, bytes, mime, { name: c.req.query('name') || 'Picture', kind: 'upload', userId: user.id });
    return c.json({ image });
  })

  /**
   * A portrait, backdrop or token drawn by Nano Banana Pro. DM only: each costs money. With
   * `from`, an earlier picture is the reference, for another expression of the same face.
   */
  .post('/campaigns/:id/story-images/generate', async (c) => {
    const campaignId = c.req.param('id');
    const user = await requireCampaignDm(c, campaignId);
    if (!c.env.GEMINI_API_KEY) throw new HttpError(500, 'GEMINI_API_KEY is not set for the Worker (add it to .dev.vars, or wrangler secret put)');
    const body = await c.req.json<{ prompt?: string; kind?: string; from?: string; name?: string }>().catch(() => ({} as { prompt?: string; kind?: string; from?: string; name?: string }));
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim().slice(0, 2000) : '';
    if (!prompt) throw new HttpError(400, 'Say what to draw');
    const kind = (['portrait', 'backdrop', 'token'] as const).find((k) => k === body.kind) ?? 'portrait';
    const shape = SHAPES[kind];
    const images: { data: Uint8Array; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' }[] = [];
    if (body.from) {
      const ref = await c.env.DB.prepare('SELECT * FROM story_images WHERE id = ? AND campaign_id = ?').bind(body.from, campaignId).first<ImageRow>();
      const obj = ref ? await files(c).get(ref.key) : null;
      if (!obj || !ref) throw new HttpError(404, 'The reference picture is gone');
      images.push({ data: new Uint8Array(await obj.arrayBuffer()), mimeType: ref.mime === 'image/png' || ref.mime === 'image/webp' ? ref.mime : 'image/jpeg' });
    }
    const gemini = createGeminiClient({ apiKey: c.env.GEMINI_API_KEY, attempts: 4, baseDelayMs: 3000 });
    try {
      const result = await gemini.image.generate({
        model: IMAGE_MODEL,
        system: HOUSE_STYLE,
        prompt: images.length ? `The same person as in the first image, same face, clothes and style. ${shape.brief} ${prompt}` : `${shape.brief} ${prompt}`,
        images,
        aspectRatio: shape.aspectRatio,
        size: '1K',
      });
      const image = await saveImage(c, campaignId, result.image.bytes, result.image.mimeType || 'image/jpeg', {
        name: (body.name || prompt).slice(0, 80),
        kind,
        prompt,
        model: result.model,
        userId: user.id,
      });
      return c.json({ image });
    } catch (err) {
      if (isGeminiError(err)) throw new HttpError(502, `Gemini couldn't draw it: ${err.message}`);
      throw err;
    }
  })

  .get('/story-images/:id', async (c) => {
    const row = await c.env.DB.prepare('SELECT * FROM story_images WHERE id = ?').bind(c.req.param('id')).first<ImageRow>();
    if (!row) throw new HttpError(404, 'That picture is gone');
    await requireMember(c, row.campaign_id);
    const obj = await files(c).get(row.key);
    if (!obj) throw new HttpError(404, 'That picture is gone');
    return new Response(obj.body, { headers: { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=31536000, immutable' } });
  })

  .delete('/story-images/:id', async (c) => {
    const row = await c.env.DB.prepare('SELECT * FROM story_images WHERE id = ?').bind(c.req.param('id')).first<ImageRow & { created_by: string | null }>();
    if (!row) throw new HttpError(404, 'That picture is gone');
    const { user, role } = await requireMember(c, row.campaign_id);
    if (row.created_by !== user.id && role !== 'dm') throw new HttpError(403, 'Only whoever added it, or a DM, can delete this');
    await files(c).delete(row.key);
    await c.env.DB.prepare('DELETE FROM story_images WHERE id = ?').bind(row.id).run();
    return c.json({ ok: true });
  })

  // ── Claude's drafts ───────────────────────────────────────────────────────

  /**
   * A stage drafted from the DM's brief, with the cast and widgets it needs, or (with `line`)
   * one line of a stage rewritten. The draft comes back for the DM to edit; nothing is saved.
   */
  .post('/storyboards/:id/draft', async (c) => {
    const { row, user, role } = await readable(c, c.req.param('id'));
    if (role !== 'dm' || row.kind !== 'board' || !canEdit(row, user, role)) throw new HttpError(403, 'Only the DM can draft a scene');
    const body = await c.req.json<{ brief?: string; stageId?: string; line?: number; instruction?: string; doc?: unknown }>().catch(() => ({} as { brief?: string; stageId?: string; line?: number; instruction?: string; doc?: unknown }));
    // The DM's unsaved copy, when sent, so the draft fits what's on their screen.
    const doc = body.doc ? cleanDoc(body.doc) : parseDoc(row);
    const stage = doc.stages.find((s) => s.id === body.stageId) ?? doc.stages[0];
    const castNames = doc.cast.map((m) => m.name);
    const widgets = doc.nodes.filter((n) => n.kind !== 'stage').map((n) => `${WIDGETS[n.kind].label} "${widgetName(n)}"${n.hidden ? ' (hidden)' : ''}`);
    const lore = await campaignBrief(c, row.campaign_id, castNames);
    const system = [
      'You draft scenes for a D&D dungeon master, to be played at the table as a JRPG-style dialogue screen with a board of widgets beside it.',
      'Write in the voice of the campaign: grounded, specific, a little grim. Use the journal for names and facts and contradict none of it.',
      'You write the words; the DM and the dice decide what happens. Offer choices and checks rather than deciding for the party, and never speak for the heroes.',
      SCRIPT_GUIDE,
      lore,
      `The cast so far: ${castNames.join(', ') || 'nobody yet'}.`,
      `Widgets on the board: ${widgets.join('; ') || 'none yet'}.`,
    ].join('\n\n');

    if (typeof body.line === 'number') {
      const lines = (stage?.script ?? '').split(/\r?\n/);
      const original = lines[body.line - 1];
      if (!original?.trim()) throw new HttpError(400, 'That line is empty');
      const context = lines.slice(Math.max(0, body.line - 8), body.line + 4).join('\n');
      const input = await callClaude(c, system, `Around it in the script:\n${context}\n\nRewrite this line: ${original}\n${body.instruction ? `The DM wants it: ${body.instruction}` : 'Make it better.'}\nKeep its kind (spoken, narration, option…) and its speaker.`, REDRAFT_TOOL);
      return c.json({ line: String(input.line ?? '').split(/\r?\n/)[0].slice(0, 1000) });
    }

    const brief = typeof body.brief === 'string' ? body.brief.trim().slice(0, 4000) : '';
    if (!brief) throw new HttpError(400, 'Write a brief for the scene');
    const input = await callClaude(
      c,
      system,
      `The scene: ${brief}\n${stage?.script.trim() ? `The stage's script so far (replace it):\n${stage.script}` : ''}\nWrite the whole stage script.`,
      DRAFT_TOOL
    );
    const script = String(input.script ?? '').slice(0, 40_000);
    return c.json({
      script,
      cast: Array.isArray(input.cast) ? input.cast.slice(0, 20) : [],
      widgets: Array.isArray(input.widgets) ? input.widgets.slice(0, 20) : [],
      backdrop: typeof input.backdrop === 'string' ? input.backdrop.slice(0, 500) : null,
      errors: parseScript(script, doc.cast).errors,
    });
  });
