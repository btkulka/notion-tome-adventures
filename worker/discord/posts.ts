// What Quilzen Quest posts in Discord, and the ids its buttons carry. A button's
// custom_id is `qq:<verb>:<quest id>[:…]`, which is all the interactions route
// needs to find the quest's room.
import { cast, type Counts, type PollOption, type PollResult } from '../../src/features/quest/polls';
import { contractWords, siteWords, STAGES, type Contract, type Site, type SiteKind } from '../../src/features/quest/road';
import { PARTY_MAX, PARTY_MIN, QUEST_START, type QuestStatus } from '../../src/features/quest/rules';
import type { DiscordMessage } from './rest';

const ROW = 1;
const BUTTON = 2;
const PRIMARY = 1;
const SECONDARY = 2;
const SUCCESS = 3;
const DANGER = 4;
/** Tome's gilt (src/styles/tome.css). */
const GILT = 0xc4a35a;
const EPHEMERAL = 64;

export const INTERACTION = { ping: 1, command: 2, component: 3, form: 5 } as const;
export interface InteractionResponse {
  type: number;
  data?: DiscordMessage & { flags?: number };
}

/** A reply only the person who pressed or typed can see. */
export const whisper = (content: string): InteractionResponse => ({ type: 4, data: { content, flags: EPHEMERAL } });
/** "Thinking…", seen only by them, to be filled in with editOriginal. */
export const thinking = (): InteractionResponse => ({ type: 5, data: { flags: EPHEMERAL } });
/** "Working on it", shown on the post a button or its form belongs to, to be filled in with editOriginal. */
export const working = (): InteractionResponse => ({ type: 6 });
/** Redraws the post the pressed button sits on. */
export const redraw = (message: DiscordMessage): InteractionResponse => ({ type: 7, data: message });

export const buttonId = (verb: 'join' | 'leave' | 'setout' | 'vote' | 'site' | 'seat', questId: string, ...rest: string[]) => ['qq', verb, questId, ...rest].join(':');

/** A seat as the gathering post shows it: the player, and the character they brought. */
export interface SeatLine {
  discordId: string;
  hero: { name: string; race: string; className: string; level: number } | null;
}

const mention = (discordId: string) => `<@${discordId}>`;
const heroWords = (hero: NonNullable<SeatLine['hero']>) => `**${hero.name}**, ${['level', hero.level, hero.race, hero.className].filter(Boolean).join(' ')}`;
const roster = (seats: SeatLine[]) => seats.map((s) => `◆ ${mention(s.discordId)}${s.hero ? ` as ${heroWords(s.hero)}` : ''}`).join('\n');
/** Discord draws this as "in 5 hours" in each reader's own time. */
const relative = (seconds: number) => `<t:${seconds}:R>`;
const button = (label: string, custom_id: string, style: number, disabled = false) => ({ type: BUTTON, label: label.slice(0, 80), custom_id, style, disabled });

/** The post a party gathers on: the seats taken, and the buttons to take or leave one. */
export function gatherPost(quest: { id: string; name: string; status: string }, party: SeatLine[]): DiscordMessage {
  if (quest.status !== 'gathering') {
    return {
      embeds: [{ title: quest.name, color: GILT, description: [`The party is made up, and is choosing its contract in ${QUEST_START}.`, roster(party)].filter(Boolean).join('\n\n') }],
      components: [],
    };
  }
  const seats = `**${party.length} of ${PARTY_MAX}** seats taken.${party.length < PARTY_MIN ? ` A party wants at least ${PARTY_MIN}.` : ''}`;
  return {
    embeds: [{ title: quest.name, color: GILT, description: [`A party gathers in ${QUEST_START}.`, roster(party), seats].filter(Boolean).join('\n\n') }],
    components: [
      {
        type: ROW,
        components: [
          button('Take a seat', buttonId('join', quest.id), PRIMARY, party.length >= PARTY_MAX),
          button('Give up your seat', buttonId('leave', quest.id), SECONDARY),
          button('Post the contracts', buttonId('setout', quest.id), SUCCESS, party.length === 0),
        ],
      },
    ],
  };
}

export interface PollView {
  id: string;
  questId: string;
  question: string;
  options: PollOption[];
  closesAt: number;
  result: PollResult | null;
}

const labelOf = (options: PollOption[], id: string) => options.find((o) => o.id === id)?.label ?? id;

/** How a vote was settled, in a sentence: "A d2 came up 1." */
function tieLine(options: PollOption[], result: PollResult): string {
  if (!result.roll) return '';
  const names = result.tied.map((id) => labelOf(options, id));
  const level = cast(result.counts) === 0 ? 'Nobody chose before the deadline.' : `The vote was level between ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}.`;
  return `${level} A d${result.roll.die} came up ${result.roll.value}.`;
}

/** A vote: the question, the running count and a button per choice. Once closed, the count and what was chosen. */
export function pollPost(poll: PollView, counts: Counts, voters: number): DiscordMessage {
  const lines = poll.options.map((o) => `◆ ${poll.result?.winner === o.id ? `**${o.label}**` : o.label} · ${counts[o.id] ?? 0}${o.detail ? `\n${o.detail}` : ''}`);
  if (poll.result) {
    const footer = [tieLine(poll.options, poll.result), `Chosen: **${labelOf(poll.options, poll.result.winner)}**`].filter(Boolean).join(' ');
    return { embeds: [{ title: poll.question, color: GILT, description: `${lines.join('\n')}\n\n${footer}` }], components: [] };
  }
  return {
    embeds: [{ title: poll.question, color: GILT, description: `${lines.join('\n')}\n\n${cast(counts)} of ${voters} have chosen. Closes ${relative(poll.closesAt)}.` }],
    components: [{ type: ROW, components: poll.options.map((o) => button(o.label, buttonId('vote', poll.questId, poll.id, o.id), SECONDARY)) }],
  };
}

/** The line that tells the thread a vote is over. */
export function resultPost(poll: PollView): DiscordMessage {
  const result = poll.result!;
  const chosen = `**${labelOf(poll.options, result.winner)}**`;
  return {
    content: result.roll ? `${tieLine(poll.options, result)} The party takes ${chosen}.` : `The party chose ${chosen}.`,
    allowed_mentions: { parse: [] },
  };
}

/** A nudge to those who haven't chosen, hung on the vote itself. Only they are pinged. */
export function reminderPost(poll: PollView, messageId: string | null, waitingIds: string[]): DiscordMessage {
  return {
    content: `${waitingIds.map(mention).join(' ')} the party is waiting on your choice: **${poll.question}** Closes ${relative(poll.closesAt)}.`,
    allowed_mentions: { users: waitingIds },
    ...(messageId ? { message_reference: { message_id: messageId, fail_if_not_exists: false } } : {}),
  };
}

export type SiteOutcome = 'won' | 'fled' | 'fell' | 'done';
export interface SiteView extends Pick<Site, 'depth' | 'lane' | 'kind' | 'difficulty'> {
  questId: string;
  outcome: SiteOutcome | null;
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** Sites where blades are drawn, so the party can win, flee or fall. */
export const isFight = (kind: SiteKind) => kind === 'fight' || kind === 'elite' || kind === 'objective';

/** What Tome can say of a site before a narrator or the battle system exists: what it is, and who settles it. */
const SITE_LINES: Record<SiteKind, string> = {
  fight: 'Enemies bar the way. A DM runs this fight and presses how it ended.',
  elite: 'A dangerous enemy bars the way. A DM runs this fight and presses how it ended.',
  event: 'Something happens on the road. A DM runs it.',
  camp: 'A place to rest before going on.',
  cache: 'Something worth taking is here. A DM says what.',
  trader: 'Someone here has goods to sell. A DM runs the trade.',
  objective: 'The end of the road, and what the contract was for. A DM runs it and presses how it ended.',
};
const OUTCOME_LINES: Record<SiteOutcome, string> = {
  won: 'The party won.',
  fled: 'The party fled, and turned back for home.',
  fell: 'The party fell.',
  done: 'The party moved on.',
};

/** The post for the site the party has reached, with the buttons a DM settles it by. Once settled, how it ended. */
export function sitePost(site: SiteView, contract: Contract): DiscordMessage {
  const place = `Stage ${site.depth} of ${STAGES[contract.length]} · ${contract.country}`;
  const description = [SITE_LINES[site.kind], site.outcome ? `**${OUTCOME_LINES[site.outcome]}**` : '', place].filter(Boolean).join('\n\n');
  const press = (label: string, outcome: SiteOutcome, style: number) => button(label, buttonId('site', site.questId, `${site.depth}.${site.lane}`, outcome), style);
  const buttons = isFight(site.kind) ? [press('The party won', 'won', SUCCESS), press('The party fled', 'fled', SECONDARY), press('The party fell', 'fell', DANGER)] : [press('Move on', 'done', PRIMARY)];
  return { embeds: [{ title: capital(siteWords(site)), color: GILT, description }], components: site.outcome ? [] : [{ type: ROW, components: buttons }] };
}

/** The last post of a quest. */
export function summaryPost(quest: { name: string; status: QuestStatus }, contract: Contract | null, cleared: number): DiscordMessage {
  const how =
    quest.status === 'won' ? 'The contract is fulfilled, and the party is back in' : quest.status === 'wiped' ? 'The party fell on the road, and nobody came back to' : 'The party turned back, and is home in';
  const road = contract ? `${contractWords(contract)}. ` : '';
  return { embeds: [{ title: `${quest.name} is over`, color: GILT, description: `${how} ${QUEST_START}.\n\n${road}${cleared} ${cleared === 1 ? 'site' : 'sites'} cleared.` }], allowed_mentions: { parse: [] } };
}

const TEXT_INPUT = 4;
const ONE_LINE = 1;

/** Asks a player who they bring: one line for a D&D Beyond link, filled in with the sheet they brought last. */
export function seatForm(questId: string, link: string | null): { type: number; data: object } {
  return {
    type: 9,
    data: {
      custom_id: buttonId('seat', questId),
      title: 'Take a seat',
      components: [
        {
          type: ROW,
          components: [
            {
              type: TEXT_INPUT,
              custom_id: 'link',
              label: 'Your D&D Beyond character link',
              style: ONE_LINE,
              required: true,
              max_length: 200,
              placeholder: 'https://www.dndbeyond.com/characters/123456789',
              ...(link ? { value: link } : {}),
            },
          ],
        },
      ],
    },
  };
}
