import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { HeightMode } from '../editing';
import { BIOMES, type BiomeId } from '../terrain/biomes';
import type { PinType } from '../types';
import { PALETTE, type PaveMode } from '../battle/editing';
import { MAX_BRUSH, PAINTABLE, PIN_DRAG_TYPE, PIN_TYPES, type PathMode, type Tool } from './tools';

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; title?: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="t-seg t-seg--slide" style={{ '--n': options.length, '--at': Math.max(0, options.findIndex((o) => o.value === value)) } as CSSProperties}>
      {options.map((o) => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} title={o.title} className="px-3 h-[34px]" onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const Rule = () => <span className="w-px h-6 bg-rule" />;
const Hint = ({ children }: { children: ReactNode }) => <span className="t-small text-[13px]">{children}</span>;
const Title = ({ children }: { children: ReactNode }) => <span className="t-label" style={{ color: 'var(--gilt)' }}>{children}</span>;

export interface ToolOptionsProps {
  tool: Tool;
  brush: number;
  setBrush: (n: number) => void;
  heightMode: HeightMode;
  setHeightMode: (m: HeightMode) => void;
  paintBiome: BiomeId;
  setPaintBiome: (b: BiomeId) => void;
  fogMode: 'reveal' | 'hide';
  setFogMode: (m: 'reveal' | 'hide') => void;
  pathMode: PathMode;
  setPathMode: (m: PathMode) => void;
  draftLength: number;
  onFinish: () => void;
  onCancel: () => void;
  onUndoLeg: () => void;
  pinType: PinType;
  setPinType: (t: PinType) => void;
  measured: string | null;
  hasParty: boolean;
  propGroup?: string;
  setPropGroup?: (g: string) => void;
  propMode?: PropMode;
  setPropMode?: (m: PropMode) => void;
  /** The prop being moved, once picked up. */
  carrying?: string | null;
  paveMode?: PaveMode;
  setPaveMode?: (m: PaveMode) => void;
  /** Opens the entity browser to pick a prop. */
  onBrowse?: () => void;
  /** Runs the scene dresser (dress/); `dressing` is its progress line while it works. */
  onDress?: () => void;
  /** Sends a request in the DM's words to Haiku, which changes the map to suit. */
  onAsk?: (request: string) => void;
  dressing?: string | null;
  /** The last dressing, to rate (dress_runs: the training record). */
  lastDressing?: { id: string; label: string; rating?: 1 | -1 } | null;
  onRate?: (rating: 1 | -1, comment: string) => void;
}

export type PropMode = 'place' | 'move' | 'turn' | 'remove' | 'doors';

/** The bar across the top of the map with the current tool's settings. */
export function ToolOptions(p: ToolOptionsProps) {
  const brush = (
    <>
      <Rule />
      <label htmlFor="brush-size" className="t-small">Size</label>
      <input id="brush-size" type="range" min={1} max={MAX_BRUSH} value={p.brush} onChange={(e) => p.setBrush(Number(e.target.value))} className="t-range w-[96px]" />
      <span className="t-num w-4 text-center">{p.brush}</span>
    </>
  );

  let body: ReactNode = null;
  if (p.tool === 'select') {
    body = (
      <>
        <Title>Select</Title>
        <Hint>Click a place, road, river or region to inspect it · drag labels to move them · drag the ground to pan</Hint>
      </>
    );
  } else if (p.tool === 'height') {
    body = (
      <>
        <Title>Ground</Title>
        <Seg
          label="Height brush"
          value={p.heightMode}
          onChange={p.setHeightMode}
          options={[
            { value: 'raise', label: 'Raise' },
            { value: 'lower', label: 'Lower' },
            { value: 'smooth', label: 'Smooth' },
            { value: 'flatten', label: 'Flatten', title: 'Level everything to the height where the stroke began' },
          ]}
        />
        {brush}
        <Hint>Shift inverts · one-step rises become slopes</Hint>
      </>
    );
  } else if (p.tool === 'biome') {
    body = (
      <>
        <Title>Biome</Title>
        <div className="flex gap-1" role="radiogroup" aria-label="Biome to paint">
          {PAINTABLE.map((b) => (
            <button
              key={b}
              type="button"
              role="radio"
              aria-label={BIOMES[b].name}
              title={BIOMES[b].name}
              aria-checked={p.paintBiome === b}
              onClick={() => p.setPaintBiome(b)}
              className="t-swatch"
              style={{ background: BIOMES[b].top }}
            />
          ))}
        </div>
        <span className="font-semibold text-[14px] w-[84px]">{BIOMES[p.paintBiome].name}</span>
        {brush}
        <Hint>Alt-click the map to pick up its biome</Hint>
      </>
    );
  } else if (p.tool === 'fog') {
    body = (
      <>
        <Title>Fog</Title>
        <Seg label="Fog brush" value={p.fogMode} onChange={p.setFogMode} options={[{ value: 'reveal', label: 'Reveal' }, { value: 'hide', label: 'Hide' }]} />
        {brush}
        <Hint>Shift inverts</Hint>
      </>
    );
  } else if (p.tool === 'road' || p.tool === 'river') {
    const road = p.tool === 'road';
    body = (
      <>
        <Title>{road ? 'Road' : 'River'}</Title>
        <Seg
          label={road ? 'Road tool' : 'River tool'}
          value={p.pathMode}
          onChange={p.setPathMode}
          options={[
            { value: 'auto', label: road ? 'Route' : 'Flow', title: road ? 'Click waypoints; the road finds its way between them' : 'Click a spring; the river runs downhill to water' },
            { value: 'draw', label: 'Draw', title: 'Drag or click to lay it tile by tile' },
            { value: 'erase', label: 'Erase', title: `Brush over a ${p.tool} to cut it` },
          ]}
        />
        {p.pathMode === 'erase' && brush}
        {p.pathMode !== 'erase' && p.draftLength === 0 && (
          <Hint>{road ? (p.pathMode === 'auto' ? 'Click where the road starts' : 'Drag or click to lay the road') : p.pathMode === 'auto' ? 'Hover to preview, click a spring to run it' : 'Drag or click to lay the river'}</Hint>
        )}
        {p.draftLength > 0 && (
          <>
            <Hint>{p.draftLength === 1 ? '1 tile' : `${p.draftLength} tiles`} · Enter finishes</Hint>
            <button type="button" className="t-btn h-[34px]" disabled={p.draftLength < 2} onClick={p.onFinish}>Finish</button>
            <button type="button" className="t-btn t-btn--quiet h-[34px] px-2" onClick={p.onUndoLeg}>Back</button>
            <button type="button" className="t-btn t-btn--quiet h-[34px] px-2" onClick={p.onCancel}>Cancel</button>
          </>
        )}
      </>
    );
  } else if (p.tool === 'pin') {
    body = (
      <>
        <Title>Place</Title>
        <div className="flex flex-wrap gap-1 max-w-[560px]" role="radiogroup" aria-label="Kind of place">
          {PIN_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={p.pinType === t}
              draggable
              title={`${titleCase(t)} · click the map, or drag this onto it`}
              onDragStart={(e) => {
                e.dataTransfer.setData(PIN_DRAG_TYPE, t);
                e.dataTransfer.effectAllowed = 'copy';
                p.setPinType(t);
              }}
              onClick={() => p.setPinType(t)}
              className="t-chip t-chip--drag"
            >
              <i className="t-diamond" style={{ width: 6, height: 6 }} />
              {titleCase(t)}
            </button>
          ))}
        </div>
        <Hint>New places start hidden</Hint>
      </>
    );
  } else if (p.tool === 'party') {
    body = <Hint>{p.hasParty ? 'Click a tile, or drag the banner, to move the company' : 'Click a tile to place the company on this map'}</Hint>;
  } else if (p.tool === 'prop' && p.setPropMode && p.setPropGroup) {
    body = (
      <>
        <Title>Props</Title>
        <Seg
          label="Prop tool"
          value={p.propMode ?? 'place'}
          onChange={p.setPropMode}
          options={[
            { value: 'place', label: 'Place' },
            { value: 'move', label: 'Move' },
            { value: 'turn', label: 'Turn' },
            { value: 'remove', label: 'Remove' },
            { value: 'doors', label: 'Doors' },
          ]}
        />
        {(p.propMode ?? 'place') === 'place' && (
          <>
            <select className="t-input h-[34px] w-auto" value={p.propGroup} onChange={(e) => p.setPropGroup?.(e.target.value)} aria-label="What to place">
              {PALETTE.map((o) => <option key={o.group} value={o.group}>{o.label}</option>)}
              {p.propGroup?.startsWith('lib:') && <option value={p.propGroup}>Library model</option>}
            </select>
            {p.onBrowse && <button type="button" className="t-btn h-[34px]" onClick={p.onBrowse}>Browse</button>}
          </>
        )}
        <Hint>
          {(p.propMode ?? 'place') === 'place'
            ? 'Click a square to set one there'
            : p.propMode === 'move'
              ? p.carrying ? `Click where the ${p.carrying} goes · Esc to drop it` : 'Click a prop to pick it up'
              : p.propMode === 'turn'
                ? 'Click a prop to turn it · Shift-click to grow it, Alt-click to shrink it'
                : p.propMode === 'doors'
                  ? 'Click a square beside a door to open or shut it'
                  : 'Click a square to clear what stands there'}
        </Hint>
      </>
    );
  } else if (p.tool === 'pave' && p.setPaveMode) {
    body = (
      <>
        <Title>Pave</Title>
        <Seg
          label="Paving"
          value={p.paveMode ?? 'track'}
          onChange={p.setPaveMode}
          options={[
            { value: 'track', label: 'Track' },
            { value: 'cobble', label: 'Cobbles' },
            { value: 'clear', label: 'Clear' },
          ]}
        />
        {brush}
        <Hint>Shift clears</Hint>
      </>
    );
  } else if (p.tool === 'marmadas') {
    body = (
      <>
        <Title>Marmadas</Title>
        {p.onAsk && <AskHaiku onAsk={p.onAsk} busy={!!p.dressing} />}
        {p.onDress && (
          <button type="button" className={`t-btn t-btn--primary h-[34px] px-5 text-[11.5px] ${p.dressing ? 't-busy' : ''}`} disabled={!!p.dressing} onClick={p.onDress} title="Walks the map scene by scene and places library props: camps, cover, ruins. One Undo takes it all back.">
            {p.dressing && !p.dressing.startsWith('Marmadas is') ? p.dressing : 'Dress the whole map'}
          </button>
        )}
        {p.lastDressing && p.onRate && <RateDressing key={p.lastDressing.id} label={p.lastDressing.label} rated={p.lastDressing.rating} onRate={p.onRate} />}
        <Hint>{p.dressing?.startsWith('Marmadas is') ? p.dressing : 'Ask for a change in your own words, or dress the whole map · rate what he does so he learns'}</Hint>
      </>
    );
  } else if (p.tool === 'measure') {
    body = (
      <>
        <Title>Measure</Title>
        <Hint>{p.measured ?? 'Click two tiles to measure the way between them, roads included'}</Hint>
      </>
    );
  }
  if (!body) return null;
  return <div className="t-regal t-toolbar absolute top-4 left-1/2 -translate-x-1/2 z-10 flex flex-wrap items-center justify-center gap-3 px-3.5 py-2 max-w-[calc(100%-32px)]">{body}</div>;
}

/** Thumbs up or down on Marmadas's last change, with a word on why: his training record. */
function RateDressing({ label, rated, onRate }: { label: string; rated?: 1 | -1; onRate: (rating: 1 | -1, comment: string) => void }) {
  const [comment, setComment] = useState('');
  const [sent, setSent] = useState<1 | -1 | undefined>(rated);
  const rate = (r: 1 | -1) => {
    setSent(r);
    onRate(r, comment.trim());
  };
  return (
    <span className="flex items-center gap-1.5" title={label}>
      <span className="t-small text-[12px] max-w-[160px] truncate">{label}</span>
      <input className="t-input h-[30px] w-[170px]" placeholder="Why? (optional)" value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => e.stopPropagation()} aria-label="What you thought of it" />
      <button type="button" className={`t-btn h-[30px] px-2.5 ${sent === 1 ? 't-btn--primary' : ''}`} aria-label="Good" onClick={() => rate(1)}>▲</button>
      <button type="button" className={`t-btn h-[30px] px-2.5 ${sent === -1 ? 't-btn--primary' : ''}`} aria-label="Not good" onClick={() => rate(-1)}>▼</button>
    </span>
  );
}

/** A line to ask Marmadas for a change in your own words: "a ruined shrine on the hill", "clear the trees by the ford". */
function AskHaiku({ onAsk, busy }: { onAsk: (request: string) => void; busy: boolean }) {
  const [text, setText] = useState('');
  const send = () => {
    const request = text.trim();
    if (!request || busy) return;
    onAsk(request);
    setText('');
  };
  return (
    <form
      className={`t-ask h-[34px] w-[330px] ${busy ? 't-busy' : ''}`}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <i aria-hidden="true">
        <svg width="12" height="12" viewBox="0 0 14 14" fill="currentColor"><path d="M7 0 8.6 5.4 14 7 8.6 8.6 7 14 5.4 8.6 0 7 5.4 5.4Z" /></svg>
      </i>
      <input
        placeholder="Ask Marmadas: a ruined shrine by the road…"
        value={text}
        disabled={busy}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
        aria-label="Ask Marmadas to change the map"
      />
      <button type="submit" disabled={busy || !text.trim()}>Ask</button>
    </form>
  );
}
