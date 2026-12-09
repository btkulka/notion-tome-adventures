import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { tacticalOf } from '../battle/tactical';
import { Board, CELL, footprintOf } from '../dress/board';
import { shortlist } from '../dress/catalog';
import { dressMap } from '../dress/dress';
import { planScenes } from '../dress/scenes';
import { SceneTools } from '../dress/tools';
import type { Block, Converse, DressInput } from '../dress/types';
import { DEFAULT_BATTLE_PARAMS, generateBattlemap } from '../gen/battlemap';
import type { LibraryModel } from '../render/library';
import { Biome } from '../terrain/biomes';
import type { PropObject } from '../types';

const library: LibraryModel[] = JSON.parse(fs.readFileSync(new URL('../../../../public/models/library/index.json', import.meta.url), 'utf8')).models;

function input(seed = 42, layout: DressInput['layout'] = 'open'): DressInput {
  const params = { ...DEFAULT_BATTLE_PARAMS, seed, biome: Biome.Grassland, layout: layout as never };
  const map = generateBattlemap(params);
  const props: PropObject[] = map.props.map((p, n) => ({ id: `p${n}`, mapId: 'm', type: 'prop', x: p.x, y: p.y, z: 0, rot: p.rot, hidden: false, data: { model: p.model, scale: p.scale } }));
  return {
    mapId: 'm', terrain: map.terrain, tactical: tacticalOf(map.terrain, map.props), zones: map.zones, biome: params.biome,
    layout, density: params.density, seed, props, tokens: [], library,
  };
}

/** Every dressed prop sits on ground that was open, inside the map, and no two overlap. */
function checkPlacements(inp: DressInput, objects: { x: number; y: number; rot: number; data: { model: string } }[]) {
  const fresh = new Board(inp);
  const seen = new Set<number>();
  const byId = new Map(library.map((m) => [m.id, m]));
  for (const o of objects) {
    const model = byId.get(o.data.model.slice(4))!;
    expect(model).toBeTruthy();
    const [fw, fd] = footprintOf(model, Math.round(o.rot / (Math.PI / 2)));
    const x0 = Math.round(o.x - fw / 2);
    const y0 = Math.round(o.y - fd / 2);
    for (let y = y0; y < y0 + fd; y++) for (let x = x0; x < x0 + fw; x++) {
      const c = fresh.at(x, y);
      expect([CELL.free, CELL.rough]).toContain(c);
      const i = y * inp.terrain.width + x;
      expect(seen.has(i)).toBe(false);
      seen.add(i);
    }
  }
}

describe('scene dresser', () => {
  it('plans scenes from the party to the foes and keeps the route clear', () => {
    const inp = input();
    const board = new Board(inp);
    const scenes = planScenes(board, inp.density);
    expect(scenes[0].role).toBe('party camp');
    expect(scenes[scenes.length - 1].role).toBe('foe ground');
    expect(board.route.length).toBeGreaterThan(5);
    expect(board.routeOpen().open).toBe(true);
  });

  it('only offers outdoor props that fit on a field', () => {
    const list = shortlist(library, 'party camp', new Map());
    expect(list.length).toBeGreaterThan(5);
    expect(list.every((m) => m.where !== 'in' && Math.max(...(m.footprint ?? [1, 1])) <= 3)).toBe(true);
  });

  it('dresses by rules when there is no model, on open ground only', async () => {
    const inp = input(7);
    const result = await dressMap(inp);
    expect(result.objects.length).toBeGreaterThan(8);
    expect(result.scenes.every((s) => s.by === 'rules')).toBe(true);
    checkPlacements(inp, result.objects);
  });

  it('is the same dressing for the same map', async () => {
    const a = await dressMap(input(11));
    const b = await dressMap(input(11));
    expect(a.objects).toEqual(b.objects);
  });

  it('uses the model through its tools, and drops what does not fit', async () => {
    const inp = input(3);
    let calls = 0;
    const converse: Converse = async (_system, messages) => {
      calls++;
      const opening = String(messages[0].content);
      const ids = [...opening.matchAll(/^([kp]-[\w-]+) \|/gm)].map((m) => m[1]);
      if (messages.length === 1) {
        return {
          stop_reason: 'tool_use',
          content: [
            { type: 'tool_use', id: 'a', name: 'look', input: {} },
            { type: 'tool_use', id: 'b', name: 'place_cluster', input: { ids: ids.slice(0, 3), x: 6, y: 6, radius: 4, count: 4 } },
            { type: 'tool_use', id: 'c', name: 'place_prop', input: { id: 'not-a-prop', x: 0, y: 0 } },
            { type: 'tool_use', id: 'd', name: 'place_prop', input: { id: ids[0], x: 999, y: 999 } },
          ] as Block[],
        };
      }
      return {
        stop_reason: 'tool_use',
        content: [
          { type: 'tool_use', id: 'e', name: 'check_route', input: {} },
          { type: 'tool_use', id: 'f', name: 'finish', input: { story: 'A camp round a fire.' } },
        ] as Block[],
      };
    };
    const result = await dressMap(inp, { converse });
    expect(calls).toBeGreaterThan(result.scenes.length);
    expect(result.scenes.some((s) => s.by === 'ai' && s.story === 'A camp round a fire.')).toBe(true);
    expect(result.scenes.some((s) => s.rejected > 0)).toBe(true);
    checkPlacements(inp, result.objects);
  });

  it('stops asking after a missing key and dresses the rest by rules', async () => {
    let calls = 0;
    const converse: Converse = async () => {
      calls++;
      throw new Error('500: ANTHROPIC_API_KEY is not set for the Worker');
    };
    const result = await dressMap(input(5), { converse });
    expect(calls).toBe(1);
    expect(result.scenes.every((s) => s.by === 'rules')).toBe(true);
    expect(result.scenes[0].note).toMatch(/ANTHROPIC_API_KEY/);
  });

  it('tools place in lines, explain misses and take props back', () => {
    const inp = input(9);
    const board = new Board(inp);
    const scene = planScenes(board, inp.density)[0];
    const tools = new SceneTools(board, scene, library, new Map(), 1);
    const fence = library.find((m) => m.kind === 'prop' && m.where !== 'in' && /gravestone|tombstone|grave/i.test(m.name) && Math.max(...(m.footprint ?? [1, 1])) === 1)!;
    expect(fence).toBeTruthy();
    const line = tools.run('place_line', { id: fence.id, x0: 0, y0: 0, x1: scene.x1 - scene.x0 - 1, y1: 0, gap: 2 });
    expect(line.text).toMatch(/placed \d+/);
    const before = tools.placed.length;
    const miss = tools.run('place_prop', { id: fence.id, x: -5, y: -5 });
    expect(miss.error).toBe(true);
    if (before) {
      const first = tools.placed[0];
      const removed = tools.run('remove_at', { x: first.x - scene.x0, y: first.y - scene.y0 });
      expect(removed.error).toBeFalsy();
      expect(tools.placed.length).toBe(before - 1);
      expect(board.isOpen(first.x, first.y, first.fw, first.fd)).toBe(true);
    }
    expect(tools.run('check_route', {}).text).toMatch(/open/);
  });
});
