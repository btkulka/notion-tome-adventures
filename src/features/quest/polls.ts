// A vote put to the party: counting it, closing it before its deadline once the
// result can't change, settling a tie with a die, and when to remind those who
// haven't chosen. Times are unix seconds. Pure: imported by both the Worker and
// the app.
import { mulberry32 } from '@btkulka/map-engine/core';

export interface PollOption {
  id: string;
  /** What the button says. */
  label: string;
  /** A line more under the option in the post, such as who offers a contract. */
  detail?: string;
}

/** Votes per option id. Every option has an entry, chosen or not. */
export type Counts = Record<string, number>;

export interface PollResult {
  winner: string;
  counts: Counts;
  /** The options level on the top count, in the order they were offered. One entry when there was no tie. */
  tied: string[];
  /** The die that settled a tie: a d(tied.length), and what it showed. */
  roll: { die: number; value: number } | null;
}

/** A row of buttons holds five, and a vote is one row. */
export const MAX_POLL_OPTIONS = 5;
/** The second reminder goes out this long before the deadline. */
export const LAST_CALL_SECONDS = 2 * 60 * 60;

/** Ballots for options that aren't on the vote are dropped. */
export function tally(options: PollOption[], ballots: Iterable<string>): Counts {
  const counts: Counts = {};
  for (const o of options) counts[o.id] = 0;
  for (const id of ballots) if (id in counts) counts[id] += 1;
  return counts;
}

export const cast = (counts: Counts): number => Object.values(counts).reduce((sum, n) => sum + n, 0);

/** The options with the most votes, in the order they were offered. */
export function leaders(options: PollOption[], counts: Counts): string[] {
  const top = Math.max(...options.map((o) => counts[o.id] ?? 0));
  return options.filter((o) => (counts[o.id] ?? 0) === top).map((o) => o.id);
}

/** Whether waiting longer can't change the result: everyone has chosen, or the leader can't be caught. */
export function settled(options: PollOption[], counts: Counts, voters: number): boolean {
  if (voters <= 0) return false;
  const waiting = voters - cast(counts);
  if (waiting <= 0) return true;
  const [first = 0, second = 0] = options.map((o) => counts[o.id] ?? 0).sort((a, b) => b - a);
  return first - second > waiting;
}

/** The winning option. A tie is rolled on `rand`, one face per tied option. */
export function resolve(options: PollOption[], counts: Counts, rand: () => number): PollResult {
  const tied = leaders(options, counts);
  if (tied.length === 1) return { winner: tied[0], counts, tied, roll: null };
  const value = Math.floor(rand() * tied.length) + 1;
  return { winner: tied[value - 1], counts, tied, roll: { die: tied.length, value } };
}

/** The die for a quest's nth vote: the same quest and vote always roll the same. */
export const pollDice = (questSeed: number, seq: number): (() => number) => mulberry32((questSeed + Math.imul(seq, 0x9e3779b1)) >>> 0);

/** When to remind those who haven't chosen: at half time, and LAST_CALL_SECONDS before the end if that is later. */
export function reminderTimes(openedAt: number, closesAt: number): number[] {
  const half = openedAt + Math.floor((closesAt - openedAt) / 2);
  const lastCall = closesAt - LAST_CALL_SECONDS;
  return lastCall > half ? [half, lastCall] : [half];
}

/** How many reminders should have gone out by `now`. */
export const remindersDue = (openedAt: number, closesAt: number, now: number): number => reminderTimes(openedAt, closesAt).filter((t) => t <= now).length;

/**
 * Choices as the DM types them, separated by `|`: "North road | The marsh | Wait
 * for dark". Blank and repeated ones are dropped.
 */
export function parseOptions(text: string): PollOption[] {
  const labels: string[] = [];
  for (const part of text.split('|')) {
    const label = part.trim().replace(/\s+/g, ' ');
    if (label && !labels.some((l) => l.toLowerCase() === label.toLowerCase())) labels.push(label);
  }
  return labels.map((label, i) => ({ id: String(i + 1), label }));
}
