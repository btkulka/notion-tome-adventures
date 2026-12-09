/**
 * The scene dresser on Ben's own PC, through his Claude Code subscription: Tome's dev server
 * (scripts/dress/vite-plugin.ts) runs this in Node. Each scene is one headless `claude -p --model sonnet`
 * run whose only tools are the scene's dresser tools (tools.ts), served to it as an MCP server over
 * HTTP from the same dev server, so every tool call lands on the live board. No API key: the CLI
 * signs in with the subscription, and ANTHROPIC_API_KEY is kept out of its environment so it can't
 * switch to paying by the token.
 *
 * Node only (child_process, fs). Never imported by the app.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tacticalOf } from '../battle/tactical';
import type { LibraryModel } from '../render/library';
import { decodeTerrain } from '../terrain/codec';
import type { BattleZones, PropObject, StoredTerrain, TokenObject } from '../types';
import { SYSTEM } from './brief';
import { dressMap } from './dress';
import { TOOL_DEFS, type SceneTools } from './tools';
import type { Dressing, Example, Scene } from './types';

/** What the browser sends: the map as stored, so typed arrays travel as base64. */
export interface LocalDressRequest {
  mapId: string;
  width: number;
  height: number;
  terrain: StoredTerrain;
  zones: BattleZones;
  biome: number;
  layout: string;
  density: number;
  seed: number;
  props: PropObject[];
  tokens: TokenObject[];
  /** A request in the DM's words, instead of the scene walk. */
  request?: string;
  /** Well-rated scenes from earlier dressings, for the brief. */
  examples?: Example[];
}

const SCENE_TIMEOUT_MS = 240_000; // Sonnet lays a scene out better than Haiku did, but takes longer
const MAX_TURNS = 16;

/** Scenes being dressed right now, by run id, for the MCP endpoint to find their tools. */
const runs = new Map<string, SceneTools>();

/** The Claude Code executable behind the npm shim, run directly so the MCP config needs no shell quoting. */
function claudeExe(): string {
  if (process.env.CLAUDE_EXE) return process.env.CLAUDE_EXE;
  const shimDirs = (process.env.PATH ?? '').split(path.delimiter);
  for (const dir of shimDirs) {
    const exe = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude');
    if (fs.existsSync(exe)) return exe;
  }
  return process.platform === 'win32' ? 'claude.exe' : 'claude';
}

/** Runs one scene through Claude Code; resolves when it finishes, rejects with what went wrong. */
function runSceneWithClaude(origin: string) {
  return (tools: SceneTools, opening: string) =>
    new Promise<void>((resolve, reject) => {
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      runs.set(id, tools);
      const mcp = { mcpServers: { dress: { type: 'http', url: `${origin}/local-dress/mcp/${id}` } } };
      const cwd = path.join(os.tmpdir(), 'tome-dress');
      fs.mkdirSync(cwd, { recursive: true });
      const env = { ...process.env };
      delete env.ANTHROPIC_API_KEY; // the subscription, never the API
      const child = spawn(
        claudeExe(),
        [
          '-p',
          '--model', 'sonnet',
          '--system-prompt', SYSTEM,
          '--mcp-config', JSON.stringify(mcp),
          '--strict-mcp-config',
          '--tools', '',
          '--allowedTools', 'mcp__dress',
          '--max-turns', String(MAX_TURNS),
          '--output-format', 'json',
          '--no-session-persistence',
          '--setting-sources', '',
        ],
        { cwd, env, windowsHide: true }
      );
      let out = '';
      let err = '';
      const timer = setTimeout(() => child.kill(), SCENE_TIMEOUT_MS);
      child.stdout.on('data', (d) => (out += d));
      child.stderr.on('data', (d) => (err += d));
      child.on('error', (e) => {
        clearTimeout(timer);
        runs.delete(id);
        reject(e);
      });
      child.on('close', (code) => {
        clearTimeout(timer);
        runs.delete(id);
        let result: { is_error?: boolean; result?: string; subtype?: string } = {};
        try {
          result = JSON.parse(out);
        } catch {
          /* not JSON: an error before the run started */
        }
        // A run that placed something is a success even if it ran out of turns before finishing.
        if (tools.placed.length || (code === 0 && !result.is_error)) resolve();
        else reject(new Error(`Claude Code: ${(result.result || err || out || `exit ${code}`).toString().trim().slice(0, 240)}`));
      });
      child.stdin.end(opening);
    });
}

/** The MCP endpoint for one scene's tools: stateless JSON-RPC over HTTP (initialize, tools/list, tools/call). */
export function handleMcp(runId: string, body: unknown): { status: number; json?: unknown } {
  const tools = runs.get(runId);
  const reply = (msg: { id?: unknown; method?: string; params?: Record<string, unknown> }) => {
    if (msg.id === undefined) return undefined; // a notification
    const ok = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result });
    switch (msg.method) {
      case 'initialize':
        return ok({ protocolVersion: (msg.params?.protocolVersion as string) ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'tome-dress', version: '1.0.0' } });
      case 'ping':
        return ok({});
      case 'tools/list':
        return ok({ tools: TOOL_DEFS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) });
      case 'tools/call': {
        if (!tools) return ok({ content: [{ type: 'text', text: 'This scene is over.' }], isError: true });
        const r = tools.run(String(msg.params?.name), (msg.params?.arguments as Record<string, unknown>) ?? {});
        return ok({ content: [{ type: 'text', text: r.text }], isError: !!r.error });
      }
      default:
        return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: `No method ${msg.method}` } };
    }
  };
  if (Array.isArray(body)) {
    const out = body.map(reply).filter(Boolean);
    return out.length ? { status: 200, json: out } : { status: 202 };
  }
  const one = reply(body as never);
  return one ? { status: 200, json: one } : { status: 202 };
}

/** Dresses a map with Claude Code (falling back to rules per scene), reporting each scene as it starts. */
export async function dressLocally(req: LocalDressRequest, origin: string, onProgress: (n: number, total: number, scene: Scene) => void): Promise<Dressing> {
  const terrain = decodeTerrain(req.terrain, req.width, req.height, true);
  const library: LibraryModel[] = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', 'models', 'library', 'index.json'), 'utf8')).models;
  const tactical = tacticalOf(terrain, req.props.map((p) => ({ x: p.x, y: p.y, model: p.data.model, scale: p.data.scale, rot: p.rot })));
  return dressMap(
    { mapId: req.mapId, terrain, tactical, zones: req.zones, biome: req.biome, layout: req.layout, density: req.density, seed: req.seed, props: req.props, tokens: req.tokens, library, examples: req.examples },
    { runScene: runSceneWithClaude(origin), onProgress, request: req.request }
  );
}
