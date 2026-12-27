import type { GeneratedEncounter } from '@/types/encounter';

export type MapKind = 'overworld' | 'local';

/** Tile coordinate: x is the column, y is the row. */
export type TilePoint = [number, number];

export interface TerrainGrid {
  width: number;
  height: number;
  /** Elevation step per tile (0..MAX_STEP). Water tiles hold their surface step. */
  heights: Uint8Array;
  /** BiomeId per tile. */
  biomes: Uint8Array;
  /**
   * Fine elevation per tile, ELEVATION_PER_STEP units a step, so rolling ground
   * isn't drawn as terraces. A land tile's step is this rounded (terrain/elevation.ts);
   * water tiles hold their surface. Absent means the ground is drawn from the steps.
   */
  elevation?: Uint16Array;
  /**
   * A battle map (MapKind 'local', 5 ft a cell): the ground is drawn calmer and
   * without mist. Set where the terrain is made or loaded, not stored with it.
   */
  local?: boolean;
  /** Paved cells on a battle map: 0 bare ground, 1 a worn track, 2 cobbles. */
  paving?: Uint8Array;
}

/** Terrain as stored in `maps.terrain` (base64-packed byte arrays; elevation is little-endian 16-bit). */
export interface StoredTerrain {
  heights: string;
  biomes: string;
  elevation?: string;
  paving?: string;
}

export type LandShape =
  | 'continent'
  | 'island'
  | 'archipelago'
  | 'coast-north'
  | 'coast-south'
  | 'coast-east'
  | 'coast-west'
  | 'landlocked';

export interface OverworldGenParams {
  seed: number;
  width: number;
  height: number;
  landShape: LandShape;
  /** 0..1 — how much of the land is hills and mountains. */
  mountains: number;
  /** 0..1 — dry to wet. */
  moisture: number;
  /** 0..1 — cold to hot. */
  temperature: number;
  settlements: number;
  rivers: number;
  roads: boolean;
  /** Land biomes the region may use (see PICKABLE_BIOMES); absent means all of them. */
  biomes?: number[];
  /** Miles per cell. Absent means MILES_PER_CELL. Features (hills, lakes, spacing) are sized in miles. */
  cellMiles?: number;
}

// --- Battle maps ------------------------------------------------------------

/** How a battle map's ground is laid out (gen/battlemap.ts). */
export type BattleLayout = 'open' | 'clearing' | 'road' | 'ford' | 'ridge' | 'ruin';

/** Cells a side: 120, 160 or 240 ft. */
export type BattleSize = 24 | 32 | 48;

/** What the region tile a fight happens on brings to its battle map (battleContextAt). */
export interface BattleContext {
  /** Sides (0..7, terrain/roads.ts DIRECTIONS) the road enters and leaves by. */
  road?: [number, number];
  /** Sides the river enters and leaves by. */
  river?: [number, number];
  /** The side the ground falls toward, and how many steps it drops across the map. */
  slope?: { toward: number; drop: number };
}

export interface BattleGenParams {
  seed: number;
  size: BattleSize;
  /** BiomeId of the ground the fight is on. */
  biome: number;
  layout: BattleLayout;
  context?: BattleContext;
  /** 0..1 — how much stands on the field: sparse to thick. */
  density: number;
}

/** A room of a dungeon, as an adventure module gives it (gen/dungeon.ts). */
export interface DungeonRoom {
  /** The module's key: "1", "A3", "crypt". */
  id: string;
  name?: string;
  /** Cells (5 ft each), each 1..40. */
  w: number;
  h: number;
  /** Top-left cell on the module's own map, when known. */
  at?: [number, number];
  /** A cave has a rough, noise-eaten edge inside its w×h box; still one connected floor. */
  shape?: 'rect' | 'cave';
  /** Steps above (+) or below (-) the dungeon's floor, -2..2; corridors ramp to meet it. */
  level?: number;
}

/** A way between two rooms, by their ids. */
export interface DungeonLink {
  from: string;
  to: string;
  width?: 1 | 2;
}

/** A dungeon battle map: rooms and corridors carved out of solid rock (gen/dungeon.ts). */
export interface DungeonGenParams {
  seed: number;
  layout: 'dungeon';
  rooms: DungeonRoom[];
  links: DungeonLink[];
  /** The room the party comes in by; the first room if absent. */
  entrance?: string;
  /** BiomeId of the rock; Mountain if absent. */
  biome?: number;
}

/** Where each side starts, as cell indices. */
export interface BattleZones {
  party: number[];
  foes: number[];
}

export interface BattleSettings {
  zones: BattleZones;
}

export type EncounterDifficulty = 'easy' | 'medium' | 'hard' | 'deadly';

export interface EncounterRules {
  /** Hours of travel between random encounter checks. */
  checkEveryHours: number;
  /** Chance (0..100) that a check produces an encounter. */
  chancePercent: number;
  /** Also check once per night spent camping. */
  checkAtNight: boolean;
  difficulty: EncounterDifficulty;
  maxMonsters: number;
}

/** A Notion Environment the DM mapped a biome to. */
export interface EnvironmentRef {
  id: string;
  name: string;
}

/** The sky over a map: render/sky.ts turns these and the world clock into sun, moon and light. */
export interface SkySettings {
  /** Paint the sky behind the map. Off leaves the dark backdrop; the light still follows the hour. */
  show: boolean;
  /** Which side of the map the sun crosses at midday. */
  noon: 'north' | 'south';
  /** The sun's height at midday, in degrees above the horizon. */
  noonHeight: number;
  /** Days from one full moon to the next. */
  moonCycle: number;
  /** A day (Day 1 is the first) on which the moon is full. */
  fullMoonDay: number;
}

export interface MapSettings {
  /** BiomeId (as string key) → Notion Environments used for random encounters. */
  biomeEnvironments: Record<string, EnvironmentRef[]>;
  encounters: EncounterRules;
  /** Missing on maps saved before the sky existed; see resolveSky. */
  sky?: Partial<SkySettings>;
  /** Battle maps only. */
  battle?: BattleSettings;
}

export interface MapDoc {
  id: string;
  campaignId: string;
  parentMapId: string | null;
  parentPinId: string | null;
  kind: MapKind;
  name: string;
  width: number;
  height: number;
  /** Miles per tile (overworld) or feet per cell (local). */
  scale: number;
  seed: number;
  genParams: OverworldGenParams | BattleGenParams | DungeonGenParams | null;
  terrain: TerrainGrid;
  settings: MapSettings;
  version: number;
  thumbnailPath: string | null;
  updatedAt: string;
}

/** Library listing: everything except the terrain payload. */
export type MapSummary = Omit<MapDoc, 'terrain' | 'settings' | 'genParams'>;

// --- Map objects ----------------------------------------------------------

export type MapObjectType = 'pin' | 'path' | 'prop' | 'label' | 'light' | 'wall' | 'door' | 'token';

export type PinType =
  | 'village'
  | 'town'
  | 'city'
  | 'castle'
  | 'ruin'
  | 'dungeon'
  | 'cave'
  | 'tower'
  | 'shrine'
  | 'camp'
  | 'landmark'
  | 'encounter';

export interface PinData {
  pinType: PinType;
  name: string;
  journalEntryId: string | null;
  notionLocationId: string | null;
  childMapId: string | null;
  /** Reveal to players automatically once the party has seen its tile. */
  autoReveal: boolean;
  /** Encounter pins carry the encounter that was rolled there. */
  encounter?: GeneratedEncounter;
}

export interface PathData {
  kind: 'river' | 'road';
  points: TilePoint[];
  /** "The King's Road", "the River Wyn". Unnamed roads are described by the places at their ends. */
  name?: string;
}

/** A name on the map. A label names the region (see terrain/regions.ts) of the tile it stands on. */
export interface LabelData {
  text: string;
  size: number;
}

/** A tree, rock or ruin standing on a battle map: one of the catalog's models (render/catalog.ts), scaled up to 5 ft cells. */
export interface PropData {
  model: string;
  /** Times the model's region-map size. */
  scale: number;
}

/** A hero or a foe standing on a battle map: x and y are its top-left square. */
export interface TokenData {
  name: string;
  notionCreatureId: string | null;
  /** The hero it is (characters table); a player moves their own. */
  characterId: string | null;
  size: string;
  /** Portrait: a D&D Beyond avatar, or the bestiary picture. */
  imageUrl?: string | null;
  side?: 'party' | 'foe' | 'npc';
  /** A model from the library (render/library.ts) to stand on the base, when the creature's own isn't the one wanted. */
  modelId?: string;
  /** Squares a side: 1 for Medium and smaller, 2 Large, 3 Huge, 4 Gargantuan. */
  cells?: number;
  stats?: { hp: number; maxHp: number; ac: number; conditions: string[]; initiative: number | null };
}

interface MapObjectBase<T extends MapObjectType, D> {
  id: string;
  mapId: string;
  type: T;
  x: number;
  y: number;
  z: number;
  rot: number;
  hidden: boolean;
  data: D;
}

export type PinObject = MapObjectBase<'pin', PinData>;
export type PathObject = MapObjectBase<'path', PathData>;
export type LabelObject = MapObjectBase<'label', LabelData>;
export type TokenObject = MapObjectBase<'token', TokenData>;
/** x and y are in cells with fractions (a prop needn't stand at a cell's middle); rot is radians. */
export type PropObject = MapObjectBase<'prop', PropData>;
export type GenericObject = MapObjectBase<'light' | 'wall' | 'door', Record<string, unknown>>;

export type MapObject = PinObject | PathObject | LabelObject | TokenObject | PropObject | GenericObject;

// --- Live table -----------------------------------------------------------

export type Weather = 'clear' | 'overcast' | 'rain' | 'storm' | 'snow' | 'fog';

export interface LiveSession {
  campaignId: string;
  status: 'live' | 'ended';
  activeMapId: string | null;
  partyMapId: string | null;
  partyX: number;
  partyY: number;
  /** In-game minutes since Day 1, 00:00. */
  worldMinutes: number;
  weather: Weather;
  notionSessionId: string | null;
  updatedAt: string;
}

export type TravelPace = 'slow' | 'normal' | 'fast';

export interface TravelLogEntry {
  id: string;
  campaignId: string;
  mapId: string;
  from: TilePoint;
  to: TilePoint;
  path: TilePoint[];
  minutes: number;
  miles: number;
  pace: TravelPace;
  startedAt: number;
  encounter: { atIndex: number; biome: string; summary: string } | null;
  createdAt: string;
}
