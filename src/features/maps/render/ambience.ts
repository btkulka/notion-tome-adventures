/**
 * The map's ambient beds (map-engine wave 5): birdsong over woods by day, crickets
 * and owls at night, lapping water by lakes and coasts, wind on open and high ground,
 * a village's bustle near a settlement by day, the quiet night countryside. The mix is
 * the engine's (`@btkulka/map-engine/audio`, Starfall's six beds); this file says what
 * Tome's land is in its terms, and how loud the whole bus is. MapAmbience.tsx plays it.
 *
 * Local to each browser and never synced: the jukebox (features/sound) is the table's;
 * this is only what the land under your own view sounds like, kept well under the music.
 */
import { createAmbienceMix, STARFALL_BEDS, type AmbienceMix, type AmbienceWorld, type LandClass } from '@btkulka/map-engine/audio';
import { useCallback, useEffect, useState } from 'react';
import { BIOMES, Biome, isWater, type BiomeId } from '../terrain/biomes';
import type { PinType, TerrainGrid } from '../types';

/** The beds, by the engine's ids. Their loops are public/audio/ambience/amb_<id>.ogg (Starfall's, made with ElevenLabs). */
export const AMBIENCE_BEDS = Object.keys(STARFALL_BEDS);
export const ambienceUrl = (bed: string) => `/audio/ambience/amb_${bed}.ogg`;

/** Woods for the birds and crickets. Swamps count: they're wooded and loud at night. */
const WOODED: ReadonlySet<number> = new Set([Biome.Forest, Biome.Taiga, Biome.Jungle, Biome.Swamp]);

/** A tile's land as the survey hears it: 'forest', 'water', or the biome's own key (open ground). */
export function landAt(terrain: Pick<TerrainGrid, 'width' | 'height' | 'biomes'>, x: number, y: number): string | undefined {
  if (x < 0 || y < 0 || x >= terrain.width || y >= terrain.height) return undefined;
  const b = terrain.biomes[y * terrain.width + x];
  if (WOODED.has(b)) return 'forest';
  if (isWater(b)) return 'water';
  return BIOMES[b as BiomeId]?.key ?? 'open';
}

export const classifyLand = (k: string): LandClass => (k === 'forest' ? 'forest' : k === 'water' ? 'water' : 'open');

/** How far (tiles) a settlement's sound carries: full at its pin, nothing past this. */
const VILLAGE_REACH: Partial<Record<PinType, number>> = { village: 2.5, town: 3.5, city: 5, castle: 3, camp: 1.5 };

/** A pin by its tile (MapView's sites). */
export interface SoundPin {
  x: number;
  y: number;
  pinType: PinType;
}

/** 0 … 1: how much settlement is heard at tile (x, y), the loudest settlement in reach. */
export function villageAt(pins: readonly SoundPin[], x: number, y: number): number {
  let best = 0;
  for (const p of pins) {
    const reach = VILLAGE_REACH[p.pinType];
    if (!reach) continue;
    const d = Math.hypot(p.x - x, p.y - y);
    best = Math.max(best, 1 - d / reach);
  }
  return best;
}

/**
 * The survey's view of a Tome map. Heights are the tile's steps scaled to Starfall's
 * levels (a step is 0.2 of one), so a hill two steps above its surroundings is windy.
 */
export function ambienceWorld(terrain: TerrainGrid, pins: readonly SoundPin[]): AmbienceWorld {
  return {
    terrainAt: (x, y) => landAt(terrain, x, y),
    heightAt: (x, y) => {
      const cx = Math.min(terrain.width - 1, Math.max(0, x));
      const cy = Math.min(terrain.height - 1, Math.max(0, y));
      return terrain.heights[cy * terrain.width + cx] * 0.2;
    },
    villageAt: (x, y) => villageAt(pins, x, y),
  };
}

/** The mix for a map. */
export function mapAmbienceMix(terrain: TerrainGrid, pins: readonly SoundPin[]): AmbienceMix {
  return createAmbienceMix(ambienceWorld(terrain, pins), { classify: classifyLand });
}

/**
 * The "camera distance" the mix fades toward general wind and night with, from an
 * orthographic view: the tiles across the view's height. Starfall starts blending at
 * 20 and is all general at 60; Tome's close zoom shows about 10–25 tiles.
 */
export const viewDistance = (viewHeightPx: number, zoom: number) => viewHeightPx / Math.max(1e-6, zoom);

/** The whole bus at full device volume: quiet, it sits under the table's music. */
export const AMBIENCE_LEVEL = 0.3;
/** And quieter again while the jukebox is playing something. */
export const UNDER_MUSIC = 0.5;

/**
 * The bus gain: this device's volume and mute (the same as the jukebox's, squared
 * as its sliders are), lower under music, nothing when ambience is off.
 */
export function ambienceGain(device: { volume: number; muted: boolean }, musicPlaying: boolean, enabled: boolean): number {
  if (!enabled || device.muted) return 0;
  return AMBIENCE_LEVEL * device.volume * device.volume * (musicPlaying ? UNDER_MUSIC : 1);
}

const KEY = 'tome.mapAmbience';
const EVENT = 'tome-map-ambience';

function readEnabled(): boolean {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
}

/** Ambient sound on the map, on or off for this browser (on unless turned off), synced across components and tabs. */
export function useMapAmbience(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(readEnabled);
  useEffect(() => {
    const sync = () => setOn(readEnabled());
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  const set = useCallback((v: boolean) => {
    try {
      localStorage.setItem(KEY, v ? 'on' : 'off');
    } catch {
      // Storage blocked: it lasts for this visit.
    }
    setOn(v);
    window.dispatchEvent(new Event(EVENT));
  }, []);
  return [on, set];
}
