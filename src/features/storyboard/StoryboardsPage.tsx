import React, { useCallback, useEffect, useState } from 'react';
import { CampaignGate } from '@/features/suite/CampaignGate';
import type { SelectedCampaign } from '@/features/suite/campaign';
import { Loading } from '@/components/ui/tome-loading';
import { charactersApi, type Character } from '@/features/characters/api';
import { useTable } from '@/features/maps/useTable';
import { storyboardsApi, type Audience, type StoryboardSummary } from './api';
import { BoardEditor } from './BoardEditor';
import { useStagePreview } from './preview';
import { ScriptEditor } from './ScriptEditor';
import { AUDIENCE_LABEL, useStoryboard } from './useStoryboard';

export default function StoryboardsPage() {
  return <CampaignGate>{(campaign) => <Storyboards campaign={campaign} />}</CampaignGate>;
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');

/** The DM's storyboards, and the pages players have shared with the party. */
function Storyboards({ campaign }: { campaign: SelectedCampaign }) {
  const [list, setList] = useState<StoryboardSummary[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [characters, setCharacters] = useState<Character[]>([]);

  const refresh = useCallback(() => {
    storyboardsApi.list(campaign.id).then(setList).catch((err) => setError(errorText(err)));
  }, [campaign.id]);
  useEffect(refresh, [refresh]);
  useEffect(() => {
    charactersApi.list(campaign.id).then(setCharacters).catch(() => undefined);
  }, [campaign.id]);
  // A shared page saved somewhere else moves up the list.
  useTable(campaign.id, (msg) => msg.type === 'storyboard' && refresh());

  const create = async () => {
    try {
      const sb = await storyboardsApi.create(campaign.id, 'board');
      setList((l) => [sb, ...(l ?? [])]);
      setOpenId(sb.id);
    } catch (err) {
      setError(errorText(err));
    }
  };

  const boards = list?.filter((s) => s.kind === 'board') ?? [];
  const pages = list?.filter((s) => s.kind === 'page') ?? [];

  const Item = ({ sb }: { sb: StoryboardSummary }) => (
    <button
      type="button"
      onClick={() => setOpenId(sb.id)}
      className={`text-left px-3 py-2 border ${openId === sb.id ? 'border-gilt-deep bg-ink-2 text-gilt-hi' : 'border-transparent hover:bg-ink-2'}`}
    >
      <span className="block text-[15px] truncate">{sb.title}</span>
      <span className="t-small text-[12px]">{sb.kind === 'page' ? `${sb.ownerName ?? 'A player'} · ` : ''}{new Date(sb.updatedAt).toLocaleDateString()}</span>
    </button>
  );

  return (
    <div className="t-root h-svh flex min-h-0">
      <aside aria-label="Storyboards" className="t-panel w-[240px] shrink-0 border-y-0 border-l-0 flex flex-col gap-2 p-4 overflow-y-auto">
        <div className="flex items-center justify-between">
          <span className="t-label">Storyboards</span>
          <button type="button" className="t-btn t-btn--quiet h-8 px-3" onClick={create}>New</button>
        </div>
        {error && <p className="m-0 text-blood-text text-[14px]">{error}</p>}
        {!list && !error && <Loading label="Loading…" />}
        {list && boards.length === 0 && <p className="t-small m-0">None yet. A storyboard is a board of widgets around a dialogue scene, written ahead and run on the players' screens at the table.</p>}
        {boards.map((sb) => <Item key={sb.id} sb={sb} />)}
        {pages.length > 0 && <span className="t-label pt-3">Players' pages</span>}
        {pages.map((sb) => <Item key={sb.id} sb={sb} />)}
      </aside>
      <main className="flex-1 min-w-0 flex flex-col">
        {openId ? (
          <Editor
            key={openId}
            campaignId={campaign.id}
            id={openId}
            characters={characters}
            onSaved={refresh}
            onDeleted={() => {
              setOpenId(null);
              refresh();
            }}
          />
        ) : (
          <div className="flex-1 flex items-center justify-center t-small">Pick a storyboard, or make a new one.</div>
        )}
      </main>
    </div>
  );
}

function Editor({ campaignId, id, characters, onSaved, onDeleted }: { campaignId: string; id: string; characters: Character[]; onSaved: () => void; onDeleted: () => void }) {
  const sb = useStoryboard(campaignId, id);
  const [tab, setTab] = useState<'board' | 'script'>('board');
  const [stageId, setStageId] = useState<string | null>(null);
  const doc = sb.doc;
  const stage = doc?.stages.find((s) => s.id === stageId) ?? doc?.stages[0] ?? null;
  const preview = useStagePreview(doc ?? { cast: [], stages: [], nodes: [], edges: [] }, stage?.id ?? null);

  if (sb.error && !doc) return <div className="flex-1 flex items-center justify-center text-blood-text">{sb.error}</div>;
  if (!doc || !sb.saved) return <div className="flex-1 flex items-center justify-center"><Loading label="Opening…" /></div>;
  const board = sb.saved.kind === 'board';
  const readOnly = !sb.saved.canEdit;

  const save = async (patch?: { audience?: Audience }) => {
    if (await sb.save(patch)) onSaved();
  };
  const remove = async () => {
    if (!confirm(`Delete "${sb.saved!.title}"? This can't be undone.`)) return;
    try {
      await storyboardsApi.remove(sb.saved!.id);
      onDeleted();
    } catch (err) {
      alert(errorText(err));
    }
  };

  return (
    <>
      <div className="flex items-center gap-3 px-5 py-3 border-b border-rule">
        <input className="t-input flex-1 text-[20px] font-display" value={sb.title} onChange={(e) => sb.setTitle(e.target.value)} aria-label="Title" disabled={readOnly} />
        {board && (
          <div role="tablist" className="t-tabs flex gap-1">
            <button type="button" role="tab" className="t-tab" aria-selected={tab === 'board'} onClick={() => setTab('board')}>Board</button>
            <button type="button" role="tab" className="t-tab" aria-selected={tab === 'script'} onClick={() => setTab('script')}>Scenes</button>
          </div>
        )}
        {sb.saved.mine && (
          <select className="t-input h-9 w-[200px]" value={sb.saved.audience} onChange={(e) => save({ audience: e.target.value as Audience })} aria-label="Who sees it">
            {(board ? (['dms', 'party', 'party-edit', 'private'] as Audience[]) : (['private', 'party', 'party-edit'] as Audience[])).map((a) => <option key={a} value={a}>{AUDIENCE_LABEL[a]}</option>)}
          </select>
        )}
        {!readOnly && <button type="button" className="t-btn t-btn--primary" disabled={!sb.dirty || sb.busy} onClick={() => save()}>{sb.busy ? 'Saving…' : sb.dirty ? 'Save' : 'Saved'}</button>}
        {(sb.saved.mine || board) && <button type="button" className="t-btn t-btn--quiet t-btn--danger" onClick={remove}>Delete</button>}
      </div>
      {sb.error && <p className="m-0 px-5 py-2 text-blood-text">{sb.error}</p>}
      {sb.stale && <p className="m-0 px-5 py-2 text-gilt">Someone else saved this while you were editing. <button type="button" className="underline" onClick={sb.reload}>Load theirs</button> (your changes go), or save yours over it after reloading.</p>}
      {board && (sb.saved.audience === 'party' || sb.saved.audience === 'party-edit') && <p className="m-0 px-5 py-2 t-small text-[13px]">Shared with the party: players can open this board and read its scripts from their pages list.</p>}
      {tab === 'script' && board ? (
        <ScriptEditor
          campaignId={campaignId}
          boardId={sb.saved.id}
          doc={doc}
          onDoc={sb.setDoc}
          stageId={stage?.id ?? null}
          onStageId={setStageId}
          preview={preview.view?.stage ?? null}
          onPreview={preview.send}
        />
      ) : (
        <BoardEditor
          campaignId={campaignId}
          doc={doc}
          onDoc={readOnly ? () => undefined : sb.setDoc}
          dm={board}
          characters={characters}
          preview={{ stage: preview.view?.stage ?? null, stageId: stage?.id ?? null }}
        />
      )}
    </>
  );
}
