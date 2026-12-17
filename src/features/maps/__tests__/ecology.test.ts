import { describe, expect, it } from 'vitest';
import { DEFAULT_GEN_PARAMS, generateOverworld } from '../gen/overworld';
import { ecologyContexts, forestEdge, KIND_MODELS, placeEcology, SLOPE } from '../render/ecology';
import { isSettlement, placeProps, type PropPlacements } from '../render/props';
import { connectionMasks } from '../terrain/roads';

const SEED = 4242;
const region = generateOverworld({ ...DEFAULT_GEN_PARAMS, seed: SEED, mountains: 0.8 });
const { terrain } = region;
const { width: W, height: H } = terrain;
const roads = connectionMasks(region.roads, W, H);
const rivers = connectionMasks(region.rivers, W, H);
const sites = region.settlements.map((s) => ({ x: s.x, y: s.y, pinType: s.pinType }));
const settlements = sites.filter((s) => isSettlement(s.pinType)).map((s) => s.y * W + s.x);
const inputs = { roads, rivers, reserved: settlements, settlements };
const props = placeEcology(terrain, SEED, inputs);
const ctx = ecologyContexts(terrain, SEED, inputs);
const of = (kind: string) => props.filter((p) => p.kind === kind);

describe('ecology props', () => {
  it('places every kind somewhere on a generated region', () => {
    for (const kind of ['reeds', 'log', 'boulder', 'scree']) expect(of(kind).length, kind).toBeGreaterThan(5);
    for (const kind of Object.keys(KIND_MODELS)) expect(of(kind).every((p) => p.scale > 0)).toBe(true);
  });

  it('grows reeds only on banks, beside fresh water', () => {
    for (const p of of('reeds')) {
      const c = ctx(p.tx, p.ty);
      expect(c.waterSides.length, `reeds at ${p.tx},${p.ty}`).toBeGreaterThan(0);
      expect(c.waterSides.some(([dx, dy]) => ctx(p.tx + dx, p.ty + dy).tile.ground !== 'ocean')).toBe(true);
    }
  });

  it('lays deadwood only at forest edges', () => {
    for (const p of of('log')) expect(forestEdge(ctx(p.tx, p.ty), ctx), `log at ${p.tx},${p.ty}`).toBe(true);
  });

  it('sets boulders only on slopes', () => {
    for (const p of of('boulder')) expect(ctx(p.tx, p.ty).slope, `boulder at ${p.tx},${p.ty}`).toBeGreaterThanOrEqual(SLOPE);
  });

  it('keeps off water, roads, rivers and settlements', () => {
    for (const p of props) {
      const i = p.ty * W + p.tx;
      expect(ctx(p.tx, p.ty).tile.water).toBe(false);
      expect(roads[i], `${p.kind} on a road`).toBe(0);
      expect(rivers[i], `${p.kind} on a river`).toBe(0);
      expect(settlements.some((s) => Math.max(Math.abs((s % W) - p.tx), Math.abs(Math.floor(s / W) - p.ty)) <= 1), `${p.kind} at a settlement`).toBe(false);
    }
  });

  it('is deterministic, and another seed dresses differently', () => {
    expect(placeEcology(terrain, SEED, inputs)).toEqual(props);
    expect(placeEcology(terrain, SEED + 1, inputs)).not.toEqual(props);
  });

  it('reaches the map: placeProps stands the ecology kinds as catalog models', () => {
    const placed: PropPlacements = placeProps(terrain, SEED, { roads, rivers, sites });
    const count = (group: string) => Object.entries(placed).filter(([name]) => name.startsWith(`${group}-`)).reduce((n, [, items]) => n + items!.length, 0);
    expect(count('reeds')).toBeGreaterThan(0);
    expect(count('snag')).toBeGreaterThan(0);
  });

  it('places a 128 × 128 region quickly', () => {
    const t0 = performance.now();
    placeEcology(terrain, SEED + 7, inputs);
    const eco = performance.now() - t0;
    const t1 = performance.now();
    placeProps(terrain, SEED + 7, { roads, rivers, sites });
    const all = performance.now() - t1;
    console.log(`ecology ${eco.toFixed(0)} ms, all props ${all.toFixed(0)} ms (${W}×${H})`);
    expect(eco).toBeLessThan(1000);
  });
});
