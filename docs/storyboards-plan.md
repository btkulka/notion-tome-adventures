# Storyboards: the plan and the record

A storyboard is a board the DM builds ahead of a session and runs live at the table: a free
canvas (pan, zoom, drag, connect, as in Lucidchart) holding **stages** played like a JRPG
dialogue screen, and the **widgets** a scene needs around them: character tokens, counters,
clocks, timers, stat cards, clues, handouts, icon menus. Half scene visualiser, half
dashboard. Players make **pages** of their own, the same boards without stages, and share
them. Written 2026-12-16 from Ben's brief; built the same day.

## Picking this up again

1. Read "Ben's calls" and "Where the build stands".
2. `npm test` and `npm run storyboard:check` should both pass before you change anything.
   The check runs the real Worker on a scratch database with a DM and two players and plays
   a scene over real WebSockets; extend it when you add something a DM or player does.
3. Keep "Where the build stands" true, and write Ben's calls down here.

## Ben's calls

| Question | Answer |
|---|---|
| Where it plays | The live table: the DM pushes it to the players' screens |
| Who writes it | The DM, ahead of time, with Claude helping draft |
| Art | Both: reuse or upload what exists, and generate what doesn't |
| What it is | An interactive board (Lucidchart-like) for DM and players, storyboard-oriented: a dashboard and scene visualiser together, with environment counters and quick stats |
| What's on it | Character tokens, widgets of many kinds, icons that open menus |
| Players | Can make their own pages and share them |

## Where the build stands (2026-12-16)

**All seven steps are built and tested. Nothing is committed or deployed.**
`migrations/0010_storyboards.sql` was applied to the local database on 2026-12-17, so
changes to its tables go in a new migration.

- **The model** (`src/features/storyboard/story.ts`, `board.ts`, pure, 23 unit tests): the
  script language, the board's widgets and their cleaning, and the table's reducer
  `reduce(state, command, sender, { now, rand })` with `viewOf(state, role)`.
- **Scripts** are text, one beat a line: lines, narration, entrances and exits with
  expressions, backdrops, choices (`? …` with `* option -> label`), skill checks
  (`! Persuasion DC 15 -> won | lost`), labels and jumps, and effects on the board
  (`{Alarm +1}`, `{reveal Ledger}`, `{start Fuse}`, `{tick Goals: Find it}`). The editor shows
  unknown labels, cast and widgets by line.
- **Widgets** (13): stage, token (a hero's portrait or any picture; players may move it if
  allowed), counter (number or pips), clock, timer (on the table's clock), stat card, party
  strip (from the campaign's characters), note, image, checklist, icon menu (go to a widget,
  reveal one, open an address, or show words), dice, text. Lines between widgets carry labels.
  Any widget can be hidden until revealed; counters, clocks, notes, stat cards and
  checklists can be opened to players.
- **The table** (`worker/table.ts`): the TableRoom keeps the presented storyboard and its live
  state (current beat, widget values, what's shown, tokens moved, votes, rolls). Players get
  only what's on screen for them: no script, no hidden widget, no line to one. The board is
  stored in 100 KB pieces (Durable Object values cap at 128 KiB) and survives a restart.
  Players vote on choices, roll checks (Tome rolls the d20, they give their bonus), roll dice
  widgets, move tokens they may, and change widgets they're allowed; the DM rules choices and
  checks, steps forward and back (effects aren't undone), ad-libs a line, switches the
  players between stage and board, pulls everyone's view to a widget, reveals and hides.
- **Pages:** `/storyboards` (suite rail) is the DM's editor, with a Board tab (palette,
  canvas on React Flow 13, inspector) and a Scenes tab (stages, script, cast with portraits
  and expressions, live preview with the table's own reducer). The DM's table has a Story tab
  (present, run, script rail, reveals) and "Run the board here" over the map. Players see it
  full screen over their map, and keep their own pages at `/play/:campaign/pages`.
- **Sharing** (`storyboards.audience`): private, the campaign's DMs (a DM's board, default),
  the party reads, the party edits. Only the owner changes who sees it. A save tells open
  copies over the table socket; an untouched copy reloads, an edited one is warned.
- **Pictures** (`story_images`, bytes in R2 under `story/<campaign>/<id>`): uploads by any
  member, heroes' portraits, the bestiary's images, any address, and drawings by Nano Banana
  Pro for DMs (`@btkulka/gemini-client`; portrait 3:4, backdrop 16:9, token 1:1, a house style,
  and "same face" for another expression). Generated portraits aren't cut out, so the stage
  fades their lower edge into the scene.
- **Claude drafting** (`POST /api/storyboards/:id/draft`, Sonnet, forced tool use): a stage
  from a brief, with the campaign journal and the party as context, giving the script, new
  cast and the widgets it names (added to the board); or one line rewritten with an
  instruction.

**To use it, Ben does this once:**

1. Local migrations: done 2026-12-17 (0008 and 0009 turned out to be applied already).
2. For drawing: `GEMINI_API_KEY` in `.dev.vars` (the `gemini/toejam` key has billing on;
   about $0.13 a picture). For drafting: `ANTHROPIC_API_KEY` in `.dev.vars` (the scene
   dresser needs it too). Without them the rest works and those buttons say what's missing.
3. For production: the same two as Worker secrets, R2 enabled (already needed for sounds),
   and `npm run db:migrate:remote`.

## Choices made along the way (Ben's to overturn)

- **Who answers a choice:** players vote on their screens and the DM clicks the option the
  party takes, seeing who voted for what. Nothing closes on its own.
- **Checks:** a player gives their bonus and Tome rolls the d20 on the table's dice; the DM
  calls success or failure, so a player rolling real dice can just tell the DM.
- **Storyboards belong to one campaign.** No shared library across campaigns.
- **One house style** for generated pictures (painted, muted, gilt; `HOUSE_STYLE` in
  `worker/api/storyboards.ts`), not one per campaign.
- **Back doesn't undo effects** a script ran (an alarm raised stays raised); the DM can set
  a counter by hand.
- **A DM's board shared with the party exposes its scripts** to players through the API. The
  editor says so when it's shared.

## Still to decide or do

1. Try it in a browser (Ben's Chrome) on a desktop and a phone: the board on a phone is the
   least tested part.
2. Later, Quilzen Quest: the beat language is close to what the narrator will write, so a
   quest's happenings could play as stages from a Discord link.
