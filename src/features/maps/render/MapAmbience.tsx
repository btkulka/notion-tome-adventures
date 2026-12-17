/**
 * The land's ambient sound under the view (render/ambience.ts): mounted inside a map's
 * canvas, so it plays only while a map is open. Each frame the engine's mix hears the
 * tiles round the middle of the view at the sky's night, and the local bus
 * (features/sound/ambientBeds.ts) follows its levels. Nothing goes to the table.
 *
 * Loudness: this device's volume and mute from the jukebox (TableAudioProvider), or
 * the saved device setting outside one; lower while the jukebox plays; off with the
 * Ambience switch in the graphics menu.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { AmbientBeds } from '@/features/sound/ambientBeds';
import { isSounding } from '@/features/sound/jukebox';
import { useTableAudio } from '@/features/sound/useTableAudio';
import type { TerrainGrid } from '../types';
import { AMBIENCE_BEDS, ambienceGain, ambienceUrl, mapAmbienceMix, useMapAmbience, viewDistance, type SoundPin } from './ambience';
import { propUniforms } from './models';

const DEVICE_KEY = 'tome.sound.device';

/** The device setting TableAudioProvider keeps, for pages without one. */
function savedDevice(): { volume: number; muted: boolean } {
  try {
    const saved = JSON.parse(localStorage.getItem(DEVICE_KEY) ?? 'null') as { volume?: number; muted?: boolean } | null;
    if (saved && typeof saved.volume === 'number') return { volume: Math.min(1, Math.max(0, saved.volume)), muted: Boolean(saved.muted) };
  } catch {
    // Defaults below.
  }
  return { volume: 0.8, muted: false };
}

const FILES = Object.fromEntries(AMBIENCE_BEDS.map((id) => [id, ambienceUrl(id)]));

export function MapAmbience({ terrain, pins }: { terrain: TerrainGrid; pins: readonly SoundPin[] }) {
  const [enabled] = useMapAmbience();
  const audio = useTableAudio();
  const device = audio?.device ?? null;
  const music = Boolean(audio && audio.audible && isSounding(audio.jukebox));
  const gain = useMemo(() => ambienceGain(device ?? savedDevice(), music, enabled), [device, music, enabled]);
  const gainRef = useRef(gain);
  gainRef.current = gain;

  const mix = useMemo(() => mapAmbienceMix(terrain, pins), [terrain, pins]);
  const beds = useRef<AmbientBeds | null>(null);
  useEffect(() => {
    const b = new AmbientBeds(FILES);
    beds.current = b;
    return () => {
      b.dispose();
      beds.current = null;
    };
  }, []);

  const dir = useMemo(() => new THREE.Vector3(), []);
  useFrame((state, dt) => {
    const b = beds.current;
    if (!b) return;
    const g = gainRef.current;
    if (g > 0) {
      // The middle of the view, a tile up (about the ground), in tiles.
      const cam = state.camera;
      cam.getWorldDirection(dir);
      const t = dir.y < -1e-3 ? (1 - cam.position.y) / dir.y : 0;
      const fx = cam.position.x + dir.x * t;
      const fz = cam.position.z + dir.z * t;
      const zoom = (cam as THREE.OrthographicCamera).zoom ?? 1;
      mix.update(Math.min(dt, 0.5), Math.floor(fx), Math.floor(fz), propUniforms.uNightGlow.value, viewDistance(state.size.height, zoom));
    }
    b.set(g, mix.levels);
  });

  return null;
}
