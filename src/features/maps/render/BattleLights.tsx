/**
 * Firelight on a battle map after dark: the torches and lanterns the heroes
 * carry (as far as vision/battle.ts lets them see by it) and what burns on the
 * map (the library's light props, a camp). A fixed handful of point lights is
 * always mounted, dark by day, and each frame given to the sources nearest the
 * camera: adding lights later would recompile every material.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { libraryPropOf } from '../battle/libraryProps';
import { FEET_PER_CELL } from '../constants';
import { isNight } from '../travel/travel';
import type { MapObject, PropObject, TerrainGrid, TokenObject } from '../types';
import { LIGHT_FEET } from '../vision/battle';
import { groundHeight } from './geometry';
import { useLibrary } from './library';

/** Point lights kept for firelight. */
const LIGHTS = 6;

interface Source {
  x: number;
  y: number;
  /** Height above the ground, world units. */
  lift: number;
  /** Squares the light reaches. */
  reach: number;
  color: string;
  /** Flicker phase, so no two flames beat together. */
  phase: number;
}

/** What a hero carries, by their character id. */
export interface HeroLight {
  id: string;
  lightSource: string;
}

export function battleLightSources(terrain: TerrainGrid, objects: MapObject[], heroes: HeroLight[]): Source[] {
  const carried = new Map(heroes.map((h) => [h.id, h.lightSource]));
  const out: Source[] = [];
  for (const o of objects) {
    if (o.type === 'token') {
      const t = o as TokenObject;
      const feet = LIGHT_FEET[(t.data.characterId && carried.get(t.data.characterId)) || 'None'] ?? 0;
      if (!feet) continue;
      const cells = Math.max(1, t.data.cells ?? 1);
      out.push({ x: t.x + cells / 2, y: t.y + cells / 2, lift: 0.75, reach: feet / FEET_PER_CELL, color: '#FFB860', phase: out.length * 1.7 });
    } else if (o.type === 'prop') {
      const p = o as PropObject;
      const lib = libraryPropOf(p.data.model);
      const burns = lib ? lib.cat === 'light' : p.data.model.startsWith('camp-');
      if (burns) out.push({ x: p.x, y: p.y, lift: 0.5, reach: 6, color: '#FF9A40', phase: out.length * 1.7 });
    }
  }
  for (const s of out) s.lift += groundHeight(terrain, s.x, s.y);
  return out;
}

export function BattleLights({ terrain, objects, heroes, minutes }: { terrain: TerrainGrid; objects: MapObject[]; heroes: HeroLight[]; minutes: number | null }) {
  // The library's index says which of its props are lights; recount once it has loaded.
  const library = useLibrary();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const sources = useMemo(() => battleLightSources(terrain, objects, heroes), [terrain, objects, heroes, library]);
  const lights = useRef<(THREE.PointLight | null)[]>([]);
  const glow = useRef(0);
  const order = useMemo(() => sources.map((_, i) => i), [sources]);

  useFrame((state, dt) => {
    const night = minutes !== null && isNight(minutes) ? 1 : 0;
    glow.current += (night - glow.current) * (1 - Math.exp(-dt * 2));
    // Nearest the point the camera looks at first.
    const target = (state.controls as unknown as { target?: THREE.Vector3 } | null)?.target ?? state.camera.position;
    order.sort((a, b) => Math.hypot(sources[a].x - target.x, sources[a].y - target.z) - Math.hypot(sources[b].x - target.x, sources[b].y - target.z));
    const t = state.clock.elapsedTime;
    for (let k = 0; k < LIGHTS; k++) {
      const light = lights.current[k];
      if (!light) continue;
      const s = sources[order[k]];
      if (!s || glow.current < 0.01) {
        light.intensity = 0;
        continue;
      }
      const flicker = 0.88 + 0.08 * Math.sin(t * 9.1 + s.phase) + 0.04 * Math.sin(t * 23.7 + s.phase * 2.3);
      light.position.set(s.x, s.lift, s.y);
      light.color.set(s.color);
      light.distance = s.reach;
      light.intensity = 2.6 * glow.current * flicker;
    }
  });

  return (
    <>
      {Array.from({ length: LIGHTS }, (_, k) => (
        <pointLight key={k} ref={(l) => (lights.current[k] = l)} intensity={0} distance={6} decay={1.3} />
      ))}
    </>
  );
}
