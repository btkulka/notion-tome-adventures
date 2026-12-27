/* eslint-disable @typescript-eslint/no-explicit-any -- Notion-shaped properties are untyped JSON, as in worker/content. */
import type { Context } from 'hono';
import { JOURNAL_TYPES, journalView, type DmEntry } from '../../src/features/journal/entries';
import { broadcast } from '../table';
import { Hono } from 'hono';
import { HttpError, requireCampaignDm, requireMember } from '../access';
import { ContentClient } from '../content/client';
import { titleOf } from '../content/write';
import { NotionError } from '../notion/client';
import type { AppEnv } from '../types';

export interface JournalInput {
  /** An entry made earlier, to change rather than add. */
  id?: string;
  name: string;
  type: (typeof JOURNAL_TYPES)[number];
  summary?: string;
  playerText?: string;
  notes?: string;
  species?: string;
  /** Kept from players. A module's entries start hidden: they are the DM's reading. */
  hidden?: boolean;
  /** Ids of other journal entries this one is tied to. */
  relations?: string[];
}

/** Most entries one call may write: D1 batches each, and a module has a few dozen. */
const MAX_ENTRIES = 200;

/** Notion (and so the content store) holds at most 2,000 characters in one rich text item. */
const richText = (text: string) => ({ rich_text: (text.match(/[\s\S]{1,2000}/g) ?? []).map((chunk) => ({ text: { content: chunk } })) });

function properties(campaignId: string, e: JournalInput, schema: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {
    Name: { title: [{ text: { content: e.name.slice(0, 200) } }] },
    'Entry Type': { select: { name: e.type } },
    Campaign: { relation: [{ id: campaignId }] },
  };
  if (e.summary !== undefined) out.Summary = richText(e.summary);
  if (e.playerText !== undefined) out['Player Text'] = richText(e.playerText);
  if (e.notes !== undefined) out.Notes = richText(e.notes);
  if (e.hidden !== undefined) out.Hidden = { checkbox: e.hidden };
  if (e.species !== undefined && schema.Species) out.Species = { select: e.species ? { name: e.species.replace(/,/g, ' ') } : null };
  if (e.relations && schema.Relations) out.Relations = { relation: e.relations.map((id) => ({ id })) };
  return out;
}

const path = '/campaigns/:id/journal';
const detail = `${path}/:entryId`;

async function campaignEntries(store: ContentClient, campaignId: string): Promise<DmEntry[]> {
  const { results } = await store.databases.queryAll({
    database_id: 'journal_entries',
    filter: { property: 'Campaign', relation: { contains: campaignId } },
  });
  const text = (field: any) => (field?.rich_text ?? []).map((t: any) => t.plain_text ?? t.text?.content ?? '').join('');
  return results.map((page: any) => {
    const p = page.properties;
    return {
      id: page.id, name: titleOf(page), type: p['Entry Type']?.select?.name ?? 'Document',
      summary: text(p.Summary), notes: text(p.Notes), playerText: text(p['Player Text']),
      species: p.Species?.select?.name ?? '', hidden: p.Hidden?.checkbox !== false,
      relations: (p.Relations?.relation ?? []).map((r: any) => r.id),
    };
  });
}

async function view(c: Context<AppEnv>, id: string) {
  const { role } = await requireMember(c, id);
  return journalView(await campaignEntries(new ContentClient(c.env.DB), id), role === 'dm' && c.req.query('view') !== 'player');
}

async function save(c: Context<AppEnv>, campaignId: string, entryId?: string) {
  await requireCampaignDm(c, campaignId);
  const body = await c.req.json().catch(() => null);
  if (entryId && (!body || typeof body !== 'object' || Array.isArray(body))) throw new HttpError(400, 'Entry fields required');
  const entries: JournalInput[] = entryId ? [{ ...body, id: entryId }] : Array.isArray(body?.entries) ? body.entries : [];
  const store = new ContentClient(c.env.DB);
  const known = new Map((await campaignEntries(store, campaignId)).map(e => [e.id, e]));
  if (entryId) {
    const before = known.get(entryId);
    if (!before) throw new HttpError(404, 'Entry not found');
    entries[0] = { name: before.name, type: before.type, ...entries[0] } as JournalInput;
  }
  if (!entries.length) throw new HttpError(400, 'entries is required');
  if (entries.length > MAX_ENTRIES) throw new HttpError(400, `At most ${MAX_ENTRIES} entries a call`);
  for (const e of entries) {
    if (e?.id !== undefined && !known.has(e.id)) throw new HttpError(404, 'Entry not found');
    if (e?.relations !== undefined && (!Array.isArray(e.relations) || e.relations.some(id => !known.has(id) || id === e.id))) {
      throw new HttpError(400, 'Choose other entries in this campaign');
    }
    if ([e?.summary, e?.playerText, e?.notes, e?.species].some(v => v !== undefined && typeof v !== 'string')
      || (e?.hidden !== undefined && typeof e.hidden !== 'boolean')) throw new HttpError(400, 'Invalid journal fields');
    if (typeof e?.name !== 'string' || !e.name.trim()) throw new HttpError(400, 'Every entry needs a name');
    if (!JOURNAL_TYPES.includes(e.type)) throw new HttpError(400, `${e.name}: type is one of ${JOURNAL_TYPES.join(', ')}`);
  }

  try {
    const schema = (await store.databases.retrieve({ database_id: 'journal_entries' })).properties as Record<string, any>;
    const saved: { id: string; name: string; created: boolean }[] = [];
    // One at a time: each write may add a select option to the table's schema.
    for (const e of entries) {
      const props = properties(campaignId, e.id ? e : { hidden: true, ...e }, schema);
      if (e.id) {
        // A reveal must leave formatted Notion fields and other campaign links intact.
        delete props.Campaign;
        if (entryId && body?.name === undefined) delete props.Name;
        if (entryId && body?.type === undefined) delete props['Entry Type'];
        const page = await store.pages.update({ page_id: e.id, properties: props });
        saved.push({ id: page.id, name: titleOf(page), created: false });
      } else {
        const page = await store.pages.create({ parent: { database_id: 'journal_entries' }, properties: props });
        saved.push({ id: page.id, name: titleOf(page), created: true });
      }
    }
    await broadcast(c.env, campaignId, 'all', { type: 'journal' });
    return c.json({ entries: saved });
  } catch (err) {
    if (err instanceof NotionError) throw new HttpError(err.status === 404 ? 404 : 400, err.message);
    throw err;
  }
}

export const journalRoutes = new Hono<AppEnv>()
  .get(path, async c => {
    const id = c.req.param('id');
    const entries = await view(c, id);
    const pin = c.req.query('pin');
    if (!pin) return c.json({ entries });
    const linked = await c.env.DB.prepare(
      `SELECT json_extract(o.data, '$.journalEntryId') AS entryId
         FROM map_objects o JOIN maps m ON m.id = o.map_id
        WHERE o.id = ? AND o.type = 'pin' AND o.hidden = 0 AND m.campaign_id = ?`
    ).bind(pin, id).first<{ entryId: string }>();
    return c.json({ entries: entries.filter(e => e.id === linked?.entryId) });
  })
  .get(detail, async c => {
    const entry = (await view(c, c.req.param('id'))).find(e => e.id === c.req.param('entryId'));
    if (!entry) throw new HttpError(404, 'Entry not found');
    return c.json({ entry });
  })
  .post(path, c => save(c, c.req.param('id')))
  .put(detail, c => save(c, c.req.param('id'), c.req.param('entryId')))
  .delete(detail, async c => {
    const { id, entryId } = c.req.param();
    await requireCampaignDm(c, id);
    const store = new ContentClient(c.env.DB);
    const entries = await campaignEntries(store, id);
    if (!entries.some(e => e.id === entryId)) throw new HttpError(404, 'Entry not found');
    for (const entry of entries.filter(e => e.relations.includes(entryId))) {
      const relation = entry.relations.filter(ref => ref !== entryId).map(id => ({ id }));
      await store.pages.update({ page_id: entry.id, properties: { Relations: { relation } } });
    }
    await c.env.DB.prepare("DELETE FROM content_rows WHERE table_key = 'journal_entries' AND id = ?").bind(entryId).run();
    await broadcast(c.env, id, 'all', { type: 'journal' });
    return c.json({ deleted: true });
  });
