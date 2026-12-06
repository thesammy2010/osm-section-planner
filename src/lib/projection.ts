import { addMonths, ageInMonths } from './dates';
import { termIndexAt } from './terms';
import { GENDERS, SECTIONS, type Config, type Gender, type Member, type SectionKey, type Term, type WaitlistEntry } from './types';

const LEFT = 'left' as const; // moved on to Explorers / aged out
type Placement = SectionKey | typeof LEFT | null; // null = not joined yet

interface Person {
  id: string;
  name: string;
  dob: string;
  gender: Gender;
  /** Section index they start in (effective section). */
  startSection: number;
  /** Term index they start in (0 for existing members, invite term for waitlist). */
  startTerm: number;
  fromWaitlist: boolean;
  /** Past their section's transition age already, but not yet moved up. */
  overdue?: boolean;
  /** Term index from which they've dropped out (attrition). */
  leftAt?: number;
  /** lastTerm[s] = last term index spent in section s (term they reach its transition age). */
  lastTerm: number[];
}

export interface Movement {
  id: string;
  name: string;
  from: SectionKey | 'waitlist';
  to: SectionKey | 'explorers' | 'left';
}

export interface TermProjection {
  term: Term;
  counts: Record<SectionKey, {
    continuing: number; invited: number; leavers: number; total: number; capacity: number; free: number;
    byGender: Record<Gender, number>;
    /** Of byGender, how many were invited from the waitlist. */
    invitedByGender: Record<Gender, number>;
  }>;
  /** Movements that take effect at the start of this term. */
  movements: Movement[];
}

export interface ProjectionResult {
  terms: TermProjection[];
  /** Effective section of each dual-registered member, for display. */
  dualMembers: { name: string; sections: SectionKey[]; countedIn: SectionKey }[];
  /** Who is in each section in the first (current) term, with the index of their last term there. */
  current: { id: string; name: string; dob: string; gender: Gender; section: SectionKey; lastTerm: number }[];
  /** Members already past their section's transition age, still counted there this term; `to` is where they go next. */
  overdue: Movement[];
  /** Waitlist entries that weren't invited within the horizon. */
  notInvited: WaitlistEntry[];
}

function lastTerms(dob: string, terms: Term[], config: Config): number[] {
  return SECTIONS.map((s) => termIndexAt(terms, addMonths(dob, config[s].maxMonths)));
}

function placementAt(p: Person, t: number): Placement {
  if (t < p.startTerm) return null;
  if (p.leftAt !== undefined && t >= p.leftAt) return LEFT;
  for (let s = p.startSection; s < SECTIONS.length; s++) {
    if (p.lastTerm[s] >= t) return SECTIONS[s];
  }
  return LEFT;
}

/**
 * Project section numbers forward term by term.
 *
 * Rules:
 *  - A member registered in more than one section counts only in the highest.
 *  - A child's last term in a section is the term in which they reach that
 *    section's transition age; they move up at the start of the next term.
 *  - Attrition: `leavers(t, section)` young people leave that section at the
 *    start of term t. We remove the oldest (closest to moving up), as that's
 *    when most leave. Their space is then offered to the waitlist.
 *  - If `fillFromWaitlist`, free spaces each term are offered to waitlist
 *    children who are the right age for that section, oldest-on-list first.
 *    Invited children then move up like everyone else.
 *  - If `balanceGenders`, each space goes to the next child (in join order) of
 *    whichever gender the section has fewer of, falling back to join order.
 */
export function project(
  members: Member[],
  waitlist: WaitlistEntry[],
  terms: Term[],
  config: Config,
  fillFromWaitlist: boolean,
  leavers: (termIndex: number, section: SectionKey) => number = () => 0,
  balanceGenders = false,
): ProjectionResult {
  const people: Person[] = [];
  const dualMembers: ProjectionResult['dualMembers'] = [];

  for (const m of members) {
    if (m.sections.length === 0) continue;
    const startSection = Math.max(...m.sections.map((s) => SECTIONS.indexOf(s)));
    if (new Set(m.sections).size > 1) {
      dualMembers.push({ name: m.name, sections: m.sections, countedIn: SECTIONS[startSection] });
    }
    const lastTerm = lastTerms(m.dob, terms, config);
    // Already past the transition age but not yet moved up in OSM: they're still
    // in that section this term, and move up at the start of next term.
    const overdueHere = lastTerm[startSection] < 0;
    if (overdueHere) lastTerm[startSection] = 0;
    people.push({
      id: m.id, name: m.name, dob: m.dob, gender: m.gender, startSection, startTerm: 0,
      fromWaitlist: false, lastTerm, overdue: overdueHere,
    });
  }

  const queue = [...waitlist].sort((a, b) => a.joined.localeCompare(b.joined) || a.dob.localeCompare(b.dob));
  const invitedIds = new Set<string>();
  const result: TermProjection[] = [];

  for (let t = 0; t < terms.length; t++) {
    const term = terms[t];
    const occupancy = (s: SectionKey) => people.filter((p) => placementAt(p, t) === s).length;
    const leaverCount = {} as Record<SectionKey, number>;

    for (const s of SECTIONS) {
      const candidates = people
        .filter((p) => placementAt(p, t) === s)
        .sort((a, b) => a.dob.localeCompare(b.dob));
      const n = Math.min(Math.max(0, Math.floor(leavers(t, s))), candidates.length);
      for (const p of candidates.slice(0, n)) p.leftAt = t;
      leaverCount[s] = n;
    }

    if (fillFromWaitlist) {
      for (const s of SECTIONS) {
        const si = SECTIONS.indexOf(s);
        let free = config[s].capacity - occupancy(s);
        // Everyone on the list who's the right age for this section, in join order.
        const pool = queue.filter((w) => {
          if (invitedIds.has(w.id)) return false;
          const last = lastTerms(w.dob, terms, config);
          return ageInMonths(w.dob, term.start) >= config[s].minMonths && last[si] >= t;
        });
        while (free > 0 && pool.length > 0) {
          let pick = 0;
          if (balanceGenders) {
            // Offer the space to the gender the section is short of, if anyone of that gender is waiting.
            const here = people.filter((p) => placementAt(p, t) === s);
            const boys = here.filter((p) => p.gender === 'boy').length;
            const girls = here.filter((p) => p.gender === 'girl').length;
            const want = boys > girls ? 'girl' : girls > boys ? 'boy' : null;
            const i = want ? pool.findIndex((w) => w.gender === want) : -1;
            if (i !== -1) pick = i;
          }
          const [w] = pool.splice(pick, 1);
          invitedIds.add(w.id);
          people.push({
            id: w.id, name: w.name, dob: w.dob, gender: w.gender, startSection: si, startTerm: t,
            fromWaitlist: true, lastTerm: lastTerms(w.dob, terms, config),
          });
          free--;
        }
      }
    }

    const movements: Movement[] = [];
    for (const p of people) {
      const now = placementAt(p, t);
      const before = t === 0 ? (p.fromWaitlist ? null : now) : placementAt(p, t - 1);
      if (p.leftAt === t && before !== null && before !== LEFT) {
        movements.push({ id: p.id, name: p.name, from: before, to: 'left' });
        continue;
      }
      if (now === before || now === null) continue;
      if (before === null) {
        if (p.fromWaitlist) movements.push({ id: p.id, name: p.name, from: 'waitlist', to: now as SectionKey });
      } else if (before !== LEFT) {
        movements.push({ id: p.id, name: p.name, from: before, to: now === LEFT ? 'explorers' : now });
      }
    }

    const counts = {} as TermProjection['counts'];
    for (const s of SECTIONS) {
      const here = people.filter((p) => placementAt(p, t) === s);
      const invited = here.filter((p) => p.fromWaitlist).length;
      counts[s] = {
        continuing: here.length - invited,
        invited,
        leavers: leaverCount[s],
        byGender: Object.fromEntries(GENDERS.map((g) => [g, here.filter((p) => p.gender === g).length])) as Record<Gender, number>,
        invitedByGender: Object.fromEntries(GENDERS.map((g) => [g, here.filter((p) => p.fromWaitlist && p.gender === g).length])) as Record<Gender, number>,
        total: here.length,
        capacity: config[s].capacity,
        free: config[s].capacity - here.length,
      };
    }
    result.push({ term, counts, movements });
  }

  const overdue: Movement[] = [];
  for (const p of people) {
    if (!p.overdue) continue;
    const next = terms.length > 1 ? placementAt(p, 1) : LEFT;
    overdue.push({ id: p.id, name: p.name, from: SECTIONS[p.startSection], to: next === LEFT || next === null ? 'explorers' : next });
  }

  const current: ProjectionResult['current'] = [];
  for (const p of people) {
    const s = placementAt(p, 0);
    if (s && s !== LEFT && !p.fromWaitlist) {
      current.push({ id: p.id, name: p.name, dob: p.dob, gender: p.gender, section: s, lastTerm: p.lastTerm[SECTIONS.indexOf(s)] });
    }
  }

  return {
    terms: result,
    current,
    overdue,
    dualMembers,
    notInvited: queue.filter((w) => !invitedIds.has(w.id)),
  };
}
