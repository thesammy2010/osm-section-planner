import { addMonths } from './dates';
import type { Gender, Member, WaitlistEntry } from './types';

/** Deterministic fake data roughly matching section sizes of ~9 / ~24 / ~24. */
export function demoData(today: string): { members: Member[]; waitlist: WaitlistEntry[] } {
  let seed = 42;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const gender = (): Gender => (rand() < 0.6 ? 'boy' : 'girl');
  const dobForAge = (minM: number, maxM: number) => addMonths(today, -Math.floor(minM + rand() * (maxM - minM)));

  const members: Member[] = [];
  let n = 1;
  const add = (count: number, minM: number, maxM: number, section: Member['sections'][number]) => {
    for (let i = 0; i < count; i++, n++) members.push({ id: String(n), name: `Member ${n}`, dob: dobForAge(minM, maxM), gender: gender(), sections: [section] });
  };
  add(9, 66, 96, 'beavers');
  add(23, 96, 126, 'cubs');
  add(22, 126, 168, 'scouts');
  // Two young people who've moved up early but stay in the lower section for badges.
  members.push({ id: String(n++), name: `Member ${n - 1} (dual)`, dob: dobForAge(92, 95), gender: gender(), sections: ['beavers', 'cubs'] });
  members.push({ id: String(n++), name: `Member ${n - 1} (dual)`, dob: dobForAge(122, 125), gender: gender(), sections: ['cubs', 'scouts'] });

  const waitlist: WaitlistEntry[] = [];
  for (let i = 0; i < 30; i++) {
    waitlist.push({ id: `w${i}`, name: `Waitlist ${i + 1}`, dob: dobForAge(24, 110), gender: gender(), joined: addMonths(today, -Math.floor(rand() * 36)) });
  }
  return { members, waitlist };
}
