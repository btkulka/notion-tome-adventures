// Builds the model library's job list, and later its index.
//   node scripts/library/jobs.mjs          write %TEMP%/tome-library/jobs.json + entries.json for normalize.py
//   node scripts/library/jobs.mjs --index  merge the normalised models' sizes into public/models/library/index.json
//
// Sources: the Sketchfab downloads (D:/source/games/dnd/{monster,adventurer}-library, prop-library/sketchfab)
// and the CC0 KayKit packs (prop-library/kaykit). Each source's own manifest keeps the credits.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = "D:/source/games/dnd";
const WORK = path.join(os.tmpdir(), "tome-library");
const OUT = new URL("../../public/models/library/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));

// Picks that look right by name but are not the creature (found by reading the library).
const REJECT = /mercedes|toyota|cannon|lair|dragon head design|gladiator.s sword|awakened tree$|merrow street|morgan piercer|lever action rifle|chainsaw|pit viper/i;
const CELLS = { tiny: 1, small: 1, medium: 1, large: 2, huge: 3, gargantuan: 4 };

// Longest side in feet for props found on Sketchfab (5 ft = one cell).
const FEET = {
  altar: 5, sarcophagus: 7, coffin: 7, cauldron: 3, throne: 5, "weapon rack": 5, cage: 5, well: 5, fountain: 8, campfire: 3,
  tent: 10, wagon: 14, cart: 7, statue: 8, brazier: 3, portcullis: 10, "spike trap": 5, stalagmite: 6, "crystal cluster": 4,
  "wooden bridge": 20, "rope bridge": 25, ladder: 10, gravestone: 4, tombstone: 4, cobweb: 5, "bone pile": 4, portal: 10, anvil: 3,
  forge: 6, bookshelf: 7, lever: 3, "treasure pile": 4, "mine cart": 5, pit: 5, trapdoor: 4, "dungeon door": 7, "iron door": 7,
  chandelier: 5, fireplace: 6, "bar counter": 10, "tavern sign": 4, "market stall": 8, haystack: 6, fence: 10, gate: 10, signpost: 5,
  "lamp post": 10, pedestal: 4, obelisk: 12, gargoyle: 5, cocoon: 6, "mushroom cluster": 4, "glowing mushrooms": 4, "stone circle": 20,
  "ritual circle": 10, "summoning circle": 10, "alchemy table": 6, "potion shelf": 5, "library desk": 5, pillory: 6, gallows: 12,
  guillotine: 10, "torture rack": 7, "prison cell": 10, chains: 5, "skeleton remains": 6, barricade: 8, "spiked barricade": 8,
  "wooden stairs": 10, "spiral staircase": 12, tower: 30, watchtower: 25, house: 25, tavern: 40, shop: 20, "castle wall": 20, boat: 15,
  ship: 40, dock: 20, raft: 8, lantern: 2, "statue of a knight": 8, "stone golem statue": 10, "dragon statue": 12, idol: 5, totem: 10,
  "banner stand": 8, "tent camp": 15, bedroll: 6, "log pile": 5, stump: 3, "fallen tree": 20, "cave entrance": 20, stalactite: 6,
  lava: 10, "ice crystal": 5, snowman: 5, "ruined wall": 10, "broken pillar": 8, arch: 12, "crypt entrance": 10, mausoleum: 15,
  "druid stones": 12, "witch hut": 15, windmill: 30, scarecrow: 6,
};

const entries = []; // what the app reads: everything except the measured size/bytes
const jobs = []; // what normalize.py reads

function add(entry, job) {
  if (entries.some((e) => e.id === entry.id)) return;
  entries.push(entry);
  jobs.push({ id: entry.id, ...job });
}

// --- creatures: monsters and adventurers from Sketchfab
const sizes = {};
for (const r of read(path.join(os.tmpdir(), "minis/monsters-raw.json"))[0].results) sizes[r.id] = (r.size ?? "Medium").toLowerCase();

for (const [kind, lib] of [["monster", "monster-library"], ["adventurer", "adventurer-library"]]) {
  const manifestFile = path.join(ROOT, lib, "manifest.json");
  if (!fs.existsSync(manifestFile)) continue;
  for (const [uid, m] of Object.entries(read(manifestFile))) {
    if (REJECT.test(m.name)) continue;
    const src = path.join(ROOT, lib, m.folder);
    add(
      {
        id: `${kind[0]}-${slug(m.name).slice(0, 36)}-${uid.slice(0, 6)}`, kind, name: m.name,
        // monster ids (Tome's bestiary rows) or adventurer terms (a class or race)
        for: m.monsters.map((x) => (kind === "monster" ? x.id : x.name)),
        fit: m.monsters.map((x) => x.confidence),
        credit: { author: m.author, license: m.license, url: m.url },
      },
      { src, mode: "creature", budget: 8000 },
    );
  }
}

// --- props from Sketchfab
const propManifest = path.join(ROOT, "prop-library/sketchfab/manifest.json");
if (fs.existsSync(propManifest)) {
  for (const [uid, m] of Object.entries(read(propManifest))) {
    const term = m.monsters[0].name;
    if (REJECT.test(m.name)) continue;
    add(
      {
        id: `p-${slug(m.name).slice(0, 36)}-${uid.slice(0, 6)}`, kind: "prop", name: term, group: "found", title: m.name,
        credit: { author: m.author, license: m.license, url: m.url },
      },
      { src: path.join(ROOT, "prop-library/sketchfab", m.folder), mode: "prop", feet: FEET[term] ?? 5, budget: 6000 },
    );
  }
}

// --- KayKit (CC0): props, plus the five adventurers and the skeletons as creatures
const KAY = path.join(ROOT, "prop-library/kaykit");
const KAY_CREDIT = { author: "Kay Lousberg (KayKit)", license: "CC0", url: "https://kaylousberg.com" };
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const PACKS = {
  "KayKit-Dungeon-Remastered-1.0": { tag: "dungeon", scale: 0.75 },
  "KayKit-Halloween-Bits-1.0": { tag: "graveyard", scale: 0.66 },
  "KayKit-Furniture-Bits-1.0": { tag: "furniture", scale: 0.66 },
  "KayKit-Restaurant-Bits-1.0": { tag: "tavern", scale: 0.66 },
};
for (const [dir, pack] of Object.entries(PACKS)) {
  const files = walk(path.join(KAY, dir)).filter((f) => /\/Assets\/gltf\/[^/]+\.(gltf\.glb|glb|gltf)$/.test(f.replace(/\\/g, "/")));
  const stems = new Map();
  for (const f of files) {
    const stem = path.basename(f).replace(/\.(gltf\.glb|glb|gltf)$/, "");
    if (!stems.has(stem) || /glb$/.test(f)) stems.set(stem, f); // a .glb wins over a .gltf with side files
  }
  for (const [stem, f] of stems) {
    add(
      { id: `k-${pack.tag}-${slug(stem)}`, kind: "prop", name: stem.replace(/_/g, " "), group: pack.tag, credit: KAY_CREDIT },
      { src: f, mode: "prop", scale: pack.scale, budget: 6000 },
    );
  }
}
// --- Kenney (CC0): the town kit's building pieces (walls, doors, windows, floorboards, roofs) and
// the furniture kit's homely pieces (none of its modern appliances).
const KEN = path.join(ROOT, "prop-library/kenney");
const KEN_CREDIT = { author: "Kenney (kenney.nl)", license: "CC0", url: "https://kenney.nl" };
const BUILDING = /^(wall|planks|roof|stairs|chimney|pillar|overhang|balcony|poles)/;
const townDir = path.join(KEN, "fantasy-town-kit/Models/GLB format");
if (fs.existsSync(townDir)) for (const f of fs.readdirSync(townDir).filter((f) => f.endsWith(".glb"))) {
  const stem = f.replace(/.glb$/, "");
  const building = BUILDING.test(stem);
  add(
    { id: `k-${building ? "build" : "town"}-${slug(stem)}`, kind: "prop", name: stem.replace(/-/g, " "), group: building ? "building" : "town", credit: KEN_CREDIT },
    { src: path.join(townDir, f), mode: building ? "tile" : "prop", scale: 1, budget: 6000 },
  );
}
const HOMELY = /^(bed|bench|bookcase|books|cabinetBed|chair$|chairCushion|chairRounded|coatRack|desk|kitchenBar|kitchenCabinet|kitchenSink|pillow|plantSmall|pottedPlant|rug|sideTable|stoolBar|table(?!Glass|CoffeeGlass)|cardboardBox)/;
const homeDir = path.join(KEN, "furniture-kit/Models/GLTF format");
if (fs.existsSync(homeDir)) for (const f of fs.readdirSync(homeDir).filter((f) => /.(glb|gltf)$/.test(f))) {
  const stem = f.replace(/.(glb|gltf)$/, "");
  if (!HOMELY.test(stem)) continue;
  const name = stem.replace(/([a-z])([A-Z0-9])/g, "$1 $2").toLowerCase();
  add({ id: `k-home-${slug(stem)}`, kind: "prop", name, group: "home", credit: KEN_CREDIT }, { src: path.join(homeDir, f), mode: "prop", scale: 0.66, budget: 6000 });
}

for (const f of walk(path.join(KAY, "KayKit-Character-Pack-Adventures-1.0")).filter((f) => /\/Characters\/gltf\/[^/]+\.glb$/.test(f.replace(/\\/g, "/")))) {
  const stem = path.basename(f, ".glb");
  add({ id: `a-kaykit-${slug(stem)}`, kind: "adventurer", name: stem.replace(/_/g, " "), for: [stem.toLowerCase().replace(/_.*/, "")], fit: ["exact"], credit: KAY_CREDIT }, { src: f, mode: "creature", budget: 8000 });
}
for (const f of walk(path.join(KAY, "KayKit-Character-Pack-Skeletons-1.0")).filter((f) => /\/characters\/gltf\/[^/]+\.glb$/i.test(f.replace(/\\/g, "/")))) {
  const stem = path.basename(f, ".glb");
  add({ id: `m-kaykit-${slug(stem)}`, kind: "monster", name: stem.replace(/_/g, " "), for: [], fit: [], credit: KAY_CREDIT }, { src: f, mode: "creature", budget: 8000 });
}

// What the scene dresser needs to know about a prop (render/library.ts, dress/): what it is, whether
// it belongs outdoors or in, whether it blocks a square and what cover it gives.
// term -> category (cat), where it belongs (in = indoor, out = outdoor, any), solid
const CAT = {
  structure: ["altar", "sarcophagus", "well", "fountain", "portcullis", "gate", "forge", "bar counter|in", "market stall", "pedestal", "obelisk", "stone circle", "mausoleum", "crypt entrance", "tower", "watchtower", "house", "tavern", "shop", "castle wall", "ruined wall", "broken pillar", "arch", "windmill", "fireplace|in", "anvil"],
  camp: ["campfire", "tent", "tent camp", "bedroll", "wagon", "cart", "mine cart", "log pile", "haystack", "boat", "raft", "dock", "barricade", "spiked barricade", "signpost", "fence", "lamp post", "tavern sign", "banner stand", "brazier", "lantern", "scarecrow"],
  furniture: ["throne|in", "bookshelf|in", "library desk|in", "alchemy table|in", "potion shelf|in", "chandelier|in", "weapon rack|in", "cage", "prison cell|in", "pillory", "gallows", "guillotine", "torture rack|in", "ladder"],
  hazard: ["spike trap", "pit", "trapdoor|in", "lava", "cobweb", "cocoon", "chains"],
  nature: ["stalagmite", "stalactite", "crystal cluster", "ice crystal", "mushroom cluster", "glowing mushrooms", "fallen tree", "stump", "cave entrance", "druid stones", "snowman"],
  remains: ["bone pile", "skeleton remains", "gravestone", "tombstone", "treasure pile", "cauldron", "portal", "ritual circle", "summoning circle", "idol", "totem", "statue", "gargoyle", "dragon statue", "stone golem statue", "statue of a knight"],
};
const SOLID = new Set(["structure"]);
const FOUND = new Map();
for (const [cat, list] of Object.entries(CAT)) for (const item of list) {
  const [term, where] = item.split("|");
  FOUND.set(term, { cat, where: where ?? "any" });
}
function propMeta(e, size) {
  const [w, h, d] = size;
  let cat = "decor", where = e.group === "dungeon" || e.group === "tavern" || e.group === "furniture" || e.group === "home" ? "in" : e.group === "building" ? "any" : e.group === "graveyard" ? "out" : "any";
  if (e.group === "found") {
    const t = FOUND.get(e.name);
    if (t) { cat = t.cat; where = t.where; }
  } else {
    const n = e.name.toLowerCase();
    if (/wall|floor|stairs|door|pillar|column|barrier|rubble|arch|fence|gate/.test(n)) cat = "structure";
    else if (/barrel|box|crate|chest|trunk|keg|coffin/.test(n)) cat = "container";
    else if (/torch|candle|lantern|lamp/.test(n)) cat = "light";
    else if (/table|chair|bed|shelf|stool|bench|couch|armchair|cabinet|desk/.test(n)) cat = "furniture";
    else if (/bone|skull|grave|tomb|rip|cross/.test(n)) cat = "remains";
    else if (/tree|bush|pumpkin|plant|rock|mushroom/.test(n)) cat = "nature";
    else if (/pit|spike|trap|web/.test(n)) cat = "hazard";
  }
  // Building pieces: what part of a building each is and what it's made of, for the builder (dress/build.ts).
  let part, material;
  if (e.group === "building") {
    const n = e.name;
    cat = "structure";
    material = /wood|planks/.test(n) ? "wood" : "stone";
    part = /^planks/.test(n) ? "floor" : /^roof/.test(n) ? "roof" : /^stairs/.test(n) ? "stairs" : / door$/.test(n) ? "door" : /doorway/.test(n) ? "doorway" : /window/.test(n) ? "window" : /corner/.test(n) ? "corner" : /^wall/.test(n) ? "wall" : "trim";
  }
  const solid = !part && (SOLID.has(cat) || (cat === "container" && Math.max(w, d) >= 0.6) || (cat === "furniture" && /table|shelf|bed|desk|cabinet/.test(e.name.toLowerCase())));
  const cover = solid ? (h >= 1.3 ? "full" : "half") : "none";
  return { cat, where, solid, cover, ...(part ? { part, material } : {}), footprint: [Math.max(1, Math.ceil(w - 0.15)), Math.max(1, Math.ceil(d - 0.15))] };
}

if (process.argv.includes("--index")) {
  const out = [];
  let bytes = 0;
  for (const e of entries) {
    const metaFile = path.join(OUT, e.id + ".json");
    if (!fs.existsSync(metaFile)) continue;
    const m = read(metaFile);
    bytes += m.bytes;
    out.push({ ...e, ...(e.kind === "prop" ? propMeta(e, m.size) : {}), file: `${e.id}.glb`, size: m.size, tris: m.tris, bytes: m.bytes });
  }
  fs.writeFileSync(path.join(OUT, "index.json"), JSON.stringify({ cellsPerFoot: 0.2, models: out }));
  console.log(`index: ${out.length}/${entries.length} models, ${(bytes / 1e6).toFixed(0)} MB`);
} else {
  fs.mkdirSync(WORK, { recursive: true });
  fs.writeFileSync(path.join(WORK, "jobs.json"), JSON.stringify(jobs, null, 1));
  fs.writeFileSync(path.join(WORK, "entries.json"), JSON.stringify(entries));
  const by = (k) => entries.filter((e) => e.kind === k).length;
  console.log(`${jobs.length} jobs (${by("monster")} monsters, ${by("adventurer")} adventurers, ${by("prop")} props) -> ${path.join(WORK, "jobs.json")}`);
}
