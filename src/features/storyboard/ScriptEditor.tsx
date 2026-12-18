import React, { useMemo, useRef, useState } from 'react';
import { Loading } from '@/components/ui/tome-loading';
import { cleanData, findWidget, newNode } from './board';
import { storyboardsApi, type Draft } from './api';
import { PictureField } from './ImagePicker';
import { scriptErrors, type CastMember, type Stage, type StageView, type StoryCommand, type StoryDoc } from './story';
import { StoryStage } from './StoryStage';

const newId = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;
const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');

const SYNTAX = [
  "Halga: You're late.               a line",
  'Halga (angry): Now.               a line, with a face from the cast',
  'Rain on the docks.                narration (no "Name:")',
  '> Halga left (wary)               Halga comes on, left or right',
  '< Halga                           Halga leaves',
  '[backdrop: <address>]             a new backdrop ([backdrop] clears it)',
  '? What do you offer her?          a choice; options follow',
  '* Coin -> bribe                   an option, and the label it goes to',
  '! Persuasion DC 15 -> won | lost  a check: where success and failure go',
  '# bribe                           a label',
  '-> end                            jump to a label, or end the scene',
  '{Alarm +1}  {Alarm = 3}           change a counter or clock',
  '{reveal Ledger}  {hide Ledger}    show or hide a widget',
  '{start Fuse}  {stop Fuse}         run a timer',
  '{tick Goals: Find the ledger}     tick a checklist item',
  '// a note                         ignored',
].join('\n');


export function ScriptEditor({
  campaignId,
  boardId,
  doc,
  onDoc,
  stageId,
  onStageId,
  preview,
  onPreview,
}: {
  campaignId: string;
  boardId: string;
  doc: StoryDoc;
  onDoc: (doc: StoryDoc) => void;
  stageId: string | null;
  onStageId: (id: string) => void;
  preview: StageView | null;
  onPreview: (cmd: StoryCommand) => void;
}) {
  const stage = doc.stages.find((s) => s.id === stageId) ?? doc.stages[0] ?? null;
  const errors = useMemo(() => (stage ? scriptErrors(stage, doc) : []), [stage, doc]);
  const [drafting, setDrafting] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const [cursorLine, setCursorLine] = useState(1);
  const [redraft, setRedraft] = useState<{ instruction: string; busy: boolean; error: string | null }>({ instruction: '', busy: false, error: null });

  const patchStage = (patch: Partial<Stage>) => stage && onDoc({ ...doc, stages: doc.stages.map((s) => (s.id === stage.id ? { ...s, ...patch } : s)) });
  const patchCast = (id: string, patch: Partial<CastMember>) => onDoc({ ...doc, cast: doc.cast.map((c) => (c.id === id ? { ...c, ...patch } : c)) });

  const addStage = () => {
    const s: Stage = { id: newId('stage'), name: `Stage ${doc.stages.length + 1}`, backdrop: null, script: '' };
    onDoc({ ...doc, stages: [...doc.stages, s] });
    onStageId(s.id);
  };
  const removeStage = () => {
    if (!stage || doc.stages.length < 2 || !confirm(`Delete the stage "${stage.name}"?`)) return;
    const stages = doc.stages.filter((s) => s.id !== stage.id);
    onDoc({ ...doc, stages, nodes: doc.nodes.filter((n) => !(n.kind === 'stage' && n.data.stageId === stage.id)) });
    onStageId(stages[0].id);
  };

  const trackCursor = () => {
    const el = area.current;
    if (el) setCursorLine(el.value.slice(0, el.selectionStart).split('\n').length);
  };

  const rewriteLine = async () => {
    if (!stage) return;
    setRedraft((r) => ({ ...r, busy: true, error: null }));
    try {
      const line = await storyboardsApi.redraftLine(boardId, { stageId: stage.id, line: cursorLine, instruction: redraft.instruction || undefined, doc });
      const lines = stage.script.split(/\r?\n/);
      lines[cursorLine - 1] = line;
      patchStage({ script: lines.join('\n') });
      setRedraft({ instruction: '', busy: false, error: null });
    } catch (err) {
      setRedraft((r) => ({ ...r, busy: false, error: errorText(err) }));
    }
  };

  const useDraft = (draft: Draft) => {
    if (!stage) return;
    let next: StoryDoc = { ...doc, stages: doc.stages.map((s) => (s.id === stage.id ? { ...s, script: draft.script } : s)) };
    const known = new Set(next.cast.map((c) => c.name.toLowerCase()));
    const cast = draft.cast.filter((c) => c.name && !known.has(c.name.toLowerCase())).map((c) => ({ id: newId('cast'), name: c.name.slice(0, 60), portrait: null, expressions: {} }));
    next = { ...next, cast: [...next.cast, ...cast] };
    // Widgets the script names that the board lacks, laid out in a row under everything else.
    const bottom = next.nodes.reduce((m, n) => Math.max(m, n.y + n.h), 0) + 40;
    let x = 0;
    const added = draft.widgets.filter((w) => w.label && !findWidget(next.nodes, w.label)).map((w) => {
      const data =
        w.kind === 'counter' ? { label: w.label, max: w.max ?? 5, style: 'pips' }
        : w.kind === 'clock' ? { label: w.label, segments: w.max ?? 6 }
        : w.kind === 'timer' ? { label: w.label, seconds: w.seconds ?? 300 }
        : w.kind === 'checklist' ? { title: w.label, items: (w.items ?? []).map((text, i) => ({ id: `item-${i + 1}`, text, done: false })) }
        : { title: w.label, text: w.text ?? '' };
      const node = { ...newNode(w.kind, { x, y: bottom }, cleanData(w.kind, data)), hidden: w.hidden === true };
      x += node.w + 24;
      return node;
    });
    onDoc({ ...next, nodes: [...next.nodes, ...added] });
    setDrafting(false);
  };

  return (
    <div className="flex-1 min-h-0 flex">
      <section className="flex-1 min-w-0 flex flex-col gap-4 p-5 overflow-y-auto">
        <div role="tablist" aria-label="Stages" className="t-tabs flex flex-wrap items-center gap-1">
          {doc.stages.map((s) => (
            <button key={s.id} type="button" role="tab" className="t-tab" aria-selected={s.id === stage?.id} onClick={() => onStageId(s.id)}>{s.name}</button>
          ))}
          <button type="button" className="t-btn t-btn--quiet h-8 px-3" onClick={addStage}>+ Stage</button>
        </div>

        {!stage && <p className="t-small m-0">No stages yet. A stage is a dialogue scene played on the players' screens.</p>}
        {stage && (
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap gap-4 items-end">
              <label className="t-field flex flex-col gap-1 w-[240px]">
                <span className="t-label text-[10px]">Stage name</span>
                <input className="t-input" value={stage.name} onChange={(e) => patchStage({ name: e.target.value })} />
              </label>
              <PictureField campaignId={campaignId} value={stage.backdrop} kind="backdrop" dm label="Opening backdrop" onChange={(backdrop) => patchStage({ backdrop })} />
              <div className="flex-1" />
              <button type="button" className="t-btn t-btn--primary" onClick={() => setDrafting(true)}>Draft with Claude</button>
              <button type="button" className="t-btn t-btn--quiet" disabled={doc.stages.length < 2} onClick={removeStage}>Delete stage</button>
            </div>
            <label className="t-field flex flex-col gap-1">
              <span className="t-label text-[10px]">Script</span>
              <textarea
                ref={area}
                className="t-input font-mono text-[14px] leading-relaxed min-h-[340px]"
                spellCheck={false}
                value={stage.script}
                onChange={(e) => {
                  patchStage({ script: e.target.value });
                  trackCursor();
                }}
                onSelect={trackCursor}
                onKeyUp={trackCursor}
                onClick={trackCursor}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <span className="t-small text-[13px]">Line {cursorLine}:</span>
              <input className="t-input h-9 w-[260px]" placeholder="angrier, shorter, more menace…" value={redraft.instruction} onChange={(e) => setRedraft((r) => ({ ...r, instruction: e.target.value }))} />
              <button type="button" className="t-btn t-btn--quiet h-9" disabled={redraft.busy || !stage.script.split('\n')[cursorLine - 1]?.trim()} onClick={rewriteLine}>{redraft.busy ? 'Rewriting…' : 'Rewrite this line'}</button>
              {redraft.error && <span className="text-blood-text text-[13px]">{redraft.error}</span>}
            </div>
            {errors.length > 0 && (
              <ul className="m-0 pl-5 text-blood-text text-[14px]">
                {errors.map((e, i) => <li key={i}>Line {e.line}: {e.message}</li>)}
              </ul>
            )}
            <details className="t-small text-[13px]">
              <summary className="cursor-pointer">How to write a script</summary>
              <pre className="whitespace-pre-wrap font-mono mt-2">{SYNTAX}</pre>
            </details>
          </div>
        )}

        <CastEditor campaignId={campaignId} cast={doc.cast} onPatch={patchCast} onChange={(cast) => onDoc({ ...doc, cast })} />
      </section>

      <aside aria-label="Preview" className="t-panel w-[min(46%,640px)] shrink-0 border-y-0 border-r-0 flex flex-col gap-3 p-5 overflow-y-auto">
        <span className="t-label">Preview</span>
        {preview ? (
          <StoryStage
            view={preview}
            className="w-full aspect-video"
            controls={{
              onAdvance: () => onPreview({ op: 'next' }),
              onChoose: (option) => onPreview({ op: 'choose', option }),
              onResolve: (pass) => onPreview({ op: 'resolve', pass }),
            }}
          />
        ) : (
          <div className="aspect-video bg-ink-0 flex items-center justify-center t-small">Nothing to play yet</div>
        )}
        <div className="flex items-center gap-2">
          <button type="button" className="t-btn t-btn--quiet h-9" onClick={() => onPreview({ op: 'back' })}>Back</button>
          <button type="button" className="t-btn t-btn--quiet h-9" onClick={() => onPreview({ op: 'next' })}>Next</button>
          <button type="button" className="t-btn t-btn--quiet h-9" onClick={() => onPreview({ op: 'restart' })}>From the top</button>
        </div>
        <p className="t-small text-[12px] m-0">Click the box to go on. Choices and checks wait for your call, as at the table. Effects on widgets ({'{Alarm +1}'}, reveals) happen only at the table; here the script just checks that the widgets exist.</p>
      </aside>

      {drafting && stage && <DraftDialog boardId={boardId} stage={stage} doc={doc} onUse={useDraft} onClose={() => setDrafting(false)} />}
    </div>
  );
}

function DraftDialog({ boardId, stage, doc, onUse, onClose }: { boardId: string; stage: Stage; doc: StoryDoc; onUse: (d: Draft) => void; onClose: () => void }) {
  const [brief, setBrief] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      setDraft(await storyboardsApi.draft(boardId, { brief, stageId: stage.id, doc }));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-6" onClick={onClose}>
      <div className="t-frame bg-ink-1 w-[min(820px,100%)] max-h-[88vh] flex flex-col gap-4 p-6" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="t-h2 m-0">Draft "{stage.name}" with Claude</h2>
          <button type="button" className="t-btn t-btn--quiet h-8" onClick={onClose}>Close</button>
        </div>
        <p className="t-small m-0">Say what happens, who's in it and what the party can do. Claude reads the campaign journal and the party, writes the script, and lists the cast and widgets it needs. You edit it after.{stage.script.trim() ? ' Using it replaces this stage\'s script.' : ''}</p>
        <textarea
          className="t-input min-h-[120px]"
          placeholder="The harbourmistress Halga stalls the party; she's in the Boneheart's pocket. They can bribe her, lean on her (Intimidation), or find her ledger. If the alarm reaches 3, the guards come."
          value={brief}
          onChange={(e) => setBrief(e.target.value)}
          autoFocus
        />
        <div className="flex items-center gap-3">
          <button type="button" className="t-btn t-btn--primary" disabled={busy || !brief.trim()} onClick={go}>{busy ? 'Writing…' : draft ? 'Draft again' : 'Draft it'}</button>
          {busy && <Loading label="Claude is writing the scene…" />}
          {error && <span className="text-blood-text">{error}</span>}
        </div>
        {draft && (
          <div className="flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto">
            <pre className="m-0 p-3 bg-ink-0 border border-rule font-mono text-[13px] whitespace-pre-wrap max-h-[40vh] overflow-y-auto">{draft.script}</pre>
            {draft.errors.length > 0 && <p className="m-0 text-blood-text text-[13px]">{draft.errors.length} line{draft.errors.length === 1 ? '' : 's'} to fix after: {draft.errors.slice(0, 3).map((e) => `line ${e.line} (${e.message})`).join('; ')}</p>}
            {draft.cast.length > 0 && <p className="m-0 t-small text-[13px]">Cast: {draft.cast.map((c) => `${c.name}${c.look ? ` (${c.look})` : ''}`).join('; ')}</p>}
            {draft.widgets.length > 0 && <p className="m-0 t-small text-[13px]">Widgets it adds: {draft.widgets.map((w) => `${w.kind} "${w.label}"${w.hidden ? ' (hidden)' : ''}`).join(', ')}</p>}
            {draft.backdrop && <p className="m-0 t-small text-[13px]">Backdrop idea: {draft.backdrop}</p>}
            <button type="button" className="t-btn t-btn--primary self-start" onClick={() => onUse(draft)}>Use this draft</button>
          </div>
        )}
      </div>
    </div>
  );
}

function CastEditor({ campaignId, cast, onPatch, onChange }: { campaignId: string; cast: CastMember[]; onPatch: (id: string, patch: Partial<CastMember>) => void; onChange: (cast: CastMember[]) => void }) {
  return (
    <section aria-label="Cast" className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="t-label">Cast</span>
        <button type="button" className="t-btn t-btn--quiet h-8 px-3" onClick={() => onChange([...cast, { id: newId('cast'), name: `Someone ${cast.length + 1}`, portrait: null, expressions: {} }])}>+ Someone</button>
      </div>
      {cast.map((c) => (
        <div key={c.id} className="flex flex-col gap-3 border border-rule p-3">
          <div className="flex items-center gap-3">
            <input className="t-input w-[200px]" value={c.name} onChange={(e) => onPatch(c.id, { name: e.target.value })} aria-label="Name" />
            <div className="flex-1" />
            <button type="button" className="t-btn t-btn--quiet h-8 px-3" onClick={() => onChange(cast.filter((x) => x.id !== c.id))}>Remove</button>
          </div>
          <div className="flex flex-wrap gap-4">
            <PictureField campaignId={campaignId} value={c.portrait} kind="portrait" dm label="Portrait" onChange={(portrait) => onPatch(c.id, { portrait })} />
            {Object.entries(c.expressions).map(([face, url]) => (
              <div key={face} className="flex items-end gap-1">
                <PictureField campaignId={campaignId} value={url} kind="portrait" dm label={face} onChange={(next) => {
                  const expressions = { ...c.expressions };
                  if (next) expressions[face] = next;
                  else delete expressions[face];
                  onPatch(c.id, { expressions });
                }} />
              </div>
            ))}
            <AddFace onAdd={(face) => face && !c.expressions[face] && onPatch(c.id, { expressions: { ...c.expressions, [face]: c.portrait ?? '' } })} />
          </div>
        </div>
      ))}
    </section>
  );
}

function AddFace({ onAdd }: { onAdd: (face: string) => void }) {
  const [face, setFace] = useState('');
  return (
    <div className="flex items-end gap-1.5">
      <label className="flex flex-col gap-1">
        <span className="t-label text-[10px]">Another face</span>
        <input className="t-input h-9 w-[120px]" placeholder="angry" value={face} onChange={(e) => setFace(e.target.value)} />
      </label>
      <button type="button" className="t-btn t-btn--quiet h-9 px-3" disabled={!face.trim()} onClick={() => { onAdd(face.trim().toLowerCase()); setFace(''); }}>Add</button>
    </div>
  );
}
