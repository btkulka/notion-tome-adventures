/**
 * What stands on a battle map: the region map's models (render/catalog.ts)
 * scaled up to 5 ft cells. One table for the generator's scatter and the
 * editor's palette, so a model is only ever sized in one place.
 */
import { Biome, type BiomeId } from '../terrain/biomes';
import { MODEL_NAMES, variantsOf, type ModelName } from '../render/catalog';

/** Trees and rocks need room and give cover; growth is underfoot; pieces are the set pieces a site is built around. */
export type KitKind = 'tree' | 'rock' | 'growth' | 'piece';

export interface KitEntry {
  /** A catalog group ('oak' is oak-1, oak-2, …), or one model's own name for a set piece. */
  group: string;
  kind: KitKind;
  /** Times the model's region-map size: a placed prop is scaled within this range. */
  scale: [number, number];
  /** Cells it keeps between its middle and the next thing that needs room. */
  room: number;
}

/**
 * Scales come from the models' own sizes (a region oak is 0.44 of a tile
 * across and 0.5 tall): at these an oak's crown spreads over about three cells
 * and a boulder fills one. Trees stay at the low end of true size, since at the
 * map's fixed angle a tall crown hides the cells behind it.
 */
export const KIT: KitEntry[] = [
  { group: 'oak', kind: 'tree', scale: [5.5, 7], room: 1.6 },
  { group: 'fir', kind: 'tree', scale: [6, 7.5], room: 1.4 },
  { group: 'snowfir', kind: 'tree', scale: [6, 7.5], room: 1.4 },
  { group: 'pine', kind: 'tree', scale: [5.5, 7], room: 1.5 },
  { group: 'jungle', kind: 'tree', scale: [5.5, 7], room: 1.6 },
  { group: 'palm', kind: 'tree', scale: [5.5, 7], room: 1.3 },
  { group: 'cypress', kind: 'tree', scale: [5.5, 7], room: 1.5 },
  { group: 'snag', kind: 'tree', scale: [6, 7.5], room: 1 },
  { group: 'thorn', kind: 'tree', scale: [4.5, 5.5], room: 1.2 },
  { group: 'boulder', kind: 'rock', scale: [4.5, 9], room: 1 },
  { group: 'mossrock', kind: 'rock', scale: [4.5, 9], room: 1 },
  { group: 'crag', kind: 'rock', scale: [4.5, 6], room: 1.1 },
  { group: 'hoodoo', kind: 'rock', scale: [4.5, 6], room: 1.1 },
  { group: 'searock', kind: 'rock', scale: [4.5, 6], room: 1.1 },
  { group: 'icerock', kind: 'rock', scale: [4.5, 6], room: 1.1 },
  { group: 'shrub', kind: 'growth', scale: [4, 5], room: 0 },
  { group: 'scrub', kind: 'growth', scale: [4, 5], room: 0 },
  { group: 'fern', kind: 'growth', scale: [4, 5], room: 0 },
  { group: 'reeds', kind: 'growth', scale: [4, 5], room: 0 },
  { group: 'stones-1', kind: 'piece', scale: [6, 7], room: 3.5 },
  { group: 'stones-2', kind: 'piece', scale: [6, 7], room: 3.5 },
  { group: 'ruin-colonnade', kind: 'piece', scale: [6, 7], room: 3.5 },
  { group: 'ruin-arch', kind: 'piece', scale: [6, 7], room: 3.5 },
  { group: 'ruin-head', kind: 'piece', scale: [6, 7], room: 3 },
  { group: 'ruin-tower', kind: 'piece', scale: [8, 9], room: 3 },
  { group: 'camp-1', kind: 'piece', scale: [6, 6], room: 3 },
  { group: 'monolith-1', kind: 'piece', scale: [4, 4.5], room: 1.5 },
  { group: 'shrine-1', kind: 'piece', scale: [5, 5], room: 1.5 },
  { group: 'waystone-1', kind: 'piece', scale: [6, 6], room: 1 },
  { group: 'bones-1', kind: 'piece', scale: [5, 5], room: 3 },
];

const byGroup = new Map(KIT.map((entry) => [entry.group, entry]));

export function kitEntry(group: string): KitEntry {
  const entry = byGroup.get(group);
  if (!entry) throw new Error(`Nothing in the battle kit called '${group}'`);
  return entry;
}

/** The models a kit entry may stand as. */
export function kitModels(entry: KitEntry): ModelName[] {
  return (MODEL_NAMES as readonly string[]).includes(entry.group) ? [entry.group as ModelName] : variantsOf(entry.group);
}

/** The kit entry a placed model belongs to, or undefined for a model the kit doesn't use. */
export function kitOf(model: string): KitEntry | undefined {
  return byGroup.get(model) ?? byGroup.get(model.slice(0, model.lastIndexOf('-')));
}

/**
 * What grows and lies on each biome's ground: how many of each stand on a
 * hundred cells (50 ft square) of it at middling density.
 */
export const BATTLE_SCATTER: Partial<Record<BiomeId, { group: string; per100: number }[]>> = {
  [Biome.Grassland]: [{ group: 'oak', per100: 0.7 }, { group: 'boulder', per100: 0.6 }, { group: 'shrub', per100: 3 }],
  [Biome.Forest]: [
    { group: 'oak', per100: 4 }, { group: 'fir', per100: 0.8 }, { group: 'mossrock', per100: 0.7 },
    { group: 'fern', per100: 4 }, { group: 'shrub', per100: 2 },
  ],
  [Biome.Taiga]: [{ group: 'fir', per100: 4.5 }, { group: 'snag', per100: 0.3 }, { group: 'mossrock', per100: 0.9 }, { group: 'shrub', per100: 1.2 }],
  [Biome.Jungle]: [{ group: 'jungle', per100: 3 }, { group: 'palm', per100: 1.5 }, { group: 'mossrock', per100: 0.4 }, { group: 'fern', per100: 6 }],
  [Biome.Swamp]: [{ group: 'cypress', per100: 2 }, { group: 'snag', per100: 1 }, { group: 'reeds', per100: 6 }],
  [Biome.Desert]: [{ group: 'thorn', per100: 0.5 }, { group: 'hoodoo', per100: 0.5 }, { group: 'boulder', per100: 0.5 }, { group: 'scrub', per100: 2 }],
  [Biome.Beach]: [{ group: 'searock', per100: 0.9 }, { group: 'palm', per100: 0.4 }, { group: 'scrub', per100: 0.6 }],
  [Biome.Hills]: [{ group: 'boulder', per100: 1.6 }, { group: 'crag', per100: 0.3 }, { group: 'oak', per100: 0.5 }, { group: 'shrub', per100: 2 }],
  [Biome.Mountain]: [{ group: 'crag', per100: 1.5 }, { group: 'boulder', per100: 1.5 }, { group: 'pine', per100: 0.8 }],
  [Biome.Snow]: [{ group: 'snowfir', per100: 1.5 }, { group: 'icerock', per100: 1.2 }],
};
