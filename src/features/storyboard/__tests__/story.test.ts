import { describe, expect, it } from 'vitest';
import {
  cleanDoc,
  emptyStory,
  normalizeStory,
  parseScript,
  reduce,
  scriptErrors,
  viewOf,
  walk,
  type CastMember,
  type Sender,
  type Stage,
  type StoryCommand,
  type StoryDoc,
  type StoryState,
} from '../story';
import { cleanBoard, parseFormula, rollFormula, timerLeft, type BoardNode } from '../board';

const cast: CastMember[] = [
  { id: 'halga', name: 'Halga', portrait: '/a/halga.png', expressions: { angry: '/a/halga-angry.png' } },
  { id: 'vayne', name: 'Vayne', portrait: '/a/vayne.png', expressions: {} },
];

const script = [
  '// the harbour',
  'Rain on the docks.',
  '> Halga left (wary)',
  "Halga: You're late.",
  '? What do you say?',
  '* Sorry -> sorry',
  '* Nothing',
  '! Intimidation DC 14 -> cowed | angry',
  '# cowed',
  '{reveal Ledger}',
  'Halga: Fine. Take it.',
  '-> end',
  '# angry',
  '{Alarm +2}',
  'halga (angry): Guards!',
  '-> end',
  '# sorry',
  '> Vayne right',
  '[backdrop: /a/office.png]',
  'Vayne: Apology noted.',
  '{tick Goals: Meet Vayne}',
  '{start Fuse}',
  '< Halga',
  'A door slams.',
].join('\n');

const stage: Stage = { id: 's1', name: 'Harbour', backdrop: '/a/docks.png', script };

const node = (id: string, kind: BoardNode['kind'], data: Record<string, unknown>, hidden = false): BoardNode => ({ id, kind, x: 0, y: 0, w: 100, h: 100, hidden, data });

const nodes = cleanBoard(
  [
    node('stage', 'stage', { stageId: 's1' }),
    node('alarm', 'counter', { label: 'Alarm', value: 0, min: 0, max: 5 }),
    node('ledger', 'note', { title: 'Ledger', text: 'Bribes to the Boneheart' }, true),
    node('goals', 'checklist', { title: 'Goals', items: [{ id: 'g1', text: 'Meet Vayne', done: false }] }),
    node('fuse', 'timer', { label: 'Fuse', seconds: 60 }),
    node('d', 'dice', { label: 'Luck', formula: '2d6+1' }),
    node('tok', 'token', { name: 'Ash', playersMove: true }),
    node('npc', 'token', { name: 'Guard' }),
    node('tally', 'counter', { label: 'Tally', value: 1, playersEdit: true }),
  ],
  [{ id: 'e1', from: 'alarm', to: 'ledger', label: 'hides' }]
);

const doc: StoryDoc = { cast, stages: [stage, { id: 's2', name: 'Office', backdrop: null, script: 'Vayne: Well?' }], ...nodes };
const board = { id: 'sb1', title: 'The harbour', doc };

const DM: Sender = { userId: 'dm', name: 'The DM', role: 'dm' };
const ASH: Sender = { userId: 'p1', name: 'Ash', role: 'player' };
const BO: Sender = { userId: 'p2', name: 'Bo', role: 'player' };
let dice = 0;
const ctx = { now: 1000, rand: () => [0.5, 0.25, 0.95][dice++ % 3] };
const run = (s: StoryState, cmd: StoryCommand, who: Sender = DM, now = 1000) => reduce(s, cmd, who, { ...ctx, now });
const present = () => run(emptyStory(), { op: 'present', board });
const line = (s: StoryState) => viewOf(s, 'player')?.stage?.line?.text;

describe('parseScript', () => {
  it('reads every kind of beat', () => {
    const { beats, labels, errors } = parseScript(script, cast);
    expect(errors).toEqual([]);
    expect(beats.slice(0, 5).map((b) => b.kind)).toEqual(['line', 'enter', 'line', 'choice', 'check']);
    expect(beats[3]).toMatchObject({ kind: 'choice', prompt: 'What do you say?', options: [{ text: 'Sorry', label: 'sorry' }, { text: 'Nothing', label: null }] });
    expect(beats[4]).toMatchObject({ kind: 'check', skill: 'Intimidation', dc: 14, pass: 'cowed', fail: 'angry' });
    expect(Object.keys(labels)).toEqual(['cowed', 'angry', 'sorry']);
    expect(beats.find((b) => b.kind === 'effect' && b.effect.op === 'add')).toMatchObject({ effect: { op: 'add', target: 'Alarm', n: 2 } });
  });

  it('lets strangers speak but not enter, and flags missing labels', () => {
    const { beats, errors } = parseScript('Dockhand: Oi!\n> Dockhand left\n-> nowhere\n? Empty', cast);
    expect(beats[0]).toEqual({ kind: 'line', speaker: 'Dockhand', expression: null, text: 'Oi!', line: 1 });
    expect(errors.map((e) => e.line)).toEqual([2, 3, 4]);
  });

  it('treats a link as narration, and [backdrop] as clearing it', () => {
    const { beats } = parseScript('See https://example.com/map\n[backdrop]', cast);
    expect(beats[0]).toMatchObject({ kind: 'line', speaker: null });
    expect(beats[1]).toMatchObject({ kind: 'backdrop', url: null });
  });

  it('knows which widgets the effects name', () => {
    expect(scriptErrors({ ...stage, script: '{Alarm +1}\n{reveal Nope}' }, doc)).toEqual([{ line: 2, message: 'There is no widget called "Nope" on the board' }]);
  });

  it('stops a loop with nothing to wait on', () => {
    const s = parseScript('# a\n-> a', cast);
    expect(walk(s, 0).stop).toBeNull();
  });
});

describe('playing a scene', () => {
  it('opens on the first line, the stage empty', () => {
    const s = present();
    expect(viewOf(s, 'player')?.stage).toMatchObject({ backdrop: '/a/docks.png', actors: [], line: { speaker: null, text: 'Rain on the docks.' } });
  });

  it('brings people on as the script reaches them, the speaker lit', () => {
    const s = run(present(), { op: 'next' });
    expect(viewOf(s, 'player')?.stage?.actors).toEqual([{ id: 'halga', name: 'Halga', side: 'left', expression: 'wary', portrait: '/a/halga.png', speaking: true }]);
  });

  it('waits on a choice; players vote and the DM picks', () => {
    let s = run(run(present(), { op: 'next' }), { op: 'next' });
    expect(viewOf(s, 'player')?.stage?.choice?.prompt).toBe('What do you say?');
    expect(run(s, { op: 'next' })).toBe(s);
    s = run(s, { op: 'vote', option: 0 }, ASH);
    s = run(s, { op: 'vote', option: 1 }, BO);
    expect(viewOf(s, 'player')?.stage?.choice?.options.map((o) => o.voters)).toEqual([['Ash'], ['Bo']]);
    expect(run(s, { op: 'choose', option: 0 }, ASH)).toBe(s);
    s = run(s, { op: 'choose', option: 0 });
    expect(line(s)).toBe('Apology noted.');
    expect(viewOf(s, 'player')?.stage?.backdrop).toBe('/a/office.png');
    s = run(s, { op: 'next' });
    expect(line(s)).toBe('A door slams.');
    const v = viewOf(s, 'player')!;
    expect(v.stage?.actors.map((a) => a.id)).toEqual(['vayne']);
    expect(v.nodes.find((n) => n.id === 'goals')?.data.items).toEqual([{ id: 'g1', text: 'Meet Vayne', done: true }]);
    expect(v.nodes.find((n) => n.id === 'fuse')?.data).toMatchObject({ startedAt: 1000, remaining: 60 });
  });

  it('falls through an option with no label to the check, where players roll and the DM rules', () => {
    let s = run(run(run(present(), { op: 'next' }), { op: 'next' }), { op: 'choose', option: 1 });
    expect(viewOf(s, 'player')?.stage?.check).toMatchObject({ skill: 'Intimidation', dc: 14 });
    s = run(s, { op: 'checkRoll', mod: 3 }, ASH);
    expect(run(s, { op: 'checkRoll', mod: 3 }, ASH)).toBe(s);
    expect(viewOf(s, 'player')?.stage?.check?.rolls[0]).toMatchObject({ name: 'Ash', mod: 3 });
    const won = run(s, { op: 'resolve', pass: true });
    expect(line(won)).toBe('Fine. Take it.');
    expect(viewOf(won, 'player')?.nodes.some((n) => n.id === 'ledger')).toBe(true);
    const lost = run(s, { op: 'resolve', pass: false });
    expect(line(lost)).toBe('Guards!');
    expect(viewOf(lost, 'player')?.nodes.find((n) => n.id === 'alarm')?.data.value).toBe(2);
    expect(viewOf(run(lost, { op: 'next' }), 'player')?.stage).toMatchObject({ ended: true, line: null });
  });

  it('goes back to the stop before, without undoing what happened', () => {
    let s = run(run(run(present(), { op: 'next' }), { op: 'next' }), { op: 'choose', option: 1 });
    s = run(s, { op: 'resolve', pass: false });
    s = run(s, { op: 'back' });
    expect(viewOf(s, 'player')?.stage?.check).not.toBeNull();
    expect(viewOf(s, 'player')?.nodes.find((n) => n.id === 'alarm')?.data.value).toBe(2);
  });

  it('shows an ad-lib until the next step', () => {
    let s = run(present(), { op: 'adlib', speaker: 'vayne', text: 'Make it quick.' });
    expect(viewOf(s, 'player')?.stage?.line).toEqual({ speaker: 'Vayne', text: 'Make it quick.' });
    s = run(s, { op: 'next' });
    expect(s.adlib).toBeNull();
  });

  it('changes stage, restarts and closes', () => {
    let s = run(present(), { op: 'stage', stageId: 's2' });
    expect(viewOf(s, 'player')?.stage).toMatchObject({ name: 'Office', line: { speaker: 'Vayne', text: 'Well?' } });
    expect(run(s, { op: 'stage', stageId: 'nope' })).toBe(s);
    s = run(s, { op: 'close' });
    expect(viewOf(s, 'player')).toBeNull();
  });
});

describe('the board at the table', () => {
  it('keeps hidden widgets and their lines from players until shown', () => {
    let s = present();
    expect(viewOf(s, 'player')?.nodes.map((n) => n.id)).not.toContain('ledger');
    expect(viewOf(s, 'player')?.edges).toEqual([]);
    expect(viewOf(s, 'dm')?.nodes.find((n) => n.id === 'ledger')?.secret).toBe(true);
    s = run(s, { op: 'show', id: 'ledger', on: true });
    expect(viewOf(s, 'player')?.edges.map((e) => e.id)).toEqual(['e1']);
    expect(JSON.stringify(viewOf(present(), 'player'))).not.toContain('Boneheart');
  });

  it('gives players no script', () => {
    const v = viewOf(present(), 'player')!;
    expect(v.dm).toBeUndefined();
    expect(JSON.stringify(v)).not.toContain('A door slams');
    expect(viewOf(present(), 'dm')?.dm?.beats.length).toBeGreaterThan(10);
  });

  it('lets the DM set values, players only what they were let', () => {
    let s = present();
    s = run(s, { op: 'set', nodeId: 'alarm', patch: { value: 9, label: 'Hacked' } });
    expect(viewOf(s, 'player')?.nodes.find((n) => n.id === 'alarm')?.data).toMatchObject({ value: 5, label: 'Alarm' });
    expect(run(s, { op: 'set', nodeId: 'alarm', patch: { value: 0 } }, ASH)).toBe(s);
    s = run(s, { op: 'set', nodeId: 'tally', patch: { value: 4 } }, ASH);
    expect(viewOf(s, 'player')?.nodes.find((n) => n.id === 'tally')?.data.value).toBe(4);
  });

  it('moves tokens: the DM any, players only those they may', () => {
    let s = run(present(), { op: 'move', nodeId: 'tok', x: 40.4, y: 12 }, ASH);
    expect(viewOf(s, 'player')?.nodes.find((n) => n.id === 'tok')).toMatchObject({ x: 40, y: 12 });
    expect(run(s, { op: 'move', nodeId: 'npc', x: 1, y: 1 }, ASH)).toBe(s);
    s = run(s, { op: 'move', nodeId: 'npc', x: 1, y: 1 });
    expect(s.moved.npc).toEqual({ x: 1, y: 1 });
  });

  it('rolls dice for anyone, and runs timers on the table clock', () => {
    dice = 0;
    let s = run(present(), { op: 'roll', nodeId: 'd' }, BO);
    expect(viewOf(s, 'player')?.nodes.find((n) => n.id === 'd')?.data.last).toEqual({ by: 'Bo', formula: '2d6+1', rolls: [4, 2], total: 7, at: 1000 });
    s = run(s, { op: 'timer', nodeId: 'fuse', run: true }, DM, 0);
    const fuse = viewOf(s, 'player')!.nodes.find((n) => n.id === 'fuse')!.data;
    expect(timerLeft(fuse, 15_000)).toBe(45);
    expect(run(s, { op: 'timer', nodeId: 'fuse', run: false }, ASH)).toBe(s);
  });

  it('pulls everyone to a widget, or back to the stage', () => {
    let s = run(present(), { op: 'focus', target: 'alarm' });
    expect(viewOf(s, 'player')).toMatchObject({ display: 'board', focus: { target: 'alarm', n: 1 } });
    s = run(s, { op: 'focus', target: 'stage' });
    expect(viewOf(s, 'player')).toMatchObject({ display: 'stage', focus: { target: 'stage', n: 2 } });
  });

  it('presents a page with no stages as a board', () => {
    const s = run(emptyStory(), { op: 'present', board: { id: 'p', title: 'Ash\'s notes', doc: { ...doc, stages: [] } } });
    expect(viewOf(s, 'player')).toMatchObject({ display: 'board', stage: null });
  });

  it('survives storage holding something odd', () => {
    expect(normalizeStory(undefined)).toEqual(emptyStory());
    const s = run(present(), { op: 'set', nodeId: 'alarm', patch: { value: 3 } });
    expect(normalizeStory(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});

describe('cleaning', () => {
  it('drops what does not check out', () => {
    const d = cleanDoc({
      cast: [{ id: 'x', name: 'X', portrait: 'javascript:alert(1)', expressions: { sad: 'https://e.com/s.png', bad: 'ftp://no' } }, { name: '' }, { id: 'x', name: 'X2' }],
      stages: [{ name: 'A', script: 5 }],
      nodes: [{ kind: 'bogus' }, { id: 'n', kind: 'counter', data: { value: 99, max: 3 } }, { id: 'n', kind: 'text' }],
      edges: [{ from: 'n', to: 'n-2' }, { from: 'n', to: 'gone' }],
    });
    expect(d.cast).toEqual([
      { id: 'x', name: 'X', portrait: null, expressions: { sad: 'https://e.com/s.png' } },
      { id: 'x-2', name: 'X2', portrait: null, expressions: {} },
    ]);
    expect(d.stages).toEqual([{ id: 'stage-1', name: 'A', backdrop: null, script: '' }]);
    expect(d.nodes.map((n) => n.id)).toEqual(['n', 'n-2']);
    expect(d.nodes[0].data.value).toBe(3);
    expect(d.edges).toEqual([{ id: 'edge-1', from: 'n', to: 'n-2', label: '', hidden: false }]);
  });

  it("keeps stages and the stage widget off a player's page", () => {
    const d = cleanDoc({ stages: [{ name: 'A' }], nodes: [{ kind: 'stage' }, { kind: 'note' }] }, false);
    expect(d.stages).toEqual([]);
    expect(d.nodes.map((n) => n.kind)).toEqual(['note']);
  });

  it('reads dice formulas', () => {
    expect(parseFormula('2d6+3')).toEqual({ count: 2, sides: 6, bonus: 3 });
    expect(parseFormula('d20')).toEqual({ count: 1, sides: 20, bonus: 0 });
    expect(parseFormula('99d6')).toBeNull();
    expect(rollFormula('1d4-1', () => 0.99)).toEqual({ rolls: [4], total: 3 });
  });
});
