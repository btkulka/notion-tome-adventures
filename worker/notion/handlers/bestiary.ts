// The whole bestiary for browsing: every monster flat, with its challenge rating,
// XP, type and environments by name (the content store keeps them as relations),
// size and picture. The entity browser searches and filters it in the page.
import { ContentClient } from '../../content/client';
import type { Env } from '../../env';
import {
  extractChallengeRating,
  extractCreature,
  extractCreatureType,
  extractEnvironment,
  isValidChallengeRating,
  isValidCreature,
  isValidCreatureType,
  isValidEnvironment,
  resolveRelations,
} from '../extractors';

export interface BestiaryEntry {
  id: string;
  name: string;
  cr: string | null;
  xp: number | null;
  type: string | null;
  size: string | null;
  alignment: string | null;
  environments: string[];
  imageUrl: string | null;
}

export default async function handler(_req: Request, env: Env): Promise<Response> {
  const store = new ContentClient(env.DB);
  const { results } = await store.databases.queryAll({ database_id: 'monsters' });
  const creatures = results.map((page) => extractCreature(page)).filter(isValidCreature);

  const ids = (pick: (c: (typeof creatures)[number]) => (string | undefined)[]) => [...new Set(creatures.flatMap(pick).filter((id): id is string => !!id))];
  const [crPages, typePages, envPages] = await Promise.all([
    resolveRelations(store, ids((c) => [c.crRelation])),
    resolveRelations(store, ids((c) => [c.typeRelation])),
    resolveRelations(store, ids((c) => c.environmentRelations ?? [])),
  ]);
  const crs = new Map<string, { cr_value: string; xp: number }>();
  for (const page of crPages) {
    const cr = extractChallengeRating(page);
    if (isValidChallengeRating(cr)) crs.set(page.id, cr as { cr_value: string; xp: number });
  }
  const types = new Map<string, string>();
  for (const page of typePages) {
    const type = extractCreatureType(page);
    if (isValidCreatureType(type)) types.set(page.id, type.name);
  }
  const envs = new Map<string, string>();
  for (const page of envPages) {
    const e = extractEnvironment(page);
    if (isValidEnvironment(e)) envs.set(page.id, e.name);
  }

  const monsters: BestiaryEntry[] = creatures
    .map((c) => {
      const cr = c.crRelation ? crs.get(c.crRelation) : undefined;
      const loose = c as unknown as { imageUrl?: string; imageUrls?: string[]; alignment?: string; size?: string };
      return {
        id: c.id,
        name: c.name,
        cr: cr?.cr_value ?? null,
        xp: cr?.xp ?? null,
        type: c.typeRelation ? types.get(c.typeRelation) ?? null : null,
        size: loose.size ?? null,
        alignment: loose.alignment ?? null,
        environments: (c.environmentRelations ?? []).map((id) => envs.get(id)).filter((n): n is string => !!n),
        imageUrl: loose.imageUrl ?? loose.imageUrls?.[0] ?? null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  return new Response(JSON.stringify({ monsters }), { headers: { 'Content-Type': 'application/json' } });
}
