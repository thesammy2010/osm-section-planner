import { describe, expect, it } from 'vitest';
import { project } from './projection';
import { balancedSplit, recruitmentTargets } from './recruitment';
import { generateSchoolTerms } from './terms';
import { DEFAULT_CONFIG, type Member as FullMember, type WaitlistEntry } from './types';

type Member = Omit<FullMember, 'gender'> & { gender?: FullMember['gender'] };
const withGender = <T extends object>(xs: T[]) => xs.map((x) => ({ gender: 'other' as const, ...x }));

const terms = generateSchoolTerms(2026, 3); // Autumn 2026 .. Summer 2029

describe('project', () => {
  it('keeps a child in Beavers through the term they turn 8, then moves them up', () => {
    // Turns 8 on 2027-02-10 → Spring 2027 (index 1) is the last Beavers term.
    const m: Member = { id: '1', name: 'A', dob: '2019-02-10', sections: ['beavers'] };
    const r = project(withGender([m]) as FullMember[], [], terms, DEFAULT_CONFIG, false);
    expect(r.terms[1].counts.beavers.total).toBe(1);
    expect(r.terms[2].counts.cubs.total).toBe(1);
    expect(r.terms[2].movements).toEqual([{ id: '1', name: 'A', from: 'beavers', to: 'cubs' }]);
  });

  it('treats a birthday in the summer holiday as reached in the summer term', () => {
    // Turns 8 on 2027-08-15 → last Beavers term is Summer 2027 (index 2).
    const m: Member = { id: '1', name: 'A', dob: '2019-08-15', sections: ['beavers'] };
    const r = project(withGender([m]) as FullMember[], [], terms, DEFAULT_CONFIG, false);
    expect(r.terms[2].counts.beavers.total).toBe(1);
    expect(r.terms[3].counts.cubs.total).toBe(1);
  });

  it('counts dual-section members only in the higher section', () => {
    const m: Member = { id: '1', name: 'A', dob: '2018-11-01', sections: ['beavers', 'cubs'] };
    const r = project(withGender([m]) as FullMember[], [], terms, DEFAULT_CONFIG, false);
    expect(r.terms[0].counts.beavers.total).toBe(0);
    expect(r.terms[0].counts.cubs.total).toBe(1);
    expect(r.dualMembers[0].countedIn).toBe('cubs');
  });

  it('fills free spaces from the waitlist in join order, only with age-eligible children', () => {
    const cfg = { ...DEFAULT_CONFIG, beavers: { ...DEFAULT_CONFIG.beavers, capacity: 1 } };
    const r = project([], withGender<Omit<WaitlistEntry, 'gender'>>([
      { id: 'w2', name: 'Later', dob: '2020-06-01', joined: '2024-05-01' },
      { id: 'w1', name: 'Earlier', dob: '2020-06-01', joined: '2024-01-01' },
      { id: 'w3', name: 'Too young', dob: '2023-01-01', joined: '2023-01-01' },
    ]), terms.slice(0, 1), cfg, true);
    expect(r.terms[0].movements.map((m) => m.id)).toEqual(['w1']);
    expect(r.terms[0].counts.beavers.invited).toBe(1);
    expect(r.notInvited.map((w) => w.id).sort()).toEqual(['w2', 'w3']);
  });

  it('keeps a child already past transition age in their registered section this term', () => {
    // Turned 10y6m in summer 2026, but still only registered in Cubs.
    const m: Member = { id: '1', name: 'A', dob: '2015-12-01', sections: ['cubs'] };
    const r = project(withGender([m]) as FullMember[], [], terms, DEFAULT_CONFIG, false);
    expect(r.terms[0].counts.cubs.total).toBe(1);
    expect(r.terms[0].counts.scouts.total).toBe(0);
    expect(r.overdue).toEqual([{ id: '1', name: 'A', from: 'cubs', to: 'scouts' }]);
    expect(r.terms[1].counts.scouts.total).toBe(1);
    expect(r.terms[1].movements).toEqual([{ id: '1', name: 'A', from: 'cubs', to: 'scouts' }]);
  });

  it('sends scouts to explorers after the term they turn 14', () => {
    const m: Member = { id: '1', name: 'A', dob: '2012-10-01', sections: ['scouts'] };
    const r = project(withGender([m]) as FullMember[], [], terms, DEFAULT_CONFIG, false);
    expect(r.terms[0].counts.scouts.total).toBe(1);
    expect(r.terms[1].counts.scouts.total).toBe(0);
    expect(r.terms[1].movements[0].to).toBe('explorers');
  });

  it('removes leavers (oldest first) and offers their space to the waitlist', () => {
    const cfg = { ...DEFAULT_CONFIG, cubs: { ...DEFAULT_CONFIG.cubs, capacity: 2 } };
    const members: Member[] = [
      { id: 'old', name: 'Old', dob: '2017-01-01', sections: ['cubs'] },
      { id: 'young', name: 'Young', dob: '2018-03-01', sections: ['cubs'] },
    ];
    const waitlist = withGender([{ id: 'w', name: 'W', dob: '2018-01-01', joined: '2024-01-01' }]);
    const r = project(withGender(members) as FullMember[], waitlist, terms, cfg, true, (t, s) => (t === 1 && s === 'cubs' ? 1 : 0));
    expect(r.terms[0].counts.cubs.total).toBe(2);
    expect(r.terms[1].counts.cubs.leavers).toBe(1);
    expect(r.terms[1].movements).toContainEqual({ id: 'old', name: 'Old', from: 'cubs', to: 'left' });
    expect(r.terms[1].movements).toContainEqual({ id: 'w', name: 'W', from: 'waitlist', to: 'cubs' });
    expect(r.terms[1].counts.cubs.total).toBe(2);
    // A leaver doesn't later turn up in Scouts.
    expect(r.terms.flatMap((t) => t.movements).filter((m) => m.id === 'old' && m.to === 'scouts')).toEqual([]);
  });

  it('breaks counts down by gender', () => {
    const r = project([
      { id: '1', name: 'A', dob: '2019-02-10', gender: 'boy', sections: ['beavers'] },
      { id: '2', name: 'B', dob: '2019-03-10', gender: 'girl', sections: ['beavers'] },
      { id: '3', name: 'C', dob: '2019-04-10', gender: 'girl', sections: ['beavers'] },
    ], [], terms, DEFAULT_CONFIG, false);
    expect(r.terms[0].counts.beavers.byGender).toEqual({ boy: 1, girl: 2, other: 0 });
    expect(r.terms[0].counts.beavers.invitedByGender).toEqual({ boy: 0, girl: 0, other: 0 });
  });

  it('offers spaces to the under-represented gender when balancing', () => {
    const cfg = { ...DEFAULT_CONFIG, beavers: { ...DEFAULT_CONFIG.beavers, capacity: 3 } };
    const members: FullMember[] = [
      { id: '1', name: 'B1', dob: '2019-09-10', gender: 'boy', sections: ['beavers'] },
      { id: '2', name: 'B2', dob: '2019-10-10', gender: 'boy', sections: ['beavers'] },
    ];
    const waitlist: WaitlistEntry[] = [
      { id: 'wb', name: 'Boy first', dob: '2020-06-01', gender: 'boy', joined: '2023-01-01' },
      { id: 'wg', name: 'Girl later', dob: '2020-06-01', gender: 'girl', joined: '2024-01-01' },
    ];
    const invited = (balance: boolean) =>
      project(members, waitlist, terms.slice(0, 1), cfg, true, undefined, balance).terms[0].movements.map((m) => m.id);
    expect(invited(false)).toEqual(['wb']);
    expect(invited(true)).toEqual(['wg']);
  });

  it('falls back to join order when nobody of the under-represented gender is waiting', () => {
    const cfg = { ...DEFAULT_CONFIG, beavers: { ...DEFAULT_CONFIG.beavers, capacity: 2 } };
    const members: FullMember[] = [{ id: '1', name: 'B1', dob: '2019-09-10', gender: 'boy', sections: ['beavers'] }];
    const waitlist: WaitlistEntry[] = [{ id: 'wb', name: 'Boy', dob: '2020-06-01', gender: 'boy', joined: '2023-01-01' }];
    expect(project(members, waitlist, terms.slice(0, 1), cfg, true, undefined, true).terms[0].movements.map((m) => m.id)).toEqual(['wb']);
  });
});

describe('recruitment', () => {
  it('splits spaces to catch up the shorter gender first', () => {
    expect(balancedSplit(3, 8, 4)).toEqual({ girls: 3, boys: 0 });
    expect(balancedSplit(6, 8, 4)).toEqual({ girls: 5, boys: 1 });
    expect(balancedSplit(4, 3, 5)).toEqual({ girls: 1, boys: 3 });
    expect(balancedSplit(0, 8, 4)).toEqual({ girls: 0, boys: 0 });
  });

  it('targets unfilled spaces and the birth dates that fit them', () => {
    const terms = generateSchoolTerms(2026, 2);
    const members: Member[] = [
      { id: '1', name: 'A', dob: '2020-01-01', gender: 'boy', sections: ['beavers'] },
      { id: '2', name: 'B', dob: '2020-02-01', gender: 'boy', sections: ['beavers'] },
    ];
    const result = project(members as FullMember[], [], terms, { ...DEFAULT_CONFIG, beavers: { ...DEFAULT_CONFIG.beavers, capacity: 4 } }, true);
    const beavers = recruitmentTargets(result, DEFAULT_CONFIG)[0];
    expect(beavers.openings[0].term.name).toBe(terms[0].name);
    expect(beavers.peak?.free).toBeGreaterThanOrEqual(2);
    expect(beavers.want.girls).toBeGreaterThanOrEqual(beavers.want.boys);
    // Joining Autumn 2026 (starts 2026-09-01): aged 5y6m to under 8y.
    expect(beavers.born).toEqual({ after: '2018-09-01', by: '2021-03-01', idealAfter: '2020-03-01' });
  });
});
