// What can happen in a quest, and what follows from it. Every change to a quest's
// rows is made here, called by the quest's room (./room.ts) one at a time. D1 is
// the record: a change is written first and Discord told after.
//
// act() makes one change. advance() then looks at where the quest stands and posts
// whatever the thread is owed next (the contracts, the ways on, the site the party
// has reached, the end), so a post Discord refused is simply owed still, and
// tick() tries it again.
import { gatherPost, isFight, pollPost, redraw, reminderPost, resultPost, sitePost, summaryPost, type InteractionResponse, type PollView, type SiteOutcome, type SiteView } from '../discord/posts';
import { DiscordError, type DiscordApi } from '../discord/rest';
import { randomSeed } from '../../src/features/maps/gen/prng';
import { cast, MAX_POLL_OPTIONS, pollDice, reminderTimes, remindersDue, resolve, settled, tally, type Counts, type PollOption, type PollResult } from '../../src/features/quest/polls';
import { buildRoad, contractWords, offerContracts, questDice, siteWords, STAGES, type Contract, type Difficulty, type SiteKind } from '../../src/features/quest/road';
import { DEFAULT_TURN_HOURS, isOpen, PARTY_MAX, QUEST_START, TURN_HOURS, type QuestStatus } from '../../src/features/quest/rules';
import { ddbCharacterId, ddbSheetUrl, type DdbSheet } from '../../src/lib/characters';

/** What a quest draws from the campaign's own content. Nothing here is made up when the content is missing. */
export interface QuestLore {
  /** The Environments, by name, a contract of this campaign may be set in. */
  countries(campaignId: string): Promise<string[]>;
  /** Who might offer a contract: the campaign's factions, by name. */
  patrons(campaignId: string): Promise<string[]>;
}

/** Where a hero's sheet is read from. A sheet that can't be read comes back as why, for the player. */
export interface QuestHeroes {
  sheet(ddbId: string): Promise<DdbSheet | { problem: string }>;
}

export interface QuestDeps {
  db: D1Database;
  discord: DiscordApi;
  lore: QuestLore;
  heroes: QuestHeroes;
  /** Unix seconds. */
  now: () => number;
}

interface OpenAction { type: 'open'; questId: string; campaignId: string; userId: string; isDm: boolean; name?: string; turnHours?: number }
/** `sit` asks for a seat (the answer is the form to fill in); `join` takes it with the D&D Beyond link from that form. */
interface SeatAction { type: 'sit' | 'join' | 'leave'; questId: string; userId: string; link?: string }
interface SetOutAction { type: 'setOut'; questId: string; userId: string; isDm: boolean }
interface OpenPollAction { type: 'openPoll'; questId: string; userId: string; isDm: boolean; question: string; options: PollOption[] }
interface VoteAction { type: 'vote'; questId: string; userId: string; pollId: string; optionId: string }
/** `site` is "<depth>.<lane>", as the button carries it. */
interface SiteAction { type: 'site'; questId: string; userId: string; isDm: boolean; site: string; outcome: string }
export type QuestAction = OpenAction | SeatAction | SetOutAction | OpenPollAction | VoteAction | SiteAction;

/**
 * `response` redraws the post a button sits on. `message` is for the one person
 * who acted: the reply to their command, or why their button did nothing.
 */
export interface Outcome {
  response?: InteractionResponse;
  message?: string;
  /** Ask the player for their character: the form, filled in with the sheet they last brought. */
  form?: { link: string | null };
}

interface QuestRow {
  id: string;
  campaign_id: string;
  name: string;
  seed: number;
  status: QuestStatus;
  turn_hours: number;
  thread_id: string | null;
  gather_message_id: string | null;
  contract: string | null;
  site_id: string | null;
  summary_message_id: string | null;
}

type PollPurpose = 'choice' | 'contract' | 'path';

interface PollRow {
  id: string;
  quest_id: string;
  seq: number;
  question: string;
  options: string;
  purpose: PollPurpose;
  payload: string | null;
  message_id: string | null;
  status: 'open' | 'closed';
  opened_at: number;
  closes_at: number;
  reminders_sent: number;
  result: string | null;
  announced: number;
}

interface SiteRow {
  id: string;
  quest_id: string;
  depth: number;
  lane: number;
  kind: SiteKind;
  difficulty: Difficulty | null;
  next: string;
  status: 'ahead' | 'here' | 'cleared';
  outcome: SiteOutcome | null;
  message_id: string | null;
}

interface Seat {
  userId: string;
  discordId: string;
  /** The character in the seat. */
  hero: { name: string; race: string; className: string; level: number } | null;
}

/** After Discord refuses a post, how long before the room tries again. */
const RETRY_SECONDS = 60;
/** The quest's dice streams (road.ts questDice): one for the contracts on offer, one for the road. */
const CONTRACT_DICE = 1;
const ROAD_DICE = 2;
/** On a vote for the way on, the option that isn't a road. */
const TURN_BACK = 'back';
const QUEST_COLUMNS = 'id, campaign_id, name, seed, status, turn_hours, thread_id, gather_message_id, contract, site_id, summary_message_id';
const POLL_COLUMNS = 'id, quest_id, seq, question, options, purpose, payload, message_id, status, opened_at, closes_at, reminders_sent, result, announced';
const SITE_COLUMNS = 'id, quest_id, depth, lane, kind, difficulty, next, status, outcome, message_id';

const loadQuest = (db: D1Database, id: string) => db.prepare(`SELECT ${QUEST_COLUMNS} FROM quests WHERE id = ?`).bind(id).first<QuestRow>();
const loadSite = (db: D1Database, id: string) => db.prepare(`SELECT ${SITE_COLUMNS} FROM quest_sites WHERE id = ?`).bind(id).first<SiteRow>();
const siteId = (questId: string, depth: number, lane: number) => `${questId}:${depth}.${lane}`;
const contractOf = (quest: QuestRow) => (quest.contract ? (JSON.parse(quest.contract) as Contract) : null);
const siteView = (site: SiteRow): SiteView => ({ questId: site.quest_id, depth: site.depth, lane: site.lane, kind: site.kind, difficulty: site.difficulty, outcome: site.outcome });

async function seatsOf(db: D1Database, questId: string): Promise<Seat[]> {
  const { results } = await db
    .prepare(
      `SELECT s.user_id, u.discord_id, c.name, c.race, c.class_name, c.level
         FROM quest_seats s JOIN users u ON u.id = s.user_id LEFT JOIN characters c ON c.id = s.character_id
        WHERE s.quest_id = ? ORDER BY s.joined_at, s.rowid`
    )
    .bind(questId)
    .all<{ user_id: string; discord_id: string; name: string | null; race: string | null; class_name: string | null; level: number | null }>();
  return results.map((r) => ({
    userId: r.user_id,
    discordId: r.discord_id,
    hero: r.name === null ? null : { name: r.name, race: r.race ?? '', className: r.class_name ?? '', level: r.level ?? 1 },
  }));
}

const discordIds = (seats: Seat[]) => seats.map((s) => s.discordId);

/** The next line of the quest's log. `actorId` is null when Tome acted by itself. */
function event({ db, now }: QuestDeps, questId: string, actorId: string | null, type: string, data: object = {}): D1PreparedStatement {
  return db
    .prepare('INSERT INTO quest_events (quest_id, seq, at, actor_id, type, data) SELECT ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ? FROM quest_events WHERE quest_id = ?')
    .bind(questId, now(), actorId, type, JSON.stringify(data), questId);
}

const optionsOf = (poll: PollRow) => JSON.parse(poll.options) as PollOption[];

const view = (poll: PollRow): PollView => ({
  id: poll.id,
  questId: poll.quest_id,
  question: poll.question,
  options: optionsOf(poll),
  closesAt: poll.closes_at,
  result: poll.result ? (JSON.parse(poll.result) as PollResult) : null,
});

/** The count so far. Only those still seated count: a ballot leaves with its seat. */
async function countsOf(db: D1Database, poll: PollRow): Promise<Counts> {
  const { results } = await db
    .prepare('SELECT b.option_id FROM quest_ballots b JOIN quest_seats s ON s.quest_id = ? AND s.user_id = b.user_id WHERE b.poll_id = ?')
    .bind(poll.quest_id, poll.id)
    .all<{ option_id: string }>();
  return tally(
    optionsOf(poll),
    results.map((r) => r.option_id)
  );
}

async function open(deps: QuestDeps, a: OpenAction): Promise<Outcome> {
  const { db, discord, now } = deps;
  if (!a.isDm) return { message: 'Only a DM can gather a party.' };
  const link = await db.prepare('SELECT channel_id FROM campaign_discord WHERE campaign_id = ?').bind(a.campaignId).first<{ channel_id: string }>();
  if (!link) return { message: 'Quilzen Quest has no channel yet. Run /quest setup in the one it should live in.' };
  const playing = () =>
    db.prepare("SELECT name, thread_id FROM quests WHERE campaign_id = ? AND status IN ('gathering', 'underway')").bind(a.campaignId).first<{ name: string; thread_id: string | null }>();
  const stillPlaying = (q: { name: string; thread_id: string | null }): Outcome => ({
    message: `${q.name} is still being played${q.thread_id ? ` in <#${q.thread_id}>` : ''}. One quest at a time.`,
  });
  const current = await playing();
  if (current) return stillPlaying(current);

  const { n } = (await db.prepare('SELECT COUNT(*) AS n FROM quests WHERE campaign_id = ?').bind(a.campaignId).first<{ n: number }>())!;
  const quest = {
    id: a.questId,
    campaign_id: a.campaignId,
    name: a.name?.trim().slice(0, 80) || `Quest ${n + 1}`,
    seed: randomSeed(),
    status: 'gathering' as QuestStatus,
    turn_hours: (TURN_HOURS as readonly number[]).includes(a.turnHours ?? NaN) ? a.turnHours! : DEFAULT_TURN_HOURS,
  };
  // The row first: the one-quest-at-a-time index settles two DMs opening at once.
  try {
    await db
      .prepare('INSERT INTO quests (id, campaign_id, name, seed, turn_hours, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(quest.id, quest.campaign_id, quest.name, quest.seed, quest.turn_hours, a.userId, now(), now())
      .run();
  } catch (err) {
    const winner = await playing();
    if (winner) return stillPlaying(winner);
    throw err;
  }
  try {
    const thread = await discord.createThread(link.channel_id, quest.name);
    const post = await discord.post(thread.id, gatherPost(quest, []));
    await db.batch([
      db.prepare('UPDATE quests SET thread_id = ?, gather_message_id = ? WHERE id = ?').bind(thread.id, post.id, quest.id),
      event(deps, quest.id, a.userId, 'quest.opened', { name: quest.name, turnHours: quest.turn_hours }),
    ]);
    return { message: `${quest.name} is gathering in <#${thread.id}>.` };
  } catch (err) {
    // A quest nobody can see is worse than none, and it would block the next one.
    await db.prepare('DELETE FROM quests WHERE id = ?').bind(quest.id).run();
    throw err;
  }
}

/** Why this player can't take a seat right now, if they can't. */
function noSeat(quest: QuestRow | null, seats: Seat[], userId: string): string | null {
  if (!quest) return 'That quest is gone.';
  if (quest.status !== 'gathering') return 'This party is already made up.';
  if (seats.some((s) => s.userId === userId)) return 'You already have a seat. Give it up first to bring someone else.';
  if (seats.length >= PARTY_MAX) return `All ${PARTY_MAX} seats are taken.`;
  return null;
}

/** A player asks for a seat. If there is one, they are asked who they bring, offered the sheet they brought last. */
async function sit({ db }: QuestDeps, a: SeatAction): Promise<Outcome> {
  const quest = await loadQuest(db, a.questId);
  const refusal = noSeat(quest, quest ? await seatsOf(db, quest.id) : [], a.userId);
  if (refusal) return { message: refusal };
  const last = await db
    .prepare('SELECT ddb_id FROM characters WHERE campaign_id = ? AND owner_id = ? AND ddb_id IS NOT NULL ORDER BY updated_at DESC, rowid DESC LIMIT 1')
    .bind(quest!.campaign_id, a.userId)
    .first<{ ddb_id: string }>();
  return { form: { link: last ? ddbSheetUrl(last.ddb_id) : null } };
}

/** A player takes a seat with a character from D&D Beyond. The sheet is read now, so the party's levels are as it stands. */
async function join(deps: QuestDeps, a: SeatAction): Promise<Outcome> {
  const { db, heroes, now } = deps;
  const quest = await loadQuest(db, a.questId);
  const refusal = noSeat(quest, quest ? await seatsOf(db, quest.id) : [], a.userId);
  if (!quest || refusal) return { message: refusal ?? 'That quest is gone.' };
  const ddbId = ddbCharacterId(a.link ?? '');
  if (!ddbId) return { message: 'That is not a D&D Beyond character link. One looks like https://www.dndbeyond.com/characters/123456789.' };

  const known = await db.prepare('SELECT id, owner_id, name FROM characters WHERE campaign_id = ? AND ddb_id = ?').bind(quest.campaign_id, ddbId).first<{ id: string; owner_id: string | null; name: string }>();
  if (known?.owner_id && known.owner_id !== a.userId) return { message: `${known.name} is already another player's character.` };
  const sheet = await heroes.sheet(ddbId);
  if ('problem' in sheet) return { message: sheet.problem };
  const name = sheet.name || 'Unnamed character';
  // Only a character new to the campaign is held to the starting level: the rest earned theirs here.
  const rule = await db.prepare('SELECT start_level FROM campaign_discord WHERE campaign_id = ?').bind(quest.campaign_id).first<{ start_level: number | null }>();
  if (!known && rule?.start_level && sheet.level !== rule.start_level) {
    return { message: `A character new to ${QUEST_START} starts at level ${rule.start_level}. ${name} is level ${sheet.level}.` };
  }

  const characterId = known?.id ?? crypto.randomUUID();
  await db.batch([
    // Taking a seat is how a player joins the campaign: being in the channel is the invitation.
    db.prepare("INSERT INTO campaign_members (campaign_id, user_id, role) VALUES (?, ?, 'player') ON CONFLICT (campaign_id, user_id) DO NOTHING").bind(quest.campaign_id, a.userId),
    known
      ? db
          .prepare('UPDATE characters SET owner_id = ?, name = ?, race = ?, class_name = ?, level = ?, portrait_url = ?, darkvision = ?, active = 1, ddb_synced_at = ?, updated_at = ? WHERE id = ?')
          .bind(a.userId, name, sheet.race, sheet.characterClass, sheet.level, sheet.portraitUrl, sheet.darkvision, now(), now(), characterId)
      : db
          .prepare(
            `INSERT INTO characters (id, campaign_id, owner_id, name, race, class_name, level, portrait_url, darkvision, ddb_id, ddb_synced_at, created_by, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(characterId, quest.campaign_id, a.userId, name, sheet.race, sheet.characterClass, sheet.level, sheet.portraitUrl, sheet.darkvision, ddbId, now(), a.userId, now(), now()),
    db.prepare('INSERT INTO quest_seats (quest_id, user_id, character_id, joined_at) VALUES (?, ?, ?, ?)').bind(quest.id, a.userId, characterId, now()),
    event(deps, quest.id, a.userId, 'seat.taken', { character: characterId, name, level: sheet.level }),
  ]);
  return { response: redraw(gatherPost(quest, await seatsOf(db, quest.id))) };
}

async function leave(deps: QuestDeps, a: SeatAction): Promise<Outcome> {
  const { db } = deps;
  const quest = await loadQuest(db, a.questId);
  if (!quest) return { message: 'That quest is gone.' };
  if (quest.status !== 'gathering') return { message: 'This party is already made up.' };
  const seats = await seatsOf(db, quest.id);
  if (!seats.some((s) => s.userId === a.userId)) return { message: 'You have no seat to give up.' };
  await db.batch([db.prepare('DELETE FROM quest_seats WHERE quest_id = ? AND user_id = ?').bind(quest.id, a.userId), event(deps, quest.id, a.userId, 'seat.left')]);
  return { response: redraw(gatherPost(quest, seats.filter((s) => s.userId !== a.userId))) };
}

/** The DM closes the party. The contracts go up next (advance). */
async function setOut(deps: QuestDeps, a: SetOutAction): Promise<Outcome> {
  const { db, lore, now } = deps;
  if (!a.isDm) return { message: 'Only a DM can close the party.' };
  const quest = await loadQuest(db, a.questId);
  if (!quest) return { message: 'That quest is gone.' };
  if (quest.status !== 'gathering') return { message: 'This party is already made up.' };
  const seats = await seatsOf(db, quest.id);
  if (seats.length === 0) return { message: 'Nobody has taken a seat yet.' };
  // Checked before the party is closed: with no country there is no contract to offer.
  if ((await lore.countries(quest.campaign_id)).length === 0) {
    return { message: 'Tome has no Environments to set a contract in. Import them, or check the ones named with /quest setup.' };
  }
  await db.batch([
    db.prepare("UPDATE quests SET status = 'underway', updated_at = ? WHERE id = ?").bind(now(), quest.id),
    event(deps, quest.id, a.userId, 'quest.setOut', { seats: seats.length }),
  ]);
  return { response: redraw(gatherPost({ ...quest, status: 'underway' }, seats)) };
}

interface PollSpec {
  question: string;
  options: PollOption[];
  purpose: PollPurpose;
  payload?: unknown[];
  /** Who asked; null when the quest itself did. */
  actorId: string | null;
}

/** Writes a vote, posts it in the thread and logs it. Nothing is kept if Discord refuses the post. */
async function postPoll(deps: QuestDeps, quest: QuestRow, voters: number, spec: PollSpec): Promise<PollRow> {
  const { db, discord, now } = deps;
  const { seq } = (await db.prepare('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM quest_polls WHERE quest_id = ?').bind(quest.id).first<{ seq: number }>())!;
  const poll: PollRow = {
    id: crypto.randomUUID(),
    quest_id: quest.id,
    seq,
    question: spec.question,
    options: JSON.stringify(spec.options),
    purpose: spec.purpose,
    payload: spec.payload ? JSON.stringify(spec.payload) : null,
    message_id: null,
    status: 'open',
    opened_at: now(),
    closes_at: now() + Math.max(1, Math.round(quest.turn_hours * 3600)),
    reminders_sent: 0,
    result: null,
    announced: 0,
  };
  await db
    .prepare('INSERT INTO quest_polls (id, quest_id, seq, question, options, purpose, payload, opened_at, closes_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(poll.id, poll.quest_id, poll.seq, poll.question, poll.options, poll.purpose, poll.payload, poll.opened_at, poll.closes_at)
    .run();
  try {
    const post = await discord.post(quest.thread_id!, pollPost(view(poll), tally(spec.options, []), voters));
    await db.batch([
      db.prepare('UPDATE quest_polls SET message_id = ? WHERE id = ?').bind(post.id, poll.id),
      event(deps, quest.id, spec.actorId, 'poll.opened', { pollId: poll.id, purpose: poll.purpose, question: poll.question, options: spec.options, closesAt: poll.closes_at }),
    ]);
    return { ...poll, message_id: post.id };
  } catch (err) {
    await db.prepare('DELETE FROM quest_polls WHERE id = ?').bind(poll.id).run();
    throw err;
  }
}

/** A DM's own question to the party. */
async function openPoll(deps: QuestDeps, a: OpenPollAction): Promise<Outcome> {
  const { db } = deps;
  if (!a.isDm) return { message: 'Only a DM can put a choice to the party.' };
  const quest = await loadQuest(db, a.questId);
  if (!quest || !isOpen(quest.status) || !quest.thread_id) return { message: 'No quest is being played here.' };
  const question = a.question.trim();
  if (!question) return { message: 'A choice needs a question.' };
  if (a.options.length < 2) return { message: 'A choice needs at least two options, separated by |.' };
  if (a.options.length > MAX_POLL_OPTIONS) return { message: `A choice can have at most ${MAX_POLL_OPTIONS} options.` };
  if (a.options.some((o) => o.label.length > 80)) return { message: 'Each option has to fit on a button: 80 characters at most.' };
  const seats = await seatsOf(db, quest.id);
  if (seats.length === 0) return { message: 'Nobody has taken a seat yet, so there is nobody to ask.' };
  const poll = await postPoll(deps, quest, seats.length, { question, options: a.options, purpose: 'choice', actorId: a.userId });
  return { message: `The party has been asked. The vote closes <t:${poll.closes_at}:R>, or sooner once the result can't change.` };
}

/** What a closed vote sets in motion: the contract taken and its road laid, or the party moved to the site it chose. */
function consequences(deps: QuestDeps, quest: QuestRow, poll: PollRow, result: PollResult): D1PreparedStatement[] {
  const { db, now } = deps;
  if (poll.purpose === 'choice' || !poll.payload) return [];
  const chosen = (JSON.parse(poll.payload) as unknown[])[optionsOf(poll).findIndex((o) => o.id === result.winner)];
  if (poll.purpose === 'contract') {
    const contract = chosen as Contract;
    return [
      db.prepare('UPDATE quests SET contract = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(contract), now(), quest.id),
      ...buildRoad(questDice(quest.seed, ROAD_DICE), contract).map((s) =>
        db
          .prepare('INSERT INTO quest_sites (id, quest_id, depth, lane, kind, difficulty, next) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .bind(siteId(quest.id, s.depth, s.lane), quest.id, s.depth, s.lane, s.kind, s.difficulty, JSON.stringify(s.next))
      ),
      event(deps, quest.id, null, 'contract.taken', contract),
    ];
  }
  if (chosen === TURN_BACK) {
    return [db.prepare("UPDATE quests SET status = 'retreated', updated_at = ? WHERE id = ?").bind(now(), quest.id), event(deps, quest.id, null, 'quest.retreated', { from: quest.site_id })];
  }
  return [
    db.prepare("UPDATE quest_sites SET status = 'here' WHERE id = ?").bind(chosen),
    db.prepare('UPDATE quests SET site_id = ?, updated_at = ? WHERE id = ?').bind(chosen, now(), quest.id),
    event(deps, quest.id, null, 'site.reached', { site: chosen }),
  ];
}

/** Counts the vote, rolls a tie, and writes the result with what follows from it. The thread hears from announce(). */
async function close(deps: QuestDeps, quest: QuestRow, poll: PollRow): Promise<PollRow> {
  const { db, now } = deps;
  const result = resolve(optionsOf(poll), await countsOf(db, poll), pollDice(quest.seed, poll.seq));
  const closed: PollRow = { ...poll, status: 'closed', result: JSON.stringify(result) };
  await db.batch([
    db.prepare("UPDATE quest_polls SET status = 'closed', result = ?, closed_at = ? WHERE id = ? AND status = 'open'").bind(closed.result, now(), poll.id),
    event(deps, quest.id, null, 'poll.closed', { pollId: poll.id, ...result }),
    ...consequences(deps, quest, poll, result),
  ]);
  return closed;
}

/**
 * Tells the thread a closed vote's result: the vote's own post redrawn (unless the
 * button press that closed it is already doing that) and a line under it. Left
 * unannounced when Discord refuses, for tick() to try again.
 */
async function announce(deps: QuestDeps, quest: QuestRow, poll: PollRow, redrawn = false): Promise<void> {
  const { db, discord } = deps;
  if (!quest.thread_id) return;
  const shown = view(poll);
  try {
    if (!redrawn && poll.message_id) await discord.edit(quest.thread_id, poll.message_id, pollPost(shown, shown.result!.counts, 0));
    await discord.post(quest.thread_id, resultPost(shown));
    await db.prepare('UPDATE quest_polls SET announced = 1 WHERE id = ?').bind(poll.id).run();
  } catch (err) {
    if (!(err instanceof DiscordError)) throw err;
    console.error(`Quest ${quest.id}: vote ${poll.id} closed, but Discord would not take the result:`, err.message);
  }
}

async function vote(deps: QuestDeps, a: VoteAction): Promise<Outcome> {
  const { db, now } = deps;
  const quest = await loadQuest(db, a.questId);
  const poll = await db.prepare(`SELECT ${POLL_COLUMNS} FROM quest_polls WHERE id = ?`).bind(a.pollId).first<PollRow>();
  if (!quest || !poll || poll.quest_id !== quest.id) return { message: 'That vote is gone.' };
  if (poll.status !== 'open') return { message: 'That vote has closed.' };
  const seats = await seatsOf(db, quest.id);
  if (!seats.some((s) => s.userId === a.userId)) return { message: 'Only the party votes. Seats are taken while a quest gathers.' };
  if (!optionsOf(poll).some((o) => o.id === a.optionId)) return { message: 'That is not one of the choices.' };
  if (poll.closes_at <= now()) {
    // The deadline passed before the room's alarm got to it.
    await announce(deps, quest, await close(deps, quest, poll));
    return { message: 'That vote closed before your choice arrived.' };
  }

  await db.batch([
    db
      .prepare('INSERT INTO quest_ballots (poll_id, user_id, option_id, cast_at) VALUES (?, ?, ?, ?) ON CONFLICT (poll_id, user_id) DO UPDATE SET option_id = excluded.option_id, cast_at = excluded.cast_at')
      .bind(poll.id, a.userId, a.optionId, now()),
    event(deps, quest.id, a.userId, 'ballot.cast', { pollId: poll.id, option: a.optionId }),
  ]);
  const counts = await countsOf(db, poll);
  if (!settled(optionsOf(poll), counts, seats.length)) return { response: redraw(pollPost(view(poll), counts, seats.length)) };

  const closed = await close(deps, quest, poll);
  await announce(deps, quest, closed, true);
  return { response: redraw(pollPost(view(closed), counts, seats.length)) };
}

/** A DM says how the site the party stands on ended. Until the battle system exists, fights are settled this way. */
async function settle(deps: QuestDeps, a: SiteAction): Promise<Outcome> {
  const { db, now } = deps;
  if (!a.isDm) return { message: 'Only a DM can say how it ended.' };
  const quest = await loadQuest(db, a.questId);
  if (!quest) return { message: 'That quest is gone.' };
  const site = await loadSite(db, `${quest.id}:${a.site}`);
  const contract = contractOf(quest);
  if (!site || !contract || quest.status !== 'underway' || quest.site_id !== site.id || site.status !== 'here') return { message: 'The party is no longer there.' };
  const allowed: SiteOutcome[] = isFight(site.kind) ? ['won', 'fled', 'fell'] : ['done'];
  const outcome = allowed.find((o) => o === a.outcome);
  if (!outcome) return { message: 'That is not a way this could end.' };

  const ended: QuestStatus | null = outcome === 'fled' ? 'retreated' : outcome === 'fell' ? 'wiped' : site.kind === 'objective' ? 'won' : null;
  await db.batch([
    // A site the party fled or fell at is never cleared.
    db.prepare('UPDATE quest_sites SET status = ?, outcome = ? WHERE id = ?').bind(outcome === 'won' || outcome === 'done' ? 'cleared' : 'here', outcome, site.id),
    event(deps, quest.id, a.userId, 'site.settled', { site: site.id, kind: site.kind, outcome }),
    ...(ended ? [db.prepare('UPDATE quests SET status = ?, updated_at = ? WHERE id = ?').bind(ended, now(), quest.id), event(deps, quest.id, null, `quest.${ended}`)] : []),
  ]);
  return { response: redraw(sitePost({ ...siteView(site), outcome }, contract)) };
}

async function remind(deps: QuestDeps, quest: QuestRow, poll: PollRow, due: number): Promise<void> {
  const { db, discord } = deps;
  const { results } = await db.prepare('SELECT user_id FROM quest_ballots WHERE poll_id = ?').bind(poll.id).all<{ user_id: string }>();
  const chosen = new Set(results.map((r) => r.user_id));
  const waiting = (await seatsOf(db, quest.id)).filter((s) => !chosen.has(s.userId));
  try {
    if (waiting.length && quest.thread_id) await discord.post(quest.thread_id, reminderPost(view(poll), poll.message_id, discordIds(waiting)));
    await db.prepare('UPDATE quest_polls SET reminders_sent = ? WHERE id = ?').bind(due, poll.id).run();
  } catch (err) {
    if (!(err instanceof DiscordError)) throw err;
    console.error(`Quest ${quest.id}: Discord would not take a reminder for vote ${poll.id}:`, err.message);
  }
}

/** One change to a quest. Discord refusing is reported to whoever acted, not thrown. Follow it with advance(). */
export async function act(deps: QuestDeps, action: QuestAction): Promise<Outcome> {
  try {
    switch (action.type) {
      case 'open':
        return await open(deps, action);
      case 'sit':
        return await sit(deps, action);
      case 'join':
        return await join(deps, action);
      case 'leave':
        return await leave(deps, action);
      case 'setOut':
        return await setOut(deps, action);
      case 'openPoll':
        return await openPoll(deps, action);
      case 'vote':
        return await vote(deps, action);
      case 'site':
        return await settle(deps, action);
    }
  } catch (err) {
    if (err instanceof DiscordError) return { message: `Discord refused that: ${err.message}.` };
    throw err;
  }
}

/** What the thread is owed next, going by where the quest stands. */
type Owed = { kind: 'contracts' } | { kind: 'ways'; from: SiteRow | null } | { kind: 'site'; site: SiteRow } | { kind: 'summary' };

async function owed(db: D1Database, quest: QuestRow): Promise<Owed | null> {
  if (!quest.thread_id || quest.status === 'gathering' || quest.status === 'abandoned') return null;
  if (!isOpen(quest.status)) return quest.summary_message_id ? null : { kind: 'summary' };
  const deciding = await db.prepare("SELECT 1 FROM quest_polls WHERE quest_id = ? AND status = 'open' AND purpose IN ('contract', 'path')").bind(quest.id).first();
  if (!quest.contract) return deciding ? null : { kind: 'contracts' };
  if (!quest.site_id) return deciding ? null : { kind: 'ways', from: null };
  const site = await loadSite(db, quest.site_id);
  if (!site) return null;
  if (site.status === 'here') return site.message_id || site.outcome ? null : { kind: 'site', site };
  return deciding ? null : { kind: 'ways', from: site };
}

/**
 * Posts the next thing the thread is owed, if anything: the contracts once the
 * party is made up, the ways on, the site it has reached, the end. Safe to call
 * at any time; when Discord refuses, the post stays owed.
 */
export async function advance(deps: QuestDeps, questId: string): Promise<void> {
  const { db, discord, lore } = deps;
  const quest = await loadQuest(db, questId);
  if (!quest) return;
  const next = await owed(db, quest);
  if (!next) return;
  const thread = quest.thread_id!;
  try {
    switch (next.kind) {
      case 'contracts': {
        const offers = offerContracts(questDice(quest.seed, CONTRACT_DICE), await lore.countries(quest.campaign_id), await lore.patrons(quest.campaign_id));
        if (offers.length === 0) {
          console.error(`Quest ${quest.id}: no Environments to set a contract in, so none can be offered.`);
          return;
        }
        const options = offers.map((c, i) => ({ id: String(i + 1), label: contractWords(c).slice(0, 80), ...(c.patron ? { detail: `Offered by ${c.patron}.` } : {}) }));
        await postPoll(deps, quest, (await seatsOf(db, quest.id)).length, { question: `Which contract does the party take in ${QUEST_START}?`, options, purpose: 'contract', payload: offers, actorId: null });
        break;
      }
      case 'ways': {
        const lanes = next.from ? (JSON.parse(next.from.next) as number[]) : null;
        const { results } = await db.prepare(`SELECT ${SITE_COLUMNS} FROM quest_sites WHERE quest_id = ? AND depth = ? ORDER BY lane`).bind(quest.id, (next.from?.depth ?? 0) + 1).all<SiteRow>();
        const ahead = results.filter((s) => !lanes || lanes.includes(s.lane));
        const options: PollOption[] = [...ahead.map((s, i) => ({ id: String(i + 1), label: `Road ${i + 1}: ${siteWords(s)}` })), { id: String(ahead.length + 1), label: `Turn back for ${QUEST_START}` }];
        await postPoll(deps, quest, (await seatsOf(db, quest.id)).length, {
          question: next.from ? 'Which way on?' : `Which road out of ${QUEST_START}?`,
          options,
          purpose: 'path',
          payload: [...ahead.map((s) => s.id), TURN_BACK],
          actorId: null,
        });
        break;
      }
      case 'site': {
        const post = await discord.post(thread, sitePost(siteView(next.site), contractOf(quest)!));
        await db.prepare('UPDATE quest_sites SET message_id = ? WHERE id = ?').bind(post.id, next.site.id).run();
        break;
      }
      case 'summary': {
        const { n } = (await db.prepare("SELECT COUNT(*) AS n FROM quest_sites WHERE quest_id = ? AND status = 'cleared'").bind(quest.id).first<{ n: number }>())!;
        const post = await discord.post(thread, summaryPost(quest, contractOf(quest), n));
        await db.prepare('UPDATE quests SET summary_message_id = ? WHERE id = ?').bind(post.id, quest.id).run();
        break;
      }
    }
  } catch (err) {
    if (!(err instanceof DiscordError)) throw err;
    console.error(`Quest ${quest.id}: Discord would not take the next post (${next.kind}):`, err.message);
  }
}

/** What the room does when its alarm rings: reminders that are due, votes past their deadline, and anything Discord hasn't heard. */
export async function tick(deps: QuestDeps, questId: string): Promise<void> {
  const { db, now } = deps;
  const quest = await loadQuest(db, questId);
  if (!quest) return;
  const { results } = await db.prepare(`SELECT ${POLL_COLUMNS} FROM quest_polls WHERE quest_id = ? AND (status = 'open' OR announced = 0) ORDER BY seq`).bind(questId).all<PollRow>();
  for (const poll of results) {
    if (poll.status === 'closed') await announce(deps, quest, poll);
    else if (poll.closes_at <= now()) await announce(deps, quest, await close(deps, quest, poll));
    else {
      const due = remindersDue(poll.opened_at, poll.closes_at, now());
      if (due > poll.reminders_sent) await remind(deps, quest, poll, due);
    }
  }
  await advance(deps, questId);
}

/** When the room's alarm should next ring, in unix seconds; null when the quest is waiting on nothing. */
export async function nextDue({ db, now }: QuestDeps, questId: string): Promise<number | null> {
  const { results } = await db
    .prepare("SELECT status, opened_at, closes_at, reminders_sent FROM quest_polls WHERE quest_id = ? AND (status = 'open' OR announced = 0)")
    .bind(questId)
    .all<Pick<PollRow, 'status' | 'opened_at' | 'closes_at' | 'reminders_sent'>>();
  let due: number | null = null;
  const sooner = (at: number) => {
    // Already due means the last try couldn't reach Discord: wait before trying again.
    const next = at <= now() ? now() + RETRY_SECONDS : at;
    due = due === null ? next : Math.min(due, next);
  };
  for (const poll of results) sooner(poll.status === 'closed' ? 0 : Math.min(poll.closes_at, reminderTimes(poll.opened_at, poll.closes_at)[poll.reminders_sent] ?? Infinity));
  const quest = await loadQuest(db, questId);
  if (quest && (await owed(db, quest))) sooner(0);
  return due;
}

/** The open quest played in this channel or thread, if any. */
export async function questIn(db: D1Database, channelId: string): Promise<{ id: string; campaignId: string } | null> {
  const row = await db
    .prepare(
      `SELECT q.id, q.campaign_id FROM quests q LEFT JOIN campaign_discord d ON d.campaign_id = q.campaign_id
        WHERE q.status IN ('gathering', 'underway') AND (q.thread_id = ? OR d.channel_id = ?)`
    )
    .bind(channelId, channelId)
    .first<{ id: string; campaign_id: string }>();
  return row ? { id: row.id, campaignId: row.campaign_id } : null;
}

/** Where a quest stands, for `/quest status`. */
export async function standing({ db }: Pick<QuestDeps, 'db'>, questId: string): Promise<string> {
  const quest = await loadQuest(db, questId);
  if (!quest) return 'That quest is gone.';
  const seats = await seatsOf(db, quest.id);
  const lines = [`**${quest.name}** · ${quest.status === 'gathering' ? 'gathering' : 'under way'}, ${seats.length} of ${PARTY_MAX} seats${quest.thread_id ? ` · <#${quest.thread_id}>` : ''}`];
  if (seats.length) lines.push(seats.map((s) => `◆ <@${s.discordId}>${s.hero ? ` as **${s.hero.name}**, level ${s.hero.level}` : ''}`).join('\n'));
  const contract = contractOf(quest);
  if (contract) lines.push(`Contract: ${contractWords(contract)}${contract.patron ? `, offered by ${contract.patron}` : ''}`);
  const site = quest.site_id ? await loadSite(db, quest.site_id) : null;
  if (contract) lines.push(site ? `The party is at stage ${site.depth} of ${STAGES[contract.length]}: ${siteWords(site)}.` : `The party is still in ${QUEST_START}.`);
  const { results } = await db.prepare(`SELECT ${POLL_COLUMNS} FROM quest_polls WHERE quest_id = ? AND status = 'open' ORDER BY seq`).bind(quest.id).all<PollRow>();
  for (const poll of results) lines.push(`Open vote: **${poll.question}** · ${cast(await countsOf(db, poll))} of ${seats.length} have chosen · closes <t:${poll.closes_at}:R>`);
  if (!results.length) lines.push(site?.status === 'here' ? 'Waiting on a DM to say how this ends.' : 'Nothing is waiting on the party.');
  return lines.join('\n');
}
