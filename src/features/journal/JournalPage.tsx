import React, { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { CampaignGate } from '@/features/suite/CampaignGate';
import { JOURNAL_TYPES, type DmEntry, type Entry } from './entries';
import { useJournal } from './useJournal';

export default function JournalPage() {
  const { campaignId } = useParams();
  if (campaignId) return <Journal key={campaignId} campaign={campaignId} dm={false} />;
  return <CampaignGate>{c => <Journal key={c.id} campaign={c.id} dm />}</CampaignGate>;
}

const blank: DmEntry = { id: '', name: '', type: 'Location', summary: '', playerText: '', species: '', notes: '', hidden: true, relations: [] };

function isDmEntry(entry: Entry): entry is DmEntry {
  return 'hidden' in entry && 'notes' in entry;
}

function Journal({ campaign, dm }: { campaign: string; dm: boolean }) {
  const { entries, loading, error, save, remove } = useJournal(campaign, dm);
  const [params, select] = useSearchParams();
  const id = params.get('entry');
  const [search, setSearch] = useState('');
  const [type, setType] = useState('');
  const entry: Entry | DmEntry = dm && id === 'new' ? blank : entries.find(e => e.id === id);
  const filtered = entries.filter(e => (!type || e.type === type) && e.name.toLowerCase().includes(search.trim().toLowerCase()));
  const types = [...new Set(entries.map(e => e.type))].sort();

  return (
    <main className="t-root min-h-svh p-4 md:p-8">
      <div className="mx-auto max-w-5xl flex flex-col gap-5">
        <header className="flex items-center justify-between gap-3">
          <h1 className="t-h1">Journal</h1>
          {dm ? <Link className="t-btn" to="?entry=new">New entry</Link>
            : <Link className="t-btn" to={`/play/${campaign}`}>Back to table</Link>}
        </header>
        {error && <p role="alert" className="text-blood-text">{error.message}</p>}
        <div className="grid md:grid-cols-[17rem_minmax(0,1fr)] gap-5 items-start">
          <nav aria-label="Journal entries" className={`${id ? 'hidden md:flex' : 'flex'} flex-col gap-3 md:max-h-[72svh] overflow-y-auto`}>
            <input className="t-input" type="search" aria-label="Find by name" placeholder="Find by name" value={search} onChange={e => setSearch(e.target.value)} />
            <select className="t-input" aria-label="Entry type" value={type} onChange={e => setType(e.target.value)}>
              <option value="">All types</option>
              {types.map(t => <option key={t}>{t}</option>)}
            </select>
            {loading ? 'Reading journal…' : !filtered.length && (entries.length ? 'No matches' : dm ? 'No entries yet.' : 'No entries shared yet.')}
            {types.map(t => {
              const group = filtered.filter(e => e.type === t).sort((a, b) => a.name.localeCompare(b.name));
              return group.length > 0 && <section key={t}>
                <h2 className="t-label text-gilt">{t}</h2>
                {group.map(e => <Link key={e.id} to={'?entry=' + e.id} aria-current={id === e.id ? 'page' : undefined}
                  className={`block break-words py-3 border-b border-rule ${id === e.id ? 'text-gilt-hi' : ''}`}>
                  {e.name}{dm && 'hidden' in e && !e.hidden && <small className="ml-2 text-gilt">Known</small>}
                </Link>)}
              </section>;
            })}
          </nav>
          <article key={id} className={`t-frame p-5 md:p-7 min-w-0 break-words ${id ? '' : 'hidden md:block'}`}>
            <Link className="md:hidden inline-block mb-4" to="?">← All entries</Link>
            {!entry ? (id ? loading ? 'Reading…' : 'Entry unavailable.' : 'Choose an entry to read.') :
              dm && isDmEntry(entry) ? <Editor entry={entry} entries={entries} busy={save.isPending || remove.isPending}
                onSave={(draft, saved) => save.mutate(draft, { onSuccess: next => {
                  saved();
                  if (!entry.id) select({ entry: next }, { replace: true });
                } })}
                onDelete={() => remove.mutate(entry.id, { onSuccess: () => select({}, { replace: true }) })} />
              : <div className="flex flex-col gap-4">
                <span className="t-label text-gilt">{[entry.type, entry.species].filter(Boolean).join(' · ')}</span>
                <h2 className="t-h1">{entry.name}</h2>
                <p className="t-lore whitespace-pre-wrap">{entry.summary}</p>
                <p className="whitespace-pre-wrap">{entry.playerText}</p>
                <Related entry={entry} entries={entries} />
              </div>}
          </article>
        </div>
      </div>
    </main>
  );
}

function Related({ entry, entries }: { entry: Entry; entries: Entry[] }) {
  const related = entries.filter(e => entry.relations.includes(e.id));
  return related.length ? <div className="flex flex-wrap items-center gap-3">
    <span className="t-label">Related</span>
    {related.map(e => <Link className="underline text-gilt" key={e.id} to={'?entry=' + e.id}>{e.name}</Link>)}
  </div> : null;
}

function Editor({ entry, entries, busy, onSave, onDelete }: {
  entry: DmEntry; entries: Entry[]; busy: boolean; onSave: (draft: Partial<DmEntry>, saved: () => void) => void; onDelete: () => void;
}) {
  const [changes, setChanges] = useState<Partial<DmEntry>>({});
  const [saved, setSaved] = useState(false);
  const dirty = Object.keys(changes).length > 0;
  const draft = { ...entry, ...changes };
  const fields = { name: 'Name', species: 'Species', summary: 'Summary · shared when known', playerText: 'Player text', notes: 'Notes · DM only' };
  return (
    <form className="flex flex-col gap-4" onSubmit={e => {
      e.preventDefault();
      onSave(entry.id ? { id: entry.id, ...changes } : draft, () => {
        setChanges({});
        setSaved(true);
      });
    }}>
      <fieldset className="contents" disabled={busy}>
        <label className="flex gap-3 items-center">
          <input type="checkbox" checked={!draft.hidden} onChange={e => setChanges({ ...changes, hidden: !e.target.checked })} />
          Known to players
        </label>
        <label className="t-field"><span className="t-label">Type</span>
          <select className="t-input" value={draft.type} onChange={e => setChanges({ ...changes, type: e.target.value })}>
            {JOURNAL_TYPES.map(t => <option key={t}>{t}</option>)}
          </select>
        </label>
        {Object.entries(fields).map(([key, label]) => {
          const props = { className: 't-input', value: draft[key as keyof typeof fields],
            onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setChanges({ ...changes, [key]: e.target.value }) };
          return <label className="t-field" key={key}><span className="t-label">{label}</span>
            {key === 'name' || key === 'species' ? <input {...props} maxLength={200} required={key === 'name'} />
              : <textarea {...props} style={{ height: 'auto' }} rows={key === 'notes' ? 9 : 3} />}
          </label>;
        })}
        <Related entry={draft} entries={entries} />
        <details><summary className="cursor-pointer">Choose related entries</summary>
          <div className="max-h-48 overflow-auto">
            {entries.filter(e => e.id !== entry.id).map(e => <label key={e.id} className="flex gap-2 py-2">
              <input type="checkbox" checked={draft.relations.includes(e.id)} onChange={ev => setChanges({ ...changes,
                relations: ev.target.checked ? [...draft.relations, e.id] : draft.relations.filter(id => id !== e.id) })} />
              {e.name}
            </label>)}
          </div>
        </details>
        <div className="flex justify-between gap-2">
          <button className="t-btn" disabled={busy || !dirty || !draft.name.trim()}>Save entry</button>
          {entry.id && <button type="button" className="t-btn t-btn--danger" disabled={busy}
            onClick={() => { if (window.confirm('Delete ' + entry.name + ' from the journal?')) onDelete(); }}>Delete</button>}
        </div>
        {saved && !dirty && <span role="status" className="text-gilt">Entry saved</span>}
      </fieldset>
    </form>
  );
}
