/**
 * Sight on a battle map, square by square. Pure and deterministic, so the DM's
 * table (which keeps what the party has explored) and each player's page work
 * out the same "in sight now" from the same tokens.
 *
 * - By day the party sees as far as the field goes, unless something is in the way.
 * - What's in the way: trees, great rocks and ruined walls (their height counts,
 *   so a hero on a ridge sees over a boulder but not a wood), and the ground itself:
 *   a ridge hides what's behind it until someone climbs it.
 * - At night each hero sees as far as their darkvision or the light they carry,
 *   whichever reaches further. Fog, storm and snow close sight in.
 */
import { FEET_PER_CELL } from '../constants';
import { wallBetween, type Tactical } from '../battle/tactical';
import type { Weather } from '../types';

/** Feet a light reaches (bright and dim together), by the light sources a character carries. */
export const LIGHT_FEET: Record<string, number> = { None: 0, Torch: 40, Lantern: 60, 'Light cantrip': 40, Other: 40 };

/** Feet anyone sees with neither darkvision nor a light, at night: shapes at arm's reach. */
const NIGHT_FEET = 10;

/** Feet weather lets anyone see, at most. */
const WEATHER_FEET: Partial<Record<Weather, number>> = { fog: 30, storm: 60, snow: 60, rain: 120 };

/** Steps a viewer's eye sits above their square (5 ft), and the height looked at on a square (2½ ft: a crouching foe). */
const EYE = 2;
const TARGET = 1;

export interface Viewer {
  /** Top-left square and squares a side, as a token stands. */
  x: number;
  y: number;
  cells: number;
  /** Feet of darkvision; 0 for none. */
  darkvision: number;
  /** What they carry for light (Character.lightSource). */
  light: string;
}

export interface BattleSightOptions {
  night: boolean;
  weather: Weather;
}

/** How far, in squares, a viewer can see. Infinity by clear day. */
export function sightSquares(viewer: Pick<Viewer, 'darkvision' | 'light'>, opts: BattleSightOptions): number {
  let feet = opts.night ? Math.max(NIGHT_FEET, viewer.darkvision, LIGHT_FEET[viewer.light] ?? 0) : Infinity;
  const weather = WEATHER_FEET[opts.weather];
  if (weather !== undefined) feet = Math.min(feet, weather);
  return feet / FEET_PER_CELL;
}

/** Whether a square can be seen from an eye at (ex, ey, eh), looking at (tx, ty, th); heights in steps. */
function clear(t: Tactical, ex: number, ey: number, eh: number, tx: number, ty: number, th: number, target: number): boolean {
  const { width: W } = t;
  const dist = Math.hypot(tx - ex, ty - ey);
  const steps = Math.ceil(dist * 4);
  let prev = Math.floor(ey) * W + Math.floor(ex);
  for (let s = 1; s <= steps; s++) {
    const k = s / steps;
    const x = ex + (tx - ex) * k;
    const y = ey + (ty - ey) * k;
    const i = Math.floor(y) * W + Math.floor(x);
    // A wall or a shut door on the edge the line crosses stops it, whatever the heights.
    if (i !== prev && t.wallSight && wallBetween(t, t.wallSight, prev, i)) return false;
    prev = i;
    if (s === steps || i === target) continue;
    const line = eh + (th - eh) * k;
    if (t.heights[i] + t.tall[i] > line) return false;
  }
  return true;
}

/** Squares any of the viewers can see now, as a 0/1 byte per square. */
export function battleVisibility(t: Tactical, viewers: Viewer[], opts: BattleSightOptions): Uint8Array {
  const { width: W, height: H } = t;
  const visible = new Uint8Array(W * H);
  for (const v of viewers) {
    const reach = sightSquares(v, opts);
    const ex = v.x + v.cells / 2;
    const ey = v.y + v.cells / 2;
    // The eye stands on the highest square of the viewer's space.
    let ground = 0;
    for (let dy = 0; dy < v.cells; dy++) for (let dx = 0; dx < v.cells; dx++) ground = Math.max(ground, t.heights[Math.min(H - 1, v.y + dy) * W + Math.min(W - 1, v.x + dx)]);
    const eh = ground + EYE;
    const x0 = Number.isFinite(reach) ? Math.max(0, Math.floor(ex - reach)) : 0;
    const x1 = Number.isFinite(reach) ? Math.min(W - 1, Math.ceil(ex + reach)) : W - 1;
    const y0 = Number.isFinite(reach) ? Math.max(0, Math.floor(ey - reach)) : 0;
    const y1 = Number.isFinite(reach) ? Math.min(H - 1, Math.ceil(ey + reach)) : H - 1;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const i = y * W + x;
        if (visible[i]) continue;
        const tx = x + 0.5;
        const ty = y + 0.5;
        const d = Math.hypot(tx - ex, ty - ey);
        if (d > reach + 0.5) continue;
        // Its own squares and those touching it are always seen.
        if (d <= v.cells / 2 + 1) {
          visible[i] = 1;
          continue;
        }
        if (clear(t, ex, ey, eh, tx, ty, t.heights[i] + TARGET, i)) visible[i] = 1;
      }
    }
  }
  return visible;
}
