/**
 * Where the world map's props would grow, by the map engine's ecology rules
 * (`@btkulka/map-engine/place`, ported from Starfall): reeds on banks facing
 * the water, deadwood along forest edges, boulders on slopes, scree on the
 * broken ground at a mountain's foot. render/props.ts places these alongside
 * its own biome scatter (trees and undergrowth stay Tome's).
 *
 * The adapter (Tome's terrain as the engine's `PlaceView`):
 *  - ground: each biome's key; water: water biomes and river tiles; road: road tiles;
 *  - level: the tile's whole step; fine: the ground as drawn at the tile's middle
 *    (render/surface.ts, in steps), so slopes are the hillsides you see rather than
 *    the terraces of the stored steps;
 *  - wood: forest, taiga, jungle; rock: mountain;
 *  - reserved: tiles that pins, settlement sprawl and landmarks stand on; nature
 *    also thins within a tile or two of a settlement (the engine's village field).
 *
 * Tome has no log or scree models yet, so `log` stands as a small snag and
 * `scree` as a small crag (KIND_MODELS). Derived, never stored: the same terrain,
 * pins and roads give the same props on every client, and saved maps re-dress.
 */
import {
  all, contextReader, nearWater, not, onGround, onSlope, placeProps as placeEngineProps,
  type PlaceOptions, type PlaceTile, type PlaceView, type PropInstance, type PropKinds, type Rule,
} from '@btkulka/map-engine/place';
import { BIOMES, isWater, type BiomeId } from '../terrain/biomes';
import type { TerrainGrid } from '../types';
import { groundLevel, surfaceOf } from './surface';

/** Which model group each ecology kind stands as (render/catalog.ts). */
export const KIND_MODELS = {
  reeds: 'reeds',
  log: 'snag',
  boulder: 'boulder',
  mossrock: 'mossrock',
  icerock: 'icerock',
  scree: 'crag',
} as const;

export type EcologyKind = keyof typeof KIND_MODELS;

/** Kinds that are stone: they may lie on ground too steep for anything to grow. */
export const STONE_KINDS: ReadonlySet<string> = new Set<EcologyKind>(['boulder', 'mossrock', 'icerock', 'scree']);

/** Slopes, in steps of drawn ground between neighbouring tile middles (open ground's 90th percentile is about 1.25). */
export const SLOPE = 1.25;
const WOOD_SLOPE = 1.1;
const SNOW_SLOPE = 2.1;

const wood = (t: PlaceTile) => t.ground === 'forest' || t.ground === 'taiga' || t.ground === 'jungle';
const rock = (t: PlaceTile) => t.ground === 'mountain';

/** Reeds want fresh water: a lake, a river or the shallows, never the open sea. */
const freshBank: Rule = (c, at) => c.waterSides.some(([dx, dy]) => at(c.x + dx, c.y + dy).tile.ground !== 'ocean');
const reedGround = onGround('grassland', 'forest', 'taiga', 'jungle', 'swamp', 'hills');
/** A forest's edge: wood with open ground beside it, or open ground hard against the wood. */
export const forestEdge: Rule = (c) => (c.wood ? c.woodN <= 5 : c.woodN >= 3);
/** Ground broken by a mountain's foot: not rock itself, but rock on two or more sides. */
const brokenGround: Rule = (c) => !c.rock && c.rockN >= 2;
const openSlope = all(onSlope(SLOPE), onGround('grassland', 'hills', 'beach'));

/** Tome's kinds. Sizes are the scale on Tome's models (a boulder is about 0.2 tiles across at 1); radii are fractions of it. */
export const ECOLOGY_KINDS: PropKinds = {
  reeds: { size: 1.15, radius: 0.07, where: all(reedGround, nearWater, freshBank), bank: true, faceWater: 0.8 },
  log: { size: 0.8, radius: 0.14, where: all(forestEdge, not(nearWater)), alongEdge: true },
  boulder: { size: 1.35, radius: 0.12, where: openSlope, tilt: 0.25 },
  mossrock: { size: 1.2, radius: 0.13, where: all(onSlope(WOOD_SLOPE), (c) => c.wood), tilt: 0.2 },
  icerock: { size: 1.2, radius: 0.13, where: all(onSlope(SNOW_SLOPE), onGround('snow')), tilt: 0.2 },
  scree: { size: 0.6, radius: 0.2, where: brokenGround },
};

/** Where clusters grow (the first context that holds) and how likely a candidate becomes one. */
const CLUSTERS: NonNullable<PlaceOptions['clusters']> = {
  // One candidate per 2 × 2 tiles: Tome's tiles are a quarter mile and its props small.
  cell: 2,
  regionCell: 9,
  contexts: [
    { id: 'bank', when: all(reedGround, nearWater, freshBank) },
    { id: 'edge', when: all(forestEdge, not(nearWater)) },
    { id: 'broken', when: brokenGround },
    { id: 'woodslope', when: ECOLOGY_KINDS.mossrock.where! },
    { id: 'snowslope', when: ECOLOGY_KINDS.icerock.where! },
    { id: 'slope', when: openSlope },
  ],
  dressing: {
    bank: { chance: 0.55, mixes: [{ kinds: ['reeds'], counts: [3, 4, 5, 6], spread: 1 }] },
    edge: { chance: 0.35, mixes: [{ kinds: ['log'], counts: [1, 1, 2], spread: 0.6 }] },
    broken: { chance: 0.5, mixes: [{ kinds: ['scree', 'boulder'], counts: [2, 3, 4], spread: 0.9 }] },
    woodslope: { chance: 0.35, mixes: [{ kinds: ['mossrock'], counts: [1, 2], spread: 0.7 }] },
    snowslope: { chance: 0.4, mixes: [{ kinds: ['icerock'], counts: [1, 2, 3], spread: 0.8 }] },
    slope: { chance: 0.55, mixes: [{ kinds: ['boulder'], counts: [1, 2, 3], spread: 0.8 }] },
  },
};

export interface EcologyInputs {
  roads?: Uint8Array;
  rivers?: Uint8Array;
  /** Tiles nothing grows on (pins, sprawl, landmarks), as tile indices. */
  reserved?: Iterable<number>;
  /** Settlement tiles: nature thins out round them. */
  settlements?: Iterable<number>;
}

/** Tome's terrain as the engine's view. Tiles past the edge answer as the nearest edge tile. */
export function ecologyView(terrain: TerrainGrid, seed: number, inputs: Pick<EcologyInputs, 'roads' | 'rivers'> = {}): PlaceView {
  const { width: W, height: H, biomes, heights } = terrain;
  const surface = surfaceOf(terrain);
  const fine = new Float32Array(W * H).fill(Number.NaN);
  const { roads, rivers } = inputs;
  return {
    bounds: { x0: 0, y0: 0, x1: W - 1, y1: H - 1 },
    seed,
    tile(x, y) {
      const cx = x < 0 ? 0 : x >= W ? W - 1 : x;
      const cy = y < 0 ? 0 : y >= H ? H - 1 : y;
      const i = cy * W + cx;
      if (Number.isNaN(fine[i])) fine[i] = groundLevel(surface, cx + 0.5, cy + 0.5);
      const biome = biomes[i] as BiomeId;
      return {
        ground: BIOMES[biome]?.key ?? 'grassland',
        level: heights[i],
        fine: fine[i],
        water: isWater(biome) || !!rivers?.[i],
        road: !!roads?.[i],
      };
    },
  };
}

const keysOf = (tiles: Iterable<number> | undefined, W: number) => [...(tiles ?? [])].map((i) => `${i % W},${Math.floor(i / W)}`);

/** The engine's options for Tome (exported for tests that read the same contexts). */
export function ecologyOptions(terrain: TerrainGrid, inputs: EcologyInputs = {}): PlaceOptions {
  const W = terrain.width;
  const settlements = [...(inputs.settlements ?? [])].map((i) => ({ x: i % W, y: Math.floor(i / W), w: 1, h: 1 }));
  return {
    salt: 7300,
    wood,
    rock,
    reserved: keysOf(inputs.reserved, W),
    // Nature keeps a tile clear round a settlement and thins a tile further out.
    village: { footprints: settlements, radius: 2 },
    tileCap: 6,
    clusters: CLUSTERS,
  };
}

/** Every ecology prop on the map, in tile space (tile (tx, ty) spans tx ± 0.5), deterministic for the seed. */
export function placeEcology(terrain: TerrainGrid, seed: number, inputs: EcologyInputs = {}): PropInstance[] {
  return placeEngineProps(ecologyView(terrain, seed, inputs), ECOLOGY_KINDS, ecologyOptions(terrain, inputs));
}

/** The engine's tile contexts over the same view and options (for tests and tools). */
export function ecologyContexts(terrain: TerrainGrid, seed: number, inputs: EcologyInputs = {}) {
  const opts = ecologyOptions(terrain, inputs);
  return contextReader(ecologyView(terrain, seed, inputs), { wood, rock, reserved: new Set(opts.reserved) });
}
