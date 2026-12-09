/**
 * The entity browser: everything that can be put on a battle map, to search
 * and filter. Props (the region's models at battle scale, with the cover each
 * gives) and monsters (the whole bestiary, by challenge rating, type, size and
 * environment). It takes the page's right-hand pane while it's open. A card is picked with a click, then placed with a click on the
 * map, or dragged straight onto a square.
 */
import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { Loading, Shimmer } from '@/components/ui/tome-loading';
import { ENTITY_DRAG_TYPE, loadBestiary, type BestiaryEntry, type EntityDrop } from './battle/entities';
import { PALETTE } from './battle/editing';
import { kitEntry, kitModels, type KitKind } from './battle/kit';
import { usePropThumbnails } from './render/thumbnails';
import { LIBRARY_PREFIX, useLibrary } from './render/library';

const crNumber = (cr: string | null) => {
  if (!cr) return NaN;
  if (cr.includes('/')) {
    const [a, b] = cr.split('/').map(Number);
    return a / b;
  }
  return Number(cr);
};

const CR_STEPS = ['0', '1/8', '1/4', '1/2', ...Array.from({ length: 30 }, (_, n) => String(n + 1))];
const SIZES = ['Tiny', 'Small', 'Medium', 'Large', 'Huge', 'Gargantuan'];

const KIND_LABEL: Record<KitKind, string> = { tree: 'Trees', rock: 'Rocks', growth: 'Undergrowth', piece: 'Ruins and stones' };
const KIND_NOTE: Record<KitKind, string> = {
  tree: 'Blocks its square · full cover · hides what’s behind',
  rock: 'Half cover · difficult terrain (great ones block)',
  growth: 'Difficult terrain · half cover',
  piece: 'Blocks its squares · full cover · hides what’s behind',
};

type Tab = 'props' | 'library' | 'monsters';

export function EntityBrowser({
  tabs,
  armed,
  onPickProp,
  onPickMonster,
  onClose,
}: {
  tabs: Tab[];
  /** The group or monster id picked, to highlight. */
  armed?: string | null;
  onPickProp?: (group: string) => void;
  onPickMonster?: (monster: BestiaryEntry, count: number) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>(tabs[0]);
  return (
    <section aria-label="Entity browser" className="flex flex-col flex-1 min-h-0">
      <div className="flex items-center border-b border-rule">
        <div role="tablist" aria-label="What to browse" className="t-tabs flex-1">
          {tabs.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className="t-tab" onClick={() => setTab(t)}>
              {t === 'props' ? 'Props' : t === 'library' ? 'Library' : 'Monsters'}
            </button>
          ))}
        </div>
        <button type="button" aria-label="Close the browser" className="t-btn t-btn--quiet t-btn--icon h-10 w-10 mr-1" onClick={onClose}>×</button>
      </div>
      {tab === 'props' ? (
        <Suspense fallback={<div className="p-5"><Loading label="Unpacking the models…" /></div>}>
          <PropsTab armed={armed} onPick={onPickProp} />
        </Suspense>
      ) : tab === 'library' ? (
        <LibraryTab armed={armed} onPick={onPickProp} />
      ) : (
        <MonstersTab armed={armed} onPick={onPickMonster} />
      )}
    </section>
  );
}

const LIBRARY_GROUPS: { id: string; label: string }[] = [
  { id: 'dungeon', label: 'Dungeon' },
  { id: 'tavern', label: 'Tavern' },
  { id: 'furniture', label: 'Furniture' },
  { id: 'graveyard', label: 'Graveyard' },
  { id: 'found', label: 'Other' },
];

/** Each library set's tier colour, the edge of its cards. */
const GROUP_TIER: Record<string, string> = { dungeon: 'tier-ash', tavern: 'tier-ember', furniture: 'tier-bone', graveyard: 'tier-verdant', found: 'tier-azure' };

/** A model's footprint in 5 ft squares (size is in squares), drawn small: the card's picture until thumbnails come. */
function Footprint({ w, d }: { w: number; d: number }) {
  const sw = Math.min(6, Math.max(1, Math.round(w)));
  const sd = Math.min(6, Math.max(1, Math.round(d)));
  const c = 4;
  const side = Math.max(sw, sd) * c;
  const cells = [];
  for (let x = 0; x < sw; x++) for (let y = 0; y < sd; y++) cells.push(<rect key={`${x}.${y}`} x={x * c} y={y * c} width={c} height={c} />);
  return (
    <svg width="22" height="22" viewBox={`-1 -1 ${side + 2} ${side + 2}`} aria-hidden="true">
      <g fill="none" stroke="var(--gilt-deep)" strokeWidth="0.4">{cells}</g>
      <rect width={sw * c} height={sd * c} fill="rgba(196,163,90,0.12)" stroke="var(--gilt)" strokeWidth="0.6" />
    </svg>
  );
}

/** The model library's props (dungeon pieces, furniture, graveyard, and the rest), as cards to click or drag onto the map. */
function LibraryTab({ armed, onPick }: { armed?: string | null; onPick?: (group: string) => void }) {
  const library = useLibrary();
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState('all');
  const q = query.trim().toLowerCase();
  const props = useMemo(() => library?.props() ?? [], [library]);
  const shown = props.filter((m) => (group === 'all' || m.group === group) && (!q || m.name.toLowerCase().includes(q) || (m.title ?? '').toLowerCase().includes(q)));
  const feet = (n: number) => Math.round(n * 5);
  if (!library) return <div className="p-5"><Loading label="Reading the library…" /></div>;
  return (
    <div className="flex flex-col min-h-0 flex-1">
      <div className="flex flex-col gap-2.5 p-4 border-b border-rule">
        <input className="t-input" placeholder={`Search ${props.length} library props`} value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the library" />
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Set">
          {[{ id: 'all', label: 'All' }, ...LIBRARY_GROUPS].map((g) => (
            <button key={g.id} type="button" role="radio" aria-checked={group === g.id} className={`t-chip h-8 ${group === g.id ? 't-chip--on' : 'text-bone-3 hover:text-bone'}`} onClick={() => setGroup(g.id)}>{g.label}</button>
          ))}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3 grid grid-cols-2 gap-2 content-start">
        {shown.map((m) => {
          const id = LIBRARY_PREFIX + m.id;
          return (
            <button
              key={m.id}
              type="button"
              draggable
              onDragStart={(ev) => {
                ev.dataTransfer.setData(ENTITY_DRAG_TYPE, JSON.stringify({ kind: 'prop', group: id } satisfies EntityDrop));
                ev.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => onPick?.(id)}
              title={`${m.title ?? m.name} · by ${m.credit.author} (${m.credit.license})`}
              aria-pressed={armed === id}
              className={`t-libcard ${GROUP_TIER[m.group] ?? 'tier-ash'}`}
            >
              <span className="text-[12.5px] leading-tight text-bone capitalize truncate">{m.name}</span>
              <Footprint w={m.size[0]} d={m.size[2]} />
              <span className="t-small text-[11.5px]">{feet(m.size[0])} × {feet(m.size[2])} ft · {feet(m.size[1])} ft high</span>
            </button>
          );
        })}
        {!shown.length && <p className="t-small col-span-2 m-0 p-2">Nothing matches.</p>}
      </div>
      <p className="t-small text-[12px] m-0 px-4 py-2.5 border-t border-rule">Click a model, then a square to set it there. Or drag it onto the map.</p>
    </div>
  );
}

function PropsTab({ armed, onPick }: { armed?: string | null; onPick?: (group: string) => void }) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<KitKind | 'all'>('all');
  const entries = useMemo(() => PALETTE.map((p) => ({ ...p, entry: kitEntry(p.group), model: kitModels(kitEntry(p.group))[0] })), []);
  const thumbs = usePropThumbnails(entries.map((e) => e.model));
  const q = query.trim().toLowerCase();
  const shown = entries.filter((e) => (kind === 'all' || e.entry.kind === kind) && (!q || e.label.toLowerCase().includes(q) || e.group.includes(q)));
  return (
    <div className="flex flex-col min-h-0 flex-1">
      <div className="flex flex-col gap-2.5 p-4 border-b border-rule">
        <input className="t-input" placeholder="Search props" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search props" />
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Kind">
          {(['all', 'tree', 'rock', 'growth', 'piece'] as const).map((k) => (
            <button key={k} type="button" role="radio" aria-checked={kind === k} className={`t-chip h-8 ${kind === k ? 't-chip--on' : 'text-bone-3 hover:text-bone'}`} onClick={() => setKind(k)}>
              {k === 'all' ? 'All' : KIND_LABEL[k]}
            </button>
          ))}
        </div>
      </div>
      <div className="flex-1 overflow-y-auto p-3 grid grid-cols-3 gap-2 content-start">
        {shown.map((e) => (
          <button
            key={e.group}
            type="button"
            draggable
            onDragStart={(ev) => {
              ev.dataTransfer.setData(ENTITY_DRAG_TYPE, JSON.stringify({ kind: 'prop', group: e.group } satisfies EntityDrop));
              ev.dataTransfer.effectAllowed = 'copy';
            }}
            onClick={() => onPick?.(e.group)}
            title={`${e.label} · ${KIND_NOTE[e.entry.kind]} · click, then click a square, or drag it onto the map`}
            className={`t-panel flex flex-col items-center gap-1 p-1.5 text-center cursor-grab ${armed === e.group ? 'border-gilt' : ''}`}
            style={armed === e.group ? { borderColor: 'var(--gilt)', boxShadow: 'inset 0 0 0 1px var(--gilt)' } : undefined}
          >
            <span className="w-full aspect-square bg-ink-0 flex items-center justify-center">
              {thumbs[e.model] ? <img src={thumbs[e.model]} alt="" draggable={false} className="w-full h-full object-contain" /> : <Shimmer className="w-3/4 h-3/4" />}
            </span>
            <span className="text-[12.5px] leading-tight text-bone">{e.label}</span>
          </button>
        ))}
        {!shown.length && <p className="t-small col-span-3 m-0 p-2">Nothing matches.</p>}
      </div>
      <p className="t-small text-[12px] m-0 px-4 py-2.5 border-t border-rule">Click a prop, then a square to set it there. Or drag it onto the map.</p>
    </div>
  );
}

function MonstersTab({ armed, onPick }: { armed?: string | null; onPick?: (monster: BestiaryEntry, count: number) => void }) {
  const [all, setAll] = useState<BestiaryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [minCr, setMinCr] = useState('0');
  const [maxCr, setMaxCr] = useState('30');
  const [type, setType] = useState('');
  const [size, setSize] = useState('');
  const [environment, setEnvironment] = useState('');
  const [count, setCount] = useState(1);

  useEffect(() => {
    let live = true;
    loadBestiary()
      .then((list) => live && setAll(list))
      .catch((err) => live && setError(err instanceof Error ? err.message : 'Could not read the bestiary'));
    return () => {
      live = false;
    };
  }, []);

  const types = useMemo(() => [...new Set((all ?? []).map((m) => m.type).filter((t): t is string => !!t))].sort(), [all]);
  const environments = useMemo(() => [...new Set((all ?? []).flatMap((m) => m.environments))].sort(), [all]);
  const q = query.trim().toLowerCase();
  const lo = crNumber(minCr);
  const hi = crNumber(maxCr);
  const shown = (all ?? []).filter((m) => {
    const cr = crNumber(m.cr);
    return (
      (!q || m.name.toLowerCase().includes(q)) &&
      (Number.isNaN(cr) ? lo === 0 && hi === 30 : cr >= lo && cr <= hi) &&
      (!type || m.type === type) &&
      (!size || m.size === size) &&
      (!environment || m.environments.includes(environment))
    );
  });

  return (
    <div className="flex flex-col min-h-0 flex-1">
      <div className="flex flex-col gap-2.5 p-4 border-b border-rule">
        <div className="grid grid-cols-[minmax(0,1fr)_76px] gap-2">
          <input className="t-input" placeholder="Search monsters" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search monsters" />
          {onPick && (
            <select className="t-input" value={count} onChange={(e) => setCount(Number(e.target.value))} aria-label="How many">
              {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n} value={n}>× {n}</option>)}
            </select>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex items-center gap-2 t-small">CR
            <select className="t-input h-9 flex-1" value={minCr} onChange={(e) => setMinCr(e.target.value)} aria-label="Lowest challenge rating">
              {CR_STEPS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-2 t-small">to
            <select className="t-input h-9 flex-1" value={maxCr} onChange={(e) => setMaxCr(e.target.value)} aria-label="Highest challenge rating">
              {CR_STEPS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <select className="t-input h-9" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type">
            <option value="">Any type</option>
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <select className="t-input h-9" value={size} onChange={(e) => setSize(e.target.value)} aria-label="Size">
            <option value="">Any size</option>
            {SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select className="t-input h-9 col-span-2" value={environment} onChange={(e) => setEnvironment(e.target.value)} aria-label="Environment">
            <option value="">Any environment</option>
            {environments.map((e) => <option key={e} value={e}>{e}</option>)}
          </select>
        </div>
      </div>
      <div className="flex-1 overflow-y-auto">
        {error && <p className="m-0 p-4 text-blood-text">{error}</p>}
        {!all && !error && (
          <div className="p-4 flex flex-col gap-3">
            <Loading label="Opening the bestiary…" />
            {[70, 55, 62, 48].map((w) => <Shimmer key={w} className="h-10" style={{ width: `${w}%` }} />)}
          </div>
        )}
        {all && <p className="t-small text-[12px] m-0 px-4 pt-2.5">{shown.length} of {all.length}</p>}
        {shown.slice(0, 200).map((m) => (
          <button
            key={m.id}
            type="button"
            draggable={!!onPick}
            onDragStart={(ev) => {
              ev.dataTransfer.setData(ENTITY_DRAG_TYPE, JSON.stringify({ kind: 'monster', monster: m, count } satisfies EntityDrop));
              ev.dataTransfer.effectAllowed = 'copy';
            }}
            onClick={() => onPick?.(m, count)}
            title={onPick ? 'Click, then click a square, or drag it onto the map' : undefined}
            className={`w-full flex items-center gap-3 px-4 py-2 text-left border-t border-rule hover:bg-ink-2 ${onPick ? 'cursor-grab' : ''} ${armed === m.id ? 'bg-ink-2' : ''}`}
            style={armed === m.id ? { boxShadow: 'inset 2px 0 0 var(--gilt)' } : undefined}
          >
            <span className="t-portrait t-portrait--sm tier-ember">
              {m.imageUrl ? <img src={m.imageUrl} alt="" draggable={false} className="h-full w-full object-cover" /> : m.name.slice(0, 2).toUpperCase()}
            </span>
            <span className="flex flex-col min-w-0 flex-1">
              <span className="font-semibold truncate">{m.name}</span>
              <span className="t-small text-[12px] truncate">{[m.size, m.type, m.environments.slice(0, 2).join(', ')].filter(Boolean).join(' · ')}</span>
            </span>
            <span className="flex flex-col items-end shrink-0">
              <span className="t-num text-[14px]">CR {m.cr ?? '?'}</span>
              {m.xp != null && <span className="t-small text-[11px]">{m.xp.toLocaleString()} XP</span>}
            </span>
          </button>
        ))}
        {all && shown.length > 200 && <p className="t-small m-0 px-4 py-3">Showing the first 200. Narrow the search to see the rest.</p>}
      </div>
    </div>
  );
}
