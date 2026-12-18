// Storyboards: boards the DM builds ahead and runs at the live table
// (docs/storyboards-plan.md). A storyboard has a cast (names, portraits,
// expressions), stages played as a JRPG-style dialogue screen, and a board of
// widgets (./board.ts). Players' own pages are storyboards with no stages.
//
// A stage's script is plain text, one beat a line, so it reads like a
// screenplay and Claude can draft it:
//
//   [backdrop: https://…/harbour.png]   change the backdrop ([backdrop] clears it)
//   > Halga left (wary)                  Halga steps on stage, on the left
//   Halga (angry): You're late.          a line, with an optional expression
//   The rain doesn't stop.               narration: a line with no speaker
//   < Halga                              Halga leaves
//   ? What do you offer her?             a choice; the options follow
//   * Coin -> bribe                      an option, and the label it goes to
//   * Nothing                            an option that carries straight on
//   ! Persuasion DC 15 -> won | lost     a check: where success and failure go
//   # bribe                              a label
//   -> end                               go to a label, or end the scene
//   {Alarm +1}  {Alarm = 3}              change a counter or clock on the board
//   {reveal The Ledger}  {hide …}        show or hide a widget
//   {start Fuse}  {stop Fuse}            run a timer
//   {tick Objectives: Find the ledger}   tick a checklist item ({untick …})
//   // a note for the DM                 ignored
//
// The DM's browser sends commands; the campaign's TableRoom (worker/table.ts)
// applies them with `reduce` and sends players only what is on screen
// (`viewOf`): never the script, never a hidden widget. Pure: imported by both
// the Worker and the app.

import {
  cleanBoard,
  cleanUrl,
  findWidget,
  liveData,
  livePatch,
  playerKeys,
  rollFormula,
  timerLeft,
  type BoardEdge,
  type BoardNode,
  type ChecklistItem,
  type DiceRoll,
} from './board';

export { cleanUrl };

export type Side = 'left' | 'right';
export const SIDES: Side[] = ['left', 'right'];

export interface CastMember {
  id: string;
  name: string;
  /** The neutral portrait. */
  portrait: string | null;
  /** Other faces by name: { angry: url }. */
  expressions: Record<string, string>;
}

export interface Stage {
  id: string;
  name: string;
  /** Where the stage opens; the script can change it. */
  backdrop: string | null;
  script: string;
}

export interface StoryDoc {
  cast: CastMember[];
  stages: Stage[];
  nodes: BoardNode[];
  edges: BoardEdge[];
}

export type Effect =
  | { op: 'reveal' | 'hide'; target: string }
  | { op: 'add' | 'set'; target: string; n: number }
  | { op: 'start' | 'stop'; target: string }
  | { op: 'tick' | 'untick'; target: string; item: string };

export interface ChoiceOption {
  text: string;
  /** Where it goes; null carries on after the choice. */
  label: string | null;
}

export type Beat =
  | { kind: 'line'; speaker: string | null; expression: string | null; text: string; line: number }
  | { kind: 'enter'; cast: string; side: Side; expression: string | null; line: number }
  | { kind: 'leave'; cast: string; line: number }
  | { kind: 'backdrop'; url: string | null; line: number }
  | { kind: 'goto'; label: string; line: number }
  | { kind: 'choice'; prompt: string; options: ChoiceOption[]; line: number }
  | { kind: 'check'; skill: string; dc: number; pass: string | null; fail: string | null; line: number }
  | { kind: 'effect'; effect: Effect; line: number };

/** The beats the scene waits on. */
const STOPS = new Set<Beat['kind']>(['line', 'choice', 'check']);
export const isStop = (b: Beat | undefined) => !!b && STOPS.has(b.kind);

export interface ScriptError {
  line: number;
  message: string;
}

export interface Script {
  beats: Beat[];
  /** Label → the beat it stands before. */
  labels: Record<string, number>;
  errors: ScriptError[];
}

export const MAX_CAST = 40;
export const MAX_STAGES = 40;
export const MAX_SCRIPT = 40_000;
/** How many stand on stage at once, per side. */
export const MAX_PER_SIDE = 3;
/** Beats one step may pass through before it's taken for a loop. */
const MAX_WALK = 500;
/** Beats the scene remembers for going back. */
const MAX_TRAIL = 3000;

const BACKDROP = /^\[backdrop:?\s*(.*?)\s*\]$/i;
const ENTER = /^>\s*(.+?)\s+(left|right)(?:\s*\(([^)]+)\))?$/i;
const LEAVE = /^<\s*(.+?)$/;
const GOTO = /^->\s*(.+)$/;
const LABEL = /^#\s*(.+)$/;
const CHOICE = /^\?\s*(.*)$/;
const OPTION = /^\*\s*(.+?)(?:\s*->\s*(.+))?$/;
const CHECK = /^!\s*(.+?)\s+DC\s*(\d{1,2})(?:\s*->\s*([^|]*?)\s*(?:\|\s*(.*))?)?$/i;
const EFFECT = /^\{\s*(.+?)\s*\}$/;
const SPOKEN = /^([^:()/]{1,40}?)\s*(?:\(([^)]+)\))?:(?!\/)\s*(.+)$/;

const norm = (s: string) => s.trim().toLowerCase();
const labelKey = (s: string) => norm(s).replace(/\s+/g, '-');

/** The cast member a name in the script means, by name or id, ignoring case. */
export function findCast(cast: CastMember[], name: string): CastMember | undefined {
  const n = norm(name);
  return cast.find((c) => norm(c.name) === n) ?? cast.find((c) => norm(c.id) === n);
}

function parseEffect(body: string): Effect | null {
  let m = /^(reveal|hide|show)\s+(.+)$/i.exec(body);
  if (m) return { op: m[1].toLowerCase() === 'hide' ? 'hide' : 'reveal', target: m[2].trim() };
  m = /^(start|stop)\s+(.+)$/i.exec(body);
  if (m) return { op: m[1].toLowerCase() as 'start' | 'stop', target: m[2].trim() };
  m = /^(tick|untick)\s+(.+?)\s*:\s*(.+)$/i.exec(body);
  if (m) return { op: m[1].toLowerCase() as 'tick' | 'untick', target: m[2].trim(), item: m[3].trim() };
  m = /^(.+?)\s*([+-])\s*(\d{1,4})$/.exec(body);
  if (m) return { op: 'add', target: m[1].trim(), n: (m[2] === '-' ? -1 : 1) * Number(m[3]) };
  m = /^(.+?)\s*=\s*(-?\d{1,4})$/.exec(body);
  if (m) return { op: 'set', target: m[1].trim(), n: Number(m[2]) };
  return null;
}

/**
 * A script's beats, its labels, and the lines it couldn't read. Someone who
 * speaks without being in the cast is fine (they talk with no portrait);
 * entering or leaving needs a cast member, and a jump needs its label.
 */
export function parseScript(script: string, cast: CastMember[]): Script {
  const beats: Beat[] = [];
  const labels: Record<string, number> = {};
  const errors: ScriptError[] = [];
  const jumps: { label: string; line: number }[] = [];
  let choice: Extract<Beat, { kind: 'choice' }> | null = null;
  script.split(/\r?\n/).forEach((raw, i) => {
    const line = i + 1;
    const text = raw.trim();
    if (!text || text.startsWith('//')) return;
    let m = OPTION.exec(text);
    if (m && choice) {
      const label = m[2] ? labelKey(m[2]) : null;
      choice.options.push({ text: m[1].trim(), label });
      if (label) jumps.push({ label, line });
      return;
    }
    if (m) {
      errors.push({ line, message: 'An option ("* …") needs a choice ("? …") above it' });
      return;
    }
    choice = null;
    if ((m = CHOICE.exec(text))) {
      choice = { kind: 'choice', prompt: m[1].trim(), options: [], line };
      beats.push(choice);
      return;
    }
    if ((m = LABEL.exec(text))) {
      const key = labelKey(m[1]);
      if (key === 'end') errors.push({ line, message: '"end" is kept for ending the scene' });
      else if (key in labels) errors.push({ line, message: `The label "${m[1].trim()}" is used twice` });
      else labels[key] = beats.length;
      return;
    }
    if ((m = GOTO.exec(text))) {
      const label = labelKey(m[1]);
      beats.push({ kind: 'goto', label, line });
      jumps.push({ label, line });
      return;
    }
    if ((m = CHECK.exec(text))) {
      const pass = m[3]?.trim() ? labelKey(m[3]) : null;
      const fail = m[4]?.trim() ? labelKey(m[4]) : null;
      beats.push({ kind: 'check', skill: m[1].trim(), dc: Number(m[2]), pass, fail, line });
      if (pass) jumps.push({ label: pass, line });
      if (fail) jumps.push({ label: fail, line });
      return;
    }
    if ((m = EFFECT.exec(text))) {
      const effect = parseEffect(m[1]);
      if (effect) beats.push({ kind: 'effect', effect, line });
      else errors.push({ line, message: `Tome can't read the effect {${m[1]}}` });
      return;
    }
    if ((m = BACKDROP.exec(text))) {
      const url = m[1];
      beats.push({ kind: 'backdrop', url: url && !/^(none|clear)$/i.test(url) ? cleanUrl(url) : null, line });
      return;
    }
    if ((m = ENTER.exec(text))) {
      const who = findCast(cast, m[1]);
      if (!who) errors.push({ line, message: `${m[1].trim()} isn't in the cast` });
      else beats.push({ kind: 'enter', cast: who.id, side: m[2].toLowerCase() as Side, expression: m[3]?.trim() || null, line });
      return;
    }
    if ((m = LEAVE.exec(text))) {
      const who = findCast(cast, m[1]);
      if (!who) errors.push({ line, message: `${m[1].trim()} isn't in the cast` });
      else beats.push({ kind: 'leave', cast: who.id, line });
      return;
    }
    if ((m = SPOKEN.exec(text))) {
      const who = findCast(cast, m[1]);
      beats.push({ kind: 'line', speaker: who?.id ?? m[1].trim(), expression: m[2]?.trim() || null, text: m[3].trim(), line });
      return;
    }
    beats.push({ kind: 'line', speaker: null, expression: null, text, line });
  });
  for (const j of jumps) if (j.label !== 'end' && !(j.label in labels)) errors.push({ line: j.line, message: `There is no label "# ${j.label}"` });
  for (const b of beats) if (b.kind === 'choice' && !b.options.length) errors.push({ line: b.line, message: 'This choice has no options ("* …" lines under it)' });
  errors.sort((a, b) => a.line - b.line);
  return { beats, labels, errors };
}

/** A script's errors, and the effects that name a widget the board doesn't have. */
export function scriptErrors(stage: Stage, doc: Pick<StoryDoc, 'cast' | 'nodes'>): ScriptError[] {
  const { beats, errors } = parseScript(stage.script, doc.cast);
  const missing = beats.flatMap((b) => (b.kind === 'effect' && !findWidget(doc.nodes, b.effect.target) ? [{ line: b.line, message: `There is no widget called "${b.effect.target}" on the board` }] : []));
  return [...errors, ...missing].sort((a, b) => a.line - b.line);
}

/**
 * Runs from beat `start` to the next one the scene waits on, following jumps.
 * Gives every beat it passed (the stop last) and the stop, or null at the end.
 */
export function walk(script: Script, start: number): { path: number[]; stop: number | null } {
  const path: number[] = [];
  let i = start;
  for (let n = 0; n < MAX_WALK; n++) {
    const b = script.beats[i];
    if (!b) return { path, stop: null };
    path.push(i);
    if (b.kind === 'goto') {
      if (b.label === 'end') return { path, stop: null };
      i = script.labels[b.label] ?? i + 1;
      continue;
    }
    if (isStop(b)) return { path, stop: i };
    i++;
  }
  // A loop with nothing to wait on: stop it rather than spin.
  return { path, stop: null };
}

/** Where a jump to `label` lands; `fallthrough` when there's no label. */
const jumpTo = (script: Script, label: string | null, fallthrough: number) => (label === null ? fallthrough : label === 'end' ? Infinity : (script.labels[label] ?? fallthrough));

export interface Actor {
  /** A cast id, or the name of someone speaking who isn't in the cast. */
  id: string;
  name: string;
  side: Side;
  expression: string | null;
  portrait: string | null;
  speaking: boolean;
}

export interface StageView {
  name: string;
  backdrop: string | null;
  actors: Actor[];
  /** The line on screen; null when the scene waits on something else or has ended. */
  line: { speaker: string | null; text: string } | null;
  choice: { prompt: string; options: { text: string; voters: string[] }[] } | null;
  check: { skill: string; dc: number; rolls: CheckRoll[] } | null;
  ended: boolean;
}

export function portraitOf(member: CastMember | undefined, expression: string | null): string | null {
  if (!member) return null;
  if (expression) {
    const key = Object.keys(member.expressions).find((k) => norm(k) === norm(expression));
    if (key) return member.expressions[key];
  }
  return member.portrait;
}

/** The stage after the beats in `trail`, the last of them on screen. */
export function foldStage(stage: Stage, cast: CastMember[], script: Script, trail: number[], ended: boolean): StageView {
  let backdrop = stage.backdrop;
  const on: { id: string; side: Side; expression: string | null }[] = [];
  for (const i of trail) {
    const b = script.beats[i];
    if (!b) continue;
    if (b.kind === 'backdrop') backdrop = b.url;
    else if (b.kind === 'enter') {
      const at = on.findIndex((a) => a.id === b.cast);
      if (at >= 0) on.splice(at, 1);
      on.push({ id: b.cast, side: b.side, expression: b.expression });
      // The oldest on that side steps off when a side is full.
      const side = on.filter((a) => a.side === b.side);
      if (side.length > MAX_PER_SIDE) on.splice(on.indexOf(side[0]), 1);
    } else if (b.kind === 'leave') {
      const at = on.findIndex((a) => a.id === b.cast);
      if (at >= 0) on.splice(at, 1);
    } else if (b.kind === 'line' && b.speaker && b.expression) {
      const actor = on.find((a) => a.id === b.speaker);
      if (actor) actor.expression = b.expression;
    }
  }
  const last = ended ? undefined : script.beats[trail[trail.length - 1]];
  const line = last?.kind === 'line' ? last : null;
  return {
    name: stage.name,
    backdrop,
    actors: on.map((a) => {
      const member = cast.find((c) => c.id === a.id);
      return { id: a.id, name: member?.name ?? a.id, side: a.side, expression: a.expression, portrait: portraitOf(member, a.expression), speaking: !!line && line.speaker === a.id };
    }),
    line: line ? { speaker: line.speaker ? (cast.find((c) => c.id === line.speaker)?.name ?? line.speaker) : null, text: line.text } : null,
    choice: last?.kind === 'choice' ? { prompt: last.prompt, options: last.options.map((o) => ({ text: o.text, voters: [] })) } : null,
    check: last?.kind === 'check' ? { skill: last.skill, dc: last.dc, rolls: [] } : null,
    ended,
  };
}

// ── The live table ──────────────────────────────────────────────────────────

export interface Presented {
  id: string;
  title: string;
  doc: StoryDoc;
}

export interface CheckRoll {
  userId: string;
  name: string;
  d20: number;
  mod: number;
  total: number;
}

export type Display = 'stage' | 'board';

export interface StoryState {
  rev: number;
  /** The storyboard on the players' screens; null when none is. */
  board: Presented | null;
  stageId: string | null;
  /** Every beat run on this stage, in order; the last is on screen. */
  trail: number[];
  ended: boolean;
  /** A line the DM said that isn't in the script, shown until the next step. */
  adlib: { speaker: string | null; text: string } | null;
  /** Live changes laid over widgets' data, by node id. */
  values: Record<string, Record<string, unknown>>;
  /** Shown (true) or hidden (false) at the table, over what the board says, by node or edge id. */
  shown: Record<string, boolean>;
  /** Where tokens have been moved, by node id. */
  moved: Record<string, { x: number; y: number }>;
  /** Players' votes on the choice on screen, by user id. */
  votes: Record<string, { name: string; option: number }>;
  /** Rolls made for the check on screen. */
  rolls: CheckRoll[];
  /** What the players' screens show: the stage full screen, or the board. */
  display: Display;
  /** The DM pulling everyone's view to a node; `n` changes each pull. */
  focus: { target: string; n: number } | null;
}

/** Who sent a command, as the table knows them. */
export interface Sender {
  userId: string;
  name: string;
  role: 'dm' | 'player';
}

export type StoryCommand =
  | { op: 'present'; board: Presented; stageId?: string }
  | { op: 'stage'; stageId: string }
  | { op: 'next' }
  | { op: 'back' }
  | { op: 'restart' }
  | { op: 'choose'; option: number }
  | { op: 'resolve'; pass: boolean }
  | { op: 'adlib'; speaker: string | null; text: string }
  | { op: 'close' }
  | { op: 'display'; mode: Display }
  | { op: 'focus'; target: string }
  | { op: 'show'; id: string; on: boolean }
  | { op: 'set'; nodeId: string; patch: Record<string, unknown> }
  | { op: 'move'; nodeId: string; x: number; y: number }
  | { op: 'timer'; nodeId: string; run: boolean }
  | { op: 'timerReset'; nodeId: string }
  | { op: 'roll'; nodeId: string }
  | { op: 'vote'; option: number }
  | { op: 'checkRoll'; mod: number };

/** What `reduce` needs from outside: the clock and the dice. */
export interface Ctx {
  now: number;
  rand: () => number;
}

const PLAYER_OPS = new Set<StoryCommand['op']>(['vote', 'checkRoll', 'set', 'move', 'roll']);

export const emptyStory = (): StoryState => ({
  rev: 0, board: null, stageId: null, trail: [], ended: false, adlib: null, values: {}, shown: {}, moved: {}, votes: {}, rolls: [], display: 'stage', focus: null,
});

const currentStage = (s: StoryState): Stage | null => s.board?.doc.stages.find((st) => st.id === s.stageId) ?? s.board?.doc.stages[0] ?? null;

/** Parsed scripts by text, so a busy table doesn't re-read the same script each command. */
const scriptCache = new Map<string, Script>();
export function scriptOf(stage: Stage, cast: CastMember[]): Script {
  const key = `${JSON.stringify(cast.map((c) => [c.id, c.name]))}\n${stage.script}`;
  let s = scriptCache.get(key);
  if (!s) {
    s = parseScript(stage.script, cast);
    if (scriptCache.size > 50) scriptCache.clear();
    scriptCache.set(key, s);
  }
  return s;
}

const nodeOf = (s: StoryState, id: string) => s.board?.doc.nodes.find((n) => n.id === id);

/** Runs effects met on the way through a scene. */
function applyEffects(s: StoryState, script: Script, path: number[], ctx: Ctx): StoryState {
  let out = s;
  for (const i of path) {
    const b = script.beats[i];
    if (b?.kind !== 'effect' || !out.board) continue;
    const node = findWidget(out.board.doc.nodes, b.effect.target);
    if (!node) continue;
    const data = liveData(node, out.values);
    const e = b.effect;
    const set = (patch: Record<string, unknown>) => {
      const p = livePatch(node, patch);
      if (p) out = { ...out, values: { ...out.values, [node.id]: { ...out.values[node.id], ...p } } };
    };
    if (e.op === 'reveal' || e.op === 'hide') out = { ...out, shown: { ...out.shown, [node.id]: e.op === 'reveal' } };
    else if (e.op === 'add' || e.op === 'set') {
      const key = node.kind === 'clock' ? 'filled' : 'value';
      set({ [key]: e.op === 'add' ? Number(data[key] ?? 0) + e.n : e.n });
    } else if (e.op === 'start' || e.op === 'stop') {
      if (node.kind === 'timer') set(timerPatch(data, e.op === 'start', ctx.now));
    } else if ((e.op === 'tick' || e.op === 'untick') && node.kind === 'checklist') {
      const item = e.item;
      const items = (data.items as ChecklistItem[]).map((it) => (norm(it.text) === norm(item) ? { ...it, done: e.op === 'tick' } : it));
      set({ items });
    }
  }
  return out;
}

function timerPatch(data: Record<string, unknown>, run: boolean, now: number) {
  const left = timerLeft(data, now);
  return run ? { startedAt: now, remaining: left } : { startedAt: null, remaining: left };
}

/** Moves the scene on from beat `from`, running what it passes. */
function advance(s: StoryState, script: Script, from: number, ctx: Ctx): StoryState {
  if (!Number.isFinite(from)) return { ...s, ended: true, adlib: null, votes: {}, rolls: [] };
  const { path, stop } = walk(script, from);
  const trail = [...s.trail, ...path].slice(-MAX_TRAIL);
  return applyEffects({ ...s, trail, ended: stop === null, adlib: null, votes: {}, rolls: [] }, script, path, ctx);
}

/** A stage from its first beat. */
function openStage(s: StoryState, stageId: string, ctx: Ctx): StoryState {
  const next = { ...s, stageId, trail: [], ended: false, adlib: null, votes: {}, rolls: [] };
  const stage = currentStage(next);
  return stage && next.board ? advance(next, scriptOf(stage, next.board.doc.cast), 0, ctx) : next;
}

/** Applies a command from `who`. Hands back the same state when nothing changes. */
export function reduce(state: StoryState, cmd: StoryCommand, who: Sender, ctx: Ctx): StoryState {
  if (!cmd || typeof cmd !== 'object') return state;
  if (who.role !== 'dm' && !PLAYER_OPS.has(cmd.op)) return state;
  const next = step(state, cmd, who, ctx);
  return next === state ? state : { ...next, rev: state.rev + 1 };
}

function step(s: StoryState, cmd: StoryCommand, who: Sender, ctx: Ctx): StoryState {
  if (cmd.op === 'present') {
    if (!cmd.board || typeof cmd.board !== 'object') return s;
    const doc = cleanDoc(cmd.board.doc);
    const board = { id: String(cmd.board.id ?? ''), title: cleanText(cmd.board.title, 200) || 'Storyboard', doc };
    const fresh: StoryState = { ...emptyStory(), rev: s.rev, board, display: doc.stages.length ? 'stage' : 'board' };
    if (!doc.stages.length) return fresh;
    const stageId = doc.stages.some((st) => st.id === cmd.stageId) ? cmd.stageId! : doc.stages[0].id;
    return openStage(fresh, stageId, ctx);
  }
  if (!s.board) return s;
  const stage = currentStage(s);
  const script = stage ? scriptOf(stage, s.board.doc.cast) : null;
  const at = s.trail[s.trail.length - 1];
  const beat = script && !s.ended && at !== undefined ? script.beats[at] : undefined;

  switch (cmd.op) {
    case 'stage':
      return s.board.doc.stages.some((st) => st.id === cmd.stageId) ? openStage(s, cmd.stageId, ctx) : s;
    case 'restart':
      return stage ? openStage(s, stage.id, ctx) : s;
    case 'next':
      // A choice or a check waits for the DM's call; an ad-lib clears first.
      if (!script || s.ended) return s;
      if (beat && beat.kind !== 'line' && !s.adlib) return s;
      if (s.adlib && beat && beat.kind !== 'line') return { ...s, adlib: null };
      return advance(s, script, at === undefined ? 0 : at + 1, ctx);
    case 'back': {
      if (!script) return s;
      if (s.adlib) return { ...s, adlib: null };
      // Back to the stop before this one; what effects did stays done.
      const end = s.ended ? s.trail.length : s.trail.length - 1;
      for (let k = end - 1; k >= 0; k--) {
        if (isStop(script.beats[s.trail[k]])) return { ...s, trail: s.trail.slice(0, k + 1), ended: false, votes: {}, rolls: [] };
      }
      return s;
    }
    case 'choose': {
      if (!script || beat?.kind !== 'choice') return s;
      const option = beat.options[Math.round(Number(cmd.option))];
      return option ? advance(s, script, jumpTo(script, option.label, at + 1), ctx) : s;
    }
    case 'resolve':
      if (!script || beat?.kind !== 'check') return s;
      return advance(s, script, jumpTo(script, cmd.pass ? beat.pass : beat.fail, at + 1), ctx);
    case 'adlib': {
      const text = cleanText(cmd.text, 1000);
      return text ? { ...s, adlib: { speaker: cleanText(cmd.speaker, 60) || null, text } } : s;
    }
    case 'close':
      return { ...emptyStory(), rev: s.rev };
    case 'display':
      return cmd.mode === 'stage' || cmd.mode === 'board' ? (cmd.mode === s.display ? s : { ...s, display: cmd.mode }) : s;
    case 'focus': {
      const target = cleanText(cmd.target, 80);
      if (target !== 'stage' && !nodeOf(s, target)) return s;
      return { ...s, focus: { target, n: (s.focus?.n ?? 0) + 1 }, display: target === 'stage' ? 'stage' : 'board' };
    }
    case 'show': {
      const id = cleanText(cmd.id, 80);
      if (!nodeOf(s, id) && !s.board.doc.edges.some((e) => e.id === id)) return s;
      return { ...s, shown: { ...s.shown, [id]: !!cmd.on } };
    }
    case 'set': {
      const node = nodeOf(s, cleanText(cmd.nodeId, 80));
      if (!node || (who.role !== 'dm' && (!visibleTo(s, node, 'player') || !playerKeys(node).length))) return s;
      const patch = who.role === 'dm' ? livePatch(node, cmd.patch) : livePatch(node, cmd.patch, playerKeys(node));
      return patch ? { ...s, values: { ...s.values, [node.id]: { ...s.values[node.id], ...patch } } } : s;
    }
    case 'move': {
      const node = nodeOf(s, cleanText(cmd.nodeId, 80));
      if (!node || node.kind !== 'token') return s;
      if (who.role !== 'dm' && (!node.data.playersMove || !visibleTo(s, node, 'player'))) return s;
      const x = Number(cmd.x);
      const y = Number(cmd.y);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return s;
      return { ...s, moved: { ...s.moved, [node.id]: { x: Math.round(x), y: Math.round(y) } } };
    }
    case 'timer':
    case 'timerReset': {
      const node = nodeOf(s, cleanText(cmd.nodeId, 80));
      if (node?.kind !== 'timer') return s;
      const data = liveData(node, s.values);
      const patch = cmd.op === 'timerReset' ? { startedAt: null, remaining: data.seconds } : timerPatch(data, cmd.run, ctx.now);
      return { ...s, values: { ...s.values, [node.id]: { ...s.values[node.id], ...patch } } };
    }
    case 'roll': {
      const node = nodeOf(s, cleanText(cmd.nodeId, 80));
      if (node?.kind !== 'dice' || (who.role !== 'dm' && !visibleTo(s, node, 'player'))) return s;
      const formula = String(liveData(node, s.values).formula);
      const r = rollFormula(formula, ctx.rand);
      if (!r) return s;
      const last: DiceRoll = { by: who.name, formula, rolls: r.rolls, total: r.total, at: ctx.now };
      return { ...s, values: { ...s.values, [node.id]: { ...s.values[node.id], last } } };
    }
    case 'vote': {
      if (beat?.kind !== 'choice') return s;
      const option = Math.round(Number(cmd.option));
      if (!(option >= 0 && option < beat.options.length) || s.votes[who.userId]?.option === option) return s;
      return { ...s, votes: { ...s.votes, [who.userId]: { name: who.name, option } } };
    }
    case 'checkRoll': {
      if (beat?.kind !== 'check' || s.rolls.some((r) => r.userId === who.userId)) return s;
      const mod = Math.max(-20, Math.min(30, Math.round(Number(cmd.mod) || 0)));
      const d20 = 1 + Math.floor(ctx.rand() * 20);
      return { ...s, rolls: [...s.rolls, { userId: who.userId, name: who.name, d20, mod, total: d20 + mod }] };
    }
  }
  return s;
}

/** Whether `role` sees a node or edge, after what the DM has shown or hidden. */
export function visibleTo(s: StoryState, item: { id: string; hidden: boolean }, role: 'dm' | 'player'): boolean {
  return role === 'dm' || (s.shown[item.id] ?? !item.hidden);
}

/** A board node as it's drawn at the table: live data, moved, and whether players see it. */
export interface LiveNode extends BoardNode {
  /** For the DM: players can't see it. */
  secret: boolean;
}

/** What a screen at the table gets. Players' copies hold nothing they shouldn't see. */
export interface StoryView {
  boardId: string;
  title: string;
  display: Display;
  focus: { target: string; n: number } | null;
  stages: { id: string; name: string }[];
  stageId: string | null;
  stage: StageView | null;
  nodes: LiveNode[];
  edges: (BoardEdge & { secret: boolean })[];
  /** The DM's only: the current stage's script, and where the scene stands in it. */
  dm?: { beats: { i: number; kind: Beat['kind']; text: string; line: number }[]; at: number | null; labels: string[]; errors: ScriptError[] };
}

function beatText(b: Beat, cast: CastMember[]): string {
  const name = (id: string) => cast.find((c) => c.id === id)?.name ?? id;
  switch (b.kind) {
    case 'line': return b.speaker ? `${name(b.speaker)}: ${b.text}` : b.text;
    case 'enter': return `${name(b.cast)} enters ${b.side}`;
    case 'leave': return `${name(b.cast)} leaves`;
    case 'backdrop': return b.url ? 'New backdrop' : 'Backdrop cleared';
    case 'goto': return `→ ${b.label}`;
    case 'choice': return `? ${b.prompt} (${b.options.map((o) => o.text).join(' / ')})`;
    case 'check': return `${b.skill} DC ${b.dc}`;
    case 'effect': return `{${b.effect.op} ${b.effect.target}${'n' in b.effect ? ` ${b.effect.n}` : ''}${'item' in b.effect ? `: ${b.effect.item}` : ''}}`;
  }
}

/** The table as `role` sees it; null when no storyboard is up. */
export function viewOf(state: StoryState, role: 'dm' | 'player'): StoryView | null {
  if (!state.board) return null;
  const { doc } = state.board;
  const stage = currentStage(state);
  let stageView: StageView | null = null;
  let script: Script | null = null;
  if (stage) {
    script = scriptOf(stage, doc.cast);
    stageView = foldStage(stage, doc.cast, script, state.trail, state.ended);
    if (stageView.choice) {
      const voters = Object.values(state.votes);
      stageView.choice.options = stageView.choice.options.map((o, i) => ({ ...o, voters: voters.filter((v) => v.option === i).map((v) => v.name) }));
    }
    if (stageView.check) stageView.check.rolls = state.rolls;
    if (state.adlib) {
      const speaker = state.adlib.speaker ? (findCast(doc.cast, state.adlib.speaker)?.name ?? state.adlib.speaker) : null;
      stageView.line = { speaker, text: state.adlib.text };
      stageView.choice = null;
      stageView.check = null;
      stageView.actors = stageView.actors.map((a) => ({ ...a, speaking: speaker !== null && a.name === speaker }));
    }
  }
  const nodes = doc.nodes.flatMap((n): LiveNode[] => {
    const seen = visibleTo(state, n, 'player');
    if (role !== 'dm' && !seen) return [];
    return [{ ...n, ...(state.moved[n.id] ?? {}), data: liveData(n, state.values), secret: !seen }];
  });
  const ids = new Set(nodes.map((n) => n.id));
  const edges = doc.edges.flatMap((e) => {
    const seen = visibleTo(state, e, 'player') && !nodes.find((n) => n.id === e.from)?.secret && !nodes.find((n) => n.id === e.to)?.secret;
    if (!ids.has(e.from) || !ids.has(e.to) || (role !== 'dm' && !seen)) return [];
    return [{ ...e, secret: !seen }];
  });
  const view: StoryView = {
    boardId: state.board.id,
    title: state.board.title,
    display: state.display,
    focus: state.focus,
    stages: doc.stages.map((s) => ({ id: s.id, name: s.name })),
    stageId: stage?.id ?? null,
    stage: stageView,
    nodes,
    edges,
  };
  if (role === 'dm' && script && stage) {
    const at = state.ended ? null : (state.trail[state.trail.length - 1] ?? null);
    view.dm = {
      beats: script.beats.map((b, i) => ({ i, kind: b.kind, text: beatText(b, doc.cast), line: b.line })),
      at,
      labels: Object.keys(script.labels),
      errors: scriptErrors(stage, doc),
    };
  }
  return view;
}

// ── Cleaning what arrives from a browser ────────────────────────────────────

function cleanText(x: unknown, max: number): string {
  return typeof x === 'string' ? x.trim().slice(0, max) : '';
}

const cleanId = (x: unknown, fallback: string) => cleanText(x, 80) || fallback;

/** A storyboard document with everything that doesn't check out dropped. A player's page has no stages. */
export function cleanDoc(x: unknown, dm = true): StoryDoc {
  const d = (x ?? {}) as Partial<Record<keyof StoryDoc, unknown>>;
  const seen = new Set<string>();
  const unique = (id: string) => {
    let out = id;
    for (let n = 2; seen.has(out); n++) out = `${id}-${n}`;
    seen.add(out);
    return out;
  };
  const cast = (Array.isArray(d.cast) ? d.cast : []).slice(0, MAX_CAST).flatMap((raw, i): CastMember[] => {
    const c = (raw ?? {}) as Record<string, unknown>;
    const name = cleanText(c.name, 60);
    if (!name) return [];
    const expressions: Record<string, string> = {};
    if (c.expressions && typeof c.expressions === 'object') {
      for (const [k, v] of Object.entries(c.expressions as Record<string, unknown>).slice(0, 20)) {
        const key = cleanText(k, 40);
        const url = cleanUrl(v);
        if (key && url) expressions[key] = url;
      }
    }
    return [{ id: unique(cleanId(c.id, `cast-${i + 1}`)), name, portrait: cleanUrl(c.portrait), expressions }];
  });
  seen.clear();
  const stages = !dm ? [] : (Array.isArray(d.stages) ? d.stages : []).slice(0, MAX_STAGES).map((raw, i): Stage => {
    const s = (raw ?? {}) as Record<string, unknown>;
    return {
      id: unique(cleanId(s.id, `stage-${i + 1}`)),
      name: cleanText(s.name, 120) || `Stage ${i + 1}`,
      backdrop: cleanUrl(s.backdrop),
      script: typeof s.script === 'string' ? s.script.slice(0, MAX_SCRIPT) : '',
    };
  });
  const { nodes, edges } = cleanBoard(d.nodes, d.edges, dm);
  return { cast, stages, nodes, edges };
}

/** Storage can hold an older or broken shape; this makes it safe to use. */
export function normalizeStory(x: unknown): StoryState {
  const s = (x ?? {}) as Partial<StoryState>;
  const rev = typeof s.rev === 'number' ? s.rev : 0;
  if (!s.board || typeof s.board !== 'object') return { ...emptyStory(), rev };
  const doc = cleanDoc(s.board.doc);
  const obj = <T>(v: unknown): Record<string, T> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, T>) : {});
  return {
    rev,
    board: { id: String(s.board.id ?? ''), title: cleanText(s.board.title, 200) || 'Storyboard', doc },
    stageId: doc.stages.some((st) => st.id === s.stageId) ? s.stageId! : (doc.stages[0]?.id ?? null),
    trail: Array.isArray(s.trail) ? s.trail.filter((n) => Number.isInteger(n) && n >= 0).slice(-MAX_TRAIL) : [],
    ended: s.ended === true,
    adlib: s.adlib && typeof s.adlib.text === 'string' ? { speaker: s.adlib.speaker ?? null, text: s.adlib.text } : null,
    values: obj(s.values),
    shown: obj(s.shown),
    moved: obj(s.moved),
    votes: obj(s.votes),
    rolls: Array.isArray(s.rolls) ? s.rolls : [],
    display: s.display === 'board' ? 'board' : 'stage',
    focus: s.focus && typeof s.focus.target === 'string' ? s.focus : null,
  };
}

/** A new storyboard's document: one stage with a script that shows the syntax, and a board around it. */
export const starterDoc = (): StoryDoc => ({
  cast: [{ id: 'halga', name: 'Halga', portrait: null, expressions: {} }],
  stages: [
    {
      id: 'stage-1',
      name: 'Opening',
      backdrop: null,
      script: [
        '// One beat a line. A line with "Name:" is spoken; one without is narration.',
        'The harbour reeks of tar and old fish.',
        '> Halga left (wary)',
        "Halga: You're the ones Vayne sent?",
        '? What do you tell her?',
        '* We are -> yes',
        '* Who\'s asking? -> no',
        '# yes',
        'Halga: Then you\'re late.',
        '-> end',
        '# no',
        'Halga (angry): Wrong answer.',
        '{Suspicion +1}',
      ].join('\n'),
    },
  ],
  nodes: [
    { id: 'stage', kind: 'stage', x: 0, y: 0, w: 480, h: 270, hidden: false, data: { stageId: 'stage-1' } },
    { id: 'suspicion', kind: 'counter', x: 520, y: 0, w: 200, h: 110, hidden: false, data: { label: 'Suspicion', value: 0, min: 0, max: 5, style: 'pips', playersEdit: false } },
  ],
  edges: [],
});

/** A player's new page: a note to start from. */
export const starterPage = (): StoryDoc => ({
  cast: [],
  stages: [],
  nodes: [{ id: 'note-1', kind: 'note', x: 0, y: 0, w: 240, h: 160, hidden: false, data: { title: 'Notes', text: '', color: 'parchment', playersEdit: false } }],
  edges: [],
});
