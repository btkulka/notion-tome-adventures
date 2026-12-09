import { encodeTerrain } from '../terrain/codec';
import type { LocalDressRequest } from './local';
import type { Dressing } from './types';
import type { TerrainGrid } from '../types';

/**
 * Asks Tome's dev server to dress the map with Claude Code on Ben's subscription (local.ts). Resolves
 * to undefined when there's no dev server to ask (a deployed Tome), so the caller can dress another way.
 */
export async function dressOnThisComputer(
  req: Omit<LocalDressRequest, 'terrain'> & { terrain: TerrainGrid },
  onProgress: (n: number, total: number, scene: string) => void
): Promise<Dressing | undefined> {
  const health = await fetch('/local-dress/health').catch(() => undefined);
  if (!health?.ok || !health.headers.get('content-type')?.includes('json')) return undefined;
  const res = await fetch('/local-dress', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...req, terrain: encodeTerrain(req.terrain) }),
  });
  if (!res.ok || !res.body) throw new Error(`The dresser answered ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl: number;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const msg = JSON.parse(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
      if (msg.type === 'progress') onProgress(msg.n, msg.total, msg.scene);
      else if (msg.type === 'done') return msg.dressing as Dressing;
      else if (msg.type === 'error') throw new Error(msg.message);
    }
  }
  throw new Error('The dresser stopped without an answer');
}
