/**
 * Where the overworld's night lights and chimney smoke come from (map-engine wave 4;
 * drawn by OverworldFx.tsx with `@btkulka/map-engine/fx`). Pure: given the props
 * standing at pins and in settlements (Props3D's placements), it says
 *
 *   - which light sources there are: a warm halo over every settlement building
 *     (bigger for a city than a village) with a few lamp glows round it, a flame at
 *     each camp's fire, and a faint, always-on crystal light at the arcane landmarks
 *     (shrine, wizard's tower, elf spire);
 *   - where smoke rises: the tops of the chimneys the models really have
 *     (chimneys.json, read from the GLB by scripts/models/chimneys.mjs), and fires.
 *
 * Model space is the GLB's (+Y up); a placement stands a model at world
 * (x, z, y) = (p.x, p.z, p.y), turned p.rotation about +Y and scaled p.scale, as
 * Props3D's dress() does. Everything here is deterministic: the same placements
 * give the same lights and emitters in the same order on every client.
 */
import type { LightSource } from '@btkulka/map-engine/fx';
import { Biome } from '../terrain/biomes';
import type { TerrainGrid } from '../types';
import chimneyTable from './chimneys.json';
import type { Placement, PropPlacements } from './props';

export type Vec3 = { x: number; y: number; z: number };

/** Model-space smoke spots (chimney tops, fires) by model name. */
export const CHIMNEYS: Record<string, readonly (readonly [number, number, number])[]> = chimneyTable as unknown as Record<string, [number, number, number][]>;

/** Props that light up or smoke. Props3D hands OverworldFx only these. */
export const FX_PROP = /^(village|town|city|castle)-[a-z]+$|^(camp|shrine|wizardtower|elfspire)-1$/;

type Size = 'village' | 'town' | 'city' | 'castle';

/**
 * A settlement building's light: `halo` is the pool's radius on the ground (tiles)
 * and the real light's strength when it has one; `lamps` small glows on a ring of
 * `ring` tiles; `height` where the halo and its real light hang, model units over the
 * ground: a little over the roofs (village roofs reach about 0.2, a city's towers 0.75),
 * so the light isn't sitting on the nearest roof.
 */
const SETTLEMENT_LIGHT: Record<Size, { halo: number; intensity: number; lamps: number; ring: number; height: number }> = {
  village: { halo: 0.55, intensity: 2.5, lamps: 2, ring: 0.26, height: 0.3 },
  town: { halo: 0.75, intensity: 3.5, lamps: 3, ring: 0.32, height: 0.4 },
  city: { halo: 1.0, intensity: 4.5, lamps: 5, ring: 0.36, height: 0.55 },
  castle: { halo: 0.65, intensity: 3, lamps: 3, ring: 0.3, height: 0.55 },
};

/** Chimneys that smoke at most, per building, at full quality (a city has thirty). */
export const SMOKE_CAP: Record<Size | 'camp', number> = { village: 2, town: 3, city: 5, castle: 2, camp: 1 };

const WARM = '#ffb36b';
const LAMP = '#ffa24d';
const FIRE = '#ff8a3a';
const ARCANE = '#6bc8ff';

/** The arcane landmarks: where their glow hangs (model units up) and how far it reaches. */
const CRYSTAL: Record<string, { height: number; radius: number }> = {
  'shrine-1': { height: 0.18, radius: 0.35 },
  'wizardtower-1': { height: 0.8, radius: 0.5 },
  'elfspire-1': { height: 1.0, radius: 0.55 },
};

const sizeOf = (name: string): Size | null => {
  const head = name.slice(0, name.indexOf('-'));
  return head === 'village' || head === 'town' || head === 'city' || head === 'castle' ? head : null;
};

/** A model-space point to world, as Props3D stands the model. */
export function toWorld(p: Placement, local: readonly [number, number, number]): Vec3 {
  const c = Math.cos(p.rotation);
  const s = Math.sin(p.rotation);
  const lx = local[0] * p.scale;
  const ly = local[1] * p.scale;
  const lz = local[2] * p.scale;
  // Rotation about +Y by θ: x' = x cos θ + z sin θ, z' = −x sin θ + z cos θ.
  return { x: p.x + lx * c + lz * s, y: p.z + ly, z: p.y - lx * s + lz * c };
}

/** 0 … 1 from a position, so each building's lamps sit differently but always the same way. */
const hash = (x: number, y: number) => {
  const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return h - Math.floor(h);
};

/** Is this placement on ground the viewer has never seen (player fog)? Then it shows nothing. */
export type Hidden = (p: Placement) => boolean;
const NEVER: Hidden = () => false;

export interface SettlementLights {
  /** Halos, camp fires and crystals: these share the real PointLights. */
  main: LightSource[];
  /** Lamp glows round the buildings: glow and pool only, no real light. */
  lamps: LightSource[];
}

/** Every light source the placed props give, in placement order (names sorted). */
export function settlementLights(placements: PropPlacements, hidden: Hidden = NEVER): SettlementLights {
  const main: LightSource[] = [];
  const lamps: LightSource[] = [];
  for (const name of Object.keys(placements).sort()) {
    const items = placements[name as keyof PropPlacements] ?? [];
    const size = sizeOf(name);
    for (const p of items) {
      if (hidden(p)) continue;
      const ground = { x: p.x, y: p.z + 0.02, z: p.y };
      if (size) {
        const l = SETTLEMENT_LIGHT[size];
        const r = l.halo * p.scale;
        main.push({
          pos: { x: p.x, y: p.z + l.height * p.scale, z: p.y },
          ground,
          color: WARM,
          radius: r,
          glow: r * 0.7,
          intensity: l.intensity,
          range: r * 3 + 1,
          kind: 'window',
          shadow: false,
        });
        const turn = hash(p.x, p.y) * Math.PI * 2;
        for (let k = 0; k < l.lamps; k++) {
          const a = turn + (k / l.lamps) * Math.PI * 2;
          const rr = l.ring * p.scale * (0.8 + 0.4 * hash(p.x + k, p.y - k));
          const x = p.x + Math.cos(a) * rr;
          const z = p.y + Math.sin(a) * rr;
          lamps.push({ pos: { x, y: p.z + 0.06 * p.scale, z }, ground: { x, y: p.z + 0.02, z }, color: LAMP, radius: 0.16 * p.scale, glow: 0.09 * p.scale, kind: 'flame', shadow: false });
        }
      } else if (name === 'camp-1') {
        const fire = CHIMNEYS[name]?.[0] ?? [0, 0.01, 0.12];
        const at = toWorld(p, [fire[0], fire[1] + 0.03, fire[2]]);
        main.push({ pos: at, ground: { x: at.x, y: p.z + 0.02, z: at.z }, color: FIRE, radius: 0.4 * p.scale, glow: 0.16 * p.scale, intensity: 3, range: 2, kind: 'flame', shadow: false });
      } else if (CRYSTAL[name]) {
        const c = CRYSTAL[name];
        main.push({ pos: { x: p.x, y: p.z + c.height * p.scale, z: p.y }, ground, color: ARCANE, radius: c.radius * p.scale, glow: c.radius * 0.5 * p.scale, intensity: 2, range: 2.5, kind: 'crystal', shadow: false });
      }
    }
  }
  return { main, lamps };
}

/** `count` of `list`'s items, spread evenly through it (all of them if it's short). */
export function spread<T>(list: readonly T[], count: number): T[] {
  if (count >= list.length) return [...list];
  if (count <= 0) return [];
  return Array.from({ length: count }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / count)]);
}

/**
 * Smoke emitters, world positions: up to `SMOKE_CAP × share` chimneys a building
 * (at least one where it has any), and every camp fire. `spots` lets the caller
 * swap a model's spots (a miniature has its own roofs, see OverworldFx).
 */
export function chimneyEmitters(placements: PropPlacements, opts: { share?: number; hidden?: Hidden; spots?: (name: string) => readonly (readonly [number, number, number])[] | undefined } = {}): Vec3[] {
  const share = opts.share ?? 1;
  const hidden = opts.hidden ?? NEVER;
  const spotsOf = opts.spots ?? ((name: string) => CHIMNEYS[name]);
  const out: Vec3[] = [];
  for (const name of Object.keys(placements).sort()) {
    const spots = spotsOf(name);
    if (!spots?.length) continue;
    const size = sizeOf(name) ?? (name === 'camp-1' ? 'camp' : null);
    if (!size) continue;
    const cap = Math.max(1, Math.round(SMOKE_CAP[size] * share));
    const chosen = spread(spots, cap);
    for (const p of placements[name as keyof PropPlacements] ?? []) {
      if (hidden(p)) continue;
      for (const s of chosen) out.push(toWorld(p, s));
    }
  }
  return out;
}

/** How much each biome shows fireflies (woods at night) and snow (0 = none). Tile biomes, terrain/biomes.ts. */
export const FIREFLY_BIOMES: Readonly<Partial<Record<number, number>>> = { [Biome.Forest]: 1, [Biome.Jungle]: 1, [Biome.Swamp]: 0.9, [Biome.Taiga]: 0.45 };
export const SNOW_BIOMES: Readonly<Partial<Record<number, number>>> = { [Biome.Snow]: 1, [Biome.Taiga]: 0.35, [Biome.Mountain]: 0.5 };

/**
 * A mote mask for world (x, z): the biome weight of the tile under it, 0 off the
 * map and on tiles `hiddenTile` says the viewer has never seen (player fog).
 */
export function moteMask(terrain: Pick<TerrainGrid, 'width' | 'height' | 'biomes'>, weights: Readonly<Partial<Record<number, number>>>, hiddenTile?: (tile: number) => boolean): (x: number, z: number) => number {
  const { width: W, height: H, biomes } = terrain;
  return (x, z) => {
    const tx = Math.floor(x);
    const ty = Math.floor(z);
    if (tx < 0 || ty < 0 || tx >= W || ty >= H) return 0;
    const i = ty * W + tx;
    if (hiddenTile?.(i)) return 0;
    return weights[biomes[i]] ?? 0;
  };
}

/** How many tiles of the map would show these motes at all (weight over 0): none, and they aren't made. */
export function moteTiles(terrain: Pick<TerrainGrid, 'biomes'>, weights: Readonly<Partial<Record<number, number>>>): number {
  let n = 0;
  for (let i = 0; i < terrain.biomes.length; i++) if ((weights[terrain.biomes[i]] ?? 0) > 0) n++;
  return n;
}
