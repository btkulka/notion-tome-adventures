// What the entity browser deals in: the bestiary as one list, and what a card dragged onto the map carries.
import { callEdgeFunction } from '@/lib/api';

/** A monster as the bestiary call gives it (worker/notion/handlers/bestiary.ts). */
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

/** What a dragged card carries, as JSON under ENTITY_DRAG_TYPE. */
export type EntityDrop = { kind: 'prop'; group: string } | { kind: 'monster'; monster: BestiaryEntry; count: number };

export const ENTITY_DRAG_TYPE = 'application/x-tome-entity';

export function readEntityDrop(e: { dataTransfer: DataTransfer | null }): EntityDrop | null {
  try {
    const raw = e.dataTransfer?.getData(ENTITY_DRAG_TYPE);
    return raw ? (JSON.parse(raw) as EntityDrop) : null;
  } catch {
    return null;
  }
}

let bestiary: Promise<BestiaryEntry[]> | null = null;
/** The bestiary, read once a tab. */
export function loadBestiary(): Promise<BestiaryEntry[]> {
  bestiary ??= callEdgeFunction('bestiary').then((r: { monsters: BestiaryEntry[] }) => r.monsters);
  bestiary.catch(() => (bestiary = null));
  return bestiary;
}
