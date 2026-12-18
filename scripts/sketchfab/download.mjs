// Downloads the free Sketchfab models linked in docs/minis/monster-model-links.json
// into the monster library (outside the repo), one folder per model, with a manifest
// that keeps each model's license and author for credits.
//
//   node scripts/sketchfab/download.mjs --dry            list what would be fetched
//   node scripts/sketchfab/download.mjs --limit 5        fetch the first five
//   node scripts/sketchfab/download.mjs                  fetch everything not already there
//   --links <file> --out <folder>                        another list (adventurer-/prop-model-links.json) into its own library
//
// Picks the top candidate per monster (all confidence tiers; --tiers exact,close to narrow).
// The token is Benhäus's credential sketchfab/tome (SKETCHFAB_API_TOKEN as the fallback).
// Resumable: a model with a folder and a manifest entry is skipped.
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const dry = flag("dry");
const limit = Number(opt("limit", Infinity));
const tiers = new Set(opt("tiers", "exact,close,loose").split(","));
const LIB = opt("out", "D:/source/games/dnd/monster-library");
const LINKS = opt("links") ?? new URL("../../docs/minis/monster-model-links.json", import.meta.url);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uidOf = (url) => url.match(/([0-9a-f]{32})\/?$/)?.[1];
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const links = JSON.parse(fs.readFileSync(LINKS, "utf8"));
const picks = new Map(); // uid -> { model, monsters[] }
for (const x of links) {
  const m = x.matches[0];
  if (!m || !tiers.has(m.confidence)) continue;
  const uid = uidOf(m.url);
  if (!uid) continue;
  if (!picks.has(uid)) picks.set(uid, { uid, model: m, monsters: [] });
  picks.get(uid).monsters.push({ id: x.id, name: x.monster, confidence: m.confidence });
}
const todo = [...picks.values()];
const manifestFile = path.join(LIB, "manifest.json");
const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : {};

console.log(`${links.length} monsters -> ${todo.length} unique models (${todo.filter((p) => manifest[p.uid]).length} already downloaded)`);
if (dry) {
  const heavy = todo.filter((p) => p.model.faces > 150000).length;
  console.log(`${heavy} are over 150k tris`);
  for (const p of todo.slice(0, 15)) console.log(`  ${p.uid.slice(0, 8)} ${p.model.name} (${p.model.faces} tris, ${p.model.license}) <- ${p.monsters.map((m) => m.name).join(", ")}`);
  process.exit(0);
}

let token = process.env.SKETCHFAB_API_TOKEN;
try {
  const { loadCredential } = await import(pathToFileURL("D:/source/packages/benhaus-client/dist/esm/index.js").href);
  const c = await loadCredential("sketchfab/tome", { app: "dnd", env: { apiToken: "SKETCHFAB_API_TOKEN" }, required: ["apiToken"] });
  if (c) token = c.fields.apiToken;
} catch { /* fall back to the environment */ }
if (!token) throw new Error("No Sketchfab token: set the sketchfab/tome credential in Benhäus.");
const auth = { Authorization: `Token ${token}` };

const me = await fetch("https://api.sketchfab.com/v3/me", { headers: auth });
if (!me.ok) throw new Error(`Sketchfab refused the token (${me.status})`);
console.log(`Signed in to Sketchfab as ${(await me.json()).username}`);

fs.mkdirSync(LIB, { recursive: true });
let done = 0, failed = 0;
for (const p of todo) {
  if (done >= limit) break;
  if (manifest[p.uid]) continue;
  const dir = path.join(LIB, `${slug(p.model.name).slice(0, 40)}-${p.uid.slice(0, 8)}`);
  try {
    let r;
    for (let a = 0; a < 4; a++) {
      r = await fetch(`https://api.sketchfab.com/v3/models/${p.uid}/download`, { headers: auth });
      if (r.status !== 429) break;
      await sleep(8000 * (a + 1));
    }
    if (!r.ok) throw new Error(`download link ${r.status}`);
    const links2 = await r.json();
    const pick = links2.glb || links2.gltf; // glb when offered, else the glTF zip
    if (!pick?.url) throw new Error("no glb/gltf offered");
    const file = await fetch(pick.url);
    if (!file.ok) throw new Error(`file ${file.status}`);
    fs.mkdirSync(dir, { recursive: true });
    const isGlb = !!links2.glb;
    const target = path.join(dir, isGlb ? "model.glb" : "model.zip");
    fs.writeFileSync(target, Buffer.from(await file.arrayBuffer()));
    if (!isGlb) {
      // tar ships with Windows 10+ and reads zips
      execFileSync("tar", ["-xf", target, "-C", dir]);
      fs.rmSync(target);
    }
    manifest[p.uid] = {
      name: p.model.name, author: p.model.author, license: p.model.license, url: p.model.url,
      faces: p.model.faces, folder: path.basename(dir), format: isGlb ? "glb" : "gltf", monsters: p.monsters,
    };
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 1));
    done++;
    console.log(`[${done}] ${p.model.name} (${(fs.statSync(isGlb ? target : dir).size / 1e6 || 0).toFixed(1)} MB)`);
  } catch (e) {
    failed++;
    console.error(`FAILED ${p.model.name} ${p.uid}: ${e.message}`);
  }
  await sleep(600);
}
console.log(`done: ${done} downloaded, ${failed} failed, ${Object.keys(manifest).length} in the library`);
