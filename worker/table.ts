// One Durable Object per campaign: the live table. It holds every connected
// browser's WebSocket and fans out messages by audience, so a DM-only update
// never reaches a player's socket. Game state lives in D1 and this only relays
// it, except for the jukebox and the storyboard on screen: what is playing and
// which line of which scene is showing are kept here, in the object's own
// storage, and every socket gets them on connecting. The DM gets the whole
// storyboard; players only the stage as it stands, never the script.
import { clampVolume, cleanRef, normalizeJukebox, reduce, type JukeboxCommand, type JukeboxState } from '../src/features/sound/jukebox';
import { normalizeStory, reduce as reduceStory, viewOf, type StoryCommand, type StoryState } from '../src/features/storyboard/story';

/** Durable Object storage holds 128 KiB a value, so the presented storyboard is kept in pieces. */
const DOC_CHUNK = 100_000;
import type { Env } from './env';

export type Audience = 'all' | 'dm' | 'players';

interface Seat {
  userId: string;
  role: 'dm' | 'player';
  name: string;
  avatarUrl: string | null;
}

export class TableRoom implements DurableObject {
  /** Loaded from storage on first use after the object wakes. */
  private jukebox: JukeboxState | null = null;
  private story: StoryState | null = null;

  constructor(private state: DurableObjectState, private env: Env) {}

  private async loadJukebox(): Promise<JukeboxState> {
    this.jukebox ??= normalizeJukebox(await this.state.storage.get('jukebox'));
    return this.jukebox;
  }

  private jukeboxMessage(state: JukeboxState) {
    return { type: 'jukebox', state, now: Date.now() };
  }

  private async loadStory(): Promise<StoryState> {
    if (this.story) return this.story;
    const saved = (await this.state.storage.get<Record<string, unknown>>('story')) ?? {};
    const board = saved.board as { id: string; title: string; chunks: number } | null | undefined;
    if (board?.chunks) {
      const parts = await this.state.storage.get<string>(Array.from({ length: board.chunks }, (_, i) => `storyDoc:${i}`));
      let doc: unknown = null;
      try {
        doc = JSON.parse(Array.from({ length: board.chunks }, (_, i) => parts.get(`storyDoc:${i}`) ?? '').join(''));
      } catch {
        // A torn write: the storyboard is dropped and the DM presents it again.
      }
      saved.board = doc ? { id: board.id, title: board.title, doc } : null;
    }
    this.story = normalizeStory(saved);
    return this.story;
  }

  /** The storyboard document only when it changed (a new one presented); the rest every time. */
  private async saveStory(before: StoryState, after: StoryState): Promise<void> {
    const docChanged = after.board?.doc !== before.board?.doc;
    let chunks = 0;
    if (after.board && docChanged) {
      const json = JSON.stringify(after.board.doc);
      const entries: Record<string, string> = {};
      for (let i = 0; i * DOC_CHUNK < json.length; i++) entries[`storyDoc:${i}`] = json.slice(i * DOC_CHUNK, (i + 1) * DOC_CHUNK);
      chunks = Object.keys(entries).length;
      await this.state.storage.put(entries);
    } else if (after.board) {
      chunks = ((await this.state.storage.get<{ board?: { chunks?: number } }>('story'))?.board?.chunks) ?? 0;
    }
    await this.state.storage.put('story', { ...after, board: after.board ? { id: after.board.id, title: after.board.title, chunks } : null });
  }

  /** The DM's copy carries the script and every widget; the players' only what is on screen for them. */
  private storyMessage(state: StoryState, role: 'dm' | 'player') {
    return { type: 'story', view: viewOf(state, role) };
  }

  private sendStory(state: StoryState) {
    this.send('dm', this.storyMessage(state, 'dm'));
    this.send('players', this.storyMessage(state, 'player'));
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);

    if (url.pathname === '/connect') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket upgrade', { status: 426 });
      const seat: Seat = {
        userId: req.headers.get('X-User-Id') ?? '',
        role: req.headers.get('X-Role') === 'dm' ? 'dm' : 'player',
        name: req.headers.get('X-Name') ?? 'Someone',
        avatarUrl: req.headers.get('X-Avatar') || null,
      };
      const { 0: client, 1: server } = new WebSocketPair();
      // Tags let a broadcast pick sockets by role without waking every attachment.
      this.state.acceptWebSocket(server, [seat.role]);
      server.serializeAttachment(seat);
      server.send(JSON.stringify(this.jukeboxMessage(await this.loadJukebox())));
      server.send(JSON.stringify(this.storyMessage(await this.loadStory(), seat.role)));
      this.sendPresence();
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === '/broadcast' && req.method === 'POST') {
      const { audience, message } = (await req.json()) as { audience: Audience; message: unknown };
      this.send(audience, message);
      return new Response('ok');
    }

    return new Response('Not found', { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const seat = ws.deserializeAttachment() as Seat;
    let msg: { type?: string; [key: string]: unknown };
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    switch (msg.type) {
      case 'ping':
        // Anyone can mark a spot on the map for everyone.
        this.send('all', { type: 'ping', x: msg.x, y: msg.y, by: seat.name, userId: seat.userId });
        break;
      case 'pull':
        // Only the DM can move everyone's camera.
        if (seat.role === 'dm') this.send('players', { type: 'pull', camera: msg.camera });
        break;
      case 'time':
        // Clock sync: browsers place jukebox playback on this object's clock.
        ws.send(JSON.stringify({ type: 'time', t0: msg.t0, server: Date.now() }));
        break;
      case 'jukebox': {
        // Only the DM runs the jukebox. reduce() hands back the same state when nothing changed.
        if (seat.role !== 'dm') break;
        const before = await this.loadJukebox();
        const after = reduce(before, msg.command as JukeboxCommand, Date.now());
        if (after === before) break;
        this.jukebox = after;
        await this.state.storage.put('jukebox', after);
        this.send('all', this.jukeboxMessage(after));
        break;
      }
      case 'story': {
        // The DM runs a storyboard. reduce() hands back the same state when nothing changed.
        // Players send a few (votes, rolls, moving their own token); reduce() checks each against the sender's role.
        if (!msg.command || typeof msg.command !== 'object') break;
        const before = await this.loadStory();
        const after = reduceStory(before, msg.command as StoryCommand, { userId: seat.userId, name: seat.name, role: seat.role }, { now: Date.now(), rand: Math.random });
        if (after === before) break;
        this.story = after;
        await this.saveStory(before, after);
        this.sendStory(after);
        break;
      }
      case 'sfx': {
        // A one-shot from the soundboard: everyone hears it once, at the effects volume.
        if (seat.role !== 'dm') break;
        const sound = cleanRef(msg.sound);
        if (!sound) break;
        const jukebox = await this.loadJukebox();
        const volume = clampVolume(msg.volume, 1) * jukebox.effects;
        this.send(jukebox.playersHear ? 'all' : 'dm', { type: 'sfx', id: crypto.randomUUID(), sound, volume });
        break;
      }
    }
  }

  webSocketClose(ws: WebSocket): void {
    this.sendPresence(ws);
  }

  webSocketError(ws: WebSocket): void {
    this.sendPresence(ws);
  }

  private send(audience: Audience, message: unknown): void {
    const sockets = audience === 'all' ? this.state.getWebSockets() : this.state.getWebSockets(audience === 'dm' ? 'dm' : 'player');
    const text = JSON.stringify(message);
    for (const ws of sockets) {
      try {
        ws.send(text);
      } catch {
        // Socket already closing; presence will catch up.
      }
    }
  }

  private sendPresence(leaving?: WebSocket): void {
    const seen = new Map<string, Seat>();
    for (const ws of this.state.getWebSockets()) {
      if (ws === leaving) continue;
      const seat = ws.deserializeAttachment() as Seat;
      seen.set(seat.userId, seat);
    }
    this.send('all', { type: 'presence', people: [...seen.values()] });
  }
}

/** Relays a message to a campaign's connected browsers. */
export async function broadcast(env: Env, campaignId: string, audience: Audience, message: unknown): Promise<void> {
  const stub = env.TABLE.get(env.TABLE.idFromName(campaignId));
  await stub.fetch('https://table/broadcast', { method: 'POST', body: JSON.stringify({ audience, message }) });
}
