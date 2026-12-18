import React, { useContext, useEffect, useRef, useState } from 'react';
import { Handle, NodeResizer, Position, type NodeProps } from '@xyflow/react';
import { rollFormula, timerLeft, type BoardNode, type ChecklistItem, type DiceRoll, type MenuItem, type Stat } from './board';
import type { LiveNode } from './story';
import { BoardContext, MENU_GLYPHS, type BoardCtx, type FlowData } from './boardContext';
import { StoryStage } from './StoryStage';

const useBoard = () => useContext(BoardContext)!;

/** Whether this screen may change `node`'s value. */
function canChange(ctx: BoardCtx, node: BoardNode): boolean {
  if (ctx.mode === 'edit' || ctx.mode === 'dm') return true;
  return ctx.mode === 'player' && node.data.playersEdit === true;
}

const TOKEN_RING: Record<string, string> = { gilt: '#C4A35A', blood: '#B03E3A', azure: '#557FBF', verdant: '#5A9A6A', violet: '#8D6FBF', bone: '#D6CFBE' };
const NOTE_BG: Record<string, string> = { parchment: '#2A2620', gilt: '#3A311C', blood: '#3A1C1B', azure: '#1C2638', verdant: '#1C3022' };



function Glyph({ d, size = 22 }: { d: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

const HANDLES = [Position.Top, Position.Right, Position.Bottom, Position.Left];

/** The frame every widget sits in: resize handles and connectors while editing, and the DM's "hidden" mark. */
function Frame({ node, selected, children, bare = false, keepAspect = false }: { node: LiveNode; selected: boolean; children: React.ReactNode; bare?: boolean; keepAspect?: boolean }) {
  const ctx = useBoard();
  const editing = ctx.mode === 'edit';
  return (
    <div className={`relative h-full w-full ${bare ? '' : 't-frame bg-ink-1/95'} ${node.secret ? 'opacity-60 outline-dashed outline-1 outline-bone-3' : ''}`}>
      {editing && <NodeResizer isVisible={selected} minWidth={40} minHeight={40} keepAspectRatio={keepAspect} color="#C4A35A" />}
      {HANDLES.map((p) => (
        <Handle key={p} id={p} type="source" position={p} className={editing ? '!bg-gilt !border-ink-0 !w-2.5 !h-2.5' : '!opacity-0 !pointer-events-none'} />
      ))}
      {node.secret && ctx.mode !== 'edit' && (
        <span className="absolute -top-5 left-0 t-label text-[9px] text-bone-3 whitespace-nowrap" title="Players can't see this">Hidden from players</span>
      )}
      {node.hidden && editing && <span className="absolute -top-5 left-0 t-label text-[9px] text-bone-3 whitespace-nowrap">Hidden until revealed</span>}
      {children}
    </div>
  );
}

const Label = ({ children }: { children: React.ReactNode }) => <span className="t-label text-[10px] truncate">{children}</span>;
const stop = (e: React.SyntheticEvent) => e.stopPropagation();

function StageWidget({ node }: { node: LiveNode }) {
  const ctx = useBoard();
  const id = String(node.data.stageId ?? '');
  const name = ctx.stageNames[id] ?? 'A stage';
  const live = ctx.stage && ctx.stageId === id;
  return (
    <div className="h-full w-full flex flex-col">
      {live ? (
        <button type="button" className="nodrag flex-1 min-h-0 text-left" onClick={ctx.openStage} disabled={!ctx.openStage}>
          <StoryStage view={ctx.stage!} compact className="h-full w-full" />
        </button>
      ) : (
        <div className="flex-1 flex flex-col items-center justify-center gap-2 bg-ink-0" style={{ backgroundImage: 'radial-gradient(ellipse at 50% 38%, #24202A, #0A0A0B 75%)' }}>
          <span className="t-label">Stage</span>
          <span className="font-display text-[18px] text-bone-2">{name}</span>
          {ctx.mode === 'dm' && (
            <button type="button" className="nodrag t-btn t-btn--quiet h-8" onClick={() => ctx.send({ op: 'stage', stageId: id })}>Play this stage</button>
          )}
        </div>
      )}
    </div>
  );
}

function TokenWidget({ node }: { node: LiveNode }) {
  const ctx = useBoard();
  const d = node.data;
  const hero = d.characterId ? ctx.characters.find((c) => c.id === d.characterId) : undefined;
  const image = (d.image as string | null) ?? hero?.portraitUrl ?? null;
  const name = String(d.name || hero?.name || 'Token');
  const ring = TOKEN_RING[String(d.color)] ?? TOKEN_RING.gilt;
  return (
    <div className="h-full w-full flex flex-col items-center gap-1">
      <div className="aspect-square w-full rounded-full overflow-hidden border-[3px] bg-ink-2 flex items-center justify-center shadow-[0_8px_18px_rgba(0,0,0,0.7)]" style={{ borderColor: ring }}>
        {image ? <img src={image} alt="" draggable={false} className="h-full w-full object-cover object-top" /> : <span className="font-display text-bone-2 text-[22px]">{name.slice(0, 2).toUpperCase()}</span>}
      </div>
      <span className="text-[13px] font-semibold text-bone text-center leading-tight truncate max-w-full px-1 bg-ink-0/70">{name}</span>
      {d.caption ? <span className="t-small text-[11px] leading-tight text-center truncate max-w-full">{String(d.caption)}</span> : null}
    </div>
  );
}

function CounterWidget({ node }: { node: LiveNode }) {
  const ctx = useBoard();
  const d = node.data;
  const value = Number(d.value);
  const min = Number(d.min);
  const max = Number(d.max);
  const can = canChange(ctx, node);
  const set = (v: number) => ctx.change(node, { value: Math.min(max, Math.max(min, v)) });
  return (
    <div className="h-full flex flex-col gap-1.5 p-3">
      <Label>{String(d.label)}</Label>
      <div className="flex-1 flex items-center justify-between gap-2">
        {can && <button type="button" className="nodrag t-btn t-btn--quiet h-8 w-8 p-0" onClick={() => set(value - 1)} disabled={value <= min} aria-label="Less">−</button>}
        {d.style === 'pips' ? (
          <div className="flex flex-wrap gap-1 justify-center flex-1">
            {Array.from({ length: Math.max(0, max - min) }, (_, i) => (
              <button key={i} type="button" disabled={!can} onClick={() => set(min + i + 1 === value ? min + i : min + i + 1)} className={`nodrag w-4 h-4 rotate-45 border ${min + i < value ? 'bg-gilt border-gilt-hi' : 'border-bone-3'}`} aria-label={`${min + i + 1}`} />
            ))}
          </div>
        ) : (
          <span className="flex-1 text-center font-display text-[34px] text-gilt-hi t-num">{value}</span>
        )}
        {can && <button type="button" className="nodrag t-btn t-btn--quiet h-8 w-8 p-0" onClick={() => set(value + 1)} disabled={value >= max} aria-label="More">+</button>}
      </div>
    </div>
  );
}

function ClockWidget({ node }: { node: LiveNode }) {
  const ctx = useBoard();
  const d = node.data;
  const segments = Number(d.segments);
  const filled = Number(d.filled);
  const can = canChange(ctx, node);
  const r = 40;
  const slice = (i: number) => {
    const a0 = (i / segments) * Math.PI * 2 - Math.PI / 2;
    const a1 = ((i + 1) / segments) * Math.PI * 2 - Math.PI / 2;
    return `M50 50 L${50 + r * Math.cos(a0)} ${50 + r * Math.sin(a0)} A${r} ${r} 0 0 1 ${50 + r * Math.cos(a1)} ${50 + r * Math.sin(a1)} Z`;
  };
  return (
    <div className="h-full flex flex-col items-center gap-1 p-2">
      <Label>{String(d.label)}</Label>
      <svg viewBox="0 0 100 100" className="flex-1 min-h-0 w-full">
        {Array.from({ length: segments }, (_, i) => (
          <path
            key={i}
            d={slice(i)}
            className={can ? 'nodrag cursor-pointer' : ''}
            fill={i < filled ? '#C4A35A' : '#1A181B'}
            stroke="#6E5A31"
            strokeWidth="1.5"
            onClick={can ? () => ctx.change(node, { filled: i + 1 === filled ? i : i + 1 }) : undefined}
          />
        ))}
      </svg>
      <span className="t-num text-[12px] text-bone-3">{filled} / {segments}</span>
    </div>
  );
}

function useTicker(on: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setTick((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [on]);
}

function TimerWidget({ node }: { node: LiveNode }) {
  const ctx = useBoard();
  const d = node.data;
  const running = typeof d.startedAt === 'number';
  useTicker(running);
  const left = Math.ceil(timerLeft(d, ctx.now()));
  const mm = Math.floor(left / 60);
  const ss = String(left % 60).padStart(2, '0');
  const dm = ctx.mode === 'dm' || ctx.mode === 'edit';
  const run = (on: boolean) => (ctx.mode === 'edit' ? ctx.change(node, on ? { startedAt: ctx.now(), remaining: timerLeft(d, ctx.now()) } : { startedAt: null, remaining: timerLeft(d, ctx.now()) }) : ctx.send({ op: 'timer', nodeId: node.id, run: on }));
  const reset = () => (ctx.mode === 'edit' ? ctx.change(node, { startedAt: null, remaining: d.seconds }) : ctx.send({ op: 'timerReset', nodeId: node.id }));
  return (
    <div className="h-full flex flex-col gap-1 p-3">
      <Label>{String(d.label)}</Label>
      <div className="flex-1 flex items-center justify-between gap-2">
        <span className={`font-display text-[30px] t-num ${left === 0 ? 'text-blood-text animate-pulse' : running ? 'text-gilt-hi' : 'text-bone-2'}`}>{mm}:{ss}</span>
        {dm && (
          <div className="flex gap-1">
            <button type="button" className="nodrag t-btn t-btn--quiet h-8 px-2" onClick={() => run(!running)}>{running ? 'Stop' : 'Start'}</button>
            <button type="button" className="nodrag t-btn t-btn--quiet h-8 px-2" onClick={reset} aria-label="Reset">↺</button>
          </div>
        )}
      </div>
    </div>
  );
}

function StatWidget({ node }: { node: LiveNode }) {
  const d = node.data;
  const stats = (d.stats as Stat[]) ?? [];
  return (
    <div className="h-full flex flex-col gap-2 p-3 overflow-hidden">
      <div className="flex gap-3 items-start">
        {d.image ? <img src={String(d.image)} alt="" draggable={false} className="w-16 h-20 object-cover object-top border border-rule shrink-0" /> : null}
        <div className="flex flex-col min-w-0">
          <span className="font-display text-[17px] text-gilt-hi truncate">{String(d.name)}</span>
          {d.subtitle ? <span className="t-small text-[12px]">{String(d.subtitle)}</span> : null}
        </div>
      </div>
      {stats.length > 0 && (
        <div className="grid grid-cols-3 gap-1">
          {stats.map((s, i) => (
            <div key={i} className="border border-rule px-1.5 py-1 flex flex-col items-center">
              <span className="t-label text-[9px]">{s.label}</span>
              <span className="t-num text-[15px]">{s.value}</span>
            </div>
          ))}
        </div>
      )}
      {d.note ? <p className="m-0 t-small text-[12px] whitespace-pre-wrap overflow-hidden">{String(d.note)}</p> : null}
    </div>
  );
}

function PartyWidget({ node }: { node: LiveNode }) {
  const ctx = useBoard();
  const heroes = ctx.characters.filter((c) => c.active);
  return (
    <div className="h-full flex flex-col gap-2 p-3">
      <Label>{String(node.data.label)}</Label>
      <div className="flex-1 flex gap-3 items-center overflow-x-auto">
        {heroes.length === 0 && <span className="t-small">No heroes in the party yet.</span>}
        {heroes.map((h) => (
          <div key={h.id} className="flex flex-col items-center gap-1 shrink-0 w-16">
            <div className="w-12 h-12 rounded-full overflow-hidden border-2 border-gilt-deep bg-ink-2 flex items-center justify-center">
              {h.portraitUrl ? <img src={h.portraitUrl} alt="" className="h-full w-full object-cover object-top" /> : <span className="font-display text-bone-2">{h.name.slice(0, 2)}</span>}
            </div>
            <span className="text-[12px] truncate max-w-full">{h.name}</span>
            <span className="t-small text-[10px] truncate max-w-full">{h.characterClass} {h.level}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Text edited in place, sent when the field loses focus. */
function InlineText({ value, onCommit, className, multiline }: { value: string; onCommit: (v: string) => void; className?: string; multiline?: boolean }) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);
  const props = {
    className: `nodrag nowheel bg-transparent outline-none resize-none w-full ${className ?? ''}`,
    value: draft,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setDraft(e.target.value),
    onFocus: () => (focused.current = true),
    onBlur: () => {
      focused.current = false;
      if (draft !== value) onCommit(draft);
    },
    onKeyDown: stop,
  };
  return multiline ? <textarea {...props} /> : <input {...props} />;
}

function NoteWidget({ node }: { node: LiveNode }) {
  const ctx = useBoard();
  const d = node.data;
  const can = canChange(ctx, node) && ctx.mode !== 'edit';
  return (
    <div className="h-full flex flex-col gap-1 p-3 border border-[#4A4236]" style={{ background: NOTE_BG[String(d.color)] ?? NOTE_BG.parchment }}>
      {can ? <InlineText className="font-display text-[15px] text-gilt-hi" value={String(d.title)} onCommit={(title) => ctx.change(node, { title })} /> : d.title ? <span className="font-display text-[15px] text-gilt-hi">{String(d.title)}</span> : null}
      {can ? (
        <InlineText multiline className="flex-1 font-text text-[14px] text-bone leading-snug" value={String(d.text)} onCommit={(text) => ctx.change(node, { text })} />
      ) : (
        <p className="m-0 flex-1 font-text text-[14px] text-bone leading-snug whitespace-pre-wrap overflow-hidden">{String(d.text)}</p>
      )}
    </div>
  );
}

function ImageWidget({ node }: { node: LiveNode }) {
  const d = node.data;
  return (
    <div className="h-full flex flex-col">
      {d.url ? <img src={String(d.url)} alt={String(d.caption)} draggable={false} className="flex-1 min-h-0 w-full object-contain bg-ink-0" /> : <div className="flex-1 flex items-center justify-center t-small">No picture yet</div>}
      {d.caption ? <span className="t-small text-[12px] px-2 py-1 border-t border-rule">{String(d.caption)}</span> : null}
    </div>
  );
}

function ChecklistWidget({ node }: { node: LiveNode }) {
  const ctx = useBoard();
  const d = node.data;
  const items = (d.items as ChecklistItem[]) ?? [];
  const can = canChange(ctx, node);
  return (
    <div className="h-full flex flex-col gap-1.5 p-3 overflow-hidden">
      <Label>{String(d.title)}</Label>
      {items.map((it) => (
        <label key={it.id} className={`nodrag flex items-start gap-2 text-[14px] ${can ? 'cursor-pointer' : ''}`}>
          <input type="checkbox" className="mt-1 accent-[#C4A35A]" checked={it.done} disabled={!can} onChange={() => ctx.change(node, { items: items.map((x) => (x.id === it.id ? { ...x, done: !x.done } : x)) })} />
          <span className={it.done ? 'line-through text-bone-3' : ''}>{it.text}</span>
        </label>
      ))}
    </div>
  );
}

function MenuWidget({ node }: { node: LiveNode }) {
  const ctx = useBoard();
  const d = node.data;
  const items = (d.items as MenuItem[]) ?? [];
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const act = (it: MenuItem) => {
    if (it.action === 'focus') ctx.focusLocal(it.target);
    else if (it.action === 'reveal' && ctx.mode === 'dm') ctx.send({ op: 'show', id: it.target, on: true });
    else if (it.action === 'link' && it.target) window.open(it.target, '_blank', 'noopener');
    else if (it.action === 'text') return setSaid(it.target);
    setOpen(false);
  };
  // Players don't see reveals: those are the DM's.
  const shown = items.filter((it) => it.action !== 'reveal' || ctx.mode === 'dm' || ctx.mode === 'edit');
  return (
    <div className="relative h-full w-full">
      <button
        type="button"
        className="nodrag h-full w-full rounded-full border-2 border-gilt-deep bg-ink-1 text-gilt-hi flex items-center justify-center hover:border-gilt shadow-[0_6px_14px_rgba(0,0,0,0.6)]"
        onClick={() => {
          setOpen((o) => !o);
          setSaid(null);
        }}
        title={String(d.label || 'Menu')}
        aria-expanded={open}
      >
        <Glyph d={MENU_GLYPHS[String(d.icon)] ?? MENU_GLYPHS.diamond} size={Math.max(18, Math.min(node.w, node.h) * 0.45)} />
      </button>
      {d.label ? <span className="absolute left-1/2 -translate-x-1/2 top-full mt-1 t-small text-[11px] whitespace-nowrap">{String(d.label)}</span> : null}
      {open && (
        <div className="nodrag nowheel absolute left-full top-0 ml-2 z-50 t-frame bg-ink-1 min-w-[200px] max-w-[300px] flex flex-col p-1.5 shadow-[0_18px_40px_rgba(0,0,0,0.8)]" onPointerDown={stop}>
          {said !== null ? (
            <>
              <p className="m-0 p-2 font-text text-[14px] whitespace-pre-wrap">{said}</p>
              <button type="button" className="t-btn t-btn--quiet h-8 self-start" onClick={() => setSaid(null)}>Back</button>
            </>
          ) : shown.length ? (
            shown.map((it, i) => (
              <button key={i} type="button" className="text-left px-2.5 py-2 text-[14px] hover:bg-ink-3 flex justify-between gap-3" onClick={() => act(it)}>
                <span>{it.label}</span>
                <span className="t-small text-[11px]">{it.action === 'focus' ? 'Go' : it.action === 'reveal' ? 'Reveal' : it.action === 'link' ? 'Open' : ''}</span>
              </button>
            ))
          ) : (
            <span className="t-small p-2">Nothing in this menu yet.</span>
          )}
        </div>
      )}
    </div>
  );
}

function DiceWidget({ node }: { node: LiveNode }) {
  const ctx = useBoard();
  const d = node.data;
  const last = d.last as DiceRoll | null;
  const canRoll = ctx.mode !== 'view';
  const roll = () => {
    if (ctx.mode !== 'edit') return ctx.send({ op: 'roll', nodeId: node.id });
    // In the editor the roll is only a try-out.
    const r = rollFormula(String(d.formula), Math.random);
    if (r) ctx.change(node, { last: { by: 'You', formula: String(d.formula), rolls: r.rolls, total: r.total, at: Date.now() } });
  };
  return (
    <div className="h-full flex flex-col gap-1 p-3">
      <Label>{String(d.label)} · {String(d.formula)}</Label>
      <div className="flex-1 flex items-center justify-between gap-2">
        <span className="font-display text-[30px] text-gilt-hi t-num" title={last ? `${last.rolls.join(' + ')}` : undefined}>{last ? last.total : '—'}</span>
        {canRoll && <button type="button" className="nodrag t-btn t-btn--primary h-9" onClick={roll}>Roll</button>}
      </div>
      {last && <span className="t-small text-[11px] truncate">{last.by} · {last.rolls.join(' + ')}</span>}
    </div>
  );
}

function TextWidget({ node }: { node: LiveNode }) {
  const size = { sm: 'text-[14px]', md: 'text-[18px]', lg: 'text-[26px]', xl: 'text-[38px]' }[String(node.data.size)] ?? 'text-[26px]';
  return <div className={`h-full w-full flex items-center font-display text-bone ${size} leading-tight overflow-hidden`}>{String(node.data.text)}</div>;
}

const BODIES: Record<BoardNode['kind'], React.FC<{ node: LiveNode }>> = {
  stage: StageWidget,
  token: TokenWidget,
  counter: CounterWidget,
  clock: ClockWidget,
  timer: TimerWidget,
  stat: StatWidget,
  party: PartyWidget,
  note: NoteWidget,
  image: ImageWidget,
  checklist: ChecklistWidget,
  menu: MenuWidget,
  dice: DiceWidget,
  text: TextWidget,
};

/** Widgets drawn without the frame around them. */
const BARE = new Set<BoardNode['kind']>(['token', 'menu', 'text', 'note']);

/** The one React Flow node type: picks the widget by kind. */
export function WidgetNode({ data, selected }: NodeProps & { data: FlowData }) {
  const node = data.node;
  const Body = BODIES[node.kind];
  return (
    <Frame node={node} selected={!!selected} bare={BARE.has(node.kind)} keepAspect={node.kind === 'menu'}>
      <Body node={node} />
    </Frame>
  );
}

