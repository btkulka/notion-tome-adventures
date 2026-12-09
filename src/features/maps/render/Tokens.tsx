import { useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { FEET_PER_CELL } from '../constants';
import type { TerrainGrid, TilePoint, TokenObject } from '../types';
import { dragHandlers, type Picker } from './drag';
import { groundHeight } from './geometry';
import { MiniBase, TokenModel } from './LibraryModels';
import { useLibrary } from './library';

const GILT = '#C4A35A';
const BLOOD = '#A63A35';
const NPC = '#7F9AA8';

const initials = (name: string) => name.split(/[\s_.]+/).filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';

/** A square ring on the ground, a creature's space. */
function Ring({ terrain, x, y, cells, color, dashed }: { terrain: TerrainGrid; x: number; y: number; cells: number; color: string; dashed?: boolean }) {
  const geometry = useMemo(() => {
    const h = cells * 0.45;
    return new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-h, 0, -h), new THREE.Vector3(h, 0, -h), new THREE.Vector3(h, 0, h), new THREE.Vector3(-h, 0, h)]);
  }, [cells]);
  const cx = x + cells / 2;
  const cy = y + cells / 2;
  return (
    <lineLoop geometry={geometry} position={[cx, groundHeight(terrain, cx, cy) + 0.04, cy]} raycast={() => null} onUpdate={(l) => dashed && l.computeLineDistances()}>
      {dashed ? <lineDashedMaterial color={color} dashSize={0.12} gapSize={0.08} /> : <lineBasicMaterial color={color} />}
    </lineLoop>
  );
}

/**
 * Heroes and foes on a battle map: each a portrait standing over a ring that
 * marks its space, sized with the zoom so it stays a creature on its squares.
 * A token the viewer may move drags from square to square; while it does, the
 * ring follows and the distance shows in feet.
 */
export function Tokens({
  terrain,
  tokens,
  isDm,
  pick,
  canDrag,
  selectedId,
  onSelect,
  onDrop,
}: {
  terrain: TerrainGrid;
  tokens: TokenObject[];
  isDm: boolean;
  pick: Picker | null;
  canDrag?: (token: TokenObject) => boolean;
  selectedId?: string | null;
  onSelect?: (token: TokenObject) => void;
  onDrop?: (token: TokenObject, tile: TilePoint) => void;
}) {
  const library = useLibrary();
  const root = useRef<HTMLDivElement[]>([]);
  const zoom = useRef(0);
  const [dragging, setDragging] = useState<{ id: string; tile: TilePoint } | null>(null);

  // Ortho zoom is pixels per square: portraits follow it.
  useFrame(({ camera }) => {
    const z = (camera as THREE.OrthographicCamera).zoom;
    if (Math.abs(z - zoom.current) < 0.05) return;
    zoom.current = z;
    for (const el of root.current) el?.style.setProperty('--cell', `${z}px`);
  });

  root.current = [];
  return (
    <group>
      {tokens.map((token) => {
        const cells = Math.max(1, token.data.cells ?? 1);
        const foe = token.data.side === 'foe';
        const color = foe ? BLOOD : token.data.side === 'npc' ? NPC : GILT;
        // Its model, if the library has one: the one picked on the token, else the bestiary monster's.
        const model = library && (token.data.modelId ? library.get(token.data.modelId) : library.forMonster(token.data.notionCreatureId));
        const drag = dragging?.id === token.id ? dragging.tile : null;
        const movable = !!onDrop && (canDrag?.(token) ?? isDm);
        const cx = token.x + cells / 2;
        const cy = token.y + cells / 2;
        const feet = drag ? Math.max(Math.abs(drag[0] - token.x), Math.abs(drag[1] - token.y)) * FEET_PER_CELL : 0;
        const handlers = dragHandlers({
          pick,
          onClick: () => onSelect?.(token),
          onMove: movable ? (tile) => setDragging({ id: token.id, tile }) : undefined,
          onDrop: movable
            ? (tile) => {
                setDragging(null);
                if (tile[0] !== token.x || tile[1] !== token.y) onDrop?.(token, tile);
              }
            : undefined,
        });
        const selected = token.id === selectedId;
        return (
          <group key={token.id}>
            <MiniBase terrain={terrain} x={token.x} y={token.y} cells={cells} color={color} selected={selected} />
            {model && !token.hidden && <TokenModel terrain={terrain} x={token.x} y={token.y} cells={cells} model={model} />}
            <Ring terrain={terrain} x={token.x} y={token.y} cells={cells} color={selected ? '#DEC27F' : color} dashed={token.hidden} />
            {drag && <Ring terrain={terrain} x={drag[0]} y={drag[1]} cells={cells} color="#D6CFBE" />}
            <Html position={[cx, groundHeight(terrain, cx, cy) + 0.05, cy]} center zIndexRange={[25, 0]} style={{ pointerEvents: 'auto' }}>
              <div
                ref={(el) => {
                  if (!el) return;
                  root.current.push(el);
                  if (zoom.current) el.style.setProperty('--cell', `${zoom.current}px`);
                }}
                className="flex flex-col items-center"
                // With a model standing there the portrait shrinks to a badge over its head.
                style={{ transform: model ? `translateY(calc(var(--cell, 30px) * ${-(model.size[1] * cells * 0.82 + 0.35)}))` : 'translateY(-55%)' }}
              >
                <button
                  type="button"
                  {...handlers}
                  title={`${token.data.name}${token.hidden ? ' (hidden from players)' : ''}${movable ? ' · drag to move' : ''}`}
                  aria-label={token.data.name}
                  className={`t-portrait tier-${foe ? 'ember' : 'azure'}`}
                  style={{
                    width: `max(26px, calc(var(--cell, 30px) * ${cells * (model ? 0.4 : 0.78)}))`,
                    height: `max(26px, calc(var(--cell, 30px) * ${cells * (model ? 0.4 : 0.78)}))`,
                    fontSize: `max(10px, calc(var(--cell, 30px) * ${cells * (model ? 0.14 : 0.26)}))`,
                    borderColor: selected ? '#DEC27F' : color,
                    borderWidth: 2,
                    opacity: token.hidden ? (isDm ? 0.55 : 0) : 1,
                    borderStyle: token.hidden ? 'dashed' : 'solid',
                    cursor: movable ? 'grab' : onSelect ? 'pointer' : 'default',
                    touchAction: 'none',
                    padding: 0,
                    overflow: 'hidden',
                  }}
                >
                  {token.data.imageUrl ? <img src={token.data.imageUrl} alt="" draggable={false} className="h-full w-full object-cover pointer-events-none" /> : initials(token.data.name)}
                </button>
                <span className="w-px h-2" style={{ background: color }} />
                {drag && (
                  <span className="t-map-label px-2 h-[20px] flex items-center bg-[rgba(14,13,15,0.94)] font-display text-[11px] font-semibold tracking-[0.12em] text-bone" style={{ border: `1px solid ${GILT}` }}>
                    {feet} ft
                  </span>
                )}
              </div>
            </Html>
          </group>
        );
      })}
    </group>
  );
}
