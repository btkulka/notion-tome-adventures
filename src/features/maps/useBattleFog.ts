import { useMemo } from 'react';
import { tacticalOf, type Tactical } from './battle/tactical';
import { useLibrary } from './render/library';
import { isNight } from './travel/travel';
import type { MapObject, PropObject, TerrainGrid, TokenObject, Weather } from './types';
import { battleVisibility, type Viewer } from './vision/battle';
import { fogFade } from './vision/fog';

/** What sight needs of a hero: their darkvision and the light they carry (Character has both). */
export interface Sighted {
  id: string;
  darkvision: number;
  lightSource: string;
}

/** The squares the party's heroes see from where their tokens stand. */
export function partyViewers(objects: MapObject[], heroes: Sighted[]): Viewer[] {
  const byId = new Map(heroes.map((h) => [h.id, h]));
  return objects
    .filter((o): o is TokenObject => o.type === 'token' && o.data.side !== 'foe')
    .map((t) => {
      const hero = t.data.characterId ? byId.get(t.data.characterId) : undefined;
      return { x: Math.floor(t.x), y: Math.floor(t.y), cells: Math.max(1, t.data.cells ?? 1), darkvision: hero?.darkvision ?? 0, light: hero?.lightSource ?? 'None' };
    });
}

export const tacticalOfObjects = (terrain: TerrainGrid, objects: MapObject[]): Tactical =>
  tacticalOf(terrain, objects.filter((o): o is PropObject => o.type === 'prop').map((p) => ({ x: p.x, y: p.y, model: p.data.model, scale: p.data.scale, rot: p.rot })));

/**
 * A battle map's fog: what the party's heroes see now from their tokens (line
 * of sight over the ground and past what stands on it, darkvision and light at
 * night), over what they have seen before. Null fade without terrain or
 * explored squares, or before any hero stands on the map.
 */
export function useBattleFog(
  terrain: TerrainGrid | null,
  objects: MapObject[],
  explored: Uint8Array | null,
  heroes: Sighted[],
  worldMinutes: number,
  weather: Weather
): { fade: Float32Array | null; visible: Uint8Array | null } {
  const props = useMemo(() => objects.filter((o) => o.type === 'prop'), [objects]);
  // Library props block sight once the library's index has loaded.
  const library = useLibrary();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tactical = useMemo(() => (terrain?.local ? tacticalOfObjects(terrain, props) : null), [terrain, props, library]);
  // Only where the heroes stand moves the sight; foes moving doesn't.
  const viewers = useMemo(() => partyViewers(objects, heroes), [objects, heroes]);
  const key = viewers.map((v) => `${v.x},${v.y},${v.cells},${v.darkvision},${v.light}`).join('|');
  const night = isNight(worldMinutes);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const visible = useMemo(() => (tactical && viewers.length ? battleVisibility(tactical, viewers, { night, weather }) : null), [tactical, key, night, weather]);
  const fade = useMemo(
    () => (terrain && explored && visible ? fogFade(terrain.width, terrain.height, visible, explored) : null),
    [terrain, explored, visible]
  );
  return { fade, visible };
}
