import { addMonths } from './dates';
import type { ProjectionResult } from './projection';
import { SECTIONS, type Config, type SectionKey, type Term } from './types';

export interface RecruitmentTarget {
  section: SectionKey;
  /** Terms (within the horizon) that still have free spaces after the projection, waitlist included. */
  openings: { term: Term; free: number; boys: number; girls: number }[];
  /** The term with the most unfilled spaces, which sets how many to recruit. */
  peak: { term: Term; free: number; boys: number; girls: number } | null;
  /** How to split the peak's spaces to even out boys and girls. */
  want: { girls: number; boys: number };
  /** Who to look for: old enough to join by the first open term, youngest year first so they stay longest. */
  born: { after: string; by: string; idealAfter: string } | null;
}

/** Splits `free` spaces so the section ends up as close to even as possible. */
export function balancedSplit(free: number, boys: number, girls: number): { girls: number; boys: number } {
  if (free <= 0) return { girls: 0, boys: 0 };
  const catchUp = Math.min(free, Math.abs(boys - girls));
  const rest = free - catchUp;
  const shortGirls = girls < boys;
  const g = (shortGirls ? catchUp : 0) + Math.ceil(rest / 2);
  return { girls: g, boys: free - g };
}

/**
 * Where to point recruitment: for each section, the spaces the projection
 * (existing members moving up, waitlist invites, leavers) leaves unfilled,
 * which gender would even the section out, and which birth dates fit.
 */
export function recruitmentTargets(result: ProjectionResult, config: Config): RecruitmentTarget[] {
  return SECTIONS.map((s) => {
    const openings = result.terms
      .map((t) => ({ term: t.term, free: t.counts[s].free, boys: t.counts[s].byGender.boy, girls: t.counts[s].byGender.girl }))
      .filter((o) => o.free > 0);
    const peak = openings.reduce<RecruitmentTarget['peak']>((best, o) => (!best || o.free > best.free ? o : best), null);
    const first = openings[0];
    const { minMonths: lo, maxMonths: hi } = config[s];
    const born = first
      ? {
          // Under the section's top age at the start of that term...
          after: addMonths(first.term.start, -hi),
          // ...and at least its joining age.
          by: addMonths(first.term.start, -lo),
          // Youngest year of the range: they get the most terms in the section.
          idealAfter: addMonths(first.term.start, -(lo + 12)),
        }
      : null;
    return {
      section: s,
      openings,
      peak,
      want: peak ? balancedSplit(peak.free, peak.boys, peak.girls) : { girls: 0, boys: 0 },
      born,
    };
  });
}
