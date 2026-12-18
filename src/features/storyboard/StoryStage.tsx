import React, { useEffect, useState } from 'react';
import type { Actor, StageView } from './story';

/** Letters a second as a line types itself out. */
const TYPE_RATE = 55;

function initials(name: string) {
  return name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
}

/** A line revealed letter by letter; a click (or a new line) shows the rest at once. */
function useTypewriter(text: string, key: string) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    setShown(0);
    if (!text) return;
    const start = performance.now();
    let frame = 0;
    const tick = () => {
      const n = Math.min(text.length, Math.floor(((performance.now() - start) / 1000) * TYPE_RATE));
      setShown(n);
      if (n < text.length) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [text, key]);
  return { visible: text.slice(0, shown), done: shown >= text.length, finish: () => setShown(text.length) };
}

function Portrait({ actor, slot, count }: { actor: Actor; slot: number; count: number }) {
  // Those nearer the middle stand behind and a little smaller, so a full side still reads.
  const depth = count - 1 - slot;
  return (
    <figure
      className="absolute bottom-0 m-0 flex flex-col items-center transition-[filter,transform] duration-300"
      style={{
        [actor.side]: `${2 + slot * 14}%`,
        zIndex: actor.speaking ? 10 : 5 - depth,
        height: `${78 - depth * 6}%`,
        filter: actor.speaking ? 'none' : 'brightness(0.45) saturate(0.7)',
        transform: `${actor.side === 'right' ? 'scaleX(-1)' : ''} translateY(${actor.speaking ? '0' : '2%'})`,
      }}
      aria-label={actor.name}
    >
      {actor.portrait ? (
        <img
          src={actor.portrait}
          alt=""
          draggable={false}
          className="h-full w-auto max-w-[40vw] object-contain object-bottom select-none drop-shadow-[0_18px_30px_rgba(0,0,0,0.8)]"
          // Generated portraits come on a dark ground, not cut out: fade their edges into the scene.
          style={{ maskImage: 'linear-gradient(to top, transparent 0%, #000 12%)', WebkitMaskImage: 'linear-gradient(to top, transparent 0%, #000 12%)' }}
        />
      ) : (
        <div className="h-[55%] aspect-[3/4] mt-auto flex items-center justify-center border border-rule bg-ink-2 font-display text-[clamp(20px,5vw,64px)] text-bone-2">
          <span style={{ transform: actor.side === 'right' ? 'scaleX(-1)' : undefined }}>{initials(actor.name)}</span>
        </div>
      )}
    </figure>
  );
}

export interface StageControls {
  /** Clicking the box once the line is out (the DM moving on). */
  onAdvance?: () => void;
  /** A player's vote on the choice on screen. */
  onVote?: (option: number) => void;
  /** The DM's call on the choice. */
  onChoose?: (option: number) => void;
  /** A player rolling for the check, with their bonus. */
  onRoll?: (mod: number) => void;
  /** The DM ruling the check. */
  onResolve?: (pass: boolean) => void;
  /** The viewer's own vote and roll, to mark them. */
  myVote?: number | null;
  rolled?: boolean;
}

/**
 * The dialogue screen: backdrop, portraits on either side with the speaker lit,
 * and the line, choice or check in a box along the bottom. Draws whatever
 * StageView it's given, so the players' screen, the DM's table, the editor's
 * preview and a board's stage widget all use it.
 */
export function StoryStage({
  view,
  title,
  className = '',
  compact = false,
  controls = {},
}: {
  view: StageView;
  title?: string;
  className?: string;
  /** A small preview: no typing, smaller type, no buttons. */
  compact?: boolean;
  controls?: StageControls;
}) {
  const text = view.line?.text ?? '';
  const typed = useTypewriter(compact ? '' : text, `${view.name}:${view.line?.speaker}:${text}`);
  const visible = compact ? text : typed.visible;
  const done = compact || typed.done;
  const left = view.actors.filter((a) => a.side === 'left');
  const right = view.actors.filter((a) => a.side === 'right');
  const [mod, setMod] = useState('0');
  const { onAdvance, onVote, onChoose, onRoll, onResolve, myVote = null, rolled = false } = controls;

  const onBox = () => {
    if (!done) typed.finish();
    else onAdvance?.();
  };

  const box = `absolute z-20 inset-x-[4%] bottom-[4%] min-h-[24%] text-left t-frame flex flex-col ${compact ? 'gap-1 p-2.5' : 'gap-2 p-4 sm:p-6'} bg-ink-1/90 backdrop-blur-sm`;

  return (
    <div className={`relative overflow-hidden bg-ink-0 select-none ${className}`}>
      {view.backdrop ? (
        <img src={view.backdrop} alt="" draggable={false} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0" style={{ backgroundImage: 'radial-gradient(ellipse at 50% 38%, #24202A, #0A0A0B 75%)' }} />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/30" />

      {title && !compact && <div className="absolute top-4 left-1/2 -translate-x-1/2 t-label text-bone-2 tracking-[0.2em] whitespace-nowrap">{title} · {view.name}</div>}

      <div className="absolute inset-x-0 top-0 bottom-[22%]">
        {left.map((a, i) => <Portrait key={a.id} actor={a} slot={i} count={left.length} />)}
        {right.map((a, i) => <Portrait key={a.id} actor={a} slot={i} count={right.length} />)}
      </div>

      {view.line && (
        <button type="button" onClick={onBox} disabled={compact || (!onAdvance && done)} className={`${box} cursor-default enabled:cursor-pointer`}>
          {view.line.speaker && <span className={`font-display text-gilt-hi tracking-wide ${compact ? 'text-[12px]' : 'text-[18px] sm:text-[20px]'}`}>{view.line.speaker}</span>}
          <span className={`font-text text-bone ${view.line.speaker ? '' : 'italic text-bone-2'} ${compact ? 'text-[12px] leading-snug line-clamp-3' : 'text-[17px] sm:text-[22px] leading-relaxed'}`}>
            {visible}
            {!done && <span className="opacity-0">{text.slice(visible.length)}</span>}
          </span>
          {done && onAdvance && !compact && <span className="absolute right-4 bottom-3 text-gilt animate-pulse" aria-hidden="true">▼</span>}
        </button>
      )}

      {view.choice && (
        <div className={box}>
          <span className={`font-display text-gilt-hi ${compact ? 'text-[12px]' : 'text-[18px]'}`}>{view.choice.prompt || 'What do you do?'}</span>
          <div className={`flex flex-col ${compact ? 'gap-0.5' : 'gap-1.5'}`}>
            {view.choice.options.map((o, i) => {
              const act = onChoose ?? onVote;
              return (
                <button
                  key={i}
                  type="button"
                  disabled={compact || !act}
                  onClick={() => act?.(i)}
                  className={`flex items-center justify-between gap-3 text-left border px-3 ${compact ? 'py-0.5 text-[11px]' : 'py-2 text-[16px] sm:text-[18px]'} ${myVote === i ? 'border-gilt text-gilt-hi bg-ink-3' : 'border-rule text-bone'} enabled:hover:border-gilt-deep enabled:hover:bg-ink-2`}
                >
                  <span><span className="text-gilt mr-2">{i + 1}.</span>{o.text}</span>
                  {o.voters.length > 0 && <span className="t-small text-[13px] whitespace-nowrap" title={o.voters.join(', ')}>{onChoose ? o.voters.join(', ') : `${o.voters.length} vote${o.voters.length === 1 ? '' : 's'}`}</span>}
                </button>
              );
            })}
          </div>
          {onChoose && !compact && <span className="t-small text-[12px]">Players vote on their screens; click the option the party takes.</span>}
        </div>
      )}

      {view.check && (
        <div className={box}>
          <span className={`font-display text-gilt-hi ${compact ? 'text-[12px]' : 'text-[20px]'}`}>{view.check.skill} check · DC {view.check.dc}</span>
          {view.check.rolls.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {view.check.rolls.map((r) => (
                <span key={r.userId} className={`t-chip ${r.total >= view.check!.dc ? 'text-tier-verdant' : 'text-blood-text'}`} title={`d20 ${r.d20} ${r.mod >= 0 ? '+' : '−'} ${Math.abs(r.mod)}`}>
                  {r.name}: {r.total}
                </span>
              ))}
            </div>
          )}
          {!compact && onRoll && !rolled && (
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 t-small">
                Your bonus
                <input className="t-input w-16 h-9" inputMode="numeric" value={mod} onChange={(e) => setMod(e.target.value)} />
              </label>
              <button type="button" className="t-btn t-btn--primary h-9" onClick={() => onRoll(Number(mod) || 0)}>Roll d20</button>
            </div>
          )}
          {!compact && onRoll && rolled && <span className="t-small">Rolled. The DM will call it.</span>}
          {!compact && onResolve && (
            <div className="flex gap-2">
              <button type="button" className="t-btn t-btn--primary h-9" onClick={() => onResolve(true)}>Success</button>
              <button type="button" className="t-btn h-9" onClick={() => onResolve(false)}>Failure</button>
            </div>
          )}
          {!compact && !onRoll && !onResolve && <span className="t-small">Waiting on the roll…</span>}
        </div>
      )}

      {view.ended && !compact && <div className="absolute inset-x-0 bottom-[8%] text-center t-label text-bone-3">End of scene</div>}
    </div>
  );
}
