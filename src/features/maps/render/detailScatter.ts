/**
 * What lies on a battle map's ground between the props: tufts of grass by
 * biome, pebbles, and rubble on paving. Too small to matter to the rules,
 * there so the ground reads at 5 ft a square. Seeded by the cell, so every
 * client scatters the same, and kept off water and anything too steep to
 * stand on. Pure; GroundDetail.tsx draws it.
 */
import { hash2 } from '@btkulka/map-engine/core';
import { Biome, isWater } from '../terrain/biomes';
import type { TerrainGrid } from '../types';
import { groundHeight } from './geometry';
import { groundNormal, surfaceOf } from './surface';

export type DetailKind = 'tuft' | 'pebble';

export interface DetailSet {
  kind: DetailKind;
  /** x, y, z per instance (world). */
  at: Float32Array;
  /** Turn (radians) and size per instance. */
  turn: Float32Array;
  size: Float32Array;
  /** Colour per instance, linear-ish 0..1 RGB. */
  color: Float32Array;
  /** The cell each instance stands on, for the fog. */
  tile: Uint32Array;
  count: number;
}

type RGB = [number, number, number];

/** Tufts a cell grows (at full density), and their colour from dark to light. */
const TUFTS: Partial<Record<number, { n: number; dark: RGB; light: RGB }>> = {
  [Biome.Grassland]: { n: 7, dark: [0.29, 0.4, 0.15], light: [0.55, 0.66, 0.3] },
  [Biome.Forest]: { n: 4, dark: [0.2, 0.3, 0.12], light: [0.38, 0.5, 0.2] },
  [Biome.Jungle]: { n: 6, dark: [0.16, 0.32, 0.1], light: [0.35, 0.55, 0.18] },
  [Biome.Taiga]: { n: 3, dark: [0.24, 0.3, 0.2], light: [0.42, 0.48, 0.32] },
  [Biome.Swamp]: { n: 6, dark: [0.26, 0.3, 0.14], light: [0.46, 0.48, 0.24] },
  [Biome.Hills]: { n: 5, dark: [0.38, 0.42, 0.18], light: [0.62, 0.62, 0.32] },
  [Biome.Beach]: { n: 1, dark: [0.5, 0.48, 0.28], light: [0.72, 0.68, 0.42] },
  [Biome.Desert]: { n: 0.6, dark: [0.5, 0.44, 0.26], light: [0.7, 0.62, 0.38] },
  [Biome.Mountain]: { n: 1, dark: [0.3, 0.34, 0.2], light: [0.48, 0.5, 0.32] },
};

/** Pebbles a cell holds, by biome; paving adds its own. */
const PEBBLES: Partial<Record<number, number>> = {
  [Biome.Grassland]: 0.8,
  [Biome.Forest]: 1,
  [Biome.Taiga]: 1.5,
  [Biome.Hills]: 2,
  [Biome.Mountain]: 4,
  [Biome.Desert]: 2.5,
  [Biome.Beach]: 1.5,
  [Biome.Snow]: 1,
  [Biome.Swamp]: 0.3,
  [Biome.Jungle]: 0.5,
};

const STONE: RGB = [0.46, 0.44, 0.41];
const EARTH_STONE: RGB = [0.5, 0.42, 0.33];

/** Too steep to hold grass or a loose stone: the ground's rock shows there. */
const STEEP = 0.82;

/** The ground's detail for a battle map; `density` 1 at High quality, about half at Standard. */
export function groundDetail(terrain: TerrainGrid, density = 1): DetailSet[] {
  if (!terrain.local) return [];
  const { width: W, height: H, biomes } = terrain;
  const s = surfaceOf(terrain);
  const sets: Record<DetailKind, { at: number[]; turn: number[]; size: number[]; color: number[]; tile: number[] }> = {
    tuft: { at: [], turn: [], size: [], color: [], tile: [] },
    pebble: { at: [], turn: [], size: [], color: [], tile: [] },
  };
  const push = (kind: DetailKind, x: number, y: number, turn: number, size: number, c: RGB, tile: number) => {
    const set = sets[kind];
    set.at.push(x, groundHeight(terrain, x, y), y);
    set.turn.push(turn);
    set.size.push(size);
    set.color.push(c[0], c[1], c[2]);
    set.tile.push(tile);
  };
  /** How many of something a cell gets: the whole part always, the fraction by chance. */
  const howMany = (n: number, r: number) => Math.floor(n) + (r < n % 1 ? 1 : 0);

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const biome = biomes[i];
      if (isWater(biome)) continue;
      const paving = terrain.paving?.[i] ?? 0;
      const r = (k: number) => hash2(x, y, 0x9e37 + k);
      // Thicker in some places than others, so the grass grows in drifts rather than evenly.
      const drift = 0.55 + 0.9 * hash2(Math.floor(x / 3), Math.floor(y / 3), 0x51);

      const grow = TUFTS[biome];
      const tufts = grow ? howMany(grow.n * drift * density * (paving === 2 ? 0.1 : paving === 1 ? 0.25 : 1), r(0)) : 0;
      for (let k = 0; k < tufts; k++) {
        const fx = x + 0.05 + 0.9 * r(10 + k * 4);
        const fy = y + 0.05 + 0.9 * r(11 + k * 4);
        if (groundNormal(s, fx, fy)[1] < STEEP) continue;
        const t = r(12 + k * 4);
        const c: RGB = [0, 1, 2].map((j) => grow!.dark[j] + (grow!.light[j] - grow!.dark[j]) * (0.25 + 0.75 * t)) as RGB;
        push('tuft', fx, fy, r(13 + k * 4) * Math.PI * 2, 0.7 + 0.6 * t, c, i);
      }

      const pebbles = howMany(((PEBBLES[biome] ?? 0.5) + (paving === 2 ? 3 : paving === 1 ? 1.5 : 0)) * density, r(1));
      for (let k = 0; k < pebbles; k++) {
        const fx = x + 0.05 + 0.9 * r(60 + k * 4);
        const fy = y + 0.05 + 0.9 * r(61 + k * 4);
        if (groundNormal(s, fx, fy)[1] < STEEP) continue;
        const t = r(62 + k * 4);
        const base = paving === 1 || biome === Biome.Desert ? EARTH_STONE : STONE;
        const c: RGB = base.map((v) => v * (0.75 + 0.5 * t)) as RGB;
        push('pebble', fx, fy, r(63 + k * 4) * Math.PI * 2, 0.6 + 0.9 * t * t, c, i);
      }
    }
  }
  return (Object.keys(sets) as DetailKind[]).map((kind) => {
    const set = sets[kind];
    return {
      kind,
      at: Float32Array.from(set.at),
      turn: Float32Array.from(set.turn),
      size: Float32Array.from(set.size),
      color: Float32Array.from(set.color),
      tile: Uint32Array.from(set.tile),
      count: set.tile.length,
    };
  });
}
