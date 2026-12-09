import { describe, expect, it } from 'vitest';
import { battleStepCost, tacticalOf } from '../battle/tactical';
import { BATTLE_BIOMES, BATTLE_LAYOUTS, DEFAULT_BATTLE_PARAMS, generateBattlemap } from '../gen/battlemap';
import { aStar } from '../gen/pathfind';
import { Biome } from '../terrain/biomes';
import type { BattleGenParams } from '../types';

const params = (overrides: Partial<BattleGenParams> = {}): BattleGenParams => ({ ...DEFAULT_BATTLE_PARAMS, seed: 77, ...overrides });

describe('tacticalOf', () => {
  it('blocks a trunk with full cover and slows undergrowth', () => {
    const { terrain } = generateBattlemap(params());
    const t = tacticalOf(terrain, [
      { x: 3.5, y: 3.5, model: 'oak-1', scale: 6 },
      { x: 6.5, y: 3.5, model: 'shrub-1', scale: 4 },
      { x: 9.5, y: 3.5, model: 'boulder-1', scale: 5 },
    ]);
    const W = terrain.width;
    expect([t.blocked[3 * W + 3], t.cover[3 * W + 3]]).toEqual([1, 2]);
    expect([t.blocked[3 * W + 6], t.rough[3 * W + 6]]).toEqual([0, 1]);
    expect([t.blocked[3 * W + 9], t.cover[3 * W + 9]]).toEqual([0, 1]);
  });
});

describe('starting zones', () => {
  it('give both sides open ground, apart, with a way between them', () => {
    for (const biome of BATTLE_BIOMES) {
      for (const { value: layout } of BATTLE_LAYOUTS) {
        for (const size of [24, 32, 48] as const) {
          for (const density of [0.5, 1]) {
            const { terrain, props, zones } = generateBattlemap(params({ biome, layout, size, density, seed: biome * 31 + size }));
            const W = terrain.width;
            const t = tacticalOf(terrain, props);
            expect(zones.party.length).toBeGreaterThan(8);
            expect(zones.foes.length).toBeGreaterThan(8);
            const party = new Set(zones.party);
            for (const c of [...zones.party, ...zones.foes]) expect(t.blocked[c]).toBe(0);
            expect(zones.foes.some((c) => party.has(c))).toBe(false);
            const [a, b] = [zones.party[0], zones.foes[0]];
            const route = aStar({ width: W, height: W, start: [a % W, Math.floor(a / W)], goal: [b % W, Math.floor(b / W)], stepCost: battleStepCost(t), minStepCost: 1 });
            expect(route, `${biome} ${layout} ${size} ${density}`).not.toBeNull();
            expect(Math.max(Math.abs((a % W) - (b % W)), Math.abs(Math.floor(a / W) - Math.floor(b / W)))).toBeGreaterThanOrEqual(8);
          }
        }
      }
    }
  });

  it('puts the foes in the heart of a clearing', () => {
    const { terrain, zones } = generateBattlemap(params({ biome: Biome.Forest, layout: 'clearing', size: 32 }));
    const W = terrain.width;
    const f = zones.foes[0];
    expect(Math.abs((f % W) - W / 2)).toBeLessThan(W * 0.25);
    expect(Math.abs(Math.floor(f / W) - W / 2)).toBeLessThan(W * 0.25);
  });
});
