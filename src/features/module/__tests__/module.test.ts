import { describe, expect, it } from 'vitest';
import { battleStepCost, tacticalOf } from '../../maps/battle/tactical';
import type { FoeLike, NewToken } from '../../maps/battle/tokens';
import { aStar } from '../../maps/gen/pathfind';
import { isWater } from '../../maps/terrain/biomes';
import { decodeTerrain } from '../../maps/terrain/codec';
import { scriptErrors } from '../../storyboard/story';
import { buildEncounter, buildRegion, buildSite, buildStoryboard, journalRows, seedOf, type NewObject } from '../build';
import { checkOutline, describeOutline, foesOf, type FoeDraft } from '../outline';

import { RAW } from './sample.mjs';

/** The tokens among a map's objects (NewObject's data isn't narrowed by its type). */
const tokensOf = (objects: NewObject[]) => objects.filter((o) => o.type === 'token') as unknown as NewToken[];

const lookup = (foe: FoeDraft): FoeLike => ({ id: foe.bestiary ? 'known' : null, name: foe.name, quantity: foe.quantity, imageUrl: null, size: foe.name.startsWith('Ogre') ? 'Large' : 'Medium' });

describe('checkOutline', () => {
  it('takes a whole module without complaint', () => {
    const { outline, problems } = checkOutline(RAW);
    expect(problems).toEqual([]);
    expect(outline.module.slug).toBe('the-drowned-chapel');
    expect(outline.journal.map((j) => j.key)).toEqual(['sister-orla', 'the-chapel', 'the-bellringers']);
    expect(outline.sites[0].links).toEqual([{ from: '1', to: '2', width: 1 }, { from: '2', to: '3', width: 1 }]);
    expect(foesOf(outline)).toEqual(['Bandit', 'Ogre Zombie', 'Skeleton']);
    expect(describeOutline(outline)).toContain('The Crypt: 3 rooms, 2 links, 5 creatures');
  });

  it('says what is wrong rather than throwing', () => {
    const { problems } = checkOutline({
      module: {},
      journal: [{ name: 'A', type: 'Monster' }, { name: 'A', type: 'NPC', related: ['nobody'] }],
      region: { places: [{ name: 'X', pinType: 'village' }], biomes: ['lava'] },
      sites: [{ name: 'S', place: 'nowhere', rooms: [{ id: '1', size: [2, 2] }, { id: '1', size: [2, 2] }], links: [['1', '9']] }],
      encounters: [{ name: 'E', biome: 'ocean' }],
      storyboards: [{ title: 'T', stages: [{ name: 'One', script: '{Alarm +1}\n-> nowhere' }] }],
    });
    const has = (part: string) => expect(problems.some((p) => p.includes(part)), `${part}\n${problems.join('\n')}`).toBe(true);
    has('module.title');
    has('type is one of');
    has('used twice');
    has('needs at');
    has('"lava" is not a land biome');
    has('listed twice');
    has("isn't a room");
    has('place "nowhere"');
    has('"ocean" is not a land biome');
    has('no widget called "Alarm"');
    has('There is no label');
    expect(checkOutline(null).problems.length).toBeGreaterThan(0);
  });
});

describe('the build', () => {
  const { outline } = checkOutline(RAW);
  const slug = outline.module.slug;

  it('writes the journal with the module first and long notes whole', () => {
    const rows = journalRows(outline);
    expect(rows[0]).toMatchObject({ key: 'module', type: 'Document', name: 'The Drowned Chapel' });
    expect(rows.find((r) => r.key === 'sister-orla')!.notes).toContain('p. 4');
    expect(rows.find((r) => r.key === 'the-chapel')!.notes.length).toBeGreaterThan(5000);
    expect(rows.find(r => r.key === 'the-chapel')?.playerText).toBe('A bell rings.');
    expect(rows.every((r) => r.hidden)).toBe(true);
  });

  it('pins every place on dry ground and joins them by road, the same each time', () => {
    let n = 0;
    const region = buildRegion(outline.region!, slug, () => `pin-${++n}`, { 'the-chapel': 'entry-id' });
    const again = buildRegion(outline.region!, slug, () => 'x');
    expect(region.map.terrain).toEqual(again.map.terrain);
    expect(region.map.width).toBe(80);
    expect(region.map.scale).toBeCloseTo(0.25);
    const terrain = decodeTerrain(region.map.terrain, region.map.width, region.map.height);
    expect(Object.keys(region.pins)).toEqual(['hollin', 'chapel', 'ford']);
    for (const pin of Object.values(region.pins)) expect(isWater(terrain.biomes[pin.y * terrain.width + pin.x])).toBe(false);
    const pins = region.map.objects.filter((o) => o.type === 'pin');
    expect(pins[1].data).toMatchObject({ journalEntryId: 'entry-id' });
    expect(pins[0].data).toMatchObject({ journalEntryId: null });
    expect(pins.map((p) => p.id)).toEqual(['pin-1', 'pin-2', 'pin-3']);
    expect(pins.every((p) => p.hidden)).toBe(true);
    expect(region.map.objects.some((o) => o.type === 'path' && (o.data as { kind?: string }).kind === 'road')).toBe(true);
  });

  it('cuts a dungeon whose rooms can all be walked to, with each room\'s creatures inside it', () => {
    const site = buildSite(outline.sites[0], slug, lookup);
    const { dungeon, map } = site;
    // 10 ft squares: the 4 × 6 nave is 8 × 12 cells.
    expect(dungeon.rooms.find((r) => r.id === '2')).toMatchObject({ w: 8, h: 12 });
    expect(map.kind).toBe('local');
    expect(map.settings.battle!.zones.party.length).toBeGreaterThan(0);
    expect(site.placed).toBe(site.wanted);
    const tokens = tokensOf(map.objects);
    expect(tokens.map((t) => t.data.name).sort()).toEqual(['Ogre Zombie', 'Skeletons 1', 'Skeletons 2', 'Skeletons 3', 'Skeletons 4']);
    expect(tokens.every((t) => t.hidden)).toBe(true);
    const cellsOf = (id: string) => new Set(dungeon.rooms.find((r) => r.id === id)!.cells);
    for (const t of tokens) expect(cellsOf(t.data.name.startsWith('Ogre') ? '3' : '2').has(t.y * map.width + t.x)).toBe(true);
    const ogre = tokens.find((t) => t.data.name === 'Ogre Zombie')!;
    expect(ogre.data).toMatchObject({ cells: 2, notionCreatureId: null });

    const t = tacticalOf(dungeon.terrain, dungeon.props);
    const from = dungeon.rooms[0].cells[0];
    for (const room of dungeon.rooms.slice(1)) {
      const to = room.cells[0];
      const route = aStar({ width: map.width, height: map.height, start: [from % map.width, Math.floor(from / map.width)], goal: [to % map.width, Math.floor(to / map.width)], stepCost: battleStepCost(t), minStepCost: 1 });
      expect(route, `a way from room 1 to room ${room.id}`).toBeTruthy();
    }
  });

  it('lays an outdoor fight with the foes in their ground', () => {
    const fight = buildEncounter(outline.encounters[0], slug, lookup);
    expect(fight.map).toMatchObject({ kind: 'local', width: 24, height: 24, scale: 5 });
    expect(fight.placed).toBe(5);
    expect(tokensOf(fight.map.objects).map((o) => o.data.name)).toContain('Bandit 5');
  });

  it('makes a board whose scripts find their widgets', () => {
    const doc = buildStoryboard(outline.storyboards[0]);
    expect(doc.stages).toHaveLength(1);
    expect(doc.cast.map((c) => c.name)).toEqual(['Sister Orla']);
    expect(scriptErrors(doc.stages[0], doc)).toEqual([]);
    expect(doc.nodes.find((n) => n.kind === 'stage')!.data.stageId).toBe(doc.stages[0].id);
    expect(doc.nodes.find((n) => n.data.title === 'The Rope')!.hidden).toBe(true);
    expect(doc.nodes.some((n) => n.kind === 'note' && String(n.data.text).includes('Gaunt'))).toBe(true);
  });

  it('seeds from words', () => {
    expect(seedOf('a', 'b')).toBe(seedOf('a', 'b'));
    expect(seedOf('a', 'b')).not.toBe(seedOf('ab'));
  });
});
