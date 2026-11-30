import { describe, expect, it } from 'vitest';
import { buildRoad, contractWords, DIFFICULTIES, offerContracts, questDice, siteWords, STAGES, type Contract, type Danger, type RoadLength, type Site } from '../road';

const COUNTRIES = ['Coastal', 'Forest', 'Grassland', 'Hill', 'Swamp'];
const PATRONS = ['Knights of Holy Shielding', 'Armies of Iuz'];
const contract = (length: RoadLength, danger: Danger): Contract => ({ country: 'Swamp', length, danger, patron: null });
const step = (site: Site) => DIFFICULTIES.indexOf(site.difficulty!);

describe('offerContracts', () => {
  it('offers three contracts in three different countries when there are enough', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const offers = offerContracts(questDice(seed, 1), COUNTRIES, PATRONS);
      expect(offers).toHaveLength(3);
      expect(new Set(offers.map((o) => o.country)).size).toBe(3);
      for (const o of offers) expect(PATRONS).toContain(o.patron);
    }
  });

  it('offers the same board for the same quest', () => {
    expect(offerContracts(questDice(77, 1), COUNTRIES, PATRONS)).toEqual(offerContracts(questDice(77, 1), COUNTRIES, PATRONS));
    expect(offerContracts(questDice(77, 1), COUNTRIES, PATRONS)).not.toEqual(offerContracts(questDice(78, 1), COUNTRIES, PATRONS));
  });

  it('never offers two contracts alike, even with one country to offer', () => {
    for (let seed = 1; seed <= 50; seed++) {
      const offers = offerContracts(questDice(seed, 1), ['Swamp'], []);
      expect(new Set(offers.map(contractWords)).size).toBe(offers.length);
      expect(offers.every((o) => o.patron === null)).toBe(true);
    }
  });

  it('offers nothing when there is no country to set a contract in', () => {
    expect(offerContracts(questDice(1, 1), [], PATRONS)).toEqual([]);
  });
});

describe('buildRoad', () => {
  const roads = (['short', 'middling', 'long'] as RoadLength[]).flatMap((length) =>
    (['low', 'middling', 'high'] as Danger[]).flatMap((danger) => Array.from({ length: 40 }, (_, seed) => ({ length, danger, sites: buildRoad(questDice(seed * 7919 + 3, 2), contract(length, danger)) })))
  );

  it('lays the same road for the same quest', () => {
    expect(buildRoad(questDice(5, 2), contract('long', 'high'))).toEqual(buildRoad(questDice(5, 2), contract('long', 'high')));
  });

  it('runs the right number of stages and ends at one objective', () => {
    for (const { length, sites } of roads) {
      expect(Math.max(...sites.map((s) => s.depth))).toBe(STAGES[length]);
      const last = sites.filter((s) => s.depth === STAGES[length]);
      expect(last).toHaveLength(1);
      expect(last[0]).toMatchObject({ kind: 'objective', next: [] });
      expect(sites.filter((s) => s.kind === 'objective')).toHaveLength(1);
    }
  });

  it('gives every site a way on and a way to it', () => {
    for (const { sites } of roads) {
      const lanes = (depth: number) => sites.filter((s) => s.depth === depth).map((s) => s.lane);
      for (const site of sites.filter((s) => s.kind !== 'objective')) {
        expect(site.next.length).toBeGreaterThanOrEqual(1);
        for (const lane of site.next) expect(lanes(site.depth + 1)).toContain(lane);
      }
      for (const site of sites.filter((s) => s.depth > 1)) {
        expect(sites.some((s) => s.depth === site.depth - 1 && s.next.includes(site.lane))).toBe(true);
      }
    }
  });

  it('offers a choice at every stage but the last', () => {
    for (const { length, sites } of roads) {
      for (let depth = 1; depth < STAGES[length] - 1; depth++) {
        const width = sites.filter((s) => s.depth === depth).length;
        expect(width === 2 || width === 3).toBe(true);
      }
    }
  });

  it('always has somewhere to rest before the objective', () => {
    for (const { length, sites } of roads) expect(sites.some((s) => s.depth === STAGES[length] - 1 && s.kind === 'camp')).toBe(true);
  });

  it('keeps dangerous fights, camps and traders off the first stage, and at most one trader on the road', () => {
    for (const { sites } of roads) {
      expect(sites.filter((s) => s.kind === 'elite').every((s) => s.depth >= 3)).toBe(true);
      expect(sites.filter((s) => s.depth === 1).every((s) => s.kind !== 'camp' && s.kind !== 'trader')).toBe(true);
      expect(sites.filter((s) => s.kind === 'trader').length).toBeLessThanOrEqual(1);
    }
  });

  it('makes fights harder with the danger and with the miles, and the objective hardest', () => {
    for (const { danger, sites } of roads) {
      const base = { low: 0, middling: 1, high: 2 }[danger];
      const objective = sites.find((s) => s.kind === 'objective')!;
      for (const site of sites) {
        if (site.kind === 'fight') expect([base, base + 1]).toContain(step(site));
        else if (site.kind === 'elite') expect(step(site)).toBeGreaterThanOrEqual(Math.min(base + 1, 3));
        else if (site.kind !== 'objective') expect(site.difficulty).toBeNull();
        if (site.kind === 'fight') expect(step(site)).toBeLessThanOrEqual(step(objective));
      }
      expect(step(objective)).toBe(Math.min(base + 2, 3));
    }
  });
});

describe('words', () => {
  it('names a site as the party would hear of it', () => {
    expect(siteWords({ kind: 'fight', difficulty: 'easy' })).toBe('an easy fight');
    expect(siteWords({ kind: 'elite', difficulty: 'deadly' })).toBe('a deadly dangerous fight');
    expect(siteWords({ kind: 'camp', difficulty: null })).toBe('a place to camp');
    expect(siteWords({ kind: 'objective', difficulty: 'hard' })).toBe('the objective (hard)');
  });

  it('names a contract', () => {
    expect(contractWords({ country: 'Swamp', length: 'long', danger: 'high', patron: null })).toBe('Swamp · long road · high danger');
  });
});
