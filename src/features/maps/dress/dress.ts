/**
 * The scene dresser: walks a battle map's scenes in order and has a model dress each from the library
 * with the tools in tools.ts, a short conversation per scene, each handed the story so far. A scene
 * the model can't dress (no key, an error, nothing placed) is dressed by rules instead. It returns
 * objects to commit; it never writes anything itself.
 */
import { Board } from './board';
import { brief, SYSTEM } from './brief';
import { shortlist } from './catalog';
import { dressByRules } from './fallback';
import { planScenes } from './scenes';
import { SceneTools } from './tools';
import type { Block, Converse, DressInput, Dressing, Message, Scene, SceneResult } from './types';
import type { PropObject } from '../types';

/** Model turns a scene may take before the dresser stops it. */
const MAX_TURNS = 8;

export interface DressOptions {
  /** A model to dress with, a turn at a time; without one (or runScene), the rules do it all. */
  converse?: Converse;
  /** What the DM asked for, in their words: one pass over the whole map instead of the scene walk. */
  request?: string;
  /** Or something that dresses a whole scene with its tools on its own (a Claude Code run, local.ts). */
  runScene?: (tools: SceneTools, opening: string) => Promise<void>;
  onProgress?: (done: number, total: number, scene: Scene) => void;
  signal?: AbortSignal;
}

async function dressWithModel(converse: Converse, tools: SceneTools, opening: string, signal?: AbortSignal) {
  const messages: Message[] = [{ role: 'user', content: opening }];
  for (let turn = 0; turn < MAX_TURNS && !tools.done && !signal?.aborted; turn++) {
    const reply = await converse(SYSTEM, messages, tools.definitions());
    messages.push({ role: 'assistant', content: reply.content });
    const uses = reply.content.filter((b): b is Extract<Block, { type: 'tool_use' }> => b.type === 'tool_use');
    if (!uses.length) break;
    messages.push({
      role: 'user',
      content: uses.map((u) => {
        const r = tools.run(u.name, u.input);
        return { type: 'tool_result', tool_use_id: u.id, content: r.text, ...(r.error ? { is_error: true } : {}) } as Block;
      }),
    });
  }
}

/** Whatever was placed, the fight must still be able to cross: take back solid props, newest first, until it can. */
function keepRouteOpen(tools: SceneTools) {
  while (!tools.board.routeOpen().open) {
    const last = [...tools.placed].reverse().find((p) => p.model.solid);
    if (!last) break;
    tools.run('remove_at', { x: last.x - tools.scene.x0, y: last.y - tools.scene.y0 });
  }
}

export async function dressMap(input: DressInput, options: DressOptions = {}): Promise<Dressing> {
  const board = new Board(input);
  const scenes: Scene[] = options.request
    ? [{ name: 'Your request', role: 'request', x0: 0, y0: 0, x1: board.width, y1: board.height, budget: 30 }]
    : planScenes(board, input.density);
  const removed = new Set<string>();
  const used = new Map<string, number>();
  const objects: Omit<PropObject, 'id'>[] = [];
  const results: SceneResult[] = [];
  const story: string[] = [];
  let modelDown = false; // a missing key or a down service won't fix itself between scenes

  for (let n = 0; n < scenes.length; n++) {
    const scene = scenes[n];
    if (options.signal?.aborted) break;
    options.onProgress?.(n, scenes.length, scene);
    const seed = input.seed * 31 + n * 7919;
    let placed: Omit<PropObject, 'id'>[] = [];
    let rejected = 0;
    let by: SceneResult['by'] = 'rules';
    let note: string | undefined;
    let line = '';
    let trace: Pick<SceneResult, 'brief' | 'calls'> = {};

    const menu = shortlist(input.library, scene.role, used);
    if ((options.converse || options.runScene) && !modelDown && menu.length) {
      const tools = new SceneTools(board, scene, input.library, used, seed, removed);
      const examples = (input.examples ?? []).filter((e) => e.role === scene.role).slice(0, 2);
      const opening = brief(board, scene, menu, story, options.request, examples);
      try {
        if (options.runScene) await options.runScene(tools, opening);
        else await dressWithModel(options.converse!, tools, opening, options.signal);
      } catch (e) {
        note = e instanceof Error ? e.message : 'the model could not be reached';
        if (/key|503|401|403|fetch|network|ENOENT|not logged in|login/i.test(note)) modelDown = true;
      }
      keepRouteOpen(tools);
      rejected = tools.rejected;
      trace = { brief: opening, calls: tools.log };
      if (tools.placed.length) {
        placed = tools.placed.map((p) => p.prop);
        by = 'ai';
        line = tools.story;
      } else note ??= 'it placed nothing';
    }
    // Rules can't read a request; a request the model couldn't do is reported, not guessed at.
    if (by === 'rules' && !options.request) {
      const ruled = dressByRules(board, scene, input.library, used, seed);
      placed = ruled.props;
      line = ruled.story;
    }
    objects.push(...placed);
    if (line) story.push(line);
    results.push({ name: scene.name, role: scene.role, placed: placed.length, rejected, by, story: line, note, ...(by === 'ai' ? trace : {}) });
  }
  return { objects, removed: [...removed], scenes: results };
}
