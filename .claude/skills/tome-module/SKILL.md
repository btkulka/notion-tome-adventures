---
name: tome-module
description: Turn a D&D adventure module PDF into a playable campaign in Tome: journal entries, the region map with its places, a dungeon map per site with creatures placed, a battle map per outdoor fight, and a storyboard per chapter. Use when Ben gives a module PDF or says "import/build this module", "/tome-module", or asks to change or rebuild something a module import made.
---

# Module import

A module goes in as a PDF and comes out as things in a campaign. Three steps,
and **Ben approves the outline before anything is written** (his call, 2026-12-26).

```
PDF ──read──▶ .modules/<slug>/outline.json ──Ben approves──▶ npm run module ──▶ the campaign
```

- The outline's shape and its checks: `src/features/module/outline.ts` (read its types before writing one).
- What each part becomes: `src/features/module/build.ts` (pure, seeded from the slug and each key).
- The sending, and `built.json` (what was made, by key): `scripts/module/build.ts`.
- Dungeons: `src/features/maps/gen/dungeon.ts`. Journal writing: `worker/api/journal.ts`.

`.modules/` is gitignored: the books aren't ours to publish. Never commit a PDF,
its pages or an outline, and keep what you copy out of the book to what the DM
needs at the table (read-aloud text, names, numbers), not whole chapters.

## 1. Read the module

1. `mkdir .modules/<slug>` and work there. `pdftotext -layout <pdf> .modules/<slug>/text.txt`
   gives the whole text to search; it loses the maps and often the stat blocks' layout.
2. Read the PDF itself with the Read tool, 20 pages a call (`pages: "1-20"`), all of it,
   in order. The maps only exist as pictures: look at every map page.
3. As you go, keep a running list: chapters, places, people, factions, handouts, every
   keyed room with its size and what's in it, every fight outside a dungeon.

A long module (100+ pages) is several chats' worth of reading. Write the outline
part by part and save as you go, so a cut-off chat loses nothing.

## 2. Write the outline

One JSON file, `.modules/<slug>/outline.json`. Every list item has a `key`
(kebab-case); keys are how a re-run finds what it made, so don't rename them later.

- **journal**: one entry per NPC, place, faction and handout or letter (`Document`).
  Keep `summary` safe to share. Optional `playerText` describes what the party learns
  on arrival. Players see both when the DM marks the entry known.
  Use `notes` for the DM’s reading in plain text, including motive,
  secret, what they know, what's there. Add `page`. Tie entries with `related`.
  Everything is made hidden from players.
- **region** (if the module has an overland map): `milesAcross`, the climate
  (`landShape`, `mountains`, `moisture`, `temperature` 0..1, `rivers`, `biomes`), and
  `places` with `at: [across, down]` as fractions of the module's map. Set each
  place's `journal` to its Location entry key when available. Tome grows
  its own land from the climate and pins the places where the map has them; it is
  not a tracing, so say that to Ben rather than promise the book's coastline.
- **sites**: one per dungeon or building. `squareFeet` is the map's scale (5 or 10).
  Each room: `id` (the book's key), `name`, `size: [squares across, down]`,
  `at: [x, y]` its top-left square counted off the map's grid (give it for every room
  or the layout is automatic), `shape` (`rect` or `cave`), `level` (steps of 2.5 ft,
  -2..2), `foes`. `links` are the doors and passages, `[from, to]`; `entrance` is where
  the party comes in. An irregular room is its bounding box. Split a site over
  128 cells a side, or with several floors, into one site per floor.
- **encounters**: fights outdoors. `biome`, `layout` (open, clearing, road, ford,
  ridge, ruin), `size` (24, 32, 48), `foes`.
- **foes** are `{ name, quantity }` by the book's name; add `bestiary` when Tome's
  name differs (a named villain using a stock stat block).
- **storyboards**: one per chapter or act. `stages` are scenes worth playing as
  dialogue (the hook, a parley, a villain's speech), each a script in the storyboard
  syntax (docs/storyboards-plan.md; `SCRIPT_GUIDE` in worker/api/storyboards.ts is the
  short form). Use the book's read-aloud text as narration and write the NPCs' lines
  in their voice, short as a JRPG box. `cast` lists who speaks, with a `look` for
  drawing portraits later. `widgets` are what the chapter tracks: a checklist of
  objectives, a clock or counter the book uses (alarm, days left), clues as hidden
  notes, key NPCs as stat cards. A script's `{Alarm +1}` needs a widget with that label.

## 3. Check, show Ben, build

```
npm run module -- .modules/<slug>/outline.json --plan
```

prints what would be made, the outline's problems (fix them all; it won't build
otherwise), and which creatures aren't in the bestiary (needs Tome running: `npm start`).

Then show Ben the plan and wait for his yes: the counts and names from `--plan`,
what you weren't sure of (room positions you guessed, creatures with no stat
block, anything left out), and which campaign. In a Benhäus panel chat, ask
with a confirm block. Only after he agrees:

```
npm run module -- .modules/<slug>/outline.json --campaign "<name or id>"
```

It signs in with the local dev sign-in, so it builds into the **local** database.
Production has no dev sign-in; getting a module there is a separate step Ben
hasn't asked for yet.

Afterwards tell him what was made and what wants his eye: open a dungeon in his
real Chrome if he asks (never headless: CLAUDE.md). Portraits and backdrops aren't
drawn (each costs about $0.13 on Gemini); the storyboard keeps the cast's looks
in a hidden note for when he wants them.

## Changing a built module

- Edit the outline and run again: journal entries are updated in place; maps and
  storyboards already made are **kept** (he may have edited them).
- `--only sites` (journal, region, sites, encounters, storyboards) does part of it.
- `--rebuild` deletes and remakes the maps and storyboards it made. Ask first: it
  throws away his edits to them.
- A map or entry he deleted in the app is simply made again.

## What it doesn't do yet

- The region's land is generated, not traced from the book's map.
- Dungeons are rectangles and caves cut from rock under an open sky: no doors as
  objects, no secret doors, traps or lights. Note them in the room's journal entry.
- No portraits, backdrops or handout images are made or lifted from the PDF.
