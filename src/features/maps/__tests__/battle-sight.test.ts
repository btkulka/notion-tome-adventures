import { describe, expect, it } from 'vitest';
import { tacticalOf } from '../battle/tactical';
import { createTerrain } from '../terrain/codec';
import { battleVisibility, sightSquares } from '../vision/battle';
import { Biome } from '../terrain/biomes';

const W = 30;
const flat = () => {
  const t = createTerrain(W, W);
  t.local = true;
  t.heights.fill(8);
  t.biomes.fill(Biome.Grassland);
  return t;
};
const at = (x: number, y: number) => y * W + x;
const hero = (x: number, y: number, extra: Partial<{ darkvision: number; light: string }> = {}) => ({ x, y, cells: 1, darkvision: 0, light: 'None', ...extra });
const day = { night: false, weather: 'clear' as const };

describe('battle sight', () => {
  it('sees the whole open field by day', () => {
    const t = tacticalOf(flat(), []);
    expect(battleVisibility(t, [hero(2, 2)], day).every((v) => v === 1)).toBe(true);
  });

  it('is blocked by a tree, but sees the tree', () => {
    const t = tacticalOf(flat(), [{ x: 10.5, y: 2.5, model: 'oak-1', scale: 6 }]);
    const seen = battleVisibility(t, [hero(2, 2)], day);
    expect(seen[at(10, 2)]).toBe(1);
    expect(seen[at(20, 2)]).toBe(0);
    expect(seen[at(20, 10)]).toBe(1);
  });

  it('is not blocked by a small rock or undergrowth', () => {
    const t = tacticalOf(flat(), [{ x: 10.5, y: 2.5, model: 'boulder-1', scale: 5 }, { x: 12.5, y: 2.5, model: 'shrub-1', scale: 4 }]);
    expect(battleVisibility(t, [hero(2, 2)], day)[at(20, 2)]).toBe(1);
  });

  it('hides what lies behind a ridge until someone climbs it', () => {
    const terrain = flat();
    // A 10 ft wall of rock across x = 12..14, and ground beyond at the old level.
    for (let y = 0; y < W; y++) for (let x = 12; x <= 14; x++) terrain.heights[at(x, y)] = 12;
    const t = tacticalOf(terrain, []);
    expect(battleVisibility(t, [hero(2, 5)], day)[at(22, 5)]).toBe(0);
    expect(battleVisibility(t, [hero(13, 5)], day)[at(22, 5)]).toBe(1);
  });

  it('sees as far as darkvision or a light at night, and less in fog', () => {
    expect(sightSquares({ darkvision: 0, light: 'None' }, { night: true, weather: 'clear' })).toBe(2);
    expect(sightSquares({ darkvision: 60, light: 'Torch' }, { night: true, weather: 'clear' })).toBe(12);
    expect(sightSquares({ darkvision: 0, light: 'Lantern' }, { night: true, weather: 'fog' })).toBe(6);
    expect(sightSquares({ darkvision: 0, light: 'None' }, day)).toBe(Infinity);
    const t = tacticalOf(flat(), []);
    const seen = battleVisibility(t, [hero(2, 2, { darkvision: 60 })], { night: true, weather: 'clear' });
    expect(seen[at(12, 2)]).toBe(1);
    expect(seen[at(20, 2)]).toBe(0);
  });

  it('shares sight across the party', () => {
    const t = tacticalOf(flat(), [{ x: 10.5, y: 2.5, model: 'oak-1', scale: 6 }]);
    const seen = battleVisibility(t, [hero(2, 2), hero(25, 2)], day);
    expect(seen[at(20, 2)]).toBe(1);
  });
});
