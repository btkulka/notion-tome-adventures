import { describe, expect, it } from 'vitest';
import { BATTLE_BASE_STEP, ELEVATION_PER_STEP } from '../constants';
import { battleStepCost, CLIMB, tacticalOf } from '../battle/tactical';
import { DUNGEON_WALL_STEPS, generateDungeon, type GeneratedDungeon } from '../gen/dungeon';
import { aStar, NEIGHBORS_8 } from '../gen/pathfind';
import { Biome } from '../terrain/biomes';
import type { DungeonGenParams, DungeonLink, DungeonRoom } from '../types';
import { battleVisibility } from '../vision/battle';

const dungeon = (rooms: DungeonRoom[], links: DungeonLink[], overrides: Partial<DungeonGenParams> = {}): DungeonGenParams => ({ seed: 4242, layout: 'dungeon', rooms, links, ...overrides });

/** A chain of eight rooms with four branches off it: worked rooms, caves, rooms up and down, a wide hall. */
const CHAIN: DungeonRoom[] = [
  { id: '1', name: 'Gatehouse', w: 6, h: 5 },
  { id: '2', w: 4, h: 4 },
  { id: '3', w: 8, h: 6, level: 2 },
  { id: '4', w: 5, h: 5, shape: 'cave' },
  { id: '5', w: 3, h: 7 },
  { id: '6', w: 10, h: 8, shape: 'cave', level: -2 },
  { id: '7', w: 4, h: 3, level: 1 },
  { id: '8', name: 'Crypt', w: 7, h: 7, level: -1 },
  { id: 'A1', w: 2, h: 2 },
  { id: 'A2', w: 5, h: 4, level: 2 },
  { id: 'B1', w: 9, h: 9, shape: 'cave' },
  { id: 'B2', w: 1, h: 1 },
];
const CHAIN_LINKS: DungeonLink[] = [
  { from: '1', to: '2' }, { from: '2', to: '3', width: 2 }, { from: '3', to: '4' }, { from: '4', to: '5' },
  { from: '5', to: '6' }, { from: '6', to: '7', width: 2 }, { from: '7', to: '8' },
  { from: '2', to: 'A1' }, { from: 'A1', to: 'A2' }, { from: '5', to: 'B1' }, { from: 'B1', to: 'B2' },
];

/** A module's own layout: three rooms in a row and one below. */
const MODULE: DungeonRoom[] = [
  { id: 'a', w: 5, h: 4, at: [10, 20] },
  { id: 'b', w: 4, h: 4, at: [19, 20] },
  { id: 'c', w: 6, h: 5, at: [27, 19], level: -2 },
  { id: 'd', w: 4, h: 6, at: [11, 28], shape: 'cave' },
];
const MODULE_LINKS: DungeonLink[] = [{ from: 'a', to: 'b' }, { from: 'b', to: 'c', width: 2 }, { from: 'a', to: 'd' }];

const room = (d: GeneratedDungeon, id: string) => d.rooms.find((r) => r.id === id)!;

/** Whether a fighter can walk from a cell of one room to a cell of another. */
function walkable(d: GeneratedDungeon, from: string, to: string): boolean {
  const W = d.width;
  const t = tacticalOf(d.terrain, d.props);
  const [a, b] = [room(d, from).cells[0], room(d, to).cells[0]];
  return !!aStar({ width: W, height: d.height, start: [a % W, Math.floor(a / W)], goal: [b % W, Math.floor(b / W)], stepCost: battleStepCost(t), minStepCost: 1 });
}

/** Checks every dungeon must pass: floor and rock where they should be, inside the map. */
function expectSound(d: GeneratedDungeon) {
  const { terrain, width: W, height: H } = d;
  expect([terrain.width, terrain.height, terrain.local]).toEqual([W, H, true]);
  expect(W).toBeGreaterThanOrEqual(16);
  expect(H).toBeGreaterThanOrEqual(16);
  expect(Math.max(W, H)).toBeLessThanOrEqual(128);
  const floor = new Set<number>(d.corridors);
  const owned = new Set<number>();
  for (const r of d.rooms) {
    for (const c of r.cells) {
      // No two rooms share a cell, and each keeps to its box.
      expect(owned.has(c)).toBe(false);
      owned.add(c);
      floor.add(c);
      const [x, y] = [c % W, Math.floor(c / W)];
      expect(x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h).toBe(true);
    }
  }
  for (const c of d.corridors) expect(owned.has(c)).toBe(false);
  let lowestRock = Infinity;
  let highestFloor = -Infinity;
  for (let i = 0; i < W * H; i++) {
    const [x, y] = [i % W, Math.floor(i / W)];
    expect(terrain.elevation![i]).toBe(terrain.heights[i] * ELEVATION_PER_STEP);
    if (floor.has(i)) {
      expect(x > 0 && y > 0 && x < W - 1 && y < H - 1).toBe(true);
      expect(terrain.paving![i]).toBeGreaterThan(0);
      highestFloor = Math.max(highestFloor, terrain.heights[i]);
    } else {
      expect(terrain.paving![i]).toBe(0);
      lowestRock = Math.min(lowestRock, terrain.heights[i]);
    }
  }
  // Rock stands a wall's height over every floor.
  if (floor.size) expect(lowestRock - highestFloor).toBeGreaterThanOrEqual(DUNGEON_WALL_STEPS);
  // Rooms keep a cell of rock between them: no floor of one touches another's, even at a corner.
  const of = new Map<number, string>();
  for (const r of d.rooms) for (const c of r.cells) of.set(c, r.id);
  for (const [c, id] of of) {
    for (const [dx, dy] of NEIGHBORS_8) {
      const other = of.get(c + dy * W + dx);
      expect(other === undefined || other === id).toBe(true);
    }
  }
}

describe('generateDungeon', () => {
  it('lays out a chain of rooms with branches, every link walkable', () => {
    for (const seed of [1, 77, 4242, 90210, 123456789]) {
      const d = generateDungeon(dungeon(CHAIN, CHAIN_LINKS, { seed }));
      expect(d.warnings, `seed ${seed}`).toEqual([]);
      expectSound(d);
      expect(d.rooms.map((r) => r.id)).toEqual(CHAIN.map((r) => r.id));
      for (const r of d.rooms) expect(r.cells.length).toBeGreaterThan(0);
      expect(room(d, '1').name).toBe('Gatehouse');
      expect(d.corridors.length).toBeGreaterThan(CHAIN_LINKS.length);
      for (const l of CHAIN_LINKS) expect(walkable(d, l.from, l.to), `seed ${seed}: ${l.from} to ${l.to}`).toBe(true);
    }
  });

  it('stands rooms at their levels and worked rooms as full cobbled boxes', () => {
    const d = generateDungeon(dungeon(CHAIN, CHAIN_LINKS));
    for (const spec of CHAIN) {
      const r = room(d, spec.id);
      for (const c of r.cells) expect(d.terrain.heights[c]).toBe(BATTLE_BASE_STEP + (spec.level ?? 0));
      if (spec.shape === 'cave') {
        expect(r.cells.length).toBeLessThan(spec.w * spec.h);
        expect(r.cells.length).toBeGreaterThan(spec.w * spec.h * 0.5);
        for (const c of r.cells) expect(d.terrain.paving![c]).toBe(1);
      } else {
        expect(r.cells.length).toBe(spec.w * spec.h);
        for (const c of r.cells) expect(d.terrain.paving![c]).toBe(2);
      }
    }
    expect(d.terrain.biomes.every((b) => b === Biome.Mountain)).toBe(true);
  });

  it('keeps a cave in one piece', () => {
    const d = generateDungeon(dungeon([{ id: 'cave', w: 30, h: 22, shape: 'cave' }], []));
    const cells = new Set(room(d, 'cave').cells);
    const seen = new Set([room(d, 'cave').cells[0]]);
    const queue = [...seen];
    for (let head = 0; head < queue.length; head++) {
      for (const step of [1, -1, d.width, -d.width]) {
        const n = queue[head] + step;
        if (cells.has(n) && !seen.has(n)) {
          seen.add(n);
          queue.push(n);
        }
      }
    }
    expect(seen.size).toBe(cells.size);
  });

  it('makes the same dungeon from the same params, and another from another seed', () => {
    const a = generateDungeon(dungeon(CHAIN, CHAIN_LINKS));
    const b = generateDungeon(dungeon(CHAIN, CHAIN_LINKS));
    expect(Array.from(b.terrain.heights)).toEqual(Array.from(a.terrain.heights));
    expect(Array.from(b.terrain.paving!)).toEqual(Array.from(a.terrain.paving!));
    expect(b.rooms).toEqual(a.rooms);
    expect(b.corridors).toEqual(a.corridors);
    expect(b.props).toEqual(a.props);
    expect(b.zones).toEqual(a.zones);
    const c = generateDungeon(dungeon(CHAIN, CHAIN_LINKS, { seed: 5 }));
    expect(c.rooms.map((r) => [r.x, r.y])).not.toEqual(a.rooms.map((r) => [r.x, r.y]));
  });

  it("keeps the module's own layout when every room has a place", () => {
    const d = generateDungeon(dungeon(MODULE, MODULE_LINKS));
    expect(d.warnings).toEqual([]);
    expectSound(d);
    const a = room(d, 'a');
    for (const spec of MODULE) {
      const r = room(d, spec.id);
      expect([r.x - a.x, r.y - a.y]).toEqual([spec.at![0] - MODULE[0].at![0], spec.at![1] - MODULE[0].at![1]]);
    }
    // The smallest x and y sit a two-cell margin in; the map is the bounding box and its margin, and needn't be square.
    expect(Math.min(...d.rooms.map((r) => r.x))).toBe(2);
    expect(Math.min(...d.rooms.map((r) => r.y))).toBe(2);
    expect([d.width, d.height]).toEqual([27, 19]);
    for (const l of MODULE_LINKS) expect(walkable(d, l.from, l.to), `${l.from} to ${l.to}`).toBe(true);
  });

  it('moves a placed room that overlaps another, and says so', () => {
    const rooms: DungeonRoom[] = [...MODULE, { id: 'e', w: 4, h: 4, at: [12, 21] }];
    const d = generateDungeon(dungeon(rooms, [...MODULE_LINKS, { from: 'a', to: 'e' }]));
    expect(d.warnings).toEqual(['Room "e" overlapped another and was moved.']);
    expectSound(d);
    expect(walkable(d, 'a', 'e')).toBe(true);
  });

  it('places a room no link reaches, and warns of it', () => {
    const d = generateDungeon(dungeon([...CHAIN, { id: 'lost', w: 4, h: 4 }], CHAIN_LINKS));
    expect(d.warnings).toEqual(['Room "lost" isn\'t linked to the entrance.']);
    expectSound(d);
    expect(room(d, 'lost').cells.length).toBe(16);
    expect(walkable(d, '1', 'lost')).toBe(false);
  });

  it('warns of bad input rather than throwing', () => {
    const d = generateDungeon(dungeon(
      [{ id: '1', w: 5, h: 5 }, { id: '1', w: 9, h: 9 }, { id: '2', w: 999, h: Number.NaN }, { id: '3', w: -4, h: 0.4, level: 99 }],
      [{ from: '1', to: '2' }, { from: '1', to: 'nowhere' }, { from: '2', to: '2' }, { from: '2', to: '3' }],
      { entrance: 'missing', seed: Number.NaN, biome: 999 }
    ));
    expectSound(d);
    expect(d.rooms.map((r) => [r.id, r.w, r.h])).toEqual([['1', 5, 5], ['2', 40, 4], ['3', 1, 1]]);
    expect(d.terrain.heights[room(d, '3').cells[0]]).toBe(BATTLE_BASE_STEP + 2);
    expect(d.terrain.biomes[0]).toBe(Biome.Mountain);
    expect(d.warnings).toHaveLength(4);
    expect(d.warnings.join(' ')).toMatch(/more than once.*nowhere.*linked to itself.*entrance "missing"/);
    expect(walkable(d, '1', '3')).toBe(true);

    const empty = generateDungeon(dungeon([], [{ from: 'a', to: 'b' }]));
    expect([empty.width, empty.height, empty.rooms.length, empty.warnings.length]).toEqual([16, 16, 0, 1]);
    expect(() => generateDungeon({} as DungeonGenParams)).not.toThrow();
  });

  it('clips a module too big for a map, and warns', () => {
    const d = generateDungeon(dungeon(
      [{ id: 'near', w: 6, h: 6, at: [0, 0] }, { id: 'edge', w: 10, h: 6, at: [120, 0] }, { id: 'far', w: 6, h: 6, at: [300, 0] }],
      [{ from: 'near', to: 'edge' }, { from: 'edge', to: 'far' }]
    ));
    expectSound(d);
    expect([d.width, d.height]).toEqual([128, 16]);
    expect(room(d, 'far').cells).toEqual([]);
    expect(room(d, 'edge').w).toBe(4);
    expect(d.warnings.some((w) => /cut off/.test(w))).toBe(true);
    expect(d.warnings.some((w) => /Couldn't carve a way from "edge" to "far"/.test(w))).toBe(true);
    expect(walkable(d, 'near', 'edge')).toBe(true);
  });

  it('carves corridors as wide as the link asks, clear of other rooms', () => {
    const rooms: DungeonRoom[] = [{ id: 'w', w: 4, h: 4, at: [0, 0] }, { id: 'e', w: 4, h: 4, at: [14, 0] }];
    const narrow = generateDungeon(dungeon(rooms, [{ from: 'w', to: 'e' }]));
    const wide = generateDungeon(dungeon(rooms, [{ from: 'w', to: 'e', width: 2 }]));
    // Ten cells of rock between them: a straight run, one cell or two across.
    expect(narrow.corridors.length).toBe(10);
    expect(wide.corridors.length).toBe(20);
    expect(new Set(narrow.corridors.map((c) => Math.floor(c / narrow.width))).size).toBe(1);

    // A room in the way is gone round, a cell of rock kept from it.
    const d = generateDungeon(dungeon([...rooms, { id: 'mid', w: 4, h: 8, at: [7, -2] }], [{ from: 'w', to: 'e' }]));
    expect(d.warnings).toEqual(['Room "mid" isn\'t linked to the entrance.']);
    const mid = new Set(room(d, 'mid').cells);
    for (const c of d.corridors) for (const [dx, dy] of NEIGHBORS_8) expect(mid.has(c + dy * d.width + dx)).toBe(false);
    expect(walkable(d, 'w', 'e')).toBe(true);
    expect(walkable(d, 'w', 'mid')).toBe(false);
  });

  it('ramps a corridor a step a cell between rooms at different levels', () => {
    const d = generateDungeon(dungeon(
      [{ id: 'low', w: 4, h: 4, at: [0, 0], level: -2 }, { id: 'high', w: 4, h: 4, at: [12, 0], level: 2 }],
      [{ from: 'low', to: 'high' }]
    ));
    expect(d.warnings).toEqual([]);
    const { heights } = d.terrain;
    const along = [...d.corridors].sort((a, b) => (a % d.width) - (b % d.width)).map((c) => heights[c] - BATTLE_BASE_STEP);
    expect(along).toHaveLength(8);
    expect(along[0]).toBeLessThanOrEqual(-1);
    expect(along[7]).toBeGreaterThanOrEqual(1);
    for (let n = 1; n < along.length; n++) expect(Math.abs(along[n] - along[n - 1])).toBeLessThanOrEqual(1);
    // The rock stands a wall over the highest floor.
    expect(heights[0]).toBe(BATTLE_BASE_STEP + 2 + DUNGEON_WALL_STEPS);
    expect(walkable(d, 'low', 'high')).toBe(true);

    // Too short to ramp gently: still a way a fighter can walk.
    const tight = generateDungeon(dungeon(
      [{ id: 'low', w: 4, h: 4, at: [0, 0], level: -2 }, { id: 'high', w: 4, h: 4, at: [5, 0], level: 2 }],
      [{ from: 'low', to: 'high', width: 2 }]
    ));
    expect(tight.warnings).toEqual([]);
    expect(walkable(tight, 'low', 'high')).toBe(true);
  });

  it("doesn't make the floor beside a wall difficult terrain", () => {
    for (const d of [generateDungeon(dungeon(CHAIN, CHAIN_LINKS)), generateDungeon(dungeon(MODULE, MODULE_LINKS))]) {
      const { width: W, terrain } = d;
      const bare = tacticalOf(terrain, []);
      const floor = [...d.rooms.flatMap((r) => r.cells), ...d.corridors];
      const isFloor = new Set(floor);
      let besideWall = 0;
      for (const c of floor) {
        expect(bare.blocked[c]).toBe(0);
        const x = c % W;
        const y = Math.floor(c / W);
        const wall = NEIGHBORS_8.some(([dx, dy]) => !isFloor.has((y + dy) * W + x + dx));
        // Level floor is open going, wall or no wall; only a steep ramp may be rough.
        const steep = NEIGHBORS_8.some(([dx, dy]) => isFloor.has((y + dy) * W + x + dx) && Math.abs(terrain.heights[(y + dy) * W + x + dx] - terrain.heights[c]) >= 2);
        if (wall) besideWall++;
        if (!steep) expect(bare.rough[c]).toBe(0);
      }
      expect(besideWall).toBeGreaterThan(40);
      // Rooms themselves are level, caves included; with a cave's rubble on it, most of its floor is still open.
      const t = tacticalOf(terrain, d.props);
      for (const r of d.rooms) {
        for (const c of r.cells) expect(bare.rough[c]).toBe(0);
        expect(r.cells.filter((c) => t.rough[c]).length).toBeLessThanOrEqual(Math.max(0, Math.min(4, Math.floor(r.cells.length / 20))));
      }
      // The rock can't be walked onto.
      const step = battleStepCost(t);
      for (const c of floor) for (const s of [1, -1, W, -W]) if (!isFloor.has(c + s)) expect(step(c, c + s, false)).toBe(Infinity);
    }
  });

  it('leaves outdoor ground at the foot of a cliff rough unless it is paved', () => {
    const d = generateDungeon(dungeon([{ id: 'a', w: 4, h: 4 }], []));
    const c = room(d, 'a').cells[0];
    expect(d.terrain.heights[c - 1] - d.terrain.heights[c]).toBeGreaterThanOrEqual(CLIMB);
    expect(tacticalOf(d.terrain, []).rough[c]).toBe(0);
    d.terrain.paving![c] = 0;
    expect(tacticalOf(d.terrain, []).rough[c]).toBe(1);
  });

  it('starts the party in the entrance room and the foes in the room farthest from it', () => {
    const d = generateDungeon(dungeon(CHAIN, CHAIN_LINKS));
    const t = tacticalOf(d.terrain, d.props);
    expect(d.zones.party.length).toBeGreaterThan(0);
    expect(d.zones.party.length).toBeLessThanOrEqual(14);
    expect(d.zones.foes.length).toBeGreaterThan(0);
    const entrance = new Set(room(d, '1').cells);
    for (const c of d.zones.party) expect(entrance.has(c)).toBe(true);
    // One of the chain's ends, and all of them in it.
    const lair = d.rooms.find((r) => r.cells.includes(d.zones.foes[0]))!;
    expect(['8', 'A2', 'B2']).toContain(lair.id);
    for (const c of d.zones.foes) expect(lair.cells.includes(c)).toBe(true);
    for (const c of [...d.zones.party, ...d.zones.foes]) expect([t.blocked[c], t.rough[c]]).toEqual([0, 0]);

    const other = generateDungeon(dungeon(CHAIN, CHAIN_LINKS, { entrance: '8' }));
    const crypt = new Set(room(other, '8').cells);
    for (const c of other.zones.party) expect(crypt.has(c)).toBe(true);
    expect(other.zones.foes.some((c) => crypt.has(c))).toBe(false);

    // One room: the two sides share it, apart.
    const one = generateDungeon(dungeon([{ id: 'hall', w: 8, h: 6 }], []));
    expect(one.zones.party.length).toBeGreaterThan(0);
    expect(one.zones.foes.length).toBeGreaterThan(0);
    expect(one.zones.foes.some((c) => one.zones.party.includes(c))).toBe(false);
  });

  it('hides a room behind its rock until someone stands in the way in', () => {
    const d = generateDungeon(dungeon(MODULE, MODULE_LINKS));
    const W = d.width;
    const t = tacticalOf(d.terrain, d.props);
    const [a, b, c, cave] = [room(d, 'a'), room(d, 'b'), room(d, 'c'), room(d, 'd')];
    const from = (cell: number) => battleVisibility(t, [{ x: cell % W, y: Math.floor(cell / W), cells: 1, darkvision: 0, light: 'None' }], { night: false, weather: 'clear' });
    // From a corner of a room, all of it is in sight.
    const inA = from(a.cells[0]);
    expect(a.cells.every((i) => inA[i])).toBe(true);
    // From the cave below, the rooms along the passage above are behind rock, though one lies lower.
    const inCave = from(cave.cells[0]);
    expect(b.cells.some((i) => inCave[i])).toBe(false);
    expect(c.cells.some((i) => inCave[i])).toBe(false);
    // Nothing is seen past the first rock a line meets: only floor, and rock that touches floor.
    const floor = new Set([...d.rooms.flatMap((r) => r.cells), ...d.corridors]);
    // Rock hides rock: next to none of it shows beyond the walls' own faces (a line can graze a corner).
    let deep = 0;
    for (let i = 0; i < inA.length; i++) {
      if (!inA[i] || floor.has(i)) continue;
      const [x, y] = [i % W, Math.floor(i / W)];
      if (!NEIGHBORS_8.some(([dx, dy]) => floor.has((y + dy) * W + x + dx))) deep++;
    }
    expect(deep).toBeLessThan(20);
  });
});
