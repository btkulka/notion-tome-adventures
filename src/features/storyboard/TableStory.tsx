import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { charactersApi, type Character } from '@/features/characters/api';
import { useTable } from '@/features/maps/useTable';
import { storyboardsApi, type StoryboardSummary } from './api';
import { BoardCanvas } from './BoardCanvas';
import type { LiveNode, StoryCommand, StoryView } from './story';
import { StoryStage } from './StoryStage';
import type { BoardCtx } from './boardContext';

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');

function useCharacters(campaignId: string) {
  const [characters, setCharacters] = useState<Character[]>([]);
  useEffect(() => {
    charactersApi.list(campaignId).then(setCharacters).catch(() => undefined);
  }, [campaignId]);
  return characters;
}

/** The storyboard's board at the table: the DM runs it, players look and touch what they may. */
export function TableBoard({ campaignId, view, role, onOpenStage, className = '' }: { campaignId: string; view: StoryView; role: 'dm' | 'player'; onOpenStage?: () => void; className?: string }) {
  const table = useTable(campaignId);
  const characters = useCharacters(campaignId);
  const send = useCallback((command: StoryCommand) => table.send({ type: 'story', command }), [table]);
  const ctx = useMemo<Omit<BoardCtx, 'focusLocal'>>(
    () => ({
      mode: role,
      stage: view.stage,
      stageId: view.stageId,
      stageNames: Object.fromEntries(view.stages.map((s) => [s.id, s.name])),
      characters,
      now: table.serverNow,
      change: (node, patch) => send({ op: 'set', nodeId: node.id, patch }),
      send,
      openStage: onOpenStage,
    }),
    [role, view.stage, view.stageId, view.stages, characters, table.serverNow, send, onOpenStage]
  );
  const canDrag = useCallback((n: LiveNode) => n.kind === 'token' && (role === 'dm' || n.data.playersMove === true), [role]);
  return (
    <BoardCanvas
      className={className}
      nodes={view.nodes}
      edges={view.edges}
      ctx={ctx}
      canDrag={canDrag}
      onMove={(nodeId, x, y) => send({ op: 'move', nodeId, x, y })}
      focus={view.focus}
    />
  );
}

/**
 * The DM's side panel for storyboards: present one, play its scenes line by
 * line, rule choices and checks, ad-lib, show players the stage or the board,
 * and reveal what's hidden.
 */
export function StoryPanel({ campaignId, boardOpen, onBoardOpen }: { campaignId: string; boardOpen: boolean; onBoardOpen: (open: boolean) => void }) {
  const table = useTable(campaignId);
  const view = table.story;
  const send = useCallback((command: StoryCommand) => table.send({ type: 'story', command }), [table]);
  const [list, setList] = useState<StoryboardSummary[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adlib, setAdlib] = useState({ speaker: '', text: '' });

  useEffect(() => {
    storyboardsApi.list(campaignId).then(setList).catch((err) => setError(errorText(err)));
  }, [campaignId]);

  const present = async (id: string) => {
    setBusy(id);
    setError(null);
    try {
      const sb = await storyboardsApi.get(id);
      send({ op: 'present', board: { id: sb.id, title: sb.title, doc: sb.doc } });
      onBoardOpen(!sb.doc.stages.length);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  if (!view) {
    return (
      <div className="flex flex-col gap-3">
        <h2 className="t-h2 m-0">Storyboards</h2>
        <p className="t-small m-0">Put a storyboard on the players' screens: its scenes play as a dialogue screen, its board beside them.</p>
        {error && <p className="m-0 text-blood-text">{error}</p>}
        {!list && !error && <span className="t-small">Loading…</span>}
        {list?.length === 0 && <p className="t-small m-0">None yet. <Link to="/storyboards" className="underline">Write one</Link>.</p>}
        {list?.map((sb) => (
          <div key={sb.id} className="t-raised flex items-center justify-between gap-2 px-3 py-2.5">
            <span className="flex flex-col min-w-0">
              <span className="truncate">{sb.title}</span>
              <span className="t-small text-[12px]">{sb.kind === 'page' ? `${sb.ownerName ?? 'A player'}'s page` : 'Storyboard'}</span>
            </span>
            <button type="button" className="t-btn t-btn--primary h-9 shrink-0" disabled={busy !== null} onClick={() => present(sb.id)}>{busy === sb.id ? 'Opening…' : 'Present'}</button>
          </div>
        ))}
        <Link to="/storyboards" className="t-btn t-btn--quiet self-start">Open the storyboards</Link>
      </div>
    );
  }

  const stage = view.stage;
  const dm = view.dm;
  const at = dm?.at ?? null;
  const secrets = view.nodes.filter((n) => n.secret);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1 min-w-0">
          <span className="t-label">On the players' screens</span>
          <h2 className="t-h2 m-0 truncate">{view.title}</h2>
        </div>
        <button type="button" className="t-btn t-btn--quiet h-8 shrink-0" onClick={() => send({ op: 'close' })}>Take it down</button>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="t-label text-[10px]">Players see</span>
        <div role="radiogroup" className="t-seg" style={{ gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}>
          <button type="button" role="radio" aria-checked={view.display === 'stage'} disabled={!stage} onClick={() => send({ op: 'focus', target: 'stage' })} style={{ height: 40 }}>The stage</button>
          <button type="button" role="radio" aria-checked={view.display === 'board'} onClick={() => send({ op: 'display', mode: 'board' })} style={{ height: 40 }}>The board</button>
        </div>
        <button type="button" className={`t-btn h-9 ${boardOpen ? 'text-gilt-hi' : ''}`} onClick={() => onBoardOpen(!boardOpen)}>{boardOpen ? 'Back to the map' : 'Run the board here'}</button>
      </div>

      {view.stages.length > 0 && (
        <div className="flex flex-col gap-2">
          <span className="t-label text-[10px]">Scene</span>
          <select className="t-input" value={view.stageId ?? ''} onChange={(e) => send({ op: 'stage', stageId: e.target.value })}>
            {view.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {stage && (
            <StoryStage
              view={stage}
              className="w-full aspect-video border border-rule"
              controls={{
                onAdvance: () => send({ op: 'next' }),
                onChoose: (option) => send({ op: 'choose', option }),
                onResolve: (pass) => send({ op: 'resolve', pass }),
              }}
            />
          )}
          <div className="flex gap-2">
            <button type="button" className="t-btn t-btn--quiet h-9 flex-1" onClick={() => send({ op: 'back' })}>Back</button>
            <button type="button" className="t-btn t-btn--primary h-9 flex-1" disabled={!!stage?.choice || !!stage?.check || stage?.ended} onClick={() => send({ op: 'next' })}>Next</button>
            <button type="button" className="t-btn t-btn--quiet h-9" onClick={() => send({ op: 'restart' })} title="From the top">↺</button>
          </div>
          {dm && (
            <ol className="m-0 p-0 list-none flex flex-col max-h-[220px] overflow-y-auto border border-rule text-[13px]" aria-label="Script">
              {dm.beats.map((b) => (
                <li
                  key={b.i}
                  ref={b.i === at ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
                  className={`px-2 py-1 border-b border-rule last:border-b-0 ${b.i === at ? 'bg-ink-3 text-gilt-hi' : b.kind === 'line' || b.kind === 'choice' || b.kind === 'check' ? 'text-bone-2' : 'text-bone-3 italic'}`}
                >
                  <span className="t-num text-[11px] text-bone-3 mr-1.5">{b.line}</span>{b.text}
                </li>
              ))}
            </ol>
          )}
          {dm && dm.errors.length > 0 && <p className="m-0 text-blood-text text-[12px]">{dm.errors.length} problem{dm.errors.length === 1 ? '' : 's'} in this script: {dm.errors[0].message} (line {dm.errors[0].line})</p>}
          <form
            className="flex flex-col gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!adlib.text.trim()) return;
              send({ op: 'adlib', speaker: adlib.speaker || null, text: adlib.text });
              setAdlib((a) => ({ ...a, text: '' }));
            }}
          >
            <span className="t-label text-[10px]">Say something not in the script</span>
            <div className="flex gap-1.5">
              <input className="t-input h-9 w-[100px]" placeholder="Who" value={adlib.speaker} onChange={(e) => setAdlib((a) => ({ ...a, speaker: e.target.value }))} />
              <input className="t-input h-9 flex-1" placeholder="The line" value={adlib.text} onChange={(e) => setAdlib((a) => ({ ...a, text: e.target.value }))} />
            </div>
          </form>
        </div>
      )}

      {secrets.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="t-label text-[10px]">Hidden from players</span>
          {secrets.map((n) => (
            <div key={n.id} className="flex items-center justify-between gap-2 text-[14px]">
              <span className="truncate">{String(n.data.label ?? n.data.title ?? n.data.name ?? n.id)}</span>
              <span className="flex gap-1 shrink-0">
                <button type="button" className="t-btn t-btn--quiet h-8 px-2" onClick={() => send({ op: 'focus', target: n.id })} title="Pan everyone to it once it's shown">Find</button>
                <button type="button" className="t-btn t-btn--quiet h-8 px-2" onClick={() => send({ op: 'show', id: n.id, on: true })}>Reveal</button>
              </span>
            </div>
          ))}
        </div>
      )}
      {view.nodes.some((n) => !n.secret && n.hidden) && (
        <div className="flex flex-col gap-1.5">
          <span className="t-label text-[10px]">Revealed</span>
          {view.nodes.filter((n) => !n.secret && n.hidden).map((n) => (
            <div key={n.id} className="flex items-center justify-between gap-2 text-[14px]">
              <span className="truncate">{String(n.data.label ?? n.data.title ?? n.data.name ?? n.id)}</span>
              <button type="button" className="t-btn t-btn--quiet h-8 px-2" onClick={() => send({ op: 'show', id: n.id, on: false })}>Hide again</button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * What a player sees while a storyboard is up: the stage full screen (voting
 * on choices, rolling for checks) or the board, as the DM chooses. A player
 * can look at the other one too until the DM pulls them back.
 */
export function PlayerStory({ campaignId, view, userId }: { campaignId: string; view: StoryView; userId: string | null }) {
  const table = useTable(campaignId);
  const send = useCallback((command: StoryCommand) => table.send({ type: 'story', command }), [table]);
  const [mine, setMine] = useState<'stage' | 'board' | null>(null);
  // The DM pulling everyone (a new focus, or switching what's shown) overrides a player's own look.
  useEffect(() => setMine(null), [view.display, view.focus?.n, view.boardId]);
  const showing = (mine ?? view.display) === 'stage' && view.stage ? 'stage' : 'board';
  const me = userId ?? '';
  // Votes are shown by name, so this screen remembers its own.
  const [voted, setVoted] = useState<number | null>(null);
  useEffect(() => setVoted(null), [view.stage?.choice?.prompt, view.stageId]);
  const rolled = !!view.stage?.check?.rolls.some((r) => r.userId === me);

  return (
    <div className="absolute inset-0 z-30 bg-ink-0">
      {showing === 'stage' && view.stage ? (
        <StoryStage
          view={view.stage}
          title={view.title}
          className="h-full w-full"
          controls={{
            onVote: (option) => {
              setVoted(option);
              send({ op: 'vote', option });
            },
            onRoll: (mod) => send({ op: 'checkRoll', mod }),
            myVote: voted,
            rolled,
          }}
        />
      ) : (
        <TableBoard campaignId={campaignId} view={view} role="player" onOpenStage={view.stage ? () => setMine('stage') : undefined} className="h-full w-full" />
      )}
      {view.stage && (
        <button type="button" className="t-btn t-overlay absolute top-3 right-3 z-40 h-10" onClick={() => setMine(showing === 'stage' ? 'board' : 'stage')}>
          {showing === 'stage' ? 'Look at the board' : 'Back to the scene'}
        </button>
      )}
    </div>
  );
}
