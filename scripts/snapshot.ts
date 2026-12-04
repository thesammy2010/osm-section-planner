/**
 * Build a shareable, self-contained HTML file with OSM data baked in.
 *
 *   npm run snapshot              → data/section-planner-<date>.html
 *   npm run snapshot -- --no-names → same, but names replaced with "Beaver 1" etc.
 *
 * Uses the OSM app's client credentials from .env (OSM_CLIENT_ID / OSM_CLIENT_SECRET).
 * The output contains children's names and dates of birth unless --no-names:
 * share it privately, with leaders only.
 */
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { loadEnv } from 'vite';
import { importFromOsm } from '../src/lib/osm.ts';
import { stripContactDetails } from '../worker/index.ts';

const env = loadEnv('development', process.cwd(), 'OSM_');
const base = env.OSM_BASE_URL || 'https://www.onlinescoutmanager.co.uk';
const noNames = process.argv.includes('--no-names');
const today = new Date().toISOString().slice(0, 10);

const tokenRes = await fetch(`${base}/oauth/token`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  body: new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: env.OSM_CLIENT_ID,
    client_secret: env.OSM_CLIENT_SECRET,
    scope: env.OSM_SCOPE || 'section:member:read',
  }),
});
if (!tokenRes.ok) throw new Error(`OSM token request failed: ${tokenRes.status} ${await tokenRes.text()}`);
const { access_token } = (await tokenRes.json()) as { access_token: string };

// importFromOsm calls /osm/* and /auth/*; point those straight at OSM.
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string, init?: RequestInit) => {
  const path = String(input).replace(/^\/osm/, '');
  const res = await realFetch(`${base}${path}`, { ...init, headers: { ...(init?.headers ?? {}), Authorization: `Bearer ${access_token}` } });
  const body = path.startsWith('/ext/members/contact/grid/') ? stripContactDetails(await res.text()) : await res.text();
  return new Response(body, { status: res.status, headers: res.headers });
}) as typeof fetch;

const data = await importFromOsm(today);
globalThis.fetch = realFetch;
for (const line of data.log) console.log(line);

if (noNames) {
  const counters: Record<string, number> = {};
  const label = (s: string) => `${s[0].toUpperCase()}${s.slice(1, -1)} ${(counters[s] = (counters[s] ?? 0) + 1)}`;
  for (const m of data.members) m.name = label(m.sections.at(-1)!);
  for (const w of data.waitlist) w.name = label('waitlists');
}

execSync('npx vite build --mode snapshot', { stdio: 'inherit' });
const html = readFileSync('dist-snapshot/index.html', 'utf8');
const payload = JSON.stringify({ members: data.members, waitlist: data.waitlist, asOf: today, source: data.userName })
  .replace(/</g, '\\u003c');
const out = html.replace('<head>', `<head>\n<script>window.__PLANNER_DATA__ = ${payload};</script>`);

mkdirSync('data', { recursive: true });
const file = `data/section-planner-${today}${noNames ? '-numbers-only' : ''}.html`;
writeFileSync(file, out);
console.log(`\nWrote ${file} (${data.members.length} members, ${data.waitlist.length} on waitlist)`);
