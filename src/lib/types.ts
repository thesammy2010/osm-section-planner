export type SectionKey = 'beavers' | 'cubs' | 'scouts';
export const SECTIONS: SectionKey[] = ['beavers', 'cubs', 'scouts'];

export interface SectionConfig {
  label: string;
  /** Lower bound of age range, in months (inclusive). */
  minMonths: number;
  /** Transition age, in months. The term in which this is reached is the last term. */
  maxMonths: number;
  capacity: number;
}

export type Config = Record<SectionKey, SectionConfig>;

export const DEFAULT_CONFIG: Config = {
  beavers: { label: 'Beavers', minMonths: 66, maxMonths: 96, capacity: 9 },   // 5.5 – 8
  cubs: { label: 'Cubs', minMonths: 96, maxMonths: 126, capacity: 24 },       // 8 – 10.5
  scouts: { label: 'Scouts', minMonths: 126, maxMonths: 168, capacity: 24 },  // 10.5 – 14
};

export interface Term {
  name: string;
  start: string; // ISO yyyy-mm-dd
  end: string;
}

export type Gender = 'boy' | 'girl' | 'other';
export const GENDERS: Gender[] = ['boy', 'girl', 'other'];

/** Map OSM / CSV gender values. Anything not clearly male/female (blank, other, prefer not to say) is 'other'. */
export function parseGender(v: unknown): Gender {
  const s = String(v ?? '').trim().toLowerCase();
  if (['male', 'm', 'boy'].includes(s)) return 'boy';
  if (['female', 'f', 'girl'].includes(s)) return 'girl';
  return 'other';
}

/** A young person as loaded from OSM / CSV. */
export interface Member {
  id: string;
  name: string;
  dob: string; // ISO yyyy-mm-dd
  gender: Gender;
  /** Every section they're registered in. Dual members are counted in the highest. */
  sections: SectionKey[];
}

export interface WaitlistEntry {
  id: string;
  name: string;
  dob: string;
  gender: Gender;
  /** Date they joined the waiting list — used for invite order. */
  joined: string;
}
