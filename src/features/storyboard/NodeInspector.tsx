import React from 'react';
import type { Character } from '@/features/characters/api';
import { MENU_ICONS, WIDGETS, widgetName, type BoardEdge, type BoardNode, type ChecklistItem, type MenuItem, type Stat } from './board';
import type { Stage } from './story';
import { PictureField } from './ImagePicker';
import { MENU_GLYPHS } from './boardContext';

const newId = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="t-field flex flex-col gap-1">
      <span className="t-label text-[10px]">{label}</span>
      {children}
    </label>
  );
}

function Check({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <label className="flex items-start gap-2 text-[14px] cursor-pointer" title={hint}>
      <input type="checkbox" className="mt-1 accent-[#C4A35A]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}{hint && <span className="block t-small text-[12px]">{hint}</span>}</span>
    </label>
  );
}

const Text = ({ value, onChange, placeholder }: { value: unknown; onChange: (v: string) => void; placeholder?: string }) => (
  <input className="t-input" value={String(value ?? '')} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
);
const Num = ({ value, onChange, min, max }: { value: unknown; onChange: (v: number) => void; min?: number; max?: number }) => (
  <input className="t-input" type="number" min={min} max={max} value={Number(value ?? 0)} onChange={(e) => onChange(Number(e.target.value))} />
);
function Select<T extends string>({ value, options, onChange }: { value: unknown; options: readonly (T | [T, string])[]; onChange: (v: T) => void }) {
  return (
    <select className="t-input" value={String(value)} onChange={(e) => onChange(e.target.value as T)}>
      {options.map((o) => {
        const [v, l] = Array.isArray(o) ? o : [o, o];
        return <option key={v} value={v}>{l}</option>;
      })}
    </select>
  );
}

/** The editor's side panel for the selected widget: everything about it, by kind. */
export function NodeInspector({
  node,
  nodes,
  stages,
  characters,
  campaignId,
  dm,
  onPatch,
  onData,
  onDelete,
  onDuplicate,
}: {
  node: BoardNode;
  nodes: BoardNode[];
  stages: Stage[];
  characters: Character[];
  campaignId: string;
  dm: boolean;
  onPatch: (patch: Partial<BoardNode>) => void;
  onData: (patch: Record<string, unknown>) => void;
  onDelete: () => void;
  onDuplicate: () => void;
}) {
  const d = node.data;
  const others = nodes.filter((n) => n.id !== node.id);
  const playersEdit = <Check label="Players can change it at the table" checked={d.playersEdit === true} onChange={(v) => onData({ playersEdit: v })} />;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <span className="t-h3">{WIDGETS[node.kind].label}</span>
        <span className="t-small text-[11px] font-mono" title="Scripts can name a widget by its label or this id">{node.id}</span>
      </div>

      {node.kind === 'stage' && (
        <Field label="Which stage it shows">
          <Select value={d.stageId} options={stages.map((s) => [s.id, s.name] as [string, string])} onChange={(stageId) => onData({ stageId })} />
        </Field>
      )}

      {node.kind === 'token' && (
        <>
          <Field label="A hero (their portrait and name)">
            <Select value={d.characterId ?? ''} options={[['', 'None'] as [string, string], ...characters.map((c) => [c.id, c.name] as [string, string])]} onChange={(characterId) => onData({ characterId: characterId || null })} />
          </Field>
          <Field label="Name"><Text value={d.name} onChange={(name) => onData({ name })} /></Field>
          <PictureField campaignId={campaignId} value={(d.image as string) ?? null} kind="token" dm={dm} label="Picture" onChange={(image) => onData({ image })} />
          <Field label="Ring"><Select value={d.color} options={['gilt', 'blood', 'azure', 'verdant', 'violet', 'bone'] as const} onChange={(color) => onData({ color })} /></Field>
          <Field label="Caption"><Text value={d.caption} onChange={(caption) => onData({ caption })} placeholder="Wounded, hiding…" /></Field>
          <Check label="Players can move it" checked={d.playersMove === true} onChange={(v) => onData({ playersMove: v })} />
        </>
      )}

      {node.kind === 'counter' && (
        <>
          <Field label="Label"><Text value={d.label} onChange={(label) => onData({ label })} /></Field>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Value"><Num value={d.value} onChange={(value) => onData({ value })} /></Field>
            <Field label="Least"><Num value={d.min} onChange={(min) => onData({ min })} /></Field>
            <Field label="Most"><Num value={d.max} onChange={(max) => onData({ max })} /></Field>
          </div>
          <Field label="Shown as"><Select value={d.style} options={[['number', 'A number'], ['pips', 'Pips']] as const} onChange={(style) => onData({ style })} /></Field>
          {playersEdit}
        </>
      )}

      {node.kind === 'clock' && (
        <>
          <Field label="Label"><Text value={d.label} onChange={(label) => onData({ label })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Segments"><Num value={d.segments} min={2} max={12} onChange={(segments) => onData({ segments })} /></Field>
            <Field label="Filled"><Num value={d.filled} min={0} onChange={(filled) => onData({ filled })} /></Field>
          </div>
          {playersEdit}
        </>
      )}

      {node.kind === 'timer' && (
        <>
          <Field label="Label"><Text value={d.label} onChange={(label) => onData({ label })} /></Field>
          <Field label="Minutes"><Num value={Math.round((Number(d.seconds) / 60) * 10) / 10} min={0.1} onChange={(m) => onData({ seconds: Math.round(m * 60), remaining: Math.round(m * 60), startedAt: null })} /></Field>
        </>
      )}

      {node.kind === 'stat' && (
        <>
          <Field label="Name"><Text value={d.name} onChange={(name) => onData({ name })} /></Field>
          <Field label="Subtitle"><Text value={d.subtitle} onChange={(subtitle) => onData({ subtitle })} placeholder="Harbourmistress · neutral" /></Field>
          <PictureField campaignId={campaignId} value={(d.image as string) ?? null} kind="portrait" dm={dm} label="Picture" onChange={(image) => onData({ image })} />
          <ListEditor
            label="Quick stats"
            items={(d.stats as Stat[]) ?? []}
            blank={() => ({ label: '', value: '' })}
            onChange={(stats) => onData({ stats })}
            render={(s, set) => (
              <div className="grid grid-cols-2 gap-1.5 flex-1">
                <input className="t-input" placeholder="AC" value={s.label} onChange={(e) => set({ ...s, label: e.target.value })} />
                <input className="t-input" placeholder="15" value={s.value} onChange={(e) => set({ ...s, value: e.target.value })} />
              </div>
            )}
          />
          <Field label="Note"><textarea className="t-input min-h-[70px]" value={String(d.note ?? '')} onChange={(e) => onData({ note: e.target.value })} /></Field>
          {playersEdit}
        </>
      )}

      {node.kind === 'party' && <Field label="Label"><Text value={d.label} onChange={(label) => onData({ label })} /></Field>}

      {node.kind === 'note' && (
        <>
          <Field label="Title"><Text value={d.title} onChange={(title) => onData({ title })} /></Field>
          <Field label="Text"><textarea className="t-input min-h-[120px]" value={String(d.text ?? '')} onChange={(e) => onData({ text: e.target.value })} /></Field>
          <Field label="Colour"><Select value={d.color} options={['parchment', 'gilt', 'blood', 'azure', 'verdant'] as const} onChange={(color) => onData({ color })} /></Field>
          {playersEdit}
        </>
      )}

      {node.kind === 'image' && (
        <>
          <PictureField campaignId={campaignId} value={(d.url as string) ?? null} kind="backdrop" dm={dm} label="Picture" onChange={(url) => onData({ url })} />
          <Field label="Caption"><Text value={d.caption} onChange={(caption) => onData({ caption })} /></Field>
        </>
      )}

      {node.kind === 'checklist' && (
        <>
          <Field label="Title"><Text value={d.title} onChange={(title) => onData({ title })} /></Field>
          <ListEditor
            label="Items"
            items={(d.items as ChecklistItem[]) ?? []}
            blank={() => ({ id: newId('item'), text: '', done: false })}
            onChange={(items) => onData({ items })}
            render={(it, set) => (
              <div className="flex items-center gap-2 flex-1">
                <input type="checkbox" className="accent-[#C4A35A]" checked={it.done} onChange={(e) => set({ ...it, done: e.target.checked })} />
                <input className="t-input flex-1" value={it.text} onChange={(e) => set({ ...it, text: e.target.value })} />
              </div>
            )}
          />
          {playersEdit}
        </>
      )}

      {node.kind === 'menu' && (
        <>
          <Field label="Label"><Text value={d.label} onChange={(label) => onData({ label })} /></Field>
          <div className="flex flex-col gap-1">
            <span className="t-label text-[10px]">Icon</span>
            <div className="flex flex-wrap gap-1.5">
              {MENU_ICONS.map((icon) => (
                <button key={icon} type="button" title={icon} onClick={() => onData({ icon })} className={`w-9 h-9 flex items-center justify-center border ${d.icon === icon ? 'border-gilt text-gilt-hi' : 'border-rule text-bone-2'}`}>
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d={MENU_GLYPHS[icon]} /></svg>
                </button>
              ))}
            </div>
          </div>
          <ListEditor
            label="What it opens"
            items={(d.items as MenuItem[]) ?? []}
            blank={() => ({ label: '', action: 'text', target: '' })}
            onChange={(items) => onData({ items })}
            render={(it, set) => (
              <div className="flex flex-col gap-1.5 flex-1 border-l border-rule pl-2">
                <input className="t-input" placeholder="Label" value={it.label} onChange={(e) => set({ ...it, label: e.target.value })} />
                <select className="t-input" value={it.action} onChange={(e) => set({ ...it, action: e.target.value as MenuItem['action'], target: '' })}>
                  <option value="text">Show some words</option>
                  <option value="focus">Go to a widget</option>
                  {dm && <option value="reveal">Reveal a hidden widget (DM)</option>}
                  <option value="link">Open an address</option>
                </select>
                {it.action === 'focus' || it.action === 'reveal' ? (
                  <select className="t-input" value={it.target} onChange={(e) => set({ ...it, target: e.target.value })}>
                    <option value="">Choose…</option>
                    {others.filter((n) => it.action !== 'reveal' || n.hidden).map((n) => <option key={n.id} value={n.id}>{widgetName(n) || n.id} ({WIDGETS[n.kind].label})</option>)}
                  </select>
                ) : it.action === 'text' ? (
                  <textarea className="t-input min-h-[60px]" value={it.target} onChange={(e) => set({ ...it, target: e.target.value })} />
                ) : (
                  <input className="t-input" placeholder="https://…" value={it.target} onChange={(e) => set({ ...it, target: e.target.value })} />
                )}
              </div>
            )}
          />
        </>
      )}

      {node.kind === 'dice' && (
        <>
          <Field label="Label"><Text value={d.label} onChange={(label) => onData({ label })} /></Field>
          <Field label="Dice"><Text value={d.formula} onChange={(formula) => onData({ formula })} placeholder="1d20, 2d6+3…" /></Field>
        </>
      )}

      {node.kind === 'text' && (
        <>
          <Field label="Text"><textarea className="t-input min-h-[60px]" value={String(d.text ?? '')} onChange={(e) => onData({ text: e.target.value })} /></Field>
          <Field label="Size"><Select value={d.size} options={[['sm', 'Small'], ['md', 'Medium'], ['lg', 'Large'], ['xl', 'Huge']] as const} onChange={(size) => onData({ size })} /></Field>
        </>
      )}

      {dm && (
        <Check
          label="Hidden from players"
          hint="They see it once you reveal it at the table, or the script does ({reveal …})."
          checked={node.hidden}
          onChange={(hidden) => onPatch({ hidden })}
        />
      )}

      <div className="flex gap-2 pt-2 border-t border-rule">
        <button type="button" className="t-btn t-btn--quiet h-9" onClick={onDuplicate}>Duplicate</button>
        <button type="button" className="t-btn t-btn--quiet t-btn--danger h-9" onClick={onDelete}>Delete</button>
      </div>
    </div>
  );
}

function ListEditor<T>({ label, items, blank, onChange, render }: { label: string; items: T[]; blank: () => T; onChange: (items: T[]) => void; render: (item: T, set: (v: T) => void) => React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="t-label text-[10px]">{label}</span>
        <button type="button" className="t-btn t-btn--quiet h-7 px-2" onClick={() => onChange([...items, blank()])}>+ Add</button>
      </div>
      {items.map((it, i) => (
        <div key={i} className="flex items-start gap-1.5">
          {render(it, (v) => onChange(items.map((x, j) => (j === i ? v : x))))}
          <button type="button" className="t-btn t-btn--quiet h-9 w-9 p-0 shrink-0" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remove">✕</button>
        </div>
      ))}
    </div>
  );
}

/** The side panel for a selected line between widgets. */
export function EdgeInspector({ edge, dm, onPatch, onDelete }: { edge: BoardEdge; dm: boolean; onPatch: (p: Partial<BoardEdge>) => void; onDelete: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <span className="t-h3">Line</span>
      <Field label="Label"><Text value={edge.label} onChange={(label) => onPatch({ label })} placeholder="owes money to, hides…" /></Field>
      {dm && <Check label="Hidden from players" checked={edge.hidden} onChange={(hidden) => onPatch({ hidden })} />}
      <button type="button" className="t-btn t-btn--quiet t-btn--danger h-9 self-start" onClick={onDelete}>Delete</button>
    </div>
  );
}
