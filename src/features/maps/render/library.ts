/**
 * The model library: downloaded, normalised models (scripts/library) that stand on battle maps
 * as monsters, adventurers and props, loaded one at a time when something uses them. The index
 * (public/models/library/index.json) says what each model is for, its size in cells and its credit.
 * Creature models are sized for a one-cell space: a token scales them up by its cells.
 */
import { useEffect, useState } from 'react';
import { registerLibraryProps } from '../battle/libraryProps';

export const LIBRARY_URL = '/models/library/';
/** A placed prop's `data.model` starts with this when it comes from the library. */
export const LIBRARY_PREFIX = 'lib:';

export type LibraryKind = 'monster' | 'adventurer' | 'prop';

export interface LibraryModel {
  id: string;
  kind: LibraryKind;
  name: string;
  /** Props: the set it comes from (dungeon, graveyard, furniture, tavern, found). */
  group?: string;
  title?: string;
  /** Monsters: Tome bestiary ids. Adventurers: class or race terms. */
  for?: string[];
  /** How well each `for` entry fits: exact, close or loose. */
  fit?: string[];
  file: string;
  /** Width, height and depth in cells. */
  size: [number, number, number];
  tris: number;
  bytes: number;
  credit: { author: string; license: string; url: string };
  /** Props, for the scene dresser: what it is (camp, structure, container, furniture, light, hazard, nature, remains, decor). */
  cat?: string;
  /** Props: where it belongs, in (indoors), out (outdoors) or any. */
  where?: 'in' | 'out' | 'any';
  /** Props: whether it fills its squares so nobody can walk through. */
  solid?: boolean;
  /** Props: the cover it gives. */
  cover?: 'none' | 'half' | 'full';
  /** Props: squares it covers, width by depth, when unturned. */
  footprint?: [number, number];
  /** Building pieces: floor, wall, door, doorway, window, corner, roof, stairs or trim, and wood or stone. */
  part?: string;
  material?: 'wood' | 'stone';
}

const FIT_RANK: Record<string, number> = { exact: 0, close: 1, loose: 2 };

export class Library {
  readonly byId = new Map<string, LibraryModel>();
  private monsters = new Map<string, LibraryModel>();
  private adventurers = new Map<string, LibraryModel>();

  constructor(readonly models: LibraryModel[]) {
    const best = new Map<string, number>();
    for (const m of models) {
      this.byId.set(m.id, m);
      if (m.kind === 'prop') continue;
      const target = m.kind === 'monster' ? this.monsters : this.adventurers;
      m.for?.forEach((key, i) => {
        const rank = FIT_RANK[m.fit?.[i] ?? 'loose'] ?? 2;
        const slot = `${m.kind}:${key}`;
        if (rank < (best.get(slot) ?? 9)) {
          best.set(slot, rank);
          target.set(key, m);
        }
      });
    }
  }

  get(id: string): LibraryModel | undefined {
    return this.byId.get(id.startsWith(LIBRARY_PREFIX) ? id.slice(LIBRARY_PREFIX.length) : id);
  }

  /** The model for a bestiary monster, if one was found for it. */
  forMonster(notionId: string | null | undefined): LibraryModel | undefined {
    return notionId ? this.monsters.get(notionId) : undefined;
  }

  /** The model for an adventurer's class or race ("wizard", "tiefling"). */
  forAdventurer(term: string | null | undefined): LibraryModel | undefined {
    return term ? this.adventurers.get(term.toLowerCase()) : undefined;
  }

  props(): LibraryModel[] {
    return this.models.filter((m) => m.kind === 'prop');
  }
}

let loading: Promise<Library> | null = null;

/** The library's index, read once a tab; an empty library when it isn't there. */
export function loadLibrary(): Promise<Library> {
  loading ??= fetch(`${LIBRARY_URL}index.json`)
    .then((r) => (r.ok ? r.json() : { models: [] }))
    .catch(() => ({ models: [] }))
    .then((j: { models: LibraryModel[] }) => {
      const library = new Library(j.models);
      registerLibraryProps((model) => library.get(model));
      return library;
    });
  return loading;
}

export function useLibrary(): Library | null {
  const [library, setLibrary] = useState<Library | null>(null);
  useEffect(() => {
    let live = true;
    loadLibrary().then((l) => live && setLibrary(l));
    return () => {
      live = false;
    };
  }, []);
  return library;
}

export const libraryModelUrl = (m: LibraryModel) => `${LIBRARY_URL}${m.file}`;
export const isLibraryModel = (model: string) => model.startsWith(LIBRARY_PREFIX);
