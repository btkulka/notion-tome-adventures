/**
 * What a battle map's ground means in a fight, cell by cell: the cover what
 * stands there gives, whether it slows you, whether you can enter at all.
 * Worked out from the terrain and the props each time, so it follows every
 * edit and is never stored.
 */
import { isWater } from '../terrain/biomes';
import { NEIGHBORS_8 } from '../gen/pathfind';
import type { TerrainGrid } from '../types';
import { kitOf } from './kit';
import { libraryCells, libraryPropOf } from './libraryProps';

/** 0 none, 1 half, 2 three-quarters or better. */
export type Cover = 0 | 1 | 2;

export interface Tactical {
  width: number;
  height: number;
  cover: Uint8Array;
  /** Difficult terrain: undergrowth, wading water, steep ground (but not paved floor at the foot of a wall of rock). */
  rough: Uint8Array;
  /** Can't be entered: trunks, great rocks, ruins' walls, deep water. */
  blocked: Uint8Array;
  /** The edge of a drop: a neighbour stands CLIMB steps or more below. */
  ledge: Uint8Array;
  /** Each cell's step (2.5 ft each), for what a move up or down costs. */
  heights: Uint8Array;
  /** Steps of something solid standing on the square that sight can't pass: a tree's crown, a great rock, a ruin's wall. */
  tall: Uint8Array;
  /**
   * Walls on a square's edges (building pieces, dress/build.ts), as bits: EDGE.e, n, w, s. `wallMove`
   * stops a step across the edge (walls, windows, closed doors); `wallSight` stops sight (walls and
   * closed doors, not windows). Open doors and doorways set neither. Kept on both squares an edge parts.
   */
  wallMove: Uint8Array;
  wallSight: Uint8Array;
}

/** Edge bits, and the step each points along. A turn of a quarter (rot π/2) takes a wall from the east edge to the north. */
export const EDGE = { e: 1, n: 2, w: 4, s: 8 } as const;
const SIDES: [number, number, number, number][] = [
  [EDGE.e, 1, 0, EDGE.w],
  [EDGE.n, 0, -1, EDGE.s],
  [EDGE.w, -1, 0, EDGE.e],
  [EDGE.s, 0, 1, EDGE.n],
];

/** The edge (0 east, 1 north, 2 west, 3 south) a building piece stands on, from its turn. */
export const sideOf = (rot = 0) => ((Math.round(rot / (Math.PI / 2)) % 4) + 4) % 4;

/** The edge bit a step from one square to the next crosses, or 0 if they don't share an edge. */
function edgeBit(t: { width: number }, from: number, to: number): number {
  const d = to - from;
  if (d === 1) return EDGE.e;
  if (d === -1) return EDGE.w;
  if (d === t.width) return EDGE.s;
  if (d === -t.width) return EDGE.n;
  return 0;
}

/** Whether a step from one square to a neighbour (diagonals included) passes a wall in `mask`. */
export function wallBetween(t: { width: number }, mask: Uint8Array, from: number, to: number): boolean {
  const bit = edgeBit(t, from, to);
  if (bit) return (mask[from] & bit) !== 0;
  // A diagonal goes round a corner: blocked if either way round it meets a wall.
  const W = t.width;
  const dx = (to % W) - (from % W);
  const dy = Math.round((to - from - dx) / W);
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) return false;
  const viaX = from + dx;
  const viaY = from + dy * W;
  const xFirst = (mask[from] & (dx > 0 ? EDGE.e : EDGE.w)) || (mask[viaX] & (dy > 0 ? EDGE.s : EDGE.n));
  const yFirst = (mask[from] & (dy > 0 ? EDGE.s : EDGE.n)) || (mask[viaY] & (dx > 0 ? EDGE.e : EDGE.w));
  return !!(xFirst && yFirst) || !!(xFirst && (mask[to] & (dy > 0 ? EDGE.n : EDGE.s))) || !!(yFirst && (mask[to] & (dx > 0 ? EDGE.w : EDGE.e)));
}

/** How tall, in steps, what blocks sight stands: a tree about 25 ft, a great rock 7½ ft, a ruin's wall 15 ft. */
const TALL = { tree: 10, rock: 3, piece: 6 };

/** Steps up (or down) that take a climb rather than a stride: 7½ ft. */
export const CLIMB = 3;

/** Water within this many squares of a bank is shallow enough to wade. */
const WADE = 2;

/** What tacticalOf needs of a prop: placed objects and generated specs both have it. */
export interface PropLike {
  x: number;
  y: number;
  /** The model's name. */
  model: string;
  scale: number;
  /** Radians; turns a library prop's footprint. */
  rot?: number;
}

/** A rock this big or more fills its cell and stands taller than a crouching man. */
const GREAT_ROCK = 7;

/** A set piece's footprint, in cells from its middle, per unit of scale (its model is about half a region tile across). */
const PIECE_REACH = 0.24;

export function tacticalOf(terrain: TerrainGrid, props: PropLike[]): Tactical {
  const { width: W, height: H, heights, biomes, paving } = terrain;
  const size = W * H;
  const cover = new Uint8Array(size);
  const rough = new Uint8Array(size);
  const blocked = new Uint8Array(size);
  const ledge = new Uint8Array(size);
  const tall = new Uint8Array(size);
  const wallMove = new Uint8Array(size);
  const wallSight = new Uint8Array(size);
  const cell = (x: number, y: number) => (x >= 0 && y >= 0 && x < W && y < H ? y * W + x : -1);

  // Squares from each water cell to the nearest bank: the shallows wade, the middle swims.
  const toLand = new Uint8Array(size).fill(255);
  const queue: number[] = [];
  for (let i = 0; i < size; i++) if (!isWater(biomes[i])) {
    toLand[i] = 0;
    queue.push(i);
  }
  for (let head = 0; head < queue.length; head++) {
    const c = queue[head];
    const cx = c % W;
    const cy = (c - cx) / W;
    for (const [dx, dy] of NEIGHBORS_8) {
      const n = cell(cx + dx, cy + dy);
      if (n >= 0 && toLand[n] > toLand[c] + 1) {
        toLand[n] = toLand[c] + 1;
        queue.push(n);
      }
    }
  }

  for (let i = 0; i < size; i++) {
    if (isWater(biomes[i])) {
      if (toLand[i] <= WADE) rough[i] = 1;
      else blocked[i] = 1;
      continue;
    }
    const x = i % W;
    const y = (i - x) / W;
    for (const [dx, dy] of NEIGHBORS_8) {
      const n = cell(x + dx, y + dy);
      if (n < 0) continue;
      const drop = heights[i] - heights[n];
      // A climb or more of rock standing over a paved cell is a wall, not a slope: a dungeon's floor is level going right up to it.
      const wall = drop <= -CLIMB && !!paving?.[i];
      if (Math.abs(drop) >= 2 && !wall) rough[i] = 1;
      if (drop >= CLIMB && !isWater(biomes[n])) ledge[i] = 1;
    }
  }

  for (const p of props) {
    const lib = libraryPropOf(p.model);
    if (lib?.part) {
      markBuildingPiece(lib.part, p);
      continue;
    }
    if (lib) {
      markLibraryProp(lib, p);
      continue;
    }
    const kind = kitOf(p.model)?.kind;
    const i = cell(Math.floor(p.x), Math.floor(p.y));
    if (i < 0 || !kind) continue;
    if (kind === 'growth') {
      rough[i] = 1;
      cover[i] = Math.max(cover[i], 1) as Cover;
    } else if (kind === 'tree' || (kind === 'rock' && p.scale >= GREAT_ROCK)) {
      blocked[i] = 1;
      cover[i] = 2;
      tall[i] = Math.max(tall[i], kind === 'tree' ? TALL.tree : TALL.rock);
    } else if (kind === 'rock') {
      rough[i] = 1;
      cover[i] = Math.max(cover[i], 1) as Cover;
    } else {
      // A set piece blocks the cells its stones stand on.
      const r = PIECE_REACH * p.scale;
      for (let cy = Math.floor(p.y - r); cy <= Math.floor(p.y + r); cy++) {
        for (let cx = Math.floor(p.x - r); cx <= Math.floor(p.x + r); cx++) {
          const c = cell(cx, cy);
          if (c < 0) continue;
          blocked[c] = 1;
          cover[c] = 2;
          tall[c] = Math.max(tall[c], TALL.piece);
        }
      }
    }
  }
  return { width: W, height: H, cover, rough, blocked, ledge, heights: heights.slice(), tall, wallMove, wallSight };

  /** A building piece: floors and roofs are walked on or over; walls, windows and doors stand on an edge of their square. */
  function markBuildingPiece(part: string, p: PropLike) {
    if (!['wall', 'corner', 'window', 'door'].includes(part)) return;
    const i = cell(Math.floor(p.x), Math.floor(p.y));
    if (i < 0) return;
    const [bit, dx, dy, back] = SIDES[sideOf(p.rot)];
    const n = cell(Math.floor(p.x) + dx, Math.floor(p.y) + dy);
    const sight = part !== 'window';
    wallMove[i] |= bit;
    if (sight) wallSight[i] |= bit;
    if (n >= 0) {
      wallMove[n] |= back;
      if (sight) wallSight[n] |= back;
    }
  }

  /**
   * A library prop marks the squares of its footprint: solid ones can't be entered, cover is
   * as its index says, and what gives full cover blocks sight up to its height (a cell is 2 steps).
   */
  function markLibraryProp(lib: NonNullable<ReturnType<typeof libraryPropOf>>, p: PropLike) {
    const give: Cover = lib.cover === 'full' ? 2 : lib.cover === 'half' ? 1 : 0;
    const stands = Math.max(1, Math.round((lib.size[1] ?? 1) * 2 * (p.scale || 1)));
    for (const [cx, cy] of libraryCells(lib, p.x, p.y, p.rot)) {
      const c = cell(cx, cy);
      if (c < 0) continue;
      if (lib.solid) blocked[c] = 1;
      else if (give > 0) rough[c] = 1;
      if (give > cover[c]) cover[c] = give;
      if (give === 2) tall[c] = Math.max(tall[c], stands);
    }
  }
}

/**
 * Cost of a step for aStar: a square of movement, two in rough ground or up a
 * steep bank, none through what blocks or up and down a cliff (that's a climb or a jump, not a move).
 */
export const battleStepCost = (t: Tactical) => (from: number, to: number, diagonal: boolean) => {
  if (t.blocked[to]) return Infinity;
  if (wallBetween(t, t.wallMove, from, to)) return Infinity;
  const rise = Math.abs(t.heights[to] - t.heights[from]);
  if (rise >= CLIMB) return Infinity;
  return (t.rough[to] || rise >= 2 ? 2 : 1) * (diagonal ? 1.5 : 1);
};

/** Cells a prop's tactical mark covers, for the overlay. */
export function tacticalCells(t: Tactical) {
  const full: number[] = [];
  const half: number[] = [];
  const rough: number[] = [];
  const ledges: number[] = [];
  for (let i = 0; i < t.cover.length; i++) {
    if (t.ledge[i]) ledges.push(i);
    if (t.blocked[i] || t.cover[i] === 2) full.push(i);
    else if (t.cover[i] === 1) half.push(i);
    if (t.rough[i] && !t.blocked[i]) rough.push(i);
  }
  return { full, half, rough, ledges };
}

/** Colours of the battle marks: the party's gilt, the foes' blood, cover in stone, rough ground in moss. */
export const BATTLE_COLORS = { party: '#DEC27F', foes: '#C0524B', full: '#3B3A40', half: '#8C8780', rough: '#6E8B4E', ledge: '#D6CFBE' };

/**
 * The battle map's marks for the ground overlay: cover and rough ground washed
 * in, each side's starting ground outlined. Zones go last so their edges show.
 */
export function battleMarks(t: Tactical, zones: { party: number[]; foes: number[] } | undefined, show: { cover?: boolean; zones?: boolean }) {
  const out: { tiles: number[]; color: string; fill: number }[] = [];
  if (show.cover) {
    const { full, half, rough, ledges } = tacticalCells(t);
    out.push(
      { tiles: rough, color: BATTLE_COLORS.rough, fill: 0.22 },
      { tiles: half, color: BATTLE_COLORS.half, fill: 0.3 },
      { tiles: full, color: BATTLE_COLORS.full, fill: 0.42 },
      // Cliff tops outlined in bone: the drop is the danger.
      { tiles: ledges, color: BATTLE_COLORS.ledge, fill: 0 }
    );
  }
  if (show.zones && zones) out.push({ tiles: zones.party, color: BATTLE_COLORS.party, fill: 0.14 }, { tiles: zones.foes, color: BATTLE_COLORS.foes, fill: 0.14 });
  return out;
}
