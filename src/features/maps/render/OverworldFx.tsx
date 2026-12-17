/**
 * The overworld after dark and in the wind (map-engine wave 4): settlements glow at
 * night (a warm halo and a pool of light at every building, lamp glows round it, a
 * few real lights near the middle of the view), camp fires burn, the arcane
 * landmarks shine faintly all day, chimneys smoke (wave 4); fireflies drift over the
 * woods after dark and snow falls over snowfields (wave 5, MOTES). Sources, emitters
 * and masks come from fxSources.ts; drawing is `@btkulka/map-engine/fx`
 * (createLightRig, createSmoke, createMotes), ticked here.
 *
 * The engine's `/react` wrappers are built against React 19 and R3F 9, Tome runs
 * React 18 and R3F 8, so Tome drives the plain fx objects from its own useFrame.
 *
 * Night is propUniforms.uNightGlow (SkyRig eases it with the sun). Quality
 * (quality.ts): High has REAL_LIGHTS PointLights, smoke at full and the glows
 * bright enough for Effects' bloom to catch the lamps; Standard has no real lights
 * (glows and pools only), half the chimneys smoking, thinner smoke. The light pool
 * is the same size whatever the sources, so materials never recompile as the map
 * changes, only when the quality does. Battle maps keep BattleLights (this is only
 * mounted by Props3D, the overworld's props).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { createLightRig, createMotes, createSmoke, type LightRig, type Motes, type Smoke } from '@btkulka/map-engine/fx';
import type { TerrainGrid } from '../types';
import { weatherUniforms } from './clouds';
import { chimneyEmitters, CHIMNEYS, FIREFLY_BIOMES, moteMask, moteTiles, settlementLights, SNOW_BIOMES, type Hidden } from './fxSources';
import { groundHeight } from './geometry';
import { propUniforms, type PropMini } from './models';
import type { PropPlacements } from './props';
import { useRenderQuality } from './quality';
import type { FogMode } from './tint';

/** PointLights on High (Standard has none). */
const REAL_LIGHTS = 4;

/**
 * Real-light strength. Like the company's campfire in SkyRig (2.2, decay 1.5, 0.9 up)
 * but hung nearer the roofs, so weaker: a city's light is about 4.5 × 0.13 × 0.85 ≈ 0.5,
 * a village's 0.3, reaching three halo radii (+1 tile).
 */
const LIGHT_GAIN = 0.13;
const LIGHT_DECAY = 1.5;

/**
 * Glow strength. With Effects' pass on (High: the frame is tone mapped and graded
 * afterwards, bloom catches luminance over 1.15) the lamps' cores clear the
 * threshold (lamp colour's luminance ≈ 0.47 × 2.6 ≈ 1.2) and the halos don't
 * (≈ 0.55 × 1.4 × 0.85 ≈ 0.65), so lamps and fires sparkle and towns don't turn
 * to blobs. Without it the glows are drawn as they are, untoned: the engine's
 * defaults (Starfall's 0.55) for halos, a little more for the small lamps.
 */
const GAINS = {
  post: { main: { glowGain: 1.4, poolGain: 0.16, lightGain: LIGHT_GAIN }, lamps: { glowGain: 2.6, poolGain: 0.12, lightGain: 0 } },
  plain: { main: { glowGain: 0.55, poolGain: 0.13, lightGain: LIGHT_GAIN }, lamps: { glowGain: 0.9, poolGain: 0.1, lightGain: 0 } },
};

/** Smoke at the map's scale (a house is a tenth of a tile; Starfall's defaults are for a house a tile wide). */
const SMOKE = { life: 5, rise: 0.38, drift: 0.32, r0: 0.012, r1: 0.075, peak: 0.42 };

/**
 * Motes (the engine's Stillfall flow field) round the middle of the view: fireflies
 * over woods after dark, snow over snowfields and high ground all day. Sized for the
 * map: a firefly about half a house across, the box about the view at a close zoom
 * (14 tiles each way), the flow field's eddies a quarter tile (unit 0.01). Standard
 * has fewer. `lift` keeps them off the ground (fireflies hang round the treetops).
 */
const MOTES = {
  fireflies: { biomes: FIREFLY_BIOMES, high: 420, standard: 160, radius: 14, height: 0.55, pointSize: 0.018, lift: 0.12, dayKeep: 0 },
  snow: { biomes: SNOW_BIOMES, high: 700, standard: 260, radius: 14, height: 1.6, pointSize: 0.012, lift: 0.02, dayKeep: 1 },
} as const;
const MOTE_UNIT = 0.01;

const night = () => propUniforms.uNightGlow.value;

const down = new THREE.Vector3(0, -1, 0);

/**
 * A miniature has its own roofs: each of the Blender model's chimney spots is
 * dropped onto the mini from above and smokes from the roof it lands on, or not at
 * all if it lands in a street.
 */
function miniSpots(mini: PropMini, spots: readonly (readonly [number, number, number])[]): [number, number, number][] {
  const mesh = new THREE.Mesh(mini.geometry);
  const ray = new THREE.Raycaster();
  const out: [number, number, number][] = [];
  for (const [x, , z] of spots) {
    ray.set(new THREE.Vector3(x, 5, z), down);
    const hit = ray.intersectObject(mesh, false)[0];
    if (hit && hit.point.y > 0.08) out.push([x, hit.point.y + 0.01, z]);
  }
  return out;
}

export function OverworldFx({
  terrain,
  seed,
  placements,
  fade,
  fogMode,
  visible = true,
  minis,
}: {
  terrain: TerrainGrid;
  seed: number;
  placements: PropPlacements;
  fade: Float32Array | null;
  fogMode: FogMode;
  visible?: boolean;
  minis: Map<string, PropMini> | null;
}) {
  const [quality] = useRenderQuality();
  const high = quality === 'high';
  const scene = useThree((s) => s.scene);
  const gl = useThree((s) => s.gl);

  // Effects (High's finishing pass) turns the renderer's tone mapping off while it draws the frame.
  const [post, setPost] = useState(() => gl.toneMapping === THREE.NoToneMapping);
  useFrame(() => {
    const now = gl.toneMapping === THREE.NoToneMapping;
    if (now !== post) setPost(now);
  });

  // Players see no lights or smoke on ground they've never seen (Props3D hides those props too).
  const hidden = useMemo<Hidden>(() => (fogMode === 'player' && fade ? (p) => fade[p.tile] >= 0.999 : () => false), [fade, fogMode]);
  const lights = useMemo(() => settlementLights(placements, hidden), [placements, hidden]);
  const fresh = useMemo(() => {
    const own = new Map<string, readonly (readonly [number, number, number])[]>();
    for (const name of Object.keys(placements)) {
      const mini = minis?.get(name);
      const spots = CHIMNEYS[name];
      if (spots) own.set(name, mini ? miniSpots(mini, spots) : spots);
    }
    return chimneyEmitters(placements, { share: high ? 1 : 0.5, hidden, spots: (name) => own.get(name) });
  }, [placements, minis, hidden, high]);
  // The same chimneys keep the same smoke (fog moving elsewhere doesn't restart every puff).
  const kept = useRef<{ key: string; list: typeof fresh }>({ key: '', list: fresh });
  const freshKey = JSON.stringify(fresh);
  if (freshKey !== kept.current.key) kept.current = { key: freshKey, list: fresh };
  const emitters = kept.current.list;

  // The two light rigs: halos, fires and crystals share the real lights; lamps are glow and pool only.
  const rigs = useRef<{ main: LightRig; lamps: LightRig } | null>(null);
  const sourcesRef = useRef(lights);
  sourcesRef.current = lights;
  useEffect(() => {
    const g = GAINS[post ? 'post' : 'plain'];
    const main = createLightRig({ scene, sources: sourcesRef.current.main, realLights: high ? REAL_LIGHTS : 0, range: 3, decay: LIGHT_DECAY, ...g.main });
    const lamps = createLightRig({ scene, sources: sourcesRef.current.lamps, realLights: 0, ...g.lamps });
    main.group.name = 'Tome settlement lights';
    lamps.group.name = 'Tome settlement lamps';
    rigs.current = { main, lamps };
    return () => {
      main.dispose();
      lamps.dispose();
      rigs.current = null;
    };
  }, [scene, high, post]);
  useEffect(() => {
    rigs.current?.main.setSources(lights.main);
    rigs.current?.lamps.setSources(lights.lamps);
  }, [lights]);

  // Smoke, rebuilt when the chimneys change; it drifts the way the clouds do.
  const smoke = useRef<Smoke | null>(null);
  useEffect(() => {
    const w = weatherUniforms.uWind.value;
    const s = createSmoke(scene, emitters, { ...SMOKE, puffs: high ? 10 : 6, wind: { dirX: w.x, dirY: w.y } });
    if (s) s.mesh.name = 'Tome chimney smoke';
    smoke.current = s;
    return () => {
      s?.dispose();
      smoke.current = null;
    };
  }, [scene, emitters, high]);

  // Motes. The mask and ground read refs, so fog moving doesn't rebuild them (the flow keeps going).
  const moteLook = useRef<{ terrain: TerrainGrid; hiddenTile: (tile: number) => boolean }>({ terrain, hiddenTile: () => false });
  moteLook.current = { terrain, hiddenTile: fogMode === 'player' && fade ? (i: number) => fade[i] >= 0.999 : () => false };
  const motes = useRef<Motes[]>([]);
  const fireflyLand = useMemo(() => moteTiles(terrain, FIREFLY_BIOMES) > 0, [terrain]);
  const snowLand = useMemo(() => moteTiles(terrain, SNOW_BIOMES) > 0, [terrain]);
  useEffect(() => {
    const made: Motes[] = [];
    for (const kind of ['fireflies', 'snow'] as const) {
      const m = MOTES[kind];
      if (!(kind === 'snow' ? snowLand : fireflyLand)) continue;
      let cached: { terrain: TerrainGrid; mask: (x: number, z: number) => number } | null = null;
      made.push(
        createMotes(scene, {
          kind,
          seed: seed + (kind === 'snow' ? 7 : 3),
          count: high ? m.high : m.standard,
          unit: MOTE_UNIT,
          radius: m.radius,
          height: m.height,
          pointSize: m.pointSize,
          dayKeep: m.dayKeep,
          groundAt: (x, z) => groundHeight(moteLook.current.terrain, x, z) + m.lift,
          mask: (x, z) => {
            const t = moteLook.current.terrain;
            if (cached?.terrain !== t) cached = { terrain: t, mask: moteMask(t, m.biomes, (i) => moteLook.current.hiddenTile(i)) };
            return cached.mask(x, z);
          },
        })
      );
    }
    motes.current = made;
    return () => {
      made.forEach((m) => m.dispose());
      motes.current = [];
    };
    // Rebuilt when the map gains or loses woods or snow, not on every edit.
  }, [scene, high, seed, fireflyLand, snowLand]);

  // The real lights gather round the point at the middle of the view, a tile up (about the ground's height).
  const focus = useMemo(() => new THREE.Vector3(), []);
  const dir = useMemo(() => new THREE.Vector3(), []);
  useFrame((state, dt) => {
    const r = rigs.current;
    const n = night();
    const cam = state.camera;
    cam.getWorldDirection(dir);
    const t = dir.y < -1e-3 ? (1 - cam.position.y) / dir.y : 0;
    focus.copy(cam.position).addScaledVector(dir, t);
    if (r) {
      r.main.group.visible = r.lamps.group.visible = visible;
      if (visible) {
        r.main.update(focus, n, state.clock.elapsedTime);
        r.lamps.update(focus, n, state.clock.elapsedTime);
      }
    }
    for (const m of motes.current) {
      m.points.visible = visible;
      if (visible) m.update(Math.min(dt, 0.1), focus, n);
    }
    const s = smoke.current;
    if (s) {
      s.mesh.visible = visible;
      if (visible) s.update(Math.min(dt, 0.1), n, cam);
    }
  });

  return null;
}
