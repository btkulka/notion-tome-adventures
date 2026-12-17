/**
 * How a road climbs between two neighbouring region tiles. The ground is drawn
 * as one smooth surface through each tile's fine elevation (render/surface.ts),
 * so a whole step between neighbours is usually a gentle slope the road just
 * walks up. Only where the fine elevation jumps steeply (a terrace, a mountain
 * shoulder) does a one-step climb take a flight of stone stairs.
 *
 * Shared by the road network (gen/roadNetwork.ts, the engine's `canStep`) and
 * the renderer (render/channels.ts), so the stairs drawn are the stairs laid.
 */
import { ELEVATION_PER_STEP } from '../constants';
import { isWater } from './biomes';
import { levelOf } from './elevation';
import type { TerrainGrid } from '../types';

/**
 * Steepest rise (in steps of fine elevation) a road walks up between two
 * neighbouring tiles without stairs: about 17° at the region's scale
 * (0.3 world units of rise over a 1-unit tile). Generation caps land at one
 * step between neighbours (two in the mountains), so stairs land only on the
 * steepest flanks.
 */
export const ROAD_RAMP_STEPS = 0.75;

export type RoadClimb = 'walk' | 'stairs' | 'none';

/** How a road gets from land tile index `a` to its cardinal neighbour `b`. */
export function roadClimb(terrain: TerrainGrid, a: number, b: number): RoadClimb {
  const dz = Math.abs(terrain.heights[b] - terrain.heights[a]);
  if (dz === 0) return 'walk';
  if (dz > 1) return 'none';
  // Drawn from whole steps alone (no fine layer), a one-step rise is a slope (terrain/slopes.ts).
  if (!terrain.elevation) return 'walk';
  const fine = Math.abs(levelOf(terrain, b) - levelOf(terrain, a));
  return fine <= ROAD_RAMP_STEPS ? 'walk' : 'stairs';
}

/** Whether the step from tile (ax, ay) to (bx, by) is a flight of stairs: cardinal neighbours, both land, a steep one-step climb. */
export function isStairStep(terrain: TerrainGrid, ax: number, ay: number, bx: number, by: number): boolean {
  if (Math.abs(ax - bx) + Math.abs(ay - by) !== 1) return false;
  const { width: W, height: H } = terrain;
  if (ax < 0 || ay < 0 || bx < 0 || by < 0 || ax >= W || bx >= W || ay >= H || by >= H) return false;
  const a = ay * W + ax;
  const b = by * W + bx;
  if (isWater(terrain.biomes[a]) || isWater(terrain.biomes[b])) return false;
  return roadClimb(terrain, a, b) === 'stairs';
}

/** Fine elevation units in {@link ROAD_RAMP_STEPS}, for code that reads `terrain.elevation` directly. */
export const ROAD_RAMP_FINE = ROAD_RAMP_STEPS * ELEVATION_PER_STEP;
