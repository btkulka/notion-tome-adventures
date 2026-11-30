// The road out of Quilzen: the contracts on offer, and the branching run of sites
// a contract leads through, ending at its objective. Everything here comes from
// the quest's seed, so the same quest always lays the same road. What a site
// holds (creatures, treasure, wares) is decided when the party gets there, from
// the content store. Pure: imported by both the Worker and the app.
import { mulberry32 } from '../maps/gen/prng';

export type SiteKind = 'fight' | 'elite' | 'event' | 'camp' | 'cache' | 'trader' | 'objective';
export const DIFFICULTIES = ['easy', 'medium', 'hard', 'deadly'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
export type RoadLength = 'short' | 'middling' | 'long';
export type Danger = 'low' | 'middling' | 'high';

export interface Contract {
  /** The kind of country the road runs through: an Environment from the content store. */
  country: string;
  length: RoadLength;
  danger: Danger;
  /** Who offers it: a faction of the campaign, when it has any. */
  patron: string | null;
}

export interface Site {
  /** 1 is the first stage out of Quilzen; the objective is the last. */
  depth: number;
  lane: number;
  kind: SiteKind;
  /** How hard a fight is; null where there is none. */
  difficulty: Difficulty | null;
  /** The lanes of the next stage this site leads to. Empty at the objective. */
  next: number[];
}

/** Stages on a road, the objective being the last. */
export const STAGES: Record<RoadLength, number> = { short: 5, middling: 7, long: 9 };
const LENGTHS: RoadLength[] = ['short', 'middling', 'long'];
const DANGERS: Danger[] = ['low', 'middling', 'high'];
/** Where a road's ordinary fights sit on the difficulty ladder at its start. They climb a step past half way. */
const DANGER_BASE: Record<Danger, number> = { low: 0, middling: 1, high: 2 };
/** Dangerous fights wait until the party has found its feet. */
const FIRST_ELITE_DEPTH = 3;
/** How often each kind turns up, out of the total. */
const WEIGHTS: [SiteKind, number][] = [
  ['fight', 40],
  ['event', 20],
  ['camp', 12],
  ['cache', 12],
  ['elite', 10],
  ['trader', 6],
];

/** A stream of dice for one purpose in a quest (1 the contracts, 2 the road), apart from the votes' own. */
export const questDice = (questSeed: number, purpose: number): (() => number) => mulberry32((questSeed ^ Math.imul(purpose, 0x85ebca6b)) >>> 0);

const pick = <T>(rand: () => number, from: T[]): T => from[Math.floor(rand() * from.length)];
const ladder = (step: number): Difficulty => DIFFICULTIES[Math.min(step, DIFFICULTIES.length - 1)];

/** The contracts posted in Quilzen: each in different country where there is enough of it, no two alike. */
export function offerContracts(rand: () => number, countries: string[], patrons: string[], count = 3): Contract[] {
  if (countries.length === 0) return [];
  // Fisher-Yates, so each country is offered once before any repeats.
  const order = [...countries];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const offers: Contract[] = [];
  const seen = new Set<string>();
  for (let i = 0; offers.length < count && i < count * 20; i++) {
    const contract: Contract = { country: order[offers.length % order.length], length: pick(rand, LENGTHS), danger: pick(rand, DANGERS), patron: patrons.length ? pick(rand, patrons) : null };
    const key = `${contract.country}|${contract.length}|${contract.danger}`;
    if (seen.has(key)) continue;
    seen.add(key);
    offers.push(contract);
  }
  return offers;
}

/** The sites a contract's road runs through, stage by stage, with the ways on from each. */
export function buildRoad(rand: () => number, contract: Contract): Site[] {
  const stages = STAGES[contract.length];
  // Two or three sites to a stage, narrowing before the single objective.
  const widths = Array.from({ length: stages }, (_, i) => (i === stages - 1 ? 1 : i === stages - 2 ? 1 + Math.floor(rand() * 2) : 2 + Math.floor(rand() * 2)));
  const base = DANGER_BASE[contract.danger];
  let traders = 0;

  const kindAt = (depth: number, lane: number): SiteKind => {
    if (depth === stages) return 'objective';
    // There is always somewhere to rest before the objective.
    if (depth === stages - 1 && lane === 0) return 'camp';
    const allowed = WEIGHTS.filter(([kind]) => {
      if (kind === 'elite') return depth >= FIRST_ELITE_DEPTH;
      if (kind === 'camp') return depth > 1;
      if (kind === 'trader') return depth > 1 && traders === 0;
      return true;
    });
    let roll = rand() * allowed.reduce((sum, [, weight]) => sum + weight, 0);
    for (const [kind, weight] of allowed) {
      roll -= weight;
      if (roll < 0) return kind;
    }
    return 'fight';
  };

  const sites: Site[] = [];
  for (let depth = 1; depth <= stages; depth++) {
    const late = depth - 1 >= Math.ceil((stages - 1) / 2) ? 1 : 0;
    for (let lane = 0; lane < widths[depth - 1]; lane++) {
      const kind = kindAt(depth, lane);
      if (kind === 'trader') traders += 1;
      const difficulty = kind === 'fight' ? ladder(base + late) : kind === 'elite' ? ladder(base + late + 1) : kind === 'objective' ? ladder(base + 2) : null;
      sites.push({ depth, lane, kind, difficulty, next: [] });
    }
  }

  const at = (depth: number, lane: number) => sites.find((s) => s.depth === depth && s.lane === lane)!;
  for (let depth = 1; depth < stages; depth++) {
    const here = widths[depth - 1];
    const ahead = widths[depth];
    const reached = new Set<number>();
    for (let lane = 0; lane < here; lane++) {
      // Straight on, and half the time a second way to the road beside it.
      const straight = here === 1 ? 0 : Math.round((lane * (ahead - 1)) / (here - 1));
      const next = new Set([straight]);
      if (ahead > 1 && rand() < 0.5) next.add(straight + 1 < ahead ? straight + 1 : straight - 1);
      at(depth, lane).next = [...next].sort((a, b) => a - b);
      for (const n of next) reached.add(n);
    }
    // No site is left without a way to it.
    for (let lane = 0; lane < ahead; lane++) {
      if (reached.has(lane)) continue;
      const from = at(depth, ahead === 1 ? 0 : Math.round((lane * (here - 1)) / (ahead - 1)));
      from.next = [...from.next, lane].sort((a, b) => a - b);
    }
  }
  return sites;
}

const KIND_WORDS: Record<SiteKind, string> = {
  fight: 'fight',
  elite: 'dangerous fight',
  event: 'happening on the road',
  camp: 'place to camp',
  cache: 'find worth taking',
  trader: 'trader',
  objective: 'the objective',
};

/** "an easy fight", "a deadly dangerous fight", "a place to camp", "the objective (hard)". */
export function siteWords(site: Pick<Site, 'kind' | 'difficulty'>): string {
  if (site.kind === 'objective') return site.difficulty ? `the objective (${site.difficulty})` : 'the objective';
  const words = site.difficulty ? `${site.difficulty} ${KIND_WORDS[site.kind]}` : KIND_WORDS[site.kind];
  return `${/^[aeiou]/.test(words) ? 'an' : 'a'} ${words}`;
}

/** "Swamp · long road · high danger". */
export const contractWords = (c: Contract): string => `${c.country} · ${c.length} road · ${c.danger} danger`;
