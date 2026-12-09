import type { Converse } from './types';

/** One model turn through the Worker, which holds the Anthropic key and calls Haiku (worker/api/dress.ts). */
export const converseViaWorker = (mapId: string, signal?: AbortSignal): Converse => async (system, messages, tools) => {
  const res = await fetch('/api/dress', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mapId, system, messages, tools }),
    signal,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(`${res.status}: ${body.error ?? 'the dresser could not be reached'}`);
  }
  return res.json();
};
