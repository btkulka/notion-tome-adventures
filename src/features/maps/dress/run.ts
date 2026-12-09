import { tacticalOf } from '../battle/tactical';
import { loadLibrary } from '../render/library';
import type { BattleZones, MapObject, PropObject, TerrainGrid, TokenObject } from '../types';
import { converseViaWorker } from './ask';
import { dressMap } from './dress';
import { dressOnThisComputer } from './local-client';
import type { Dressing, Example } from './types';

/** The dresser's name, wherever the DM sees it. */
export const DRESSER = 'Marmadas';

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

/** Scenes the DM rated well before, to show the model as examples; none if the record can't be read. */
async function examples(): Promise<Example[]> {
  try {
    const res = await fetch('/api/dress-examples');
    return res.ok ? ((await res.json()) as { examples: Example[] }).examples : [];
  } catch {
    return [];
  }
}

/**
 * Dresses a battle map with Haiku: on this computer through Claude Code (Ben's subscription), else
 * through the Worker's key, else by rules. Returns what to add and what to take away; saves nothing.
 */
export async function runDresser(req: DressRequest, onProgress: (n: number, total: number, scene: string) => void): Promise<Dressing> {
  const liked = await examples();
  const local = await dressOnThisComputer({ ...req, width: req.terrain.width, height: req.terrain.height, examples: liked }, onProgress);
  if (local) return local;
  const library = await loadLibrary();
  const tactical = tacticalOf(req.terrain, req.props.map((p) => ({ x: p.x, y: p.y, model: p.data.model, scale: p.data.scale, rot: p.rot })));
  return dressMap(
    { ...req, tactical, library: library.models, examples: liked },
    { converse: converseViaWorker(req.mapId), request: req.request, onProgress: (n, total, scene) => onProgress(n, total, scene.name) }
  );
}

/**
 * Keeps a committed dressing in the training record (dress_runs): what the model saw and did, and the
 * object ids it made, so later edits can be traced. Returns the run's id, or undefined if it couldn't be kept.
 */
export async function recordDressing(mapId: string, mode: 'walk' | 'generate' | 'request', req: Pick<DressRequest, 'biome' | 'layout' | 'request'>, d: Dressing, added: MapObject[], removed: MapObject[]): Promise<string | undefined> {
  if (!d.scenes.some((s) => s.by === 'ai')) return undefined; // rules-only runs teach nothing
  const brief = (o: MapObject) => ({ id: o.id, model: (o.data as { model?: string }).model, x: o.x, y: o.y, rot: o.rot });
  try {
    const res = await fetch(`/api/maps/${encodeURIComponent(mapId)}/dress-runs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode, request: req.request, biome: req.biome, layout: req.layout, added: added.map(brief), removed: removed.map(brief), scenes: d.scenes }),
    });
    return res.ok ? ((await res.json()) as { id: string }).id : undefined;
  } catch {
    return undefined;
  }
}

/** The DM's verdict on a dressing, or that they undid it. */
export async function rateDressing(runId: string, change: { rating?: 1 | -1 | null; comment?: string; undone?: boolean }) {
  await fetch(`/api/dress-runs/${encodeURIComponent(runId)}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change) }).catch(() => {});
}

/** One line for the status bar on how a dressing went. */
export function dressingSummary(d: Dressing, request?: string): string {
  const byAi = d.scenes.filter((s) => s.by === 'ai').length;
  const why = d.scenes.find((s) => s.note)?.note;
  const changes = `${d.objects.length} props added${d.removed.length ? `, ${d.removed.length} taken away` : ''}`;
  if (request) return byAi ? `${DRESSER}: ${d.scenes[0]?.story || 'done'} (${changes})` : `${DRESSER} couldn't do that${why ? `: ${why}` : ''}`;
  if (!d.objects.length) return 'Nothing fit: the ground is already full';
  return `${DRESSER} dressed ${d.scenes.length} scenes, ${changes}: ${byAi} by ${DRESSER}, ${d.scenes.length - byAi} by rules${why ? ` (${why})` : ''}`;
}
