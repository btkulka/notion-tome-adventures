// What every widget on a board reads (./widgets.tsx): who's looking, the stage on screen, and how
// a change is made. Kept apart from the widgets so fast refresh keeps working on them.
import { createContext } from 'react';
import type { Character } from '@/features/characters/api';
import type { BoardNode } from './board';
import type { LiveNode, StageView, StoryCommand } from './story';

/** edit: the editor · dm: running it at the table · player: a player at the table · view: reading a shared page. */
export type BoardMode = 'edit' | 'dm' | 'player' | 'view';

export interface BoardCtx {
  mode: BoardMode;
  /** The stage on screen (at the table, or the editor's preview), and which stage it is. */
  stage: StageView | null;
  stageId: string | null;
  stageNames: Record<string, string>;
  characters: Character[];
  /** Server time, for timers. */
  now: () => number;
  /** Changes a widget's value: the editor writes it into the board, the table sends it. */
  change: (node: BoardNode, patch: Record<string, unknown>) => void;
  /** Table commands that aren't a value change (rolls, timers, showing, stages). */
  send: (cmd: StoryCommand) => void;
  /** Pans this screen to a node. */
  focusLocal: (id: string) => void;
  /** A player clicking the stage widget: show the stage full screen. */
  openStage?: () => void;
}

export const BoardContext = createContext<BoardCtx | null>(null);

export type FlowData = { node: LiveNode };

export const MENU_GLYPHS: Record<string, string> = {
  diamond: 'M12 3l9 9-9 9-9-9z',
  scroll: 'M6 4h11a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zM6 4a2 2 0 0 0-2 2v2h2 M9 9h7 M9 13h7',
  key: 'M14 7a4 4 0 1 1-3.5 6L4 19v-3h3v-3h2.5A4 4 0 0 1 14 7z',
  skull: 'M12 3a8 8 0 0 0-5 14v3h10v-3a8 8 0 0 0-5-14z M9 11h.01 M15 11h.01 M10 20v-2 M14 20v-2',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  coin: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v10 M9 9.5c0-1 1.3-1.5 3-1.5s3 .7 3 1.8-1.3 1.7-3 1.7-3 .6-3 1.7S10.3 15 12 15s3-.5 3-1.5',
  sword: 'M14.5 3H21v6.5L9 21l-3-3L18 6 M4 16l4 4 M3 21l2-2',
  door: 'M5 21V4l9-1v18 M14 3h5v18H3 M11 12h.01',
  star: 'M12 3l2.7 5.6 6.3.9-4.5 4.4 1 6.1-5.5-2.9-5.5 2.9 1-6.1L3 9.5l6.3-.9z',
  question: 'M9 9a3 3 0 1 1 4 2.8c-.8.4-1 1-1 2.2 M12 17h.01',
};
