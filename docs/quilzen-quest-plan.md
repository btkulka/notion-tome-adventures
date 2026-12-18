# Quilzen Quest: asynchronous D&D in Tome

A plan for a game mode where 4 to 6 people play a randomly generated, rogue-like D&D
run over days and weeks, each taking their turn when they can. The story and the
turn-taking happen in Discord; fights happen on isometric battlemaps in Tome. Written
2026-11-29 from Ben's brief and his answers that day. Ben, the same day: "save this
plan, we'll continue to implement this as time goes on."

## Picking this up again

This is the working plan and the record. It is built a step at a time, over many
sessions, so each session should leave it true.

1. Read "Ben's calls so far" and "Where the build stands", then section 8 for the
   order. The next piece of work is the first item under "What the road does not do
   yet".
2. Run `npm test` and `npm run quest:check` before changing anything. Both should pass.
3. Build one piece, with tests, and extend `quest:check` when it adds something a
   player or DM does in Discord.
4. Then update this file: "Where the build stands", the build order's row, and any call
   Ben made (the table) or still owes (section 9). His calls are his: ask when a choice
   is his, and write the answer down here.

Things a new session would not guess:

- `migrations/0008_quests.sql` was edited in place as the build grew, but it has since
  been applied to the local database (found on 2026-12-17, when 0010 was applied after
  it), so changes to the quest tables now go in a new migration.
- Nothing here has met the real Discord or the real D&D Beyond yet. Step 0 (deploy,
  the bot, the endpoint address) is Ben's to do, and the first real run will find
  things the stand-ins could not.
- No hard-coded game content (blueprint.md): countries come from the Environments
  table, patrons from the journal's factions, and creatures, treasure and wares must
  come from the content store the same way.
- The lore is in Ben's Notion journal, not in this repo (section 6, "Where the lore
  lives"). It reaches Tome by import, and should be imported before the first
  `/quest setup`.

## Ben's calls so far

| Question | Answer |
|---|---|
| Who runs the game? | Tome referees, Claude narrates, and a DM can step in at any point |
| Who do people play? | Their campaign characters, linked from D&D Beyond |
| Party size | 4 to 6 players at a time |
| Where does a run start? | Always in Quilzen, a dilapidated port on the edge of the Empire of Iuz: the north shore of the Nyr Dyv, in the occupied Shield Lands |
| Who holds Quilzen? | Nobody. It is no man's land and lawless, with a loose moral code that lets any scum of the earth come and be part of the scene |
| Who offers the contracts? | Anybody |
| A hero dies in a quest | They go into the Hall of Heroes, where the fallen are ranked |
| Do loot and XP carry back to the character? | Yes |
| Where do quests live? | In a new campaign of their own, "Quilzen Quest" |
| How much of D&D's combat? | The entire battle system, with Baldur's Gate 3 as the model |
| Which rulebook? | The 2024 rules |
| Turn order in a fight | Shared turns, as in Baldur's Gate 3 |
| Baldur's Gate 3's house rules | All of them |
| Where the lore is kept | Ben's Notion journal (Journal Entries and the Details tables), for reference |

## Where the build stands (2026-11-29)

**Step 1 (the Discord spine) and the first half of step 2 (heroes, contracts and the
road) are built and tested. Nothing is committed or deployed.**

- `POST /api/discord/interactions`, signature-checked (`worker/discord/`).
- `/quest setup`, `open`, `poll` and `status`. A quest gets its own thread and a post
  the party gathers on (six seats at most; a DM closes it). A vote shows a live
  count, closes early once the result can't change or else at its deadline, reminds
  only those who haven't chosen, and settles a tie with the quest's own dice.
- **Heroes.** "Take a seat" opens a form for the player's D&D Beyond character link,
  filled in with the sheet they brought last. Tome reads the sheet then (it must be set
  to Public), keeps the character in the campaign like any other, and shows it in the
  seat: name, level, species and class. A character belongs to one player.
  `/quest setup level:` sets the level a character must be when it first comes to
  Quilzen; one already there keeps whatever it has earned, and its sheet is read again
  each time it takes a seat. Until a DM sets a level, any level is let in.
- **Contracts.** When the DM closes the party, Tome posts three contracts as a vote:
  each a kind of country (an Environment from the content store), a length of road and
  a danger, offered by one of the campaign's factions when the journal has any.
  `/quest setup countries:` names the Environments contracts may be set in; for
  Quilzen's shore that is likely Coastal, Grassland, Forest, Hill, Swamp, Urban and
  Underdark, leaving out Arctic, Desert, Mountain and Underwater.
- **The road.** The contract the party takes lays a road from the quest's seed: five,
  seven or nine stages of two or three sites (fights, dangerous fights, happenings,
  camps, finds, a trader), each leading on to one or two of the next, ending at the
  objective. Fights get harder with the danger and the miles, and there is always a
  camp before the objective. At each stage the party votes on its way on, or to turn
  back for Quilzen.
- **Sites are settled by a DM for now.** Tome posts the site the party reaches and a DM
  presses how it ended: won, fled or fell for a fight, moved on for the rest. Winning
  the objective fulfils the contract; fleeing or turning back ends the quest in
  retreat; falling ends it. Tome posts a last word either way.
- `QuestRoom`, a Durable Object per quest (`worker/quest/`), and `migrations/0008_quests.sql`.
  After every change the room posts whatever the thread is owed next, and tries again
  each minute when Discord refuses.
- `npm test` covers the rules, a whole road played to its objective included.
  `npm run quest:check` plays the flow through the real Worker runtime on a scratch
  database, with a stand-in for Discord.

**Battle maps (the first half of step 3), built 2026-12-08 for the table, not yet for quests.**
Ben asked for battle map generation in Tome; he chose 3D maps in the region renderer (not
painted images) and maps with tokens first. Nothing is committed.

- A battle map is a `local` map at 5 ft a square, 24, 32 or 48 squares a side, hung under a
  region's pin (`parent_map_id`, `parent_pin_id`, and the pin's `childMapId`). No migration.
- `src/features/maps/gen/battlemap.ts`: seeded layouts `open` (hills, rocky outcrops),
  `clearing`, `road`, `ford`, `ridge` (a 10 ft cliff, ramps, the foes on top) and `ruin`
  (cobbled court, 5 ft dais, broken walls), each with starting ground for both sides and a
  route between them guaranteed. `battleContextAt` picks the layout from a region tile
  (road, river, falling high ground, woods, a ruin pin).
- Height is 2.5 ft a step: one step a square walks, two is difficult, three or more (7½ ft)
  is a climb and blocks movement.
- Props are stored `map_objects` of type `prop` (the region's models scaled up, sized in
  `battle/kit.ts`). `battle/tactical.ts` works out cover, difficult terrain, blocked squares
  and ledges from the terrain and props every time; it is never stored.
- Tokens are `token` objects on whole squares (`battle/tokens.ts`); foes start hidden. The DM
  moves any, a player only the hero they play: `PUT /api/maps/:id/tokens/:objectId` checks it.
- Made from the Atlas, a pin's inspector, or "Lay out the battle" after "Halt and fight" at
  the table. The table's Battle tab places the party and bestiary foes, shows and hides them,
  and sends the map to players. The editor has Props and Pave tools and measures in feet.
- Fog and line of sight (`vision/battle.ts`, `useBattleFog.ts`): the heroes' tokens see over the ground
  and past what stands on it (trees, great rocks and walls block by their height; a ridge hides what
  is behind it); at night as far as darkvision or a carried light, less in fog or storm. The DM's
  table remembers what they have seen in `map_fog`; players never see a foe out of sight.
- Map polish (2026-12-08):
  - **Ground.** A battle map's ground is drawn on the board's own steps
    (`render/surface.ts` `terraced`). The tops are flat, a one-step change is a slope, and two or
    more is a sheer rock face; the mesh is 8 quads a cell.
  - **Library props in the rules.** They count in `tacticalOf` by their index's `solid`, `cover`
    and `footprint` (`battle/libraryProps.ts`, which the library registers on load). Their
    footprint snaps to whole squares.
  - **Turn tool.** The Props tool's Turn mode turns a prop (Shift-click grows it, Alt-click
    shrinks it).
  - **Look.** Library props take the kit's Lambert shading and the fog tint. The looks are drawn
    finer, with fainter cloud shadows. A ford's stream flows (`streamDrift`).
  - **Ground detail.** Grass tufts and pebbles cover the ground (`render/detailScatter.ts`,
    `GroundDetail.tsx`).
  - **Firelight.** After dark the heroes' torches and lanterns and the light props burn
    (`render/BattleLights.tsx`, six point lights always mounted).
  - **Brushes.** The height and water brushes keep to the battle range.
  - **Not yet.** A step is still drawn 0.4 high, not the true 0.5.
- Still to come for step 3: turn groups and deadlines, the chart image for Discord, the top-down
  toggle for phones, and a quest site opening its battle map.
  Walls and interiors need a new model kit.

**What the road does not do yet,** and the order to build it in:

1. **What a site holds.** The party's levels are known now, so next: the creatures of
   each fight from the encounter generator, the treasure of a find, a trader's wares
   from the shop tables, a happening from the roleplay tables, and the contract's pay.
2. **The region map.** The road is a chart of stages so far. Laying it over a generated
   region, with Quilzen on the shore and travel time between sites, comes after.

**To see it in Discord (step 0), Ben does this once:**

1. Deploy Tome (see the prerequisite in section 7) and apply migration 0008 to the
   remote database (`npm run db:migrate:remote`).
2. In the Discord developer portal, on the application Tome already signs in with: add
   a bot, and copy the application's Public Key and the bot's token into Worker secrets
   (`wrangler secret put DISCORD_PUBLIC_KEY`, `DISCORD_BOT_TOKEN`).
3. Set the application's Interactions Endpoint URL to `<Tome's address>/api/discord/interactions`.
   Discord checks it on saving, so the deploy and the Public Key come first.
4. Invite the bot to the server with the `bot` and `applications.commands` scopes and
   these permissions: View Channel, Send Messages, Create Public Threads, Send Messages
   in Threads, Embed Links.
5. `npm run discord:register -- <server id>`, then `/quest setup` in the channel.

## 1. How a quest plays

1. **Quilzen.** Every run opens in Quilzen. The party gathers (4 to 6 seats), buys
   supplies, and votes on one of three generated contracts: an objective, the kind of
   country it lies in, how long the road is, how dangerous, and what it pays.
2. **The road.** Tome generates a region from the run's seed with Quilzen at one edge
   and the objective at the far side. Between them are sites (pins on the region map):
   fights, harder fights, events, ruins and caves, camps, a caravan or shop, treasure,
   and the objective itself. At each fork the party votes on where to go next.
3. **Beats.** Each site is one post in the quest's Discord thread: what the party
   finds, written by the narrator, with the choices as buttons.
4. **Fights.** A fight opens a battlemap. Discord tells each player it is their turn
   with a link; they move and act on the map; Tome resolves it and posts the round.
5. **The end.** The party wins the objective, retreats to Quilzen with what it carries,
   or is wiped. Tome posts a run summary: loot and XP per hero, and accolades. The
   survivors keep their loot and XP for the next quest. The dead go into the **Hall of
   Heroes**.

A run of 8 to 10 sites should take two to four weeks at one turn a day.

### The Hall of Heroes

A hero who dies in a quest is out of play for good and is entered in the Hall: name,
portrait, class and level, the quests they finished, how far the last one got, what
killed them, and when. The Hall ranks the fallen against each other. It is a page in
Tome and a post in the channel whenever a name is added. The player brings another
character to the next gathering. What the ranking counts is still to decide (section 9).

## 2. What Tome already has, and what is missing

| Need | Already in Tome | Missing |
|---|---|---|
| Players and identity | Discord sign-in; `users.discord_id`, so Tome can @mention a player and knows who pressed a button | nothing |
| Groups | Campaigns, invite codes, the DM allowlist | a link from a campaign to a Discord channel |
| Run generation | Region generator (seeded), travel with hours, camps and encounter checks (`travel.ts`), encounter generator by environment and XP budget, treasure generator, shops and roll tables in the content store | the run itself: contracts, sites, the difficulty curve |
| Battlemaps | The isometric renderer, fog and vision with darkvision and light sources, pathfinding. `maps.kind` already allows `local`, and `map_objects` already allows `token`, `wall`, `door` and `light`; none of it is built | 5 ft maps, a site generator, tokens, move and target tools |
| Live updates | `TableRoom`, a Durable Object per campaign relaying to open pages | a room per quest that also keeps the clock |
| Combat | nothing: no initiative, HP or attacks anywhere | the whole battle system (section 6) |
| Heroes | D&D Beyond sync of name, race, class, level, portrait, darkvision | a sheet Tome can fight with (section 6) |
| Monsters | 407 with CR, type, size, environments, image, statblock link; ability scores for 323 | HP, AC, attacks (section 6) |
| Story | Locations, factions, NPCs and journal entries in the content store | the narrator. Quilzen and the Empire of Iuz were written into the Notion journal on 2026-11-29 and reach the content store with the next import (section 6) |
| Discord | sign-in only | everything in section 3 |

## 3. Discord

"Hooks" need one correction. A Discord webhook can only post into a channel; it cannot
hear a button press. What fits is Discord's **interactions endpoint**: Discord sends
every slash command and button press as a web request to a URL of ours. That URL is a
route on the Worker, so **there is no bot process to keep running**.

- **Same Discord application as sign-in.** It gains a bot user (to post) and two more
  Worker secrets: `DISCORD_PUBLIC_KEY` (every request from Discord is signature-checked)
  and `DISCORD_BOT_TOKEN`.
- **Route:** `POST /api/discord/interactions`. It is the one route whose caller is not a
  signed-in browser: the signature proves it is Discord, and the Discord id in the
  request maps to `users.discord_id`. Access rules still apply to that user.
- **Three-second rule.** Discord wants an answer within 3 seconds. Tome acknowledges at
  once, does the work after, and edits or follows up. Narration is posted by the bot as
  its own message, with no time limit.
- **One thread per quest**, in a channel a DM links with `/quest setup`.
- **Posts:** story beats (text and art), votes (buttons, with a live tally), turn pings
  (@mention), round summaries (with a chart of the map), private replies only one
  player sees (their sheet, a secret), the run summary.
- **Commands:** `/quest` (setup, join, status, recap), `/act` (describe a freeform
  action in a pop-up box), `/roll`, `/sheet`, `/away`.
- **What it cannot do: read ordinary chat.** That needs a constant connection, which a
  Worker does not hold. So table talk in the thread is free, but anything Tome must act
  on comes through a button, a command or a pop-up box. If that chafes, a small listener
  can run as a Benhäus service and forward the thread to the Worker; it is not needed to
  start.
- **Later:** the battlemap can open inside Discord itself as a Discord Activity instead
  of a browser tab.

## 4. Keeping an asynchronous game moving

The usual death of play-by-post is waiting on one person. With 4 to 6 players the rules
are built around that.

- **Votes** (paths, choices) have a deadline, 24 hours by default. They close early when
  everyone has answered or the result can no longer change. A tie is rolled and logged.
- **Turn order in combat sets the pace.** Strict initiative with six players can take
  six days a round. There are two ways round that, and the engine treats them as one
  thing: a round is a list of groups, and everyone in a group acts together.
  - **Shared turns, as in Baldur's Gate 3.** Initiative is rolled as usual, and allies
    next to each other in the order act together, in any order, whenever each turns up.
    Initiative keeps its meaning (a quick rogue still goes before the ogre) at the cost
    of two or three waits a round.
  - **Side rounds.** All the heroes act, then all the monsters. One wait a round, but
    initiative only decides which side starts, and monsters striking all at once makes
    fights swing harder.

  Ben's call: shared turns. Side rounds stay possible as a quest setting for a faster
  game.
- **A group's turn closes** when everyone in it has ended their turn or the deadline
  passes. Tome plays the monsters' groups at once.
- **A missed turn** takes the Dodge action, or the hero's standing order if one is set.
- **Reactions are set ahead of time, as in Baldur's Gate 3**, since nobody can be
  interrupted mid-week. Each is Always, Never or a condition ("Shield when a hit would
  land", "Counterspell at 3rd level or higher"). Opportunity attacks happen by
  themselves. "Ask me" exists too, but it stops the fight until that player answers,
  so it carries its own short deadline.
- **Reminders** go only to those who have not acted: at half time and two hours before
  the deadline. `/away` puts a hero on autopilot or hands it to another player.
- Each quest sets its own pace: 12, 24 or 48 hours a turn, and quiet hours.

## 5. Battlemaps

- A battlemap is a `local` map at 5 ft a cell, 24 to 48 cells a side, hung under the
  region map's pin (`parent_map_id`, `parent_pin_id`).
- **Generated from where the fight is.** The region tile's biome gives the ground and
  the props; the site gives the layout (clearing, road, ford, ridge, ruin). Props give
  cover and difficult ground. Outdoor sites come first. Interiors (rooms, corridors,
  doors) need a new wall and floor kit through the model pipeline and come later.
- **Tokens:** heroes wear their D&D Beyond portrait; monsters their bestiary image.
- **Height counts.** The renderer already draws elevation, and the full rules use it:
  high and low ground, falling, being shoved off a ledge.
- **The ground can change.** Surfaces (fire, grease, water, ice, acid) are a layer over
  the cells, and props can be thrown, climbed or set off.
- **On the page:** the turn laid out as action, bonus action, movement and reaction;
  where you can move; who you can reach; the chance to hit before you commit; area
  templates; a turn-order rail of portraits; the log with every roll broken down.
  Vision uses the darkvision and light source characters already carry.
- **Phone first.** Most turns will be taken from a Discord link on a phone: Standard
  quality, large targets, and a flat top-down toggle.
- **The picture in Discord** is a flat top-down chart drawn by the Worker and stored in
  R2. The isometric view cannot be drawn on the server (a Worker has no WebGL), so that
  view lives on the page. A screenshot from a player's browser can be attached when one
  exists.

## 6. The referee

Tome owns every number and every die. Each roll is logged with its breakdown and can be
looked up afterwards.

### The battle system: all of it, with Baldur's Gate 3 as the model

Ben's call: the entire D&D battle system, not a cut-down one, with Baldur's Gate 3 as
the picture of how a fight should feel. That makes the referee the largest part of this
project by a wide margin.

**Taken from Baldur's Gate 3** (how a fight is shown and played):

- The turn laid out plainly: action, bonus action, movement, reaction, and the class's
  own resources (spell slots, rage, ki, superiority dice).
- The chance to hit shown before a player commits, the damage range beside it, and
  afterwards every roll in the log with its breakdown.
- A turn-order rail of portraits, and conditions showing the turns they have left.
- Shared turns and reactions set ahead of time (section 4).
- The actions everyone has: Dash, Disengage, Dodge, Help (which also gets a downed ally
  up), Hide, Shove, Jump, Throw, Dip.
- A battlefield that matters: high and low ground, falling, surfaces that burn, slow or
  shock and that combine (water with lightning, grease with fire), objects to throw or
  set off, light and darkness.
- Downed heroes making death saves until someone helps them.
- Short rests limited between long rests, and long rests costing camp supplies. In a
  rogue-like that is the attrition: supplies are bought in Quilzen and run out on the
  road.

**The rulebook is the 2024 rules, with all of Baldur's Gate 3's house rules on top**
(Ben's calls). The heroes are tabletop characters from D&D Beyond, so their sheets must
be made under the 2024 rules. The game was built on the 2014 rules, so a few of its
house rules land on ground the 2024 rules have since changed. These are settled when
the combat core is built; the suggestion for each is in brackets.

- **Weapon actions** (Cleave, Topple and the rest, once per short rest) against the
  2024 rules' Weapon Mastery, which gives the same kind of trick on every hit. [Take
  both: masteries from the sheet, and the game's weapon actions as extra moves.]
- **Shove and Jump as bonus actions.** In the 2024 rules a shove replaces an attack and
  a jump is part of movement. [The game's version.]
- **Help raises a downed ally to 1 hit point.** Not so in the rulebook. [The game's.]
- **High ground and low ground** change the roll to hit by 2. The rulebook has nothing
  here. [The game's.]
- **Rests.** A short rest heals half a hero's hit points and there are two between long
  rests, and a long rest costs camp supplies. The rulebook spends Hit Dice and charges
  nothing. [The game's: supplies are the run's attrition.]
- **Initiative on a d4.** [The game's, though it makes ties the norm; shared turns
  absorb that.]
- **Multiclassing without ability requirements.** [Follows the sheet as D&D Beyond
  made it.]
- **Changed spells and class features.** The game rewrote many. [The 2024 text for
  anything on a sheet, since the sheet says what the hero has; the game's version only
  where Ben names one.]
- **The level 12 cap.** [Not taken unless Ben wants it: a sheet above 12 would be
  unplayable.]
- Drinking a potion as a bonus action is already the 2024 rule.

**What "all of it" is made of:**

| Layer | Holds | Size |
|---|---|---|
| 1. Core | Rounds and turn groups; the action economy; movement on the grid (speed, difficult ground, jumping, falling); attacks, with advantage and disadvantage from any number of sources; damage types with resistance, vulnerability and immunity; hit points and temporary hit points; death saves; all fifteen conditions and exhaustion; saves, checks and contests; cover; line of sight, light and hiding; surprise; opportunity attacks; reactions; concentration | fixed: the rulebook's combat chapter |
| 2. Effects | One vocabulary that every spell, feature, item and monster ability is written in: modifiers, triggers, areas (cone, sphere, line, cube), durations, resources and how they come back | fixed, and the hard design work |
| 3. Spells | Each spell, as data in that vocabulary | over 300 in the open rules, more on players' sheets |
| 4. Classes | Each class and subclass feature, level by level | 12 classes, levels 1 to 20 |
| 5. Monsters | Real stat blocks: multiattack, recharge, auras, legendary and lair actions, innate spells | 407 in the bestiary |
| 6. Items | What a magic item does in a fight | only those a hero carries |
| 7. Battlefield | Surfaces, objects, height, hazards | fixed |
| 8. Monster play | Who to attack, where to stand, what to use, when to flee | grows with layer 5 |

Layers 1, 2 and 7 are finite engineering. Layers 3 to 6 are content, hundreds of
entries each, and they are why this is never finished in one push.

**It becomes playable long before it is complete, by building for the party in front
of it.** When a hero's sheet syncs, Tome lists every spell, feature and item on it that
the engine can't run yet. That list is the worklist: Claude drafts each entry from the
rules text, a test proves it, a DM approves it. Each player sees their own coverage
("Tome runs 41 of your 44 abilities"). Anything not yet covered still works in a fight
through a ruling (below), so play never waits on the engine, and every quest leaves the
engine more complete than it found it.

The System Reference Document for the 2024 rules (version 5.2) is published under an
open licence, and community projects carry it as structured data: its spells, the
classes with one subclass each, and a few hundred monsters with full stat blocks. Check
what a 5.2 dataset actually holds before building on it. That is the starting
content. Everything beyond it (other subclasses, the rest of the bestiary) is entered
as the party and the quests need it.

### Heroes from D&D Beyond

This is the hardest part of the plan, and Ben's choice makes it unavoidable. Today the
sync copies six fields. The same response also carries ability scores, hit points,
classes, inventory, spells and a long list of modifiers, but **not** the finished
numbers: armour class, attack bonuses and save bonuses are worked out from the modifiers,
and that is where every importer goes wrong (magic items, feats, class features).

- Tome derives a **combat sheet**: AC, hit points, speed, saves, skills, attacks from
  equipped weapons, spell slots, and each spell's attack, save and damage where D&D
  Beyond records them in a form Tome can read.
- Each player **checks their sheet** in Tome before their first quest and corrects what
  is wrong. Corrections are kept apart from the sync, like content overrides, so a
  re-sync never wipes them.
- **Tome cannot write to D&D Beyond.** Damage, spent slots and found loot live in the
  quest. A quest starts from a snapshot of each hero. Loot and XP carry back to the
  character (Ben's call), so the run summary tells each player what to enter on their
  own sheet, and the next sync picks up the new level.
- The character service is unofficial. If it changes or shuts, the corrected sheet in
  Tome keeps a quest playable.

### Monsters

The bestiary cannot fight yet: it holds challenge rating, type, size, environments and
(for 323 of 407) ability scores, but no hit points, armour class or actions. The full
system needs each monster's real stat block.

- Monsters in the open rules get theirs imported, matched by name.
- The rest are entered in the order quests need them: Claude drafts from the statblock
  link the bestiary already holds, and a DM approves.
- A monster with no stat block is left out of quest fights and listed for the DM, in
  keeping with the no-fallback rule.
- **A stand-in, if Ben wants fights sooner:** a ladder by challenge rating (AC, hit
  points, attack bonus, damage a round, save DC) that the DM can edit, sitting beside XP
  and gold in the `challengeRatings` config that docs/game-config-plan.md describes (not
  built yet). A monster fighting on ladder numbers is marked as such.

Monsters act by readable rules: choose a target by how clever the creature is (nearest,
weakest, or the spellcaster), take up a position, use what its stat block gives it, and
flee when morale breaks.

### Who rules, while the engine is still filling in

1. **The engine, automatic,** for everything already written into it.
2. **A ruling from Claude** for an ability not yet written in, or for something no rule
   covers (swinging from a chandelier). The player describes it, and Claude answers in
   the engine's own effects vocabulary: a check against a DC, damage dice, a condition,
   a move, "nothing happens", or "the DM must decide". Tome rolls and applies it. Claude
   never rolls and never sets hit points directly. A ruling that worked is the first
   draft of that ability's entry.
3. **The DM seat.** Any DM on the allowlist can pause the quest, change hit points,
   positions and conditions, re-roll, overturn a ruling, rewrite a beat or play the
   monsters. Every change is an entry in the log.

### Where the lore lives

Ben's call: Notion, in his own D&D workspace, as rows in the journal. Written there on
2026-11-29 under a new campaign, "Quilzen Quest": 7 locations (the Empire of Iuz, the
occupied Shield Lands, the Nyr Dyv, Quilzen, Admundfort, Critwall, Dorakaa), 5 factions
(the Boneheart, the priesthood, the armies, the Knights of Holy Shielding, Furyondy) and
8 people (Iuz, Vayne, Halga, Null, Earl Holmer, Lady Katarina, King Belvor IV, Canon
Hazen), each a Journal Entries row with its Details row. All are unreviewed. The facts
come from fan references to the published books, with disagreements marked; Quilzen's
own details are placeholders and open questions for Ben.

- **Getting it into Tome.** The narrator reads the content store, not Notion, so the
  lore arrives with an import: `npm run notion:export -- campaigns journal_entries
  location_details faction_details npc_details`, then `notion:sql` and the apply step.
  Those five tables are owned, and re-importing an owned table replaces what Tome wrote
  to it, so check for edits made in Tome first.
- **One campaign, one id.** Import before the first `/quest setup`. Setup looks for a
  campaign called "Quilzen Quest" and only makes one when there is none, so importing
  first means Tome and Notion share the Notion page's id
  (428151b2-7259-81f5-8634-f69952617f5c) and no second campaign appears.
- Tome reaches that workspace through its own integration key. The Notion connector in
  Claude is signed into the Godspeed workspace and cannot see it.

### The narrator

Claude writes each beat from facts the engine hands it: what just happened (the log
since the last post), what the site holds, who the heroes are, and Ben's own lore from
the content store (locations, factions, NPCs, journal). It words the outcome; it does
not decide it. The choices it offers must be ones the engine defined. If a call fails,
the beat goes out as the plain facts, marked as unworded. This needs an Anthropic API
key as a Worker secret; the cost per beat is small and gets priced when it is built.

## 7. Hosting

Nothing new to rent. It is the same Worker, D1, Durable Objects and R2.

- **Worker:** `worker/discord/` (signature check, commands, posting; built),
  `worker/quest/` (the quest's rules and its room; built for step 1) and
  `worker/api/quests.ts` for the Tome pages (to come).
- **Processing time.** Playing every monster's turn (finding paths, weighing targets)
  is the one thing here that could outgrow the free Workers plan's processing limit per
  request. Measure it when the combat core exists; the paid plan lifts it.
- **`QuestRoom`, a Durable Object per quest.** Every action on a quest passes through
  it, one at a time, so two players acting in the same second cannot collide. It holds
  the quest's one alarm (the next reminder or deadline) and relays changes to open
  battlemap pages, as `TableRoom` does. D1 stays the record.
- **The engine is pure code** under `src/features/quest/engine/`, imported by the Worker
  the way `table.ts` imports the jukebox: `reduce(state, action, dice)` returns the new
  state and the events. Seeded with the generator's `mulberry32`, and unit-tested.
- **D1** (`0008_quests.sql`):

  | Table | Holds | Step |
  |---|---|---|
  | `campaign_discord` | the Quilzen Quest campaign's server and channel | 1, built |
  | `quests` | name, seed, pace, status, thread. The contract, current site and region map join it with the run | 1, built |
  | `quest_seats` | who sits in the party | 1, built |
  | `quest_polls`, `quest_ballots` | each vote, its deadline and result, and who chose what | 1, built |
  | `quest_events` | the append-only log of everything: seats, votes, dice, and later moves, rulings and DM changes | 1, built |
  | `quest_sites` | the run: kind, position on the region map, links onward, generated contents, state | 2 |
  | `quest_heroes` | the snapshot of each character, its hit points, slots, conditions, reactions as set | 2 to 4 |
  | `quest_fights` | battlemap, round, turn groups, combatants, surfaces, deadline | 3 |
  | `combat_sheets` | the derived sheet per character and the player's corrections | 4 |
  | `rules_*` | spells, features, items and stat blocks in the effects vocabulary, and which are approved | 4 to 6 |
  | `hall_of_heroes` | each fallen hero: the snapshot at death, their record, what killed them | 4 |

- **Its own campaign.** `/quest setup` makes a campaign called "Quilzen Quest" in the
  content store if there is none, puts the DM who ran it in charge, and links the
  channel. Characters are brought into that campaign like any other, so the same D&D
  Beyond sheet can also sit in a table campaign without the two touching. Taking a seat
  in a quest makes a player a member of the campaign: being in the channel is the
  invitation, so no invite code is needed.

- **R2:** chart images and narrator art.
- **Tome pages:** the quest page (run map, log, party), the battlemap, "Check your
  sheet", and the DM's quest console.
- **Prerequisite:** Tome must be deployed where Discord can reach it. As of the note of
  2026-11-11 the next deploy still needed R2 enabled, the `tome-files` bucket created,
  and migration 0007 applied to the remote database.

## 8. Build order

Each step ends with something the group can play.

| Step | Builds | Playable result |
|---|---|---|
| 0. Ground | Deploy Tome; give the Discord app its bot and public key; invite it to the server | the bot answers `/quest` |
| 1. Spine (built) | Interactions route, channel link, gathering a party, vote posts with buttons, `QuestRoom` with deadlines and reminders | the party votes in Discord and it resolves itself |
| 2. The run (half built) | Built: heroes from D&D Beyond, contracts, the road and its sites, each settled by a DM. To come: what each site holds (creatures, treasure, wares, happenings), the region map, the quest page | a whole run, with a DM ruling the fights by hand |
| 3. Battlemaps (half built) | Built: 5 ft maps with height, site generator, tokens, movement. To come: turn groups and deadlines, the chart image; damage entered by hand | asynchronous fights with a human referee |
| 4. Combat core | Layer 1 for weapons: the turn, attacks, damage, hit points, death saves, opportunity attacks. Combat sheets and the check page. Stat blocks from the open rules, and basic monster play. The Hall of Heroes | fights between martial heroes and monsters run themselves |
| 5. Full rules | The rest of layer 1 (conditions, advantage, cover, hiding, surprise, reactions, concentration) and the effects vocabulary. Chance to hit, the turn rail and the log on the page | every rule of the combat chapter holds |
| 6. Spells and features | The party's own spells, class features and items first, then outward; the coverage list; rulings for whatever is left | casters play in full |
| 7. Narrator | Claude words the beats; the DM console; recaps | no DM needed day to day |
| 8. Living battlefield | Surfaces, objects, light, falling; legendary and lair actions; interior maps and their model kit | fights as rich as Baldur's Gate 3's |
| 9. Depth | Accolades, the rest of the bestiary, the battlemap inside Discord | the long game |

Steps 1 to 3 are the same whoever referees, so the game is playable with Ben as DM
well before the battle system exists. Steps 4 to 6 are the battle system, and are most
of the work in this plan.

## 9. Still to decide

1. **What the Hall of Heroes ranks by.** Suggested: XP earned in quests, then quests
   finished, with level, sites cleared and kills shown beside it.
2. **What a player does once their hero has fallen.** Suggested: they watch the rest of
   that run and bring a new character to the next gathering. The alternative is a
   replacement joining at the next camp.
3. **What level a new character starts at.** The switch is built (`/quest setup
   level:`) and is off until a DM sets it. The number is Ben's.
4. **Turn length** and what a missed turn does. Suggested: 24 hours, then Dodge.
5. **Where the 2024 rules and Baldur's Gate 3's house rules overlap** (section 6): the
   weapon actions, changed spells and the level 12 cap are the ones that need a word
   from Ben.
6. **The CR ladder as a stand-in** for monsters with no stat block yet (section 6): on,
   so fights start sooner, or off, so every monster is the real thing.
7. **Quilzen, the rest.** Ben has answered who holds it (nobody), why adventurers are
   welcome (it is lawless no man's land) and who offers contracts (anybody). Still open
   in its Notion entry: why neither Iuz nor the knights take the place, its history and
   its points of interest, and the year (assumed about 591 CY, after the Greyhawk Wars,
   since before them Iuz held no shore of the Nyr Dyv).
8. **Which Environments contracts are set in** (`/quest setup countries:`). Until a DM
   names them, every Environment but "Any" is on offer, Arctic and Desert included.

## 10. Risks

- **The battle system is most of the work, and its content never quite ends.** The
  guards: one effects vocabulary for everything, a test for every rule, a worklist
  driven by what the party actually carries, and rulings for the rest so play never
  waits on it.
- **Two sources of truth for a rule.** A hero's numbers come from D&D Beyond and the
  rule's behaviour from Tome. When they disagree (a house rule, an odd feat), the
  player's corrected sheet wins for numbers and the DM's ruling for behaviour.
- **D&D Beyond sheets** derive wrongly for unusual builds. The check page is the guard.
- **Phones.** The 3D map must stay usable on one; the flat toggle is the way out.
- **Narration drifts from the facts.** The narrator only ever receives facts and offers
  engine-defined choices; the log is the truth.
