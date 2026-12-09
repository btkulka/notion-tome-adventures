import { describe, expect, it } from 'vitest';
import { kitModels, KIT, BATTLE_SCATTER, kitEntry } from '../battle/kit';
import { BATTLE_MAX_STEP, BATTLE_MIN_STEP } from '../constants';
import { BATTLE_BIOMES, BATTLE_LAYOUTS, DEFAULT_BATTLE_PARAMS, generateBattlemap } from '../gen/battlemap';
import { MODEL_NAMES } from '../render/catalog';
import { placeStoredProps } from '../render/props';
import { Biome, isWater } from '../terrain/biomes';
import { cloneTerrain, decodeTerrain, encodeTerrain } from '../terrain/codec';
import type { BattleGenParams, PropObject } from '../types';

const params = (overrides: Partial<BattleGenParams> = {}): BattleGenParams => ({ ...DEFAULT_BATTLE_PARAMS, seed: 4242, ...overrides });

describe('generateBattlemap', () => {
  it('is deterministic for a seed', () => {
    const a = generateBattlemap(params({ biome: Biome.Forest, layout: 'clearing' }));
    const b = generateBattlemap(params({ biome: Biome.Forest, layout: 'clearing' }));
    expect(a.terrain.heights).toEqual(b.terrain.heights);
    expect(a.props).toEqual(b.props);
  });

  it('differs for a different seed', () => {
    expect(generateBattlemap(params({ seed: 1 })).terrain.elevation).not.toEqual(generateBattlemap(params({ seed: 2 })).terrain.elevation);
  });

  it('keeps every map in range, on every biome, layout and size', () => {
    for (const biome of BATTLE_BIOMES) {
      for (const { value: layout } of BATTLE_LAYOUTS) {
        for (const size of [24, 32, 48] as const) {
          const { terrain, props } = generateBattlemap(params({ biome, layout, size, seed: biome * 97 + size }));
          const { width: W, heights } = terrain;
          expect(terrain.local).toBe(true);
          for (let i = 0; i < heights.length; i++) {
            expect(heights[i]).toBeGreaterThanOrEqual(BATTLE_MIN_STEP);
            expect(heights[i]).toBeLessThanOrEqual(BATTLE_MAX_STEP);
          }
          for (const p of props) {
            expect(MODEL_NAMES).toContain(p.model);
            expect(p.x).toBeGreaterThanOrEqual(0);
            expect(p.x).toBeLessThan(W);
            expect(isWater(terrain.biomes[Math.floor(p.y) * W + Math.floor(p.x)])).toBe(false);
          }
        }
      }
    }
  });

  it('leaves a clearing open in a forest', () => {
    const { terrain, props } = generateBattlemap(params({ biome: Biome.Forest, layout: 'clearing', size: 32, density: 0.8 }));
    const W = terrain.width;
    const grass = [...terrain.biomes].filter((b) => b === Biome.Grassland).length;
    expect(grass).toBeGreaterThan(W * W * 0.08);
    const trees = props.filter((p) => /^(oak|fir)-/.test(p.model));
    const inGrass = trees.filter((p) => terrain.biomes[Math.floor(p.y) * W + Math.floor(p.x)] === Biome.Grassland);
    expect(trees.length).toBeGreaterThan(20);
    expect(inGrass.length).toBeLessThan(trees.length * 0.1);
  });

  it('scatters more with more cover', () => {
    const sparse = generateBattlemap(params({ biome: Biome.Forest, density: 0.15 })).props.length;
    const thick = generateBattlemap(params({ biome: Biome.Forest, density: 0.9 })).props.length;
    expect(thick).toBeGreaterThan(sparse * 2);
  });
});

describe('battle kit', () => {
  it('names only models the catalog has', () => {
    for (const entry of KIT) expect(kitModels(entry).length).toBeGreaterThan(0);
    for (const list of Object.values(BATTLE_SCATTER)) for (const s of list ?? []) expect(() => kitEntry(s.group)).not.toThrow();
  });
});

describe('battle terrain storage', () => {
  it('keeps paving and the local flag through the codec and a clone', () => {
    const { terrain } = generateBattlemap(params());
    terrain.paving![5] = 1;
    terrain.paving![6] = 2;
    const back = decodeTerrain(encodeTerrain(terrain), terrain.width, terrain.height, true);
    expect(back.paving).toEqual(terrain.paving);
    expect(back.local).toBe(true);
    const copy = cloneTerrain(terrain);
    expect(copy.paving).toEqual(terrain.paving);
    expect(copy.local).toBe(true);
  });

  it('stands stored props where they say, skipping unknown models', () => {
    const { terrain, props } = generateBattlemap(params({ biome: Biome.Forest }));
    const objects: PropObject[] = props.map((p, n) => ({ id: String(n), mapId: 'm', type: 'prop', x: p.x, y: p.y, z: 0, rot: p.rot, hidden: false, data: { model: p.model, scale: p.scale } }));
    objects.push({ ...objects[0], id: 'x', data: { model: 'no-such-model', scale: 1 } });
    const placed = placeStoredProps(terrain, objects);
    const count = Object.values(placed).reduce((n, list) => n + (list?.length ?? 0), 0);
    expect(count).toBe(props.length);
  });
});
