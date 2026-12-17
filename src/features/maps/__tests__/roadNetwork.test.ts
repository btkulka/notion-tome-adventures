import { describe, expect, it } from 'vitest';
import { DEFAULT_GEN_PARAMS, generateOverworld } from '../gen/overworld';
import { lanesOf, layRoads, MAX_BRIDGE, roadHub } from '../gen/roadNetwork';
import { buildChannels } from '../render/channels';
import { Biome, isWater } from '../terrain/biomes';
import { isStairStep } from '../terrain/roadSteps';
import type { OverworldGenParams, TilePoint } from '../types';

const params = (overrides: Partial<OverworldGenParams> = {}): OverworldGenParams => ({ ...DEFAULT_GEN_PARAMS, seed: 7, ...overrides });

/** A landlocked region (one landmass, lakes and rivers between its settlements). */
const region = generateOverworld(params({ landShape: 'landlocked' }));
const W = region.terrain.width;
const key = ([x, y]: TilePoint) => y * W + x;
const riverTiles = new Set(region.rivers.flat().map(key));
const isRiverOrLake = (k: number) => region.terrain.biomes[k] === Biome.Lake || (riverTiles.has(k) && !isWater(region.terrain.biomes[k]));

describe('the overworld road network', () => {
  it('joins every settlement into one connected network of adjacent tiles', () => {
    const { roads, settlements } = region;
    const links = new Map<number, Set<number>>();
    const link = (a: number, b: number) => {
      if (!links.has(a)) links.set(a, new Set());
      links.get(a)!.add(b);
    };
    for (const road of roads) {
      for (let i = 1; i < road.length; i++) {
        const [ax, ay] = road[i - 1];
        const [bx, by] = road[i];
        expect(Math.abs(ax - bx) + Math.abs(ay - by)).toBe(1); // cardinal steps, bridges through their water
        link(key(road[i - 1]), key(road[i]));
        link(key(road[i]), key(road[i - 1]));
      }
    }
    const start = key([settlements[0].x, settlements[0].y]);
    const seen = new Set([start]);
    const queue = [start];
    while (queue.length) for (const n of links.get(queue.pop()!) ?? []) if (!seen.has(n)) seen.add(n), queue.push(n);
    for (const s of settlements) expect(seen.has(key([s.x, s.y]))).toBe(true);
    expect(seen.size).toBe(links.size);
  });

  it('reads as trunk roads: fewer roads than settlements, each after the first merging into one laid before', () => {
    const { roads, settlements } = region;
    expect(roads.length).toBeLessThan(settlements.length);
    const laid = new Set<number>(roads[0].map(key));
    for (const road of roads.slice(1)) {
      expect(laid.has(key(road[road.length - 1]))).toBe(true);
      for (const p of road) laid.add(key(p));
    }
    // Roads share their trunk instead of running side by side: no tile is on more than one road except junctions.
    const count = new Map<number, number>();
    for (const road of roads) for (const p of new Set(road.map(key))) count.set(p, (count.get(p) ?? 0) + 1);
    const shared = [...count.values()].filter((n) => n > 1).length;
    expect(shared).toBeLessThanOrEqual(roads.length);
  });

  it('starts at the city and lays it first', () => {
    const hub = roadHub(region.settlements)!;
    expect(hub.pinType).toBe('city');
    const { networks } = layRoads(region.terrain, region.settlements, undefined);
    expect(networks[0].ends[0]).toEqual({ x: hub.x, y: hub.y });
  });

  it('bridges rivers and lakes where roads cross water, and draws a deck over them', () => {
    const wet = region.roads.flat().filter((p) => isWater(region.terrain.biomes[key(p)]) || riverTiles.has(key(p)));
    expect(wet.length).toBeGreaterThan(0);
    for (const p of wet) expect(isRiverOrLake(key(p)) || !isWater(region.terrain.biomes[key(p)])).toBe(true);
    // The engine's bridges are short and straight.
    const river = new Uint8Array(W * region.terrain.height);
    for (const k of riverTiles) river[k] = 1;
    const { networks } = layRoads(region.terrain, region.settlements, river);
    const bridges = networks.flatMap((n) => n.bridges);
    expect(bridges.length).toBeGreaterThan(0);
    for (const b of bridges) {
      expect(b.water.length).toBeGreaterThan(0);
      expect(b.water.length).toBeLessThanOrEqual(MAX_BRIDGE);
      expect(b.from.x === b.to.x || b.from.y === b.to.y).toBe(true);
    }
    // Each bridge's water rides a deck in the drawing (rivers' water by their channel, lakes' by the water sheet).
    const ch = buildChannels(region.terrain, [
      ...region.rivers.map((points) => ({ kind: 'river' as const, points })),
      ...region.roads.map((points) => ({ kind: 'road' as const, points })),
    ]);
    const decked = new Set<number>();
    for (const c of ch.list) for (let i = 0; i < c.x.length; i++) if (c.bridge[i]) decked.add(Math.floor(c.y[i]) * W + Math.floor(c.x[i]));
    // (A river's curve meanders inside its tiles, so its deck may fall in the tile beside.)
    const near = (x: number, y: number) => [-1, 0, 1].some((dy) => [-1, 0, 1].some((dx) => decked.has(key([x + dx, y + dy]))));
    for (const b of bridges) expect(b.water.some((w) => near(w.x, w.y))).toBe(true);
  });

  it('takes stairs only up steep steps, and draws them', () => {
    const { networks } = layRoads(region.terrain, region.settlements);
    const stairs = networks.flatMap((n) => n.stairs);
    expect(stairs.length).toBeGreaterThan(0);
    for (const s of stairs) expect(isStairStep(region.terrain, s.x, s.y, s.toX, s.toY)).toBe(true);
    const ch = buildChannels(region.terrain, region.roads.map((points) => ({ kind: 'road' as const, points })));
    expect(ch.list.some((c) => c.stairs.some(Boolean))).toBe(true);
  });

  it('is the same network every time for a seed', () => {
    const again = generateOverworld(params({ landShape: 'landlocked' }));
    expect(again.roads).toEqual(region.roads);
    const { networks } = layRoads(region.terrain, region.settlements);
    expect(networks.flatMap(lanesOf)).toEqual(layRoads(region.terrain, region.settlements).roads);
  });
});
