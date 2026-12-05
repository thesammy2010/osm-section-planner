import { parseGender, type Member, type SectionKey, type WaitlistEntry } from './types';

/**
 * OSM API client. Calls go via the dev-server proxy at /osm (see vite.config.ts).
 *
 *   GET  /oauth/resource                                → sections + their terms
 *   POST /ext/members/contact/grid/?action=getMembers   → members (section_id, term_id; -1 for waiting lists)
 */

interface OsmTerm { term_id: string | number; name: string; startdate: string; enddate: string }
interface OsmSection {
  section_id: string | number;
  section_name: string;
  section_type: string; // 'beavers' | 'cubs' | 'scouts' | 'waiting' | ...
  group_name?: string;
  terms?: OsmTerm[];
}

export class NotSignedInError extends Error {
  constructor() { super('Not signed in to OSM'); }
}

export interface AuthStatus { loggedIn: boolean; devCredentials: boolean; devAvailable: boolean }

export async function authStatus(): Promise<AuthStatus> {
  const res = await fetch('/auth/me');
  if (!res.ok) return { loggedIn: false, devCredentials: false, devAvailable: false };
  return (await res.json()) as AuthStatus;
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`/osm${path}`);
  if (res.status === 401) throw new NotSignedInError();
  const text = await res.text();
  if (!res.ok) throw new Error(`OSM ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text) as T;
}

function currentTerm(section: OsmSection, today: string): OsmTerm | undefined {
  const terms = [...(section.terms ?? [])].sort((a, b) => a.startdate.localeCompare(b.startdate));
  return terms.find((t) => t.startdate <= today && today <= t.enddate) ?? terms.filter((t) => t.startdate <= today).pop() ?? terms.at(-1);
}

/** A row from the members grid. The proxy strips contact details (custom_data) before it reaches the browser. */
interface OsmMemberRow {
  member_id: number;
  first_name: string;
  last_name: string;
  date_of_birth: string;
  /** Date started in this section (for the waiting list: date added to the list). */
  started?: string;
  /** Date joined the movement. */
  joined?: string;
  patrol_id: number;
  active: boolean;
  /** Added by the proxy from custom_data (see stripContactDetails). */
  gender?: string;
}

/** OSM puts adults in pseudo-patrols in every section. */
const LEADERS_PATROL = -2;
const YOUNG_LEADERS_PATROL = -3;

async function getMembers(section: OsmSection, termId: string | number): Promise<OsmMemberRow[]> {
  const res = await fetch('/osm/ext/members/contact/grid/?action=getMembers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ section_id: String(section.section_id), term_id: String(termId) }),
  });
  if (res.status === 401) throw new NotSignedInError();
  const text = await res.text();
  if (!res.ok) throw new Error(`OSM members grid (${section.section_name}) → ${res.status}: ${text.slice(0, 300)}`);
  const json = JSON.parse(text) as { data?: Record<string, OsmMemberRow> | [] };
  return Array.isArray(json.data) ? json.data : Object.values(json.data ?? {});
}

function isYoungPerson(r: OsmMemberRow): boolean {
  return r.active && !!r.date_of_birth && r.patrol_id !== LEADERS_PATROL && r.patrol_id !== YOUNG_LEADERS_PATROL;
}

export interface OsmImport {
  members: Member[];
  waitlist: WaitlistEntry[];
  log: string[];
}

export async function importFromOsm(today: string): Promise<OsmImport & { userName: string }> {
  const log: string[] = [];
  const resource = await get<{ data: { full_name?: string; sections: OsmSection[] } }>('/oauth/resource');
  const sections = resource.data.sections ?? [];
  const byId = new Map<string, Member>();
  const waitlist: WaitlistEntry[] = [];

  for (const section of sections) {
    const type = section.section_type.toLowerCase();
    const isSection = type === 'beavers' || type === 'cubs' || type === 'scouts';
    if (!isSection && type !== 'waiting') {
      log.push(`Skipped ${section.section_name} (${type})`);
      continue;
    }
    // Waiting lists have no terms in OSM; -1 means "no term".
    const term = currentTerm(section, today);
    if (isSection && !term) { log.push(`No terms for ${section.section_name}`); continue; }

    const all = await getMembers(section, term?.term_id ?? -1);
    const rows = all.filter(isYoungPerson);
    log.push(`${section.section_name} (${type}${term ? `, ${term.name}` : ''}): ${rows.length} young people` +
      (all.length !== rows.length ? ` (${all.length - rows.length} leaders/inactive excluded)` : ''));

    for (const r of rows) {
      const id = String(r.member_id);
      const name = `${r.first_name} ${r.last_name}`.trim();
      const dob = r.date_of_birth.slice(0, 10);
      const gender = parseGender(r.gender);
      if (type === 'waiting') {
        waitlist.push({ id, name, dob, gender, joined: (r.started || r.joined || '9999-12-31').slice(0, 10) });
      } else {
        // member_id is the same across sections → dual membership.
        const existing = byId.get(id);
        if (existing) existing.sections.push(type as SectionKey);
        else byId.set(id, { id, name, dob, gender, sections: [type as SectionKey] });
      }
    }
  }

  // Drop waitlist entries who are already in a section.
  const filtered = waitlist.filter((w) => !byId.has(w.id));
  if (filtered.length !== waitlist.length) log.push(`Ignored ${waitlist.length - filtered.length} waitlist entries already in a section`);
  const noJoin = filtered.filter((w) => w.joined === '9999-12-31').length;
  if (noJoin) log.push(`${noJoin} waitlist entries had no joined date; they're ordered after everyone else, oldest child first`);

  return {
    userName: resource.data.full_name ?? '',
    members: [...byId.values()],
    waitlist: filtered,
    log,
  };
}
