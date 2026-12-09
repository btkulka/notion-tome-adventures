import { describe, expect, it } from 'vitest';
import { STEP_HEIGHT } from '../constants';
import { BATTLE_LAYOUTS, DEFAULT_BATTLE_PARAMS, generateBattlemap } from '../gen/battlemap';
import { groundNormal, surfaceOf, bedHeight } from '../render/surface';
import { Biome, isWater } from '../terrain/biomes';

/** The drawn ground on a battle map has to stand where the rules put it. */
describe('battle map surface', () => {
  it('draws every dry cell top at its own step', () => {
    for (const { value: layout } of BATTLE_LAYOUTS) {
      const { terrain } = generateBattlemap({ ...DEFAULT_BATTLE_PARAMS, biome: Biome.Grassland, layout, seed: 77 });
      const s = surfaceOf(terrain);
      for (let i = 0; i < terrain.heights.length; i++) {
        if (isWater(terrain.biomes[i])) continue;
        const x = i % terrain.width;
        const y = (i - x) / terrain.width;
        expect(Math.abs(bedHeight(s, x + 0.5, y + 0.5) / STEP_HEIGHT - terrain.heights[i])).toBeLessThan(0.1);
      }
    }
  });

  it('stands a cliff upright and keeps a one-step rise walkable', () => {
    const { terrain } = generateBattlemap({ ...DEFAULT_BATTLE_PARAMS, biome: Biome.Grassland, layout: 'ridge', seed: 5 });
    const s = surfaceOf(terrain);
    const W = terrain.width;
    let cliffs = 0;
    let slopes = 0;
    for (let y = 0; y < terrain.height; y++) {
      for (let x = 0; x + 1 < W; x++) {
        const diff = Math.abs(terrain.heights[y * W + x + 1] - terrain.heights[y * W + x]);
        if (isWater(terrain.biomes[y * W + x]) || isWater(terrain.biomes[y * W + x + 1])) continue;
        // The normal right at the shared edge, halfway along it.
        const n = groundNormal(s, x + 1, y + 0.5, 0.02)[1];
        if (diff >= 3) {
          cliffs++;
          expect(n).toBeLessThan(0.35);
        } else if (diff === 1) {
          slopes++;
          expect(n).toBeGreaterThan(0.7);
        }
      }
    }
    expect(cliffs).toBeGreaterThan(0);
    expect(slopes).toBeGreaterThan(0);
  });
});
