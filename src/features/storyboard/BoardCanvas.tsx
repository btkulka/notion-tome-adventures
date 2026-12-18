import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  BackgroundVariant,
  ConnectionMode,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Connection,
  type Edge,
  type EdgeChangeset,
  type Node,
  type NodeChangeset,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { BoardEdge, BoardNode } from './board';
import type { LiveNode } from './story';
import { BoardContext, type BoardCtx, type FlowData } from './boardContext';
import { WidgetNode } from './widgets';

const NODE_TYPES = { widget: WidgetNode };
type FlowNode = Node<FlowData, 'widget'>;

const toFlowNode = (n: LiveNode, draggable: boolean, selected: boolean): FlowNode => ({
  id: n.id,
  type: 'widget',
  position: { x: n.x, y: n.y },
  width: n.w,
  height: n.h,
  data: { node: n },
  draggable,
  selected,
  // Menus open over their neighbours.
  zIndex: n.kind === 'menu' ? 10 : n.kind === 'token' ? 5 : 0,
});

const toFlowEdge = (e: BoardEdge & { secret?: boolean }, selected: boolean): Edge => ({
  id: e.id,
  source: e.from,
  target: e.to,
  label: e.label || undefined,
  selected,
  type: 'smoothstep',
  markerEnd: { type: MarkerType.ArrowClosed, color: '#6E5A31' },
  style: { stroke: e.secret ? '#5A5249' : '#8F7A4A', strokeWidth: 1.6, strokeDasharray: e.secret || e.hidden ? '5 4' : undefined },
  labelStyle: { fill: '#E6DDC8', fontFamily: 'Spectral, Georgia, serif', fontSize: 13 },
  labelBgStyle: { fill: '#121113' },
  labelBgPadding: [6, 3],
});

/** Pans to a node when `focus.n` changes (the DM pulling everyone's view), or when asked locally. */
function Focuser({ focus, request }: { focus: { target: string; n: number } | null; request: { id: string; n: number } | null }) {
  const flow = useReactFlow();
  const go = useCallback((id: string) => {
    if (id === 'stage') return;
    flow.fitView({ nodes: [{ id }], duration: 600, padding: 0.6, maxZoom: 1.4 });
  }, [flow]);
  useEffect(() => {
    if (focus) go(focus.target);
  }, [focus?.n, go]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (request) go(request.id);
  }, [request?.n, go]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

export interface BoardCanvasProps {
  nodes: LiveNode[];
  edges: (BoardEdge & { secret?: boolean })[];
  ctx: Omit<BoardCtx, 'focusLocal'>;
  /** The editor: every change to the board comes back here. */
  onNodes?: (nodes: BoardNode[]) => void;
  onEdges?: (edges: BoardEdge[]) => void;
  /** Selection, for the editor's inspector. */
  selection?: { nodes: string[]; edges: string[] };
  onSelection?: (s: { nodes: string[]; edges: string[] }) => void;
  /** At the table: a token dropped somewhere new. */
  onMove?: (id: string, x: number, y: number) => void;
  /** Whether this screen may drag a node at the table. */
  canDrag?: (n: LiveNode) => boolean;
  focus?: { target: string; n: number } | null;
  /** Things dropped from outside (the editor's palette). */
  onDropKind?: (kind: string, at: { x: number; y: number }) => void;
  className?: string;
}

function Canvas({ nodes, edges, ctx, onNodes, onEdges, selection, onSelection, onMove, canDrag, focus = null, onDropKind, className = '' }: BoardCanvasProps) {
  const editing = ctx.mode === 'edit';
  const flow = useReactFlow();
  const [request, setRequest] = useState<{ id: string; n: number } | null>(null);
  // Where a node is mid-drag at the table, until the table sends it back moved.
  const [dragging, setDragging] = useState<Record<string, { x: number; y: number }>>({});
  const selected = useMemo(() => new Set(selection?.nodes ?? []), [selection]);
  const selectedEdges = useMemo(() => new Set(selection?.edges ?? []), [selection]);

  const flowNodes = useMemo(
    () => nodes.map((n) => toFlowNode(dragging[n.id] ? { ...n, ...dragging[n.id] } : n, editing || !!canDrag?.(n), selected.has(n.id))),
    [nodes, dragging, editing, canDrag, selected]
  );
  const flowEdges = useMemo(() => edges.map((e) => toFlowEdge(e, selectedEdges.has(e.id))), [edges, selectedEdges]);

  // Once the table's copy has caught up with a drop, the local position goes.
  useEffect(() => {
    setDragging((d) => {
      const left = Object.fromEntries(Object.entries(d).filter(([id, p]) => {
        const n = nodes.find((x) => x.id === id);
        return n && (n.x !== p.x || n.y !== p.y);
      }));
      return Object.keys(left).length === Object.keys(d).length ? d : left;
    });
  }, [nodes]);

  const latest = useRef({ nodes, edges, flowNodes, flowEdges });
  latest.current = { nodes, edges, flowNodes, flowEdges };

  const onNodesChange = useCallback((changes: NodeChangeset<FlowNode>) => {
    const { nodes: current, flowNodes: currentFlow } = latest.current;
    const next = changes.applyTo(currentFlow);
    if (onSelection) {
      const sel = next.filter((n) => n.selected).map((n) => n.id);
      const before = currentFlow.filter((n) => n.selected).map((n) => n.id);
      if (sel.join() !== before.join()) onSelection({ nodes: sel, edges: latest.current.flowEdges.filter((e) => e.selected).map((e) => e.id) });
    }
    if (editing && onNodes) {
      const byId = new Map(next.map((n) => [n.id, n]));
      const changed = current.length !== next.length || current.some((n) => {
        const f = byId.get(n.id);
        // Measuring reports fractions of a pixel; only a real move or resize counts.
        return !f || Math.round(f.position.x) !== n.x || Math.round(f.position.y) !== n.y || Math.round(f.width ?? n.w) !== n.w || Math.round(f.height ?? n.h) !== n.h;
      });
      if (changed) {
        onNodes(current.filter((n) => byId.has(n.id)).map((n) => {
          const f = byId.get(n.id)!;
          const { secret: _secret, ...plain } = n;
          return { ...plain, x: Math.round(f.position.x), y: Math.round(f.position.y), w: Math.round(f.width ?? n.w), h: Math.round(f.height ?? n.h) };
        }));
      }
      return;
    }
    // At the table only drags land, kept here until dropped.
    const moved: Record<string, { x: number; y: number }> = {};
    for (const n of next) {
      const before = currentFlow.find((f) => f.id === n.id);
      if (before && (before.position.x !== n.position.x || before.position.y !== n.position.y)) moved[n.id] = { x: n.position.x, y: n.position.y };
    }
    if (Object.keys(moved).length) setDragging((d) => ({ ...d, ...moved }));
  }, [editing, onNodes, onSelection]);

  const onEdgesChange = useCallback((changes: EdgeChangeset<Edge>) => {
    const { edges: current, flowEdges: currentFlow, flowNodes: currentNodes } = latest.current;
    const next = changes.applyTo(currentFlow);
    if (onSelection) {
      const sel = next.filter((e) => e.selected).map((e) => e.id);
      if (sel.join() !== currentFlow.filter((e) => e.selected).map((e) => e.id).join()) onSelection({ nodes: currentNodes.filter((n) => n.selected).map((n) => n.id), edges: sel });
    }
    if (editing && onEdges && next.length !== current.length) {
      const keep = new Set(next.map((e) => e.id));
      onEdges(current.filter((e) => keep.has(e.id)).map(({ secret: _s, ...e }) => e));
    }
  }, [editing, onEdges, onSelection]);

  const onConnect = useCallback((c: Connection) => {
    if (!editing || !onEdges || !c.source || !c.target || c.source === c.target) return;
    const current = latest.current.edges;
    if (current.some((e) => e.from === c.source && e.to === c.target)) return;
    onEdges([...current.map(({ secret: _s, ...e }) => e), { id: `edge-${Math.random().toString(36).slice(2, 8)}`, from: c.source, to: c.target, label: '', hidden: false }]);
  }, [editing, onEdges]);

  const fullCtx = useMemo<BoardCtx>(() => ({ ...ctx, focusLocal: (id) => setRequest((r) => ({ id, n: (r?.n ?? 0) + 1 })) }), [ctx]);

  return (
    <BoardContext.Provider value={fullCtx}>
      <div
        className={`relative h-full w-full storyboard-canvas ${className}`}
        onDragOver={onDropKind ? (e) => e.preventDefault() : undefined}
        onDrop={
          onDropKind
            ? (e) => {
                const kind = e.dataTransfer.getData('application/x-tome-widget');
                if (!kind) return;
                e.preventDefault();
                onDropKind(kind, flow.screenToFlowPosition({ x: e.clientX, y: e.clientY }));
              }
            : undefined
        }
      >
        <ReactFlow
          nodes={flowNodes}
          edges={flowEdges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          onNodeDragStop={(_, node) => {
            if (!editing && onMove) onMove(node.id, Math.round(node.position.x), Math.round(node.position.y));
          }}
          connectionMode={ConnectionMode.Loose}
          nodesConnectable={editing}
          elementsSelectable={editing}
          edgesFocusable={editing}
          deleteKeyCode={editing ? ['Delete', 'Backspace'] : null}
          snapToGrid={editing}
          snapGrid={[8, 8]}
          minZoom={0.15}
          maxZoom={3}
          fitView
          fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
          forceColorMode="dark"
          proOptions={{ hideAttribution: true }}
        >
          <Background variant={BackgroundVariant.Dots} gap={24} size={1.2} color="#2E2A30" />
          <Controls showInteractive={false} position="bottom-left" />
          <MiniMap pannable zoomable position="bottom-right" nodeColor={(n) => ((n.data as FlowData).node.secret ? '#3A3530' : '#6E5A31')} maskColor="rgba(10,10,11,0.7)" style={{ background: '#121113' }} />
          <Focuser focus={focus} request={request} />
        </ReactFlow>
      </div>
    </BoardContext.Provider>
  );
}

/**
 * A storyboard's board on React Flow: pan, zoom, drag and connect, with every
 * widget a React component (./widgets.tsx). The editor gets every change back;
 * the table gets token moves, and widgets send their own commands.
 */
export function BoardCanvas(props: BoardCanvasProps) {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  );
}
