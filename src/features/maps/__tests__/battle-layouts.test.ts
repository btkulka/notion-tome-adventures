import { describe, expect, it } from 'vitest';
import { CLIMB, tacticalOf } from '../battle/tactical';
import { battleContextAt, DEFAULT_BATTLE_PARAMS, generateBattlemap } from '../gen/battlemap';
import { Biome, isWater } from '../terrain/biomes';
import type { BattleGenParams } from '../types';

const params = (overrides: Partial<BattleGenParams> = {}): BattleGenParams => ({ ...DEFAULT_BATTLE_PARAMS, seed: 913, ...overrides });
const mean = (cells: number[], heights: Uint8Array) => cells.reduce((s, c) => s + heights[c], 0) / cells.length;

describe('battle layouts', () => {
  it('stands a ridge ten feet over the party, with a cliff', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { terrain, props, zones } = generateBattlemap(params({ layout: 'ridge', seed }));
      const t = tacticalOf(terrain, props);
      expect(t.ledge.some(Boolean)).toBe(true);
      expect(mean(zones.foes, terrain.heights) - mean(zones.party, terrain.heights)).toBeGreaterThanOrEqual(CLIMB);
    }
  });

  it('lays a road from edge to edge', () => {
    const { terrain } = generateBattlemap(params({ layout: 'road' }));
    const W = terrain.width;
    const paved = [...terrain.paving!.keys()].filter((i) => terrain.paving![i] === 1);
    expect(paved.length).toBeGreaterThan(W * 1.5);
    const edges = new Set(paved.map((i) => (i % W === 0 ? 'W' : i % W === W - 1 ? 'E' : i < W ? 'N' : i >= W * (W - 1) ? 'S' : '')).filter(Boolean));
    expect(edges.size).toBeGreaterThanOrEqual(2);
  });

  it('runs a stream across a ford: deep in places, wadeable at the ford', () => {
    for (const seed of [1, 2, 3]) {
      const { terrain, props } = generateBattlemap(params({ layout: 'ford', seed, size: 32 }));
      const t = tacticalOf(terrain, props);
      const water = [...terrain.biomes.keys()].filter((i) => isWater(terrain.biomes[i]));
      expect(water.length).toBeGreaterThan(40);
      expect(water.some((i) => t.blocked[i])).toBe(true);
      expect(water.some((i) => !t.blocked[i] && t.rough[i])).toBe(true);
    }
  });

  it('builds a ruined court: cobbles, a dais, broken walls', () => {
    const { terrain, props } = generateBattlemap(params({ layout: 'ruin', biome: Biome.Forest }));
    expect(terrain.paving!.some((p) => p === 2)).toBe(true);
    expect(props.some((p) => /^(ruin|stones)-/.test(p.model))).toBe(true);
    expect(tacticalOf(terrain, props).rough.some(Boolean)).toBe(true);
  });

  it('gives open hills and rocky outcrops some height', () => {
    let cliffs = 0;
    for (let seed = 1; seed <= 10; seed++) {
      const { terrain, props } = generateBattlemap(params({ layout: 'open', biome: Biome.Hills, seed }));
      if (tacticalOf(terrain, props).ledge.some(Boolean)) cliffs++;
      expect(Math.max(...terrain.heights) - Math.min(...terrain.heights)).toBeGreaterThanOrEqual(2);
    }
    expect(cliffs).toBeGreaterThanOrEqual(5);
  });
});

describe('battleContextAt', () => {
  const region = () => {
    const W = 5;
    const t = { width: W, height: W, heights: new Uint8Array(W * W).fill(8), biomes: new Uint8Array(W * W).fill(Biome.Grassland) };
    return t;
  };

  it('makes a road where a road crosses, with its sides', () => {
    const ctx = battleContextAt(region(), [{ kind: 'road', points: [[0, 2], [1, 2], [2, 2], [3, 2], [4, 2]] }], [2, 2]);
    expect(ctx.layout).toBe('road');
    expect(ctx.context?.road?.sort()).toEqual([2, 6]);
  });

  it('makes a ford where only a river crosses, a ruin at a ruin, a clearing in woods', () => {
    expect(battleContextAt(region(), [{ kind: 'river', points: [[2, 0], [2, 1], [2, 2], [2, 3]] }], [2, 2]).layout).toBe('ford');
    expect(battleContextAt(region(), [], [2, 2], 'ruin').layout).toBe('ruin');
    const woods = region();
    woods.biomes.fill(Biome.Forest);
    expect(battleContextAt(woods, [], [2, 2]).layout).toBe('clearing');
  });

  it('makes a ridge on falling hills, falling the way the land does', () => {
    const hills = region();
    hills.biomes.fill(Biome.Hills);
    hills.heights[2 * 5 + 3] = 6;
    const ctx = battleContextAt(hills, [], [2, 2]);
    expect(ctx.layout).toBe('ridge');
    expect(ctx.context?.slope?.toward).toBe(2);
  });

  it('stands a fight at the water on the nearest land', () => {
    const coast = region();
    coast.biomes[12] = Biome.Lake;
    coast.biomes.fill(Biome.Desert, 0, 12);
    expect(battleContextAt(coast, [], [2, 2]).biome).toBe(Biome.Desert);
  });
});
