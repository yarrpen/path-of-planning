# Path of Planning (3.30 Covens)

A Windows desktop planner for the Path of Exile 1 passive skill tree and atlas
passive tree, and the Path of Exile 2 passive and atlas trees. Click the nodes you want
and the app finds the path that reaches all of them for the fewest points.

## Running it

Download `Path-of-Planning-win-x64.zip` from the
[Releases page](https://github.com/yarrpen/path-of-planning/releases/latest), unzip it anywhere, and run
`Path of Planning.exe`. No install is needed. The exe isn't code-signed, so
Windows SmartScreen may warn the first time: click **More info**, then
**Run anyway**.

## HTML version

`path-of-planning.html` is the same planner in one file. Open it in any
browser (Chrome, Edge, Firefox); it works offline and needs nothing else.
Rebuild it with `npm run build:html`.

## Using it

- **Left click** a node to make it a target. Click again to remove it.
- **Right click** a node to avoid it. Paths will route around it.
- **Click another class's start** (or use the Class dropdown) to switch class.
- **Ascendancy and Bloodline**: pick them under the Class dropdown, or click
  an ascendancy's start on the tree. Like Path of Building, every ascendancy
  and Bloodline (the ascendancies you get from pinnacle bosses: Aul, Farrul,
  Olroth, the Trialmaster's Chaos Bloodline, Catarina, Oshabi, the Nameless
  one, Lycia, Delirious, Breachlord, Saresh, Velka, Abyssal) is always shown
  in an equal bubble on a ring round the tree (each class's ascendancies on
  its side, the Bloodlines together), with the game's art; the ones you haven't
  picked are dimmed and locked. Click the chosen ones' nodes like any other: the path from the
  ascendancy's start is taken for you, "choose one" nodes (Ascendant,
  Reliquarian) keep one option, and the panel counts ascendancy points out of
  8 (Bloodline nodes use the same 8). The legacy Warden, Warlock and Primalist
  Bloodlines are left out, as Path of Building does.
- **Character** (passive tree): level, **Items**, **Skills**, the main skill,
  and basic numbers worked out from the tree, items and gems: life, energy
  shield, mana, armour (with damage reduction against a 1,000 hit), evasion
  (chance to evade a level 83 monster), resistances, block, spell
  suppression, attributes, and the main skill's average hit, speed, crit,
  chance to hit and hit DPS. The calculation follows the game's order: flat
  values first, all "increased" summed into one multiplier, each "more"
  multiplying on its own, conversion and "gained as" before scaling (so
  converted damage counts modifiers to both types), mitigation last. Auras
  and heralds in enabled socket groups count (switch that off under Options),
  as can full power, frenzy and endurance charges.
  - **Masteries**: click a mastery to take it and a box opens beside it with
    every effect listed; click one to pick it (click it again to clear). An
    effect another mastery of the same kind already has is greyed out with
    "taken by"; clicking it moves it here. Clicking a mastery you've taken
    opens the box again; "Remove from plan" takes it out.
  - **Jewels on the tree**: click a jewel socket to select it. A small box
    opens beside it (screen sized, follows pan and zoom, flips side near the
    edge) showing its jewel and a search over unique jewels; picking one
    sockets it. Clicking a socket that's already in the plan opens the box;
    "Remove socket from plan" takes it out. Sockets on cluster jewels work the
    same once they hold a regular jewel, except that radius effects never apply
    there (game rule, as in PoB), so no ring and no timeless finder. Jewels with a radius draw their
    ring on the tree like Path of Building (Thread of Hope draws its ring),
    and a socketed jewel shows its in-game picture inside the socket;
    hovering a jewel in the list previews its radius as a dashed ring.
    Hovering a socket with a jewel shows what it does to its radius in the
    current plan: allocated passives and attributes in radius, "With at
    least N ... in Radius" thresholds met or not, stats gained or lost
    (Unnatural Instinct style), keystone swaps and Glorious Vanity's Vaal
    stats, and which of the jewel's lines the calculator doesn't count.
  - **Timeless jewel finder**: "Find timeless jewel" in a socket's box. Tick
    the jewels to try (Glorious Vanity, Lethal Pride, Brutal Restraint,
    Militant Faith, Elegant Hubris, Heroic Tragedy), choose how far off your
    path passives may be and still count (at least 1 point), and add the stats or keystones you
    want, each with a weight and an optional must-have. It tries every seed
    and conqueror on the passives in the socket's radius and ranks them (each
    stat counts as its total over the best total any jewel reaches, times its
    weight). Hover a result to see the changed passives on the tree (green:
    gives what you asked for), click it for the details and "Socket this
    jewel". The stat list only offers what a ticked jewel can actually give
    on the passives in reach (a wish that stops being possible is struck
    through). Uses Path of Building's timeless jewel tables (MIT): the Windows
    app ships with them; the web version downloads them from PoB's
    repository once (about 33 MB) and keeps them in the browser.
  - **Items**: laid out like the in-game character screen (gear around the
    character, flasks, grafts and Wickerman, jewels); hover a slot for the item
    tooltip, click it to edit. Slots show the item's in-game picture.
    Above the slot's text box, "Search uniques for this slot" finds uniques
    that fit the slot by name, base or any mod word; picking one fills the
    slot (top rolls, current version; a Variant list appears for uniques with
    versions or choices). The Wickerman head, body, arm and leg slots get
    the same search over every part for that slot: its fixed mods, tier
    (Lesser, plain, Greater), minimum item level where the game sets one,
    and the monster it comes from (the game's internal monster id). Covers every slot plus the jewels in your allocated sockets. Paste an
    item's text: in game hover it and press Ctrl+C, or copy it from Path of
    Building or the trade site. The preview shows its weapon damage or
    defences and greys out lines the calculator doesn't understand.
    "Allocates X" anointments add that notable.
  - **Skills**: socket groups like Path of Building's, with gem levels and
    quality. Gem names autocomplete.
  - **Damage over time**: the skill's own burn/DoT (Righteous Fire from your
    life and ES, Essence Drain, Caustic Arrow ground...) plus ignite, bleed
    and poison from hits, using Path of Building's constants. The panel shows
    total DPS split into hits, DoT and each ailment.
  - **Imported PoB builds** keep the conditions ticked in PoB's Configuration
    tab (stationary, Lifetap, enemy ignited...) and use them (Options can
    switch that off); the copied PoB code writes them back. Also counted:
    "Socketed Gems are Supported by..." on the main skill's item, flask base
    buffs (Quicksilver, Ruby...), Tasalio-style resistance sharing, Kalandra's
    Touch, untagged implicit/explicit magnitudes (Nebulis), timeless jewel
    keystone swaps and Unnatural Instinct, jewels in Voices' sockets, The
    Adorned, Forbidden Flesh + Flame. Glorious Vanity's Vaal stats come from
    Path of Building's own lookup table (bundled with the Windows app; the
    web version downloads it once and keeps it in the browser). Other timeless jewels only swap the keystone.
  - Basic on purpose: triggers, totem/trap/mine counts, minion damage and
    conditional bonuses ("while on low life", "if you've killed
    recently") aren't counted. Flasks and
    tinctures count as active (their "during Effect" mods, scaled by flask
    effect); switch that off under Options. If an item or keystone stops a
    damage type (Doryani's Prototype, Roiling Tempest...), the panel says so.
  - **Enemy**: hits are worked out against an enemy, by default a pinnacle
    boss like Path of Building's (50% elemental / 30% chaos resistance, level
    84, boss armour and evasion). Your curses (hexes up to your curse limit,
    one mark), exposure, "Enemies have" mods and "resistance equal to yours"
    change its resistances; penetration and "ignore resistance" apply to your
    hits, and armour reduces physical hits. Resistances are capped at 75% and
    floored at -200%. Options picks the enemy type.
  - **Minions**: minion skills are counted like Path of Building does (each
    skill's limit with your and its supports' mods), which feeds "per minion"
    mods; a Minions section shows each minion's count, life, ES and
    resistances. Golem buffs (and other buffs from minion skills) count for
    you. Spectres keep their monster from PoB codes, and the Skills dialog
    lets you pick one. "Minions summoned (override)" under Options uses your
    own number instead.
  - **Animate Guardian**: the Items dialog has Guardian slots (weapons,
    helmet, body, gloves, boots). Its gear counts for its own life and
    resistances, and every ally aura on it ("You and Allies within X metres
    gain...", "Allies within X metres have...") counts for you, scaled by
    your increased effect of buffs on you. PoB codes carry this gear both
    ways (an "Animate Guardian" item set). "Not counted"
    lists every such line. Mod parsing, item bases and gem data come from
    Path of Building Community's data (MIT), so they're as current as PoB's.
- **Drag** to pan, **mouse wheel** to zoom, **Ctrl+F** to search, **Ctrl+Z** to undo, **Ctrl+Y** to redo.
- The side panel's **Stat totals** adds up every allocated passive's bonuses
  (for example all the "% increased maximum Life" in one line), with keystones
  listed by name at the top. Click a total to ring every passive that gives
  it: solid rings with a glow on your path, dashed rings on the rest of the
  tree (click again to hide). Masteries and atlas choice notables on the path get
  a dropdown there to pick their effect, which then counts in the totals.
- The panel shows points used out of the total available (123 passive, 150 atlas)
  and adds up the stats of everything allocated.
- **Search** results get red circles. Close matches get amber circles: the
  words you typed appear in that order in one line, with other words in
  between allowed and word starts or plurals accepted, so "all resistances"
  also finds "all Elemental Resistances" and "crit multi" finds "Critical
  Strike Multiplier". Looser still, a node counts as close when every word
  you typed starts a word somewhere in it ("crit dama").
- Nodes are drawn with the in-game icons and frames (GGG's official sprite
  sheets from the tree exports).
- **Highlight groups** (atlas) lights up the mechanics you tick and dims the
  rest. With **Add highlighted groups to the selection** ticked, turning a
  group on adds every node in it as a target so the path is drawn; turning it
  off removes them. Generic nodes on the spokes between
  regions (map drop chance, pack size and so on) belong to no group.
- **After an import** the tree is first shown exactly as imported. The planner
  then looks for a cheaper way to link its notables, keystones, jewel sockets,
  masteries and dead ends. Cluster jewel nodes are always kept as they are. If
  it finds one, a banner says how many points it saves and offers to show it:
  red rings mark nodes it drops, green rings nodes it adds. Use the
  alternative, or go back to the import. While the import is kept as it is,
  clicking one of its nodes drops it from the tree.
- **Cluster jewels**: clicking one of the six outer cluster sockets asks what
  goes in it: a regular jewel, or a small, medium or large cluster jewel with
  its number of passives ("Adds N Passive Skills"), notables and jewel
  sockets. Pick its type (the enchant: Fire Damage, Minion Damage... every
  type the game has for that size) and tick its notables; the list shows the
  notables that type can roll, with their stats. The nodes are drawn where the
  game puts them, with their real names, stats and art (named notables take
  the slots the game gives them). Small jewels also offer the keystone
  uniques (Kitava's Teachings and the like). Without a type the nodes stay
  generic. PoB imports fill in type and notables from the jewel items. Click them to
  target them; the cheapest way round the ring is counted in the points.
  Clicking a socket inside a cluster asks again (medium, small or regular).
  Edit or remove jewels under "Cluster jewels" in the side panel. The overlay
  draws the cluster path too, and clicking those nodes in game ticks them off.
- **Wipe tree** empties the current tree (targets, an imported build, cluster
  jewels, avoided nodes, highlights) and keeps the class, ascendancy, items and
  skills. **Wipe tree + character** (passive tree only) also resets the class,
  ascendancy, Bloodline, items, skills, level and options. **Clear** next to
  Stat totals clears the targets and any imported build. Ctrl+Z undoes each.
- **Import file / Export build** load and save a `.json` file. **Copy PoB code**
  puts a Path of Building code on the clipboard (in PoB: Import/Export Build >
  Import from code). It holds the tree, ascendancy and Bloodline, mastery
  choices, your items, jewels, skills and level, and your cluster jewels,
  so cluster sizes and notables come back exactly. Jewels you set up by hand get
  stand-in enchants and notables with the same shape. PoB has no atlas tree, so
  on the atlas the button copies the official atlas link instead. Your current plan is also saved automatically.
- **Paste link / code** accepts:
  - Path of Building codes ("Generate" in PoB's Import/Export tab) and PoB share
    links: pobb.in, pastebin.com, poe.ninja/pob, pob.codes, rentry, poedb, maxroll.
    The planner loads the build's active passive tree with its ascendancy and
    Bloodline, plus the build's level, equipped items, jewels and skills (the
    active item set and skill set). PoB builds carry no atlas tree. Cluster jewels come in
    as real expansions (see Cluster jewels below), sized from the build's items. Share links
    download in the Windows app; in the browser version paste the code instead.
  - poe.ninja atlas tree links (`https://poe.ninja/poe1/atlas-trees/<league>/tree/<code>`)
  - official pathofexile.com passive and atlas tree links
  - poeplanner.com tree links
  - build codes copied from this app

  A tree link lists every allocated node. The planner keeps its notables,
  keystones, gateways, masteries and end points as targets and works out the
  route itself, then tells you if that route is cheaper than the link's.

## In-game overlay (desktop app)

The overlay has two parts, both see-through, always on top of the game, and
both let clicks pass through to the game. Pick either or both in the planner.

- **Path on the in-game tree:** draws your planned path over the game's own
  tree. Done steps are green, the next step glows gold with a pulsing ring on
  its target, later steps are orange, and every target has its step number.
- **Step list:** a small panel listing the steps in order: each step is the
  next target plus the points on the way to it.

### Lining the path up with the game

**Snap (Ctrl+Shift+S).** Open the tree in game
and press Ctrl+Shift+S. The app takes one screenshot of your main monitor,
finds where the tree is and how far it is zoomed, and puts the drawing on top.
The first snap searches every zoom level and takes several seconds. Later
snaps start from where the drawing already is and take well under a second.
If it can't find the tree it says so and leaves the drawing where it was.

The matcher compares the whole tree's shape (every line and every node
circle) with the screenshot, not a few landmarks, so it still works zoomed far
in where no keystone is on screen. It can fail at the empty outer edge of the
tree, or when a big window or tooltip covers most of it.

**Following your mouse** ("Follow my panning and zooming", on by default).
While the path overlay is shown, the app listens to your mouse, read-only:

- **Drag:** the drawing moves with the mouse, one to one, every frame.
- **Scroll:** each wheel step zooms the drawing by the same step the game uses,
  around the cursor. The app doesn't know that step at first: the first scroll
  is a guess (the drawing shows faded), and the check below measures it. After
  one or two scrolls the prediction is exact. It also learns the game's
  zoom limits.

**Check and correct after moving** (on by default). Once the mouse has been
still for about half a second, one quick screenshot checks the drawing near
where it already is and corrects any drift. It runs in the background and the
drawing never waits for it. The overlay blinks off for a split second while the
screenshot is taken.
Turn it off and the drawing runs on mouse maths alone.

The hook never sends, blocks or changes any input, and only listens while the
path overlay is visible. If you leave the overlay showing while you play,
left-drags in the game world will nudge the drawing (the next check puts it
back). Hide it with Ctrl+Shift+O when you're not on the tree.

If snapping misses on your setup, press **Save last screenshot** in the
planner. It saves the screenshot the app used, plus a short log
(path-of-planning-snap-*.png and .txt), to your desktop so you can share them.

While lining up by hand: hold Shift for fine control (Alt for very fine) when
scrolling or dragging; the arrow keys nudge by 1 px (Shift ¼ px, Alt 0.1 px),
and + / − zoom in tiny steps.

**Fully zoomed out.** Snapping doesn't work reliably there, because everything
is tiny. Line it up by hand with Ctrl+Shift+A instead.

**Leave the overlay out of screenshots** (Windows 10 version 2004 or newer, on
by default): the overlay is invisible to screen captures, so snapping never
sees the app's own lines and nothing blinks. Turn it off only if the overlay
doesn't show up at all.

**By hand (Ctrl+Shift+A)**, if the snap can't find the tree:

1. Open the passive (or atlas) tree in game.
2. Press **Ctrl+Shift+A**. The whole
   tree appears faintly in blue on top of the game.
3. **Drag** to move it and **scroll** to zoom it until the blue nodes sit on the
   game's nodes. **Shift+scroll** zooms finely, the **arrow keys** nudge by a pixel.
   Matching two nodes far apart (your start and a far keystone) is quickest.
4. Press **Enter** or **Ctrl+Shift+A** again to lock it. Clicks go to the game again.

The lineup is saved for each tree.

- Run Path of Exile in **Windowed Fullscreen** (or Windowed). True fullscreen
  hides every other window, so no overlay can show there.
- **Ctrl+Shift+O** anywhere shows or hides the overlay.
- **Clicking any node on the path** in game marks it allocated (a plain click,
  not a drag): the line turns green up to it and the points count goes up.
  Clicking a step's numbered target ticks the whole step off. This needs the path lined up with the game; turn it off with
  "Tick steps off when I click their node" in the planner.
- **Ctrl+Shift+N** marks the next step done, **Ctrl+Shift+B** undoes the last one.
- **Ctrl+Shift+T** switches between the passive and atlas plan.
- **Hotkey settings** in the planner lets you change any of these keys. The
  overlay's step list and the planner always show the current keys.
- **Ctrl+Shift+S** snaps the path drawing onto the game from a screenshot.
- **Ctrl+Shift+A** lines up the path drawing by hand (see above).
- **Ctrl+Shift+M** toggles move mode for the step list: drag the title bar,
  resize from the edges, or click steps to tick them. Press it again to lock it.
- **Reset progress** in the planner clears the ticks for the open tree.

It only shows your plan, listens for its own hotkeys and (while following)
watches your mouse. It doesn't read the game's memory or files and never sends
or changes input to the game. Progress and the
overlay's position are saved between runs. The planner window has to stay open
(it can be minimised) for the overlay to work.

## How the pathing works

Connecting a set of nodes from your start with the fewest points is the
Steiner tree problem. The planner:

- solves it **exactly** (Dreyfus-Wagner) when you have up to 10 targets, and
  says "Proven minimum";
- for more targets, builds a tree greedily from every target, improves it with
  key-path exchange, then re-solves small regions of the tree exactly. In tests
  against the exact solver it matched the true minimum in 74 of 75 random
  cases (the other was 1 point over).

Rules it follows: you can't path through another class's start, masteries can
only be taken next to an allocated node of their cluster (never pathed
through), and an allocated atlas gateway lets you take nodes next to its
partner gateway.

Ascendancy trees aren't part of this search: each is a tree of its own, so
the planner takes the path from the ascendancy's start to every node you
pick.

## Path of Exile 2

The **PoE 1 / PoE 2** switch at the top of the panel changes game; each game
keeps its own builds and reopens the tree you had open. PoE2 has the passive
tree and the atlas tree:

- Class and ascendancy pickers. Classes that share a start (Witch and
  Sorceress...) share it on the tree; classes the data lists without
  ascendancies aren't offered yet. 1.0 adds the Duelist (Master at Arms,
  Knight) and Shadow (Assassin, Infiltrator); their third ascendancies have
  no name or data in GGG's export yet, so they aren't shown.
- Every ascendancy is shown at once, as in Path of Building, with its art
  from GGG's export (packed by `scripts/pack-asc-art.py`, needs Python +
  Pillow); only the chosen one can be allocated. 1.0's
  "choose one" ascendancy notables (Lead the Crusade, Implanted Gems...) open
  a box with their options, like masteries. Options that grant a skill show
  what it does (tags, cost, description and each part's stats, from GGG's
  data). Lessons in War's warband passives appear once a warband is picked
  (its "Warband:" placeholders stand in until then), and passives that need
  others (Master of the Arena, Aspect of the Sisters...) bring them onto the
  path.
- **Weapon sets**: choose what clicks add to (both sets, set I or set II).
  The path that only leads to one set's targets is paid from that set's
  points (24 each); click a target in another mode to move it.
- **Attribute passives**: pick Strength, Dexterity or Intelligence for all of
  them, or hover one and press S, D or I.
- Passives that change per class, the Oracle's hidden passives (only with
  the Oracle, and they need its unlocking node) and ascendancy nodes that
  grant passive points are all counted.
- Copy build code copies this planner's own code. Path of Building 2 codes,
  items, gems and calcs wait for PoE2 1.0's data.
- **Atlas tree** (1.0): the core tree (75 points to fill) with the league
  trees round it (Abyss, Breach, Delirium, Expedition, Incursion, Ritual),
  laid out as in game. Each league tree starts from its own start, so paths
  never spend core points on it; the panel shows core points out of 75 and
  each league tree's points apart (those come from its pinnacle bosses).
  Unique map rewards (Greater Gifts...) cost nothing. Highlight groups works
  as on the PoE1 atlas. The "choose a bonus" keystones (Desert Mastery...)
  show their text but not their options: the game data doesn't list them.
  Node art: icons the PoE2 atlas shares with the PoE1 atlas use GGG's PoE1
  sheets; the rest show a PoE1 icon of the same mechanic.

## Tree data

Data comes from Grinding Gear Games' official exports:

- Passive tree: `grindinggear/skilltree-export`, tag 3.30.0 (labelled "3.30.0 preview", 2026-11-12)
- Atlas tree: `grindinggear/atlastree-export`, commit "3.30.0c" (2026-11-19)
- PoE2 passive tree: `grindinggear/poe2-skilltree-export`, tag 1.0.0
  ("1.0.0 preview", 2026-12-11), with its sprite sheets (`src/games/poe2/assets/poe2-*.webp`). For a new
  PoE2 patch: `git clone --depth 1 https://github.com/grindinggear/poe2-skilltree-export /tmp/poe2x`
  then `npm run data:poe2 -- /tmp/poe2x <version> [RePoE PoE2 checkout]`. With
  the RePoE checkout (see below), links the game has removed since GGG's
  export are dropped: as of game 1.0.0.5.3 (Dec 18) that is one link between
  two Two Handed Damage passives. Passive stats in the game files still match
  GGG's export.
- PoE2 atlas tree: GGG publishes no PoE2 atlas export, so it comes from
  RePoE's PoE2 game-data export (`repoe-fork/poe2`, MIT,
  `data/passive_skill_trees/Atlas.json`, game version 1.0.0.5.3, 2026-12-18: has 1.0.0c's Desert Adept rework).
  To refresh: `git clone --depth 1 --filter=blob:none --sparse https://github.com/repoe-fork/poe2 /tmp/repoe2`,
  `git -C /tmp/repoe2 sparse-checkout set data/passive_skill_trees`, then
  `npm run data:poe2atlas -- /tmp/repoe2` (packs its icons with Python + Pillow).

## Code layout

- `src/core/`: shared by every game: the app (`app.js`: rendering, pathing,
  search, stat totals, side panel, mastery box, imports and build files),
  the graph and Steiner solver (`graph.js`, `solver.js`, `worker.js`), the
  in-game overlay and its matcher, and `games.js`, which lists the games,
  their trees and simple per-tree facts.
- `src/games/poe1/`: Path of Exile 1: its tree data and sprite sheets
  (`data/`, `assets/`), sprite frames (`rules.js`), cluster jewels
  (`clusters.js` layout, `clusters-ui.js`), the jewel box and radius rings
  (`jewels-ui.js`), the timeless jewel finder (`timeless.js`,
  `timeless-ui.js`), items and calcs (`calc.js`, `buildpanel.js`,
  `build.js`), the atlas (`atlas.js`, using the shared league-mechanic
  groups in `src/core/atlas-groups.js`) and tree links /
  PoB codes (`treelink.js`).
- `src/games/poe2/`: Path of Exile 2: its data and sprites, and `rules.js`
  (weapon sets, attribute passives, class overrides, the Oracle's hidden
  passives, granted points) and `atlas.js` (atlas art, core and league tree
  points).

Each game module registers with `Games.define(game, (core, shared) => hooks,
{ kinds })`. The core calls its hooks (`nodeParts`, `beforeSolve`,
`extraTargets`, `drawOver`, `hitAt`, `tooltipSocket`, `panel`...) only
while one of its trees is open, so a new game is a data file, an entry in
`src/core/games.js` and a module with the hooks it needs.

Items and calculations use Path of Building Community's data (MIT licence;
game data (c) Grinding Gear Games): item bases, gems and their per-level
stats, the stat-to-modifier map, and ModCache.lua, PoB's parsed form of
every mod line it knows. Lines that differ only in their numbers share a
template, so any roll of a known line is understood. To update, check out
PathOfBuildingCommunity/PathOfBuilding and run
`npm run gamedata -- <path to PathOfBuilding/src>`. The Lua files are read
as data (`scripts/luadata.js`), never run.

The unique list (`src/games/poe1/data/uniques.js`) comes from PoB's `Data/Uniques/*.lua`
(same licence); refresh it with `npm run uniques -- <path to PathOfBuilding/src>`.
Watcher's Eye and other generated uniques aren't in it yet. Wickerman parts
come from PoB's `Data/Viscera.lua`; pass a RePoE data folder as a second
argument to add their minimum item levels (RePoE `mods.json`).

Item pictures in the Items dialog are Grinding Gear Games' own art, loaded
from their CDN (`web.poecdn.com/image/Art/2DItems/...`) when the dialog
opens; if a picture can't load, the slot shows the item's name instead. The
name-to-art-path table (`src/games/poe1/data/item-art.js`) comes from RePoE
(https://github.com/repoe-fork/repoe, MIT licence, Copyright (c) 2016
brather1ng), export 3.30.0.6. To update, check out
repoe-fork/repoe-fork.github.io and run
`npm run itemart -- <path to its data folder>`.

To update for a new patch, put the new `data.json` files in `raw/` and the
sprite sheets in `raw/assets/` (then run `python3 scripts/convert-assets.py`) (adjust the
file names in `scripts/build-data.js`) and run `npm run data`.

## Building from source

Needs Node.js 20+.

```
npm install
npm start              # run in a window
npm test               # solver checks
npm run package:win    # builds dist/Path of Planning-win32-x64/
```

Packaging for Windows works from Windows, macOS or Linux.

## Building from source

```
npm install
npm test
npm start                 # run the app
npm run package:win       # Windows build in dist/
node scripts/build-html.js  # single-file HTML version in dist/
```
