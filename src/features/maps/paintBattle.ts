import { kitOf } from './battle/kit';
import { BATTLE_BASE_STEP } from './constants';
import type { PropSpec } from './gen/battlemap';
import { BIOMES, isWater, type BiomeId } from './terrain/biomes';
import type { BattleZones, TerrainGrid } from './types';

/** Pixels a cell is painted at. */
export const BATTLE_CELL_PX = 14;

const TRACK = '#8A7148';
const COBBLE = '#8C8780';
const PARTY = '#DEC27F';
const FOES = '#C0524B';

const shade = (hex: string, k: number) =>
  `rgb(${[1, 3, 5].map((n) => Math.round(Math.min(255, parseInt(hex.slice(n, n + 2), 16) * k))).join(',')})`;

/**
 * Paints a battle map top-down as a chart: the ground by biome and height, the
 * grid, what stands on it and where each side starts. The generator's preview;
 * the 3D map is the real thing.
 */
export function paintBattle(canvas: HTMLCanvasElement, terrain: TerrainGrid, props: PropSpec[], zones?: BattleZones) {
  const { width: W, height: H, heights, biomes, paving } = terrain;
  const px = BATTLE_CELL_PX;
  if (canvas.width !== W * px) canvas.width = W * px;
  if (canvas.height !== H * px) canvas.height = H * px;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const hex = paving?.[i] === 2 ? COBBLE : paving?.[i] === 1 ? TRACK : BIOMES[biomes[i] as BiomeId]?.top ?? '#555555';
      const up = y > 0 ? heights[i - W] : heights[i];
      const left = x > 0 ? heights[i - 1] : heights[i];
      // Lit from the north-west, and a little lighter the higher it stands.
      const light = isWater(biomes[i]) ? 1 : 1 + (heights[i] - (up + left) / 2) * 0.14 + (heights[i] - BATTLE_BASE_STEP) * 0.05;
      ctx.fillStyle = shade(hex, Math.max(0.45, Math.min(1.4, light)));
      ctx.fillRect(x * px, y * px, px, px);
    }
  }

  ctx.strokeStyle = 'rgba(10,10,11,0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= W; x++) {
    ctx.moveTo(x * px + 0.5, 0);
    ctx.lineTo(x * px + 0.5, H * px);
  }
  for (let y = 0; y <= H; y++) {
    ctx.moveTo(0, y * px + 0.5);
    ctx.lineTo(W * px, y * px + 0.5);
  }
  ctx.stroke();

  // Cliffs: a heavy line along every edge with a climb's drop across it.
  ctx.strokeStyle = 'rgba(14,12,10,0.85)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (x + 1 < W && Math.abs(heights[i] - heights[i + 1]) >= 3 && !isWater(biomes[i]) && !isWater(biomes[i + 1])) {
        ctx.moveTo((x + 1) * px, y * px);
        ctx.lineTo((x + 1) * px, (y + 1) * px);
      }
      if (y + 1 < H && Math.abs(heights[i] - heights[i + W]) >= 3 && !isWater(biomes[i]) && !isWater(biomes[i + W])) {
        ctx.moveTo(x * px, (y + 1) * px);
        ctx.lineTo((x + 1) * px, (y + 1) * px);
      }
    }
  }
  ctx.stroke();

  const outline = (cells: number[], color: string) => {
    const inZone = new Set(cells);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const i of cells) {
      const x = i % W;
      const y = (i - x) / W;
      // A cell's side is drawn where the zone ends.
      if (!inZone.has(i - W) || y === 0) ctx.rect(x * px, y * px, px, 0);
      if (!inZone.has(i + W) || y === H - 1) ctx.rect(x * px, (y + 1) * px, px, 0);
      if (!inZone.has(i - 1) || x === 0) ctx.rect(x * px, y * px, 0, px);
      if (!inZone.has(i + 1) || x === W - 1) ctx.rect((x + 1) * px, y * px, 0, px);
    }
    ctx.stroke();
  };
  if (zones) {
    outline(zones.party, PARTY);
    outline(zones.foes, FOES);
  }

  // Undergrowth first, then stone, then the trees' crowns over both.
  const order = { growth: 0, rock: 1, piece: 2, tree: 3 } as const;
  const drawn = props
    .map((p) => ({ p, kind: kitOf(p.model)?.kind ?? 'rock' }))
    .sort((a, b) => order[a.kind] - order[b.kind]);
  for (const { p, kind } of drawn) {
    const cx = p.x * px;
    const cy = p.y * px;
    if (kind === 'tree') {
      ctx.fillStyle = 'rgba(24,46,28,0.62)';
      ctx.beginPath();
      ctx.arc(cx, cy, 0.2 * p.scale * px, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#2A1F16';
      ctx.fillRect(cx - 2, cy - 2, 4, 4);
    } else if (kind === 'rock') {
      ctx.fillStyle = '#7F7A74';
      ctx.strokeStyle = 'rgba(10,10,11,0.6)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, 0.1 * p.scale * px, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (kind === 'piece') {
      const r = 0.28 * p.scale * px;
      ctx.fillStyle = 'rgba(156,150,140,0.55)';
      ctx.strokeStyle = 'rgba(10,10,11,0.7)';
      ctx.lineWidth = 1.5;
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
    } else {
      ctx.fillStyle = 'rgba(52,84,44,0.8)';
      ctx.beginPath();
      ctx.arc(cx, cy, 0.22 * px, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
