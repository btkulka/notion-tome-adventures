/**
 * A region's roads as one network, laid by the map engine's path network
 * (`@btkulka/map-engine/paths`, ported from Starfall): settlements are joined
 * one at a time, nearest the most important first, each by the cheapest route
 * to a road already laid, so later roads merge into earlier ones. The result
 * reads as a few trunk roads with branches, not a road for every pair; it
 * bridges rivers and lakes (never the sea) and takes stairs where a road
 * climbs a steep step.
 *
 * The adapter (Tome's terrain as the engine's `PathView`):
 *  - ground: each biome's key, priced by ROAD_COST (grassland 1 … mountain 6);
 *  - water: lakes and river tiles, bridged up to MAX_BRIDGE tiles at a dear toll;
 *    ocean and shallows are blocked, so there are no sea bridges;
 *  - level: the tile's whole step; `canStep` walks a one-step climb where the
 *    fine elevation ramps smoothly (terrain/roadSteps.ts) and leaves the
 *    engine to put stairs on the steep ones;
 *  - ends: settlement tiles, `nearestFirst` from the hub (the city, else a
 *    castle, then a town, else the first settlement placed). Settlements the
 *    network can't reach (another island) start a network of their own.
 *
 * Pure and deterministic: the same terrain and settlements give the same roads.
 */
import { nearestFirst, type Step } from '@btkulka/map-engine';
import { pathNetwork, type PathNetwork, type PathView, type PlacedTile } from '@btkulka/map-engine/paths';
import { Biome, BIOMES, type BiomeId } from '../terrain/biomes';
import { roadClimb } from '../terrain/roadSteps';
import type { TerrainGrid, TilePoint } from '../types';

/** How much a road prefers each biome (lower is easier). Water is bridged or impassable. */
export const ROAD_COST: Partial<Record<BiomeId, number>> = {
  [Biome.Beach]: 1.2,
  [Biome.Grassland]: 1,
  [Biome.Forest]: 1.8,
  [Biome.Taiga]: 2,
  [Biome.Jungle]: 3,
  [Biome.Swamp]: 3.5,
  [Biome.Desert]: 1.6,
  [Biome.Hills]: 2.2,
  [Biome.Mountain]: 6,
  [Biome.Snow]: 3,
};

/** Longest bridge, in water tiles (three quarters of a mile at a quarter mile a tile). */
export const MAX_BRIDGE = 3;
/**
 * A bridge's toll and cost per water tile: dearer than Starfall's (3, 1.4), so
 * a road bridges a river it must cross but walks round a lake rather than
 * hopping from bay to bay across a lake district.
 */
export const BRIDGE_TOLL = 6;
export const BRIDGE_PER_TILE = 3;

/** The engine's ground costs keyed by biome key. */
const GROUND_COSTS: Record<string, number> = Object.fromEntries(
  Object.entries(ROAD_COST).map(([id, cost]) => [BIOMES[Number(id) as BiomeId].key, cost]),
);

/** Which settlement is most important, for the hub. */
const RANK: Record<string, number> = { city: 0, castle: 1, town: 2, village: 3 };

export interface RoadSite {
  x: number;
  y: number;
  pinType: string;
}

export interface RoadLayout {
  /** Each road as adjacent tiles, a settlement (or junction) first; bridges run through their water tiles. */
  roads: TilePoint[][];
  /** The engine's networks (one per landmass with settlements), for tests and rendering hints. */
  networks: PathNetwork[];
}

/** The hub: the most important settlement, ties to the first placed. */
export function roadHub<T extends RoadSite>(sites: T[]): T | undefined {
  let best: T | undefined;
  for (const s of sites) if (!best || (RANK[s.pinType] ?? 9) < (RANK[best.pinType] ?? 9)) best = s;
  return best;
}

/** Tome's terrain as the engine sees it. `riverTile` marks river tiles (water to a road); `keepDry` tiles are never water. */
export function roadView(terrain: TerrainGrid, riverTile?: Uint8Array, keepDry?: ReadonlySet<number>): PathView {
  const { width: W, height: H, biomes, heights } = terrain;
  return {
    inside: (x, y) => x >= 0 && y >= 0 && x < W && y < H,
    tile: (x, y) => {
      const i = y * W + x;
      const b = biomes[i] as BiomeId;
      const water = (BIOMES[b]?.water ?? false) || (riverTile?.[i] === 1 && !keepDry?.has(i));
      return { level: heights[i], ground: BIOMES[b]?.key ?? 'grassland', water };
    },
  };
}

/** Lays the roads joining `sites` over `terrain`. */
export function layRoads(terrain: TerrainGrid, sites: RoadSite[], riverTile?: Uint8Array): RoadLayout {
  const { width: W, biomes } = terrain;
  const keepDry = new Set(sites.map((s) => s.y * W + s.x));
  const view = roadView(terrain, riverTile, keepDry);
  const blocked: string[] = [];
  for (let i = 0; i < biomes.length; i++) {
    if (biomes[i] === Biome.Ocean || biomes[i] === Biome.Shallows) blocked.push(`${i % W},${Math.floor(i / W)}`);
  }
  const canStep = (a: PlacedTile, b: PlacedTile) => roadClimb(terrain, a.y * W + a.x, b.y * W + b.x) === 'walk';

  const networks: PathNetwork[] = [];
  let left = sites.slice();
  while (left.length > 1) {
    const hub = roadHub(left)!;
    const net = pathNetwork(view, {
      ends: nearestFirst(left, hub),
      blocked,
      canStep,
      costs: { ground: GROUND_COSTS, maxBridge: MAX_BRIDGE, bridgeToll: BRIDGE_TOLL, bridgePerTile: BRIDGE_PER_TILE },
    });
    const joined = new Set(net.ends.map((e) => `${e.x},${e.y}`));
    if (net.segments.length) networks.push(net);
    const rest = left.filter((s) => !joined.has(`${s.x},${s.y}`));
    // The hub seeded this network; whatever it couldn't reach tries again on its own.
    if (rest.length === left.length) rest.shift();
    left = rest.filter((s) => s !== hub);
  }
  return { roads: networks.flatMap(lanesOf), networks };
}

const same = (a: Step, b: Step) => a.x === b.x && a.y === b.y;

/**
 * The network's lanes as tile paths. The engine records each lane's steps from
 * where it met the network back to its settlement, so consecutive segments
 * chain; a bridge segment jumps bank to bank and is filled in with its water.
 */
export function lanesOf(net: PathNetwork): TilePoint[][] {
  const bridgeWater = new Map<string, Step[]>();
  for (const b of net.bridges) {
    bridgeWater.set(`${b.from.x},${b.from.y}>${b.to.x},${b.to.y}`, b.water);
    bridgeWater.set(`${b.to.x},${b.to.y}>${b.from.x},${b.from.y}`, [...b.water].reverse());
  }
  const lanes: Step[][] = [];
  let lane: Step[] | null = null;
  for (const [from, to] of net.segments) {
    // Walking back: this segment ends where the last one started.
    if (!lane || !same(lane[lane.length - 1], to)) lanes.push((lane = [to]));
    const water = bridgeWater.get(`${to.x},${to.y}>${from.x},${from.y}`);
    if (water) lane.push(...water);
    lane.push(from);
  }
  // Settlement first, out to the junction.
  return lanes.map((l) => l.reverse().map((s) => [s.x, s.y] as TilePoint));
}
