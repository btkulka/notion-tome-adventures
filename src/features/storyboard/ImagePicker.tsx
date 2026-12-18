import React, { useEffect, useMemo, useState } from 'react';
import { charactersApi, type Character } from '@/features/characters/api';
import { loadBestiary, type BestiaryEntry } from '@/features/maps/battle/entities';
import { Loading } from '@/components/ui/tome-loading';
import { storyImageId, storyImagesApi, type StoryImage } from './api';

type Tab = 'library' | 'upload' | 'party' | 'bestiary' | 'generate' | 'address';
export type PictureKind = 'portrait' | 'backdrop' | 'token';

const errorText = (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong');

/**
 * A picture for a portrait, backdrop, token or handout: one already in the
 * campaign's library, an upload, a hero's or a monster's picture, one drawn by
 * Nano Banana Pro (DMs only), or any address. Gives back the picture's address.
 */
export function ImagePicker({
  campaignId,
  value,
  kind,
  dm,
  onPick,
  onClose,
}: {
  campaignId: string;
  value: string | null;
  kind: PictureKind;
  dm: boolean;
  onPick: (url: string | null) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<Tab>('library');
  const [library, setLibrary] = useState<{ images: StoryImage[]; uploads: boolean; generate: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    storyImagesApi.list(campaignId).then(setLibrary).catch((err) => setError(errorText(err)));
  }, [campaignId]);

  const tabs: [Tab, string][] = [
    ['library', 'Library'],
    ['upload', 'Upload'],
    ['party', 'Heroes'],
    ['bestiary', 'Bestiary'],
    ...(dm ? ([['generate', 'Draw']] as [Tab, string][]) : []),
    ['address', 'Address'],
  ];

  const pick = (url: string | null) => {
    onPick(url);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-6" onClick={onClose}>
      <div className="t-frame bg-ink-1 w-[min(760px,100%)] max-h-[86vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-3 px-5 pt-4">
          <h2 className="t-h2 m-0">Choose a {kind === 'backdrop' ? 'backdrop' : kind === 'token' ? 'token picture' : 'picture'}</h2>
          <div className="flex gap-2">
            {value && <button type="button" className="t-btn t-btn--quiet h-8" onClick={() => pick(null)}>Remove</button>}
            <button type="button" className="t-btn t-btn--quiet h-8" onClick={onClose}>Close</button>
          </div>
        </div>
        <div role="tablist" className="t-tabs flex gap-1 px-5 pt-3">
          {tabs.map(([id, label]) => (
            <button key={id} type="button" role="tab" className="t-tab" aria-selected={tab === id} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        {error && <p className="m-0 px-5 pt-3 text-blood-text">{error}</p>}
        <div className="flex-1 min-h-0 overflow-y-auto p-5">
          {tab === 'library' && <LibraryTab library={library} onPick={pick} />}
          {tab === 'upload' && (
            <UploadTab
              enabled={library?.uploads ?? true}
              busy={busy}
              onFile={async (file) => {
                setBusy(true);
                setError(null);
                try {
                  const image = await storyImagesApi.upload(campaignId, file);
                  setLibrary((l) => l && { ...l, images: [image, ...l.images] });
                  pick(image.url);
                } catch (err) {
                  setError(errorText(err));
                } finally {
                  setBusy(false);
                }
              }}
            />
          )}
          {tab === 'party' && <PartyTab campaignId={campaignId} onPick={pick} />}
          {tab === 'bestiary' && <BestiaryTab onPick={pick} />}
          {tab === 'generate' && (
            <GenerateTab
              enabled={library?.generate ?? false}
              kind={kind}
              from={storyImageId(value)}
              onDraw={async (prompt, k, from) => {
                setBusy(true);
                setError(null);
                try {
                  const image = await storyImagesApi.generate(campaignId, { prompt, kind: k, from: from ?? undefined });
                  setLibrary((l) => l && { ...l, images: [image, ...l.images] });
                  pick(image.url);
                } catch (err) {
                  setError(errorText(err));
                } finally {
                  setBusy(false);
                }
              }}
              busy={busy}
            />
          )}
          {tab === 'address' && <AddressTab value={value} onPick={pick} />}
        </div>
      </div>
    </div>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-3">{children}</div>;
}

function Thumb({ url, label, onClick }: { url: string; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex flex-col gap-1 text-left border border-rule hover:border-gilt-deep bg-ink-2 p-1.5">
      <img src={url} alt="" loading="lazy" className="w-full aspect-square object-cover object-top" />
      <span className="text-[12px] truncate">{label}</span>
    </button>
  );
}

function LibraryTab({ library, onPick }: { library: { images: StoryImage[] } | null; onPick: (url: string) => void }) {
  if (!library) return <Loading label="Loading pictures…" />;
  if (!library.images.length) return <p className="t-small m-0">No pictures yet. Upload one or draw one, and it stays here for every storyboard in the campaign.</p>;
  return <Grid>{library.images.map((im) => <Thumb key={im.id} url={im.url} label={im.name} onClick={() => onPick(im.url)} />)}</Grid>;
}

function UploadTab({ enabled, busy, onFile }: { enabled: boolean; busy: boolean; onFile: (f: File) => void }) {
  if (!enabled) return <p className="t-small m-0">File storage (R2) isn't set up for Tome yet. Use an address instead.</p>;
  return (
    <label
      className="flex flex-col items-center justify-center gap-2 border border-dashed border-rule h-48 cursor-pointer hover:border-gilt-deep"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const f = e.dataTransfer.files[0];
        if (f) onFile(f);
      }}
    >
      {busy ? <Loading label="Uploading…" /> : <><span className="t-h3">Drop a picture here</span><span className="t-small">or click to choose one · PNG, JPEG, WebP or GIF, up to 15 MB</span></>}
      <input type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" disabled={busy} onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
    </label>
  );
}

function PartyTab({ campaignId, onPick }: { campaignId: string; onPick: (url: string) => void }) {
  const [heroes, setHeroes] = useState<Character[] | null>(null);
  useEffect(() => {
    charactersApi.list(campaignId).then(setHeroes).catch(() => setHeroes([]));
  }, [campaignId]);
  if (!heroes) return <Loading label="Loading heroes…" />;
  const withPortraits = heroes.filter((h) => h.portraitUrl);
  if (!withPortraits.length) return <p className="t-small m-0">No hero has a portrait yet. D&D Beyond sheets bring theirs when synced.</p>;
  return <Grid>{withPortraits.map((h) => <Thumb key={h.id} url={h.portraitUrl!} label={h.name} onClick={() => onPick(h.portraitUrl!)} />)}</Grid>;
}

function BestiaryTab({ onPick }: { onPick: (url: string) => void }) {
  const [all, setAll] = useState<BestiaryEntry[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => {
    loadBestiary().then(setAll).catch(() => setAll([]));
  }, []);
  const shown = useMemo(() => (all ?? []).filter((m) => m.imageUrl && m.name.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 60), [all, q]);
  return (
    <div className="flex flex-col gap-3">
      <input className="t-input" placeholder="Search the bestiary" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
      {!all ? <Loading label="Loading the bestiary…" /> : <Grid>{shown.map((m) => <Thumb key={m.id} url={m.imageUrl!} label={m.name} onClick={() => onPick(m.imageUrl!)} />)}</Grid>}
    </div>
  );
}

function GenerateTab({ enabled, kind, from, busy, onDraw }: { enabled: boolean; kind: PictureKind; from: string | null; busy: boolean; onDraw: (prompt: string, kind: PictureKind, from: string | null) => void }) {
  const [prompt, setPrompt] = useState('');
  const [k, setK] = useState<PictureKind>(kind);
  const [same, setSame] = useState(false);
  if (!enabled) return <p className="t-small m-0">Drawing needs a Gemini API key for the Worker (GEMINI_API_KEY in .dev.vars, or <code>wrangler secret put GEMINI_API_KEY</code>).</p>;
  return (
    <div className="flex flex-col gap-3">
      <div role="radiogroup" className="t-seg" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
        {(['portrait', 'backdrop', 'token'] as PictureKind[]).map((x) => (
          <button key={x} type="button" role="radio" aria-checked={k === x} onClick={() => setK(x)} style={{ height: 40 }}>{x}</button>
        ))}
      </div>
      <textarea
        className="t-input min-h-[110px]"
        placeholder={k === 'backdrop' ? 'A rotting pier at dusk, gulls on the pilings, the Nyr Dyv grey beyond' : same ? 'Angry, teeth bared' : 'Halga, a scarred half-orc harbourmistress in an oilskin coat, one gold tooth, wary eyes'}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
      />
      {from && k !== 'backdrop' && (
        <label className="flex items-center gap-2 t-small">
          <input type="checkbox" checked={same} onChange={(e) => setSame(e.target.checked)} />
          Same face as the current picture (for another expression)
        </label>
      )}
      <div className="flex items-center gap-3">
        <button type="button" className="t-btn t-btn--primary" disabled={busy || !prompt.trim()} onClick={() => onDraw(prompt.trim(), k, same ? from : null)}>{busy ? 'Drawing…' : 'Draw it'}</button>
        <span className="t-small text-[12px]">Nano Banana Pro · about $0.13 a picture · 20 to 60 seconds</span>
      </div>
      {busy && <Loading label="Drawing… this takes up to a minute" />}
    </div>
  );
}

function AddressTab({ value, onPick }: { value: string | null; onPick: (url: string) => void }) {
  const [url, setUrl] = useState(value ?? '');
  return (
    <div className="flex flex-col gap-3">
      <input className="t-input" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} autoFocus />
      {url && <img src={url} alt="" className="max-h-64 object-contain self-start border border-rule" />}
      <button type="button" className="t-btn t-btn--primary self-start" disabled={!/^(https?:\/\/|\/)/.test(url.trim())} onClick={() => onPick(url.trim())}>Use this address</button>
    </div>
  );
}

/** A small picture with a button that opens the picker. */
export function PictureField({ campaignId, value, kind, dm, onChange, label }: { campaignId: string; value: string | null; kind: PictureKind; dm: boolean; onChange: (url: string | null) => void; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex items-center gap-3">
      <button type="button" onClick={() => setOpen(true)} className={`shrink-0 border border-rule bg-ink-2 overflow-hidden flex items-center justify-center hover:border-gilt-deep ${kind === 'backdrop' ? 'w-28 h-16' : 'w-14 h-16'}`} aria-label={`Choose ${label}`}>
        {value ? <img src={value} alt="" className="h-full w-full object-cover object-top" /> : <span className="t-small text-[11px]">None</span>}
      </button>
      <div className="flex flex-col gap-1 min-w-0">
        <span className="t-label text-[10px]">{label}</span>
        <button type="button" className="t-btn t-btn--quiet h-8 px-3 self-start" onClick={() => setOpen(true)}>{value ? 'Change' : 'Choose'}</button>
      </div>
      {open && <ImagePicker campaignId={campaignId} value={value} kind={kind} dm={dm} onPick={onChange} onClose={() => setOpen(false)} />}
    </div>
  );
}
