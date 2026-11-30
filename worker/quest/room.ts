// One Durable Object per quest. Every change to a quest passes through here one
// at a time, so two players pressing in the same second can't both take the last
// seat or have their votes counted against a stale total. It also keeps the
// quest's one alarm: the next reminder or deadline. Like the table's room, it
// holds no game state of its own. That lives in D1 (./quest.ts).
import { discordApi } from '../discord/rest';
import type { Env } from '../env';
import { questHeroes } from './heroes';
import { questLore } from './lore';
import { act, advance, nextDue, tick, type Outcome, type QuestAction, type QuestDeps } from './quest';

export const questDeps = (env: Env): QuestDeps => ({ db: env.DB, discord: discordApi(env), lore: questLore(env.DB), heroes: questHeroes(env), now: () => Math.floor(Date.now() / 1000) });

export class QuestRoom implements DurableObject {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private state: DurableObjectState, private env: Env) {}

  /** Runs `work` after everything queued before it. Waiting on D1 or Discord would otherwise let the next request in. */
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  async fetch(req: Request): Promise<Response> {
    if (new URL(req.url).pathname !== '/act' || req.method !== 'POST') return new Response('Not found', { status: 404 });
    const action = (await req.json()) as QuestAction;
    const outcome = await this.serial(async () => {
      // alarm() gets no request, so the room remembers which quest it is.
      await this.state.storage.put('questId', action.questId);
      return act(questDeps(this.env), action);
    });
    // The answer goes back at once (Discord allows a button three seconds). What the
    // change sets in motion is posted after it, still ahead of any later request.
    this.state.waitUntil(
      this.serial(async () => {
        await advance(questDeps(this.env), action.questId);
        await this.schedule(action.questId);
      }).catch((err) => console.error(`Quest ${action.questId}: could not move on after ${action.type}:`, err))
    );
    return Response.json(outcome);
  }

  async alarm(): Promise<void> {
    await this.serial(async () => {
      const questId = await this.state.storage.get<string>('questId');
      if (!questId) return;
      await tick(questDeps(this.env), questId);
      await this.schedule(questId);
    });
  }

  private async schedule(questId: string): Promise<void> {
    const due = await nextDue(questDeps(this.env), questId);
    if (due === null) await this.state.storage.deleteAlarm();
    else await this.state.storage.setAlarm(Math.max(due * 1000, Date.now() + 1000));
  }
}

/** Sends one action to a quest's room and waits for what came of it. */
export async function questAct(env: Env, action: QuestAction): Promise<Outcome> {
  const stub = env.QUEST.get(env.QUEST.idFromName(action.questId));
  const res = await stub.fetch('https://quest/act', { method: 'POST', body: JSON.stringify(action) });
  if (!res.ok) throw new Error(`The quest's room answered ${res.status}`);
  return (await res.json()) as Outcome;
}
