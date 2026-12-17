/**
 * Seeded battle map generator: the ground for one fight, 5 ft a cell. Pure,
 * like the region generator: the same params always make the same field.
 *
 * The biome gives the ground and what stands on it (battle/kit.ts); the layout
 * gives the shape: open ground, or a clearing ringed by thicker cover.
 */
import { createNoise2D } from 'simplex-noise';
import { BATTLE_BASE_STEP, BATTLE_MAX_STEP, BATTLE_MIN_STEP, ELEVATION_PER_STEP, FEET_PER_CELL } from '../constants';
import { BATTLE_SCATTER, kitEntry, kitModels, kitOf, type KitKind } from '../battle/kit';
import { battleStepCost, tacticalOf, type Tactical } from '../battle/tactical';
import type { ModelName } from '../render/catalog';
import { Biome, isWater, type BiomeId } from '../terrain/biomes';
import { createTerrain } from '../terrain/codec';
import { landStepOf } from '../terrain/elevation';
import { connectionMasks, DIRECTIONS } from '../terrain/roads';
import type { BattleContext, BattleGenParams, BattleLayout, BattleZones, TerrainGrid } from '../types';
import { placeName } from './names';
import { fbm, limitSlopes, smoothstep } from './overworld';
import { aStar, NEIGHBORS_8 } from './pathfind';
import { mulberry32 } from '@btkulka/map-engine/core';

/** A prop as generated: where it stands (cells, with fractions), which model, how big, turned how far. */
export interface PropSpec {
  model: ModelName;
  x: number;
  y: number;
  rot: number;
  scale: number;
}

export interface GeneratedBattlemap {
  terrain: TerrainGrid;
  props: PropSpec[];
  zones: BattleZones;
}

/** The layouts the generator can make, in the order the dialog offers them. */
export const BATTLE_LAYOUTS: { value: BattleLayout; label: string; noun: string }[] = [
  { value: 'open', label: 'Open ground', noun: 'Field' },
  { value: 'clearing', label: 'Clearing', noun: 'Clearing' },
  { value: 'road', label: 'Road', noun: 'Road' },
  { value: 'ford', label: 'Ford', noun: 'Ford' },
  { value: 'ridge', label: 'Ridge', noun: 'Ridge' },
  { value: 'ruin', label: 'Ruins', noun: 'Ruins' },
];

/** The ruins that stand broken round a ruined court, by biome. */
const RUIN_PIECES: Partial<Record<BiomeId, ModelName[]>> = {
  [Biome.Grassland]: ['ruin-colonnade', 'ruin-arch', 'stones-1'],
  [Biome.Forest]: ['ruin-colonnade', 'stones-2', 'ruin-arch'],
  [Biome.Taiga]: ['stones-2', 'ruin-tower', 'stones-1'],
  [Biome.Jungle]: ['ruin-head', 'ruin-colonnade', 'ruin-arch'],
  [Biome.Swamp]: ['ruin-tower', 'stones-2'],
  [Biome.Desert]: ['ruin-arch', 'ruin-head', 'ruin-colonnade'],
  [Biome.Beach]: ['ruin-arch', 'stones-1'],
  [Biome.Hills]: ['stones-1', 'stones-2', 'ruin-tower'],
  [Biome.Mountain]: ['stones-2', 'ruin-tower'],
  [Biome.Snow]: ['stones-2', 'stones-1'],
};

/** Biomes a battle map can stand on: the land ones. */
export const BATTLE_BIOMES: BiomeId[] = [
  Biome.Grassland, Biome.Forest, Biome.Taiga, Biome.Jungle, Biome.Swamp,
  Biome.Desert, Biome.Beach, Biome.Hills, Biome.Mountain, Biome.Snow,
];

export const DEFAULT_BATTLE_PARAMS: Omit<BattleGenParams, 'seed'> = {
  size: 32,
  biome: Biome.Grassland,
  layout: 'open',
  density: 0.5,
};

/** Feet of ground per noise period: swells a dozen cells across. */
const FEATURE_FEET = 60;

/** Steps the ground rises and falls by, before the layout shapes it. */
const RELIEF: Partial<Record<BiomeId, number>> = {
  [Biome.Grassland]: 0.7,
  [Biome.Forest]: 0.8,
  [Biome.Taiga]: 0.9,
  [Biome.Jungle]: 0.8,
  [Biome.Swamp]: 0.25,
  [Biome.Desert]: 0.9,
  [Biome.Beach]: 0.3,
  [Biome.Hills]: 1.6,
  [Biome.Mountain]: 2.2,
  [Biome.Snow]: 1.2,
};

/** Biomes whose trees stand close enough that a clearing is open grass among them. */
const WOODED: ReadonlySet<number> = new Set([Biome.Forest, Biome.Taiga, Biome.Jungle]);

const E = ELEVATION_PER_STEP;

/** "Harrowmere Clearing": a name from the seed until the DM writes one. */
export function battleName(params: Pick<BattleGenParams, 'seed' | 'layout'>): string {
  const noun = BATTLE_LAYOUTS.find((l) => l.value === params.layout)?.noun ?? 'Field';
  return `${placeName(mulberry32(params.seed ^ 0xba771e), new Set())} ${noun}`;
}

export function generateBattlemap(params: BattleGenParams): GeneratedBattlemap {
  const W = params.size;
  const H = params.size;
  const size = W * H;
  const rand = mulberry32(params.seed);
  const swell = createNoise2D(rand);
  const warp = createNoise2D(rand);
  const clump = createNoise2D(rand);
  const biome = (BATTLE_BIOMES.includes(params.biome as BiomeId) ? params.biome : Biome.Grassland) as BiomeId;
  /** Noise coordinate of a cell: features keep their size in feet whatever the map's size. */
  const at = (cells: number) => (cells * FEET_PER_CELL) / FEATURE_FEET;

  const terrain = createTerrain(W, H);
  terrain.local = true;
  terrain.elevation = new Uint16Array(size);
  terrain.paving = new Uint8Array(size);
  terrain.biomes.fill(biome);

  // The ground in steps: swells by biome, tilted the way the region's ground falls.
  const level = new Float32Array(size);
  const relief = RELIEF[biome] ?? 0.7;
  const slope = params.context?.slope;
  const fall = slope ? DIRECTIONS[slope.toward] : [0, 0];
  const fallLength = Math.hypot(fall[0], fall[1]) || 1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / W - 0.5;
      const v = (y + 0.5) / H - 0.5;
      const tilt = slope ? (-slope.drop * (u * fall[0] + v * fall[1])) / fallLength : 0;
      level[y * W + x] = BATTLE_BASE_STEP + relief * fbm(swell, at(x), at(y), 3) + tilt;
    }
  }

  // How thickly things stand on each cell (1 is the biome's own measure): stands and gaps everywhere.
  const thick = new Float32Array(size);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) thick[y * W + x] = 0.35 + 1.3 * smoothstep(-0.45, 0.5, fbm(clump, at(x) * 1.7 + 9.1, at(y) * 1.7 - 3.3, 2));
  }

  // Layouts lay their features over the swells. `cliff` marks ground that may stand
  // well above its neighbours (a ridge's top, an outcrop, a dais); everywhere else
  // keeps to a step a square, so it reads as slopes you can walk.
  const cliff = new Uint8Array(size);
  const shape = mulberry32(params.seed ^ 0x51a9e);
  const steep = biome === Biome.Hills || biome === Biome.Mountain ? 1 : 0;
  /** Where the foes gather, if the layout has a heart. */
  let heart: [number, number] | null = null;
  /** The side the party comes in by, if the layout decides it. */
  let approach: number | undefined;
  const initial: PropSpec[] = [];

  /** Distance (cells) of (x, y) from side s's edge. */
  const fromSide = (s: number, x: number, y: number) => (s === 0 ? y + 0.5 : s === 4 ? H - y - 0.5 : s === 6 ? x + 0.5 : W - x - 0.5);
  /** Position along side s's edge, 0..1, of (x, y). */
  const alongSide = (s: number, x: number, y: number) => (s === 0 || s === 4 ? (x + 0.5) / W : (y + 0.5) / H);
  /** A point k of the way along side s, `inset` cells in. */
  const onSide = (s: number, k: number, inset: number): [number, number] =>
    s === 0 ? [W * k, inset] : s === 4 ? [W * k, H - inset] : s === 6 ? [inset, H * k] : [W - inset, H * k];
  const sideOf = (d: number | undefined) => (d === undefined ? SIDES[Math.floor(shape() * 4)] : SIDES[Math.round(d / 2) % 4]);

  /** A curve from one side to another, bowed to one side: road and stream courses. */
  const course = (from: number, to: number) => {
    const a = onSide(from, 0.3 + shape() * 0.4, 0);
    const b = onSide(to, 0.3 + shape() * 0.4, 0);
    const bow = (shape() - 0.5) * W * 0.5;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const c: [number, number] = [(a[0] + b[0]) / 2 + (-(b[1] - a[1]) / len) * bow, (a[1] + b[1]) / 2 + ((b[0] - a[0]) / len) * bow];
    const points: [number, number][] = [];
    for (let s = 0; s <= 96; s++) {
      const t = s / 96;
      points.push([(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1]]);
    }
    return points;
  };
  /** Distance from a cell's middle to the course, and how far along it (0..1) the nearest point lies. */
  const near = (points: [number, number][], x: number, y: number) => {
    let best = Infinity;
    let at = 0;
    points.forEach(([px, py], n) => {
      const d = Math.hypot(px - x - 0.5, py - y - 0.5);
      if (d < best) {
        best = d;
        at = n / (points.length - 1);
      }
    });
    return { d: best, t: at };
  };

  /** A rise of `h` steps over a rough disc; a cliff all round but for a ramp up one side. */
  const outcrop = (cx: number, cy: number, radius: number, h: number) => {
    const rampAngle = shape() * Math.PI * 2;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const r = Math.hypot(dx, dy) / radius + 0.18 * warp(at(x) * 3.1 + 5, at(y) * 3.1 - 2);
        if (r >= 1) continue;
        let off = Math.atan2(dy, dx) - rampAngle;
        off = Math.atan2(Math.sin(off), Math.cos(off));
        const ramp = Math.abs(off) < 0.42;
        level[i] += h;
        if (!ramp) cliff[i] = 1;
      }
    }
  };

  if (params.layout === 'open') {
    // A hill or two, and on rougher ground an outcrop to climb.
    const hills = 1 + Math.floor(shape() * 2);
    for (let n = 0; n < hills; n++) {
      const cx = W * (0.2 + shape() * 0.6);
      const cy = H * (0.2 + shape() * 0.6);
      const radius = W * (0.14 + shape() * 0.1);
      const h = (1.5 + shape() * 1.5) * (steep ? 1.4 : 1);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const r = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / radius;
          if (r < 1) level[y * W + x] += h * (0.5 + 0.5 * Math.cos(Math.PI * r));
        }
      }
    }
    if (shape() < (steep || biome === Biome.Desert ? 0.85 : 0.45)) {
      outcrop(W * (0.25 + shape() * 0.5), H * (0.25 + shape() * 0.5), Math.max(3.5, W * (0.1 + shape() * 0.05)), 3 + Math.round(shape()) + steep);
    }
  } else if (params.layout === 'clearing') {
    // A rough-edged disc of level ground; the cover it lacks stands thicker around its rim.
    const cx = W * (0.5 + (shape() - 0.5) * 0.16);
    const cy = H * (0.5 + (shape() - 0.5) * 0.16);
    const radius = W * (0.22 + shape() * 0.08);
    heart = [Math.floor(cx), Math.floor(cy)];
    const floor = level[Math.floor(cy) * W + Math.floor(cx)];
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const r = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / radius + 0.22 * warp(at(x) * 2.3, at(y) * 2.3);
        const inside = 1 - smoothstep(0.8, 1.15, r);
        level[i] += (floor - level[i]) * 0.7 * inside;
        if (WOODED.has(biome) && inside > 0.5) terrain.biomes[i] = Biome.Grassland;
        const rim = smoothstep(0.95, 1.25, r) * (1 - smoothstep(1.5, 2, r));
        thick[i] = thick[i] * (1 - inside) * (1 + 0.9 * rim) + 0.08 * inside;
      }
    }
  } else if (params.layout === 'road') {
    // A worn track from side to side, level across; cover pinches in at a spot or two, where an ambush would wait.
    const from = sideOf(params.context?.road?.[0]);
    const to = params.context?.road ? sideOf(params.context.road[1]) : (from + 4) % 8;
    const points = course(from, to === from ? (from + 4) % 8 : to);
    const half = W >= 48 ? 1.6 : 1.1;
    const pinches = [0.35 + shape() * 0.15, 0.6 + shape() * 0.2];
    const base = Float32Array.from(level);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const { d, t } = near(points, x, y);
        const [px, py] = points[Math.round(t * (points.length - 1))];
        const centre = base[Math.min(H - 1, Math.max(0, Math.floor(py))) * W + Math.min(W - 1, Math.max(0, Math.floor(px)))];
        const bed = 1 - smoothstep(half, half + 2, d);
        level[i] += (centre - level[i]) * 0.85 * bed;
        if (d <= half) terrain.paving[i] = 1;
        const pinch = Math.max(...pinches.map((p) => 1 - smoothstep(0.04, 0.12, Math.abs(t - p))));
        thick[i] *= (d <= half + 1 ? 0.25 : 1) + pinch * (1 - smoothstep(half + 1, half + 5, d)) * 2.2;
      }
    }
    approach = from;
    const [hx, hy] = points[Math.round(0.68 * (points.length - 1))];
    heart = [Math.floor(hx), Math.floor(hy)];
  } else if (params.layout === 'ford') {
    // A stream across the field, too deep to wade but at its ford, where it spreads shallow.
    const from = sideOf(params.context?.river?.[0]);
    const to = params.context?.river ? sideOf(params.context.river[1]) : (from + 4) % 8;
    const points = course(from, to === from ? (from + 4) % 8 : to);
    const wide = W >= 48 ? 3.2 : W >= 32 ? 2.7 : 2.3;
    const fordAt = 0.35 + shape() * 0.3;
    const surface = BATTLE_BASE_STEP - 1;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const { d, t } = near(points, x, y);
        const half = wide - (wide - 1.5) * (1 - smoothstep(0.03, 0.1, Math.abs(t - fordAt)));
        if (d <= half) {
          terrain.biomes[i] = Biome.Lake;
          level[i] = surface;
        } else {
          // Banks fall to the water.
          level[i] = Math.max(surface + 1, level[i] - 1.4 * (1 - smoothstep(0, 4, d - half)));
          thick[i] *= d - half < 1.5 && biome !== Biome.Swamp ? 0.4 : 1;
        }
      }
    }
    // The party comes to the stream from one bank and the foes hold the other, on either side of the ford.
    approach = (from + 2) % 8;
    const [fx, fy] = points[Math.round(fordAt * (points.length - 1))];
    const [ax, ay] = DIRECTIONS[approach];
    heart = [Math.floor(fx - ax * W * 0.3), Math.floor(fy - ay * H * 0.3)];
  } else if (params.layout === 'ridge') {
    // A ridge across the field: ten feet of cliff toward the party, a ramp or two up, the foes on top.
    // The party climbs from the low side: where the region's ground falls to, if it says.
    const low = sideOf(params.context?.slope?.toward);
    approach = low;
    const face = W * (0.45 + shape() * 0.12);
    const h = 4 + steep;
    const ramps = (shape() < 0.5 ? [0.2 + shape() * 0.6] : [0.12 + shape() * 0.3, 0.58 + shape() * 0.3]);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const d = fromSide(low, x, y) - 1.6 * warp(at(x) * 2.2 - 7, at(y) * 2.2 + 3);
        const k = alongSide(low, x, y);
        const ramp = ramps.some((r) => Math.abs(k - r) * W < 1.8);
        // The top keeps the swells, but calmer.
        const top = BATTLE_BASE_STEP + 0.4 * (level[i] - BATTLE_BASE_STEP);
        if (ramp) {
          level[i] = top + h * smoothstep(face - h - 1, face + 1, d);
        } else if (d >= face) {
          level[i] = top + h;
          cliff[i] = 1;
        }
      }
    }
    const [hx, hy] = onSide((low + 4) % 8, 0.3 + shape() * 0.4, Math.max(3, (W - face) * 0.45));
    heart = [Math.floor(hx), Math.floor(hy)];
  } else if (params.layout === 'ruin') {
    // A cobbled court gone to ruin: a dais in the middle, the old walls standing broken round it.
    const cx = W * (0.5 + (shape() - 0.5) * 0.2);
    const cy = H * (0.5 + (shape() - 0.5) * 0.2);
    const radius = W * (0.2 + shape() * 0.05);
    const floor = level[Math.floor(cy) * W + Math.floor(cx)];
    const dais = Math.max(2, W * 0.07);
    const daisSteps = shape() * 4 | 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const dx = x + 0.5 - cx;
        const dy = y + 0.5 - cy;
        const r = Math.hypot(dx, dy) / radius + 0.15 * warp(at(x) * 2.6, at(y) * 2.6);
        const inside = 1 - smoothstep(0.85, 1.1, r);
        level[i] += (floor - level[i]) * 0.9 * inside;
        thick[i] *= 1 - 0.85 * inside;
        // Cobbles, broken where the ground has taken them back.
        if (r < 0.9 && warp(at(x) * 6 + 13, at(y) * 6 - 8) > -0.35) terrain.paving[i] = 2;
        // A square dais five feet up, steps down one side.
        if (Math.max(Math.abs(dx), Math.abs(dy)) < dais) {
          level[i] = floor + 2;
          const side = [dy < -dais + 1.2, dx > dais - 1.2, dy > dais - 1.2, dx < -dais + 1.2][daisSteps];
          if (!side) cliff[i] = 1;
        }
      }
    }
    heart = [Math.floor(cx), Math.floor(cy)];
    // The walls: the biome's ruins standing broken round the court, square to it.
    const pieces = RUIN_PIECES[biome] ?? RUIN_PIECES[Biome.Grassland]!;
    const count = 2 + Math.floor(shape() * 2);
    const start = shape() * Math.PI * 2;
    for (let n = 0; n < count; n++) {
      const angle = start + (n / count) * Math.PI * 2 + (shape() - 0.5) * 0.6;
      const model = pieces[Math.floor(shape() * pieces.length)];
      const entry = kitOf(model)!;
      initial.push({
        model, x: cx + Math.cos(angle) * radius * 0.95, y: cy + Math.sin(angle) * radius * 0.95,
        rot: Math.round(angle / (Math.PI / 2)) * (Math.PI / 2), scale: entry.scale[0] + shape() * (entry.scale[1] - entry.scale[0]),
      });
    }
    // Fallen stones about the court.
    const rubble = 5 + Math.floor(shape() * 6);
    for (let n = 0; n < rubble; n++) {
      const angle = shape() * Math.PI * 2;
      const dist = radius * (0.4 + shape() * 0.6);
      initial.push({ model: kitModels(kitEntry('boulder'))[Math.floor(shape() * 3)], x: cx + Math.cos(angle) * dist, y: cy + Math.sin(angle) * dist, rot: shape() * Math.PI * 2, scale: 4 + shape() * 2 });
    }
  }

  for (let i = 0; i < size; i++) {
    if (isWater(terrain.biomes[i])) {
      terrain.heights[i] = Math.round(level[i]);
      terrain.elevation[i] = terrain.heights[i] * E;
      continue;
    }
    const fine = Math.round(Math.max(BATTLE_MIN_STEP, Math.min(BATTLE_MAX_STEP, level[i])) * E);
    terrain.elevation[i] = fine;
    terrain.heights[i] = landStepOf(fine);
  }
  // Slopes everywhere a step a square at most, so they can be walked; only the cliffs the layout made stand sheer.
  limitSlopes(terrain, (i) => isWater(terrain.biomes[i]), (i) => (cliff[i] ? 8 * E : E));

  const props = scatter(terrain, thick, params.density, mulberry32(params.seed ^ 0x5ca77e4), initial);
  const zones = placeZones(terrain, props, heart, approach ?? (params.context?.slope ? (params.context.slope.toward + 4) % 8 : undefined), mulberry32(params.seed ^ 0x20e5));
  return { terrain, props, zones };
}

/** The four sides as DIRECTIONS indices: N, E, S, W. */
const SIDES = [0, 2, 4, 6];

/** Nearest cell to (x, y) a fighter can stand on, searching outward. */
function nearestOpen(t: Tactical, x: number, y: number): number {
  const { width: W, height: H } = t;
  for (let r = 0; r < Math.max(W, H); r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const i = ny * W + nx;
        if (!t.blocked[i] && !t.rough[i]) return i;
      }
    }
  }
  return y * W + x;
}

/** Up to `count` cells around `start`, nearest first, through ground that can be stood on. */
function floodZone(t: Tactical, start: number, count: number, taken: ReadonlySet<number>): number[] {
  const { width: W, height: H } = t;
  const out: number[] = [];
  const seen = new Set([start]);
  const queue = [start];
  for (let head = 0; head < queue.length && out.length < count; head++) {
    const c = queue[head];
    if (!t.blocked[c] && !taken.has(c)) out.push(c);
    const cx = c % W;
    const cy = (c - cx) / W;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const n = ny * W + nx;
      if (seen.has(n) || t.blocked[n]) continue;
      seen.add(n);
      queue.push(n);
    }
  }
  return out;
}

/**
 * Where each side starts. The party comes in from one side (uphill, where the
 * ground falls away from them, if the region says which way it falls); the foes
 * hold the far side, or the clearing's heart. Something always leads from one to
 * the other: if the scatter walled them apart, the props on the way are cleared.
 */
function placeZones(terrain: TerrainGrid, props: PropSpec[], heart: [number, number] | null, approach: number | undefined, rand: () => number): BattleZones {
  const { width: W, height: H } = terrain;
  // The side the layout (or the lie of the land) says the party comes in by.
  // Without a slope: a random side, or the one farthest from a clearing's heart, so the party has ground to cross.
  const fromHeart = (s: number) => (heart ? (s === 0 ? heart[1] : s === 4 ? H - 1 - heart[1] : s === 6 ? heart[0] : W - 1 - heart[0]) : 0);
  const shuffled = [...SIDES].sort(() => rand() - 0.5);
  const side =
    approach !== undefined && SIDES.includes(approach)
      ? approach
      : heart
        ? shuffled.reduce((best, s) => (fromHeart(s) > fromHeart(best) ? s : best))
        : shuffled[0];
  const along = 0.3 + rand() * 0.4;
  const inset = heart ? 1 : 2;
  const edgeAt = (s: number, k: number): [number, number] =>
    s === 0 ? [Math.floor(W * k), inset] : s === 4 ? [Math.floor(W * k), H - 1 - inset] : s === 2 ? [W - 1 - inset, Math.floor(H * k)] : [inset, Math.floor(H * k)];
  const partyAt = edgeAt(side, along);
  const foesAt = heart ?? edgeAt((side + 4) % 8, 0.3 + rand() * 0.4);

  const partyCount = 10 + Math.round(W / 8);
  const foeCount = 14 + Math.round(W / 5);
  for (let attempt = 0; attempt < 3; attempt++) {
    const t = tacticalOf(terrain, props);
    const party = nearestOpen(t, partyAt[0], partyAt[1]);
    const foe = nearestOpen(t, foesAt[0], foesAt[1]);
    const route = aStar({
      width: W, height: H, start: [party % W, Math.floor(party / W)], goal: [foe % W, Math.floor(foe / W)],
      stepCost: battleStepCost(t), minStepCost: 1,
    });
    if (route || attempt === 2) {
      const partyCells = floodZone(t, party, partyCount, new Set());
      const foeCells = floodZone(t, foe, foeCount, new Set(partyCells));
      return { party: partyCells, foes: foeCells };
    }
    // Walled apart: clear what blocks the straight way between them, a cell either side.
    const [ax, ay] = [party % W, Math.floor(party / W)];
    const [bx, by] = [foe % W, Math.floor(foe / W)];
    const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay));
    const corridor = new Set<number>();
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(ax + ((bx - ax) * s) / Math.max(1, steps));
      const y = Math.round(ay + ((by - ay) * s) / Math.max(1, steps));
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) corridor.add((y + dy) * W + x + dx);
    }
    for (let n = props.length - 1; n >= 0; n--) {
      if (corridor.has(Math.floor(props[n].y) * W + Math.floor(props[n].x)) && kitOf(props[n].model)?.kind !== 'growth') props.splice(n, 1);
    }
  }
  return { party: [], foes: [] };
}

/** Whether a cell stands two steps or more above or below a neighbour: too steep for a tree to root. */
function steep(terrain: TerrainGrid, x: number, y: number): boolean {
  const { width: W, height: H, heights } = terrain;
  const h = heights[y * W + x];
  for (const [dx, dy] of NEIGHBORS_8) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
    if (Math.abs(heights[ny * W + nx] - h) >= 2) return true;
  }
  return false;
}

const NEEDS_ROOM: ReadonlySet<KitKind> = new Set(['tree', 'rock', 'piece']);

/**
 * Trees, rocks and undergrowth by the ground's biome. Cells are visited in a
 * seeded order so the room each tree takes doesn't favour one corner; what
 * needs room goes down first and the undergrowth fills in around it.
 */
function scatter(terrain: TerrainGrid, thick: Float32Array, density: number, rand: () => number, initial: PropSpec[] = []): PropSpec[] {
  const { width: W, height: H, biomes, paving } = terrain;
  const order = Array.from({ length: W * H }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const amount = Math.max(0, Math.min(1, density)) * 2;
  const props: PropSpec[] = [...initial];
  const standing = initial.map((p) => ({ x: p.x, y: p.y, room: kitOf(p.model)?.room ?? 1 }));
  for (const roomy of [true, false]) {
    for (const i of order) {
      if (isWater(biomes[i]) || paving?.[i]) continue;
      const x = i % W;
      const y = (i - x) / W;
      for (const { group, per100 } of BATTLE_SCATTER[biomes[i] as BiomeId] ?? []) {
        const entry = kitEntry(group);
        if (NEEDS_ROOM.has(entry.kind) !== roomy) continue;
        if (rand() >= (per100 / 100) * amount * thick[i]) continue;
        if (entry.kind === 'tree' && steep(terrain, x, y)) continue;
        const fx = x + 0.2 + rand() * 0.6;
        const fy = y + 0.2 + rand() * 0.6;
        // Undergrowth keeps off the trunks and stones; the rest keep their room from each other.
        const reach = roomy ? entry.room : 0.45;
        if (standing.some((s) => Math.hypot(s.x - fx, s.y - fy) < (roomy ? Math.max(s.room, reach) : reach))) continue;
        const models = kitModels(entry);
        const [lo, hi] = entry.scale;
        // Rocks are mostly small, with the odd great one.
        const t = entry.kind === 'rock' ? rand() ** 2.5 : rand();
        props.push({ model: models[Math.floor(rand() * models.length)], x: fx, y: fy, rot: rand() * Math.PI * 2, scale: lo + (hi - lo) * t });
        if (roomy) standing.push({ x: fx, y: fy, room: entry.room });
      }
    }
  }
  return props;
}

/** Biomes that make a battle map a ridge when the land falls away at the tile. */
const HIGH_GROUND: ReadonlySet<number> = new Set([Biome.Hills, Biome.Mountain]);

/**
 * What a fight on a region tile looks like: its biome, a layout to suit it and
 * whatever crosses it. A road through the tile makes a road, a river a ford,
 * high ground a ridge, a ruin pin ruins, woods a clearing; otherwise open ground.
 */
export function battleContextAt(
  region: TerrainGrid,
  paths: { kind: 'road' | 'river'; points: [number, number][] }[],
  tile: [number, number],
  pinType?: string
): Pick<BattleGenParams, 'biome' | 'layout' | 'context'> {
  const { width: W, height: H, heights, biomes } = region;
  const [x, y] = tile;
  const i = y * W + x;
  let biome = biomes[i] as BiomeId;
  if (!BATTLE_BIOMES.includes(biome)) {
    // A fight on water's edge stands on the nearest land.
    const land = DIRECTIONS.map(([dx, dy]) => [x + dx, y + dy]).find(([nx, ny]) => nx >= 0 && ny >= 0 && nx < W && ny < H && BATTLE_BIOMES.includes(biomes[ny * W + nx] as BiomeId));
    biome = land ? (biomes[land[1] * W + land[0]] as BiomeId) : Biome.Beach;
  }
  const crossing = (kind: 'road' | 'river'): [number, number] | undefined => {
    const mask = connectionMasks(paths.filter((p) => p.kind === kind).map((p) => p.points), W, H)[i];
    const dirs = [0, 1, 2, 3, 4, 5, 6, 7].filter((d) => mask & (1 << d));
    if (!dirs.length) return undefined;
    return [dirs[0], dirs[1] ?? (dirs[0] + 4) % 8];
  };
  const road = crossing('road');
  const river = crossing('river');
  // The way the land falls across the tile, from its lowest side.
  let slope: BattleContext['slope'];
  let lowest = heights[i];
  for (const d of [0, 2, 4, 6]) {
    const [dx, dy] = DIRECTIONS[d];
    const nx = x + dx;
    const ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H || isWater(biomes[ny * W + nx])) continue;
    const h = heights[ny * W + nx];
    if (h < lowest) {
      lowest = h;
      slope = { toward: d, drop: Math.min(3, (heights[i] - h) * 1.5) };
    }
  }
  const layout: BattleLayout =
    pinType === 'ruin' ? 'ruin' : road ? 'road' : river ? 'ford' : HIGH_GROUND.has(biome) ? 'ridge' : WOODED.has(biome) ? 'clearing' : 'open';
  const context: BattleContext = {};
  if (road) context.road = road;
  if (river) context.river = river;
  if (slope) context.slope = slope;
  return { biome, layout, context };
}
