// Client for storyboards, players' pages, their pictures and Claude's drafts (worker/api/storyboards.ts).
import { api, ApiError } from '@/lib/api';
import type { ScriptError, StoryDoc } from './story';

/** private: its owner only · dms: the campaign's DMs · party: everyone reads · party-edit: everyone edits. */
export type Audience = 'private' | 'dms' | 'party' | 'party-edit';

export interface StoryboardSummary {
  id: string;
  campaignId: string;
  /** A DM's board, or a player's page. */
  kind: 'board' | 'page';
  title: string;
  audience: Audience;
  ownerId: string | null;
  ownerName: string | null;
  mine: boolean;
  updatedAt: string;
}

export interface Storyboard extends StoryboardSummary {
  doc: StoryDoc;
  version: number;
  canEdit: boolean;
  createdAt: string;
}

export interface StoryImage {
  id: string;
  url: string;
  name: string;
  kind: 'upload' | 'portrait' | 'backdrop' | 'token';
  prompt: string | null;
  model: string | null;
  createdAt: string;
}

export interface Draft {
  script: string;
  cast: { name: string; look?: string; expressions?: string[] }[];
  widgets: { kind: 'counter' | 'clock' | 'timer' | 'note' | 'checklist'; label: string; hidden?: boolean; max?: number; seconds?: number; text?: string; items?: string[] }[];
  backdrop: string | null;
  errors: ScriptError[];
}

const campaign = (id: string) => `/api/campaigns/${encodeURIComponent(id)}`;
const board = (id: string) => `/api/storyboards/${encodeURIComponent(id)}`;

export const storyboardsApi = {
  list: (campaignId: string) => api<{ storyboards: StoryboardSummary[] }>(`${campaign(campaignId)}/storyboards`).then((r) => r.storyboards),
  create: (campaignId: string, kind: 'board' | 'page', title?: string) =>
    api<{ storyboard: Storyboard }>(`${campaign(campaignId)}/storyboards`, { body: { title, kind } }).then((r) => r.storyboard),
  get: (id: string) => api<{ storyboard: Storyboard }>(board(id)).then((r) => r.storyboard),
  save: (id: string, version: number, patch: { title?: string; doc?: StoryDoc; audience?: Audience }) =>
    api<{ storyboard: Storyboard }>(board(id), { method: 'PUT', body: { version, ...patch } }).then((r) => r.storyboard),
  remove: (id: string) => api<{ ok: true }>(board(id), { method: 'DELETE' }),

  draft: (id: string, body: { brief: string; stageId: string; doc: StoryDoc }) => api<Draft>(`${board(id)}/draft`, { body }),
  redraftLine: (id: string, body: { stageId: string; line: number; instruction?: string; doc: StoryDoc }) => api<{ line: string }>(`${board(id)}/draft`, { body }).then((r) => r.line),
};

export const storyImagesApi = {
  list: (campaignId: string) => api<{ images: StoryImage[]; uploads: boolean; generate: boolean }>(`${campaign(campaignId)}/story-images`),

  async upload(campaignId: string, file: File): Promise<StoryImage> {
    const res = await fetch(`${campaign(campaignId)}/story-images?name=${encodeURIComponent(file.name.replace(/\.[^.]+$/, ''))}`, {
      method: 'POST',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
      credentials: 'same-origin',
    });
    const data = (await res.json().catch(() => ({}))) as { image?: StoryImage; error?: string };
    if (!res.ok || !data.image) throw new ApiError(data.error || `Upload failed (${res.status})`, res.status);
    return data.image;
  },

  generate: (campaignId: string, body: { prompt: string; kind: 'portrait' | 'backdrop' | 'token'; from?: string; name?: string }) =>
    api<{ image: StoryImage }>(`${campaign(campaignId)}/story-images/generate`, { body }).then((r) => r.image),

  remove: (id: string) => api<{ ok: true }>(`/api/story-images/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

/** The picture's id when `url` is one of Tome's story images. */
export const storyImageId = (url: string | null | undefined) => (url ? (/^\/api\/story-images\/([^/?#]+)/.exec(url)?.[1] ?? null) : null);
