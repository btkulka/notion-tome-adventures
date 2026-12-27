import React from 'react';
import { Link } from 'react-router-dom';
import type { PinObject } from '@/features/maps/types';
import { useJournal } from './useJournal';

export function DmPinCard({ campaign, pin, close }: { campaign: string; pin: PinObject; close: () => void }) {
  const { entries, save, loading, error } = useJournal(campaign, true);
  const entry = entries.find(e => e.id === pin.data.journalEntryId);
  return (
    <aside className="t-frame absolute z-30 right-4 top-4 w-80 max-w-[90%] max-h-[80%] overflow-auto p-5 flex flex-col gap-3">
      <header className="flex justify-between items-center">
        <h2 className="t-h2">{pin.data.name}</h2>
        <button className="t-btn t-btn--quiet" onClick={close} aria-label="Close">×</button>
      </header>
      {error && <p role="alert">{error.message}</p>}
      {entry && 'notes' in entry ? <>
        <Link className="text-gilt underline" to={'/journal?entry=' + entry.id}>{entry.name}</Link>
        <p className="t-lore whitespace-pre-wrap">{entry.summary}</p>
        {entry.playerText && <p className="whitespace-pre-wrap">{entry.playerText}</p>}
        <label className="flex gap-2 items-center">
          <input type="checkbox" checked={!entry.hidden} disabled={save.isPending}
            onChange={e => save.mutate({ id: entry.id, hidden: !e.target.checked })} />
          Known to players
        </label>
        <span className="t-label">DM notes</span>
        <p className="whitespace-pre-wrap">{entry.notes}</p>
      </> : loading ? 'Reading…' : 'No linked entry.'}
      {pin.data.childMapId && <Link className="t-btn" to={'/maps/' + pin.data.childMapId}>Open its map</Link>}
    </aside>
  );
}
