/* eslint-disable @typescript-eslint/no-explicit-any -- rows and Discord payloads read straight from the test doubles. */
import { beforeEach, describe, expect, it } from 'vitest';
import { memoryD1 } from '../../content/__tests__/memory-d1';
import { DiscordError, type DiscordApi, type DiscordMessage } from '../../discord/rest';
import { pollDice, resolve, tally } from '../../../src/features/quest/polls';
import type { DdbSheet } from '../../../src/lib/characters';
import { act, advance, nextDue, standing, tick, type QuestAction, type QuestDeps } from '../quest';

const MIGRATIONS = [
  '0001_init.sql',
  '0002_dm_allowlist.sql',
  '0003_content.sql',
  '0004_content_overrides.sql',
  '0005_characters.sql',
  '0006_game_data.sql',
  '0007_sounds.sql',
  '0008_quests.sql',
];
const HOUR = 3600;
const CAMPAIGN = 'campaign-qq';
const QUEST = 'quest-1';
const START = 1_764_460_800;
/** Each player's sheet on D&D Beyond, by its character id. */
const SHEETS: Record<string, { user: string; sheet: DdbSheet }> = Object.fromEntries(
  ['ana', 'bo', 'cy', 'di', 'ed', 'flo', 'gus'].map((user, i) => [
    String(1001 + i),
    { user, sheet: { name: `${user[0].toUpperCase()}${user.slice(1)} the Bold`, race: 'Human', characterClass: 'Fighter', level: 3, portraitUrl: null, darkvision: 0 } },
  ])
);
const sheetOf = (user: string) => Object.entries(SHEETS).find(([, s]) => s.user === user)![0];
const linkOf = (user: string) => `https://www.dndbeyond.com/characters/${sheetOf(user)}`;

interface Call {
  kind: 'thread' | 'post' | 'edit';
  channelId: string;
  messageId?: string;
  name?: string;
  message?: DiscordMessage;
}

/** Discord as the quest sees it: remembers what it was told, and can be made to refuse. */
function fakeDiscord() {
  const calls: Call[] = [];
  const state = { down: false, made: 0 };
  const guard = () => {
    if (state.down) throw new DiscordError(503, 'Discord is not answering');
  };
  const api: DiscordApi = {
    createThread: async (channelId, name) => {
      guard();
      calls.push({ kind: 'thread', channelId, name });
      return { id: `thread-${++state.made}` };
    },
    post: async (channelId, message) => {
      guard();
      const id = `message-${++state.made}`;
      calls.push({ kind: 'post', channelId, messageId: id, message });
      return { id };
    },
    edit: async (channelId, messageId, message) => {
      guard();
      calls.push({ kind: 'edit', channelId, messageId, message });
    },
  };
  return { api, calls, state };
}

describe('a quest', () => {
  let db: ReturnType<typeof memoryD1>;
  let discord: ReturnType<typeof fakeDiscord>;
  let clock: number;
  let deps: QuestDeps;
  let lore: { countries: string[]; patrons: string[] };
  let sheets: typeof SHEETS;

  const one = (sql: string, ...params: unknown[]): any => db.sql.prepare(sql).get(...(params as any[]));
  const all = (sql: string, ...params: unknown[]): any[] => db.sql.prepare(sql).all(...(params as any[]));
  const run = (action: QuestAction) => act(deps, action);
  const join = (userId: string, link = linkOf(userId)) => run({ type: 'join', questId: QUEST, userId, link });
  const vote = (userId: string, optionId: string) => run({ type: 'vote', questId: QUEST, userId, pollId: one('SELECT id FROM quest_polls ORDER BY seq DESC').id, optionId });
  const ask = (options = ['North road', 'The marsh']) =>
    run({ type: 'openPoll', questId: QUEST, userId: 'dm', isDm: true, question: 'Which way?', options: options.map((label, i) => ({ id: String(i + 1), label })) });
  const poll = () => one('SELECT * FROM quest_polls ORDER BY seq DESC');
  const posts = () => discord.calls.filter((c) => c.kind === 'post');

  /** A quest that has gathered `players` and is waiting in its thread. */
  async function gathered(players: string[]) {
    await run({ type: 'open', questId: QUEST, campaignId: CAMPAIGN, userId: 'dm', isDm: true, name: 'The Sunken Road' });
    for (const p of players) await join(p);
    discord.calls.length = 0;
  }

  beforeEach(() => {
    db = memoryD1(MIGRATIONS);
    discord = fakeDiscord();
    clock = START;
    lore = { countries: ['Swamp', 'Forest', 'Coastal'], patrons: ['Knights of Holy Shielding'] };
    sheets = structuredClone(SHEETS);
    deps = {
      db,
      discord: discord.api,
      lore: { countries: async () => lore.countries, patrons: async () => lore.patrons },
      heroes: { sheet: async (id) => sheets[id]?.sheet ?? { problem: 'D&D Beyond has no character at that link.' } },
      now: () => clock,
    };
    for (const id of ['dm', 'ana', 'bo', 'cy', 'di', 'ed', 'flo', 'gus']) {
      db.sql.prepare('INSERT INTO users (id, discord_id, username) VALUES (?, ?, ?)').run(id, `d-${id}`, id);
    }
    db.sql.prepare("INSERT INTO campaign_discord (campaign_id, guild_id, channel_id) VALUES (?, 'guild', 'channel')").run(CAMPAIGN);
  });

  describe('gathering', () => {
    it('opens a thread with the post the party gathers on', async () => {
      const out = await run({ type: 'open', questId: QUEST, campaignId: CAMPAIGN, userId: 'dm', isDm: true, name: 'The Sunken Road', turnHours: 48 });
      expect(out.message).toBe('The Sunken Road is gathering in <#thread-1>.');
      expect(discord.calls.map((c) => [c.kind, c.channelId])).toEqual([
        ['thread', 'channel'],
        ['post', 'thread-1'],
      ]);
      expect(one('SELECT name, status, turn_hours, thread_id, gather_message_id FROM quests')).toEqual({
        name: 'The Sunken Road',
        status: 'gathering',
        turn_hours: 48,
        thread_id: 'thread-1',
        gather_message_id: 'message-2',
      });
    });

    it('numbers a quest nobody named, and keeps to the turn lengths on offer', async () => {
      await run({ type: 'open', questId: QUEST, campaignId: CAMPAIGN, userId: 'dm', isDm: true, turnHours: 3 });
      expect(one('SELECT name, turn_hours FROM quests')).toEqual({ name: 'Quest 1', turn_hours: 24 });
    });

    it('plays one quest at a time', async () => {
      await gathered([]);
      const out = await run({ type: 'open', questId: 'quest-2', campaignId: CAMPAIGN, userId: 'dm', isDm: true });
      expect(out.message).toBe('The Sunken Road is still being played in <#thread-1>. One quest at a time.');
      expect(one('SELECT COUNT(*) AS n FROM quests').n).toBe(1);
    });

    it('leaves no quest behind when Discord refuses the thread', async () => {
      discord.state.down = true;
      const out = await run({ type: 'open', questId: QUEST, campaignId: CAMPAIGN, userId: 'dm', isDm: true });
      expect(out.message).toBe('Discord refused that: Discord is not answering.');
      expect(one('SELECT COUNT(*) AS n FROM quests').n).toBe(0);
    });

    it('seats players, makes them members of the campaign and redraws the post', async () => {
      await gathered([]);
      const out = await join('ana');
      expect(out.response?.type).toBe(7);
      expect((out.response!.data!.embeds![0] as any).description).toContain('◆ <@d-ana>');
      expect((out.response!.data!.embeds![0] as any).description).toContain('**1 of 6** seats taken. A party wants at least 4.');
      expect(one('SELECT role FROM campaign_members WHERE campaign_id = ? AND user_id = ?', CAMPAIGN, 'ana').role).toBe('player');
      expect((await join('ana')).message).toBe('You already have a seat. Give it up first to bring someone else.');
    });

    it('seats six and no more', async () => {
      await gathered(['ana', 'bo', 'cy', 'di', 'ed', 'flo']);
      expect((await join('gus')).message).toBe('All 6 seats are taken.');
      expect(one('SELECT COUNT(*) AS n FROM quest_seats').n).toBe(6);
    });

    it('lets a player give their seat up while the party gathers', async () => {
      await gathered(['ana', 'bo']);
      const out = await run({ type: 'leave', questId: QUEST, userId: 'ana' });
      expect((out.response!.data!.embeds![0] as any).description).not.toContain('d-ana');
      expect((await run({ type: 'leave', questId: QUEST, userId: 'ana' })).message).toBe('You have no seat to give up.');
    });

    it('closes the party only on a DM\'s word, and then the seats are fixed', async () => {
      await gathered(['ana', 'bo']);
      expect((await run({ type: 'setOut', questId: QUEST, userId: 'ana', isDm: false })).message).toBe('Only a DM can close the party.');
      const out = await run({ type: 'setOut', questId: QUEST, userId: 'dm', isDm: true });
      expect((out.response!.data!.embeds![0] as any).description).toContain('The party is made up, and is choosing its contract in Quilzen.');
      expect(out.response!.data!.components).toEqual([]);
      expect(one('SELECT status FROM quests').status).toBe('underway');
      expect((await join('cy')).message).toBe('This party is already made up.');
    });
  });

  describe('heroes', () => {
    const character = (user: string) => one('SELECT * FROM characters WHERE ddb_id = ?', sheetOf(user));
    const sit = (userId: string) => run({ type: 'sit', questId: QUEST, userId });
    const leave = (userId: string) => run({ type: 'leave', questId: QUEST, userId });

    it('asks a player who they bring, and offers the sheet they brought last', async () => {
      await gathered([]);
      expect(await sit('ana')).toEqual({ form: { link: null } });
      await join('ana');
      expect((await sit('ana')).message).toBe('You already have a seat. Give it up first to bring someone else.');
      await leave('ana');
      expect(await sit('ana')).toEqual({ form: { link: 'https://www.dndbeyond.com/characters/1001' } });
    });

    it('seats a player with their D&D Beyond character, kept as one of the campaign\'s', async () => {
      await gathered([]);
      const out = await join('ana');
      expect((out.response!.data!.embeds![0] as any).description).toContain('◆ <@d-ana> as **Ana the Bold**, level 3 Human Fighter');
      expect(character('ana')).toMatchObject({ campaign_id: CAMPAIGN, owner_id: 'ana', name: 'Ana the Bold', race: 'Human', class_name: 'Fighter', level: 3, active: 1, ddb_synced_at: START });
      expect(one('SELECT character_id FROM quest_seats WHERE user_id = ?', 'ana').character_id).toBe(character('ana').id);
      expect(JSON.parse(one("SELECT data FROM quest_events WHERE type = 'seat.taken'").data)).toEqual({ character: character('ana').id, name: 'Ana the Bold', level: 3 });
      expect(await standing(deps, QUEST)).toContain('◆ <@d-ana> as **Ana the Bold**, level 3');
    });

    it('takes the short forms of a link, and refuses what is not one', async () => {
      await gathered([]);
      expect((await join('ana', 'my character is Ana')).message).toContain('That is not a D&D Beyond character link.');
      expect(one('SELECT COUNT(*) AS n FROM quest_seats').n).toBe(0);
      expect((await join('ana', 'ddb.ac/characters/1001/AbCd')).response?.type).toBe(7);
    });

    it('tells the player why a sheet could not be read, and seats nobody', async () => {
      await gathered([]);
      delete sheets['1001'];
      expect((await join('ana')).message).toBe('D&D Beyond has no character at that link.');
      expect(one('SELECT COUNT(*) AS n FROM quest_seats').n).toBe(0);
      expect(one('SELECT COUNT(*) AS n FROM characters').n).toBe(0);
    });

    it('will not seat one player with another\'s character', async () => {
      await gathered(['ana']);
      expect((await join('bo', linkOf('ana'))).message).toBe("Ana the Bold is already another player's character.");
    });

    it('holds a character new to the campaign to the starting level, and nobody after that', async () => {
      db.sql.prepare('UPDATE campaign_discord SET start_level = 3 WHERE campaign_id = ?').run(CAMPAIGN);
      await gathered([]);
      sheets[sheetOf('bo')].sheet.level = 5;
      expect((await join('bo')).message).toBe('A character new to Quilzen starts at level 3. Bo the Bold is level 5.');
      await join('ana');
      await leave('ana');
      // Ana has since earned two levels here: the sheet is read again, and she is welcome.
      sheets[sheetOf('ana')].sheet.level = 5;
      clock += 60;
      const out = await join('ana');
      expect((out.response!.data!.embeds![0] as any).description).toContain('**Ana the Bold**, level 5 Human Fighter');
      expect(character('ana')).toMatchObject({ level: 5, ddb_synced_at: START + 60 });
      expect(one('SELECT COUNT(*) AS n FROM characters').n).toBe(1);
    });
  });

  describe('a vote', () => {
    it('is posted to the thread and closes a turn from now', async () => {
      await gathered(['ana', 'bo', 'cy']);
      const out = await ask();
      expect(out.message).toContain(`<t:${START + 24 * HOUR}:R>`);
      expect(poll()).toMatchObject({ seq: 1, status: 'open', opened_at: START, closes_at: START + 24 * HOUR, message_id: 'message-3' });
      const [post] = posts();
      expect(post.channelId).toBe('thread-1');
      expect((post.message!.embeds![0] as any).description).toContain('0 of 3 have chosen.');
      expect((post.message!.components![0] as any).components.map((b: any) => b.label)).toEqual(['North road', 'The marsh']);
    });

    it('needs a DM, a party and two to five choices', async () => {
      await gathered([]);
      expect((await ask()).message).toBe('Nobody has taken a seat yet, so there is nobody to ask.');
      await join('ana');
      expect((await ask(['Only this'])).message).toBe('A choice needs at least two options, separated by |.');
      expect((await ask(['a', 'b', 'c', 'd', 'e', 'f'])).message).toBe('A choice can have at most 5 options.');
      const out = await run({ type: 'openPoll', questId: QUEST, userId: 'ana', isDm: false, question: 'Mutiny?', options: [] });
      expect(out.message).toBe('Only a DM can put a choice to the party.');
      expect(one('SELECT COUNT(*) AS n FROM quest_polls').n).toBe(0);
    });

    it('counts only the party, and lets a player change their mind', async () => {
      await gathered(['ana', 'bo', 'cy', 'di', 'ed']);
      await ask();
      expect((await vote('gus', '1')).message).toBe('Only the party votes. Seats are taken while a quest gathers.');
      await vote('ana', '1');
      const out = await vote('ana', '2');
      expect((out.response!.data!.embeds![0] as any).description).toContain('◆ North road · 0\n◆ The marsh · 1\n\n1 of 5 have chosen.');
      expect(one('SELECT COUNT(*) AS n FROM quest_ballots').n).toBe(1);
    });

    it('closes as soon as the rest could not change it, and tells the thread', async () => {
      await gathered(['ana', 'bo', 'cy', 'di', 'ed']);
      await ask();
      discord.calls.length = 0;
      await vote('ana', '2');
      await vote('bo', '2');
      expect(poll().status).toBe('open');
      const out = await vote('cy', '2');
      expect(poll()).toMatchObject({ status: 'closed', announced: 1 });
      expect(JSON.parse(poll().result)).toEqual({ winner: '2', counts: { '1': 0, '2': 3 }, tied: ['2'], roll: null });
      // The press itself redraws the vote, so the only call is the line under it.
      expect(out.response!.data!.components).toEqual([]);
      expect((out.response!.data!.embeds![0] as any).description).toContain('Chosen: **The marsh**');
      expect(discord.calls.map((c) => [c.kind, c.message?.content])).toEqual([['post', 'The party chose **The marsh**.']]);
      expect((await vote('di', '1')).message).toBe('That vote has closed.');
      expect(await nextDue(deps, QUEST)).toBeNull();
    });

    it('closes at its deadline and rolls a tie with the quest\'s own dice', async () => {
      await gathered(['ana', 'bo', 'cy', 'di']);
      await ask();
      await vote('ana', '1');
      await vote('bo', '2');
      discord.calls.length = 0;
      expect(await nextDue(deps, QUEST)).toBe(START + 12 * HOUR);

      clock = START + 24 * HOUR;
      await tick(deps, QUEST);
      const options = [
        { id: '1', label: 'North road' },
        { id: '2', label: 'The marsh' },
      ];
      const expected = resolve(options, tally(options, ['1', '2']), pollDice(one('SELECT seed FROM quests').seed, 1));
      expect(expected.roll?.die).toBe(2);
      expect(JSON.parse(poll().result)).toEqual(expected);
      expect(poll()).toMatchObject({ status: 'closed', announced: 1 });
      expect(discord.calls.map((c) => c.kind)).toEqual(['edit', 'post']);
      expect(discord.calls[1].message!.content).toContain(`The vote was level between North road and The marsh. A d2 came up ${expected.roll!.value}.`);
      expect(await nextDue(deps, QUEST)).toBeNull();
    });

    it('rolls among every choice when nobody chose', async () => {
      await gathered(['ana', 'bo']);
      await ask(['North road', 'The marsh', 'Wait for dark']);
      discord.calls.length = 0;
      clock = START + 24 * HOUR;
      await tick(deps, QUEST);
      expect(JSON.parse(poll().result).roll.die).toBe(3);
      expect(discord.calls[1].message!.content).toContain('Nobody chose before the deadline. A d3 came up');
    });

    it('closes a vote whose deadline passed before the alarm, and turns the late choice away', async () => {
      await gathered(['ana', 'bo', 'cy']);
      await ask();
      await vote('ana', '1');
      clock = START + 24 * HOUR + 5;
      expect((await vote('bo', '2')).message).toBe('That vote closed before your choice arrived.');
      expect(JSON.parse(poll().result).winner).toBe('1');
      expect(one('SELECT COUNT(*) AS n FROM quest_ballots').n).toBe(1);
    });

    it('reminds only those who have not chosen, at half time and at the last call', async () => {
      await gathered(['ana', 'bo', 'cy', 'di']);
      await ask();
      await vote('ana', '1');
      discord.calls.length = 0;

      clock = START + 12 * HOUR;
      await tick(deps, QUEST);
      const [first] = posts();
      expect(first.message!.allowed_mentions).toEqual({ users: ['d-bo', 'd-cy', 'd-di'] });
      expect(first.message!.content).toContain('<@d-bo> <@d-cy> <@d-di> the party is waiting on your choice: **Which way?**');
      expect(first.message!.message_reference).toEqual({ message_id: 'message-3', fail_if_not_exists: false });
      expect(poll().reminders_sent).toBe(1);
      expect(await nextDue(deps, QUEST)).toBe(START + 22 * HOUR);

      // Ringing again before the last call says nothing twice.
      await tick(deps, QUEST);
      expect(posts()).toHaveLength(1);

      await vote('bo', '2');
      clock = START + 22 * HOUR;
      await tick(deps, QUEST);
      expect(posts()[1].message!.allowed_mentions).toEqual({ users: ['d-cy', 'd-di'] });
      expect(await nextDue(deps, QUEST)).toBe(START + 24 * HOUR);
    });

    it('keeps a result until Discord has heard it', async () => {
      await gathered(['ana', 'bo']);
      await ask();
      discord.calls.length = 0;
      clock = START + 24 * HOUR;
      discord.state.down = true;
      await tick(deps, QUEST);
      expect(poll()).toMatchObject({ status: 'closed', announced: 0 });
      expect(await nextDue(deps, QUEST)).toBe(clock + 60);

      discord.state.down = false;
      clock += 60;
      await tick(deps, QUEST);
      expect(poll().announced).toBe(1);
      expect(discord.calls.map((c) => c.kind)).toEqual(['edit', 'post']);
      // Counted once: the retry did not close it a second time.
      expect(all("SELECT 1 FROM quest_events WHERE type = 'poll.closed'")).toHaveLength(1);
    });

    it('drops the vote when Discord refuses to post it', async () => {
      await gathered(['ana', 'bo']);
      discord.state.down = true;
      expect((await ask()).message).toBe('Discord refused that: Discord is not answering.');
      expect(one('SELECT COUNT(*) AS n FROM quest_polls').n).toBe(0);
    });
  });

  describe('the road', () => {
    const quest = () => one('SELECT * FROM quests');
    const site = () => one('SELECT * FROM quest_sites WHERE id = ?', quest().site_id);
    const step = () => advance(deps, QUEST);
    const lastPost = () => posts()[posts().length - 1].message!;
    const buttonsOf = (message: DiscordMessage) => ((message.components?.[0] as any)?.components ?? []) as { label: string; custom_id: string }[];
    const settle = (outcome: string, userId = 'dm', isDm = true) => run({ type: 'site', questId: QUEST, userId, isDm, site: `${site().depth}.${site().lane}`, outcome });

    /** One player, the party closed and the contracts posted. */
    async function atTheBoard() {
      await gathered(['ana']);
      await run({ type: 'setOut', questId: QUEST, userId: 'dm', isDm: true });
      await step();
    }

    /** Takes the first contract and the first road out, so the party stands on its first site with the post up. */
    async function onTheRoad() {
      await atTheBoard();
      await vote('ana', '1');
      await step();
      await vote('ana', '1');
      await step();
    }

    it('posts three contracts once the party is made up, each in different country, signed by a faction', async () => {
      await atTheBoard();
      expect(poll()).toMatchObject({ purpose: 'contract', status: 'open', question: 'Which contract does the party take in Quilzen?' });
      const offers = JSON.parse(poll().payload);
      expect(offers).toHaveLength(3);
      expect(new Set(offers.map((o: any) => o.country))).toEqual(new Set(['Swamp', 'Forest', 'Coastal']));
      expect(buttonsOf(lastPost())).toHaveLength(3);
      expect((lastPost().embeds![0] as any).description).toContain('Offered by Knights of Holy Shielding.');
      // Asking again posts nothing more while that vote is open.
      await step();
      expect(one('SELECT COUNT(*) AS n FROM quest_polls').n).toBe(1);
    });

    it('will not close the party when there is no country to set a contract in', async () => {
      await gathered(['ana']);
      lore.countries = [];
      const out = await run({ type: 'setOut', questId: QUEST, userId: 'dm', isDm: true });
      expect(out.message).toContain('Tome has no Environments to set a contract in.');
      expect(quest().status).toBe('gathering');
    });

    it('lays the road when the contract is taken and offers the ways out of Quilzen', async () => {
      await atTheBoard();
      const offers = JSON.parse(poll().payload);
      await vote('ana', '2');
      expect(JSON.parse(quest().contract)).toEqual(offers[1]);
      const stages = { short: 5, middling: 7, long: 9 }[offers[1].length as 'short' | 'middling' | 'long'];
      expect(one('SELECT MAX(depth) AS d FROM quest_sites').d).toBe(stages);
      expect(one("SELECT COUNT(*) AS n FROM quest_sites WHERE kind = 'objective'").n).toBe(1);

      await step();
      const first = all('SELECT id FROM quest_sites WHERE depth = 1 ORDER BY lane').map((s) => s.id);
      expect(poll()).toMatchObject({ purpose: 'path', question: 'Which road out of Quilzen?' });
      expect(JSON.parse(poll().payload)).toEqual([...first, 'back']);
      const labels = buttonsOf(lastPost()).map((b) => b.label);
      expect(labels[0]).toMatch(/^Road 1: an? /);
      expect(labels[labels.length - 1]).toBe('Turn back for Quilzen');
    });

    it('moves the party to the site it chose and posts it for a DM to settle', async () => {
      await onTheRoad();
      expect(site()).toMatchObject({ depth: 1, lane: 0, status: 'here' });
      expect(site().message_id).toBe(lastPost() && posts()[posts().length - 1].messageId);
      const labels = buttonsOf(lastPost()).map((b) => b.label);
      expect(labels).toEqual(['fight', 'elite', 'objective'].includes(site().kind) ? ['The party won', 'The party fled', 'The party fell'] : ['Move on']);
      expect((lastPost().embeds![0] as any).description).toContain('Stage 1 of ');
      expect(await standing(deps, QUEST)).toContain('Waiting on a DM to say how this ends.');
    });

    it('lets only a DM settle a site, and only in a way it could end', async () => {
      await onTheRoad();
      expect((await settle('won', 'ana', false)).message).toBe('Only a DM can say how it ended.');
      const fight = ['fight', 'elite', 'objective'].includes(site().kind);
      expect((await settle(fight ? 'done' : 'won')).message).toBe('That is not a way this could end.');
      const out = await settle(fight ? 'won' : 'done');
      expect(out.response!.data!.components).toEqual([]);
      expect((out.response!.data!.embeds![0] as any).description).toContain(fight ? '**The party won.**' : '**The party moved on.**');
      expect((await settle(fight ? 'won' : 'done')).message).toBe('The party is no longer there.');
    });

    it('plays a whole road to the objective', async () => {
      await onTheRoad();
      let guard = 0;
      while (quest().status === 'underway') {
        if (++guard > 40) throw new Error('the road never ended');
        const here = site();
        await settle(['fight', 'elite', 'objective'].includes(here.kind) ? 'won' : 'done');
        await step();
        if (quest().status !== 'underway') break;
        expect(poll()).toMatchObject({ purpose: 'path', status: 'open', question: 'Which way on?' });
        // Only the roads this site leads to are on offer.
        const ways = JSON.parse(poll().payload).slice(0, -1);
        expect(ways).toEqual((JSON.parse(here.next) as number[]).map((lane) => `${QUEST}:${here.depth + 1}.${lane}`));
        await vote('ana', '1');
        await step();
      }
      const stages = one('SELECT MAX(depth) AS d FROM quest_sites').d;
      expect(quest().status).toBe('won');
      expect(one("SELECT COUNT(*) AS n FROM quest_sites WHERE status = 'cleared'").n).toBe(stages);
      expect((lastPost().embeds![0] as any).title).toBe('The Sunken Road is over');
      expect((lastPost().embeds![0] as any).description).toContain(`The contract is fulfilled, and the party is back in Quilzen.`);
      expect((lastPost().embeds![0] as any).description).toContain(`${stages} sites cleared.`);
      expect(quest().summary_message_id).toBeTruthy();
      expect(all("SELECT type FROM quest_events WHERE type IN ('contract.taken', 'quest.won')").map((e) => e.type)).toEqual(['contract.taken', 'quest.won']);
      expect(all("SELECT 1 FROM quest_events WHERE type = 'site.reached'")).toHaveLength(stages);
      // Nothing more is owed, and another quest can gather.
      await step();
      expect(await nextDue(deps, QUEST)).toBeNull();
      expect((await run({ type: 'open', questId: 'quest-2', campaignId: CAMPAIGN, userId: 'dm', isDm: true })).message).toContain('is gathering in');
    });

    it('ends the quest when the party votes to turn back', async () => {
      await atTheBoard();
      await vote('ana', '1');
      await step();
      await vote('ana', String(JSON.parse(poll().options).length));
      expect(quest().status).toBe('retreated');
      await step();
      expect((lastPost().embeds![0] as any).description).toContain('The party turned back, and is home in Quilzen.');
      expect((lastPost().embeds![0] as any).description).toContain('0 sites cleared.');
    });

    it('ends the quest where the party falls', async () => {
      await onTheRoad();
      let guard = 0;
      while (!['fight', 'elite', 'objective'].includes(site().kind)) {
        if (++guard > 20) throw new Error('no fight on this road');
        await settle('done');
        await step();
        await vote('ana', '1');
        await step();
      }
      const out = await settle('fell');
      expect((out.response!.data!.embeds![0] as any).description).toContain('**The party fell.**');
      expect(quest().status).toBe('wiped');
      await step();
      expect((lastPost().embeds![0] as any).description).toContain('The party fell on the road, and nobody came back to Quilzen.');
      expect(one("SELECT COUNT(*) AS n FROM quest_polls WHERE status = 'open'").n).toBe(0);
    });

    it('still owes the thread a post Discord refused, and makes good on it', async () => {
      await gathered(['ana']);
      await run({ type: 'setOut', questId: QUEST, userId: 'dm', isDm: true });
      discord.state.down = true;
      await step();
      expect(one('SELECT COUNT(*) AS n FROM quest_polls').n).toBe(0);
      expect(await nextDue(deps, QUEST)).toBe(clock + 60);
      discord.state.down = false;
      clock += 60;
      await tick(deps, QUEST);
      expect(poll()).toMatchObject({ purpose: 'contract', status: 'open' });
    });

    it('keeps a DM\'s own question apart from the road', async () => {
      await onTheRoad();
      await ask(['Parley', 'Ambush']);
      await vote('ana', '2');
      expect(JSON.parse(poll().result).winner).toBe('2');
      expect(site()).toMatchObject({ depth: 1, status: 'here' });
      expect(quest().status).toBe('underway');
    });
  });

  it('logs everything in order', async () => {
    await gathered(['ana', 'bo']);
    await run({ type: 'leave', questId: QUEST, userId: 'bo' });
    await run({ type: 'setOut', questId: QUEST, userId: 'dm', isDm: true });
    await ask();
    await vote('ana', '1');
    expect(all('SELECT seq, actor_id, type FROM quest_events ORDER BY seq').map((e) => [e.seq, e.actor_id, e.type])).toEqual([
      [1, 'dm', 'quest.opened'],
      [2, 'ana', 'seat.taken'],
      [3, 'bo', 'seat.taken'],
      [4, 'bo', 'seat.left'],
      [5, 'dm', 'quest.setOut'],
      [6, 'dm', 'poll.opened'],
      [7, 'ana', 'ballot.cast'],
      [8, null, 'poll.closed'],
    ]);
  });
});
