export const JOURNAL_TYPES = ['NPC', 'Location', 'Faction', 'Character', 'Ship', 'Document'] as const;

export interface Entry {
  id: string;
  name: string;
  type: string;
  summary: string;
  playerText: string;
  species: string;
  relations: string[];
}

export interface DmEntry extends Entry {
  notes: string;
  hidden: boolean;
}

// Project an entire campaign before resolving a single entry so references
// cannot disclose the ids of hidden, deleted or unrelated entries.
export function journalView(entries: DmEntry[], dm: boolean): Entry[] {
  const visible = entries.filter(e => dm || e.hidden === false);
  const ids = new Set(visible.map(e => e.id));
  return visible.map(({ id, name, type, summary, playerText, species, relations, notes, hidden }) => ({
    id, name, type, summary, playerText, species,
    relations: relations.filter(ref => ids.has(ref)),
    ...(dm ? { notes, hidden } : {}),
  }));
}
