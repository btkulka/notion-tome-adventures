import { describe, expect, it } from 'vitest';
import { LAST_CALL_SECONDS, leaders, parseOptions, pollDice, reminderTimes, remindersDue, resolve, settled, tally, type PollOption } from '../polls';

const options: PollOption[] = [
  { id: '1', label: 'North road' },
  { id: '2', label: 'The marsh' },
  { id: '3', label: 'Wait for dark' },
];
const HOUR = 3600;

describe('tally', () => {
  it('counts every option, chosen or not, and drops ballots for options not on the vote', () => {
    expect(tally(options, ['1', '2', '1', '9'])).toEqual({ '1': 2, '2': 1, '3': 0 });
  });
});

describe('settled', () => {
  it('is settled once everyone has chosen, even on a tie', () => {
    expect(settled(options, tally(options, ['1', '2']), 2)).toBe(true);
  });

  it('is settled early when those still to choose could not catch the leader', () => {
    // Three of five for the north road: the other two can only reach two.
    expect(settled(options, tally(options, ['1', '1', '1']), 5)).toBe(true);
  });

  it('waits while the leader can still be caught or matched', () => {
    expect(settled(options, tally(options, ['1', '1', '2']), 5)).toBe(false);
    // Two ahead with two to come: they could draw level, and a tie is rolled.
    expect(settled(options, tally(options, ['1', '1']), 4)).toBe(false);
  });

  it('never settles a vote nobody can cast', () => {
    expect(settled(options, tally(options, []), 0)).toBe(false);
  });
});

describe('resolve', () => {
  it('names a clear winner without a die', () => {
    expect(resolve(options, tally(options, ['2', '2', '1']), Math.random)).toEqual({ winner: '2', counts: { '1': 1, '2': 2, '3': 0 }, tied: ['2'], roll: null });
  });

  it('rolls a tie on a die with a face per tied option', () => {
    const counts = tally(options, ['1', '3']);
    expect(leaders(options, counts)).toEqual(['1', '3']);
    expect(resolve(options, counts, () => 0)).toMatchObject({ winner: '1', tied: ['1', '3'], roll: { die: 2, value: 1 } });
    expect(resolve(options, counts, () => 0.99)).toMatchObject({ winner: '3', roll: { die: 2, value: 2 } });
  });

  it('rolls among every option when nobody chose', () => {
    expect(resolve(options, tally(options, []), () => 0.5)).toMatchObject({ winner: '2', tied: ['1', '2', '3'], roll: { die: 3, value: 2 } });
  });

  it('rolls the same for the same quest and vote, and differently for the next vote', () => {
    const rolls = (seed: number, seq: number) => {
      const dice = pollDice(seed, seq);
      return [dice(), dice(), dice()];
    };
    expect(rolls(1234, 1)).toEqual(rolls(1234, 1));
    expect(rolls(1234, 1)).not.toEqual(rolls(1234, 2));
  });
});

describe('reminders', () => {
  it('reminds at half time and again two hours before a day-long vote closes', () => {
    expect(reminderTimes(0, 24 * HOUR)).toEqual([12 * HOUR, 24 * HOUR - LAST_CALL_SECONDS]);
  });

  it('reminds once when the last call would not come after half time', () => {
    expect(reminderTimes(0, 4 * HOUR)).toEqual([2 * HOUR]);
    expect(reminderTimes(1000, 1000 + HOUR)).toEqual([1000 + HOUR / 2]);
  });

  it('knows how many reminders should have gone by now', () => {
    expect(remindersDue(0, 24 * HOUR, 11 * HOUR)).toBe(0);
    expect(remindersDue(0, 24 * HOUR, 12 * HOUR)).toBe(1);
    expect(remindersDue(0, 24 * HOUR, 23 * HOUR)).toBe(2);
  });
});

describe('parseOptions', () => {
  it('splits on |, tidies each choice and numbers them', () => {
    expect(parseOptions(' North road |  The   marsh|Wait for dark ')).toEqual(options);
  });

  it('drops blank and repeated choices', () => {
    expect(parseOptions('Fight | | fight | Flee').map((o) => o.label)).toEqual(['Fight', 'Flee']);
  });
});
