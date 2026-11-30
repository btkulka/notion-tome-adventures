/* eslint-disable @typescript-eslint/no-explicit-any -- interactions are Discord's untyped JSON. */
// Discord's side of Quilzen Quest. Discord sends every slash command and button
// press here as a web request, so there is no bot process to keep running.
//
// This is the one route whose caller is not a signed-in browser. The signature
// proves the request is Discord's (./verify.ts), and the Discord account inside it
// becomes the same Tome user that signing in would give. Discord wants an answer
// within three seconds: buttons answer at once by redrawing their post, and
// commands that post to the channel answer "thinking…" and are filled in after.
import { Hono, type Context } from 'hono';
import { saveDiscordUser, type DiscordUser } from '../auth';
import { ContentClient } from '../content/client';
import type { Env } from '../env';
import { NotionError } from '../notion/client';
import { environmentNames } from '../quest/lore';
import { questIn, standing, type QuestAction } from '../quest/quest';
import { questAct } from '../quest/room';
import type { AppEnv } from '../types';
import { parseOptions } from '../../src/features/quest/polls';
import { QUEST_CAMPAIGN, QUEST_START } from '../../src/features/quest/rules';
import { INTERACTION, seatForm, thinking, whisper, working, type InteractionResponse } from './posts';
import { editOriginal, followUp } from './rest';
import { verifyInteraction } from './verify';

/** Discord's channel types for threads: a quest's home is a channel, and each quest gets a thread in it. */
const THREAD_TYPES = [10, 11, 12];

interface Caller {
  id: string;
  isDm: boolean;
}

async function callerOf(db: D1Database, interaction: any): Promise<Caller | null> {
  const who: DiscordUser | undefined = interaction.member?.user ?? interaction.user;
  if (!who?.id || !who.username) return null;
  const id = await saveDiscordUser(db, who);
  const dm = await db.prepare('SELECT 1 FROM dm_allowlist WHERE discord_id = ?').bind(who.id).first();
  return { id, isDm: !!dm };
}

/** The Quilzen Quest campaign's id in the content store, made on first use. */
async function questCampaign(db: D1Database): Promise<string> {
  const content = new ContentClient(db);
  const found = await content.databases.queryAll({ database_id: 'campaigns', filter: { property: 'Campaign', title: { equals: QUEST_CAMPAIGN } } });
  if (found.results.length) return found.results[0].id;
  const page = await content.pages.create({
    parent: { database_id: 'campaigns' },
    properties: {
      Campaign: { title: [{ text: { content: QUEST_CAMPAIGN } }] },
      Active: { checkbox: true },
      Description: { rich_text: [{ text: { content: `Quests out of ${QUEST_START}, a dilapidated, lawless port on the north shore of the Nyr Dyv, on the edge of the Empire of Iuz. Played turn by turn over Discord.` } }] },
    },
  });
  return page.id;
}

/** The Environments a DM names for contracts ("Coastal | Forest"), matched against the ones Tome has. */
async function namedCountries(db: D1Database, text: string): Promise<{ names: string[] } | { error: string }> {
  const known = await environmentNames(db);
  const names: string[] = [];
  const unknown: string[] = [];
  for (const asked of text.split('|').map((part) => part.trim()).filter(Boolean)) {
    const match = known.find((name) => name.toLowerCase() === asked.toLowerCase());
    if (!match) unknown.push(asked);
    else if (!names.includes(match)) names.push(match);
  }
  if (unknown.length) return { error: `Tome has no Environment called ${unknown.join(', ')}. It has: ${known.join(', ') || 'none yet'}.` };
  return { names };
}

/** `/quest setup`: this channel becomes the home of Quilzen Quest, and the DM may name the country its contracts run through. */
async function setup(env: Env, interaction: any, caller: Caller, countriesArg: unknown, levelArg: unknown): Promise<string> {
  const db = env.DB;
  if (!caller.isDm) return 'Only a DM can set up Quilzen Quest.';
  if (!interaction.guild_id) return 'Run this in a server channel.';
  if (THREAD_TYPES.includes(interaction.channel?.type)) return 'Run this in the channel itself, not inside a thread.';
  const channelId = String(interaction.channel_id);
  let countries: string[] | null = null;
  if (typeof countriesArg === 'string' && countriesArg.trim()) {
    const named = await namedCountries(db, countriesArg);
    if ('error' in named) return named.error;
    countries = named.names;
  }
  const level = typeof levelArg === 'number' && Number.isInteger(levelArg) && levelArg >= 1 && levelArg <= 20 ? levelArg : null;
  const settings = `${countries ? ` Contracts will be set in: ${countries.join(', ')}.` : ''}${level ? ` A character new to ${QUEST_START} starts at level ${level}.` : ''}`;

  let campaignId: string;
  try {
    campaignId = await questCampaign(db);
  } catch (err) {
    // No campaigns table means the content was never imported; say so instead of inventing one.
    if (err instanceof NotionError) return `Tome could not make the ${QUEST_CAMPAIGN} campaign: ${err.message}`;
    throw err;
  }

  const linked = await db.prepare('SELECT channel_id FROM campaign_discord WHERE campaign_id = ?').bind(campaignId).first<{ channel_id: string }>();
  if (linked?.channel_id === channelId) {
    if (!settings) return `This channel is already the home of ${QUEST_CAMPAIGN}. Gather a party with /quest open.`;
    await db
      .prepare('UPDATE campaign_discord SET countries = COALESCE(?, countries), start_level = COALESCE(?, start_level) WHERE campaign_id = ?')
      .bind(countries ? JSON.stringify(countries) : null, level, campaignId)
      .run();
    return settings.trim();
  }
  if (linked && (await questIn(db, linked.channel_id))) return `A quest is being played in <#${linked.channel_id}>. Finish it before moving ${QUEST_CAMPAIGN}.`;
  const taken = await db.prepare('SELECT 1 FROM campaign_discord WHERE channel_id = ? AND campaign_id <> ?').bind(channelId, campaignId).first();
  if (taken) return 'This channel already belongs to another campaign.';

  await db.batch([
    db
      .prepare(
        `INSERT INTO campaign_discord (campaign_id, guild_id, channel_id, countries, start_level, linked_by) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (campaign_id) DO UPDATE SET guild_id = excluded.guild_id, channel_id = excluded.channel_id,
           countries = COALESCE(excluded.countries, campaign_discord.countries),
           start_level = COALESCE(excluded.start_level, campaign_discord.start_level), linked_by = excluded.linked_by`
      )
      .bind(campaignId, String(interaction.guild_id), channelId, countries ? JSON.stringify(countries) : null, level, caller.id),
    // Whoever sets it up runs the campaign in Tome, unless a DM already does.
    db
      .prepare(
        `INSERT INTO campaign_members (campaign_id, user_id, role)
         SELECT ?, ?, 'dm' WHERE NOT EXISTS (SELECT 1 FROM campaign_members WHERE campaign_id = ? AND role = 'dm')
         ON CONFLICT (campaign_id, user_id) DO NOTHING`
      )
      .bind(campaignId, caller.id, campaignId),
  ]);
  return `${QUEST_CAMPAIGN} now lives in <#${channelId}>.${settings} Gather a party with /quest open.`;
}

/** Answers "thinking…" now and fills the reply in once `work` is done. */
function later(c: Context<AppEnv>, interaction: any, work: () => Promise<string>): Response {
  c.executionCtx.waitUntil(
    work()
      .catch((err) => {
        console.error('Quest command failed:', err);
        return 'Something went wrong on Tome\'s side. Nothing was changed.';
      })
      .then((content) => editOriginal(c.env, interaction, { content }))
      .catch((err) => console.error('Could not fill in the reply:', err))
  );
  return c.json(thinking());
}

async function command(c: Context<AppEnv>, interaction: any, caller: Caller): Promise<Response> {
  const env = c.env;
  const sub = interaction.data?.options?.[0];
  const args: Record<string, any> = Object.fromEntries((sub?.options ?? []).map((o: any) => [o.name, o.value]));
  const channelId = String(interaction.channel_id);

  switch (sub?.name) {
    case 'setup':
      return c.json(whisper(await setup(env, interaction, caller, args.countries, args.level)));

    case 'status': {
      const quest = await questIn(env.DB, channelId);
      if (!quest) return c.json(whisper('No quest is being played here. A DM can gather a party with /quest open.'));
      return c.json(whisper(await standing({ db: env.DB }, quest.id)));
    }

    case 'open': {
      if (!caller.isDm) return c.json(whisper('Only a DM can gather a party.'));
      const link = await env.DB.prepare('SELECT campaign_id FROM campaign_discord WHERE channel_id = ?').bind(channelId).first<{ campaign_id: string }>();
      if (!link) return c.json(whisper(`${QUEST_CAMPAIGN} does not live in this channel. Run /quest setup in the one it should.`));
      const action: QuestAction = { type: 'open', questId: crypto.randomUUID(), campaignId: link.campaign_id, userId: caller.id, isDm: caller.isDm, name: args.name, turnHours: args.turn_hours };
      return later(c, interaction, async () => (await questAct(env, action)).message ?? 'Done.');
    }

    case 'poll': {
      if (!caller.isDm) return c.json(whisper('Only a DM can put a choice to the party.'));
      const quest = await questIn(env.DB, channelId);
      if (!quest) return c.json(whisper('No quest is being played here.'));
      const action: QuestAction = { type: 'openPoll', questId: quest.id, userId: caller.id, isDm: caller.isDm, question: String(args.question ?? ''), options: parseOptions(String(args.options ?? '')) };
      return later(c, interaction, async () => (await questAct(env, action)).message ?? 'Done.');
    }

    default:
      return c.json(whisper('Tome does not know that command.'));
  }
}

/** A button on one of the quest's posts. Its custom_id says which quest and what was pressed (./posts.ts). */
async function component(env: Env, interaction: any, caller: Caller): Promise<InteractionResponse | ReturnType<typeof seatForm>> {
  const [mark, verb, questId, ...rest] = String(interaction.data?.custom_id ?? '').split(':');
  if (mark !== 'qq' || !questId) return whisper('Tome does not know that button.');
  let action: QuestAction;
  switch (verb) {
    case 'join':
      // Taking a seat means saying who you bring, so the answer to the button is a form.
      action = { type: 'sit', questId, userId: caller.id };
      break;
    case 'leave':
      action = { type: 'leave', questId, userId: caller.id };
      break;
    case 'setout':
      action = { type: 'setOut', questId, userId: caller.id, isDm: caller.isDm };
      break;
    case 'vote':
      action = { type: 'vote', questId, userId: caller.id, pollId: rest[0] ?? '', optionId: rest[1] ?? '' };
      break;
    case 'site':
      action = { type: 'site', questId, userId: caller.id, isDm: caller.isDm, site: rest[0] ?? '', outcome: rest[1] ?? '' };
      break;
    default:
      return whisper('Tome does not know that button.');
  }
  const outcome = await questAct(env, action);
  if (outcome.form) return seatForm(questId, outcome.form.link);
  return outcome.response ?? whisper(outcome.message ?? 'Done.');
}

/**
 * A filled-in form: the D&D Beyond link of the character a player brings to a seat.
 * Reading the sheet can take longer than Discord waits, so the answer is "working"
 * and the gathering post is redrawn, or the player told why not, once it is read.
 */
function form(c: Context<AppEnv>, interaction: any, caller: Caller): Response {
  const [mark, verb, questId] = String(interaction.data?.custom_id ?? '').split(':');
  if (mark !== 'qq' || verb !== 'seat' || !questId) return c.json(whisper('Tome does not know that form.'));
  const link = String(interaction.data?.components?.[0]?.components?.[0]?.value ?? '');
  c.executionCtx.waitUntil(
    questAct(c.env, { type: 'join', questId, userId: caller.id, link })
      .catch((err): { response?: InteractionResponse; message?: string } => {
        console.error('Taking a seat failed:', err);
        return { message: 'Something went wrong on Tome\'s side. You have not been seated.' };
      })
      .then((outcome) => (outcome.response?.data ? editOriginal(c.env, interaction, outcome.response.data) : followUp(c.env, interaction, { content: outcome.message ?? 'Done.', flags: 64 })))
      .catch((err) => console.error('Could not answer the form:', err))
  );
  return c.json(working());
}

export const discordRoutes = new Hono<AppEnv>().post('/interactions', async (c) => {
  if (!c.env.DISCORD_PUBLIC_KEY) return c.text('Discord interactions are not configured (DISCORD_PUBLIC_KEY).', 500);
  // The signature covers the body byte for byte, so it is checked before anything parses it.
  const body = await c.req.text();
  const signed = await verifyInteraction(c.env.DISCORD_PUBLIC_KEY, c.req.header('X-Signature-Ed25519'), c.req.header('X-Signature-Timestamp'), body);
  if (!signed) return c.text('Bad request signature', 401);

  const interaction = JSON.parse(body);
  // Discord pings the address when it is saved in the developer portal, and now and then after.
  if (interaction.type === INTERACTION.ping) return c.json({ type: 1 });

  const caller = await callerOf(c.env.DB, interaction);
  if (!caller) return c.json(whisper('Tome could not tell who you are.'));
  if (interaction.type === INTERACTION.command && interaction.data?.name === 'quest') return command(c, interaction, caller);
  if (interaction.type === INTERACTION.component) return c.json(await component(c.env, interaction, caller));
  if (interaction.type === INTERACTION.form) return form(c, interaction, caller);
  return c.json(whisper('Tome does not know what to do with that.'));
});
