import React, { useMemo, useState } from 'react';
import type { Character } from '@/features/characters/api';
import { cleanData, newNode, WIDGET_KINDS, WIDGETS, type BoardNode, type WidgetKind } from './board';
import type { LiveNode, StageView, StoryCommand, StoryDoc } from './story';
import { BoardCanvas } from './BoardCanvas';
import { EdgeInspector, NodeInspector } from './NodeInspector';
import type { BoardCtx } from './boardContext';

const newId = (p: string) => `${p}-${Math.random().toString(36).slice(2, 8)}`;


/**
 * The board editor: a palette of widgets to drag or click on, the canvas, and
 * the selected widget's settings. A DM's board can hold stages and hidden
 * widgets; a player's page can't.
 */
export function BoardEditor({
  campaignId,
  doc,
  onDoc,
  dm,
  characters,
  preview,
}: {
  campaignId: string;
  doc: StoryDoc;
  onDoc: (doc: StoryDoc) => void;
  dm: boolean;
  characters: Character[];
  /** What a stage widget shows while editing. */
  preview: { stage: StageView | null; stageId: string | null };
}) {
  const [selection, setSelection] = useState<{ nodes: string[]; edges: string[] }>({ nodes: [], edges: [] });
  const kinds = WIDGET_KINDS.filter((k) => dm || !WIDGETS[k].dmOnly);
  const live = useMemo<LiveNode[]>(() => doc.nodes.map((n) => ({ ...n, secret: false })), [doc.nodes]);

  const setNodes = (nodes: BoardNode[]) => {
    const ids = new Set(nodes.map((n) => n.id));
    onDoc({ ...doc, nodes, edges: doc.edges.filter((e) => ids.has(e.from) && ids.has(e.to)) });
  };
  const patchNode = (id: string, patch: Partial<BoardNode>) => setNodes(doc.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  const patchData = (id: string, patch: Record<string, unknown>) =>
    setNodes(doc.nodes.map((n) => (n.id === id ? { ...n, data: cleanData(n.kind, { ...n.data, ...patch }) } : n)));

  const add = (kind: WidgetKind, at?: { x: number; y: number }) => {
    // Clicked in the palette: beside whatever is rightmost.
    const right = doc.nodes.reduce((m, n) => Math.max(m, n.x + n.w), 0);
    const data = kind === 'stage' ? { stageId: doc.stages[0]?.id ?? '' } : {};
    const node = newNode(kind, at ?? { x: doc.nodes.length ? right + 40 : 0, y: 0 }, data);
    onDoc({ ...doc, nodes: [...doc.nodes, node] });
    setSelection({ nodes: [node.id], edges: [] });
  };

  const ctx = useMemo<Omit<BoardCtx, 'focusLocal'>>(
    () => ({
      mode: 'edit',
      stage: preview.stage,
      stageId: preview.stageId,
      stageNames: Object.fromEntries(doc.stages.map((s) => [s.id, s.name])),
      characters,
      now: Date.now,
      change: (node, patch) => patchData(node.id, patch),
      send: (_cmd: StoryCommand) => undefined,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [preview.stage, preview.stageId, doc, characters]
  );

  const node = selection.nodes.length === 1 ? doc.nodes.find((n) => n.id === selection.nodes[0]) : undefined;
  const edge = !node && selection.edges.length === 1 ? doc.edges.find((e) => e.id === selection.edges[0]) : undefined;

  return (
    <div className="flex-1 min-h-0 flex">
      <aside aria-label="Widgets" className="w-[168px] shrink-0 border-r border-rule flex flex-col gap-1 p-2 overflow-y-auto">
        <span className="t-label text-[10px] px-1 pb-1">Drag or click to add</span>
        {kinds.map((k) => (
          <button
            key={k}
            type="button"
            draggable
            onDragStart={(e) => e.dataTransfer.setData('application/x-tome-widget', k)}
            onClick={() => add(k)}
            title={WIDGETS[k].hint}
            className="text-left px-2.5 py-2 border border-rule hover:border-gilt-deep hover:bg-ink-2 text-[14px]"
          >
            {WIDGETS[k].label}
          </button>
        ))}
      </aside>
      <div className="flex-1 min-w-0 relative">
        <BoardCanvas
          nodes={live}
          edges={doc.edges}
          ctx={ctx}
          onNodes={setNodes}
          onEdges={(edges) => onDoc({ ...doc, edges })}
          selection={selection}
          onSelection={setSelection}
          onDropKind={(kind, at) => (WIDGET_KINDS.includes(kind as WidgetKind) && kinds.includes(kind as WidgetKind) ? add(kind as WidgetKind, at) : undefined)}
        />
      </div>
      <aside aria-label="Settings" className="w-[300px] shrink-0 border-l border-rule p-4 overflow-y-auto">
        {node ? (
          <NodeInspector
            node={node}
            nodes={doc.nodes}
            stages={doc.stages}
            characters={characters}
            campaignId={campaignId}
            dm={dm}
            onPatch={(p) => patchNode(node.id, p)}
            onData={(p) => patchData(node.id, p)}
            onDelete={() => {
              setNodes(doc.nodes.filter((n) => n.id !== node.id));
              setSelection({ nodes: [], edges: [] });
            }}
            onDuplicate={() => {
              const copy = { ...node, id: newId(node.kind), x: node.x + 24, y: node.y + 24 };
              onDoc({ ...doc, nodes: [...doc.nodes, copy] });
              setSelection({ nodes: [copy.id], edges: [] });
            }}
          />
        ) : edge ? (
          <EdgeInspector
            edge={edge}
            dm={dm}
            onPatch={(p) => onDoc({ ...doc, edges: doc.edges.map((e) => (e.id === edge.id ? { ...e, ...p } : e)) })}
            onDelete={() => {
              onDoc({ ...doc, edges: doc.edges.filter((e) => e.id !== edge.id) });
              setSelection({ nodes: [], edges: [] });
            }}
          />
        ) : (
          <div className="flex flex-col gap-2 t-small text-[13px]">
            <span className="t-h3 text-bone">The board</span>
            <p className="m-0">Add widgets from the left, drag them about, and pull a line from one widget's edge to another to connect them.</p>
            <p className="m-0">Click a widget or line to change it. Delete removes what's selected.</p>
            {dm && <p className="m-0">Hidden widgets stay off the players' screens until you reveal them at the table, or a script does with <code>{'{reveal Name}'}</code>.</p>}
          </div>
        )}
      </aside>
    </div>
  );
}
