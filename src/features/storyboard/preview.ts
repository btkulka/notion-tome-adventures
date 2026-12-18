import { useEffect, useMemo, useRef, useState } from 'react';
import { emptyStory, reduce, viewOf, type Sender, type StoryCommand, type StoryDoc, type StoryState } from './story';

const ME: Sender = { userId: 'preview', name: 'You', role: 'dm' };
const CTX = () => ({ now: Date.now(), rand: Math.random });

/**
 * Plays a stage in the editor the way the table will, with the same rules:
 * the preview is the table's own reducer run on this screen.
 */
export function useStagePreview(doc: StoryDoc, stageId: string | null) {
  const [state, setState] = useState<StoryState>(emptyStory);
  const steps = useRef(0);
  const stage = doc.stages.find((s) => s.id === stageId);
  const script = stage?.script;
  // Re-present on every edit, then step back to about where the preview was.
  useEffect(() => {
    if (!stage) return setState(emptyStory());
    let s = reduce(emptyStory(), { op: 'present', board: { id: 'preview', title: '', doc }, stageId: stage.id }, ME, CTX());
    for (let i = 0; i < steps.current; i++) {
      const next = reduce(s, { op: 'next' }, ME, CTX());
      if (next === s) break;
      s = next;
    }
    setState(s);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageId, script, doc.cast, doc.nodes]);
  const send = (cmd: StoryCommand) => {
    if (cmd.op === 'next') steps.current++;
    if (cmd.op === 'back') steps.current = Math.max(0, steps.current - 1);
    if (cmd.op === 'restart' || cmd.op === 'stage') steps.current = 0;
    setState((s) => reduce(s, cmd, ME, CTX()));
  };
  const view = useMemo(() => viewOf(state, 'dm'), [state]);
  return { view, send };
}
