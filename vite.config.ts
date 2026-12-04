import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Dev-server proxy for the OSM API.
 *
 * OSM doesn't send CORS headers and the client secret must not reach the
 * browser, so the page calls /osm/* and this middleware:
 *   1. gets (and caches) an OAuth2 client-credentials token, and
 *   2. forwards the request to OSM with `Authorization: Bearer <token>`.
 */
function osmProxy(env: Record<string, string>): Plugin {
  const base = env.OSM_BASE_URL || 'https://www.onlinescoutmanager.co.uk';
  let token: { value: string; expires: number } | null = null;

  async function getToken(): Promise<string> {
    if (token && token.expires > Date.now() + 60_000) return token.value;
    if (!env.OSM_CLIENT_ID || !env.OSM_CLIENT_SECRET) {
      throw new Error('OSM_CLIENT_ID / OSM_CLIENT_SECRET not set in .env');
    }
    const res = await fetch(`${base}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: env.OSM_CLIENT_ID,
        client_secret: env.OSM_CLIENT_SECRET,
        scope: env.OSM_SCOPE || 'section:member:read',
      }),
    });
    if (!res.ok) throw new Error(`OSM token request failed: ${res.status} ${await res.text()}`);
    const json = (await res.json()) as { access_token: string; expires_in: number };
    token = { value: json.access_token, expires: Date.now() + json.expires_in * 1000 };
    return token.value;
  }

  return {
    name: 'osm-proxy',
    configureServer(server) {
      server.middlewares.use('/osm', async (req, res) => {
        try {
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const upstream = await fetch(`${base}${req.url}`, {
            method: req.method,
            headers: {
              Authorization: `Bearer ${await getToken()}`,
              ...(req.headers['content-type'] ? { 'Content-Type': req.headers['content-type'] } : {}),
            },
            body: chunks.length ? Buffer.concat(chunks) : undefined,
          });
          const remaining = upstream.headers.get('x-ratelimit-remaining');
          if (remaining !== null) console.log(`[osm] ${req.url} → ${upstream.status} (rate limit remaining: ${remaining})`);
          if (upstream.headers.get('x-blocked')) console.error('[osm] OSM has blocked this application — stop and check the OSM developer page');
          res.statusCode = upstream.status;
          for (const h of ['content-type', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset']) {
            const v = upstream.headers.get(h);
            if (v) res.setHeader(h, v);
          }
          let body: Buffer = Buffer.from(await upstream.arrayBuffer());
          if (req.url?.startsWith('/ext/members/contact/grid/') && upstream.ok) body = stripContactDetails(body);
          res.end(body);
        } catch (e) {
          res.statusCode = 502;
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify({ error: (e as Error).message }));
        }
      });
    },
  };
}

/**
 * The members grid returns every member's full contact details (custom_data).
 * This tool only needs name / DOB / dates / patrol, so drop the rest server-side.
 */
function stripContactDetails(body: Buffer): Buffer {
  try {
    const json = JSON.parse(body.toString('utf8'));
    for (const m of Object.values<Record<string, unknown>>(json.data ?? {})) {
      delete m.custom_data;
      delete m._filterString;
    }
    delete json.meta?.structure;
    return Buffer.from(JSON.stringify(json));
  } catch {
    return body;
  }
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'OSM_');
  return { plugins: [react(), osmProxy(env)] };
});
