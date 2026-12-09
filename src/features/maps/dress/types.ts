import type { Tactical } from '../battle/tactical';
import type { LibraryModel } from '../render/library';
import type { BattleZones, PropObject, TerrainGrid, TokenObject } from '../types';

/** Everything the scene dresser reads: the battle map as it stands, and the library to dress it from. */
export interface DressInput {
  mapId: string;
  terrain: TerrainGrid;
  tactical: Tactical;
  zones: BattleZones;
  biome: number;
  /** The layout it was generated with: open, clearing, road, ford, ridge or ruin. */
  layout: string;
  /** 0..1, how much stands on the field. */
  density: number;
  seed: number;
  /** Props and tokens already on the map: left where they are, and kept clear. */
  props: PropObject[];
  tokens: TokenObject[];
  library: LibraryModel[];
  /** Scenes the DM rated well before, shown to the model as examples (dress_runs). */
  examples?: Example[];
}

/** A well-rated scene from an earlier dressing: what it became and the calls that made it. */
export interface Example {
  role: Role;
  story: string;
  calls: string[];
}

/** One tool call a model made, kept for training. */
export interface Call {
  name: string;
  input: Record<string, unknown>;
  result: string;
  error?: boolean;
}

/** The part a scene plays in the fight, which decides what suits it. */
export type Role = 'party camp' | 'approach' | 'flank' | 'foe ground' | 'request';

/** A stretch of the map dressed in one go: cells x0..x1-1, y0..y1-1. */
export interface Scene {
  name: string;
  role: Role;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** About how many props it should get. */
  budget: number;
}

/** One prop to place: a library id, the top-left cell of its footprint (map cells) and quarter turns. */
export interface Placement {
  id: string;
  x: number;
  y: number;
  turns: number;
}

/** A tool the dresser can call, in the shape the Anthropic API and MCP both take. */
export interface ToolDef {
  name: string;
  description: string;
  input_schema: { type: 'object'; properties: Record<string, unknown>; required?: string[] };
}

export type Block =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };

export interface Message {
  role: 'user' | 'assistant';
  content: string | Block[];
}

/** One turn of a model conversation: what it said and which tools it wants called. */
export type Converse = (system: string, messages: Message[], tools: ToolDef[]) => Promise<{ content: Block[]; stop_reason: string }>;

export interface SceneResult {
  name: string;
  role: Role;
  placed: number;
  rejected: number;
  /** 'ai' when the model's placements were used, 'rules' when the rule-based dresser stood in. */
  by: 'ai' | 'rules';
  /** One line of what the scene looks like now, handed to the next scene. */
  story: string;
  /** Why the model's answer wasn't used, when it wasn't. */
  note?: string;
  /** What the model was shown and every tool call it made (ai scenes), for the training record. */
  brief?: string;
  calls?: Call[];
}

export interface Dressing {
  objects: Omit<PropObject, 'id'>[];
  /** Ids of props already on the map that a request asked to take away. */
  removed: string[];
  scenes: SceneResult[];
}
