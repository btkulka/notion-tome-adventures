import React, { useMemo, useState } from 'react';
import { charactersApi, initials, type Character } from '@/features/characters/api';
import { tacticalOf } from '@/features/maps/battle/tactical';
import { startingTokens, tokenCells } from '@/features/maps/battle/tokens';
import type { MapDoc, MapObject, PropObject, TokenObject } from '@/features/maps/types';

/**
 * The table's side panel on a battle map: who stands on it, by side, and what
 * the DM can do with each (show, hide, take off), the party and new foes to
 * put on it, and the layers drawn over the squares.
 */
export function BattlePanel({
  campaignId,
  doc,
  objects,
  selectedId,
  onSelect,
  onSave,
  onRemove,
  show,
  onShow,
  parentName,
  onBack,
  visible,
  onForget,
  onBrowse,
}: {
  campaignId: string;
  doc: MapDoc;
  objects: MapObject[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Saves tokens, new or changed. */
  onSave: (tokens: (Partial<TokenObject> & Pick<TokenObject, 'type'>)[]) => Promise<unknown>;
  onRemove: (token: TokenObject) => Promise<unknown>;
  show: { cover: boolean; zones: boolean };
  onShow: (patch: Partial<{ cover: boolean; zones: boolean }>) => void;
  parentName: string | null;
  onBack: (() => void) | null;
  /** Squares the party sees now (null: no hero on the map). */
  visible: Uint8Array | null;
  /** Clears what the party has explored. */
  onForget: () => void;
  /** Opens the entity browser over the map. */
  onBrowse: () => void;
}) {
  const tokens = useMemo(() => objects.filter((o): o is TokenObject => o.type === 'token'), [objects]);
  const party = tokens.filter((t) => t.data.side !== 'foe');
  const foes = tokens.filter((t) => t.data.side === 'foe');
  const inSight = (t: TokenObject) => !!visible && tokenCells(doc.terrain, t).some((c) => visible[c]);
  const spotted = foes.filter((t) => t.hidden && inSight(t));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const tactical = () => tacticalOf(doc.terrain, objects.filter((o): o is PropObject => o.type === 'prop').map((p) => ({ x: p.x, y: p.y, model: p.data.model, scale: p.data.scale, rot: p.rot })));
  const zones = doc.settings.battle?.zones ?? { party: [], foes: [] };

  const run = async (key: string, work: () => Promise<unknown>) => {
    setBusy(key);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That didn’t save');
    } finally {
      setBusy(null);
    }
  };

  const addParty = () =>
    run('party', async () => {
      const heroes: Character[] = (await charactersApi.list(campaignId)).filter((c) => c.active && !party.some((t) => t.data.characterId === c.id));
      if (!heroes.length) throw new Error('Everyone in the party is already on the map');
      await onSave(startingTokens(tactical(), zones, heroes, [], objects));
    });

  const row = (t: TokenObject) => (
    <div key={t.id} className={`flex items-center gap-3 py-2 border-t border-rule ${t.id === selectedId ? 'bg-ink-2' : ''}`}>
      <button type="button" className="flex items-center gap-3 flex-1 min-w-0 text-left" onClick={() => onSelect(t.id === selectedId ? null : t.id)}>
        <span className={`t-portrait t-portrait--sm tier-${t.data.side === 'foe' ? 'ember' : 'azure'}`} style={{ opacity: t.hidden ? 0.5 : 1, borderStyle: t.hidden ? 'dashed' : 'solid' }}>
          {t.data.imageUrl ? <img src={t.data.imageUrl} alt="" className="h-full w-full object-cover" /> : initials(t.data.name)}
        </span>
        <span className="flex flex-col min-w-0">
          <span className="font-semibold truncate">{t.data.name}</span>
          <span className="t-small text-[12px]">{t.hidden ? (inSight(t) ? 'Hidden · the party could see it' : 'Hidden from players') : t.data.side === 'foe' && visible && !inSight(t) ? 'Out of the party’s sight' : 'On the map'}{(t.data.cells ?? 1) > 1 ? ` · ${t.data.size}` : ''}</span>
        </span>
      </button>
      <button type="button" className="t-btn t-btn--quiet h-8 px-2 text-[13px]" disabled={busy !== null} onClick={() => run(t.id, () => onSave([{ ...t, hidden: !t.hidden }]))}>
        {t.hidden ? 'Show' : 'Hide'}
      </button>
      <button type="button" aria-label={`Take ${t.data.name} off the map`} className="t-btn t-btn--quiet t-btn--icon h-8 w-8" disabled={busy !== null} onClick={() => run(t.id, () => onRemove(t))}>×</button>
    </div>
  );

  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="t-h2">Battle</h2>
          <span className="t-small">{doc.width * doc.scale} × {doc.height * doc.scale} ft · drag a token to move it</span>
        </div>
        {onBack && <button type="button" className="t-btn t-btn--quiet h-9" onClick={onBack}>Back to {parentName ?? 'the region'}</button>}
      </div>

      <section className="flex flex-col">
        <div className="flex items-center justify-between pb-2">
          <span className="t-label">The party</span>
          <button type="button" className="t-btn t-btn--quiet h-8 text-[13px]" disabled={busy !== null} onClick={addParty}>{busy === 'party' ? 'Placing…' : 'Add the party'}</button>
        </div>
        {party.length ? party.map(row) : <p className="t-small m-0 py-2 border-t border-rule">No heroes on the map yet.</p>}
      </section>

      <section className="flex flex-col">
        <div className="flex items-center justify-between pb-2">
          <span className="t-label">Foes</span>
          {spotted.length > 0 ? (
            <button type="button" className="t-btn t-btn--primary h-8 text-[13px]" disabled={busy !== null} onClick={() => run('spotted', () => onSave(spotted.map((t) => ({ ...t, hidden: false }))))}>
              Show the {spotted.length} in sight
            </button>
          ) : foes.some((t) => t.hidden) && (
            <button type="button" className="t-btn t-btn--quiet h-8 text-[13px]" disabled={busy !== null} onClick={() => run('reveal', () => onSave(foes.filter((t) => t.hidden).map((t) => ({ ...t, hidden: false }))))}>
              Show them all
            </button>
          )}
        </div>
        {foes.length ? foes.map(row) : <p className="t-small m-0 py-2 border-t border-rule">No foes on the map yet.</p>}
        <div className="flex flex-col gap-2 pt-3">
          <button type="button" className="t-btn self-start" onClick={onBrowse}>Browse monsters and props</button>
          <span className="t-small text-[12px]">Pick one, then click a square, or drag it onto the map. New foes start hidden.</span>
        </div>
      </section>

      <section className="flex flex-col">
        <span className="t-label pb-2">On the squares</span>
        <label className="flex items-center justify-between gap-3 min-h-[40px] border-t border-rule">
          <span>Cover and rough ground</span>
          <input type="checkbox" checked={show.cover} onChange={(e) => onShow({ cover: e.target.checked })} className="h-[17px] w-[17px] accent-[#C4A35A]" />
        </label>
        <label className="flex items-center justify-between gap-3 min-h-[40px] border-y border-rule">
          <span>Starting ground</span>
          <input type="checkbox" checked={show.zones} onChange={(e) => onShow({ zones: e.target.checked })} className="h-[17px] w-[17px] accent-[#C4A35A]" />
        </label>
        <span className="t-small text-[12px] pt-2">Only you see these. The players see what their heroes can: by day as far as nothing blocks, at night as far as darkvision or a light reaches.</span>
        <button type="button" className="t-btn t-btn--quiet self-start h-9 px-0" onClick={onForget}>Forget what the party has explored</button>
      </section>

      {error && <p role="alert" className="m-0 text-blood-text">{error}</p>}
    </>
  );
}
