/**
 * The colour grade over the finished map (Effects.tsx draws it): how bright,
 * how punchy and how saturated the picture is, and what colour its highlights
 * and shadows lean, worked out from the time of day, the weather and the land
 * in view. Pure maths, unit-tested; the numbers are deliberately small, so the
 * grade sets a mood without repainting the map.
 */
import { Biome, type BiomeId } from '../terrain/biomes';
import type { Weather } from '../types';
import type { RGB, SkyState } from './sky';

export interface Grade {
  /** Multiplies the light before tone mapping. */
  exposure: number;
  /** About mid-grey, 1 unchanged. */
  contrast: number;
  /** 1 unchanged, 0 grey. */
  saturation: number;
  /** Multiplies the highlights (1,1,1 unchanged). */
  gain: RGB;
  /** Added to the shadows, fading out toward the highlights. */
  lift: RGB;
  /** Darkening toward the corners, 0..1. */
  vignette: number;
}

/**
 * Glows scaled up while the effects pass (Effects.tsx) blooms them: window light,
 * runes, the library's emissive props. Prop and library materials read it; 1 without the pass.
 */
export const glowBoost = { value: 1 };

/** What SkyRig last worked out, for the grade. */
export const skyNow: { state: SkyState | null; weather: Weather } = { state: null, weather: 'clear' };

export const NEUTRAL: Grade = { exposure: 1, contrast: 1, saturation: 1, gain: [1, 1, 1], lift: [0, 0, 0], vignette: 0.22 };

/** A grade's change from neutral: exposure, contrast and saturation multiply; gain multiplies; lift adds. */
interface Mood {
  exposure?: number;
  contrast?: number;
  saturation?: number;
  gain?: RGB;
  lift?: RGB;
  vignette?: number;
}

/** Each biome's lean. Kept faint: the land's own colours do most of the work. */
const BIOME_MOOD: Partial<Record<BiomeId, Mood>> = {
  [Biome.Grassland]: { saturation: 1.05 },
  [Biome.Hills]: { saturation: 1.02, gain: [1.02, 1.0, 0.97] },
  [Biome.Forest]: { saturation: 1.02, lift: [0.0, 0.008, 0.002] },
  [Biome.Taiga]: { saturation: 0.92, gain: [0.97, 1.0, 1.03], lift: [0.0, 0.004, 0.01] },
  [Biome.Jungle]: { saturation: 1.1, contrast: 1.03, lift: [0.0, 0.012, 0.004] },
  [Biome.Swamp]: { saturation: 0.84, contrast: 0.94, gain: [1.0, 1.0, 0.9], lift: [0.008, 0.012, 0.0] },
  [Biome.Desert]: { saturation: 1.06, contrast: 1.05, gain: [1.05, 1.0, 0.9] },
  [Biome.Beach]: { saturation: 1.04, gain: [1.03, 1.0, 0.95] },
  [Biome.Mountain]: { saturation: 0.95, contrast: 1.06, gain: [0.98, 1.0, 1.03] },
  [Biome.Snow]: { saturation: 0.9, exposure: 0.95, gain: [0.97, 1.0, 1.05], lift: [0.0, 0.006, 0.016] },
  [Biome.Ocean]: { saturation: 1.0, gain: [0.98, 1.0, 1.02] },
  [Biome.Shallows]: { saturation: 1.02 },
  [Biome.Lake]: { saturation: 1.0 },
};

const DEG = Math.PI / 180;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const mixRGB = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

function apply(g: Grade, m: Mood, k = 1): Grade {
  const pow = (v: number | undefined) => (v === undefined ? 1 : Math.pow(v, k));
  return {
    exposure: g.exposure * pow(m.exposure),
    contrast: g.contrast * pow(m.contrast),
    saturation: g.saturation * pow(m.saturation),
    gain: m.gain ? [g.gain[0] * Math.pow(m.gain[0], k), g.gain[1] * Math.pow(m.gain[1], k), g.gain[2] * Math.pow(m.gain[2], k)] : g.gain,
    lift: m.lift ? [g.lift[0] + m.lift[0] * k, g.lift[1] + m.lift[1] * k, g.lift[2] + m.lift[2] * k] : g.lift,
    vignette: g.vignette + (m.vignette ?? 0) * k,
  };
}

/** The lean of the hour: warm and rich in the golden hours, cool and quiet at night. */
function timeMood(sunHeight: number): Mood[] {
  const deg = sunHeight / DEG;
  // 1 from about 2 degrees up to 12, the long light of morning and evening.
  const golden = smoothstep(-4, 2, deg) * (1 - smoothstep(10, 20, deg));
  // 1 once the sun is six degrees under.
  const night = 1 - smoothstep(-8, -1, deg);
  return [
    { saturation: Math.pow(1.12, golden), contrast: Math.pow(1.04, golden), gain: mixRGB([1, 1, 1], [1.08, 1.0, 0.86], golden), lift: [0.006 * golden, 0.002 * golden, 0] },
    {
      saturation: Math.pow(0.72, night),
      contrast: Math.pow(1.06, night),
      gain: mixRGB([1, 1, 1], [0.86, 0.94, 1.12], night),
      lift: [0.004 * night, 0.008 * night, 0.022 * night],
      vignette: 0.12 * night,
    },
  ];
}

/** The lean of the weather: grey and flat under cloud, softer in fog, hard and dark in a storm. */
function weatherMood(weather: Weather | undefined, clouds: number): Mood {
  const grey = clamp((clouds - 0.3) / 0.7, 0, 1);
  const m: Mood = { saturation: 1 - 0.18 * grey, gain: [1 - 0.03 * grey, 1, 1 + 0.03 * grey] };
  if (weather === 'fog') return { ...m, contrast: 0.86, lift: [0.02, 0.022, 0.026] };
  if (weather === 'storm') return { ...m, contrast: 1.1, exposure: 0.9, vignette: 0.1 };
  return m;
}

/**
 * The grade for this moment. `biomes` weighs the biomes in view (any scale; it
 * is normalised), so a view over the edge of a swamp only half takes its lean.
 */
export function gradeFor(sky: Pick<SkyState, 'sunHeight' | 'clouds'> | null, weather: Weather | undefined, biomes: ArrayLike<number> | null): Grade {
  let g = NEUTRAL;
  if (sky) for (const m of timeMood(sky.sunHeight)) g = apply(g, m);
  if (sky) g = apply(g, weatherMood(weather, sky.clouds));
  if (biomes) {
    let total = 0;
    for (let i = 0; i < biomes.length; i++) total += biomes[i];
    if (total > 0) for (let i = 0; i < biomes.length; i++) {
      const mood = BIOME_MOOD[i as BiomeId];
      if (mood && biomes[i] > 0) g = apply(g, mood, biomes[i] / total);
    }
  }
  return g;
}

/** Moves `from` toward `to` by `t` (0..1), in place, so the grade eases rather than jumps. */
export function easeGrade(from: Grade, to: Grade, t: number): Grade {
  from.exposure += (to.exposure - from.exposure) * t;
  from.contrast += (to.contrast - from.contrast) * t;
  from.saturation += (to.saturation - from.saturation) * t;
  from.vignette += (to.vignette - from.vignette) * t;
  from.gain = mixRGB(from.gain, to.gain, t);
  from.lift = mixRGB(from.lift, to.lift, t);
  return from;
}

/** Counts the biomes over a grid of samples around a centre, `reach` cells each way. */
export function biomesAround(biomes: Uint8Array, width: number, height: number, cx: number, cz: number, reach: number, out: Float32Array, steps = 7): Float32Array {
  out.fill(0);
  const r = Math.max(1, reach);
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const x = Math.floor(cx + ((i / (steps - 1)) * 2 - 1) * r);
      const z = Math.floor(cz + ((j / (steps - 1)) * 2 - 1) * r);
      if (x < 0 || z < 0 || x >= width || z >= height) continue;
      out[biomes[z * width + x]] += 1;
    }
  }
  return out;
}
