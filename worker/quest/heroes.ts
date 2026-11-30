// Where a quest gets a hero's sheet (./quest.ts QuestHeroes): D&D Beyond, read
// the way the Characters page reads it. A sheet that can't be read comes back as
// the reason, in words the player can act on.
import { HttpError } from '../access';
import { fetchDdbSheet } from '../api/characters';
import type { Env } from '../env';
import type { QuestHeroes } from './quest';

export function questHeroes(env: Env): QuestHeroes {
  const base = env.DDB_API_BASE?.replace(/\/+$/, '');
  const serviceUrl = base ? (id: string) => `${base}/character/v5/character/${id}` : undefined;
  return {
    sheet: async (ddbId) => {
      try {
        return await fetchDdbSheet(ddbId, serviceUrl);
      } catch (err) {
        // Private, missing, or D&D Beyond not answering: all for the player to hear.
        if (err instanceof HttpError) return { problem: err.message };
        throw err;
      }
    },
  };
}
