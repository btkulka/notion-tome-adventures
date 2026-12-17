import { describe, expect, it } from 'vitest';
import { surveyLand } from '@btkulka/map-engine/audio';
import { Biome } from '../terrain/biomes';
import type { TerrainGrid } from '../types';
import { ambienceGain, ambienceWorld, classifyLand, landAt, mapAmbienceMix, villageAt } from '../render/ambience';
import { FIREFLY_BIOMES, moteMask, moteTiles, SNOW_BIOMES } from '../render/fxSources';

/** A 40 × 20 map: forest on the left half, a lake on the right, a snowfield strip at the bottom. */
function grid(): TerrainGrid {
  const W = 40;
  const H = 20;
  const biomes = new Uint8Array(W * H);
  const heights = new Uint8Array(W * H).fill(3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      biomes[y * W + x] = y >= 18 ? Biome.Snow : x < 20 ? Biome.Forest : Biome.Lake;
    }
  }
  return { width: W, height: H, biomes, heights };
}

describe('map ambience', () => {
  it('hears woods as forest, lakes as water, the rest as open', () => {
    const t = grid();
    expect(landAt(t, 5, 5)).toBe('forest');
    expect(landAt(t, 30, 5)).toBe('water');
    expect(landAt(t, 5, 19)).toBe('snow');
    expect(landAt(t, -1, 5)).toBeUndefined();
    expect(classifyLand('snow')).toBe('open');
    const land = surveyLand(ambienceWorld(t, []), 6, 8, { classify: classifyLand })!;
    expect(land.forest).toBeGreaterThan(0.7);
    expect(land.water).toBe(0);
  });

  it('plays birds over a forest by day, crickets at night, lapping water by the lake', () => {
    const t = grid();
    const settle = (x: number, y: number, night: number) => {
      const mix = mapAmbienceMix(t, []);
      for (let i = 0; i < 60; i++) mix.update(0.1, x, y, night, 15);
      return mix.levels;
    };
    const forestDay = settle(6, 8, 0);
    expect(forestDay.forest_day).toBeGreaterThan(0.5);
    expect(forestDay.forest_night).toBeLessThan(0.01);
    expect(forestDay.water).toBeLessThan(0.01);
    expect(forestDay.forest_day).toBeGreaterThan(forestDay.wind);

    const forestNight = settle(6, 8, 1);
    expect(forestNight.forest_night).toBeGreaterThan(0.5);
    expect(forestNight.forest_day).toBeLessThan(0.01);

    const lake = settle(32, 8, 0);
    expect(lake.water).toBeGreaterThan(0.5);
    expect(lake.forest_day).toBeLessThan(0.01);
    expect(lake.water).toBeGreaterThan(lake.wind);
  });

  it('hears a settlement near its pin, more of a city, nothing out of reach', () => {
    const pins = [{ x: 10, y: 10, pinType: 'village' as const }, { x: 30, y: 10, pinType: 'city' as const }, { x: 0, y: 0, pinType: 'dungeon' as const }];
    expect(villageAt(pins, 10, 10)).toBe(1);
    expect(villageAt(pins, 12, 10)).toBeCloseTo(0.2);
    expect(villageAt(pins, 33, 10)).toBeGreaterThan(villageAt(pins, 13, 10));
    expect(villageAt(pins, 20, 10)).toBe(0);
    expect(villageAt(pins, 0, 0)).toBe(0);
  });

  it("follows this device's volume and mute, ducks under music, off when switched off", () => {
    const full = ambienceGain({ volume: 1, muted: false }, false, true);
    expect(full).toBeGreaterThan(0);
    expect(full).toBeLessThan(0.5);
    expect(ambienceGain({ volume: 1, muted: false }, true, true)).toBeLessThan(full);
    expect(ambienceGain({ volume: 0.5, muted: false }, false, true)).toBeCloseTo(full / 4);
    expect(ambienceGain({ volume: 1, muted: true }, false, true)).toBe(0);
    expect(ambienceGain({ volume: 1, muted: false }, false, false)).toBe(0);
  });
});

describe('mote masks', () => {
  it('shows fireflies over woods and snow over snowfields, nothing off the map or under player fog', () => {
    const t = grid();
    const flies = moteMask(t, FIREFLY_BIOMES);
    const snow = moteMask(t, SNOW_BIOMES);
    expect(flies(5.5, 5.5)).toBe(1);
    expect(flies(30.5, 5.5)).toBe(0);
    expect(snow(5.5, 18.5)).toBe(1);
    expect(snow(5.5, 5.5)).toBe(0);
    expect(flies(-0.5, 5)).toBe(0);
    expect(flies(5, 25)).toBe(0);
    const fogged = moteMask(t, FIREFLY_BIOMES, (i) => i === 5 * 40 + 5);
    expect(fogged(5.5, 5.5)).toBe(0);
    expect(fogged(6.5, 5.5)).toBe(1);
  });

  it('counts the land that would show them', () => {
    const t = grid();
    expect(moteTiles(t, FIREFLY_BIOMES)).toBe(20 * 18);
    expect(moteTiles(t, SNOW_BIOMES)).toBe(40 * 2);
    expect(moteTiles({ biomes: new Uint8Array(10).fill(Biome.Desert) }, SNOW_BIOMES)).toBe(0);
  });
});
