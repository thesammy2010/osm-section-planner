import type { Term } from './types';

/**
 * Approximate English school terms. Only the start dates really matter for the
 * projection (a child's last term is the latest term that started on or before
 * their transition date), so these don't need to be exact. Replace with your
 * own / OSM's terms for accuracy.
 */
export function generateSchoolTerms(fromYear: number, years: number): Term[] {
  const terms: Term[] = [];
  for (let y = fromYear; y < fromYear + years; y++) {
    terms.push({ name: `Autumn ${y}`, start: `${y}-09-01`, end: `${y}-12-20` });
    terms.push({ name: `Spring ${y + 1}`, start: `${y + 1}-01-05`, end: `${y + 1}-03-31` });
    terms.push({ name: `Summer ${y + 1}`, start: `${y + 1}-04-14`, end: `${y + 1}-07-22` });
  }
  return terms;
}

/** Index of the latest term that has started on or before `date`; -1 if none. */
export function termIndexAt(terms: Term[], date: string): number {
  let idx = -1;
  for (let i = 0; i < terms.length; i++) {
    if (terms[i].start <= date) idx = i;
    else break;
  }
  return idx;
}

/** Terms from the current one onwards. */
export function upcomingTerms(terms: Term[], today: string, count: number): Term[] {
  const sorted = [...terms].sort((a, b) => a.start.localeCompare(b.start));
  const i = Math.max(0, termIndexAt(sorted, today));
  return sorted.slice(i, i + count);
}
