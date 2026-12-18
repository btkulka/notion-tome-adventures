import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Loading } from '@/components/ui/tome-loading';
import { charactersApi, type Character } from '@/features/characters/api';
import { useTable } from '@/features/maps/useTable';
import { storyboardsApi, type Audience, type StoryboardSummary } from './api';
import { BoardCanvas } from './BoardCanvas';
import { BoardEditor } from './BoardEditor';
import type { LiveNode, StoryCommand } from './story';
import { AUDIENCE_LABEL, useStoryboard } from './useStoryboard';
import type { BoardCtx } from './boardContext';

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');

/**
 * A player's own pages: boards of notes, tokens, clues and whatever else they
 * like, kept to themselves or shared with the party. Shared pages from others
 * are here to read, or to change when shared that way.
 */
export default function PagesPage() {
  const { campaignId = '' } = useParams();
  const [list, setList] = useState<StoryboardSummary[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [characters, setCharacters] = useState<Character[]>([]);

  const refresh = useCallback(() => {
    storyboardsApi.list(campaignId).then(setList).catch((err) => setError(errorText(err)));
  }, [campaignId]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    charactersApi.list(campaignId).then(setCharacters).catch(() => undefined);
  }, [campaignId]);
  useTable(campaignId, (msg) => msg.type === 'storyboard' && refresh());

  const create = async () => {
    try {
      const sb = await storyboardsApi.create(campaignId, 'page');
      setList((l) => [sb, ...(l ?? [])]);
      setOpenId(sb.id);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const mine = list?.filter((s) => s.mine) ?? [];
  const shared = list?.filter((s) => !s.mine) ?? [];
  const Item = ({ sb }: { sb: StoryboardSummary }) => (
    <button type="button" onClick={() => setOpenId(sb.id)} className={`text-left px-3 py-2 border ${openId === sb.id ? 'border-gilt-deep bg-ink-2 text-gilt-hi' : 'border-transparent hover:bg-ink-2'}`}>
      <span className="block text-[15px] truncate">{sb.title}</span>
      <span className="t-small text-[12px]">{sb.mine ? AUDIENCE_LABEL[sb.audience] : `${sb.ownerName ?? 'Someone'}${sb.audience === 'party-edit' ? ' · you can change it' : ''}`}</span>
    </button>
  );

  return (
    <div className="t-root h-svh flex flex-col bg-ink-0 text-bone font-text">
      <header className="flex items-center gap-4 px-5 py-3 border-b border-rule bg-ink-1">
        <Link to={`/play/${encodeURIComponent(campaignId)}`} className="t-btn t-btn--quiet h-9">Back to the table</Link>
        <h1 className="t-h2 m-0">Pages</h1>
      </header>
      <div className="flex-1 min-h-0 flex">
        <aside className="t-panel w-[240px] shrink-0 border-y-0 border-l-0 flex flex-col gap-2 p-4 overflow-y-auto">
          <div className="flex items-center justify-between">
            <span className="t-label">Yours</span>
            <button type="button" className="t-btn t-btn--quiet h-8 px-3" onClick={create}>New page</button>
          </div>
          {error && <p className="m-0 text-blood-text text-[14px]">{error}</p>}
          {!list && !error && <Loading label="Loading…" />}
          {list && mine.length === 0 && <p className="t-small m-0">A page is a board of your own: notes, clues joined by lines, tokens, counters. Keep it to yourself or share it with the party.</p>}
          {mine.map((sb) => <Item key={sb.id} sb={sb} />)}
          {shared.length > 0 && <span className="t-label pt-3">Shared with you</span>}
          {shared.map((sb) => <Item key={sb.id} sb={sb} />)}
        </aside>
        <main className="flex-1 min-w-0 flex flex-col">
          {openId ? (
            <PageEditor key={openId} campaignId={campaignId} id={openId} characters={characters} onSaved={refresh} onDeleted={() => { setOpenId(null); refresh(); }} />
          ) : (
            <div className="flex-1 flex items-center justify-center t-small">Open a page, or make a new one.</div>
          )}
        </main>
      </div>
    </div>
  );
}

function PageEditor({ campaignId, id, characters, onSaved, onDeleted }: { campaignId: string; id: string; characters: Character[]; onSaved: () => void; onDeleted: () => void }) {
  const sb = useStoryboard(campaignId, id);
  const ctx = useMemo<Omit<BoardCtx, 'focusLocal'>>(
    () => ({ mode: 'view', stage: null, stageId: null, stageNames: {}, characters, now: Date.now, change: () => undefined, send: (_c: StoryCommand) => undefined }),
    [characters]
  );
  const live = useMemo<LiveNode[]>(() => (sb.doc?.nodes ?? []).filter((n) => n.kind !== 'stage').map((n) => ({ ...n, secret: false })), [sb.doc]);

  if (sb.error && !sb.doc) return <div className="flex-1 flex items-center justify-center text-blood-text">{sb.error}</div>;
  if (!sb.doc || !sb.saved) return <div className="flex-1 flex items-center justify-center"><Loading label="Opening…" /></div>;
  const s = sb.saved;

  const save = async (patch?: { audience?: Audience }) => {
    if (await sb.save(patch)) onSaved();
  };

  return (
    <>
      <div className="flex items-center gap-3 px-5 py-3 border-b border-rule">
        <input className="t-input flex-1 text-[20px] font-display" value={sb.title} onChange={(e) => sb.setTitle(e.target.value)} disabled={!s.canEdit} aria-label="Title" />
        {s.mine ? (
          <select className="t-input h-9 w-[220px]" value={s.audience} onChange={(e) => save({ audience: e.target.value as Audience })} aria-label="Who sees it">
            {(['private', 'party', 'party-edit'] as Audience[]).map((a) => <option key={a} value={a}>{AUDIENCE_LABEL[a]}</option>)}
          </select>
        ) : (
          <span className="t-small">{s.ownerName ?? 'Someone'}'s {s.kind === 'board' ? 'storyboard' : 'page'}</span>
        )}
        {s.canEdit && <button type="button" className="t-btn t-btn--primary" disabled={!sb.dirty || sb.busy} onClick={() => save()}>{sb.busy ? 'Saving…' : sb.dirty ? 'Save' : 'Saved'}</button>}
        {s.mine && (
          <button
            type="button"
            className="t-btn t-btn--quiet t-btn--danger"
            onClick={async () => {
              if (!confirm(`Delete "${s.title}"?`)) return;
              try {
                await storyboardsApi.remove(s.id);
                onDeleted();
              } catch (err) {
                alert(errorText(err));
              }
            }}
          >
            Delete
          </button>
        )}
      </div>
      {sb.error && <p className="m-0 px-5 py-2 text-blood-text">{sb.error}</p>}
      {sb.stale && <p className="m-0 px-5 py-2 text-gilt">Someone else saved this page while you were editing. <button type="button" className="underline" onClick={sb.reload}>Load theirs</button></p>}
      {s.canEdit && s.kind === 'page' ? (
        <BoardEditor campaignId={campaignId} doc={sb.doc} onDoc={sb.setDoc} dm={false} characters={characters} preview={{ stage: null, stageId: null }} />
      ) : (
        <div className="flex-1 min-h-0"><BoardCanvas nodes={live} edges={sb.doc.edges} ctx={ctx} /></div>
      )}
    </>
  );
}
