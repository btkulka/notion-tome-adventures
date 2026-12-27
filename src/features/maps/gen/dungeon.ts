/**
 * Seeded dungeon generator: rooms and corridors carved out of solid rock, from
 * the room list of an adventure module. Pure, like the battle map generator:
 * the same params always make the same dungeon, and bad input is clamped and
 * warned about, never thrown on.
 *
 * It is an ordinary battle map (5 ft a cell). The rock stands a wall's height
 * above the floor, so it stops a step (battle/tactical.ts CLIMB) and sight
 * (vision/battle.ts) with nothing standing on it. Worked stone is cobbled
 * (paving 2), caves and the ways between them worn earth (paving 1).
 */
import { createNoise2D } from 'simplex-noise';
import { BATTLE_BASE_STEP, ELEVATION_PER_STEP } from '../constants';
import { kitEntry, kitModels } from '../battle/kit';
import { CLIMB } from '../battle/tactical';
import { Biome, BIOMES, isWater, type BiomeId } from '../terrain/biomes';
import { createTerrain } from '../terrain/codec';
import type { BattleZones, DungeonGenParams, DungeonLink, DungeonRoom, TerrainGrid } from '../types';
import type { PropSpec } from './battlemap';
import { aStar, NEIGHBORS_8 } from './pathfind';
import { mulberry32 } from '@btkulka/map-engine/core';

export type { DungeonGenParams, DungeonLink, DungeonRoom };

/** A room as it stands on the map: its box, and its floor cells (y * width + x). */
export interface PlacedRoom {
  id: string;
  name?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cells: number[];
}

export interface GeneratedDungeon {
  terrain: TerrainGrid;
  width: number;
  height: number;
  /** A little rubble in caves; nothing else stands in a dungeon until it is dressed. */
  props: PropSpec[];
  /** The party in the entrance room; the foes in the room farthest from it by the corridors. */
  zones: BattleZones;
  rooms: PlacedRoom[];
  /** Corridor floor cells. */
  corridors: number[];
  /** What was wrong with the input, or couldn't be done: unknown rooms, rooms moved apart, links not carved. */
  warnings: string[];
}

/** Cells of rock kept between the rooms and the map's edge. */
const MARGIN = 2;
/** A dungeon map's sides, in cells, at least and at most. */
const MIN_SIDE = 16;
const MAX_SIDE = 128;
/** A room's sides, in cells, at most. */
const MAX_ROOM = 40;
/** Steps the rock stands above the highest floor: 10 ft. */
export const DUNGEON_WALL_STEPS = 4;
/** Steps a room may stand above or below the dungeon's floor. */
const MAX_LEVEL = 2;
/** Cells each side starts on, at most. */
const PARTY_CELLS = 14;
const FOE_CELLS = 20;

/** Corridor costs for the carve: rock, a room's own floor, a corridor already cut (cheapest, so they merge). */
const COST = { rock: 1, room: 0.5, corridor: 0.4, bend: 0.2 };

const E = ELEVATION_PER_STEP;
const ORTHOGONAL: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

interface Room {
  id: string;
  name?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  level: number;
  cave: boolean;
  fixed: boolean;
}

/** A whole number within lo..hi, or the fallback when it isn't a number at all. */
function whole(v: unknown, lo: number, hi: number, fallback: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
}

export function generateDungeon(params: DungeonGenParams): GeneratedDungeon {
  const warnings: string[] = [];
  const seed = whole(params?.seed, 0, 0xffffffff, 0) >>> 0;
  const rand = mulberry32(seed);
  const biome = (BIOMES[params?.biome as BiomeId] && !isWater(params.biome as number) ? params.biome : Biome.Mountain) as BiomeId;

  // The rooms, cleaned: whole sizes within bounds, one of each id.
  const rooms: Room[] = [];
  const byId = new Map<string, number>();
  const given = Array.isArray(params?.rooms) ? params.rooms : [];
  for (const r of given) {
    const id = String(r?.id ?? '');
    if (byId.has(id)) {
      warnings.push(`Room "${id}" is listed more than once; the first is kept.`);
      continue;
    }
    const at = Array.isArray(r.at) && Number.isFinite(Number(r.at[0])) && Number.isFinite(Number(r.at[1])) ? r.at : null;
    byId.set(id, rooms.length);
    rooms.push({
      id, name: r.name, w: whole(r.w, 1, MAX_ROOM, 4), h: whole(r.h, 1, MAX_ROOM, 4),
      x: at ? whole(at[0], -100000, 100000, 0) : 0, y: at ? whole(at[1], -100000, 100000, 0) : 0,
      level: whole(r.level, -MAX_LEVEL, MAX_LEVEL, 0), cave: r.shape === 'cave', fixed: !!at,
    });
  }
  if (!rooms.length) {
    warnings.push('The dungeon has no rooms.');
    const terrain = solidRock(MIN_SIDE, MIN_SIDE, biome, BATTLE_BASE_STEP + DUNGEON_WALL_STEPS);
    return { terrain, width: MIN_SIDE, height: MIN_SIDE, props: [], zones: { party: [], foes: [] }, rooms: [], corridors: [], warnings };
  }

  // The links, as pairs of room numbers; what names no room, or one room twice, is dropped.
  const links: { a: number; b: number; wide: boolean }[] = [];
  const linked = new Set<number>();
  for (const l of Array.isArray(params.links) ? params.links : []) {
    const a = byId.get(String(l?.from ?? ''));
    const b = byId.get(String(l?.to ?? ''));
    if (a === undefined || b === undefined) {
      warnings.push(`A link from "${l?.from}" to "${l?.to}" names a room that isn't in the dungeon.`);
      continue;
    }
    if (a === b) {
      warnings.push(`Room "${rooms[a].id}" is linked to itself.`);
      continue;
    }
    const key = Math.min(a, b) * rooms.length + Math.max(a, b);
    if (linked.has(key)) continue;
    linked.add(key);
    links.push({ a, b, wide: l.width === 2 });
  }
  const beside: number[][] = rooms.map(() => []);
  for (const { a, b } of links) {
    beside[a].push(b);
    beside[b].push(a);
  }

  let entrance = 0;
  if (params.entrance !== undefined) {
    const n = byId.get(String(params.entrance));
    if (n === undefined) warnings.push(`The entrance "${params.entrance}" isn't a room of the dungeon; the first room is used.`);
    else entrance = n;
  }

  // Rooms the links reach from the entrance, in the order a walk outward finds them.
  const reached = [entrance];
  const seen = new Set(reached);
  for (let head = 0; head < reached.length; head++) {
    for (const n of beside[reached[head]]) {
      if (seen.has(n)) continue;
      seen.add(n);
      reached.push(n);
    }
  }
  rooms.forEach((r, n) => {
    if (!seen.has(n)) warnings.push(`Room "${r.id}" isn't linked to the entrance.`);
  });

  // --- Placement ------------------------------------------------------------

  const placed: Room[] = [];
  /** Whether a room's box, with `gap` cells of rock round it, meets one already placed. */
  const clashes = (r: Room, x: number, y: number, gap: number) =>
    placed.some((o) => o !== r && x < o.x + o.w + gap && o.x < x + r.w + gap && y < o.y + o.h + gap && o.y < y + r.h + gap);
  /** Sets a room beside another: sides tried in a seeded order, sliding along and pushing outward until it's clear. */
  const placeBeside = (r: Room, anchor: Room, gap: number) => {
    const sides = [0, 1, 2, 3];
    for (let i = sides.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [sides[i], sides[j]] = [sides[j], sides[i]];
    }
    const rock = 2 + Math.floor(rand() * 3);
    const midX = anchor.x + Math.floor((anchor.w - r.w) / 2);
    const midY = anchor.y + Math.floor((anchor.h - r.h) / 2);
    for (let push = 0; push < 400; push++) {
      for (const side of sides) {
        for (let k = 0; k <= push * 2; k++) {
          for (const slide of k ? [k, -k] : [0]) {
            const out = rock + push;
            const x = side === 0 ? anchor.x + anchor.w + out : side === 2 ? anchor.x - r.w - out : midX + slide;
            const y = side === 1 ? anchor.y + anchor.h + out : side === 3 ? anchor.y - r.h - out : midY + slide;
            if (clashes(r, x, y, gap)) continue;
            r.x = x;
            r.y = y;
            placed.push(r);
            return;
          }
        }
      }
    }
    // Never in practice: far to the east of everything.
    r.x = Math.max(...placed.map((o) => o.x + o.w)) + rock;
    r.y = anchor.y;
    placed.push(r);
  };
  /** The placed room whose middle is nearest a point. */
  const nearest = (x: number, y: number) =>
    placed.reduce((best, o) => (Math.hypot(o.x + o.w / 2 - x, o.y + o.h / 2 - y) < Math.hypot(best.x + best.w / 2 - x, best.y + best.h / 2 - y) ? o : best));

  if (rooms.every((r) => r.fixed)) {
    // The module's own layout. Rooms that would touch or overlap one before them are moved beside a neighbour.
    const moved: number[] = [];
    rooms.forEach((r, n) => {
      if (clashes(r, r.x, r.y, 1)) moved.push(n);
      else placed.push(r);
    });
    for (const n of moved) {
      const r = rooms[n];
      const neighbour = beside[n].map((m) => rooms[m]).find((o) => placed.includes(o));
      placeBeside(r, neighbour ?? nearest(r.x + r.w / 2, r.y + r.h / 2), 1);
      warnings.push(`Room "${r.id}" overlapped another and was moved.`);
    }
  } else {
    if (rooms.some((r) => r.fixed)) warnings.push('Only some rooms have a place on the module\'s map; the dungeon was laid out afresh.');
    rooms[entrance].x = 0;
    rooms[entrance].y = 0;
    placed.push(rooms[entrance]);
    const from = new Map<number, number>();
    for (const n of reached) for (const m of beside[n]) if (!from.has(m)) from.set(m, n);
    for (const n of reached.slice(1)) placeBeside(rooms[n], rooms[from.get(n)!], 2);
    // What no link reaches: beside the room nearest the middle of what's placed, and its own neighbours beside it.
    rooms.forEach((r, n) => {
      if (placed.includes(r)) return;
      const neighbour = beside[n].map((m) => rooms[m]).find((o) => placed.includes(o));
      const x0 = Math.min(...placed.map((o) => o.x));
      const x1 = Math.max(...placed.map((o) => o.x + o.w));
      const y0 = Math.min(...placed.map((o) => o.y));
      const y1 = Math.max(...placed.map((o) => o.y + o.h));
      placeBeside(r, neighbour ?? nearest((x0 + x1) / 2, (y0 + y1) / 2), 2);
    });
  }

  // --- The map: the rooms' bounding box and a margin of rock -------------------

  const minX = Math.min(...rooms.map((r) => r.x));
  const minY = Math.min(...rooms.map((r) => r.y));
  const spanX = Math.max(...rooms.map((r) => r.x + r.w)) - minX + MARGIN * 2;
  const spanY = Math.max(...rooms.map((r) => r.y + r.h)) - minY + MARGIN * 2;
  const W = Math.max(MIN_SIDE, Math.min(MAX_SIDE, spanX));
  const H = Math.max(MIN_SIDE, Math.min(MAX_SIDE, spanY));
  if (spanX > MAX_SIDE || spanY > MAX_SIDE) {
    warnings.push(`The dungeon is ${spanX} × ${spanY} cells, more than a map's ${MAX_SIDE} a side; what lies beyond is cut off.`);
  }
  // A dungeon smaller than the smallest map sits in its middle.
  const shiftX = MARGIN - minX + Math.floor(Math.max(0, MIN_SIDE - spanX) / 2);
  const shiftY = MARGIN - minY + Math.floor(Math.max(0, MIN_SIDE - spanY) / 2);
  for (const r of rooms) {
    r.x += shiftX;
    r.y += shiftY;
  }
  const size = W * H;

  // --- Floors -----------------------------------------------------------------

  /** Room number + 1 on its floor cells. */
  const owner = new Int16Array(size);
  /** Rock touching a room's floor (its skin), by room number + 1: up to two rooms, and a flag for more. */
  const skinA = new Int16Array(size);
  const skinB = new Int16Array(size);
  const skinMany = new Uint8Array(size);
  const corridor = new Uint8Array(size);
  const paving = new Uint8Array(size);

  const out: PlacedRoom[] = rooms.map((r, n) => {
    // The room's box, kept to the map inside its margin.
    const x0 = Math.max(MARGIN, r.x);
    const y0 = Math.max(MARGIN, r.y);
    const x1 = Math.min(W - MARGIN, r.x + r.w);
    const y1 = Math.min(H - MARGIN, r.y + r.h);
    const cells: number[] = [];
    if (x1 <= x0 || y1 <= y0) {
      warnings.push(`Room "${r.id}" lies off the map and was left out.`);
      return { id: r.id, name: r.name, x: Math.max(0, Math.min(W - 1, r.x)), y: Math.max(0, Math.min(H - 1, r.y)), w: 0, h: 0, cells };
    }
    if (x1 - x0 < r.w || y1 - y0 < r.h) warnings.push(`Room "${r.id}" runs off the map and was cut short.`);
    const free = (i: number) => !owner[i];
    if (!r.cave || r.w < 3 || r.h < 3) {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (free(y * W + x)) cells.push(y * W + x);
    } else {
      // A cave: a rounded box with its edge eaten by noise, and only what joins its middle kept.
      const noise = createNoise2D(mulberry32(seed ^ Math.imul(n + 1, 0x9e3779b1)));
      const cx = r.x + r.w / 2;
      const cy = r.y + r.h / 2;
      const inside = (x: number, y: number) => {
        if (x < x0 || y < y0 || x >= x1 || y >= y1 || !free(y * W + x)) return false;
        const dx = Math.abs(x + 0.5 - cx) / (r.w / 2);
        const dy = Math.abs(y + 0.5 - cy) / (r.h / 2);
        return Math.cbrt(dx ** 3 + dy ** 3) + 0.2 * noise(x * 0.37, y * 0.37) < 1;
      };
      const sx = Math.max(x0, Math.min(x1 - 1, Math.floor(cx)));
      const sy = Math.max(y0, Math.min(y1 - 1, Math.floor(cy)));
      const start = sy * W + sx;
      const got = new Set([start]);
      const queue = [start];
      for (let head = 0; head < queue.length; head++) {
        const c = queue[head];
        cells.push(c);
        for (const [dx, dy] of ORTHOGONAL) {
          const nx = (c % W) + dx;
          const ny = Math.floor(c / W) + dy;
          if (!inside(nx, ny) || got.has(ny * W + nx)) continue;
          got.add(ny * W + nx);
          queue.push(ny * W + nx);
        }
      }
      cells.sort((a, b) => a - b);
    }
    for (const c of cells) {
      owner[c] = n + 1;
      paving[c] = r.cave ? 1 : 2;
    }
    return { id: r.id, name: r.name, x: x0, y: y0, w: x1 - x0, h: y1 - y0, cells };
  });

  out.forEach((room, n) => {
    for (const c of room.cells) {
      const cx = c % W;
      const cy = (c - cx) / W;
      for (const [dx, dy] of NEIGHBORS_8) {
        const i = (cy + dy) * W + cx + dx;
        if (owner[i] || skinA[i] === n + 1 || skinB[i] === n + 1) continue;
        if (!skinA[i]) skinA[i] = n + 1;
        else if (!skinB[i]) skinB[i] = n + 1;
        else skinMany[i] = 1;
      }
    }
  });

  /** The floor cell of a room nearest its box's middle: where its corridors make for, and its zone gathers. */
  const hearts = out.map((room) => {
    const cx = room.x + room.w / 2;
    const cy = room.y + room.h / 2;
    let best = -1;
    let bestD = Infinity;
    for (const c of room.cells) {
      const d = Math.hypot((c % W) + 0.5 - cx, Math.floor(c / W) + 0.5 - cy);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    return best;
  });

  // --- Corridors --------------------------------------------------------------

  /** Whether the corridor between rooms a and b (numbers + 1) may cross a cell: rock clear of every other room, or the two rooms themselves. */
  const open = (x: number, y: number, a: number, b: number) => {
    if (x < 1 || y < 1 || x > W - 2 || y > H - 2) return false;
    const i = y * W + x;
    const mine = (o: number) => !o || o === a || o === b;
    return owner[i] ? mine(owner[i]) : !skinMany[i] && mine(skinA[i]) && mine(skinB[i]);
  };
  const carved: { a: number; b: number }[] = [];
  for (const link of links) {
    const { a, b } = link;
    const fail = () => warnings.push(`Couldn't carve a way from "${rooms[a].id}" to "${rooms[b].id}".`);
    if (hearts[a] < 0 || hearts[b] < 0) {
      fail();
      continue;
    }
    const [sx, sy] = [hearts[a] % W, Math.floor(hearts[a] / W)];
    const [gx, gy] = [hearts[b] % W, Math.floor(hearts[b] / W)];
    /** A wide corridor is the path and the cells east, south and south-east of it. */
    const brush = (wide: boolean): [number, number][] => (wide ? [[0, 0], [1, 0], [0, 1], [1, 1]] : [[0, 0]]);
    const route = (wide: boolean) =>
      aStar({
        width: W, height: H, start: [sx, sy], goal: [gx, gy], diagonals: false, minStepCost: COST.corridor,
        stepCost: (_from, to) => {
          const x = to % W;
          const y = (to - x) / W;
          if (!brush(wide).every(([dx, dy]) => open(x + dx, y + dy, a + 1, b + 1))) return Infinity;
          if (owner[to]) return COST.room;
          // aStar keeps no heading, so a turn can't be charged as such: rock off the rows and columns
          // of the two ends costs a little more instead, which keeps a corridor to long straight runs.
          const straight = x === sx || x === gx || y === sy || y === gy;
          return (corridor[to] ? COST.corridor : COST.rock) + (straight ? 0 : COST.bend);
        },
      });
    let wide = link.wide;
    let found = route(wide);
    if (!found && wide) {
      found = route(false);
      if (found) {
        wide = false;
        warnings.push(`The way from "${rooms[a].id}" to "${rooms[b].id}" had room for one cell's width only.`);
      }
    }
    if (!found) {
      fail();
      continue;
    }
    const worn = rooms[a].cave && rooms[b].cave ? 1 : 2;
    for (const [px, py] of found.path) {
      for (const [dx, dy] of brush(wide)) {
        const i = (py + dy) * W + px + dx;
        if (owner[i]) continue;
        corridor[i] = 1;
        paving[i] = Math.max(paving[i], worn);
      }
    }
    carved.push({ a, b });
  }
  const corridors: number[] = [];
  for (let i = 0; i < size; i++) if (corridor[i]) corridors.push(i);

  // --- Heights ----------------------------------------------------------------

  // A corridor's floor ramps between the rooms it joins: midway between the highest and the lowest it
  // could stand at a step a cell from each room, which is a step a cell wherever the corridor is long enough.
  const spread = (sign: 1 | -1) => {
    const v = new Float32Array(size).fill(Infinity);
    const queue: number[] = [];
    out.forEach((room, n) => {
      for (const c of room.cells) {
        v[c] = sign * rooms[n].level;
        queue.push(c);
      }
    });
    for (let head = 0; head < queue.length; head++) {
      const c = queue[head];
      const cx = c % W;
      const cy = (c - cx) / W;
      for (const [dx, dy] of NEIGHBORS_8) {
        const i = (cy + dy) * W + cx + dx;
        if (!corridor[i] || v[c] + 1 >= v[i]) continue;
        v[i] = v[c] + 1;
        queue.push(i);
      }
    }
    return v;
  };
  const upper = spread(1);
  const lower = spread(-1);
  const top = BATTLE_BASE_STEP + DUNGEON_WALL_STEPS + Math.max(0, ...rooms.map((r) => r.level));
  const terrain = solidRock(W, H, biome, top);
  terrain.paving = paving;
  for (let i = 0; i < size; i++) {
    if (!owner[i] && !corridor[i]) continue;
    const level = owner[i] ? rooms[owner[i] - 1].level : Number.isFinite(upper[i]) ? Math.round((upper[i] - lower[i]) / 2) : 0;
    terrain.heights[i] = BATTLE_BASE_STEP + level;
    terrain.elevation![i] = terrain.heights[i] * E;
  }

  // Which floor can be walked to from which: a link whose ends don't share ground is too steep somewhere.
  const ground = new Int32Array(size).fill(-1);
  const steps = (starts: number[], mark: number, dist?: Int32Array) => {
    const queue: number[] = [];
    for (const c of starts) {
      if (ground[c] === mark) continue;
      ground[c] = mark;
      if (dist) dist[c] = 0;
      queue.push(c);
    }
    for (let head = 0; head < queue.length; head++) {
      const c = queue[head];
      for (const [dx, dy] of ORTHOGONAL) {
        const i = c + dy * W + dx;
        if ((!owner[i] && !corridor[i]) || ground[i] === mark || Math.abs(terrain.heights[i] - terrain.heights[c]) >= CLIMB) continue;
        ground[i] = mark;
        if (dist) dist[i] = dist[c] + 1;
        queue.push(i);
      }
    }
  };
  // From the entrance first, counting steps, then whatever it doesn't reach.
  const far = new Int32Array(size).fill(-1);
  steps(out[entrance].cells, 0, far);
  out.forEach((room, n) => {
    if (room.cells.length && ground[room.cells[0]] < 0) steps(room.cells, n + 1);
  });
  for (const { a, b } of carved) {
    if (ground[out[a].cells[0]] !== ground[out[b].cells[0]]) warnings.push(`The way from "${rooms[a].id}" to "${rooms[b].id}" is too steep to walk.`);
  }

  // --- Rubble and starting zones ---------------------------------------------

  // A fallen stone or two against a cave's wall, clear of the ways in. Small enough to climb over.
  const props: PropSpec[] = [];
  const strewn = new Set<number>();
  const fall = mulberry32(seed ^ 0x2bb1e);
  const stones = kitModels(kitEntry('boulder'));
  out.forEach((room, n) => {
    if (!rooms[n].cave) return;
    const edge = room.cells.filter((c) => {
      const cx = c % W;
      const cy = (c - cx) / W;
      let rock = false;
      for (const [dx, dy] of NEIGHBORS_8) {
        const i = (cy + dy) * W + cx + dx;
        if (corridor[i]) return false;
        if (!owner[i]) rock = true;
      }
      return rock && c !== hearts[n];
    });
    for (let k = Math.min(4, Math.floor(room.cells.length / 20), edge.length); k > 0; k--) {
      const c = edge.splice(Math.floor(fall() * edge.length), 1)[0];
      strewn.add(c);
      props.push({ model: stones[Math.floor(fall() * stones.length)], x: (c % W) + 0.3 + fall() * 0.4, y: Math.floor(c / W) + 0.3 + fall() * 0.4, rot: fall() * Math.PI * 2, scale: 4.5 + fall() * 1.5 });
    }
  });

  /** Up to `count` of a room's floor cells, nearest `start` first by steps across its floor. */
  const gather = (n: number, start: number, count: number, taken: ReadonlySet<number>) => {
    const cells: number[] = [];
    if (start < 0) return cells;
    const got = new Set([start]);
    const queue = [start];
    for (let head = 0; head < queue.length && cells.length < count; head++) {
      const c = queue[head];
      if (!strewn.has(c) && !taken.has(c)) cells.push(c);
      for (const [dx, dy] of ORTHOGONAL) {
        const i = c + dy * W + dx;
        if (owner[i] !== n + 1 || got.has(i)) continue;
        got.add(i);
        queue.push(i);
      }
    }
    return cells;
  };
  // The foes hold the room farthest from the entrance by the corridors; in a dungeon of one room, its far end.
  let lair = -1;
  let lairSteps = -1;
  out.forEach((room, n) => {
    if (n === entrance || !room.cells.length) return;
    let d = Infinity;
    for (const c of room.cells) if (far[c] >= 0 && far[c] < d) d = far[c];
    if (Number.isFinite(d) && d > lairSteps) {
      lairSteps = d;
      lair = n;
    }
  });
  const home = out[entrance].cells;
  let party: number[];
  let foes: number[];
  if (lair >= 0) {
    party = gather(entrance, hearts[entrance], PARTY_CELLS, new Set());
    foes = gather(lair, hearts[lair], FOE_CELLS, new Set());
  } else {
    party = gather(entrance, home[0] ?? -1, Math.min(PARTY_CELLS, Math.ceil(home.length / 2)), new Set());
    foes = gather(entrance, home[home.length - 1] ?? -1, FOE_CELLS, new Set(party));
  }

  return { terrain, width: W, height: H, props, zones: { party, foes }, rooms: out, corridors, warnings };
}

/** A battle map of solid rock at one height: sheer where it's cut, since the fine elevation matches the steps. */
function solidRock(width: number, height: number, biome: BiomeId, step: number): TerrainGrid {
  const terrain = createTerrain(width, height);
  terrain.local = true;
  terrain.elevation = new Uint16Array(width * height).fill(step * E);
  terrain.paving = new Uint8Array(width * height);
  terrain.heights.fill(step);
  terrain.biomes.fill(biome);
  return terrain;
}
