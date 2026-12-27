# Playing an imported module: the plan and the record

The module import (`.claude/skills/tome-module/SKILL.md`) puts a module's journal, region,
dungeons, fights and storyboards into a campaign. This plan is everything the app still
needs for a DM and players to actually play that content, in the order to build it.
Written 2026-12-26 from an audit of the code (read, not played), for an agent to build
from top to bottom.

**Ben's order: usable tools first, battle map combat last.** Do the phases in order. Each
phase ends usable on its own; don't start one until the one before passes its checks.

## Picking this up

1. Read `CLAUDE.md` (machine limits, other sessions edit this repo, where things are),
   then this file's "Where the build stands".
2. `npm test` must pass before you change anything. `npx tsc --noEmit -p tsconfig.app.json`
   has 6 old errors (LootSidebar, Index, fallback-encounter-generator): add none.
3. One phase per session is a good size. At the end of each: tests green, the phase's
   checks done, "Where the build stands" updated, and a note under "Found along the way"
   for anything that surprised you.
4. Keep "Calls made for Ben" true. They are defaults chosen so you aren't blocked; where
   the code shows one is wrong, stop and write the question at the top of this file rather
   than guess the other way.

## Rules for whoever builds this

- **Schema changes go in new migrations** (`migrations/0011_…` on). 0001–0010 are applied
  locally; never edit them. Apply with `npm run db:migrate:local`. Do not run anything
  `:remote`, `wrangler deploy` or `wrangler secret` until phase 6, and then only the steps
  it names.
- **Pure rules first, with tests.** This repo keeps rules in pure files (`story.ts`,
  `tactical.ts`, `tokens.ts`) with vitest beside them and thin React over them. Follow it.
- **Players never get what's hidden.** Every new route and every table message that
  carries DM content needs a test that a player's copy leaves it out (as
  `scripts/storyboard/check.mjs` does for scripts and hidden widgets).
- **End-to-end checks run on a scratch database**, never Ben's: copy `.wrangler/state/v3`
  to a temp folder and `wrangler dev --persist-to` it, or seed one as
  `scripts/storyboard/check.mjs` does. Stop the Worker by its process tree when done.
- **Looking at it:** only in Ben's real Chrome, when he's there to look. No headless WebGL.
  Where a check says "Ben looks", leave it listed as awaiting him; don't claim it.
- **The importer must keep working.** `npm run module -- <outline> --plan` and a build of
  the sample outline in `src/features/module/__tests__/module.test.ts` should make use of
  each new thing (links, labels, doors) as it lands; extend those tests.
- Commit small, one concern each, on a branch `module-play`; never push unless Ben asks.
  (Something on this machine auto-commits to `main`; if your work lands there anyway,
  say so in your report rather than rewriting history.)

## Calls made for Ben (overturn any)

| Question | Default taken |
|---|---|
| Where the journal lives in the app | A campaign Journal page for the DM in the suite rail, and a Journal tab for players at `/play/:campaign/journal` |
| What players see of an entry | Name, type, Summary, and a new player-facing text. Never `Notes` (that is the DM's reading) |
| How an entry is revealed | Per entry, by the DM: a "Known to players" toggle. Imported entries start unknown |
| Pin to journal | A pin points at a journal entry. The old `locations` table stays readable but new pins don't use it |
| Grouping | A `modules` record a map, storyboard and journal entry can belong to, with ordered chapters. Things made by hand belong to none |
| Underground | A per-map setting: no sky, no weather, dark at every hour, torches lit |
| Doors | Objects on a cell's edge, open or shut, the DM opens them at the table (players ask). Secret doors are doors only the DM sees |
| Player moves | Refused through walls, shut doors and blocked squares. No speed limit until combat (phase 8) |
| Production | The import script signs in with a DM-made API token; local content isn't copied up, the module is built again against production |
| Combat | A table tracker (initiative, HP, conditions, stat block) the DM runs by hand. Not the Quilzen Quest rules engine, but its token stats must be the same shape so the engine can drive them later |

---

## Phase 1: the journal, playable

Today imported entries are readable only in the generic Database browser (all campaigns
at once, DM only), nothing reads `Hidden`, players have no journal, and a module's pins
say "Nothing written about this place yet."

1. **Data.** `journal_entries` is an owned content table (`worker/content/client.ts`
   writes it; `worker/api/journal.ts` already lists and upserts). Add a rich-text column
   `Player Text` to its schema in a migration (update `content_tables.schema` JSON; see how
   0006 defines `locations`). Treat `Hidden` as "not known to players": true hides.
2. **Routes** in `worker/api/journal.ts`:
   - `GET /campaigns/:id/journal` for members: the DM gets everything (with `Notes`);
     a player gets only entries with `Hidden` false, and only name, type, summary,
     player text, species and the ids of related entries that are also known.
   - `GET /campaigns/:id/journal/:entryId`, same rule (404 for a player on a hidden one).
   - `PUT /campaigns/:id/journal/:entryId` (DM): name, type, summary, notes, player
     text, hidden, relations. `DELETE` too.
   - Tell the table when an entry is revealed or changed (`broadcast` in
     `worker/api/maps.ts` shows how) so open player pages refresh.
3. **DM page** `/journal` in the suite rail (`SuiteShell`): entries of the campaign in
   play, filter by type and by module (phase 2 adds module), search by name, an entry
   panel with all fields editable, related entries as links, "Known to players" toggle,
   "New entry". Fix the "Imported from Notion" footer for rows with an empty `url`
   (`src/features/database/EntryPanel.tsx:191`).
4. **Player page** `/play/:campaignId/journal`, linked from `PlayerPage`: known entries
   grouped by type, an entry view, related entries as links. Works on a phone.
5. **Pins point at entries.** Add `journalEntryId: string | null` to `PinData`
   (`src/features/maps/types.ts`). `PinInspector` picks an entry (search by name) or
   makes one. On the player's pin card (`PlayerPage.tsx` around 385–413): if the pin's
   entry is known, show its summary and player text and a link to it; else fall back to
   the old location text. On the DM's table make pins clickable (`DmTablePage.tsx` gives
   `MapView` no `onPinSelect` today): a card with the entry's summary and notes, the
   reveal toggle, and "Open its map" when `childMapId` is set (phase 2 wires what that does).
6. **Importer.** `RoomDraft`s and `PlaceDraft.journal` exist in the outline;
   `buildRegion` (`src/features/module/build.ts`) must set `journalEntryId` from
   `place.journal` once the script knows the entry ids (the script already keeps them in
   `built.json`; journal is built before the region). Add `playerText` to `JournalDraft`
   (what the party would learn on arriving; optional) and send it. Update the skill.

**Done when:** unit tests for the player's view of the journal (hidden entries and
`Notes` never leave the Worker for a player); a scratch end-to-end check
(`scripts/journal/check.mjs`, `npm run journal:check`) with a DM and a player: create,
reveal, player sees it, hide, player doesn't; the sample module's pins open their entries.
Ben looks: reads an imported entry, reveals it, sees it on his phone as a player.

## Phase 2: modules, prep, and getting to a map

A module's things sit in three libraries with nothing tying them together, and running a
map means Maps → the map → "Run the table" → "Show to players".

1. **Data** (migration): `modules` (`id, campaign_id, slug, title, levels, summary,
   created_at`, unique on campaign and slug) and `module_items` (`module_id, kind`
   one of `journal | map | storyboard`, `item_id, chapter` text, `position` integer).
   Deleting a map or storyboard removes its item (do it in the delete routes; D1 has no
   cross-table cascade to content rows).
2. **Routes** `worker/api/modules.ts` (DM): list, get with its items resolved to names
   and kinds, create or update by slug with a full item list (the importer's call),
   reorder, rename a chapter, remove an item, delete the module (items only, not the
   things; a second call deletes the things too, behind a confirm in the UI).
3. **Importer.** The outline gains chapters: `chapters: [{ key, title, items: [keys of
   sites, encounters, storyboards, journal entries] }]`, checked in `checkOutline`
   (unknown keys are problems; things in no chapter go to "Other"). After a build the
   script upserts the module with every id from `built.json`. `built.json` stays (it is
   how a re-run finds things) but the database is now the record the app reads.
4. **Prep page** `/prep` in the suite rail: the campaign's modules; a module opens to its
   chapters in order, each listing its storyboards, maps (with thumbnails) and entries,
   with one-click actions: open in editor, **Run at the table**, present the storyboard,
   open the entry. Things can be dragged between chapters. A "Not in a module" group
   lists the rest. Add module as a filter on the Journal page, the Atlas
   (`MapLibraryPage.tsx`) and the storyboard list.
5. **Map picker on the table.** In `DmTablePage`, a control listing the campaign's maps
   (grouped as on the prep page) that sets the active map and, separately, shows it to
   players, without leaving the table. The DM's pin card "Open its map" does the same
   with the pin's child map, and a battle map gets "Back to the region" (its
   `parentMapId`).
6. **Small fixes while here:** Atlas thumbnails stretch non-square maps and only the
   first 24 maps get one (`MapLibraryPage.tsx:32,142,177`): letterbox, and make
   thumbnails lazily for all.

**Done when:** tests for the module rules (ordering, an item deleted elsewhere, a player
can't read any of it); the sample module builds into a module with chapters and a second
build doesn't duplicate items. Ben looks: opens Prep, runs chapter 1's storyboard and its
dungeon from there, and switches maps from the table.

## Phase 3: dungeons that are dungeons

A dungeon today is rooms cut from rock under an open sky, lit by the hour, with no doors
and no room numbers; and two leaks let players see or go where they shouldn't.

1. **Underground.** `MapSettings.underground?: boolean`. When set: no sky backdrop, no
   weather (`MapView.tsx` around 440), no cloud shadows or mist, light as at deep night
   at every hour (`render/sky.ts`, `SkyRig.tsx`), torches and lights always lit
   (`BattleLights.tsx:71`), and sight limited as at night whatever the clock
   (`vision/battle.ts:108`). A toggle in `MapSettingsPanel`. `buildSite` sets it.
   Rock tops should read as solid dark rather than a sunlit plateau: flatten their
   colour toward black under this flag.
2. **Light sources.** With everything dark, a hero with no darkvision and no light sees
   nothing. Give tokens a `light` (feet, bright and dim) settable from the table's token
   menu (torch 20/40, lantern 30/60, none), and let `light` objects on the map
   (`MapObjectType` already has it) be placed in the editor and by the importer
   (`RoomDraft.lit?: boolean` puts one in the room). Check `vision/battle.ts`'s
   `Viewer` (`darkvision`, `light`) before adding anything: use what's there.
3. **Room labels.** `buildSite` adds a `label` object per room ("3. Ossuary") at the
   room's middle, hidden from players. Labels fade as you zoom in (`Overlays.tsx:123`):
   on local maps keep them readable at every zoom and smaller. Players see a room's
   label only if the DM unhides it.
4. **Doors.** A `door` object (`MapObjectType` has the type; nothing draws it) on a
   cell's edge: `data: { edge: 'n'|'e'|'s'|'w', open: boolean, locked?: boolean,
   secret?: boolean, note?: string }`.
   - `tacticalOf` (`battle/tactical.ts`) takes doors as well as props and sets
     `wallMove`/`wallSight` on the edge when shut (the building-piece doors at
     `markBuildingPiece` show the bits). An open door sets neither.
   - Drawn simply: a slab across the corridor, swung aside when open; a secret door is
     drawn as wall to players (and blocks like one) until the DM marks it found.
   - At the table the DM clicks a door to open or shut it; it goes over the socket like
     any object change and fog recomputes. In the editor, a door tool.
   - `generateDungeon` (`gen/dungeon.ts`) returns where each link's corridor meets each
     room (`doorways: { link, room, cell, edge }[]`); the outline's links gain
     `door?: 'open' | 'shut' | 'locked' | 'secret' | 'none'` (default shut) and
     `buildSite` places them. Update `checkOutline`, the tests and the skill.
5. **Reveal by room.** `GeneratedDungeon.rooms[].cells` isn't stored. Store the rooms
   (id, name, bounding box) in the map's `settings.rooms`, and in `BattlePanel` add
   "Show this room" (its hidden tokens and its label) beside the existing "Show the N in
   sight" and "Show them all".
6. **The fog leak.** With no hero token on a battle map, fog is null and players see the
   whole layout (`useBattleFog.ts:33-34`, `Terrain.tsx:203`). A battle map with no hero
   in sight shows players nothing but black; "Show to players" on a battle map with no
   heroes warns the DM and offers "Add the party" first.
7. **Moves through walls.** `PUT /maps/:id/tokens/:objectId` (`worker/api/maps.ts:260`)
   checks only the map's edge. For a player's move on a local map, load terrain and
   objects, build `tacticalOf`, and refuse a destination that is blocked or has no route
   from the token's square (`aStar` with `battleStepCost`). The DM's moves stay free.
   Keep it cheap: one map load per move is fine; test it in `worker` tests.
8. **Cover overlay.** `ledge` outlines every wall top beside floor as a cliff edge. On
   an underground map don't mark ledges on rock (cells at wall height), only real drops
   inside rooms.
9. **Dresser prompts.** `MapEditorPage.tsx:375-380` and `dress/brief.ts:57` read
   `genParams` as an outdoor battle map; give a dungeon its own words (rooms, stone,
   width × height) and let `battleName` name one ("… Vaults") instead of "Field".

**Done when:** tests for doors in `tacticalOf` (shut blocks move and sight, open doesn't,
secret reads as wall to a player's view), the underground sight rule, the refused
through-wall move, the fog with no hero, and the sample dungeon built with doors, labels
and stored rooms. Ben looks: a dungeon at the table reads as underground, a door opens
and the next room appears, room 3's creatures show with one click.

## Phase 4: the importer, closer to the book

Small, each independent; skip any that turns out bigger than a day and note it.

1. **Handouts and maps from the PDF.** A script step (`scripts/module/pages.ts`) that
   renders named PDF pages or crops to images in `.modules/<slug>/` and uploads them as
   story images (`POST` the existing image route in `worker/api/storyboards.ts:353`);
   the outline's storyboards gain `handouts: [{ label, page, crop? }]`, made as hidden
   `image` widgets. Use a pure-JS renderer already in `node_modules` if there is one;
   otherwise `pdftoppm` if on PATH (it isn't on Ben's machine: `pdftotext` is), else
   skip with a clear message. These are for Ben's table, never committed.
2. **The book's map behind a dungeon.** Optional `SiteDraft.underlay: { page, crop,
   squaresAcross }`: store the image with the map and draw it under the grid in the
   **editor only**, at reduced opacity, so Ben can correct the generated rooms against
   the real map. Not shown at the table.
3. **Region closer to the book.** `RegionDraft.water: [[across, down], …]` and
   `mountains: […]` hint points; after generation, nudge with the editor's brushes
   (`src/features/maps/editing.ts`) so coast, lakes and ranges sit roughly where the
   book has them. Roads then follow. Keep it deterministic.
4. **Portraits and backdrops, on request.** `npm run module -- … --art` draws the cast's
   portraits and each stage's backdrop through the existing generate route
   (`storyboards.ts:370`), prints the count and estimated cost first (about $0.13 each)
   and needs `--yes`. Never part of a plain build.
5. **Encounters saved as encounters.** Each room or fight with foes also becomes a row
   in the `encounters` content table (`worker/notion/handlers/save-encounter.ts`), and
   that route should keep creature ids and the campaign, which it drops today.

## Phase 5: storyboards, proven in a browser

`docs/storyboards-plan.md` says all seven steps are built and none tried in a browser.
With Ben at his Chrome and a phone: present an imported storyboard, play a stage with a
choice and a check, reveal a hidden note, run it on a phone as a player. Fix what breaks;
write what was found into that plan's "Still to decide or do". No new features here.

## Phase 6: production

Nothing built locally can reach the deployed app, and the docs don't record migrations
0008–0010 (or the new ones) going remote.

1. **Find the real state first** and write it here: `wrangler d1 migrations list tome
   --remote`, whether R2 and the `tome-files` bucket exist, which secrets are set
   (`wrangler secret list`). Read-only commands only.
2. **API tokens.** Migration: `api_tokens` (`id, user_id, name, hash, created_at,
   last_used_at, revoked_at`). Settings → "Tokens": a DM makes one (shown once),
   lists and revokes them. `loadUser` (`worker/auth.ts`) accepts
   `Authorization: Bearer <token>` as that user; tokens are stored hashed like sessions,
   work only for users on the DM allowlist, and a revoked one fails. Tests for each.
3. **The script** takes `--base https://… --token-env TOME_TOKEN` (never a token on the
   command line; never printed) and skips the dev sign-in. `built.json` becomes
   `built.<host>.json` so local and production ids don't mix.
4. **Deploy, with Ben.** Stop and hand him the list: apply remote migrations, set
   secrets, deploy. He runs them or says go. Then build one module against production
   and check it as a player from his phone.

## Phase 7: polish found by playing

Hold this slot for what phases 1–6 turn up when Ben plays a real module. Known already:
the Atlas and storyboard list want folders or at least the module filter to be sticky;
the table wants a session log line when a map is shown or a storyboard presented.

## Phase 8: battle map combat (last)

Nothing tracks a fight today: `TokenData.stats` (`hp, maxHp, ac, conditions, initiative`)
is declared in `src/features/maps/types.ts` and never read or written, no stat block
opens from a token, and dice exist only in storyboards. Read
`docs/quilzen-quest-plan.md` §6 ("The battle system") first: that engine is planned for
Discord quests. This phase is a tracker the DM runs, on the same token stats, so the
engine can drive them later instead of replacing them.

1. **Rules, pure** (`src/features/maps/battle/combat.ts`, tested): a `Combat` on the
   live session: `{ round, turn, order: [{ tokenId, initiative }], active }`; commands
   `start`, `roll` (d20 + bonus per token, the DM or the hero's player), `set`,
   `next`, `prev`, `delay`, `add`/`remove` a token, `end`; `damage`, `heal`, `setHp`,
   `tempHp`, `condition add/remove` with an optional rounds-left that ticks on the
   token's turn; death at 0 for foes, down and death saves for heroes. A reducer like
   `story.ts`'s `reduce`, with a `viewOf(state, role)`.
2. **Where stats come from.** A foe token with `notionCreatureId` gets `maxHp`, `ac`,
   speed, initiative bonus and size from the bestiary (`worker/notion/handlers/bestiary.ts`
   and the creature extractors; `monster_stats` holds the numbers) when it is placed or
   when combat starts. A hero's come from `characters` (D&D Beyond import). A token with
   no creature gets a small form for HP and AC.
3. **The table** (`worker/table.ts`, the TableRoom): combat state lives beside the
   storyboard state, survives a restart, and goes to players as their view: the order
   with names of tokens they can see, whose turn, their own hero's HP in full, foes as a
   rough state (unhurt, hurt, bloodied, down) unless the DM opens numbers.
4. **UI.** In `BattlePanel`: Start combat, the initiative list (drag to reorder, click to
   focus the token), Next turn, round counter. On a token: an HP bar, condition marks, a
   menu for damage/heal/conditions (the DM any token, a player their own hero). The
   active token ringed on the map; the camera can follow turns. A **stat block panel**
   from any foe token (the bestiary entry, read-only, with its actions) for the DM.
5. **Movement in combat.** While a combat runs, a move costs squares
   (`battleStepCost`: rough ground and diagonals as it already prices them) against the
   token's speed for the turn, shown as a reach overlay; the Worker refuses a player's
   move beyond it (phase 3's wall check extended). The DM can override.
6. **Dice.** Rolls on the table's dice (the storyboard check already rolls a d20 there):
   attack and damage from the stat block's actions for the DM, a free-form roll for
   players, results in a combat log on the table. No automatic hit resolution, no spell
   rules, no opportunity attacks: the DM adjudicates. Those belong to the quest engine.
7. **Check.** `scripts/combat/check.mjs` (`npm run combat:check`) on a scratch database
   over real sockets: DM starts, both roll, turns advance, a player damages nothing but
   can end their own turn, a hidden foe never appears in a player's order, state
   survives a Worker restart.

**Done when:** the rules' tests and the check pass, and Ben runs one imported room's
fight start to finish at the table with a player on a phone.

---

## Where the build stands

| Phase | State |
|---|---|
| Module import (before this plan) | Built 2026-12-26: outline, build, `npm run module`, dungeon generator, journal upsert route. Tested end to end on a scratch copy with a made-up module; no real PDF read yet |
| 1 Journal | Built 2026-12-26 on `module-play`. Migration 0011 applied locally. 398 unit tests, 21 `journal:check` checks including the sample plan and build, and 32 `storyboard:check` checks passed. Six baseline app type errors remain. **Awaiting Ben** to read an imported entry in Chrome, reveal it and check the player view on his phone. |
| 2 Modules, prep, map picker | not started |
| 3 Dungeons | not started |
| 4 Importer follow-ups | not started |
| 5 Storyboards in a browser | not started (needs Ben) |
| 6 Production | not started (needs Ben for the deploy) |
| 7 Polish | open |
| 8 Combat | not started |

## Found along the way

- 2026-12-26 — A visible pin can point at an unknown entry. Player map responses and live updates omit the journal ID. The card resolves the visible pin through the campaign journal with `?pin=`. The player route also requests `view=player` so a DM can preview it.
- 2026-12-26 — Attaching the dungeon rewrites the pin after region generation. Both steps now set the journal ID. The shared sample in `src/features/module/__tests__/sample.mjs` exercises this against a scratch Worker with an empty bestiary. Existing maps are kept on re-import. Link older pins in the inspector.
- 2026-12-26 — The storyboard check could receive Bo's roll before Ash's move on another socket. It now waits for Ash's move first.
- 2026-12-26 — Another process committed and pushed through `41a2185` on `module-play` during Phase 1. Check the branch before continuing.
