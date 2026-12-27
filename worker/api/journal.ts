/* eslint-disable @typescript-eslint/no-explicit-any -- Notion-shaped properties are untyped JSON, as in worker/content. */
// Writing the campaign journal (the `journal_entries` content table): the one
// thing the module import (scripts/module, docs in .claude/skills/tome-module)
// couldn't do through an existing route. DM only. An entry with an `id` is
// updated in place, so building a module twice doesn't write it twice.
import { Hono } from 'hono';
import { HttpError, requireCampaignDm } from '../access';
import { ContentClient } from '../content/client';
import { titleOf } from '../content/write';
import { NotionError } from '../notion/client';
import type { AppEnv } from '../types';

export const JOURNAL_TYPES = ['NPC', 'Location', 'Faction', 'Character', 'Ship', 'Document'] as const;

export interface JournalInput {
  /** An entry made earlier, to change rather than add. */
  id?: string;
  name: string;
  type: (typeof JOURNAL_TYPES)[number];
  summary?: string;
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
  if (e.notes !== undefined) out.Notes = richText(e.notes);
  if (e.hidden !== undefined && schema.Hidden) out.Hidden = { checkbox: e.hidden };
  if (e.species && schema.Species) out.Species = { select: { name: e.species.replace(/,/g, ' ') } };
  if (e.relations && schema.Relations) out.Relations = { relation: e.relations.map((id) => ({ id })) };
  return out;
}

export const journalRoutes = new Hono<AppEnv>()
  /** The campaign's entries, by name: what a re-run matches against. */
  .get('/campaigns/:id/journal', async (c) => {
    const campaignId = c.req.param('id');
    await requireCampaignDm(c, campaignId);
    const { results } = await new ContentClient(c.env.DB).databases.queryAll({
      database_id: 'journal_entries',
      filter: { property: 'Campaign', relation: { contains: campaignId } },
    });
    return c.json({ entries: results.map((p: any) => ({ id: p.id, name: titleOf(p), type: p.properties?.['Entry Type']?.select?.name ?? null })) });
  })

  .post('/campaigns/:id/journal', async (c) => {
    const campaignId = c.req.param('id');
    await requireCampaignDm(c, campaignId);
    const body = await c.req.json<{ entries?: JournalInput[] }>().catch(() => ({} as { entries?: JournalInput[] }));
    const entries = Array.isArray(body.entries) ? body.entries : [];
    if (!entries.length) throw new HttpError(400, 'entries is required');
    if (entries.length > MAX_ENTRIES) throw new HttpError(400, `At most ${MAX_ENTRIES} entries a call`);
    for (const e of entries) {
      if (typeof e?.name !== 'string' || !e.name.trim()) throw new HttpError(400, 'Every entry needs a name');
      if (!JOURNAL_TYPES.includes(e.type)) throw new HttpError(400, `${e.name}: type is one of ${JOURNAL_TYPES.join(', ')}`);
    }
    const store = new ContentClient(c.env.DB);
    try {
      const schema = (await store.databases.retrieve({ database_id: 'journal_entries' })).properties as Record<string, any>;
      const saved: { id: string; name: string; created: boolean }[] = [];
      // One at a time: each write may add a select option to the table's schema.
      for (const e of entries) {
        const props = properties(campaignId, e, schema);
        if (e.id) {
          const existing = await store.pages.retrieve({ page_id: e.id });
          const theirs = (existing.properties?.Campaign?.relation ?? []).some((r: any) => String(r.id).replace(/-/g, '') === campaignId.replace(/-/g, ''));
          if (!theirs) throw new HttpError(404, `${e.name}: that entry is not in this campaign's journal`);
          const page = await store.pages.update({ page_id: e.id, properties: props });
          saved.push({ id: page.id, name: titleOf(page), created: false });
        } else {
          const page = await store.pages.create({ parent: { database_id: 'journal_entries' }, properties: props });
          saved.push({ id: page.id, name: titleOf(page), created: true });
        }
      }
      return c.json({ entries: saved });
    } catch (err) {
      if (err instanceof NotionError) throw new HttpError(err.status === 404 ? 404 : 400, err.message);
      throw err;
    }
  });
