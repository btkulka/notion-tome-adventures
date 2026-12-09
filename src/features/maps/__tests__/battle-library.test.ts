import { describe, expect, it } from 'vitest';
import { turnProp } from '../battle/editing';
import { libraryCells, registerLibraryProps, snapLibraryProp } from '../battle/libraryProps';
import { tacticalOf } from '../battle/tactical';
import { DEFAULT_BATTLE_PARAMS, generateBattlemap } from '../gen/battlemap';
import type { LibraryModel } from '../render/library';
import { Biome } from '../terrain/biomes';
import type { PropObject } from '../types';

const model = (id: string, over: Partial<LibraryModel>): LibraryModel => ({
  id, kind: 'prop', name: id, file: `${id}.glb`, size: [2, 1, 1], tris: 100, bytes: 100,
  credit: { author: 'x', license: 'CC0', url: '' }, ...over,
});
const LIB = new Map<string, LibraryModel>([
  ['wagon', model('wagon', { solid: true, cover: 'full', footprint: [2, 1], size: [2, 1.5, 1] })],
  ['crates', model('crates', { solid: false, cover: 'half', footprint: [1, 1], size: [1, 0.6, 1] })],
]);
registerLibraryProps((m) => LIB.get(m.slice(4)));

describe('library props on a battle map', () => {
  const { terrain } = generateBattlemap({ ...DEFAULT_BATTLE_PARAMS, biome: Biome.Grassland, layout: 'open', seed: 3, size: 24 });
  const flat = { ...terrain, heights: terrain.heights.map(() => 8), biomes: terrain.biomes.map(() => Biome.Grassland) };

  it('blocks, covers and hides behind a solid prop across its whole footprint', () => {
    const [x, y] = snapLibraryProp(LIB.get('wagon')!, 10, 10);
    const t = tacticalOf(flat, [{ x, y, model: 'lib:wagon', scale: 1, rot: 0 }]);
    for (const [cx, cy] of libraryCells(LIB.get('wagon')!, x, y)) {
      const i = cy * flat.width + cx;
      expect(t.blocked[i]).toBe(1);
      expect(t.cover[i]).toBe(2);
      expect(t.tall[i]).toBe(3);
    }
    expect(t.blocked.reduce((a, b) => a + b, 0)).toBe(2);
  });

  it('turns a footprint with the prop', () => {
    const wagon = LIB.get('wagon')!;
    const [x, y] = snapLibraryProp(wagon, 10, 10, Math.PI / 2);
    const cells = libraryCells(wagon, x, y, Math.PI / 2);
    expect(new Set(cells.map(([cx]) => cx)).size).toBe(1);
    expect(new Set(cells.map(([, cy]) => cy)).size).toBe(2);
  });

  it('gives half cover and rough going for what can be climbed over', () => {
    const t = tacticalOf(flat, [{ x: 5.5, y: 5.5, model: 'lib:crates', scale: 1 }]);
    const i = 5 * flat.width + 5;
    expect(t.blocked[i]).toBe(0);
    expect(t.cover[i]).toBe(1);
    expect(t.rough[i]).toBe(1);
  });

  it('turns and sizes props in the editor', () => {
    const p: PropObject = { id: 'a', mapId: 'm', type: 'prop', x: 10, y: 10.5, z: 0, rot: 0, hidden: false, data: { model: 'lib:wagon', scale: 1 } };
    const turned = turnProp(p, 'turn');
    expect(turned.rot).toBeCloseTo(Math.PI / 2);
    expect(turned.x % 1).toBeCloseTo(0.5);
    expect(turnProp(p, 'grow').data.scale).toBeGreaterThan(1);
    expect(turnProp({ ...p, data: { ...p.data, scale: 0.4 } }, 'shrink').data.scale).toBe(0.4);
  });
});
