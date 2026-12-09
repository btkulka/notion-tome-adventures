// Finds free, downloadable Sketchfab models for a list of terms (adventurer classes, props…).
//   node scripts/sketchfab/search.mjs <terms.json> <out.json> [--maxfaces 100000]
// terms.json: [{ "name": "Wizard", "queries": ["wizard dnd", "wizard"], "must": ["wizard"] }]
//   name    what it's for; queries tried in order until one yields a good hit;
//   must    words every accepted model's name has to contain (default: the name's words).
// Output matches monsters' docs/minis/*.json: { monster, matches[{name,url,author,license,faces,likes,confidence}] }.
import fs from "node:fs";

const [, , termsFile, outFile, ...rest] = process.argv;
const maxFaces = Number(rest[rest.indexOf("--maxfaces") + 1]) || 100000;
const terms = JSON.parse(fs.readFileSync(termsFile, "utf8"));

const FREE = /^(CC0|CC Attribution|CC Attribution-ShareAlike|CC Attribution-NonCommercial|CC Attribution-NonCommercial-ShareAlike|Public Domain)/i;
const BAD = /\b(lantern|gears?|fruit|pokemon|minecraft|skin|logo|icon|wallpaper|keychain|printable|stl|fortnite|roblox|sticker|emoji|nft|vrchat|avatar)\b/i;
const clean = (t) => t.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function search(q) {
  const url = `https://api.sketchfab.com/v3/search?type=models&q=${encodeURIComponent(q)}&downloadable=true&count=24`;
  for (let a = 0; a < 4; a++) {
    const res = await fetch(url);
    if (res.status === 429) { await sleep(5000 * (a + 1)); continue; }
    return res.ok ? (await res.json()).results || [] : [];
  }
  return [];
}

const out = [];
for (const t of terms) {
  const must = (t.must || clean(t.name).split(" ")).map((w) => w.toLowerCase());
  const seen = new Map();
  for (const q of t.queries || [t.name]) {
    for (const r of await search(q)) {
      const n = clean(r.name);
      if (!FREE.test(r.license?.label || "") || BAD.test(r.name) || r.faceCount > maxFaces) continue;
      if (!must.every((w) => n.includes(w))) continue;
      if (seen.has(r.viewerUrl)) continue;
      const exact = n === clean(t.name);
      seen.set(r.viewerUrl, {
        name: r.name, url: r.viewerUrl, author: r.user?.username, license: r.license.label,
        faces: r.faceCount, likes: r.likeCount || 0, confidence: exact ? "exact" : "close",
        // CC0 and light models first, then popular ones
        rank: (/cc0|public domain/i.test(r.license.label) ? 10 : 0) + (exact ? 8 : 0)
          + (r.faceCount < 30000 ? 4 : 0) + Math.min(6, Math.log10(r.likeCount + 1) * 3),
      });
    }
    await sleep(250);
    if (seen.size >= 3) break;
  }
  const matches = [...seen.values()].sort((a, b) => b.rank - a.rank).slice(0, 3);
  out.push({ id: t.name, monster: t.name, group: t.group, matches });
}
fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
console.log(`${out.filter((o) => o.matches.length).length}/${out.length} terms have a model`);
