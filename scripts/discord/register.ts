/**
 * Tells Discord about Tome's slash commands (worker/discord/commands.ts). Run it
 * once, and again whenever a command's name or options change.
 *
 *   npm run discord:register -- 123456789012345678   # that server, at once
 *   npm run discord:register                         # every server the bot is in
 *
 * The server id is under Discord's Developer Mode: right-click the server, Copy
 * Server ID. Reads DISCORD_CLIENT_ID (the application id) and DISCORD_BOT_TOKEN
 * from the environment or .dev.vars.
 */
import fs from 'node:fs';
import { COMMANDS } from '../../worker/discord/commands';

function setting(name: string): string {
  if (process.env[name]) return process.env[name]!;
  const vars = fs.existsSync('.dev.vars') ? fs.readFileSync('.dev.vars', 'utf8') : '';
  const value = vars.match(new RegExp(`^${name}=(.+)$`, 'm'))?.[1]?.trim();
  if (!value) throw new Error(`Set ${name} in .dev.vars (or the environment) first.`);
  return value;
}

async function main() {
  const guild = process.argv.slice(2).find((a) => !a.startsWith('--'));
  if (guild && !/^\d{15,22}$/.test(guild)) throw new Error(`${guild} is not a server id (a long number).`);
  const application = setting('DISCORD_CLIENT_ID');
  const res = await fetch(`https://discord.com/api/v10/applications/${application}/${guild ? `guilds/${guild}/` : ''}commands`, {
    method: 'PUT',
    headers: { Authorization: `Bot ${setting('DISCORD_BOT_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(COMMANDS),
  });
  if (!res.ok) throw new Error(`Discord answered ${res.status}: ${await res.text()}`);
  const saved = (await res.json()) as { name: string }[];
  console.log(`Registered ${saved.map((c) => `/${c.name}`).join(', ')} ${guild ? `in server ${guild}` : 'everywhere the bot is'}.`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
