// The board half of a storyboard (docs/storyboards-plan.md): a free canvas of
// widgets and the lines between them, as in Lucidchart. The DM's boards and the
// players' own pages are the same thing. Pure: imported by the Worker and the app.
//
// A node is stored with its authored data. At the table, what changes live (a
// counter's value, a token moved, a clue revealed) is kept apart in the
// TableRoom's state as `values`, laid over the data when it's drawn, so the
// authored board is never rewritten by play.

export type WidgetKind =
  | 'stage'
  | 'token'
  | 'counter'
  | 'clock'
  | 'timer'
  | 'stat'
  | 'party'
  | 'note'
  | 'image'
  | 'checklist'
  | 'menu'
  | 'dice'
  | 'text';

export const WIDGET_KINDS: WidgetKind[] = ['stage', 'token', 'counter', 'clock', 'timer', 'stat', 'party', 'note', 'image', 'checklist', 'menu', 'dice', 'text'];

export interface WidgetInfo {
  label: string;
  hint: string;
  w: number;
  h: number;
  /** Only the DM's boards hold it (a stage needs the storyboard's script). */
  dmOnly?: boolean;
}

export const WIDGETS: Record<WidgetKind, WidgetInfo> = {
  stage: { label: 'Stage', hint: 'The dialogue scene, played from the script', w: 480, h: 270, dmOnly: true },
  token: { label: 'Token', hint: 'A character, creature or marker to move about', w: 96, h: 116 },
  counter: { label: 'Counter', hint: 'A number or pips: alarm, torches, days left', w: 200, h: 110 },
  clock: { label: 'Clock', hint: 'A segmented progress clock', w: 160, h: 190 },
  timer: { label: 'Timer', hint: 'A real-time countdown', w: 200, h: 110 },
  stat: { label: 'Stat card', hint: 'An NPC or creature: portrait and quick stats', w: 260, h: 220 },
  party: { label: 'Party', hint: "The heroes' portraits, from the campaign", w: 420, h: 120 },
  note: { label: 'Note', hint: 'A sticky note or a clue', w: 220, h: 150 },
  image: { label: 'Image', hint: 'A handout, map or picture', w: 300, h: 220 },
  checklist: { label: 'Checklist', hint: 'Objectives to tick off', w: 240, h: 180 },
  menu: { label: 'Icon menu', hint: 'An icon that opens a menu of links and reveals', w: 64, h: 64 },
  dice: { label: 'Dice', hint: 'A roll anyone at the table can make', w: 180, h: 120 },
  text: { label: 'Text', hint: 'A heading or label', w: 260, h: 60 },
};

export interface BoardNode {
  id: string;
  kind: WidgetKind;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Kept from players until the DM reveals it at the table. */
  hidden: boolean;
  data: Record<string, unknown>;
}

export interface BoardEdge {
  id: string;
  from: string;
  to: string;
  label: string;
  hidden: boolean;
}

export interface MenuItem {
  label: string;
  /** focus: pan to a node · reveal: show a hidden node (DM) · link: open an address · text: show a line. */
  action: 'focus' | 'reveal' | 'link' | 'text';
  /** A node id for focus and reveal, an address for link, the words for text. */
  target: string;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

export interface Stat {
  label: string;
  value: string;
}

export const MAX_NODES = 300;
export const MAX_EDGES = 600;
const MAX_SIDE = 4000;
const MAX_COORD = 100_000;
const TOKEN_COLORS = ['gilt', 'blood', 'azure', 'verdant', 'violet', 'bone'] as const;
export type TokenColor = (typeof TOKEN_COLORS)[number];
export const MENU_ICONS = ['diamond', 'scroll', 'key', 'skull', 'eye', 'coin', 'sword', 'door', 'star', 'question'] as const;
export type MenuIcon = (typeof MENU_ICONS)[number];

// ── Cleaning ────────────────────────────────────────────────────────────────

const text = (x: unknown, max: number): string => (typeof x === 'string' ? x.slice(0, max) : typeof x === 'number' ? String(x).slice(0, max) : '');
const line = (x: unknown, max: number): string => text(x, max).replace(/[\r\n]+/g, ' ').trim();
const num = (x: unknown, fallback: number, min = -1e9, max = 1e9): number => {
  const n = typeof x === 'number' ? x : typeof x === 'string' && x.trim() ? Number(x) : NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const int = (x: unknown, fallback: number, min?: number, max?: number) => Math.round(num(x, fallback, min, max));
const bool = (x: unknown) => x === true;
const oneOf = <T extends string>(x: unknown, list: readonly T[], fallback: T): T => (list.includes(x as T) ? (x as T) : fallback);

/** Only http(s), same-origin paths and data images are drawn. */
export function cleanUrl(x: unknown): string | null {
  const s = line(x, 4000);
  if (!s) return null;
  if (/^https?:\/\//i.test(s) || (s.startsWith('/') && !s.startsWith('//')) || /^data:image\//i.test(s)) return s;
  return null;
}

/** A widget's data for its kind, with defaults filled and the rest dropped. */
export function cleanData(kind: WidgetKind, raw: unknown): Record<string, unknown> {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const playersEdit = bool(d.playersEdit);
  switch (kind) {
    case 'stage':
      return { stageId: line(d.stageId, 80) };
    case 'token':
      return {
        name: line(d.name, 60) || 'Token',
        image: cleanUrl(d.image),
        color: oneOf(d.color, TOKEN_COLORS, 'gilt'),
        caption: line(d.caption, 80),
        characterId: line(d.characterId, 80) || null,
        playersMove: bool(d.playersMove),
      };
    case 'counter': {
      const min = int(d.min, 0, -9999, 9999);
      const max = Math.max(min, int(d.max, 10, -9999, 9999));
      return { label: line(d.label, 60) || 'Counter', value: int(d.value, 0, min, max), min, max, style: oneOf(d.style, ['number', 'pips'] as const, 'number'), playersEdit };
    }
    case 'clock': {
      const segments = int(d.segments, 6, 2, 12);
      return { label: line(d.label, 60) || 'Clock', segments, filled: int(d.filled, 0, 0, segments), playersEdit };
    }
    case 'timer': {
      const seconds = int(d.seconds, 300, 1, 24 * 3600);
      return {
        label: line(d.label, 60) || 'Timer',
        seconds,
        // Live only: when it started (server ms) and how much was left then.
        startedAt: d.startedAt == null ? null : num(d.startedAt, 0),
        remaining: num(d.remaining, seconds, 0, seconds),
      };
    }
    case 'stat':
      return {
        name: line(d.name, 80) || 'Someone',
        subtitle: line(d.subtitle, 120),
        image: cleanUrl(d.image),
        stats: (Array.isArray(d.stats) ? d.stats : []).slice(0, 12).map((s) => ({ label: line((s as Stat)?.label, 30), value: line((s as Stat)?.value, 40) })).filter((s) => s.label || s.value),
        note: text(d.note, 2000),
        playersEdit,
      };
    case 'party':
      return { label: line(d.label, 60) || 'The party' };
    case 'note':
      return { title: line(d.title, 80), text: text(d.text, 4000), color: oneOf(d.color, ['parchment', 'gilt', 'blood', 'azure', 'verdant'] as const, 'parchment'), playersEdit };
    case 'image':
      return { url: cleanUrl(d.url), caption: line(d.caption, 200) };
    case 'checklist':
      return {
        title: line(d.title, 80) || 'Objectives',
        items: (Array.isArray(d.items) ? d.items : []).slice(0, 40).map((it, i) => ({
          id: line((it as ChecklistItem)?.id, 40) || `item-${i + 1}`,
          text: line((it as ChecklistItem)?.text, 200),
          done: bool((it as ChecklistItem)?.done),
        })),
        playersEdit,
      };
    case 'menu':
      return {
        label: line(d.label, 60),
        icon: oneOf(d.icon, MENU_ICONS, 'diamond'),
        items: (Array.isArray(d.items) ? d.items : []).slice(0, 20).flatMap((it): MenuItem[] => {
          const m = (it ?? {}) as Partial<MenuItem>;
          const action = oneOf(m.action, ['focus', 'reveal', 'link', 'text'] as const, 'text');
          const target = action === 'link' ? (cleanUrl(m.target) ?? '') : action === 'text' ? text(m.target, 1000) : line(m.target, 80);
          const label = line(m.label, 60);
          return label ? [{ label, action, target }] : [];
        }),
      };
    case 'dice':
      return {
        label: line(d.label, 60) || 'Roll',
        formula: parseFormula(line(d.formula, 30)) ? line(d.formula, 30) : '1d20',
        // Live only: the last roll.
        last: cleanRoll(d.last),
      };
    case 'text':
      return { text: text(d.text, 400) || 'Heading', size: oneOf(d.size, ['sm', 'md', 'lg', 'xl'] as const, 'lg') };
  }
}

function cleanRoll(x: unknown): DiceRoll | null {
  const r = x as DiceRoll | null;
  if (!r || typeof r !== 'object' || typeof r.total !== 'number') return null;
  return { by: line(r.by, 60), formula: line(r.formula, 30), rolls: (Array.isArray(r.rolls) ? r.rolls : []).slice(0, 20).map((n) => int(n, 0)), total: int(r.total, 0), at: num(r.at, 0) };
}

export function cleanNode(raw: unknown, i = 0, dm = true): BoardNode | null {
  const n = (raw ?? {}) as Partial<BoardNode>;
  if (!WIDGET_KINDS.includes(n.kind as WidgetKind)) return null;
  const kind = n.kind as WidgetKind;
  if (WIDGETS[kind].dmOnly && !dm) return null;
  return {
    id: line(n.id, 80) || `node-${i + 1}`,
    kind,
    x: num(n.x, 0, -MAX_COORD, MAX_COORD),
    y: num(n.y, 0, -MAX_COORD, MAX_COORD),
    w: num(n.w, WIDGETS[kind].w, 24, MAX_SIDE),
    h: num(n.h, WIDGETS[kind].h, 24, MAX_SIDE),
    hidden: bool(n.hidden),
    data: cleanData(kind, n.data),
  };
}

/** A board's nodes and edges: ids made unique, edges kept only between nodes that exist. */
export function cleanBoard(rawNodes: unknown, rawEdges: unknown, dm = true): { nodes: BoardNode[]; edges: BoardEdge[] } {
  const seen = new Set<string>();
  const nodes = (Array.isArray(rawNodes) ? rawNodes : []).slice(0, MAX_NODES).flatMap((raw, i) => {
    const node = cleanNode(raw, i, dm);
    if (!node) return [];
    let id = node.id;
    for (let k = 2; seen.has(id); k++) id = `${node.id}-${k}`;
    seen.add(id);
    return [{ ...node, id }];
  });
  const edgeIds = new Set<string>();
  const edges = (Array.isArray(rawEdges) ? rawEdges : []).slice(0, MAX_EDGES).flatMap((raw, i): BoardEdge[] => {
    const e = (raw ?? {}) as Partial<BoardEdge>;
    const from = line(e.from, 80);
    const to = line(e.to, 80);
    if (!seen.has(from) || !seen.has(to) || from === to) return [];
    let id = line(e.id, 80) || `edge-${i + 1}`;
    for (let k = 2; edgeIds.has(id); k++) id = `${line(e.id, 80) || 'edge'}-${k}`;
    edgeIds.add(id);
    return [{ id, from, to, label: line(e.label, 80), hidden: bool(e.hidden) }];
  });
  return { nodes, edges };
}

/** A new widget of `kind` at `at`, its data filled with defaults. */
export function newNode(kind: WidgetKind, at: { x: number; y: number }, data: Record<string, unknown> = {}): BoardNode {
  const info = WIDGETS[kind];
  return { id: `${kind}-${Math.random().toString(36).slice(2, 8)}`, kind, x: Math.round(at.x), y: Math.round(at.y), w: info.w, h: info.h, hidden: false, data: cleanData(kind, data) };
}

// ── Dice ────────────────────────────────────────────────────────────────────

export interface DiceRoll {
  by: string;
  formula: string;
  rolls: number[];
  total: number;
  at: number;
}

/** "2d6+3", "d20", "1d8-1": count, sides and the flat bonus. */
export function parseFormula(f: string): { count: number; sides: number; bonus: number } | null {
  const m = /^\s*(\d{0,2})d(\d{1,3})\s*(?:([+-])\s*(\d{1,3}))?\s*$/i.exec(f);
  if (!m) return null;
  const count = m[1] ? Number(m[1]) : 1;
  const sides = Number(m[2]);
  if (count < 1 || count > 20 || sides < 2 || sides > 100) return null;
  return { count, sides, bonus: m[3] ? (m[3] === '-' ? -1 : 1) * Number(m[4]) : 0 };
}

export function rollFormula(formula: string, rand: () => number): { rolls: number[]; total: number } | null {
  const f = parseFormula(formula);
  if (!f) return null;
  const rolls = Array.from({ length: f.count }, () => 1 + Math.floor(rand() * f.sides));
  return { rolls, total: rolls.reduce((a, b) => a + b, 0) + f.bonus };
}

// ── Live values ─────────────────────────────────────────────────────────────

/** What a live patch may change, by kind; anything else in a patch is ignored. */
const LIVE_KEYS: Partial<Record<WidgetKind, string[]>> = {
  token: ['caption'],
  counter: ['value'],
  clock: ['filled'],
  timer: ['startedAt', 'remaining'],
  stat: ['note', 'stats', 'subtitle'],
  note: ['text', 'title'],
  checklist: ['items'],
  dice: ['last'],
};

/** Which keys a player may change on a node: none unless the DM let them. */
export function playerKeys(node: BoardNode): string[] {
  if (node.kind === 'dice') return [];
  return node.data.playersEdit ? (LIVE_KEYS[node.kind] ?? []) : [];
}

/** A node's data with the live values laid over it. */
export function liveData(node: BoardNode, values: Record<string, Record<string, unknown>> | undefined): Record<string, unknown> {
  const v = values?.[node.id];
  return v ? cleanData(node.kind, { ...node.data, ...v }) : node.data;
}

/** The part of `patch` that may land on `node`, cleaned; null when nothing does. */
export function livePatch(node: BoardNode, patch: unknown, keys = LIVE_KEYS[node.kind] ?? []): Record<string, unknown> | null {
  if (!patch || typeof patch !== 'object') return null;
  const p = patch as Record<string, unknown>;
  const allowed = keys.filter((k) => k in p);
  if (!allowed.length) return null;
  const merged = cleanData(node.kind, { ...node.data, ...p });
  return Object.fromEntries(allowed.map((k) => [k, merged[k]]));
}

/** Seconds left on a timer at server time `now`. */
export function timerLeft(data: Record<string, unknown>, now: number): number {
  const remaining = typeof data.remaining === 'number' ? data.remaining : Number(data.seconds) || 0;
  if (typeof data.startedAt !== 'number') return remaining;
  return Math.max(0, remaining - (now - data.startedAt) / 1000);
}

// ── Finding a widget by what the script calls it ────────────────────────────

const norm = (s: string) => s.trim().toLowerCase();

/** The name a widget goes by: its label, title or name. */
export function widgetName(node: BoardNode): string {
  const d = node.data;
  return line(d.label ?? d.title ?? d.name ?? d.text ?? d.caption, 80);
}

/** The node a script means by `name`: its id, or its label, title or name. */
export function findWidget(nodes: BoardNode[], name: string): BoardNode | undefined {
  const n = norm(name);
  return nodes.find((x) => norm(x.id) === n) ?? nodes.find((x) => norm(widgetName(x)) === n);
}
