import { toISO } from './dates';
import type { Member, SectionKey, WaitlistEntry } from './types';

/**
 * OSM API client. Calls go via the dev-server proxy at /osm (see vite.config.ts).
 *
 * ⚠️ Endpoint paths and field names below are best-effort. Check them against
 * the OSM API docs and adjust `mapMember` if your responses differ. Everything
 * OSM-specific is in this file.
 */

interface OsmTerm { term_id: string | number; name: string; startdate: string; enddate: string }
interface OsmSection {
  section_id: string | number;
  section_name: string;
  section_type: string; // 'beavers' | 'cubs' | 'scouts' | 'waiting' | ...
  group_name?: string;
  terms?: OsmTerm[];
}

async function get<T>(path: string): Promise<T> {
  const res = await fetch(`/osm${path}`);
  const text = await res.text();
  if (!res.ok) throw new Error(`OSM ${path} → ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text) as T;
}

/** Sections (with their terms) the OAuth app's user can access. */
export async function getSections(): Promise<OsmSection[]> {
  const json = await get<{ data: { sections: OsmSection[] } }>('/oauth/resource');
  return json.data.sections ?? [];
}

function currentTerm(section: OsmSection, today: string): OsmTerm | undefined {
  const terms = [...(section.terms ?? [])].sort((a, b) => a.startdate.localeCompare(b.startdate));
  return terms.find((t) => t.startdate <= today && today <= t.enddate) ?? terms.filter((t) => t.startdate <= today).pop() ?? terms.at(-1);
}

type OsmMemberRow = Record<string, unknown>;

async function getMembers(section: OsmSection, termId: string | number): Promise<OsmMemberRow[]> {
  const q = new URLSearchParams({
    action: 'getListOfMembers', sort: 'dob',
    sectionid: String(section.section_id), termid: String(termId), section: section.section_type,
  });
  const json = await get<{ items?: OsmMemberRow[] }>(`/ext/members/contact/?${q}`);
  return json.items ?? [];
}

const str = (v: unknown) => (v == null ? '' : String(v));
const firstOf = (row: OsmMemberRow, keys: string[]) => keys.map((k) => str(row[k])).find((v) => v) ?? '';

/** Pull what we need out of an OSM member row, tolerating a few field-name variants. */
function mapMember(row: OsmMemberRow, today: string) {
  const id = firstOf(row, ['scoutid', 'member_id', 'id']);
  const name = `${firstOf(row, ['firstname', 'first_name'])} ${firstOf(row, ['lastname', 'last_name'])}`.trim();
  let dob = firstOf(row, ['dob', 'date_of_birth']).slice(0, 10);
  if (!dob) {
    // Fallback: OSM's "age" column looks like "10 / 3" (years / months). Approximate a DOB from it.
    const m = /(\d+)\s*\/\s*(\d+)/.exec(firstOf(row, ['age']));
    if (m) {
      const d = new Date(`${today}T00:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() - (Number(m[1]) * 12 + Number(m[2])));
      dob = toISO(d);
    }
  }
  const joined = firstOf(row, ['joined', 'started', 'startdate', 'date_joined', 'waiting_since']).slice(0, 10);
  return { id, name, dob, joined, active: row.active !== false && row.active !== 0 && row.active !== '0' };
}

export interface OsmImport {
  members: Member[];
  waitlist: WaitlistEntry[];
  log: string[];
}

export async function importFromOsm(today: string): Promise<OsmImport> {
  const log: string[] = [];
  const sections = await getSections();
  const byId = new Map<string, Member>();
  const waitlist: WaitlistEntry[] = [];

  for (const section of sections) {
    const type = section.section_type.toLowerCase();
    const isSection = type === 'beavers' || type === 'cubs' || type === 'scouts';
    if (!isSection && type !== 'waiting') {
      log.push(`Skipped ${section.section_name} (${type})`);
      continue;
    }
    const term = currentTerm(section, today);
    if (!term) { log.push(`No terms for ${section.section_name}`); continue; }

    const rows = (await getMembers(section, term.term_id)).map((r) => mapMember(r, today)).filter((r) => r.active && r.dob);
    log.push(`${section.section_name} (${type}, ${term.name}): ${rows.length} members`);

    for (const r of rows) {
      if (type === 'waiting') {
        waitlist.push({ id: `w-${r.id}`, name: r.name, dob: r.dob, joined: r.joined || '9999-12-31' });
      } else {
        // Same scoutid across sections = same young person (dual membership).
        const existing = byId.get(r.id);
        if (existing) existing.sections.push(type as SectionKey);
        else byId.set(r.id, { id: r.id, name: r.name, dob: r.dob, sections: [type as SectionKey] });
      }
    }
  }

  // Drop waitlist entries who are already members.
  const memberDobs = new Set([...byId.values()].map((m) => `${m.name}|${m.dob}`));
  const filtered = waitlist.filter((w) => !memberDobs.has(`${w.name}|${w.dob}`));
  if (filtered.length !== waitlist.length) log.push(`Ignored ${waitlist.length - filtered.length} waitlist entries already in a section`);
  const noJoin = filtered.filter((w) => w.joined === '9999-12-31').length;
  if (noJoin) log.push(`${noJoin} waitlist entries had no joined date; they're ordered after everyone else, oldest child first`);

  return {
    members: [...byId.values()],
    waitlist: filtered,
    log,
  };
}
