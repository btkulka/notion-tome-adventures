import React, { useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { charactersApi } from '@/features/characters/api';
import { mapsApi } from './api';
import { tacticalOf } from './battle/tactical';
import { startingTokens, type FoeLike } from './battle/tokens';
import { BattlePreview } from './BattlePreview';
import { BATTLE_SIZES, FEET_PER_CELL } from './constants';
import { BATTLE_BIOMES, BATTLE_LAYOUTS, battleName, DEFAULT_BATTLE_PARAMS, generateBattlemap } from './gen/battlemap';
import { randomSeed } from '@btkulka/map-engine/core';
import { BIOMES } from './terrain/biomes';
import type { BattleGenParams, BattleLayout, BattleSize, PropObject, TokenObject } from './types';
import { DRESSER, recordDressing, runDresser } from './dress/run';
import './maps.css';

/** Where a new battle map hangs: under a region, at one of its pins. */
export interface BattleSite {
  parentMapId: string;
  parentPinId: string | null;
}

export function BattleDialog({
  open,
  onOpenChange,
  campaignId,
  site,
  start,
  foes = [],
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  campaignId: string;
  site?: BattleSite;
  /** What the place it is made for suggests; the DM can change any of it. */
  start?: Partial<Omit<BattleGenParams, 'seed'>>;
  /** The foes the fight is with: each gets a token in the foes' ground, hidden until the DM shows it. */
  foes?: FoeLike[];
  onCreated: (mapId: string) => void;
}) {
  const [name, setName] = useState('');
  const [params, setParams] = useState<BattleGenParams>(() => ({ ...DEFAULT_BATTLE_PARAMS, ...start, seed: randomSeed() }));
  const [saving, setSaving] = useState(false);
  const [withParty, setWithParty] = useState(true);
  // Haiku dresses the new map before it opens (dress/run.ts); remembered between maps.
  const [dress, setDress] = useState(() => localStorage.getItem('tome.dressNewMaps') !== '0');
  const [dressing, setDressing] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const battle = useMemo(() => generateBattlemap(params), [params]);
  const suggested = useMemo(() => battleName(params), [params]);
  const set = <K extends keyof BattleGenParams>(key: K, value: BattleGenParams[K]) => setParams((p) => ({ ...p, [key]: value }));

  const create = async () => {
    setSaving(true);
    setError(null);
    try {
      const heroes = withParty ? (await charactersApi.list(campaignId)).filter((c) => c.active) : [];
      const tokens = startingTokens(tacticalOf(battle.terrain, battle.props), battle.zones, heroes, foes);
      const mapId = await mapsApi.createBattlemap(campaignId, name.trim() || suggested, params, battle, site, tokens);
      if (dress) {
        setDressing('Dressing…');
        try {
          const objects = await mapsApi.objects(mapId);
          const result = await runDresser(
            {
              mapId, terrain: battle.terrain, zones: battle.zones, biome: params.biome, layout: params.layout, density: params.density, seed: params.seed,
              props: objects.filter((o): o is PropObject => o.type === 'prop'), tokens: objects.filter((o): o is TokenObject => o.type === 'token'),
            },
            (n, total, scene) => setDressing(`Dressing ${scene} (${Math.min(n + 1, total)} of ${total})…`)
          );
          if (result.objects.length) {
            const saved = await mapsApi.saveObjects(mapId, result.objects);
            await recordDressing(mapId, 'generate', params, result, saved, []);
          }
        } catch {
          // The map is made either way; it can be dressed from the editor.
        }
      }
      onCreated(mapId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the map');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl t-frame t-tapestry border-0">
        <DialogHeader>
          <DialogTitle className="t-h1">Generate a battle map</DialogTitle>
          <DialogDescription className="t-body">The ground for one fight, five feet a square. The same seed always makes the same field.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-8 md:grid-cols-[minmax(0,1fr)_340px]">
          <div className="flex flex-col gap-3">
            <BattlePreview battle={battle} className="w-full aspect-square border border-rule" />
            <span className="t-small">
              {params.size * FEET_PER_CELL} ft across · {battle.props.length} trees, rocks and growth
            </span>
          </div>
          <div className="flex flex-col gap-5">
            <div className="t-field">
              <label htmlFor="battle-name" className="t-label">Name</label>
              <input id="battle-name" className="t-input" value={name} placeholder={suggested} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 items-end">
              <div className="t-field">
                <label htmlFor="battle-seed" className="t-label">Seed</label>
                <input id="battle-seed" className="t-input" inputMode="numeric" value={params.seed} onChange={(e) => set('seed', Number(e.target.value.replace(/\D/g, '')) || 0)} />
              </div>
              <button type="button" className="t-btn" onClick={() => set('seed', randomSeed())}>Reroll</button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="t-field">
                <label htmlFor="battle-layout" className="t-label">Ground</label>
                <select id="battle-layout" className="t-input" value={params.layout} onChange={(e) => set('layout', e.target.value as BattleLayout)}>
                  {BATTLE_LAYOUTS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}
                </select>
              </div>
              <div className="t-field">
                <label htmlFor="battle-size" className="t-label">Size, feet</label>
                <select id="battle-size" className="t-input" value={params.size} onChange={(e) => set('size', Number(e.target.value) as BattleSize)}>
                  {BATTLE_SIZES.map((s) => <option key={s} value={s}>{s * FEET_PER_CELL} × {s * FEET_PER_CELL}</option>)}
                </select>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="t-label" id="battle-biome">Biome</span>
              <div role="radiogroup" aria-labelledby="battle-biome" className="flex flex-wrap gap-1.5">
                {BATTLE_BIOMES.map((id) => {
                  const on = params.biome === id;
                  return (
                    <button key={id} type="button" role="radio" aria-checked={on} onClick={() => set('biome', id)} className={`t-chip h-8 ${on ? 't-chip--on' : 'text-bone-3 hover:text-bone'}`}>
                      <span aria-hidden="true" className="w-2.5 h-2.5" style={{ background: BIOMES[id].top, opacity: on ? 1 : 0.3 }} />
                      {BIOMES[id].name}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="t-label">Cover</span>
              <input type="range" className="t-range w-full" value={Math.round(params.density * 100)} min={0} max={100} step={1} onChange={(e) => set('density', Number(e.target.value) / 100)} aria-label="Cover" />
              <div className="flex justify-between t-small text-[12px]"><span>Bare</span><span>Thick</span></div>
            </div>
            <label className="flex items-center justify-between gap-3 min-h-[44px] border-t border-rule">
              <span className="flex flex-col">
                <span>Put the party on it</span>
                <span className="t-small text-[12px]">
                  {foes.length ? `And ${foes.map((f) => `${f.quantity}× ${f.name}`).join(', ')}, hidden until you show them` : 'Each hero in the party gets a token in their starting ground'}
                </span>
              </span>
              <input type="checkbox" checked={withParty} onChange={(e) => setWithParty(e.target.checked)} className="t-switch" />
            </label>
            <label className="flex items-center justify-between gap-3 min-h-[44px] border-t border-rule">
              <span className="flex flex-col">
                <span>Have {DRESSER} dress it</span>
                <span className="t-small text-[12px]">Camps, cover and ruins from the model library, scene by scene · a minute or two</span>
              </span>
              <input
                type="checkbox"
                checked={dress}
                onChange={(e) => {
                  setDress(e.target.checked);
                  localStorage.setItem('tome.dressNewMaps', e.target.checked ? '1' : '0');
                }}
                className="t-switch"
              />
            </label>
            {error && <span className="text-blood-text">{error}</span>}
            <button type="button" className={`t-btn t-btn--primary t-btn--lg ${dressing ? 't-busy' : ''}`} disabled={saving} onClick={create}>
              {dressing ?? (saving ? 'Creating…' : 'Create battle map')}
            </button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
