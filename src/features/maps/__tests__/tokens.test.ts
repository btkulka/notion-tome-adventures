import { describe, expect, it } from 'vitest';
import { tacticalOf } from '../battle/tactical';
import { canMoveToken, fits, sizeCells, startingTokens, takenBy, tokenCells } from '../battle/tokens';
import { DEFAULT_BATTLE_PARAMS, generateBattlemap } from '../gen/battlemap';
import { Biome } from '../terrain/biomes';
import type { MapObject } from '../types';

const field = () => generateBattlemap({ ...DEFAULT_BATTLE_PARAMS, seed: 5150, biome: Biome.Forest, layout: 'clearing', size: 32 });

describe('battle tokens', () => {
  it('sizes creatures in squares', () => {
    expect([sizeCells('Tiny'), sizeCells('Medium'), sizeCells('Large'), sizeCells('Huge'), sizeCells('Gargantuan'), sizeCells(null)]).toEqual([1, 1, 2, 3, 4, 1]);
  });

  it('starts the party and the foes in their own ground, on open squares, never on each other', () => {
    const { terrain, props, zones } = field();
    const t = tacticalOf(terrain, props);
    const heroes = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, name: `Hero ${id}`, portraitUrl: null }));
    const foes = [
      { id: 'ogre', name: 'Ogre', quantity: 2, imageUrl: null, size: 'Large' },
      { id: 'gob', name: 'Goblin', quantity: 6, imageUrl: null, size: 'Small' },
    ];
    const tokens = startingTokens(t, zones, heroes, foes);
    expect(tokens.length).toBe(13);
    const seen = new Set<number>();
    for (const token of tokens) {
      for (const c of tokenCells(t, token)) {
        expect(t.blocked[c]).toBe(0);
        expect(seen.has(c)).toBe(false);
        seen.add(c);
      }
    }
    const party = new Set(zones.party);
    expect(tokens.filter((k) => k.data.side === 'party').every((k) => party.has(k.y * t.width + k.x))).toBe(true);
    expect(tokens.filter((k) => k.data.side === 'foe').every((k) => k.hidden)).toBe(true);
    expect(tokens.filter((k) => k.data.name.startsWith('Goblin')).map((k) => k.data.name)).toContain('Goblin 6');
  });

  it('knows what fits where', () => {
    const { terrain, props } = field();
    const t = tacticalOf(terrain, props);
    const objects: MapObject[] = [{ id: 'x', mapId: 'm', type: 'token', x: 3, y: 3, z: 0, rot: 0, hidden: false, data: { name: 'X', notionCreatureId: null, characterId: null, size: 'Large', cells: 2 } }];
    const taken = takenBy(t, objects);
    expect(taken.size).toBe(4);
    expect(fits(t, t.width - 1, 0, 2)).toBe(false);
    expect(takenBy(t, objects, 'x').size).toBe(0);
  });

  it('lets the DM move anyone and a player only their own hero', () => {
    const hero = { data: { name: 'A', notionCreatureId: null, characterId: 'c1', size: 'Medium' } };
    const foe = { data: { name: 'Ogre', notionCreatureId: 'ogre', characterId: null, size: 'Large' } };
    expect(canMoveToken('dm', null, foe)).toBe(true);
    expect(canMoveToken('player', 'c1', hero)).toBe(true);
    expect(canMoveToken('player', 'c2', hero)).toBe(false);
    expect(canMoveToken('player', 'c1', foe)).toBe(false);
    expect(canMoveToken('player', null, hero)).toBe(false);
  });
});
