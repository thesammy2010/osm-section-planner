import { parseGender, type Member, type SectionKey, type WaitlistEntry } from './types';

/**
 * CSV import, for when the API isn't set up yet.
 * Columns (header row required, order doesn't matter):
 *   id, name, dob (yyyy-mm-dd), section (beavers|cubs|scouts|waiting), joined (yyyy-mm-dd, waitlist only),
 *   gender (male|female, optional)
 * A child in two sections appears on two rows with the same id.
 */
export function parseCsv(text: string): { members: Member[]; waitlist: WaitlistEntry[] } {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  const header = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const col = (row: string[], name: string) => (row[header.indexOf(name)] ?? '').trim();

  const members = new Map<string, Member>();
  const waitlist: WaitlistEntry[] = [];
  for (const line of lines.slice(1)) {
    const row = line.split(',');
    const id = col(row, 'id');
    const section = col(row, 'section').toLowerCase();
    const base = { id, name: col(row, 'name'), dob: col(row, 'dob'), gender: parseGender(col(row, 'gender')) };
    if (section === 'waiting') {
      waitlist.push({ ...base, joined: col(row, 'joined') || '9999-12-31' });
    } else if (section === 'beavers' || section === 'cubs' || section === 'scouts') {
      const m = members.get(id);
      if (m) m.sections.push(section as SectionKey);
      else members.set(id, { ...base, sections: [section as SectionKey] });
    }
  }
  return { members: [...members.values()], waitlist };
}
