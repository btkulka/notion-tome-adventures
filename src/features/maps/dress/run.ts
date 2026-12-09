import { tacticalOf } from '../battle/tactical';
import { loadLibrary } from '../render/library';
import type { BattleZones, PropObject, TerrainGrid, TokenObject } from '../types';
import { converseViaWorker } from './ask';
import { dressMap } from './dress';
import { dressOnThisComputer } from './local-client';
import type { Dressing } from './types';

export interface DressRequest {
  mapId: string;
  terrain: TerrainGrid;
  zones: BattleZones;
  biome: number;
  layout: string;
  density: number;
  seed: number;
  props: PropObject[];
  tokens: TokenObject[];
  /** What the DM asked for, in their words; without it, the whole map is dressed scene by scene. */
  request?: string;
}

/**
 * Dresses a battle map with Haiku: on this computer through Claude Code (Ben's subscription), else
 * through the Worker's key, else by rules. Returns what to add and what to take away; saves nothing.
 */
export async function runDresser(req: DressRequest, onProgress: (n: number, total: number, scene: string) => void): Promise<Dressing> {
  const local = await dressOnThisComputer({ ...req, width: req.terrain.width, height: req.terrain.height }, onProgress);
  if (local) return local;
  const library = await loadLibrary();
  const tactical = tacticalOf(req.terrain, req.props.map((p) => ({ x: p.x, y: p.y, model: p.data.model, scale: p.data.scale })));
  return dressMap(
    { ...req, tactical, library: library.models },
    { converse: converseViaWorker(req.mapId), request: req.request, onProgress: (n, total, scene) => onProgress(n, total, scene.name) }
  );
}

/** One line for the status bar on how a dressing went. */
export function dressingSummary(d: Dressing, request?: string): string {
  const byAi = d.scenes.filter((s) => s.by === 'ai').length;
  const why = d.scenes.find((s) => s.note)?.note;
  const changes = `${d.objects.length} props added${d.removed.length ? `, ${d.removed.length} taken away` : ''}`;
  if (request) return byAi ? `Haiku: ${d.scenes[0]?.story || 'done'} (${changes})` : `Haiku couldn't do that${why ? `: ${why}` : ''}`;
  if (!d.objects.length) return 'Nothing fit: the ground is already full';
  return `Dressed in ${d.scenes.length} scenes, ${changes}: ${byAi} by Haiku, ${d.scenes.length - byAi} by rules${why ? ` (${why})` : ''}`;
}
