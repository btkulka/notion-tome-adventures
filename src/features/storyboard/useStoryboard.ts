import { useCallback, useEffect, useRef, useState } from 'react';
import { useTable, type TableMessage } from '@/features/maps/useTable';
import { storyboardsApi, type Audience, type Storyboard } from './api';
import type { StoryDoc } from './story';

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');

/**
 * One storyboard or page being edited: the saved copy, the working copy, and
 * saving with the version it was made from. When someone else saves it (a
 * shared page), an untouched copy reloads; a changed one is told.
 */
export function useStoryboard(campaignId: string, id: string) {
  const [saved, setSaved] = useState<Storyboard | null>(null);
  const [title, setTitle] = useState('');
  const [doc, setDoc] = useState<StoryDoc | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stale, setStale] = useState(false);

  const load = useCallback(() => {
    storyboardsApi.get(id).then((sb) => {
      setSaved(sb);
      setTitle(sb.title);
      setDoc(sb.doc);
      setStale(false);
    }).catch((err) => setError(errorText(err)));
  }, [id]);
  useEffect(load, [load]);

  const dirty = !!saved && !!doc && (title !== saved.title || JSON.stringify(doc) !== JSON.stringify(saved.doc));
  const latest = useRef({ dirty, version: saved?.version });
  latest.current = { dirty, version: saved?.version };

  useTable(campaignId, (msg: TableMessage) => {
    if (msg.type !== 'storyboard' || msg.id !== id || msg.version === latest.current.version) return;
    if (latest.current.dirty) setStale(true);
    else load();
  });

  const save = useCallback(async (patch: { audience?: Audience } = {}) => {
    if (!saved || !doc) return;
    setBusy(true);
    setError(null);
    try {
      const sb = await storyboardsApi.save(saved.id, saved.version, { title, doc, ...patch });
      setSaved(sb);
      setDoc(sb.doc);
      setStale(false);
      return sb;
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }, [saved, doc, title]);

  // Ctrl+S saves.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        if (latest.current.dirty) save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save]);

  return { saved, title, setTitle, doc, setDoc, dirty, busy, error, stale, save, reload: load };
}

export const AUDIENCE_LABEL: Record<Audience, string> = {
  private: 'Only me',
  dms: 'The DMs',
  party: 'The party can read it',
  'party-edit': 'The party can change it',
};
