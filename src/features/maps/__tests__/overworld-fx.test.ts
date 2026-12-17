import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CHIMNEYS, chimneyEmitters, FX_PROP, settlementLights, spread, toWorld } from '../render/fxSources';
import { SWAY_GROUPS, swayGroupOf } from '../render/treeSway';
import { MODEL_NAMES } from '../render/catalog';
import type { Placement, PropPlacements } from '../render/props';

const at = (x: number, y: number, z = 0.3, rotation = 0, scale = 1, tile = 0): Placement => ({ x, y, z, rotation, scale, tile });

describe('overworld fx sources', () => {
  it('stands a model-space point where Props3D stands the model', () => {
    const p = at(10.5, 4.5, 0.6, 1.1, 1.3);
    const local: [number, number, number] = [0.2, 0.15, -0.3];
    const m = new THREE.Matrix4().compose(new THREE.Vector3(p.x, p.z, p.y), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.rotation), new THREE.Vector3(p.scale, p.scale, p.scale));
    const want = new THREE.Vector3(...local).applyMatrix4(m);
    const got = toWorld(p, local);
    expect(got.x).toBeCloseTo(want.x, 6);
    expect(got.y).toBeCloseTo(want.y, 6);
    expect(got.z).toBeCloseTo(want.z, 6);
  });

  it('lights settlements by size, camps with a flame and arcane landmarks with a crystal', () => {
    const placements: PropPlacements = {
      'village-temperate': [at(3.5, 3.5)],
      'city-temperate': [at(20.5, 8.5, 0.5)],
      'camp-1': [at(7.5, 12.5)],
      'wizardtower-1': [at(30.5, 2.5)],
      'oak-1': [at(1, 1)],
    };
    const { main, lamps } = settlementLights(placements);
    const kinds = main.map((s) => s.kind);
    expect(kinds.filter((k) => k === 'window')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'flame')).toHaveLength(1);
    expect(kinds.filter((k) => k === 'crystal')).toHaveLength(1);
    const village = main.find((s) => s.pos.x === 3.5)!;
    const city = main.find((s) => s.pos.x === 20.5)!;
    expect(city.radius).toBeGreaterThan(village.radius);
    // Pools lie on the building's ground, the halo above its roofs.
    expect(city.ground!.y).toBeCloseTo(0.52);
    expect(city.pos.y).toBeGreaterThan(0.6);
    // Lamps: 2 round a village, 5 round a city, all near their building.
    expect(lamps).toHaveLength(7);
    for (const l of lamps) expect(Math.min(Math.hypot(l.pos.x - 3.5, l.pos.z - 3.5), Math.hypot(l.pos.x - 20.5, l.pos.z - 8.5))).toBeLessThan(0.5);
  });

  it('is deterministic and leaves out what player fog hides', () => {
    const placements: PropPlacements = { 'town-north': [at(5.5, 5.5, 0.3, 0, 1, 7), at(9.5, 5.5, 0.3, 0, 1, 8)] };
    expect(settlementLights(placements)).toEqual(settlementLights(placements));
    const fogged = settlementLights(placements, (p) => p.tile === 7);
    expect(fogged.main).toHaveLength(1);
    expect(fogged.main[0].pos.x).toBe(9.5);
  });

  it('reads chimneys from the models that have them', () => {
    expect(CHIMNEYS['village-temperate']?.length).toBeGreaterThan(0);
    expect(CHIMNEYS['city-temperate']?.length).toBeGreaterThan(10);
    expect(CHIMNEYS['camp-1']).toHaveLength(1);
    for (const [name, spots] of Object.entries(CHIMNEYS)) {
      expect(MODEL_NAMES as readonly string[]).toContain(name);
      expect(FX_PROP.test(name)).toBe(true);
      for (const [x, y, z] of spots) {
        expect(Math.abs(x)).toBeLessThan(0.5);
        expect(Math.abs(z)).toBeLessThan(0.5);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThan(0.4);
      }
    }
  });

  it('puts smoke on chimney tops, capped per building, fewer at a lower share', () => {
    const placements: PropPlacements = { 'city-temperate': [at(20.5, 8.5, 0.5, Math.PI / 2)], 'camp-1': [at(7.5, 12.5)], 'village-desert': [at(1.5, 1.5)] };
    const full = chimneyEmitters(placements);
    expect(full).toHaveLength(1 + 5); // the camp's fire, five of the city's chimneys; the desert village has none
    expect(chimneyEmitters(placements, { share: 0.5 })).toHaveLength(1 + 3);
    expect(chimneyEmitters(placements)).toEqual(full);
    const chosen = spread(CHIMNEYS['city-temperate'], 5);
    const expected = chosen.map((s) => toWorld(placements['city-temperate']![0], s));
    expect(full.slice(1)).toEqual(expected);
    for (const e of full.slice(1)) {
      expect(Math.hypot(e.x - 20.5, e.z - 8.5)).toBeLessThan(0.7);
      expect(e.y).toBeGreaterThan(0.6);
    }
  });

  it('spreads a subset evenly and keeps short lists whole', () => {
    expect(spread([1, 2, 3], 5)).toEqual([1, 2, 3]);
    expect(spread([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 2)).toEqual([2, 7]);
    expect(spread([1, 2], 0)).toEqual([]);
  });
});

describe('tree sway groups', () => {
  it('sways trees and reeds, not buildings, rocks or landmarks', () => {
    for (const n of ['fir-1', 'elderfir-1', 'jungle-2', 'palm-1', 'cypress-2', 'elderoak-1']) expect(swayGroupOf(n)).toBe('tall');
    for (const n of ['oak-1', 'pine-2', 'thorn-1', 'snag-2']) expect(swayGroupOf(n)).toBe('short');
    expect(swayGroupOf('reeds-1')).toBe('reeds');
    for (const n of ['village-temperate', 'city-north', 'boulder-1', 'ruin-tower', 'shrub-1', 'banner-1', 'fir-1_lo']) expect(swayGroupOf(n)).toBeNull();
    // Every group names real models.
    for (const g of Object.values(SWAY_GROUPS)) expect(MODEL_NAMES.some((n) => g.names.test(n))).toBe(true);
  });
});
