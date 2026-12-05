/**
 * Cloudflare Worker: OSM login + API proxy. Static assets (the React app) are
 * served by Workers Static Assets; only /auth/* and /osm/* reach this code.
 *
 * Each leader signs in with their own OSM account (OAuth2 authorization code),
 * so they only ever see sections OSM already lets them see. Tokens live in an
 * encrypted, HttpOnly session cookie: there is no server-side storage.
 */

export interface Env {
  OSM_CLIENT_ID: string;
  OSM_CLIENT_SECRET: string;
  /** Random string used to encrypt the session cookie. */
  SESSION_SECRET: string;
  OSM_BASE_URL?: string;
  OSM_SCOPE?: string;
  /** Must match a redirect URL registered on the OSM app. Defaults to <origin>/auth/callback. */
  OSM_REDIRECT_URI?: string;
  /**
   * Local development only: "true" adds a "Continue with app credentials" option
   * on localhost that uses the OSM app's own client-credentials token instead of
   * a user sign-in. Ignored on any other hostname, so it can't take effect on
   * the deployed site.
   */
  OSM_DEV_CLIENT_CREDENTIALS?: string;
}

interface Session {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms. */
  expiresAt: number;
}

const SESSION_COOKIE = 'osm_session';
/** Set by /auth/dev on localhost: use the app's client credentials instead of a user sign-in. */
const DEV_COOKIE = 'osm_dev';
const STATE_COOKIE = 'osm_oauth_state';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

/** Only these read-only OSM endpoints can be called through the proxy. */
const ALLOWED: { method: string; path: string }[] = [
  { method: 'GET', path: '/oauth/resource' },
  { method: 'POST', path: '/ext/members/contact/grid/' },
];

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    redirectOverride = env.OSM_REDIRECT_URI;
    try {
      switch (url.pathname) {
        case '/auth/login': return login(url, env);
        case '/auth/callback': return await callback(request, url, env);
        case '/auth/logout': return logout(url);
        case '/auth/dev': return devLogin(url, env);
        case '/auth/me': return await me(request, url, env);
      }
      if (url.pathname.startsWith('/osm/')) return await proxy(request, url, env);
      return new Response('Not found', { status: 404 });
    } catch (e) {
      console.error(e);
      return json({ error: 'Internal error' }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

const base = (env: Env) => env.OSM_BASE_URL || 'https://www.onlinescoutmanager.co.uk';
let redirectOverride: string | undefined;
const redirectUri = (url: URL) => redirectOverride || `${url.origin}/auth/callback`;

// ---------------------------------------------------------------- auth routes

function login(url: URL, env: Env): Response {
  const state = randomString();
  const authorize = new URL(`${base(env)}/oauth/authorize`);
  authorize.search = new URLSearchParams({
    response_type: 'code',
    client_id: env.OSM_CLIENT_ID,
    redirect_uri: redirectUri(url),
    scope: env.OSM_SCOPE || 'section:member:read',
    state,
  }).toString();
  return new Response(null, {
    status: 302,
    headers: { Location: authorize.toString(), 'Set-Cookie': cookie(url, STATE_COOKIE, state, 600) },
  });
}

async function callback(request: Request, url: URL, env: Env): Promise<Response> {
  const state = readCookie(request, STATE_COOKIE);
  const clearState = cookie(url, STATE_COOKIE, '', 0);
  if (url.searchParams.get('error')) return redirectHome(url, 'denied', clearState);
  const code = url.searchParams.get('code');
  if (!code || !state || state !== url.searchParams.get('state')) return redirectHome(url, 'state', clearState);

  const session = await tokenRequest(env, {
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri(url),
  });
  if (!session) return redirectHome(url, 'token', clearState);

  const headers = new Headers({ Location: '/' });
  headers.append('Set-Cookie', clearState);
  headers.append('Set-Cookie', cookie(url, SESSION_COOKIE, await seal(session, env), SESSION_MAX_AGE));
  return new Response(null, { status: 302, headers });
}

function logout(url: URL): Response {
  const headers = new Headers({ Location: '/' });
  headers.append('Set-Cookie', cookie(url, SESSION_COOKIE, '', 0));
  headers.append('Set-Cookie', cookie(url, DEV_COOKIE, '', 0));
  return new Response(null, { status: 302, headers });
}

function devLogin(url: URL, env: Env): Response {
  if (!devAllowed(env, url)) return new Response('Not found', { status: 404 });
  return new Response(null, { status: 302, headers: { Location: '/', 'Set-Cookie': cookie(url, DEV_COOKIE, '1', 60 * 60 * 12) } });
}

async function me(request: Request, url: URL, env: Env): Promise<Response> {
  const s = await getSession(request, env, url);
  const res = json({ loggedIn: !!s.session, devCredentials: !!s.dev, devAvailable: devAllowed(env, url) });
  if (s.setCookie) res.headers.append('Set-Cookie', cookie(url, SESSION_COOKIE, s.setCookie, SESSION_MAX_AGE));
  return res;
}

function redirectHome(url: URL, error: string, setCookie: string): Response {
  return new Response(null, { status: 302, headers: { Location: `/?login_error=${error}`, 'Set-Cookie': setCookie } });
}

// ---------------------------------------------------------------------- proxy

async function proxy(request: Request, url: URL, env: Env): Promise<Response> {
  const path = url.pathname.slice('/osm'.length);
  if (!ALLOWED.some((a) => a.method === request.method && a.path === path)) return json({ error: 'Not allowed' }, 403);

  const s = await getSession(request, env, url);
  if (!s.session) return json({ error: 'Not signed in' }, 401, cookie(url, SESSION_COOKIE, '', 0));

  const upstream = await fetch(`${base(env)}${path}${url.search}`, {
    method: request.method,
    headers: {
      Authorization: `Bearer ${s.session.accessToken}`,
      ...(request.headers.get('content-type') ? { 'Content-Type': request.headers.get('content-type')! } : {}),
    },
    body: request.method === 'POST' ? await request.arrayBuffer() : undefined,
  });
  if (upstream.headers.get('x-blocked')) console.error('OSM has blocked this application');

  let body = await upstream.text();
  if (path === '/ext/members/contact/grid/' && upstream.ok) body = stripContactDetails(body);

  const headers = new Headers({ 'Content-Type': upstream.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' });
  for (const h of ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset']) {
    const v = upstream.headers.get(h);
    if (v) headers.set(h, v);
  }
  if (s.setCookie) headers.append('Set-Cookie', cookie(url, SESSION_COOKIE, s.setCookie, SESSION_MAX_AGE));
  if (upstream.status === 401) headers.append('Set-Cookie', cookie(url, SESSION_COOKIE, '', 0));
  return new Response(body, { status: upstream.status, headers });
}

/** OSM core field "Gender" lives at custom_data[7][34] in the members grid. */
const GENDER_GROUP = '7';
const GENDER_COLUMN = '34';

/**
 * The members grid returns every member's full contact details (custom_data).
 * The planner only needs name / DOB / gender / dates / patrol, so drop the rest
 * here. Gender is lifted out to a top-level `gender` field.
 */
export function stripContactDetails(body: string): string {
  try {
    const parsed = JSON.parse(body);
    for (const m of Object.values<Record<string, unknown>>(parsed.data ?? {})) {
      const custom = m.custom_data as Record<string, Record<string, unknown>> | undefined;
      m.gender = custom?.[GENDER_GROUP]?.[GENDER_COLUMN] ?? '';
      delete m.custom_data;
      delete m._filterString;
    }
    delete parsed.meta?.structure;
    return JSON.stringify(parsed);
  } catch {
    return body;
  }
}

// ------------------------------------------------------------------- sessions

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
let devToken: Session | null = null;

/** Local dev fallback: the OSM app's own client-credentials token (see OSM_DEV_CLIENT_CREDENTIALS). */
function devAllowed(env: Env, url: URL): boolean {
  return env.OSM_DEV_CLIENT_CREDENTIALS === 'true' && LOCAL_HOSTS.has(url.hostname);
}

async function devSession(request: Request, env: Env, url: URL): Promise<Session | null> {
  if (!devAllowed(env, url) || readCookie(request, DEV_COOKIE) !== '1') return null;
  if (devToken && devToken.expiresAt > Date.now() + 60_000) return devToken;
  devToken = await tokenRequest(env, { grant_type: 'client_credentials', scope: env.OSM_SCOPE || 'section:member:read' });
  return devToken;
}

/** Reads the session, refreshing the access token if it has (nearly) expired. */
async function getSession(request: Request, env: Env, url: URL): Promise<{ session: Session | null; setCookie?: string; dev?: boolean }> {
  const raw = readCookie(request, SESSION_COOKIE);
  const session = raw ? await unseal(raw, env) : null;
  if (!session) {
    const dev = await devSession(request, env, url);
    return dev ? { session: dev, dev: true } : { session: null };
  }
  if (session.expiresAt > Date.now() + 60_000) return { session };
  if (!session.refreshToken) return { session: null };

  const refreshed = await tokenRequest(env, { grant_type: 'refresh_token', refresh_token: session.refreshToken });
  if (!refreshed) return { session: null };
  refreshed.refreshToken ??= session.refreshToken;
  return { session: refreshed, setCookie: await seal(refreshed, env) };
}

async function tokenRequest(env: Env, params: Record<string, string>): Promise<Session | null> {
  const res = await fetch(`${base(env)}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ ...params, client_id: env.OSM_CLIENT_ID, client_secret: env.OSM_CLIENT_SECRET }),
  });
  if (!res.ok) {
    console.error(`OSM token ${params.grant_type} failed: ${res.status} ${await res.text()}`);
    return null;
  }
  const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
  return { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + t.expires_in * 1000 };
}

// AES-GCM sealed cookie: base64url(iv || ciphertext)

async function key(env: Env): Promise<CryptoKey> {
  if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.SESSION_SECRET));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function seal(session: Session, env: Env): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), new TextEncoder().encode(JSON.stringify(session)));
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv);
  out.set(new Uint8Array(ct), 12);
  return toBase64Url(out);
}

export async function unseal(value: string, env: Env): Promise<Session | null> {
  try {
    const bytes = fromBase64Url(value);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await key(env), bytes.slice(12));
    return JSON.parse(new TextDecoder().decode(pt)) as Session;
  } catch {
    return null;
  }
}

// -------------------------------------------------------------------- helpers

function cookie(url: URL, name: string, value: string, maxAge: number): string {
  const secure = url.protocol === 'https:' ? '; Secure' : '';
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=') || null;
  }
  return null;
}

function json(data: unknown, status = 200, setCookie?: string): Response {
  const headers = new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  if (setCookie) headers.append('Set-Cookie', setCookie);
  return new Response(JSON.stringify(data), { status, headers });
}

function randomString(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(24)));
}

function toBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
