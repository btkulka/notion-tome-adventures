// Quilzen Quest's fixed numbers (docs/quilzen-quest-plan.md). Pure: imported by
// both the Worker and the app.

/** The campaign every quest belongs to, by its title in the content store. */
export const QUEST_CAMPAIGN = 'Quilzen Quest';
/** Where every quest starts. */
export const QUEST_START = 'Quilzen';

/** Seats in a party. The DM may set out with fewer than PARTY_MIN; nobody sits past PARTY_MAX. */
export const PARTY_MIN = 4;
export const PARTY_MAX = 6;

/** Hours a vote or a turn may wait before it resolves by itself. */
export const TURN_HOURS = [12, 24, 48] as const;
export const DEFAULT_TURN_HOURS = 24;

export type QuestStatus = 'gathering' | 'underway' | 'won' | 'retreated' | 'wiped' | 'abandoned';
/** A quest still being played; a campaign has one at a time. */
export const isOpen = (status: QuestStatus) => status === 'gathering' || status === 'underway';
