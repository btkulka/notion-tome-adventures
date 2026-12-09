// Pure terrain edits used by the editor's brushes. Each returns the tiles it
// changed so callers can skip no-op saves.
import { BATTLE_MAX_STEP, BATTLE_MIN_STEP, ELEVATION_PER_STEP, MAX_STEP, SEA_STEP } from './constants';
import { Biome, isWater, type BiomeId } from './terrain/biomes';
import { ensureElevation, setElevation } from './terrain/elevation';
import type { TerrainGrid, TilePoint } from './types';

export type HeightMode = 'raise' | 'lower' | 'smooth' | 'flatten';

/** Tiles within a square brush of `size` (1 = single tile) centred on `at`. */
export function brushTiles(terrain: TerrainGrid, [cx, cy]: TilePoint, size: number): TilePoint[] {
  const out: TilePoint[] = [];
  const r = size - 1;
  for (let y = cy - r; y <= cy + r; y++) {
    for (let x = cx - r; x <= cx + r; x++) {
      if (x < 0 || y < 0 || x >= terrain.width || y >= terrain.height) continue;
      if (Math.hypot(x - cx, y - cy) <= r + 0.5) out.push([x, y]);
    }
  }
  return out;
}

export function applyHeight(terrain: TerrainGrid, tiles: TilePoint[], mode: HeightMode, flattenTo?: number): number {
  const { width: W, heights, biomes } = terrain;
  const fine = ensureElevation(terrain);
  // Smoothing averages the ground as it was, not as this pass leaves it.
  const before = mode === 'smooth' ? fine.slice() : fine;
  // A battle map keeps to its own range of steps.
  const [lo, hi] = terrain.local ? [BATTLE_MIN_STEP, BATTLE_MAX_STEP] : [SEA_STEP + 1, MAX_STEP];
  let changed = 0;
  for (const [x, y] of tiles) {
    const i = y * W + x;
    if (isWater(biomes[i])) continue;
    let next = fine[i];
    if (mode === 'raise' || mode === 'lower') {
      // A whole step, keeping the ground's fine shape; nothing at the shore or the top.
      const step = Math.max(lo, Math.min(hi, heights[i] + (mode === 'raise' ? 1 : -1)));
      if (step === heights[i]) continue;
      next += (step - heights[i]) * ELEVATION_PER_STEP;
    } else if (mode === 'flatten' && flattenTo !== undefined) next = flattenTo * ELEVATION_PER_STEP;
    else if (mode === 'smooth') {
      let sum = 0;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= terrain.height) continue;
          sum += before[ny * W + nx];
          n++;
        }
      }
      next = sum / n;
    }
    if (terrain.local) next = Math.max((lo - 0.49) * ELEVATION_PER_STEP, Math.min((hi + 0.49) * ELEVATION_PER_STEP, next));
    const was = [heights[i], fine[i]];
    setElevation(terrain, i, next);
    if (heights[i] !== was[0] || fine[i] !== was[1]) changed++;
  }
  return changed;
}

/**
 * Paints a biome. Turning land to water sinks it; turning water to land raises it to the shore.
 * A battle map has no sea: any water painted there is a pool or stream a step below its ground,
 * and land painted over water rises a step, all within the battle range.
 */
export function applyBiome(terrain: TerrainGrid, tiles: TilePoint[], paint: BiomeId): number {
  const { width: W, heights, biomes } = terrain;
  const biome = terrain.local && isWater(paint) ? Biome.Lake : paint;
  let changed = 0;
  for (const [x, y] of tiles) {
    const i = y * W + x;
    if (biomes[i] === biome) continue;
    const wasWater = isWater(biomes[i]);
    biomes[i] = biome;
    if (terrain.local) {
      if (isWater(biome) && !wasWater) heights[i] = Math.max(BATTLE_MIN_STEP, heights[i] - 1);
      else if (wasWater && !isWater(biome)) heights[i] = Math.min(BATTLE_MAX_STEP, heights[i] + 1);
    } else if (biome === Biome.Ocean || biome === Biome.Shallows) heights[i] = SEA_STEP;
    else if (biome === Biome.Lake) heights[i] = Math.max(SEA_STEP, heights[i] - 1);
    else if (wasWater) heights[i] = SEA_STEP + 1;
    if (terrain.elevation && (wasWater || isWater(biome))) terrain.elevation[i] = heights[i] * ELEVATION_PER_STEP;
    changed++;
  }
  return changed;
}

/** Fills the gap between two tiles with king-move steps, so clicks can skip tiles. */
export function stepsBetween([ax, ay]: TilePoint, [bx, by]: TilePoint): TilePoint[] {
  const out: TilePoint[] = [];
  let x = ax;
  let y = ay;
  while (x !== bx || y !== by) {
    x += Math.sign(bx - x);
    y += Math.sign(by - y);
    out.push([x, y]);
  }
  return out;
}
