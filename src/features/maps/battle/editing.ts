/**
 * Editing a battle map: paving cells, and placing, moving and removing the
 * props that stand on it. Pure helpers; the editor wires them to its undo.
 */
import { kitEntry, kitModels, type KitEntry } from './kit';
import { hash2 } from '../gen/prng';
import type { PropObject, TerrainGrid, TilePoint } from '../types';

export type PaveMode = 'track' | 'cobble' | 'clear';

const PAVE_VALUE: Record<PaveMode, number> = { clear: 0, track: 1, cobble: 2 };

/** Paves (or unpaves) tiles. Returns how many changed. */
export function applyPaving(terrain: TerrainGrid, tiles: TilePoint[], mode: PaveMode): number {
  terrain.paving ??= new Uint8Array(terrain.width * terrain.height);
  const value = PAVE_VALUE[mode];
  let changed = 0;
  for (const [x, y] of tiles) {
    const i = y * terrain.width + x;
    if (terrain.paving[i] === value) continue;
    terrain.paving[i] = value;
    changed++;
  }
  return changed;
}

/** Kit groups the editor's palette offers, in the order shown. */
export const PALETTE: { group: string; label: string }[] = [
  { group: 'oak', label: 'Oak' },
  { group: 'fir', label: 'Fir' },
  { group: 'pine', label: 'Pine' },
  { group: 'snowfir', label: 'Snowy fir' },
  { group: 'palm', label: 'Palm' },
  { group: 'jungle', label: 'Jungle tree' },
  { group: 'cypress', label: 'Cypress' },
  { group: 'snag', label: 'Dead tree' },
  { group: 'thorn', label: 'Thorn tree' },
  { group: 'boulder', label: 'Boulder' },
  { group: 'mossrock', label: 'Mossy rock' },
  { group: 'crag', label: 'Crag' },
  { group: 'hoodoo', label: 'Hoodoo' },
  { group: 'icerock', label: 'Ice rock' },
  { group: 'shrub', label: 'Shrub' },
  { group: 'fern', label: 'Fern' },
  { group: 'reeds', label: 'Reeds' },
  { group: 'scrub', label: 'Scrub' },
  { group: 'stones-1', label: 'Standing stones' },
  { group: 'stones-2', label: 'Stone ring' },
  { group: 'ruin-colonnade', label: 'Colonnade' },
  { group: 'ruin-arch', label: 'Ruined arch' },
  { group: 'ruin-tower', label: 'Ruined tower' },
  { group: 'ruin-head', label: 'Fallen head' },
  { group: 'camp-1', label: 'Camp' },
  { group: 'monolith-1', label: 'Monolith' },
  { group: 'shrine-1', label: 'Shrine' },
  { group: 'waystone-1', label: 'Waystone' },
  { group: 'bones-1', label: 'Bones' },
];

/**
 * A new prop of a kit group at a tile's middle: a variant, turn and size picked
 * from the tile and a count, so it looks placed by hand but redoes the same.
 * Set pieces stand square to the grid.
 */
export function newProp(group: string, tile: TilePoint, mapId: string, salt: number): Omit<PropObject, 'id'> {
  // A library model (render/library.ts) stands square to the grid at its own size.
  if (group.startsWith('lib:')) {
    return { mapId, type: 'prop', x: tile[0] + 0.5, y: tile[1] + 0.5, z: 0, rot: 0, hidden: false, data: { model: group, scale: 1 } };
  }
  const entry: KitEntry = kitEntry(group);
  const models = kitModels(entry);
  const r = (k: number) => hash2(tile[0], tile[1], salt * 31 + k);
  const [lo, hi] = entry.scale;
  return {
    mapId,
    type: 'prop',
    x: tile[0] + 0.5,
    y: tile[1] + 0.5,
    z: 0,
    rot: entry.kind === 'piece' ? Math.floor(r(1) * 4) * (Math.PI / 2) : r(1) * Math.PI * 2,
    hidden: false,
    data: { model: models[Math.floor(r(2) * models.length)], scale: lo + (hi - lo) * (entry.kind === 'rock' ? r(3) ** 2 : r(3)) },
  };
}

/** Props standing on a tile (their middle inside it). */
export const propsAt = (props: PropObject[], [x, y]: TilePoint) => props.filter((p) => Math.floor(p.x) === x && Math.floor(p.y) === y);
