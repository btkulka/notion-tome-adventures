import { describe, expect, it } from 'vitest';
import { biomesAround, easeGrade, gradeFor, NEUTRAL } from '../render/grade';
import { Biome } from '../terrain/biomes';

const DEG = Math.PI / 180;
const sky = (sunDeg: number, clouds = 0) => ({ sunHeight: sunDeg * DEG, clouds });
const only = (id: number) => {
  const a = new Float32Array(32);
  a[id] = 1;
  return a;
};

describe('grade', () => {
  it('leaves high clear noon on grassland close to neutral', () => {
    const g = gradeFor(sky(60), 'clear', only(Biome.Grassland));
    expect(g.exposure).toBeCloseTo(1, 5);
    expect(g.contrast).toBeCloseTo(1, 2);
    expect(g.saturation).toBeGreaterThan(0.98);
    expect(g.saturation).toBeLessThan(1.1);
  });

  it('warms the golden hour and cools the night', () => {
    const golden = gradeFor(sky(5), 'clear', null);
    expect(golden.gain[0]).toBeGreaterThan(golden.gain[2]);
    expect(golden.saturation).toBeGreaterThan(1.05);
    const night = gradeFor(sky(-20), 'clear', null);
    expect(night.gain[2]).toBeGreaterThan(night.gain[0]);
    expect(night.lift[2]).toBeGreaterThan(night.lift[0]);
    expect(night.saturation).toBeLessThan(0.8);
  });

  it('greys under cloud and flattens in fog', () => {
    expect(gradeFor(sky(40, 1), 'overcast', null).saturation).toBeLessThan(gradeFor(sky(40, 0), 'clear', null).saturation);
    expect(gradeFor(sky(40, 0.6), 'fog', null).contrast).toBeLessThan(0.9);
  });

  it('weighs the biomes in view', () => {
    const swamp = gradeFor(sky(60), 'clear', only(Biome.Swamp));
    const half = new Float32Array(32);
    half[Biome.Swamp] = 5;
    half[Biome.Grassland] = 5;
    const edge = gradeFor(sky(60), 'clear', half);
    expect(swamp.saturation).toBeLessThan(edge.saturation);
    expect(edge.saturation).toBeLessThan(gradeFor(sky(60), 'clear', only(Biome.Grassland)).saturation);
  });

  it('eases toward a goal without overshooting', () => {
    const live = { ...NEUTRAL, gain: [...NEUTRAL.gain] as [number, number, number], lift: [...NEUTRAL.lift] as [number, number, number] };
    const goal = gradeFor(sky(-20), 'storm', null);
    easeGrade(live, goal, 0.5);
    expect(live.contrast).toBeGreaterThan(1);
    expect(live.contrast).toBeLessThan(goal.contrast);
    easeGrade(live, goal, 1);
    expect(live.contrast).toBeCloseTo(goal.contrast, 6);
  });

  it('counts biomes around a point, skipping cells off the map', () => {
    const biomes = new Uint8Array(100).fill(Biome.Forest);
    for (let x = 0; x < 10; x++) biomes[x] = Biome.Snow;
    const out = biomesAround(biomes, 10, 10, 0, 0, 3, new Float32Array(32), 7);
    expect(out[Biome.Snow] + out[Biome.Forest]).toBeGreaterThan(0);
    expect(out[Biome.Snow]).toBeGreaterThan(0);
    expect(out[Biome.Snow] + out[Biome.Forest]).toBeLessThan(49);
  });
});
