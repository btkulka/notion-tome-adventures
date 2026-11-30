// What a quest draws from the campaign's own content (./quest.ts QuestLore): the
// country a contract can be set in, and who might offer one. Both come from the
// content store, and a missing table means an empty answer, never a made-up one.
import { ContentClient } from '../content/client';
import { titleOf } from '../content/write';
import { NotionError } from '../notion/client';
import type { QuestLore } from './quest';

/** The Environments table's row for "wherever": not a country a road can run through. */
const ANY_COUNTRY = 'Any';

/** Rows of a content table, or none when the table was never imported. */
async function rows(content: ContentClient, query: Record<string, unknown>): Promise<unknown[]> {
  try {
    return (await content.databases.queryAll(query)).results;
  } catch (err) {
    if (err instanceof NotionError && err.status === 404) return [];
    throw err;
  }
}

/** Every Environment a contract could be set in, by name. */
export async function environmentNames(db: D1Database): Promise<string[]> {
  const names = (await rows(new ContentClient(db), { database_id: 'environments' })).map(titleOf).filter((name) => name && name !== ANY_COUNTRY);
  return [...new Set(names)];
}

export function questLore(db: D1Database): QuestLore {
  return {
    /** The campaign's own choice of Environments (`/quest setup countries:`), or all of them. */
    countries: async (campaignId) => {
      const all = await environmentNames(db);
      const row = await db.prepare('SELECT countries FROM campaign_discord WHERE campaign_id = ?').bind(campaignId).first<{ countries: string | null }>();
      const chosen = row?.countries ? (JSON.parse(row.countries) as string[]) : null;
      return chosen ? all.filter((name) => chosen.includes(name)) : all;
    },
    /** The campaign's factions in the journal. */
    patrons: async (campaignId) => {
      const factions = await rows(new ContentClient(db), {
        database_id: 'journal_entries',
        filter: { and: [{ property: 'Entry Type', select: { equals: 'Faction' } }, { property: 'Campaign', relation: { contains: campaignId } }] },
      });
      return factions.map(titleOf).filter(Boolean);
    },
  };
}
