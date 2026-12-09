import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { registerLibraryProps } from '../battle/libraryProps';
import { battleStepCost, EDGE, tacticalOf } from '../battle/tactical';
import { Board } from '../dress/board';
import { doorsAt, structurePieces, toggleDoor, wallPieces } from '../dress/build';
import { planScenes } from '../dress/scenes';
import { SceneTools } from '../dress/tools';
import { DEFAULT_BATTLE_PARAMS, generateBattlemap } from '../gen/battlemap';
import type { LibraryModel } from '../render/library';
import { Biome } from '../terrain/biomes';

const library: LibraryModel[] = JSON.parse(fs.readFileSync(new URL('../../../../public/models/library/index.json', import.meta.url), 'utf8')).models;
const byId = new Map(library.map((m) => [m.id, m]));
registerLibraryProps((model) => byId.get(model.slice(4)));

/** An open field with nothing on it, 12 squares a side. */
function field() {
  const map = generateBattlemap({ ...DEFAULT_BATTLE_PARAMS, seed: 5, biome: Biome.Grassland, layout: 'open' as never, density: 0, size: DEFAULT_BATTLE_PARAMS.size });
  const W = map.terrain.width;
  map.terrain.biomes.fill(Biome.Grassland);
  map.terrain.heights.fill(map.terrain.heights[0]);
  return { terrain: map.terrain, W };
}

const asProps = (pieces: { prop: { x: number; y: number; rot: number; data: { model: string; scale: number } } }[]) =>
  pieces.map((p) => ({ x: p.prop.x, y: p.prop.y, model: p.prop.data.model, scale: 1, rot: p.prop.rot }));

describe('buildings', () => {
  it('lays a floor on every square and walls all round, with the openings asked for', () => {
    const pieces = structurePieces(library, 'm', 2, 2, 4, 3, 'wood', [{ side: 's', at: 1, kind: 'door' }, { side: 'n', at: 2, kind: 'window' }]);
    expect(pieces.filter((p) => p.kind === 'floor')).toHaveLength(12);
    expect(pieces.filter((p) => p.side)).toHaveLength(2 * (4 + 3));
    expect(pieces.find((p) => p.side === 's' && p.x === 3)?.kind).toBe('door');
    expect(pieces.find((p) => p.side === 'n' && p.x === 4)?.kind).toBe('window');
  });

  it('walls stop a step across their edge; doorways let it through; windows let sight through', () => {
    const { terrain, W } = field();
    const pieces = structurePieces(library, 'm', 2, 2, 3, 3, 'wood', [{ side: 'w', at: 1, kind: 'doorway' }, { side: 'e', at: 1, kind: 'window' }]);
    const t = tacticalOf(terrain, asProps(pieces));
    const step = battleStepCost(t);
    const i = (x: number, y: number) => y * W + x;
    expect(step(i(3, 1), i(3, 2), false)).toBe(Infinity); // through the north wall
    expect(step(i(1, 3), i(2, 3), false)).toBeLessThan(Infinity); // in by the doorway
    expect(step(i(5, 3), i(4, 3), false)).toBe(Infinity); // not in by the window
    expect(t.wallSight[i(4, 3)] & EDGE.e).toBe(0); // but you can see through it
    expect(t.wallSight[i(4, 2)] & EDGE.e).toBe(EDGE.e);
    expect(step(i(1, 1), i(2, 2), true)).toBe(Infinity); // nor round the corner
  });

  it('opens and shuts doors by swapping the piece', () => {
    const { terrain, W } = field();
    const pieces = structurePieces(library, 'm', 2, 2, 3, 3, 'wood', [{ side: 's', at: 1, kind: 'door' }]);
    const objects = pieces.map((p, n) => ({ ...p.prop, id: `o${n}` }));
    const lookup = (m: string) => byId.get(m.slice(4));
    const found = doorsAt(objects, lookup, 3, 5); // the square outside the door
    expect(found).toHaveLength(1);
    const open = toggleDoor(library, lookup(found[0].data.model)!)!;
    expect(open.part).toBe('doorway');
    expect(toggleDoor(library, open)?.part).toBe('door');
    const shut = tacticalOf(terrain, objects.map((o) => ({ x: o.x, y: o.y, model: o.data.model, scale: 1, rot: o.rot })));
    const opened = tacticalOf(terrain, objects.map((o) => ({ x: o.x, y: o.y, model: o.id === found[0].id ? `lib:${open.id}` : o.data.model, scale: 1, rot: o.rot })));
    expect(battleStepCost(shut)(5 * W + 3, 4 * W + 3, false)).toBe(Infinity);
    expect(battleStepCost(opened)(5 * W + 3, 4 * W + 3, false)).toBeLessThan(Infinity);
  });

  it('runs interior walls between rooms with doorways', () => {
    const wall = wallPieces(library, 'm', 4, 2, 4, 5, 'wood', [1]);
    expect(wall).toHaveLength(3);
    expect(wall.every((p) => p.x === 3 && p.side === 'e')).toBe(true);
    expect(wall[1].kind).toBe('doorway');
  });

  it('the dresser builds, splits rooms, and keeps indoor furniture indoors', () => {
    const map = generateBattlemap({ ...DEFAULT_BATTLE_PARAMS, seed: 21, biome: Biome.Grassland, layout: 'open' as never, density: 0.1 });
    const inp = { mapId: 'm', terrain: map.terrain, tactical: tacticalOf(map.terrain, map.props), zones: map.zones, biome: Biome.Grassland, layout: 'open', density: 0.1, seed: 21, props: [], tokens: [], library };
    const board = new Board(inp);
    const scene = { name: 'Your request', role: 'request' as const, x0: 0, y0: 0, x1: board.width, y1: board.height, budget: 30 };
    const tools = new SceneTools(board, scene, library, new Map(), 3);
    // Find a clear 6 by 4 patch for the cabin.
    let spot: [number, number] | undefined;
    for (let y = 0; y + 4 <= board.height && !spot; y++) for (let x = 0; x + 6 <= board.width && !spot; x++) if (board.isOpen(x, y, 6, 4)) spot = [x, y];
    expect(spot).toBeTruthy();
    const [x, y] = spot!;
    expect(tools.run('build_structure', { x, y, w: 6, h: 4, openings: [] }).error).toBe(true); // no way in
    expect(tools.run('build_structure', { x, y, w: 6, h: 4, openings: [{ side: 's', at: 2, kind: 'door' }, { side: 'n', at: 1, kind: 'window' }] }).error).toBeFalsy();
    expect(tools.run('add_wall', { x0: x + 3, y0: y, x1: x + 3, y1: y + 4, doorways: [2] }).error).toBeFalsy();
    const bed = library.find((m) => m.id === 'k-home-bedsingle') ?? library.find((m) => m.group === 'home' && /bed/.test(m.name))!;
    expect(tools.run('place_prop', { id: bed.id, x: x + 4, y: y + 1, turns: 0 }).error).toBeFalsy();
    const outside = tools.run('place_prop', { id: bed.id, x: x, y: y + 5, turns: 0 });
    expect(outside.error).toBe(true);
    expect(outside.text).toMatch(/floor squares|isn't open|outside/);
    expect(tools.placed.filter((p) => p.piece).length).toBeGreaterThan(24 + 20);
  });
});
