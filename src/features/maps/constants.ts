/** World units per tile edge. A region cell is a quarter mile (MILES_PER_CELL); a local cell is 5 ft. */
export const TILE_SIZE = 1;

/** Miles per cell on a region map. Stored per map as `MapDoc.scale`, so logic reads the map's own value. */
export const MILES_PER_CELL = 0.25;

/** World height of one elevation step. */
export const STEP_HEIGHT = 0.4;

/** Highest elevation step a tile can have. */
export const MAX_STEP = 20;

/** Ocean surface step. The lowest land sits one step above it. */
export const SEA_STEP = 4;

/**
 * Fine elevation units per step (`TerrainGrid.elevation`). The ground is drawn
 * from the fine value; travel, sight and editing read the whole step.
 */
export const ELEVATION_PER_STEP = 256;

/** Region default size, in cells (32 miles at a quarter mile each). */
export const DEFAULT_OVERWORLD_SIZE = 128;

/** Largest region either side, in cells (64 miles). Keeps instanced draws and payloads small. */
export const MAX_OVERWORLD_SIZE = 256;

// --- Battle maps (MapKind 'local') ---------------------------------------------

/** Feet per cell on a battle map. Stored per map as `MapDoc.scale`. */
export const FEET_PER_CELL = 5;

/**
 * Feet per elevation step on a battle map. A step a cell is a walkable slope,
 * two is rough going (where the ground's rock begins to show), three or more is a climb.
 */
export const FEET_PER_STEP = 2.5;

/** The step a battle map's ground is laid around, and the range it keeps to (snow paints above 14). */
export const BATTLE_BASE_STEP = 8;
export const BATTLE_MIN_STEP = 6;
export const BATTLE_MAX_STEP = 14;

/** Battle map sizes, in cells a side. */
export const BATTLE_SIZES = [24, 32, 48] as const;
