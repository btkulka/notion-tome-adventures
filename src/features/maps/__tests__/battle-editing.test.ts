import { describe, expect, it } from 'vitest';
import { applyPaving, newProp, PALETTE, propsAt } from '../battle/editing';
import { kitEntry } from '../battle/kit';
import { createTerrain } from '../terrain/codec';
import type { PropObject } from '../types';

describe('battle map editing', () => {
  it('paves and clears squares, counting only changes', () => {
    const t = createTerrain(8, 8);
    expect(applyPaving(t, [[1, 1], [2, 1]], 'track')).toBe(2);
    expect(applyPaving(t, [[1, 1]], 'track')).toBe(0);
    expect(applyPaving(t, [[1, 1]], 'cobble')).toBe(1);
    expect([t.paving![9], t.paving![10]]).toEqual([2, 1]);
    expect(applyPaving(t, [[1, 1], [2, 1]], 'clear')).toBe(2);
  });

  it('places any palette prop at a square, the same way each time, set pieces square to the grid', () => {
    for (const { group } of PALETTE) {
      const a = newProp(group, [4, 5], 'm', 3);
      expect(a).toEqual(newProp(group, [4, 5], 'm', 3));
      expect([a.x, a.y]).toEqual([4.5, 5.5]);
      const [lo, hi] = kitEntry(group).scale;
      expect(a.data.scale).toBeGreaterThanOrEqual(lo);
      expect(a.data.scale).toBeLessThanOrEqual(hi);
      if (kitEntry(group).kind === 'piece') expect((a.rot / (Math.PI / 2)) % 1).toBe(0);
    }
  });

  it('finds what stands on a square', () => {
    const prop = { ...newProp('oak', [2, 3], 'm', 1), id: 'p' } as PropObject;
    expect(propsAt([prop], [2, 3])).toHaveLength(1);
    expect(propsAt([prop], [3, 3])).toHaveLength(0);
  });
});
